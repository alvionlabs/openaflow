import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { writeAppSession } from '@openaflow/model/testing'
import { projectDirName } from '@openaflow/server/testing'
import { DESKTOP, getBoard, harnessDir, launchHarness, packagedApp, pageRequest, removeWithRetry, type Harness } from '../electron-harness.ts'

// The Terminal tab in the real Electron app, through the product path: the page's New session posts the route, the
// server starts a fake `claude` (test/fixtures/tab-claude.mjs, sprint terminal-tab §9) in the pty host, and the page's
// xterm reads and types into it over the terminal link. Unpackaged only (§9). The tests share one app and one repo, in
// order. `pnpm test:electron real-terminal-tab` runs this after `pnpm build`.

const WIN = process.platform === 'win32'
const PACKAGED = packagedApp() !== undefined
const RUN_MS = 180_000
const FIXTURE = join(DESKTOP, 'test', 'fixtures', 'tab-claude.mjs')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The fake `claude` the server's tool finder takes from OPENAFLOW_CLAUDE_BIN: a script named `claude`, or an npm shim. */
function fakeClaude(dir: string): string {
  if (WIN) {
    copyFileSync(FIXTURE, join(dir, 'tab-claude.mjs'))
    const shim = join(dir, 'claude.cmd')
    // The npm shim form `shimTarget` reads: the last quoted %dp0% path before %*, run with node from PATH.
    writeFileSync(shim, ['@ECHO off', 'SETLOCAL', 'SET dp0=%~dp0', 'node "%dp0%\\tab-claude.mjs" %*', ''].join('\r\n'))
    return shim
  }
  const bin = join(dir, 'claude')
  copyFileSync(FIXTURE, bin)
  chmodSync(bin, 0o755)
  return bin
}

/** A repo the Board reads: pod docs version 2 and an empty queue, so its row offers New session. */
function makeRepo(dir: string): string {
  const repo = join(dir, 'notes-app')
  mkdirSync(join(repo, 'pod-docs'), { recursive: true })
  writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
  writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
  return repo
}

const desktopLog = (h: Harness) => {
  const file = join(h.dir, 'shell', 'desktop.log')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/**
 * What xterm draws, as text with its rows run together, so a line xterm wraps still reads whole. xterm draws a row only
 * up to its last written cell, so a row as long as the longest one fills the width and runs on: it keeps a space in
 * its last column. Shorter rows lose their trailing blanks.
 */
const screen = (page: Page) =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-slot="term"] .xterm-rows > div')].map((r) => r.textContent ?? '')
    const full = Math.max(0, ...rows.map((r) => r.length))
    return rows.map((r) => (r.length === full ? r : r.trimEnd())).join('')
  })

/** Every failed wait shows the screen, the page's text, and the desktop log. */
async function until(what: string, ok: () => boolean | Promise<boolean>, h: Harness, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    if (await Promise.resolve().then(ok).catch(() => false)) return
    if (Date.now() > end) {
      const term = await screen(h.page).catch(() => '(no screen)')
      const body = await h.page.evaluate(() => document.body.innerText).catch(() => '(no page)')
      throw new Error(`timed out waiting for ${what}\nterminal:\n${term}\npage:\n${body.slice(0, 3_000)}\ndesktop.log:\n${desktopLog(h).slice(-4_000)}`)
    }
    await sleep(100)
  }
}

/** How far xterm's screen stays inside the terminal box's content area (inside its padding), right and bottom. */
const fitGap = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector('[data-slot="term"]')
    const screen = document.querySelector('[data-slot="term"] .xterm-screen')
    if (!box || !screen) return undefined
    const b = box.getBoundingClientRect()
    const s = screen.getBoundingClientRect()
    const cs = getComputedStyle(box)
    const right = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight) - s.right
    const bottom = b.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom) - s.bottom
    return { right, bottom }
  })

/** Keyboard focus is in the live xterm's input (its helper textarea). */
const inTerminal = (page: Page) => page.evaluate(() => document.activeElement?.matches('[data-slot="term"]:not([data-faded]) textarea.xterm-helper-textarea') === true)

/**
 * Claude's transcript of the repo's hosted session, as `claude` would write it, so the server's resume check (session-life
 * §4) finds it: the fake writes none, and with none a server with Resume reads `Can't resume · The session file is gone.`
 */
async function writeTranscript(h: Harness, repo: string): Promise<void> {
  const board = await getBoard(h)
  // The test's one repo, by the Board's own path: the resume check builds the folder name from it, and on Windows its
  // form may differ from the path the test added.
  const row = board.repos.find((r) => r.hosted?.some((s) => s.state === 'live'))
  const session = row?.hosted?.find((s) => s.state === 'live')?.liveSession
  expect(session, 'the live session on the Board').toBeTruthy()
  const project = join(h.dir, 'claude', 'projects', projectDirName(row!.path))
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, `${session}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo, message: { role: 'user', content: 'add a clock' } })}\n`)
}

/** `value` as Chromium computes it for `prop`, so a token and a drawn color compare as one form. */
const computed = (page: Page, prop: 'color' | 'backgroundColor', value: string) =>
  page.evaluate(
    ([p, v]) => {
      const el = document.createElement('div')
      el.style[p as 'color'] = v!
      document.body.append(el)
      const out = getComputedStyle(el)[p as 'color']
      el.remove()
      return out
    },
    [prop, value],
  )

const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

/** Picks a theme in the ⋯ menu, as a user does, and closes the menu. */
async function pickTheme(page: Page, label: 'System' | 'Dark' | 'Light'): Promise<void> {
  await page.locator('#run-menu-trigger').click()
  await page.getByRole('menuitemradio', { name: label, exact: true }).click()
  // The pick shows at once, and the menu stays open until Escape.
  await page.getByRole('menuitemradio', { name: label, exact: true, checked: true }).waitFor({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached', timeout: 10_000 })
}

/** The terminal box against what xterm draws in it: the content area, xterm's element, its screen, and one row. */
const boxFit = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector<HTMLElement>('[data-slot="term"]')
    const xterm = box?.querySelector('.xterm')
    const screen = box?.querySelector('.xterm-screen')
    const rows = box?.querySelectorAll('.xterm-rows > div')
    if (!box || !xterm || !screen || !rows?.length) return undefined
    const cs = getComputedStyle(box)
    const width = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    const height = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    const s = screen.getBoundingClientRect()
    return {
      box: box.getBoundingClientRect().height,
      window: { width: window.innerWidth, height: window.innerHeight },
      // What is left of the content area beside and under xterm's screen.
      right: width - s.width,
      bottom: height - s.height,
      xterm: height - xterm.getBoundingClientRect().height,
      row: rows[0]!.getBoundingClientRect().height,
      rows: rows.length,
      width: s.width,
    }
  })

/** A fit leaves under one row below the screen, and under one cell and the scrollbar (30 px) beside it. */
const fits = (f: NonNullable<Awaited<ReturnType<typeof boxFit>>>) => f.right >= -0.5 && f.right < 30 && f.bottom >= -0.5 && f.bottom < f.row && Math.abs(f.xterm) < 1

/** xterm draws the cursor of an unfocused terminal as an outline, and a selection as boxes behind the text. */
const cursorAndSelection = (page: Page) =>
  page.evaluate(() => {
    const cursor = document.querySelector('[data-slot="term"] .xterm-rows .xterm-cursor')
    const selected = document.querySelector('[data-slot="term"] .xterm-selection > div')
    return { cursor: cursor ? getComputedStyle(cursor).outlineColor : 'none', selection: selected ? getComputedStyle(selected).backgroundColor : 'none' }
  })

/** Gives `main` a content width, which is what its container queries read; `undefined` gives its own width back. */
const column = (page: Page, width: number | undefined) =>
  page.evaluate((w) => {
    const main = document.querySelector('main')!
    main.style.maxWidth = w === null ? '' : 'none'
    main.style.width = w === null ? '' : `${w}px`
    if (w === null) return
    // Whatever `box-sizing` says about the padding, correct to the content width asked for.
    const cs = getComputedStyle(main)
    const content = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    main.style.width = `${w + (w - content)}px`
  }, width ?? null)

const heightOf = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().height)

/** The New session form on the Next step card. */
const cardForm = (page: Page) => page.locator('[data-slot="next-step"] form')
const terminalTab = (page: Page) => page.getByRole('tab', { name: 'Terminal' })
const count = (text: string, part: string) => text.split(part).length - 1

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && !PACKAGED && (process.platform === 'linux' || WIN))('real terminal tab (unpackaged)', () => {
  let h: Harness
  let dir: string
  let appDir: string | undefined
  let repo: string

  beforeAll(async () => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-tab-')))
    const bin = fakeClaude(dir)
    repo = makeRepo(dir)
    // The last test adds chess-web: its plan shows because an app session named it.
    appDir = harnessDir()
    writeAppSession(join(appDir, 'cfg'), join(dir, 'chess-web'), ['sparring-ladder'])
    h = await launchHarness({ dir: appDir, env: { OPENAFLOW_CLAUDE_BIN: bin } })
    await h.page.setViewportSize({ width: 1280, height: 900 }).catch(() => {})
    // Add the repo through the API, as the page does: the preload adds the token.
    const added = await pageRequest(h.page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: repo }) })
    expect(added.status).toBe(201)
    await until('the repo row with the New session form', () => cardForm(h.page).isVisible(), h)
  }, RUN_MS)

  afterAll(async () => {
    await h?.close()
    if (appDir) await removeWithRetry(appDir)
    if (dir) rmSync(dir, { recursive: true, force: true })
  }, RUN_MS)

  test(
    'the form by keys',
    async () => {
      const { page } = h
      // Start with: ArrowDown opens the list on the pick, End goes to its last option, Plain session, and Enter picks it.
      const option = () => page.evaluate(() => (document.activeElement?.getAttribute('role') === 'option' ? document.activeElement.textContent : ''))
      const box = cardForm(page).getByRole('combobox', { name: 'Start with' })
      await box.focus()
      await page.keyboard.press('ArrowDown')
      await until('the open list, on Plan', async () => (await option())?.startsWith('Plan') === true && (await box.getAttribute('aria-expanded')) === 'true', h)
      await page.keyboard.press('End')
      await until('the last option', async () => (await option())?.startsWith('Plain session') === true, h)
      await page.keyboard.press('Enter')
      await until('Plain session picked', async () => (await box.innerText()).includes('Plain session'), h)
      await until('the list closed, with focus back on the field', async () => (await box.getAttribute('aria-expanded')) === 'false' && (await box.evaluate((el) => el === document.activeElement)), h)
      expect(await cardForm(page).locator('label', { hasText: 'Message (optional)' }).count()).toBe(1)
      // Back to Plan for the next test: the second option from the top.
      await page.keyboard.press('ArrowDown')
      await until('the open list, on Plain session', async () => (await option())?.startsWith('Plain session') === true, h)
      await page.keyboard.press('Home')
      await until('the first option', async () => (await option())?.startsWith('Map the project') === true, h)
      await page.keyboard.press('ArrowDown')
      await until('Plan, in the list', async () => (await option())?.startsWith('Plan') === true, h)
      await page.keyboard.press('Enter')
      await until('Plan picked', async () => /^Plan\b/.test(await box.innerText()), h)
      await until('the list closed', async () => (await page.getByRole('listbox').count()) === 0, h)

      // ⋯ New session by keys: Enter opens the menu on its first item, the arrow keys reach New session, and Enter opens
      // the dialog with focus in the text field.
      await page.locator('#run-menu-trigger').focus()
      await page.keyboard.press('Enter')
      const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
      for (const name of ['System', 'Dark', 'Light', 'New session']) {
        await until(`the menu, on ${name}`, async () => (await focused()) === name, h)
        await page.keyboard.press(name === 'New session' ? 'Enter' : 'ArrowDown')
      }
      const dialog = page.getByRole('dialog', { name: 'New session in notes-app' })
      await until('the dialog', () => dialog.isVisible(), h)
      await until('focus in the text field', () => page.evaluate(() => document.activeElement?.matches('[role="dialog"] form input[type="text"]') === true), h)
      // The menu has left, and it took no focus with it.
      await until('the menu closed', async () => (await page.getByRole('menu').count()) === 0, h)
      await sleep(300)
      expect(await page.evaluate(() => document.activeElement?.matches('[role="dialog"] form input[type="text"]') === true)).toBe(true)

      // Its list opens above the dialog and takes a click: the option is what the pointer hits.
      const pick = dialog.getByRole('combobox', { name: 'Start with' })
      await pick.click()
      const task = page.getByRole('option', { name: /One task/ })
      await until('the list above the dialog', () => task.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }), h)
      await task.click()
      await until('One task picked', async () => (await pick.innerText()).includes('One task'), h)
      await until('the list in the dialog closed', async () => (await page.getByRole('listbox').count()) === 0, h)
      expect(await dialog.isVisible()).toBe(true)

      // Escape closes the dialog, and focus goes back to the ⋯ button.
      await page.keyboard.press('Escape')
      await until('the dialog closed', async () => (await page.getByRole('dialog').count()) === 0, h)
      await until('focus back on ⋯', () => page.evaluate(() => document.activeElement?.id === 'run-menu-trigger'), h)
    },
    RUN_MS,
  )

  test(
    'the tab shows a live session',
    async () => {
      const { page } = h
      const form = cardForm(page)
      await form.getByRole('textbox').fill('add a clock')
      await form.getByRole('button', { name: 'New session' }).click()
      // The started session opens the Terminal tab on the repo row.
      await until('the Terminal tab, open', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await until('the fake claude in xterm', async () => (await screen(page)).includes('ready>'), h)
      const shown = await screen(page)
      expect(shown).toContain('--session-id')
      expect(shown).toContain('/pod:plan add a clock')
      // xterm fits inside the box's padding, at desktop width and at 375 px.
      for (const width of [1280, 375]) {
        await h.app.evaluate(({ BrowserWindow }, w) => {
          const win = BrowserWindow.getAllWindows()[0]!
          win.setMinimumSize(300, 300)
          win.setContentSize(w, 860)
        }, width)
        await until(`a fit at ${width} px`, async () => (await fitGap(page)) !== undefined, h)
        await sleep(500)
        const gap = (await fitGap(page))!
        expect(gap.right, `right gap at ${width} px`).toBeGreaterThanOrEqual(-0.5)
        expect(gap.bottom, `bottom gap at ${width} px`).toBeGreaterThanOrEqual(-0.5)
      }
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 900))
      // The tab's run dot while it runs.
      expect(await terminalTab(page).locator('[data-slot="status"][data-tone="s-run"]').count()).toBe(1)
      // The Board reads it live, then hooked.
      await until('Live under the terminal', async () => (await page.locator('[data-slot="term-foot"]').innerText()).includes('Live'), h)

      // The move to the tab after the start puts focus in xterm: typed text goes to the session with no click, and its
      // answer shows in xterm.
      await until('focus in xterm after the start', () => inTerminal(page), h)
      await page.keyboard.type('hello')
      await page.keyboard.press('Enter')
      await until('the echo', async () => (await screen(page)).includes('got:hello'), h)

      // A reload keeps the tab open and replays the screen once.
      await page.reload()
      await until('the Terminal tab after the reload', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await until('the replay', async () => (await screen(page)).includes('got:hello'), h)
      await sleep(1_000)
      expect(count(await screen(page), 'got:hello')).toBe(1)
      expect(count(await screen(page), 'tab-claude args:')).toBe(1)
      // A page load with the stored tab open takes no focus.
      expect(await inTerminal(page)).toBe(false)
      // Input still reaches it after the reload.
      await page.locator('[data-slot="term"]').click()
      await page.keyboard.type('again')
      await page.keyboard.press('Enter')
      await until('the echo after the reload', async () => (await screen(page)).includes('got:again'), h)
    },
    RUN_MS,
  )

  test(
    'the terminal fits its box',
    async () => {
      const { page } = h
      // The harness sets a viewport, which a window resize doesn't change: resize the viewport.
      const size = (width: number, height: number) => page.setViewportSize({ width, height })
      // The box is 60% of the window's height, from 280 to 640 px.
      const fitted = async (width: number, what: string) => {
        await until(what, async () => {
          const f = await boxFit(page)
          return f !== undefined && f.window.width === width && fits(f) && Math.abs(f.box - Math.min(640, Math.max(280, f.window.height * 0.6))) < 1
        }, h)
        return (await boxFit(page))!
      }
      try {
        await size(1280, 900)
        const large = await fitted(1280, 'a fit at 1280 by 900')
        await size(800, 600)
        const small = await fitted(800, 'a fit at 800 by 600')
        expect(small.rows).toBeLessThan(large.rows)
        expect(small.width).toBeLessThan(large.width)
      } finally {
        await size(1280, 900)
      }
      await fitted(1280, 'a fit back at 1280 by 900')
      // The box's own fill shows: xterm's scroll area takes no color.
      expect(await page.locator('[data-slot="term"] .xterm-viewport').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
      // In a column under 384 px the live box is shorter: half the window's height in place of 60%.
      try {
        for (const [width, height] of [[383, 450], [384, 540]] as const) {
          await column(page, width)
          await until(`a box ${height} px high in a ${width} px column`, async () => Math.abs((await heightOf(page, '[data-slot="term"]')) - height) < 1, h)
          await until(`a fit in a ${width} px column`, async () => fits((await boxFit(page))!), h)
        }
      } finally {
        await column(page, undefined)
      }
      // A hidden terminal takes no space, whatever its display class says.
      const hidden = await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-slot="term"]')!
        box.hidden = true
        const out = [getComputedStyle(box).display, box.getBoundingClientRect().height]
        box.hidden = false
        return out
      })
      expect(hidden).toEqual(['none', 0])
    },
    RUN_MS,
  )

  test(
    'Open terminal focuses the terminal',
    async () => {
      const { page } = h
      const open = page.locator('[data-slot="next-step"]').getByRole('button', { name: 'Open terminal' })
      // The tab already open: focus elsewhere, then Open terminal moves it into xterm, and keys reach the session.
      await page.getByRole('heading', { level: 1 }).focus()
      expect(await inTerminal(page)).toBe(false)
      await open.click()
      await until('focus in xterm (tab open)', () => inTerminal(page), h)
      await page.keyboard.type('focus1')
      await page.keyboard.press('Enter')
      await until('the echo of focus1', async () => (await screen(page)).includes('got:focus1'), h)

      // The tab closed: Open terminal opens it, and focus goes into the new xterm once it is attached.
      await terminalTab(page).click()
      await until('the Terminal tab, closed', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'false', h)
      await open.click()
      await until('the Terminal tab, open again', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await until('focus in xterm (tab reopened)', () => inTerminal(page), h)
      await until('the replay', async () => (await screen(page)).includes('got:focus1'), h)
      await page.keyboard.type('focus2')
      await page.keyboard.press('Enter')
      await until('the echo of focus2', async () => (await screen(page)).includes('got:focus2'), h)

      // Pressing the tab itself is not Open terminal: it takes no focus.
      await terminalTab(page).click()
      await until('the Terminal tab, closed', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'false', h)
      await terminalTab(page).click()
      await until('the Terminal tab, open', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await until('the replay after the tab press', async () => (await screen(page)).includes('got:focus2'), h)
      await sleep(500)
      expect(await inTerminal(page)).toBe(false)
    },
    RUN_MS,
  )

  // No screen uses the new components yet, so these three draw elements with classes that Button.tsx holds.
  test(
    'classes beat the element rules',
    async () => {
      const { page } = h
      await pickTheme(page, 'Dark')
      const seen = await page.evaluate(() => {
        const box = document.createElement('div')
        box.innerHTML = '<a href="#x" class="text-primary-foreground">a</a><a href="#x">b</a><h2 class="text-sm font-normal">c</h2><h2>d</h2>'
        document.querySelector('main')!.append(box)
        const [link, plainLink, heading, plainHeading] = [...box.children].map((el) => {
          const { color, fontSize, fontWeight } = getComputedStyle(el)
          return { color, fontSize, fontWeight }
        })
        box.remove()
        return { link: link!.color, plainLink: plainLink!.color, heading: [heading!.fontSize, heading!.fontWeight], plainHeading: [plainHeading!.fontSize, plainHeading!.fontWeight] }
      })
      // Each class changes what an element rule sets: a link's text color, and a heading's weight. The rules give a
      // heading no size, so a plain one has the page's 16 px.
      expect(seen).toEqual({ link: 'rgb(10, 10, 10)', plainLink: 'rgb(237, 237, 237)', heading: ['14px', '400'], plainHeading: ['16px', '600'] })
    },
    RUN_MS,
  )

  // A size container can hold its fixed and sticky children to its own box. jsdom has no layout, so this is checked here.
  test(
    'the app and main containers keep a fixed cover on the window and a sticky banner in view',
    async () => {
      const { page } = h
      const seen = await page.evaluate(async () => {
        const main = document.querySelector('main')!
        const containerNamed = (name: string) => {
          let el: Element | null = main
          while (el && getComputedStyle(el).containerName !== name) el = el.parentElement
          return el
        }
        const app = containerNamed('app')
        const size = (el: Element | null) => (el ? getComputedStyle(el).containerType : 'none')
        const cover = document.createElement('div')
        cover.style.cssText = 'position: fixed; inset: 0; z-index: 100'
        const banner = document.createElement('div')
        banner.style.cssText = 'position: sticky; top: 0; height: 40px'
        const tall = document.createElement('div')
        tall.style.height = '3000px'
        ;(app ?? document.body).append(cover)
        main.prepend(banner)
        main.append(tall)
        window.scrollTo(0, 500)
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const c = cover.getBoundingClientRect()
        const out = {
          app: size(app),
          main: size(containerNamed('main')),
          scrolled: window.scrollY,
          covers: c.x === 0 && c.y === 0 && c.width === document.documentElement.clientWidth && c.height === document.documentElement.clientHeight,
          bannerTop: banner.getBoundingClientRect().y,
        }
        for (const el of [cover, banner, tall]) el.remove()
        window.scrollTo(0, 0)
        return out
      })
      expect(seen).toEqual({ app: 'inline-size', main: 'inline-size', scrolled: 500, covers: true, bannerTop: 0 })
    },
    RUN_MS,
  )

  test(
    'a raised fill and muted text follow the theme',
    async () => {
      const { page } = h
      const drawn = () =>
        page.evaluate(() => {
          const el = document.createElement('div')
          el.setAttribute('aria-expanded', 'true')
          el.className = 'aria-expanded:bg-raised text-muted-foreground'
          document.body.append(el)
          const { backgroundColor, color } = getComputedStyle(el)
          el.remove()
          return { fill: backgroundColor, text: color }
        })
      try {
        await pickTheme(page, 'Dark')
        expect(await drawn()).toEqual({ fill: 'rgb(26, 26, 26)', text: 'rgb(161, 161, 161)' })
        await pickTheme(page, 'Light')
        expect(await drawn()).toEqual({ fill: 'rgb(235, 235, 235)', text: 'rgb(99, 99, 99)' })
      } finally {
        await pickTheme(page, 'Dark')
      }
    },
    RUN_MS,
  )

  test(
    'dark classes follow the theme',
    async () => {
      const { page } = h
      const filled = () =>
        page.evaluate(() => {
          const el = document.createElement('div')
          el.className = 'dark:bg-input/30'
          document.body.append(el)
          const color = getComputedStyle(el).backgroundColor
          el.remove()
          return color !== 'rgba(0, 0, 0, 0)'
        })
      const seen: Record<string, boolean> = {}
      try {
        for (const os of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme: os })
          for (const pick of ['Dark', 'Light', 'System'] as const) {
            await pickTheme(page, pick)
            seen[`${pick} on a ${os} OS`] = await filled()
          }
        }
      } finally {
        await page.emulateMedia({ colorScheme: null })
        await pickTheme(page, 'Dark')
      }
      expect(seen).toEqual({
        'Dark on a dark OS': true,
        'Light on a dark OS': false,
        'System on a dark OS': true,
        'Dark on a light OS': true,
        'Light on a light OS': false,
        'System on a light OS': false,
      })
    },
    RUN_MS,
  )

  test(
    'terminal colors follow the theme',
    async () => {
      const { page } = h
      // xterm draws its background on the box around its screen, and its text color on the rows.
      const drawn = () =>
        page.evaluate(() => {
          const rows = document.querySelector('[data-slot="term"] .xterm-rows')!
          const ground = rows.closest('.xterm-scrollable-element')!
          return { background: getComputedStyle(ground).backgroundColor, text: getComputedStyle(rows).color }
        })
      const wanted = async () => ({
        background: await computed(page, 'backgroundColor', await token(page, '--card')),
        text: await computed(page, 'color', await token(page, '--foreground')),
      })
      // Picks in the theme switch while the menu stays open: the terminal follows each one at once.
      const segment = (label: string, checked?: boolean) => page.getByRole('menuitemradio', { name: label, exact: true, checked })
      // A selected word, so xterm draws its selection. The open menu takes focus, so the cursor is the outline.
      const word = await page.evaluate(() => {
        const row = [...document.querySelectorAll('[data-slot="term"] .xterm-rows > div')].find((r) => r.textContent?.startsWith('got:'))!
        const b = row.getBoundingClientRect()
        return { x: b.x + 12, y: b.y + b.height / 2 }
      })
      await page.mouse.dblclick(word.x, word.y)
      const marks = async () => ({ cursor: await computed(page, 'color', await token(page, '--ring')), selection: await computed(page, 'backgroundColor', await token(page, '--line')) })
      try {
        await pickTheme(page, 'Dark')
        await page.locator('#run-menu-trigger').click()
        await segment('Light').click()
        await segment('Light', true).waitFor({ timeout: 10_000 })
        await until('the Light terminal', async () => JSON.stringify(await drawn()) === JSON.stringify(await wanted()), h)
        expect(await drawn()).toEqual({ background: 'rgb(245, 245, 245)', text: 'rgb(23, 23, 23)' })
        expect(await cursorAndSelection(page)).toEqual(await marks())
        expect(await page.getByRole('menu').isVisible()).toBe(true)
        await segment('Dark').click()
        await segment('Dark', true).waitFor({ timeout: 10_000 })
        await until('the Dark terminal', async () => JSON.stringify(await drawn()) === JSON.stringify(await wanted()), h)
        expect(await drawn()).toEqual({ background: 'rgb(15, 15, 15)', text: 'rgb(237, 237, 237)' })
        expect(await cursorAndSelection(page)).toEqual(await marks())
        expect(await page.getByRole('menu').isVisible()).toBe(true)
        await page.keyboard.press('Escape')
        await page.getByRole('menu').waitFor({ state: 'detached', timeout: 10_000 })
      } finally {
        // A failure above can leave the menu open; close it, so the reset's click doesn't close it and hide the error.
        if ((await page.getByRole('menu').count()) > 0) await page.keyboard.press('Escape')
        await page.getByRole('menu').waitFor({ state: 'detached', timeout: 10_000 })
        await pickTheme(page, 'Dark')
      }
    },
    RUN_MS,
  )

  test(
    'ended and dismissed',
    async () => {
      const { page } = h
      // The session's transcript, as real `claude` leaves one: so the stop bar never reads Can't resume.
      await writeTranscript(h, repo)
      await page.locator('[data-slot="term"]').click()
      await page.keyboard.type('bye')
      await page.keyboard.press('Enter')
      // The fake ends with code 0: the stop bar, its word, and no dot on the tab.
      const bar = page.locator('[data-slot="stop-bar"]')
      await until('the stop bar', () => bar.isVisible(), h)
      expect(await bar.locator('[data-slot="status"]').innerText()).toBe('Ended · Claude exited')
      expect(await bar.locator('[data-slot="status"][data-tone="s-idle"]').count()).toBe(1)
      expect(await bar.innerText()).toMatch(/The terminal ended at \d\d:\d\d\./)
      // Before the server checks Resume (session-life S3), Dismiss only; after it, Resume then Dismiss. Never Can't resume.
      // Wait out a Board rebuild, so a late resume check would show.
      await sleep(1_500)
      expect(await bar.locator('[data-slot="status"]').innerText()).toBe('Ended · Claude exited')
      expect(await page.locator('[data-slot="terminal-panel"]').innerText()).not.toContain("Can't resume")
      expect([['Dismiss'], ['Resume', 'Dismiss']]).toContainEqual(await bar.getByRole('button').allInnerTexts())

      // Under 512 px the stop bar's buttons wrap under its text. The faded screen is 40% of the window's height in
      // every column.
      const under = () =>
        bar.evaluate((el) => el.querySelector('button')!.getBoundingClientRect().top >= el.querySelector('p')!.getBoundingClientRect().bottom)
      try {
        for (const [width, stacked] of [[383, true], [511, true], [512, false]] as const) {
          await column(page, width)
          await until(`the stop bar in a ${width} px column`, async () => (await under()) === stacked, h)
          expect(Math.abs((await heightOf(page, '[data-slot="term"]')) - (await page.evaluate(() => window.innerHeight)) * 0.4), `the faded box at ${width} px`).toBeLessThan(1)
        }
      } finally {
        await column(page, undefined)
      }

      // With Resume (after session-life S3): the same Claude session starts again in a new terminal, the bar leaves,
      // and focus goes into the new terminal. Then it ends again, for Dismiss below.
      if ((await bar.getByRole('button', { name: 'Resume' }).count()) === 1) {
        await bar.getByRole('button', { name: 'Resume' }).click()
        await until('the resumed fake in xterm', async () => (await screen(page)).includes('"--resume"'), h)
        await until('the stop bar gone', async () => (await page.locator('[data-slot="stop-bar"]').count()) === 0, h)
        await until('focus in xterm after Resume', () => inTerminal(page), h)
        await page.keyboard.type('resumed')
        await page.keyboard.press('Enter')
        await until('the echo after Resume', async () => (await screen(page)).includes('got:resumed'), h)
        await page.keyboard.type('bye')
        await page.keyboard.press('Enter')
        await until('the stop bar again', async () => (await bar.count()) === 1 && (await bar.isVisible()), h)
        expect(await bar.locator('[data-slot="status"]').innerText()).toBe('Ended · Claude exited')
      }
      expect(await terminalTab(page).locator('[data-slot="status"]').count()).toBe(0)
      // The last screen stays under the bar, faded, while the host holds it.
      await until('the faded last screen', async () => /got:(again|resumed)/.test(await screen(page)), h)
      expect(await page.locator('[data-slot="term"][data-faded]').isVisible()).toBe(true)

      await bar.getByRole('button', { name: 'Dismiss' }).click()
      await until('the Terminal tab gone', async () => (await terminalTab(page).count()) === 0, h)
      expect(await page.locator('[data-slot="stop-bar"]').count()).toBe(0)
      // Focus goes to the run title, not to the page body.
      expect(await page.evaluate(() => document.activeElement?.matches('main h1') === true)).toBe(true)
      // The repo row offers New session again.
      await until('the New session form again', () => cardForm(page).isVisible(), h)
    },
    RUN_MS,
  )

  // jsdom has no layout, so the Log's two layouts are checked here. Last: it adds a second repo, with a plan.
  test(
    'the log keeps its status rail, and stacks in a narrow column',
    async () => {
      const { page } = h
      const plan = join(dir, 'chess-web')
      cpSync(join(DESKTOP, '..', 'model', 'fixtures', 'chess-web'), plan, { recursive: true })
      const added = await pageRequest(h.page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: plan }) })
      expect(added.status).toBe(201)
      let id: string | undefined
      await until('the plan repo on the Board', async () => !!(id = (await getBoard(h)).repos.find((r) => r.name === 'chess-web')?.id), h)
      await page.evaluate((hash) => void (location.hash = hash), `#/${id}/sparring-ladder`)
      await page.getByRole('tab', { name: 'Log' }).click()
      const log = page.getByRole('region', { name: 'Slice log' })
      await log.waitFor({ timeout: 30_000 })
      // Where each row's last cell starts, how the first slice row draws, and whether anything runs over.
      const drawn = () =>
        log.evaluate((el) => {
          const rows = [...el.querySelectorAll('tr')]
          const slice = rows.find((r) => r.querySelector('td + td'))!
          const text = slice.querySelector('td')!
          return {
            rail: [...new Set(rows.map((r) => Math.round(r.lastElementChild!.getBoundingClientRect().x)))],
            row: getComputedStyle(slice).display,
            last: Math.round(slice.lastElementChild!.getBoundingClientRect().width),
            over: el.scrollWidth - el.clientWidth + (text.scrollWidth - text.clientWidth),
          }
        })
      try {
        await column(page, 800)
        const before = await drawn()
        expect(before.rail).toHaveLength(1)
        // The status rail: 192 px, so 176 px of status after its 16 px of padding.
        expect(before).toMatchObject({ row: 'table-row', last: 192, over: 0 })
        // A title with no space, far longer than the column: it wraps, and the rail stays.
        await log.evaluate((el) => el.querySelector('tr:has(td + td) td')!.append('x'.repeat(400)))
        expect(await drawn()).toEqual(before)

        for (const [width, row] of [[512, 'table-row'], [511, 'block'], [383, 'block']] as const) {
          await column(page, width)
          await until(`${row} rows in a ${width} px column`, async () => (await drawn()).row === row, h)
          expect((await drawn()).over, `nothing runs over at ${width} px`).toBe(0)
        }
      } finally {
        await column(page, undefined)
      }
    },
    RUN_MS,
  )
})
