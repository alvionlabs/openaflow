// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderDom } from '../../../../test/dom.ts'
import { elementsIn, partIn, partsIn } from '../../../../test/markup.ts'
import type { Segment } from '../flow/card-view.ts'
import type { RunHeader as Header } from '../flow/plan-view.ts'
import { RunHeader } from './RunHeader.tsx'

const header = (segments: Segment[] = [], over: Partial<Header> = {}): Header => ({ title: 'Sparring ladder', meta: 'chess-web · Plan', segments, ...over })
const html = (props: Omit<Parameters<typeof RunHeader>[0], 'runKey'>) => renderToStaticMarkup(createElement(RunHeader, { ...props, runKey: 'run' }))

describe('run header', () => {
  it('the link keeps its name', () => {
    const h = html({ header: header(), boardHref: '#/chess/sparring-ladder/board' })
    const links = elementsIn(h, 'a')
    expect(links).toHaveLength(1)
    expect(links[0]!.attrs).toMatchObject({ href: '#/chess/sparring-ladder/board', 'aria-label': 'Open the wave board' })
    // Both labels are in the one link; the width of the main column shows one of them.
    expect(partIn(links[0]!.html, 'board-link-long').text).toBe('Open the wave board')
    expect(partIn(links[0]!.html, 'board-link-short').text).toBe('Wave board')
    expect(elementsIn(html({ header: header() }), 'a')).toEqual([])
  })

  it('the progress strip', () => {
    const h = html({ header: header(['done', 'done', 'current', 'rest']) })
    const strip = partIn(h, 'progress-strip')
    expect(strip.attrs).toMatchObject({ role: 'img', 'aria-label': '2 of 4 steps done' })
    expect(elementsIn(strip.html, 'i').map((i) => i.attrs['data-state'])).toEqual(['done', 'done', 'current', 'rest'])

    // A long run has a mark per step too.
    const long = html({ header: header(Array<Segment>(40).fill('rest')) })
    expect(elementsIn(partIn(long, 'progress-strip').html, 'i')).toHaveLength(40)

    // No steps: no strip. The row still shows for a wave, and is gone when it has nothing.
    const wave = html({ header: header([], { wave: 'Wave 1 of 2' }) })
    expect(partsIn(wave, 'progress-strip')).toEqual([])
    expect(wave).toMatch(/aria-label="Run progress"/)
    expect(wave).toMatch(/>Wave 1 of 2</)
    expect(html({ header: header() })).not.toMatch(/Run progress/)
  })
})

/** The API: each request's body, and `answer` to settle the oldest one. */
function fakeApi() {
  const sent: unknown[] = []
  const waiting: ((res: Response) => void)[] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    sent.push({ url, ...(JSON.parse(init.body as string) as object) })
    return new Promise<Response>((resolve) => waiting.push(resolve))
  })
  const answer = (status: number, body: object) => act(async () => waiting.shift()!(new Response(JSON.stringify(body), { status })))
  return { sent, answer }
}

const saved = (title: string, id = 'run-1', over: Partial<Header> = {}) => header([], { title, rename: { repoId: 'chess', id, name: title }, ...over })
const run = (h: Header, runKey = h.rename?.id ?? 'none') => createElement(RunHeader, { header: h, runKey })

describe('renaming the run', () => {
  beforeEach(() => {
    const meta = document.createElement('meta')
    meta.name = 'openaflow-token'
    meta.content = 'token'
    document.head.append(meta)
  })
  afterEach(() => {
    document.head.replaceChildren()
    vi.unstubAllGlobals()
  })

  const open = (h: Header) => {
    const dom = renderDom(run(h))
    const title = () => dom.getByRole('heading', { level: 1 })
    const pencil = () => dom.getByRole('button', { name: 'Rename run' })
    const field = () => dom.queryByRole('textbox') as HTMLTextAreaElement | null
    return { ...dom, title, pencil, field }
  }

  it('a double-click and the pencil button each open the field; Enter sends the name once, and Escape or an empty name sends nothing', async () => {
    const api = fakeApi()
    const dom = open(saved('fix the scroll', 'run-1', { quiet: true }))
    expect(dom.title().className).toContain('text-muted-foreground')

    // Double-click: the whole name is selected. Escape drops what was typed.
    await dom.user.dblClick(dom.title())
    expect(dom.field()).toBe(document.activeElement)
    expect([dom.field()!.selectionStart, dom.field()!.selectionEnd]).toEqual([0, 'fix the scroll'.length])
    expect(dom.field()!.maxLength).toBe(120)
    await dom.user.keyboard('other{Escape}')
    expect(dom.field()).toBeNull()
    expect(document.activeElement).toBe(dom.pencil())

    // The pencil, by key. An empty name and an unchanged one close the field.
    await dom.user.keyboard('{Enter}')
    await dom.user.keyboard('   {Enter}')
    await dom.user.click(dom.pencil())
    await dom.user.keyboard('{Enter}')
    expect(dom.field()).toBeNull()
    expect(api.sent).toEqual([])

    // Enter while a text is composed stays in the field. Pasted lines become one line.
    await dom.user.click(dom.pencil())
    await dom.user.clear(dom.field()!)
    await dom.user.paste('Sparring\nladder')
    expect(dom.field()!.value).toBe('Sparring ladder')
    fireEvent.keyDown(dom.field()!, { key: 'Enter', isComposing: true })
    expect(dom.field()).not.toBeNull()
    await dom.user.keyboard('{Enter}')
    expect(api.sent).toEqual([{ url: '/api/actions/rename-run', repoId: 'chess', id: 'run-1', name: 'Sparring ladder' }])

    // The new name shows at once, in the normal color, and no second edit opens while it saves.
    expect(dom.title().textContent).toBe('Sparring ladder')
    expect(dom.title().className).not.toContain('text-muted-foreground')
    expect(document.activeElement).toBe(dom.pencil())
    await dom.user.click(dom.pencil())
    await dom.user.dblClick(dom.title())
    expect(dom.field()).toBeNull()

    // The answer can come before the Board: the new name stays. Then the Board's name shows.
    await api.answer(200, { outcome: 'renamed', name: 'Sparring ladder' })
    expect(dom.title().textContent).toBe('Sparring ladder')
    dom.rerender(run(saved('Sparring ladder')))
    dom.rerender(run(saved('From another window')))
    expect(dom.title().textContent).toBe('From another window')

    // Leaving the field saves, but not when the whole window loses the focus.
    await dom.user.click(dom.pencil())
    await dom.user.clear(dom.field()!)
    await dom.user.keyboard('Left by click')
    fireEvent.blur(dom.field()!)
    expect(dom.field()).not.toBeNull()
    await dom.user.click(document.body)
    expect(dom.field()).toBeNull()
    expect(api.sent).toHaveLength(2)
    expect(api.sent[1]).toMatchObject({ name: 'Left by click' })
  })

  it('the field stays when the run is folded into a saved plan, and the name goes to that one', async () => {
    const api = fakeApi()
    const dom = open(saved('make a clock', 'run-1', { quiet: true }))
    await dom.user.click(dom.pencil())
    await dom.user.clear(dom.field()!)
    await dom.user.keyboard('My clo')
    // The page's key of the run stays: useRunKey.
    dom.rerender(run(saved('Clock', 'plan-1'), 'run-1'))
    await dom.user.keyboard('ck{Enter}')
    expect(api.sent).toEqual([{ url: '/api/actions/rename-run', repoId: 'chess', id: 'plan-1', name: 'My clock' }])
    await api.answer(200, { outcome: 'renamed', name: 'My clock' })
    expect(dom.title().textContent).toBe('My clock')

    // Another run starts closed, and gets nothing of what was typed.
    await dom.user.click(dom.pencil())
    await dom.user.keyboard('Not for you')
    dom.rerender(run(saved('Another run', 'run-2')))
    expect(dom.field()).toBeNull()
    expect(api.sent).toHaveLength(1)
  })

  it('a refused rename shows the old name and says so', async () => {
    const api = fakeApi()
    const dom = open(saved('fix the scroll', 'run-1', { quiet: true }))
    const rename = async (name: string) => {
      await dom.user.click(dom.pencil())
      await dom.user.clear(dom.field()!)
      await dom.user.keyboard(`${name}{Enter}`)
    }

    await rename('New name')
    await api.answer(409, { error: 'no run store' })
    expect(dom.title().textContent).toBe('fix the scroll')
    expect(dom.title().className).toContain('text-muted-foreground')
    expect(dom.getByRole('alert').textContent).toBe("Runs aren't being saved now")

    // The next edit takes the message away.
    await dom.user.click(dom.pencil())
    expect(dom.queryByRole('alert')).toBeNull()
    await dom.user.keyboard('{Escape}')

    // An answer for a run that is no longer open shows nothing on the next one.
    await rename('Late name')
    dom.rerender(run(saved('Another run', 'run-2')))
    await api.answer(404, { error: 'not a run' })
    expect(dom.title().textContent).toBe('Another run')
    expect(dom.queryByRole('alert')).toBeNull()

    // A run that isn't saved has no rename.
    dom.rerender(run(header([], { title: 'No rename' })))
    await dom.user.dblClick(dom.title())
    expect(dom.field()).toBeNull()
    expect(dom.queryByRole('button', { name: 'Rename run' })).toBeNull()
  })
})
