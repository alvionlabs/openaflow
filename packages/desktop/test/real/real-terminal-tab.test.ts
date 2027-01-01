import { appendFileSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { START_TEXT_MAX, type GhStatus } from '@openaflow/model'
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
/** The server first asks `gh` at its second look, 30 s after the first repo. */
const GH_MS = 45_000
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

/**
 * The app's PATH, with a `gh` that is logged in and answers nothing, or the PRs of `prs.json` once a test writes it there. The machine's own asks GitHub, and its notice comes over
 * the page whenever that answers, also in the middle of a measured move. Windows takes only a `gh.exe`, so there the app asks the machine's own.
 * The CI runner's is not logged in, so its notice comes about 30 s after the first repo: a test that measures moves waits
 * for `ghAnswered` first.
 */
function fakeGh(dir: string): Record<string, string> {
  if (WIN) return {}
  const bin = join(dir, 'gh-bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n[ "$1 $2" = "pr list" ] && [ -f "${bin}/prs.json" ] && cat "${bin}/prs.json"\nexit 0\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  return { PATH: `${bin}:${process.env.PATH ?? ''}` }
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

/** Waits until `gh` has answered and the page shows it: a `gh` that is not ready puts a notice above the page. */
async function ghAnswered(h: Harness): Promise<void> {
  let gh = 'unknown' as GhStatus
  await until('the answer of gh on the Board', async () => (gh = (await getBoard(h)).gh) !== 'unknown', h, GH_MS)
  if (gh !== 'ok') await until('the gh notice', () => h.page.getByText(/gh isn't (installed|logged in)/).isVisible(), h)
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

/** Engineers of the clock-app's plan, with `calls` tool calls each, in the transcripts of its live session. */
async function writeEngineers(h: Harness, calls: number, slices: Record<string, 'done' | 'works'>): Promise<void> {
  const row = (await getBoard(h)).repos.find((r) => r.name === 'clock-app')!
  const session = row.hosted!.find((s) => s.state === 'live')!.liveSession!
  const dir = join(h.dir, 'claude', 'projects', projectDirName(row.path), session, 'subagents')
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  const line = (ago: number, type: string, message: object) => `${JSON.stringify({ type, cwd: row.path, timestamp: new Date(now - ago).toISOString(), message })}\n`
  for (const [slice, state] of Object.entries(slices)) {
    const use = (id: string, name: string, input: object) => ({ id, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] })
    const lines = [line(calls * 1000 + 1000, 'user', { role: 'user', content: `- **sprint slug:** ladder\n- **slice code:** ${slice}\n- **branch name:** ladder-${slice}` })]
    for (let i = calls; i > 0; i--) lines.push(line(i * 1000, 'assistant', use(`${slice}-${i}`, 'Read', { file_path: join(row.path, `${slice}-${i}.ts`) })))
    if (state === 'done') lines.push(line(500, 'assistant', { ...use(`${slice}-end`, 'SubagentHandback', { message: 'done' }), stop_reason: 'end_turn' }))
    writeFileSync(join(dir, `agent-${slice}.meta.json`), JSON.stringify({ agentType: 'pod:engineer' }))
    writeFileSync(join(dir, `agent-${slice}.jsonl`), lines.join(''))
  }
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

/** The width of the flow beside the side panel: 40% of both with their gap, and 320 px at least. */
const flowBeside = (flow: { x: number }, panel: { x: number; width: number }) => Math.round(Math.max(320, (panel.x + panel.width - flow.x) * 0.4))
const heightOf = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().height)

/** The New session page's form, and the link to it on the Next step card. */
const sessionForm = (page: Page) => page.locator('main form')
const startLink = (page: Page) => page.locator('[data-slot="next-step"]').getByRole('link', { name: 'New session' })
const terminalTab = (page: Page) => page.getByRole('tab', { name: 'Terminal' })
/** The whole terminal, with its line or its stop bar, is in the window. */
const inWindow = (page: Page) => page.locator('[data-slot="terminal-panel"]').evaluate((el) => {
  const { top, bottom } = el.getBoundingClientRect()
  return top >= 0 && bottom <= window.innerHeight + 1
})
/**
 * Scrolls to the terminal, as a user does. After a reload, the tab is under the window's edge, and xterm draws nothing while it is out
 * of view. The exception is one frame after its reset, so whether it has read the replay by then is chance.
 */
const toTerminal = (page: Page) => page.locator('[data-slot="term"]').evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
/** The terminal beside the flow, and the orange card, which opens it as every other card does. */
const split = (page: Page) => page.locator('[data-slot="flow-split"]')
const cardButton = (page: Page) => page.getByRole('button', { name: /needs you.*opens its terminal$/s })
type Sent = { resize: { cols: number; rows: number }[]; input: string[] }
/**
 * What the page has sent to its sessions since the last call: each size, which draws a session's screen again, and the keys.
 * A focus report (`ESC [ I` or `ESC [ O`) is no key: xterm sends one when the program asked for it, as Windows' ConPTY always does.
 */
const sent = (page: Page): Promise<Sent> =>
  page.evaluate(() => {
    type Message = { type?: string; cols: number; rows: number; data: string } | null
    const w = window as unknown as { sent?: Sent }
    if (w.sent === undefined) {
      const all: Sent = (w.sent = { resize: [], input: [] })
      const post = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (this: MessagePort, m: Message) {
        // React's own messages are null.
        if (m?.type === 'resize') all.resize.push({ cols: m.cols, rows: m.rows })
        if (m?.type === 'input' && m.data !== '\x1b[I' && m.data !== '\x1b[O') all.input.push(m.data)
        post.call(this, m)
      }
    }
    return { resize: w.sent.resize.splice(0), input: w.sent.input.splice(0) }
  })
/** From now on, until a reload, the page is slow: its timers with no delay, such as the one xterm reads its input in, run after some frames. */
const slowTimers = (page: Page) =>
  page.evaluate(() => {
    const set = window.setTimeout.bind(window)
    window.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => set(fn, ms || 100, ...args)) as typeof window.setTimeout
  })
const resizes = async (page: Page) => (await sent(page)).resize
/** Holds Enter down on a button, as a keyboard repeats it, until the focus is in the terminal and well after. Answers what reached a session. */
async function holdEnter(h: Harness, button: Locator): Promise<string[]> {
  const { page } = h
  await button.focus()
  await sent(page)
  await page.keyboard.down('Enter')
  await sleep(300)
  for (let after = 0; after < 15; ) {
    await page.keyboard.down('Enter')
    await sleep(33)
    if (await inTerminal(page)) after++
  }
  await page.keyboard.up('Enter')
  await sleep(100)
  return (await sent(page)).input
}
/** Clicks the button and records each frame from there, for `ms`. `again`: a second click, so long after the first. */
const framesOf = (page: Page, name: RegExp, ms = 500, again?: number) =>
  page.evaluate(
    async ([source, ms, again]) => {
      const button = () => [...document.querySelectorAll<HTMLElement>('main button')].find((b) => new RegExp(source).test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
      const frames: { at: number; flow: number; card: [left: number, right: number]; out: number; term: number | undefined; still: number[] }[] = []
      const start = performance.now()
      const first = button()
      first.click()
      for (let isAgain = again === null; ; ) {
        await new Promise(requestAnimationFrame)
        const at = performance.now() - start
        if (!isAgain && at >= again!) {
          isAgain = true
          first.click()
        }
        // After this frame's layout, as it is drawn.
        await new Promise((r) => setTimeout(r))
        const canvas = box('[data-slot="flow-canvas"]')!
        // The pressed card, or the orange one.
        const cards = [...document.querySelectorAll<HTMLElement>('button[data-slot="canvas-card"]')]
        const card = (cards.find((c) => new RegExp(source).test(c.textContent!)) ?? cards.find((c) => c.dataset['state'] === 'you'))?.getBoundingClientRect() ?? new DOMRect()
        frames.push({
          at,
          flow: Math.round(canvas.width),
          card: [card.left - canvas.left, canvas.right - card.right],
          out: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          term: box('[data-slot="term"]')?.width,
          still: [scrollY, box('main h1')!.top, canvas.left, canvas.top, box('[data-slot="next-step"]')!.top, box('[data-slot="next-step"]')!.width],
        })
        if (at > ms) return frames
      }
    },
    [name.source, ms, again ?? null] as const,
  )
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
    h = await launchHarness({ dir: appDir, env: { OPENAFLOW_CLAUDE_BIN: bin, ...fakeGh(dir) } })
    await h.page.setViewportSize({ width: 1280, height: 900 }).catch(() => {})
    // Add the repo through the API, as the page does: the preload adds the token.
    const added = await pageRequest(h.page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: repo }) })
    expect(added.status).toBe(201)
    await until('the repo page with New session', () => startLink(h.page).isVisible(), h)
  }, RUN_MS)

  afterAll(async () => {
    await h?.close()
    if (appDir) await removeWithRetry(appDir)
    if (dir) rmSync(dir, { recursive: true, force: true })
  }, RUN_MS)

  test(
    'the New session page by keys',
    async () => {
      const { page } = h
      const focused = () => page.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').trim())
      const inText = () => page.evaluate(() => document.activeElement?.matches('main form textarea') === true)
      // The + of the repo opens the page with that repo, with the focus in the text.
      await page.getByRole('link', { name: 'New session in notes-app' }).focus()
      await page.keyboard.press('Enter')
      await until('focus in the text field', inText, h)
      const form = sessionForm(page)
      const repo = form.getByRole('combobox', { name: 'Repo' })
      expect(await repo.innerText()).toContain('notes-app')
      const picked = () => form.locator('button[aria-pressed="true"]').allInnerTexts()
      expect(await picked()).toEqual([])

      // The skills are one tab stop. The arrow keys move, and Space picks.
      await page.keyboard.type('add a clock')
      await page.keyboard.press('Tab')
      await until('focus on Plan', async () => (await focused()) === 'Plan', h)
      await page.keyboard.press('ArrowRight')
      await until('focus on Task', async () => (await focused()) === 'Task', h)
      expect(await picked()).toEqual([])
      await page.keyboard.press('Space')
      await until('Task picked', async () => (await picked()).join() === 'Task' && (await focused()) === 'Task', h)
      await page.keyboard.press('Tab')
      await until('focus on Start', async () => (await focused()) === 'Start', h)

      // The text gets another width when the page's font comes, so that must come first.
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      // Nothing moves when a skill's line, or the line about a text that is too long, comes and goes. Both texts fill the field.
      const places = () => form.locator('textarea, button').evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())))
      const text = form.getByRole('textbox')
      // Words, not one long word: Chromium takes seconds to break that into lines. No space at the end, which wouldn't count.
      const words = (length: number) => `${'slow '.repeat(length / 5).slice(0, -1)}s`
      const wide = page.viewportSize()!
      for (const width of [320, 375, 640, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await form.getByRole('button', { name: 'Task' }).click()
        await text.fill(words(START_TEXT_MAX))
        expect(await picked()).toEqual([])
        const before = await places()
        for (const name of ['Plan', 'Task', 'Ship', 'Research', 'Idea']) {
          await form.getByRole('button', { name }).click()
          expect(await places(), `${name} at ${width} px`).toEqual(before)
        }
        await text.fill(words(START_TEXT_MAX + 40_000))
        await until('Start off', () => form.getByRole('button', { name: 'Start' }).isDisabled(), h)
        expect(await places(), `too long at ${width} px`).toEqual(before)
        await form.getByRole('button', { name: 'Idea' }).click()
        expect(await places(), `no skill at ${width} px`).toEqual(before)
        await form.getByRole('button', { name: 'Task' }).click()
      }
      await page.setViewportSize(wide)
      await text.fill('add a clock')

      // The repo list opens over the heading, never over the text.
      await repo.focus()
      await page.keyboard.press('Enter')
      const list = page.locator('[data-slot="select-content"]')
      await until('the open list', () => list.isVisible(), h)
      await sleep(300)
      const [menu, field] = [(await list.boundingBox())!, (await form.getByRole('textbox').boundingBox())!]
      expect(menu.y).toBeGreaterThanOrEqual(0)
      expect(menu.y + menu.height).toBeLessThanOrEqual(field.y)
      await page.keyboard.press('Escape')
      await until('the list closed', async () => (await page.getByRole('listbox').count()) === 0, h)

      // A reload keeps the page, the text, and the pick. Back leaves the page.
      await page.reload()
      await until('the page after the reload', () => form.isVisible(), h)
      expect([await form.getByRole('textbox').inputValue(), await picked()]).toEqual(['add a clock', ['Task']])
      await page.goBack()
      await until('the page of the repo', () => startLink(page).isVisible(), h)
    },
    RUN_MS,
  )

  test(
    'the tab shows a live session',
    async () => {
      const { page } = h
      await startLink(page).click()
      const form = sessionForm(page)
      await form.getByRole('button', { name: 'Plan' }).click()
      await form.getByRole('textbox').fill('add a clock')
      await form.getByRole('button', { name: 'Start' }).click()
      // The started session opens beside the flow, with the focus in it: typed text goes to it with no click.
      await until('the terminal beside the flow', () => split(page).isVisible(), h)
      await until('the fake claude in xterm', async () => (await screen(page)).includes('ready>'), h)
      await until('focus in xterm after the start', () => inTerminal(page), h)
      await page.keyboard.type('hello')
      await page.keyboard.press('Enter')
      await until('the echo', async () => (await screen(page)).includes('got:hello'), h)
      // The handle gives the terminal more or less room, and stops while both sides are still readable.
      const handle = page.getByRole('separator', { name: 'Resize the run flow and the panel beside it' })
      const widths = async () => {
        const [flow, panel] = [await page.locator('[data-slot="flow-canvas"]').boundingBox(), await split(page).boundingBox()]
        return { flow: Math.round(flow!.width), panel: Math.round(panel!.width) }
      }
      const drag = async (by: number) => {
        const at = (await handle.boundingBox())!
        const [x, y] = [at.x + at.width / 2, at.y + at.height / 2]
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + by, y, { steps: 5 })
        await page.mouse.up()
        await sleep(400)
      }
      const usual = await widths()
      await drag(-900)
      expect((await widths()).flow, 'the narrowest flow').toBe(320)
      expect((await fitGap(page))!.right, 'the terminal fits its new width').toBeGreaterThanOrEqual(-0.5)
      await drag(900)
      expect((await widths()).panel, 'the narrowest terminal').toBe(432)
      expect((await fitGap(page))!.right, 'the terminal fits its new width').toBeGreaterThanOrEqual(-0.5)
      await handle.dblclick()
      expect(await widths()).toEqual(usual)
      // The rest is about the tab. On a slow page it is still empty when the user scrolls to it, and then it must draw.
      await slowTimers(page)
      await terminalTab(page).click()
      await until('the Terminal tab, open', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await sleep(500)
      await toTerminal(page)
      await until('the replay in the tab', async () => (await screen(page)).includes('got:hello'), h)
      await until('the split gone', async () => (await split(page).count()) === 0, h)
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

      // A reload keeps the tab open and replays the screen once.
      await page.reload()
      await until('the Terminal tab after the reload', async () => (await terminalTab(page).getAttribute('aria-selected')) === 'true', h)
      await toTerminal(page)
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
      // Claude waits for a first message, so the Start card is orange, and the terminal goes beside it, out of the tab.
      await cardButton(page).waitFor()
      await page.getByRole('heading', { level: 1 }).focus()
      expect(await inTerminal(page)).toBe(false)
      // By a held key, which is no answer to Claude.
      expect(await holdEnter(h, open)).toEqual([])
      expect(await split(page).isVisible()).toBe(true)
      expect(await terminalTab(page).getAttribute('aria-selected')).toBe('false')
      await page.keyboard.type('focus1')
      await page.keyboard.press('Enter')
      await until('the echo of focus1', async () => (await screen(page)).includes('got:focus1'), h)

      // Already open there: the focus goes back into it.
      await page.getByRole('heading', { level: 1 }).focus()
      await open.click()
      await until('focus in xterm (open already)', () => inTerminal(page), h)
      await page.keyboard.type('focus2')
      await page.keyboard.press('Enter')
      await until('the echo of focus2', async () => (await screen(page)).includes('got:focus2'), h)

      // Pressing the tab itself is not Open terminal: it takes no focus.
      await terminalTab(page).click()
      await until('the Terminal tab, open, and in the window', () => inWindow(page), h)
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
        // The flow is above the terminal, so the row can be below the window's end.
        row.scrollIntoView({ block: 'nearest' })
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
    'ended and archived',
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
      expect(await bar.innerText()).toMatch(/stopped at \d\d:\d\d\./)
      // Wait out a Board rebuild, so a late resume check would show.
      await sleep(1_500)
      expect(await bar.locator('[data-slot="status"]').innerText()).toBe('Ended · Claude exited')
      expect(await page.locator('[data-slot="terminal-panel"]').innerText()).not.toContain("Can't resume")
      expect(await bar.getByRole('button').allInnerTexts()).toEqual(['Resume', 'Archive'])

      // Nothing runs over in a narrow column. The faded screen is 40% of the window's height in every column.
      try {
        for (const width of [343, 512]) {
          await column(page, width)
          await until(`the stop bar in a ${width} px column`, async () => bar.evaluate((el, w) => el.getBoundingClientRect().width <= w && el.scrollWidth <= el.clientWidth, width), h)
          expect(Math.abs((await heightOf(page, '[data-slot="term"]')) - (await page.evaluate(() => window.innerHeight)) * 0.4), `the faded box at ${width} px`).toBeLessThan(1)
        }
      } finally {
        await column(page, undefined)
      }

      // Resume: the same Claude session starts again in a new terminal, the bar leaves, and focus goes into the new
      // terminal. Then it ends again, for Archive below.
      {
        expect(await holdEnter(h, bar.getByRole('button', { name: 'Resume' }))).toEqual([])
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

      const name = await page.locator('main h1').innerText()
      expect(await bar.innerText()).toContain(name)
      await bar.getByRole('button', { name: 'Archive' }).click()
      await until('the message with the run', async () => (await page.locator('[data-slot="archive-message"]').innerText()).includes(name), h)
      await until('the Terminal tab gone', async () => (await terminalTab(page).count()) === 0, h)
      expect(await page.locator('[data-slot="stop-bar"]').count()).toBe(0)
      // Focus goes to the run title, not to the page body.
      expect(await page.evaluate(() => document.activeElement?.matches('main h1') === true)).toBe(true)
      // The repo row offers New session again.
      await until('New session on the card again', () => startLink(page).isVisible(), h)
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

  test(
    'the terminal beside the flow',
    async () => {
      const { page } = h
      const clock = join(dir, 'clock-app')
      cpSync(join(DESKTOP, '..', 'model', 'fixtures', 'chess-web'), clock, { recursive: true })
      expect((await pageRequest(page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: clock }) })).status).toBe(201)
      // Its notice moves the whole page, so it must not come in the middle of a measured move.
      await ghAnswered(h)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.getByRole('link', { name: 'New session in clock-app' }).click()
      const form = sessionForm(page)
      await form.getByRole('textbox').fill('add a clock')
      expect(await holdEnter(h, form.getByRole('button', { name: 'Start' }))).toEqual([])

      // Right after Start: the flow and the terminal are both in view, and the page didn't scroll.
      await until('focus in the terminal after the start', () => inTerminal(page), h)
      const flow = page.locator('[data-slot="flow-canvas"]')
      const [left, right] = [(await flow.boundingBox())!, (await split(page).boundingBox())!]
      const beside = flowBeside(left, right)
      expect(beside).toBeGreaterThan(320)
      expect([Math.round(left.width), left.height, Math.round(right.x - left.x - left.width), right.y, right.height]).toEqual([beside, 500, 16, left.y, 500])
      expect([await page.evaluate(() => scrollY), left.y + left.height < 900]).toEqual([0, true])
      await until('a fit in the split', async () => fits((await boxFit(page))!), h)

      // Its session takes the plan and asks: the flow has its other cards, and the same terminal stays.
      await split(page).locator('[data-slot="term"]').evaluate((el) => el.setAttribute('data-same', ''))
      const same = page.locator('[data-slot="term"][data-same]')
      await page.keyboard.type('ask /pod:autopilot sparring-ladder')
      await page.keyboard.press('Enter')
      await until('the orange card of the plan', async () => (await cardButton(page).count()) === 1 && (await cardButton(page).innerText()).includes('has a question'), h)
      await until('the flow of the plan', async () => (await page.locator('[data-slot="flow-card"]').count()) > 3, h)
      expect([await same.count(), await inTerminal(page)]).toEqual([1, true])
      // The canvas goes to the new current card on its own.
      await until('the card in the middle of the canvas', async () => {
        const [box, card] = [(await flow.boundingBox())!, (await cardButton(page).boundingBox())!]
        return Math.abs(card.x + card.width / 2 - box.x - box.width / 2) < 1
      }, h)

      // Each move: nothing outside the box moves, nothing runs over, and the card stays in the canvas.
      type Frames = Awaited<ReturnType<typeof framesOf>>
      const smooth = (frames: Frames, what: string) => {
        for (const f of frames) {
          expect(f.still, what).toEqual(frames[0]!.still)
          expect(f.out, what).toBe(0)
          expect(Math.min(...f.card), `${what}: the card at ${Math.round(f.at)} ms, the flow ${f.flow} px`).toBeGreaterThanOrEqual(-1)
        }
        // The terminal has one width all the way.
        expect(new Set(frames.flatMap((f) => (f.term === undefined ? [] : [Math.round(f.term)]))).size, what).toBeLessThanOrEqual(1)
      }
      const widths = (frames: Frames) => new Set(frames.map((f) => f.flow))
      const close = /^Close the terminal$/
      const card = /needs you.*opens its terminal$/
      await resizes(page)
      // Whatever this machine's own setting says.
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const closing = await framesOf(page, close)
      smooth(closing, 'closing')
      expect(widths(closing).size).toBeGreaterThan(3)
      expect(closing.at(-1)!.flow).toBeGreaterThan(900)
      expect([await split(page).count(), await resizes(page)]).toEqual([0, []])
      expect(await cardButton(page).evaluate((el) => el === document.activeElement)).toBe(true)

      /** Presses at a place, goes `by` px, and lets go. Answers how far the flow moved. */
      const at = (await cardButton(page).boundingBox())!
      const middle = at.y + at.height / 2
      const drag = async (x: number, y: number, by: readonly [number, number], button: 'left' | 'middle' = 'left') => {
        const from = (await cardButton(page).boundingBox())!
        await page.mouse.move(x, y)
        await page.mouse.down({ button })
        await page.mouse.move(x + by[0], y + by[1], { steps: 5 })
        const to = (await cardButton(page).boundingBox())!
        await page.mouse.up({ button })
        // The canvas drops a click that comes with the end of a drag, for one timer.
        await sleep(100)
        return [Math.round(to.x - from.x), Math.round(to.y - from.y)]
      }
      // A press on the card never drags the flow: one that moves a little and ends on the card is a click, and one that
      // ends elsewhere is nothing.
      expect([await drag(at.x + 90, middle, [0, 110]), await drag(at.x + 90, middle, [90, 40], 'middle'), await split(page).count()]).toEqual([[0, 0], [0, 0], 0])
      expect(await drag(at.x + 90, middle, [15, 8])).toEqual([0, 0])
      await until('focus in the terminal after a press that moved', () => inTerminal(page), h)
      await split(page).getByRole('button', { name: 'Close the terminal' }).click()
      await until('the flow at rest', async () => (await split(page).count()) === 0 && Math.abs((await cardButton(page).boundingBox())!.x - at.x) < 1, h)
      // Between two cards, and on the empty background, a drag pans. The view is then the user's own.
      expect(await drag(at.x - 22, middle, [30, 20])).toEqual([30, 20])
      expect(await drag(at.x + 90, at.y - 120, [60, 20])).toEqual([60, 20])
      // Also with the middle button, which would scroll the page too on Windows.
      expect([await drag(at.x + 90, at.y - 120, [40, 30], 'middle'), await page.evaluate(() => scrollY)]).toEqual([[40, 30], 0])
      // Ctrl and the wheel over the card still zooms.
      const wide = (await cardButton(page).boundingBox())!
      await page.mouse.move(wide.x + 90, wide.y + 40)
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, 100)
      await page.keyboard.up('Control')
      await until('a smaller card', async () => (await cardButton(page).boundingBox())!.width < wide.width - 5, h)
      await resizes(page)
      // Moved out of view, the card comes back when the Tab key reaches it.
      const box = (await flow.boundingBox())!
      const canvas = page.getByRole('group', { name: 'Run flow canvas' })
      await canvas.focus()
      for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowRight')
      expect((await cardButton(page).boundingBox())!.x).toBeLessThan(box.x)
      await page.getByRole('button', { name: 'Go to the current step' }).focus()
      // Other cards come before it.
      for (let i = 0; i < 8 && !(await cardButton(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
      expect(await cardButton(page).evaluate((el) => el === document.activeElement)).toBe(true)
      await until('the focused card in view', async () => {
        const b = (await cardButton(page).boundingBox())!
        return b.x >= box.x && b.x + b.width <= box.x + box.width && b.y >= box.y && b.y + b.height <= box.y + box.height
      }, h)
      await sleep(250)

      const opening = await framesOf(page, card)
      smooth(opening, 'opening')
      expect(widths(opening).size, JSON.stringify(opening.map((f) => [Math.round(f.at), f.flow]))).toBeGreaterThan(3)
      expect(opening.at(-1)!.flow).toBe(beside)
      await until('focus in the terminal', () => inTerminal(page), h)
      const opened = await resizes(page)
      expect(opened).toHaveLength(1)
      await until('a fit after the move', async () => fits((await boxFit(page))!), h)
      expect((await boxFit(page))!.rows).toBe(opened[0]!.rows)

      // A press during the move turns it around: the open one keeps its terminal, and one that never opened makes none.
      await split(page).locator('[data-slot="term"]').evaluate((el) => el.setAttribute('data-same', ''))
      const backOpen = await framesOf(page, card, 600, 90)
      smooth(backOpen, 'closing, then opening')
      expect([backOpen.at(-1)!.flow, Math.max(...widths(backOpen)) > beside + 10, await same.count(), await resizes(page)]).toEqual([beside, true, 1, []])
      await framesOf(page, close)
      const backClosed = await framesOf(page, card, 600, 90)
      smooth(backClosed, 'opening, then closing')
      expect([Math.min(...widths(backClosed)) < 900, backClosed.at(-1)!.flow > 900, await split(page).count(), await resizes(page)]).toEqual([true, true, 0, []])

      // A real press, and keys that reach the session. The page's canvas handle resizes it once, at the end.
      await cardButton(page).click()
      await until('focus in the terminal again', () => inTerminal(page), h)
      expect(await resizes(page)).toHaveLength(1)
      const handle = (await page.getByRole('separator', { name: 'Resize the run flow canvas' }).boundingBox())!
      await page.mouse.move(handle.x + 100, handle.y + 4)
      await page.mouse.down()
      await page.mouse.move(handle.x + 100, handle.y + 104, { steps: 10 })
      await sleep(200)
      expect(await resizes(page)).toEqual([])
      await page.mouse.up()
      await sleep(300)
      expect(await resizes(page)).toHaveLength(1)
      expect((await split(page).boundingBox())!.height).toBe(600)
      expect(fits((await boxFit(page))!)).toBe(true)
      await page.getByRole('separator', { name: 'Resize the run flow canvas' }).dblclick()

      // With reduced motion, everything is there in the first frame.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      try {
        expect([...widths(await framesOf(page, close))]).toHaveLength(1)
        await resizes(page)
        expect([...widths(await framesOf(page, card))]).toEqual([beside])
        await until('focus in the terminal with reduced motion', () => inTerminal(page), h)
        expect(await resizes(page)).toHaveLength(1)

        // After keys in the terminal, a middle press on a card that is partly out of view: the card stays under the pointer,
        // and the focus leaves the terminal, where the button would paste on Linux.
        await canvas.focus()
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
        const cardX = async () => Math.round((await cardButton(page).boundingBox())!.x - left.x)
        await until('the card partly out of view', async () => (await cardX()) < -50, h)
        const cut = await cardX()
        await split(page).locator('[data-slot="term"]').click()
        await page.keyboard.type('x')
        await page.keyboard.press('Backspace')
        const y = (await cardButton(page).boundingBox())!.y
        await drag(left.x + 60, y + 42, [5, 5], 'middle')
        expect([await cardX(), await inTerminal(page)]).toEqual([cut, false])
      } finally {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
      }

      // Enter held on the card opens the split, and never answers the question. A new press does.
      await split(page).getByRole('button', { name: 'Close the terminal' }).click()
      await until('the split closed', async () => (await split(page).count()) === 0, h)
      expect(await holdEnter(h, cardButton(page))).toEqual([])
      expect([await split(page).count(), await cardButton(page).count()]).toEqual([1, 1])

      // The answer reaches Claude. It goes on, and the terminal stays. Close gives the focus to the card, which isn't orange any more.
      await page.keyboard.type('the blue one')
      await page.keyboard.press('Enter')
      await until('the answer', async () => (await screen(page)).includes('got:the blue one'), h)
      await until('the card goes on', async () => (await cardButton(page).count()) === 0, h)
      expect(await inTerminal(page)).toBe(true)
      await split(page).getByRole('button', { name: 'Close the terminal' }).click()
      expect(await page.evaluate(() => document.activeElement?.matches('[data-slot="canvas-card"]:not([data-state="you"])') === true)).toBe(true)
      await until('the split gone', async () => (await split(page).count()) === 0, h)

      // At 800 px the terminal goes under the flow, and the page scrolls just until it is in view.
      await terminalTab(page).click()
      await toTerminal(page)
      await until('the terminal in its tab', async () => (await screen(page)).includes('got:the blue one'), h)
      await page.locator('[data-slot="term"]').click()
      await page.keyboard.type('ask again')
      await page.keyboard.press('Enter')
      await until('the orange card again', async () => (await cardButton(page).count()) === 1, h)
      try {
        await page.setViewportSize({ width: 800, height: 700 })
        // The terminal in the tab takes the new size first. On Windows it asks the host, and gets the size a moment later.
        await until('a new size in the tab at 800 px', async () => (await resizes(page)).length > 0, h)
        await until('a fit in the tab at 800 px', async () => fits((await boxFit(page))!), h)
        await sleep(200)
        await page.evaluate(() => scrollTo(0, 0))
        await resizes(page)
        await cardButton(page).click()
        await until('focus in the terminal under the flow', () => inTerminal(page), h)
        await until('the terminal in view', async () => {
          const [over, under] = [(await flow.boundingBox())!, (await split(page).boundingBox())!]
          return under.y >= over.y + over.height && under.width === over.width && Math.abs(under.y + under.height - 700) < 1.5
        }, h)
        expect(await resizes(page)).toHaveLength(1)
        await split(page).getByRole('button', { name: 'Close the terminal' }).click()
        await until('the split gone from under the flow', async () => (await split(page).count()) === 0, h)
        expect(await resizes(page)).toEqual([])
      } finally {
        await page.setViewportSize({ width: 1280, height: 900 })
      }
    },
    RUN_MS + GH_MS,
  )
  test(
    'the side panel',
    async () => {
      const { page } = h
      // Claude goes on with the run of the last test, and one engineer works.
      await cardButton(page).click()
      await until('focus in the terminal', () => inTerminal(page), h)
      await page.keyboard.type('go on')
      await page.keyboard.press('Enter')
      await until('the answer', async () => (await screen(page)).includes('got:go on'), h)
      await split(page).getByRole('button', { name: 'Close the terminal' }).click()
      await until('the panel gone', async () => (await split(page).count()) === 0, h)
      await writeEngineers(h, 60, { L1: 'done', H1: 'done', T1: 'works' })
      const agent = page.getByRole('button', { name: /Tune the step table.*opens its terminal$/s })
      await until('the card of the engineer', async () => (await agent.count()) === 1, h)
      const flow = page.locator('[data-slot="flow-canvas"]')
      // This run needs nothing now, so the banner of another run comes over it. That moves the page once, before any press.
      const top = async () => (await flow.boundingBox())!.y
      await until('a page at rest', async () => {
        const was = await top()
        await sleep(700)
        return (await top()) === was
      }, h)
      const boxes = async () => [(await flow.boundingBox())!, (await split(page).boundingBox())!, (await agent.boundingBox())!] as const
      const inFlow = (box: { x: number; y: number; width: number; height: number }, card: typeof box) =>
        card.x >= box.x && card.x + card.width <= box.x + box.width && card.y >= box.y && card.y + card.height <= box.y + box.height
      const closeTerminal = async () => {
        await split(page).getByRole('button', { name: 'Close the terminal' }).click()
        await until('the panel gone again', async () => (await split(page).count()) === 0, h)
      }

      // The card of an engineer at work opens Claude's terminal beside the flow, and its session gets one size.
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await resizes(page)
      const opening = await framesOf(page, /Tune the step table/)
      for (const f of opening) {
        expect([f.still, f.out]).toEqual([opening[0]!.still, 0])
        expect(Math.min(...f.card), `the card at ${Math.round(f.at)} ms`).toBeGreaterThanOrEqual(-1)
      }
      expect(new Set(opening.map((f) => f.flow)).size).toBeGreaterThan(3)
      await until('focus in the terminal of the engineer', () => inTerminal(page), h)
      const [left, right, card] = await boxes()
      expect([Math.round(left.width), Math.round(right.x - left.x - left.width), right.y, right.height, inFlow(left, card)]).toEqual([flowBeside(left, right), 16, left.y, left.height, true])
      expect(fits((await boxFit(page))!)).toBe(true)
      expect(await resizes(page)).toHaveLength(1)
      await closeTerminal()
      expect(await agent.evaluate((el) => el === document.activeElement)).toBe(true)
      expect(await holdEnter(h, agent)).toEqual([])
      expect(await split(page).count()).toBe(1)

      // Another card of the same session keeps the terminal, and takes the mark.
      await sleep(300)
      await split(page).locator('[data-slot="term"]').evaluate((el) => el.setAttribute('data-same', ''))
      await resizes(page)
      const merge = page.getByRole('button', { name: /^Merge \(.*opens its terminal$/s }).first()
      await merge.click()
      await until('focus in the same terminal', () => inTerminal(page), h)
      expect([await page.locator('[data-same]').count(), await resizes(page), await merge.getAttribute('aria-expanded'), await agent.getAttribute('aria-expanded')]).toEqual([1, [], 'true', 'false'])
      // From the terminal to the list, whose rows open nothing, and Escape closes that.
      // The narrow flow shows the marked card, so the stack can be out of view.
      await page.getByRole('button', { name: 'Fit the whole flow' }).click()
      await sleep(300)
      await page.getByRole('button', { name: /opens the list$/ }).click()
      await until('the list', async () => (await split(page).getByRole('listitem').count()) === 5, h)
      expect([await page.locator('[data-slot="term"]').count(), await split(page).getByRole('button').count()]).toEqual([0, 1])
      await split(page).getByRole('listitem').first().click()
      expect(await split(page).getByRole('listitem').count()).toBe(5)
      await page.keyboard.press('Escape')
      await until('the panel closed by Escape', async () => (await split(page).count()) === 0, h)

      // Under the flow at 800 px, and the page scrolls just until it is in view.
      try {
        await page.setViewportSize({ width: 800, height: 700 })
        await sleep(200)
        await page.evaluate(() => scrollTo(0, 0))
        await agent.click()
        await until('the terminal in view', async () => {
          const [over, under, card] = await boxes()
          return (await inTerminal(page)) && under.y >= over.y + over.height && under.width === over.width && Math.abs(under.y + under.height - 700) < 1.5 && inFlow(over, card)
        }, h)
      } finally {
        await page.setViewportSize({ width: 1280, height: 900 })
      }

      // The session ends: a card still opens its last screen, with Resume.
      const row = (await getBoard(h)).repos.find((r) => r.name === 'clock-app')!
      const { liveSession } = row.hosted!.find((s) => s.state === 'live')!
      writeFileSync(join(h.dir, 'claude', 'projects', projectDirName(row.path), `${liveSession}.jsonl`), `${JSON.stringify({ type: 'user', cwd: row.path, message: { role: 'user', content: 'x' } })}\n`)
      await page.locator('[data-slot="term"]').click()
      await page.keyboard.type('bye')
      await page.keyboard.press('Enter')
      const resume = split(page).getByRole('button', { name: 'Resume' })
      await until('the stop bar', () => resume.isVisible(), h)
      await split(page).getByRole('button', { name: 'Close the terminal' }).click()
      await until('the panel gone after the end', async () => (await split(page).count()) === 0, h)
      await merge.click()
      await until('the last screen with Resume', async () => (await resume.isVisible()) && (await screen(page)).includes('got:go on'), h)
    },
    RUN_MS,
  )

  test.runIf(!WIN)(
    'text that is not sent',
    async () => {
      const { page } = h
      const half = join(dir, 'half-app')
      cpSync(repo, half, { recursive: true })
      const branch = join(half, '.git', 'refs', 'heads', 'task-half')
      mkdirSync(join(half, '.git', 'refs', 'heads'), { recursive: true })
      writeFileSync(branch, `${'a'.repeat(40)}\n`)
      expect((await pageRequest(page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: half }) })).status).toBe(201)
      await page.getByRole('link', { name: 'New session in half-app' }).click()
      await sessionForm(page).getByRole('button', { name: 'Task' }).click()
      await sessionForm(page).getByRole('textbox').fill('fix the half')
      await sessionForm(page).getByRole('button', { name: 'Start' }).click()
      await until('focus in the terminal after the start', () => inTerminal(page), h)
      const row = async () => (await getBoard(h)).repos.find((r) => r.name === 'half-app')!
      await until('the session with its first hook line', async () => (await row()).hosted?.[0]?.hooked === true, h)
      const { marker, liveSession } = (await row()).hosted![0]!

      // Its engineer built task-half, and the turn ended with nothing at work.
      const agents = join(h.dir, 'claude', 'projects', projectDirName((await row()).path), liveSession, 'subagents')
      mkdirSync(agents, { recursive: true })
      const line = (type: string, message: object) => `${JSON.stringify({ type, cwd: half, timestamp: new Date().toISOString(), message })}\n`
      writeFileSync(join(agents, 'agent-e1.meta.json'), JSON.stringify({ agentType: 'pod:engineer' }))
      const handBack = { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'SubagentHandback', input: { message: 'done' } }], stop_reason: 'end_turn' }
      writeFileSync(join(agents, 'agent-e1.jsonl'), line('user', { role: 'user', content: '- **branch name:** task-half' }) + line('assistant', handBack))
      const hook = (event: string, more: object) =>
        appendFileSync(join(h.dir, 'cfg', 'hooks', `${marker}.jsonl`), `${JSON.stringify({ v: 1, at: Date.now(), payload: { hook_event_name: event, session_id: liveSession, ...more } })}\n`)
      hook('UserPromptSubmit', { prompt: 'x' })
      hook('Stop', { background_tasks: [], session_crons: [] })
      await until('the run of task-half', async () => (await row()).saved?.[0]?.ref === 'task-half', h)
      const { id } = (await row()).saved![0]!

      // Half-typed text: Archive by hand asks, and Cancel leaves all as it was.
      await page.keyboard.type('half typed')
      await until('the text on the screen', async () => (await screen(page)).includes('half typed'), h)
      const dialog = page.getByRole('dialog', { name: 'Archive "fix the half"?' })
      await until('the dialog about the text', async () => {
        if ((await dialog.count()) === 0) {
          await page.locator('#run-menu-trigger').click()
          await page.getByRole('menuitem', { name: 'Archive this run' }).click()
          await dialog.waitFor({ timeout: 10_000 })
        }
        // Claude's own turn can still count as work for a moment.
        if ((await dialog.innerText()).includes("text that you didn't send")) return true
        await page.keyboard.press('Escape')
        return false
      }, h, 90_000)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect([(await row()).saved?.map((r) => r.id), (await row()).hosted?.[0]?.state]).toEqual([[id], 'live'])

      // Its PR merges and pod cleans up: the page stays until the user leaves, and the session stays open after it.
      const at = new Date().toISOString()
      writeFileSync(join(dir, 'gh-bin', 'prs.json'), JSON.stringify([{ number: 7, state: 'MERGED', url: 'https://github.com/o/r/pull/7', headRefName: 'task-half', mergedAt: at, createdAt: at }]))
      rmSync(branch)
      await until('the Finished card', () => page.getByRole('heading', { name: 'Finished' }).isVisible(), h, 120_000)
      await page.getByRole('link', { name: 'New session in half-app' }).click()
      await until('the run in the Archive', async () => (await getBoard(h)).archive?.some((r) => r.id === id && r.by === 'finish') === true, h)
      expect(await page.locator('[data-slot="archive-message"]').innerText()).toBe('')
      await page.evaluate((hash) => void (location.hash = hash), `#/${(await row()).id}`)
      await terminalTab(page).waitFor({ timeout: 15_000 })
      if ((await terminalTab(page).getAttribute('aria-selected')) !== 'true') await terminalTab(page).click()
      await toTerminal(page)
      await until('the open session on the page of its repo', async () => (await screen(page)).includes('half typed'), h)
      expect((await row()).hosted?.map((s) => [s.marker, s.state])).toEqual([[marker, 'live']])

      // The user sends it, so the run of the session is live again. The page and its terminal stay, and nothing scrolls.
      await page.locator('[data-slot="term"] textarea').focus()
      const where = () => page.evaluate(() => [location.hash, scrollY, document.querySelector('[data-slot="term"]')!.getBoundingClientRect().top])
      const before = await where()
      await page.locator('[data-slot="term"]').evaluate((el) => void el.setAttribute('data-same', ''))
      await page.keyboard.press('Enter')
      hook('UserPromptSubmit', { prompt: 'half typed' })
      await until('the run back in the sidebar', async () => (await row()).saved?.length === 1, h)
      expect((await row()).saved).toEqual([expect.objectContaining({ id, name: 'fix the half', ref: 'task-half', sessions: [marker] })])
      expect((await getBoard(h)).archive?.some((r) => r.id === id)).toBe(false)
      const link = page.locator('#side').getByRole('link', { name: /fix the half/ })
      await link.waitFor()
      expect([await where(), await page.locator('[data-same]').count(), await inTerminal(page)]).toEqual([before, 1, true])
      // Its session closes while its page is open: nothing of it works any more, so it is finished again, and its page stays.
      await link.click()
      await until('the page of the run', async () => (await page.locator('main h1').innerText()) === 'fix the half' && (await screen(page)).includes('half typed'), h)
      await page.locator('[data-slot="term"] textarea').focus()
      writeFileSync(join(h.dir, 'claude', 'projects', projectDirName((await row()).path), `${liveSession}.jsonl`), '{"type":"user"}\n')
      await page.keyboard.type('bye')
      await page.keyboard.press('Enter')
      await until('the stop bar', () => page.locator('[data-slot="stop-bar"]').isVisible(), h)
      await until('the Finished card again', () => page.getByRole('heading', { name: 'Finished' }).isVisible(), h, 60_000)
      expect([await page.locator('main h1').innerText(), (await row()).saved?.map((r) => r.id)]).toEqual(['fix the half', [id]])
      expect(await page.locator('[data-slot="stop-bar"]').getByRole('button').allInnerTexts()).toEqual(['Resume', 'Archive'])
    },
    2 * RUN_MS,
  )
})
