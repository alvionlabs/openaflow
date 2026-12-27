import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { writeAppSession } from '@openaflow/model/testing'
import { projectDirName } from '@openaflow/server/testing'
import { launchLife, LAUNCH_MS, lifeUntil, makeLifeWorld, packagedApp, removeWithRetry, type Harness, type LifeWorld } from '../electron-harness.ts'

// The run screen's layout in the real Electron app: only a real browser has container queries, scrollbars, and a
// pointer capture. One app serves every test. Temp folders only; no session starts.
// `pnpm test:electron real-layout` runs this after `pnpm build`.

const WIDTH_KEY = 'openaflow-sidebar-width'
// Few enough for a list that fits a 760 px window, whose scrollbar would narrow the cards, and enough to scroll at 600.
const OTHERS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon']

const plan = (title: string) =>
  [`# Plan: ${title}`, '', '_Generated: 2026-10-28 · Status: active_', '', '## Goal', 'A plan for the layout tests.', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|--------|------|--------|------------|', '| first | First sprint | active | — |', '| second | Second sprint | planned | first |', ''].join('\n')

const sprint = [
  '# Sprint: First sprint',
  '',
  '_From plan: pod-docs/plans/side-by-side.md · Slug: first · Status: active · Generated: 2026-10-29_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | T1 | Clock | first-T1 | — | pending | — | — |',
  '| 1 | T2 | Sound | first-T2 | — | pending | — | — |',
  '| 2 | T3 | Hands | first-T3 | — | pending | — | T1, T2 |',
  '',
].join('\n')

/** The life repo with a plan and items that wait, which make a page that scrolls, and repos with no plan, whose cards have no repo line. */
function makeLayoutWorld(): LifeWorld {
  const w = makeLifeWorld()
  const docs = join(w.repo, 'pod-docs')
  mkdirSync(join(docs, 'plans'), { recursive: true })
  writeFileSync(join(docs, 'plans', 'side-by-side.md'), plan('Side by side'))
  mkdirSync(join(docs, 'sprints'), { recursive: true })
  writeFileSync(join(docs, 'sprints', 'first.md'), sprint)
  const waits = Array.from({ length: 12 }, (_, i) => `- \`[2026-10-19 · PENDING · orchestrator → human · plan: side-by-side]\` Question ${i + 1} waits for you. **Resolution:** pending`)
  writeFileSync(join(docs, 'handoff-queue.md'), ['# Handoff Queue', '', ...waits, ''].join('\n'))
  const others = OTHERS.map((name) => {
    const repo = join(w.dir, 'repos', name)
    mkdirSync(join(repo, 'pod-docs'), { recursive: true })
    writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
    writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
    return { path: repo }
  })
  writeFileSync(join(w.cfg, 'config.json'), JSON.stringify({ version: 1, repos: [{ path: w.repo }, ...others] }))
  writeAppSession(w.cfg, w.repo, ['side-by-side'])
  return w
}

type Box = { x: number; y: number; width: number; height: number }
const boxOf = async (l: Locator): Promise<Box> => {
  const box = await l.boundingBox()
  if (!box) throw new Error(`no box for ${String(l)}`)
  return box
}
const middle = (b: Box) => b.y + b.height / 2

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && packagedApp() === undefined)('real layout (unpackaged)', () => {
  let w: LifeWorld
  let h: Harness
  const side = () => h.page.getByRole('complementary')
  const main = () => h.page.getByRole('main')
  const handle = () => h.page.getByRole('separator', { name: 'Resize the sidebar' })
  const planCard = () => side().getByRole('listitem').filter({ has: h.page.getByRole('link', { name: /^Side by side/ }) })
  const repoCard = () => side().getByRole('listitem').filter({ has: h.page.getByRole('link', { name: /^alpha / }) })
  const status = (card: Locator) => card.locator('[data-slot="status"]')

  /** The window's outer size, as a user drags it. */
  const windowSize = (width: number, height: number, free = false) =>
    h.app.evaluate(
      ({ BrowserWindow }, s) => {
        const win = BrowserWindow.getAllWindows()[0]!
        if (win.isMaximized()) win.unmaximize()
        if (s.free) win.setMinimumSize(1, 1)
        win.setSize(s.width, s.height)
        return win.getSize()
      },
      { width, height, free },
    )

  /** The run's page after a load with this stored sidebar width, or none. */
  async function open(width?: number): Promise<void> {
    await h.page.evaluate(
      ([key, value]) => {
        if (value === undefined) localStorage.removeItem(key!)
        else localStorage.setItem(key!, value)
        localStorage.setItem('openaflow-tab', 'waiting')
      },
      [WIDTH_KEY, width === undefined ? undefined : String(width)],
    )
    await h.page.reload()
    await planCard().getByRole('link').click()
    await lifeUntil('the run', () => main().getByRole('heading', { level: 1, name: 'Side by side' }).isVisible(), 30_000, w)
    // Off the cards, so none is hovered.
    await h.page.mouse.move(700, 5)
  }

  /** Runs `check` while the page has a touch screen's media: `hover: none`. */
  async function onTouchScreen(check: () => Promise<void>): Promise<void> {
    const cdp = await h.page.context().newCDPSession(h.page)
    try {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await check()
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await cdp.detach()
    }
  }

  const page = () =>
    h.page.evaluate(() => {
      const e = document.documentElement
      return { scrollsDown: e.scrollHeight > e.clientHeight, sideways: e.scrollWidth - e.clientWidth, app: e.clientWidth }
    })

  beforeAll(async () => {
    w = makeLayoutWorld()
    h = await launchLife(w)
    await lifeUntil('the runs', async () => (await side().getByRole('listitem').count()) === OTHERS.length + 1, 60_000, w)
  }, LAUNCH_MS + 90_000)

  afterAll(async () => {
    await h?.close()
    if (w) await removeWithRetry(w.dir)
  }, 60_000)

  beforeEach(async () => {
    await windowSize(1200, 760)
  })

  test.each([undefined, 400])('the minimum window keeps the desktop layout (sidebar %s)', async (width) => {
    const min = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getMinimumSize())
    expect(min).toEqual([800, 600])
    // The window refuses to go under its minimum.
    expect(await windowSize(700, 500)).toEqual(min)
    await open(width)
    const p = await page()
    process.stderr.write(`real-layout › at the minimum window the page is ${p.app} px wide\n`)
    expect(p).toMatchObject({ scrollsDown: true, sideways: 0 })
    const [s, m] = [await boxOf(side()), await boxOf(main())]
    expect(s.width).toBe(width ?? 260)
    expect(m.x).toBeGreaterThanOrEqual(s.x + s.width)
    expect(m.y).toBe(s.y)
    expect(m.x + m.width).toBeLessThanOrEqual(p.app)
    expect(await handle().isVisible()).toBe(true)
    // The sidebar and its handle stay in view as the page scrolls.
    await h.page.evaluate(() => window.scrollTo(0, 300))
    expect((await boxOf(side())).y).toBe(0)
    expect((await boxOf(handle())).y).toBe(0)
    expect((await boxOf(main())).y).toBe(-300)
  })

  test('a window under the minimum stacks the sidebar, with no handle', async () => {
    await windowSize(740, 600, true)
    try {
      await open(400)
      const p = await page()
      expect(p.sideways).toBe(0)
      const [s, m] = [await boxOf(side()), await boxOf(main())]
      expect([s.x, s.width, m.x, m.width]).toEqual([0, p.app, 0, p.app])
      expect(m.y).toBe(s.y + s.height)
      expect(await handle().isVisible()).toBe(false)
      // The whole list shows: nothing scrolls inside the sidebar.
      const nav = side().getByRole('navigation', { name: 'Runs' })
      expect(await nav.evaluate((e) => getComputedStyle(e).overflowY)).toBe('visible')
      // Under 448 px the padding is less, and the list has no heading.
      const pads = () => Promise.all([side(), main()].map((l) => l.evaluate((e) => getComputedStyle(e).paddingLeft)))
      const heading = nav.getByText('Runs', { exact: true })
      expect([await pads(), await heading.isVisible()]).toEqual([['20px', '20px'], true])
      await windowSize(440, 600, true)
      await lifeUntil('a page under 448 px', async () => (await page()).app < 448, 5_000, w)
      expect([await pads(), await heading.isVisible()]).toEqual([['16px', '16px'], false])
      expect((await page()).sideways).toBe(0)
    } finally {
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(800, 600))
    }
  })

  test('dragging the sidebar', async () => {
    await open()
    const grab = await boxOf(handle())
    expect(grab.height).toBe(await h.page.evaluate(() => innerHeight))
    const ring = await h.page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--ring)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
    const line = () => handle().evaluate((e) => getComputedStyle(e, '::after').backgroundColor)
    const y = 300
    const drag = async (to: number) => {
      const at = await boxOf(handle())
      await h.page.mouse.move(at.x + at.width / 2, y)
      await h.page.mouse.down()
      await h.page.mouse.move(to, y + 60, { steps: 8 })
      // Off the handle, the drag keeps its cursor and its line, and selects no text.
      await lifeUntil('the line in a drag', async () => (await line()) === ring, 5_000, w)
      const during = await h.page.evaluate(() => {
        const under = [...document.querySelectorAll(':hover')].at(-1)!
        return { role: under.getAttribute('role'), cursor: getComputedStyle(under).cursor, selected: String(getSelection()) }
      })
      await h.page.mouse.up()
      return during
    }
    const width = async () => (await boxOf(side())).width
    expect(await line()).not.toBe(ring)
    await handle().hover()
    await lifeUntil('the line on hover', async () => (await line()) === ring, 5_000, w)
    await h.page.mouse.move(700, 5)

    expect(await drag(60)).toEqual({ role: 'separator', cursor: 'col-resize', selected: '' })
    expect(await width()).toBe(200)
    await h.page.reload()
    await lifeUntil('the sidebar', () => side().isVisible(), 30_000, w)
    expect(await width()).toBe(200)

    expect(await drag(900)).toEqual({ role: 'separator', cursor: 'col-resize', selected: '' })
    expect(await width()).toBe(400)
    await h.page.reload()
    await lifeUntil('the sidebar', () => side().isVisible(), 30_000, w)
    expect(await width()).toBe(400)
    expect(await handle().getAttribute('aria-valuenow')).toBe('400')

    // The keys show the same line.
    await handle().focus()
    await h.page.keyboard.press('Home')
    expect(await width()).toBe(260)
    await lifeUntil('the line on focus', async () => (await line()) === ring, 5_000, w)

    // On a touch screen, which has no hover, a drag shows it too.
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await onTouchScreen(async () => {
      expect((await drag(300)).role).toBe('separator')
      expect(await width()).toBe(300)
    })
  })

  // A card of a 257 px sidebar has 190 px of content.
  test.each([
    [260, 'on the title row'],
    [257, 'on the title row'],
    [256, 'under the name'],
    [200, 'under the name'],
  ])('a narrow card stacks: at %s px the status is %s', async (width, where) => {
    await open(width)
    const card = planCard()
    const [name, state, line] = [await boxOf(card.locator('b')), await boxOf(status(card)), await boxOf(card.locator('[data-slot="run-line"]'))]
    if (where === 'on the title row') {
      expect(state.x).toBeGreaterThan(name.x + name.width)
      expect(state.y).toBeLessThan(name.y + name.height)
      expect(state.width).toBeLessThanOrEqual(88)
    } else {
      expect(state.x).toBe(name.x)
      expect(state.y).toBeGreaterThanOrEqual(name.y + name.height)
    }
    expect(line.y).toBeGreaterThanOrEqual(state.y + state.height)
    // With no repo line, a card keeps an empty row for its ⋯ only where the status is on the title row.
    expect(await repoCard().locator('[data-slot="run-line"]').isVisible()).toBe(where === 'on the title row')
    const more = await boxOf(repoCard().getByRole('button'))
    if (where === 'under the name') expect(Math.abs(middle(more) - middle(await boxOf(status(repoCard()))))).toBeLessThan(1.5)
  })

  test('the status dots line up, with and without the Auto-continue icon', async () => {
    await open()
    const auto = main().getByRole('switch', { name: 'Auto-continue' })
    await auto.click()
    const icon = planCard().getByRole('img', { name: 'Auto-continue on' })
    await lifeUntil('the icon on the card', () => icon.isVisible(), 15_000, w)
    const [sign, state, other] = [await boxOf(icon), await boxOf(status(planCard())), await boxOf(status(repoCard()))]
    expect(state.x).toBe(other.x)
    expect(sign.x + sign.width).toBeLessThan(state.x)
    expect(Math.abs(middle(sign) - middle(state))).toBeLessThan(1)
    // Stacked, the icon stays beside the name, and the status is under it.
    await open(200)
    const [name, corner, under] = [await boxOf(planCard().locator('b')), await boxOf(icon), await boxOf(status(planCard()))]
    expect(corner.x).toBeGreaterThanOrEqual(name.x + name.width)
    expect(corner.y).toBeLessThan(name.y + name.height)
    expect(under.x).toBe(name.x)
    expect(under.y).toBeGreaterThanOrEqual(name.y + name.height)
    await auto.click()
    await lifeUntil('no icon', async () => (await icon.count()) === 0, 15_000, w)
  })

  test("a card's ⋯ shows on hover, on focus, and while its menu is open", async () => {
    await open()
    const more = repoCard().getByRole('button', { name: /^More for alpha/ })
    const shows = async (on: boolean, when: string) => lifeUntil(`⋯ ${on ? 'shown' : 'hidden'} ${when}`, async () => (await more.evaluate((e) => getComputedStyle(e).opacity)) === (on ? '1' : '0'), 5_000, w)
    await shows(false, 'at rest')
    await repoCard().hover()
    await shows(true, 'on hover')
    await h.page.mouse.move(700, 5)
    await shows(false, 'after the hover')
    await repoCard().getByRole('link').focus()
    await shows(true, 'on focus of the link')
    await h.page.keyboard.press('Tab')
    await h.page.keyboard.press('Enter')
    await lifeUntil('the menu', () => h.page.getByRole('menuitem', { name: 'Remove repo' }).isVisible(), 5_000, w)
    await shows(true, 'while its menu is open')
    await h.page.keyboard.press('Escape')
    await lifeUntil('the menu closed', async () => (await h.page.getByRole('menu').count()) === 0, 5_000, w)
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await shows(false, 'at rest again')

    // A touch screen has no hover: it always shows, with a 44 px target.
    await onTouchScreen(async () => {
      await shows(true, 'on a touch screen')
      expect(await more.evaluate((e) => [getComputedStyle(e, '::after').width, getComputedStyle(e, '::after').height])).toEqual(['44px', '44px'])
    })
  })

  test('muted words on the selected card take the text color', async () => {
    await open()
    const colorOf = (l: Locator) => l.evaluate((e) => getComputedStyle(e).color)
    const text = await colorOf(planCard().getByRole('link'))
    expect(await colorOf(planCard().locator('[data-slot="run-repo"]'))).toBe(text)
    expect(await colorOf(status(planCard()))).toBe(text)
    // A card at rest keeps its muted status, and hover takes the text color too.
    expect(await colorOf(status(repoCard()))).not.toBe(text)
    await repoCard().hover()
    expect(await colorOf(status(repoCard()))).toBe(text)
    // The pointer doesn't change the fill of the selected card.
    const fill = () => planCard().getByRole('link').evaluate((e) => getComputedStyle(e).backgroundColor)
    const raised = await fill()
    await planCard().hover()
    expect(await fill()).toBe(raised)
    expect(await repoCard().getByRole('link').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(raised)
  })

  test('the open card on the wave board shows its status in the text color', async () => {
    await open()
    await h.page.evaluate(() => (location.hash = `${location.hash}/board`))
    // T3 waits in a later wave. The plan's session has ended, so wave 1 needs you, and that status is never muted.
    const card = main().getByRole('button', { name: /^T3:/ })
    await lifeUntil('the wave board', () => card.isVisible(), 15_000, w)
    const colors = () => card.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e.querySelector('[data-slot="status"]')!).color])
    const [text, muted] = await colors()
    expect(muted).not.toBe(text)
    await card.click()
    await lifeUntil('the status in the text color', async () => (await colors())[1] === text, 5_000, w)
  })

  test("a card's border: open first, then the critical path, then hover", async () => {
    await open()
    await h.page.evaluate(() => (location.hash = `${location.hash}/board`))
    const card = (code: string) => main().getByRole('button', { name: new RegExp(`^${code}:`) })
    await lifeUntil('the wave board', () => card('T1').isVisible(), 15_000, w)
    const [foreground, muted, line, border, hover] = await h.page.evaluate(() =>
      ['--foreground', '--muted-foreground', '--line', '--border', '--accent'].map((name) => {
        const probe = document.createElement('i')
        probe.style.color = `var(${name})`
        document.body.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      }),
    )
    const edge = (code: string) => card(code).evaluate((e) => getComputedStyle(e).borderTopColor)
    // T1 and T3 are the longest chain: of two that are as long, the first.
    expect([await edge('T1'), await edge('T2'), await edge('T3')]).toEqual([muted, border, muted])
    // Their edge is drawn last, on top, and stronger.
    const edges = main().locator('[data-slot="board-edges"] path')
    expect(
      await edges.evaluateAll((paths) =>
        paths.map((p) => {
          const c = getComputedStyle(p)
          return [c.stroke, c.strokeWidth, c.fill]
        }),
      ),
    ).toEqual([
      [line, '1.6px', 'none'],
      [foreground, '2.4px', 'none'],
    ])
    await card('T2').hover()
    expect(await edge('T2')).toBe(line)
    await card('T1').hover()
    expect(await edge('T1')).toBe(muted)
    // Open, under the pointer: its border and its fill stay, and every word has the text color.
    await card('T1').click()
    await lifeUntil('the open card', async () => (await card('T1').getAttribute('aria-current')) === 'true', 5_000, w)
    expect(await card('T1').evaluate((e) => [getComputedStyle(e).borderTopColor, getComputedStyle(e).backgroundColor])).toEqual([foreground, hover])
    // T3 has a second muted line, what it needs.
    await card('T3').click()
    await lifeUntil('the next open card', async () => (await card('T3').getAttribute('aria-current')) === 'true', 5_000, w)
    expect(await card('T3').getByText('needs T1, T2').evaluate((e) => getComputedStyle(e).color)).toBe(foreground)
    expect(await edge('T1')).toBe(muted)
    // Left out by a filter, the open card dims too; a card the filter keeps does not.
    const fade = (code: string) => card(code).evaluate((e) => getComputedStyle(e).opacity)
    expect(await fade('T3')).toBe('1')
    await main().getByRole('button', { name: /^merged/ }).click()
    await lifeUntil('the dimmed open card', async () => (await fade('T3')) === '0.35', 5_000, w)
    expect(await edge('T3')).toBe(foreground)
    // The pointer is on that filter, so its word has the text color; the others keep theirs.
    const word = (name: RegExp) => status(main().getByRole('button', { name })).evaluate((e) => getComputedStyle(e).color)
    expect([await word(/^merged \d/), await word(/^waiting \d/)]).toEqual([foreground, muted])
  })

  // A card is no stock control, so its ring comes only from the `:focus-visible` rule in theme/index.css.
  test('a focused card on the wave board shows the focus ring', async () => {
    await open()
    await h.page.evaluate(() => (location.hash = `${location.hash}/board`))
    const card = (code: string) => main().getByRole('button', { name: new RegExp(`^${code}:`) })
    await lifeUntil('the wave board', () => card('T1').isVisible(), 15_000, w)
    const ring = await h.page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--ring)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
    const focused = (code: string) => card(code).evaluate((e) => e === document.activeElement)
    const outline = (code: string) =>
      card(code).evaluate((e) => {
        const s = getComputedStyle(e)
        return [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor]
      })
    // From the board's frame, the Tab key goes to the first card, then to the next one.
    await main().getByRole('region', { name: 'Waves' }).focus()
    await h.page.keyboard.press('Tab')
    expect(await focused('T1')).toBe(true)
    expect(await outline('T1')).toEqual(['solid', '2px', '2px', ring])
    await h.page.keyboard.press('Tab')
    expect(await focused('T2')).toBe(true)
    expect(await outline('T2')).toEqual(['solid', '2px', '2px', ring])
    expect((await outline('T1'))[0]).toBe('none')
    // Enter opens the card, which keeps the focus and the ring.
    await h.page.keyboard.press('Enter')
    await lifeUntil('the open card', async () => (await card('T2').getAttribute('aria-current')) === 'true', 5_000, w)
    expect(await focused('T2')).toBe(true)
    expect(await outline('T2')).toEqual(['solid', '2px', '2px', ring])
    // A mouse click focuses the card too, with no ring.
    await card('T3').click()
    expect(await focused('T3')).toBe(true)
    expect((await outline('T3'))[0]).toBe('none')
  })

  test('the wave board keeps its columns and scrolls sideways in its own frame', async () => {
    await windowSize(800, 600)
    await open()
    await h.page.evaluate(() => (location.hash = `${location.hash}/board`))
    const card = (code: string) => main().getByRole('button', { name: new RegExp(`^${code}:`) })
    await lifeUntil('the wave board', () => card('T1').isVisible(), 15_000, w)
    const [one, two] = [await boxOf(card('T1')), await boxOf(card('T3'))]
    expect([one.width, two.width, two.x - (one.x + one.width)]).toEqual([220, 220, 40])
    const frame = main().getByRole('region', { name: 'Waves' })
    expect(await frame.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    expect((await page()).sideways).toBe(0)
    // Scrolled to its end, the frame shows the whole last card.
    await frame.evaluate((e) => e.scrollTo(e.scrollWidth, 0))
    const [edge, last] = [await boxOf(frame), await boxOf(card('T3'))]
    expect(last.x + last.width).toBeLessThan(edge.x + edge.width)
  })

  test('a long list scrolls inside the sidebar, and Add repo stays in view', async () => {
    await windowSize(1200, 600)
    await open()
    const nav = side().getByRole('navigation', { name: 'Runs' })
    expect(await nav.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
    // Focus brings the last card into view, above Add repo.
    const last = nav.getByRole('link').last()
    await last.focus()
    const [end, list] = [await boxOf(last), await boxOf(nav)]
    expect(end.y + end.height).toBeLessThanOrEqual(list.y + list.height)
    await planCard().getByRole('link').focus()
    const inner = await h.page.evaluate(() => innerHeight)
    const add = await boxOf(side().getByRole('button', { name: 'Add repo' }))
    expect(add.y + add.height).toBeLessThanOrEqual(inner)
    // Room for the whole 4 px focus ring inside the scroll box.
    const [box, card] = [await boxOf(nav), await boxOf(planCard())]
    expect(card.x - box.x).toBeGreaterThanOrEqual(4)
  })

  // The last three tests set the page's own size, and the window's size has no effect after that.
  test('the main column: 1120 px, the whole width on the wave board, 720 px for settings', async () => {
    await open()
    await h.page.setViewportSize({ width: 1700, height: 900 })
    try {
      const content = () => main().evaluate((e) => {
        const s = getComputedStyle(e)
        const r = e.getBoundingClientRect()
        const pad = parseFloat(s.paddingLeft)
        return { width: r.width - 2 * pad, pad, gaps: [r.left - 260, document.documentElement.clientWidth - r.right] }
      })
      const run = await content()
      expect([run.width, run.pad]).toEqual([1120, 48])
      expect(run.gaps[0]).toBe(run.gaps[1])
      const hash = await h.page.evaluate(() => location.hash)
      await h.page.evaluate(() => (location.hash = `${location.hash}/board`))
      await lifeUntil('the wave board', () => main().getByRole('link', { name: 'Back to the run' }).isVisible(), 15_000, w)
      expect((await content()).gaps).toEqual([0, 0])
      await h.page.evaluate(() => (location.hash = '#settings'))
      await lifeUntil('the settings page', () => main().getByRole('heading', { level: 1, name: 'Settings' }).isVisible(), 30_000, w)
      expect((await content()).width).toBe(720)
      await h.page.evaluate((to) => (location.hash = to), hash)
    } finally {
      await h.page.setViewportSize({ width: 1184, height: 720 })
    }
  })

  test('the engineer view stacks in a narrow main column', async () => {
    // How wide the main column's content is: its container, `@container/main`.
    const column = () => main().evaluate((e) => e.clientWidth - 2 * parseFloat(getComputedStyle(e).paddingLeft))
    /** The page in this window width; `at` moves the window until the main column is that wide. */
    const sized = async (width: number, at?: number) => {
      await h.page.setViewportSize({ width, height: 800 })
      for (let i = 0, next = width; at !== undefined && i < 5; i++) {
        const now = await column()
        if (now === at) return
        next += at - now
        await h.page.setViewportSize({ width: next, height: 800 })
      }
      if (at !== undefined) expect(await column()).toBe(at)
    }
    const sides = () => main().getByRole('region', { name: 'Engineer for T1' }).locator('[data-slot="ev-side"]')
    const shape = async () => {
      const [a, b] = [await boxOf(sides().nth(0)), await boxOf(sides().nth(1))]
      expect((await page()).sideways).toBe(0)
      if (b.x >= a.x + a.width && b.y === a.y) return 'two columns'
      return b.x === a.x && b.y >= a.y + a.height ? 'stacked' : `neither: ${JSON.stringify([a, b])}`
    }
    try {
      for (const sidebar of [undefined, 400]) {
        await open(sidebar)
        await h.page.evaluate(() => (location.hash = `${location.hash}/board/T1`))
        await lifeUntil('the engineer view', async () => (await sides().count()) === 2, 15_000, w)
        await sized(1280)
        expect(await shape(), `1280 px, sidebar ${sidebar}`).toBe('two columns')
        await sized(800)
        expect(await shape(), `800 px, sidebar ${sidebar}`).toBe('stacked')
        await sized(1100, 672)
        expect(await shape(), `a column of 672 px, sidebar ${sidebar}`).toBe('two columns')
        await sized(1100, 671)
        expect(await shape(), `a column of 671 px, sidebar ${sidebar}`).toBe('stacked')
      }
    } finally {
      await h.page.setViewportSize({ width: 1184, height: 720 })
    }
  })

  // Last: its engineer changes the run's state.
  test('the timeline shows its newest row, and a long word wraps in it', async () => {
    const at = (i: number) => new Date(Date.now() - (60 - i) * 1000).toISOString()
    const word = 'a'.repeat(50)
    const records = [
      { type: 'user', timestamp: at(0), message: { role: 'user', content: '- **sprint slug:** first\n- **slice code:** T1\n' } },
      ...Array.from({ length: 50 }, (_, i) => ({
        type: 'assistant',
        timestamp: at(i + 1),
        message: { id: `m${i}`, role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'WebFetch', input: { url: `https://${word}.${word}.n${i}.example/` } }] },
      })),
    ]
    const folder = join(w.dir, 'claude', 'projects', projectDirName(w.repo), 'layout-session', 'subagents')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'agent-layout.meta.json'), JSON.stringify({ agentType: 'pod:engineer' }))
    writeFileSync(join(folder, 'agent-layout.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''))

    await h.page.setViewportSize({ width: 800, height: 800 })
    await open()
    await h.page.evaluate(() => (location.hash = `${location.hash}/board/T1`))
    const box = main().getByRole('group', { name: 'Tool calls, oldest first' })
    await lifeUntil('the timeline', () => box.isVisible(), 60_000, w)
    const rows = box.getByRole('listitem')
    expect(await rows.count()).toBe(50)
    const [frame, newest] = [await boxOf(box), await boxOf(rows.last())]
    expect(frame.height).toBe(352)
    expect(newest.y).toBeGreaterThan(frame.y)
    expect(newest.y + newest.height).toBeLessThanOrEqual(frame.y + frame.height)
    expect((await boxOf(rows.first())).y).toBeLessThan(frame.y)
    expect(await box.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    expect((await page()).sideways).toBe(0)
  })
})
