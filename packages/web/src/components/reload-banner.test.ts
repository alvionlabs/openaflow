// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderDom } from '../../test/dom.ts'
import { postRepo } from '../add-repo-client.ts'
import { createReloadFlag, type ReloadFlag } from '../reload-flag.ts'
import { HostBanner, TopBanners } from '../screens/runs/header/HostBanner.tsx'
import { RunsScreen } from '../screens/runs/RunsScreen.tsx'
import { SetupScreen } from '../screens/setup/SetupScreen.tsx'
import { ReloadBanner, ReloadBannerView } from './ReloadBanner.tsx'

const on = (): ReloadFlag => {
  const flag = createReloadFlag()
  flag.set()
  return flag
}
/** Which app banners the markup holds, in order: each one's `data-kind`. */
const kinds = (html: string) => {
  const page = document.createElement('div')
  page.innerHTML = html
  return [...page.querySelectorAll<HTMLElement>('[data-slot="alert-banner"]')].map((b) => b.dataset['kind'])
}
/** The `data-kind` of the first thing in the main column. */
const firstInMain = (html: string) => {
  const page = document.createElement('div')
  page.innerHTML = html
  return (page.querySelector('main')?.firstElementChild as HTMLElement | null)?.dataset['kind']
}

describe('the Reload banner', () => {
  it('shows the title, the note, and one small Reload button that reloads the page', async () => {
    const reload = vi.fn()
    const html = renderToStaticMarkup(createElement(ReloadBannerView, { onReload: reload }))
    expect(html).toMatch(/<b[^>]*>OpenAFlow restarted in the background\.<\/b>/)
    expect(html).toContain('Reload to continue.')
    const dom = renderDom(createElement(ReloadBannerView, { onReload: reload }))
    expect(dom.getByRole('status').dataset['kind']).toBe('reload-banner')
    expect(dom.getAllByRole('button').map((b) => b.textContent)).toEqual(['Reload'])
    expect(reload).not.toHaveBeenCalled()
    await dom.user.click(dom.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('draws nothing until a request finds the token stale, then the banner', () => {
    expect(renderToStaticMarkup(createElement(ReloadBanner, { flag: createReloadFlag() }))).toBe('')
    expect(kinds(renderToStaticMarkup(createElement(ReloadBanner, { flag: on() })))).toEqual(['reload-banner'])
  })

  it('shares its parts with the host banner: a dot, a bold title, and a note; only the Reload banner sticks and has a button', () => {
    const dom = renderDom(createElement(TopBanners, { reloadFlag: on(), hostDown: true }))
    const banners = dom.getAllByRole('status')
    expect(banners.map((b) => b.dataset['kind'])).toEqual(['reload-banner', 'host-banner'])
    const [reload, host] = banners as [HTMLElement, HTMLElement]
    const parts = (b: HTMLElement) => [...b.children].slice(0, 2).map((c) => [c.tagName, c.className, c.getAttribute('aria-hidden'), [...c.children].map((e) => [e.tagName, e.className])])
    expect(parts(host)).toEqual(parts(reload))
    expect(parts(host).map(([tag, , hidden]) => [tag, hidden])).toEqual([['SPAN', 'true'], ['P', null]])
    // The Reload banner stays in view as the page scrolls; the host banner scrolls away.
    expect([...reload.classList].filter((c) => !host.classList.contains(c)).sort()).toEqual(['sticky', 'top-0', 'z-2'])
    expect([...host.classList].filter((c) => !reload.classList.contains(c))).toEqual([])
    expect([reload.querySelectorAll('button').length, host.querySelectorAll('button').length]).toEqual([1, 0])
  })

  it('leaves scroll room above a focused field while it shows, and only then', () => {
    // The rule sits in the theme, so this ties its selector to the banner's real markup.
    const theme = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../theme/index.css'), 'utf8')
    const rules = [...theme.matchAll(/([^{}*/]+)\{\s*scroll-padding-top:\s*([^;]+);/g)].map((m) => ({ selector: m[1]!.trim(), room: m[2] }))
    expect(rules.map((r) => r.room)).toEqual(['124px'])
    const applies = () => document.documentElement.matches(rules[0]!.selector)
    expect(applies()).toBe(false)
    const dom = renderDom(createElement(HostBanner))
    expect(applies()).toBe(false)
    dom.rerender(createElement(TopBanners, { reloadFlag: on(), hostDown: true }))
    expect(applies()).toBe(true)
  })

  it('the setup check spaces its own parts, so the banner adds no margin there', () => {
    const margins = (el: Element) => [...el.classList].filter((c) => /(^|:)mb-/.test(c))
    const gate = { save: async () => {}, recheck: async () => {} }
    const setup = renderDom(createElement(SetupScreen, { setup: { tools: [], busy: false, rowErrors: {} }, gate, reloadFlag: on() }))
    expect(margins(setup.getByRole('status'))).toEqual(['mb-0'])
    setup.unmount()
    // Elsewhere the banner keeps its room below, with no `className`.
    expect(margins(renderDom(createElement(ReloadBanner, { flag: on() })).getByRole('status'))).toEqual(['mb-6'])
  })
})

describe('the page flag', () => {
  it('a page with no token sets the page flag, so the banner with no props shows', async () => {
    expect(renderToStaticMarkup(createElement(ReloadBanner))).toBe('')
    await postRepo('/repo', { fetch: async () => new Response('{}'), token: () => null })
    expect(kinds(renderToStaticMarkup(createElement(ReloadBanner)))).toEqual(['reload-banner'])
  })
})

describe('where the Reload banner shows', () => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  const screen = (flag: ReloadFlag, settings?: { back: string }) =>
    renderToStaticMarkup(
      createElement(RunsScreen, { board: undefined, stream: 'live', runs: [], selected: undefined, view: 'pipeline', slice: undefined, now: 0, storage, settings, reloadFlag: flag }),
    )

  it('on the runs screen and on Settings: once, first in the main column', () => {
    for (const html of [screen(on()), screen(on(), { back: '' })]) {
      expect(kinds(html)).toEqual(['reload-banner'])
      expect(firstInMain(html)).toBe('reload-banner')
    }
  })

  it('on the setup check: once, first in its main column', () => {
    const setup = { tools: [], busy: false, rowErrors: {} }
    const gate = { save: async () => {}, recheck: async () => {} }
    const html = renderToStaticMarkup(createElement(SetupScreen, { setup, gate, reloadFlag: on() }))
    expect(kinds(html)).toEqual(['reload-banner'])
    expect(firstInMain(html)).toBe('reload-banner')
  })

  it('above the host banner when both show: it holds the only action', () => {
    const top = (reloadFlag: ReloadFlag, hostDown: boolean) => kinds(renderToStaticMarkup(createElement(TopBanners, { reloadFlag, hostDown })))
    expect(top(on(), true)).toEqual(['reload-banner', 'host-banner'])
    expect(top(on(), false)).toEqual(['reload-banner'])
    expect(top(createReloadFlag(), true)).toEqual(['host-banner'])
    expect(top(createReloadFlag(), false)).toEqual([])
  })

  it('nowhere while no request found the token stale', () => {
    for (const html of [screen(createReloadFlag()), screen(createReloadFlag(), { back: '' })]) expect(kinds(html)).toEqual([])
  })
})
