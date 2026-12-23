import { execFile } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { Frame, Locator } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { baseUrl, getBoard, launchHarness, LAUNCH_MS, pageRequest, removeWithRetry, sleep, testHooks, type Harness } from '../electron-harness.ts'

// The desktop link rules for a framed page (file-viewer §8), in the real app window: a sandboxed frame as the viewer
// makes it, and main's will-frame-navigate and window-open handlers. A test-hooks build records each external open
// and opens no browser. A framed page opens one only after the user's own click or Enter (open-gate.ts). The frame's page is its own srcdoc, so the test needs no `/view/` route. Its off-origin link
// goes to a stub server here, which counts each request: a frame that left its page would ask it.
// Then the viewer itself, on a temp repo: its file list at the window's smallest size, and its dropdown in a narrower
// window than the app allows.
// `pnpm test:electron real-frame-links` runs this after `pnpm build`.

const RUN_MS = 60_000
/** How long an open may take to reach main. The assertion after it says what went wrong. */
const OPEN_MS = 10_000
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox'

async function until(what: string, ok: () => boolean | Promise<boolean>, ms: number): Promise<void> {
  const end = Date.now() + ms
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

/** Waits up to `ms` for `ok`, and never throws: the test's own assertion follows. */
async function settle(ok: () => Promise<boolean>, ms: number): Promise<void> {
  const end = Date.now() + ms
  while (!(await ok()) && Date.now() < end) await sleep(100)
}

const LONG = 'demo-a-long-draft-name-that-does-not-fit-in-one-row-of-the-menu-at-the-smallest-window-size-of-the-app-so-it-is-cut.html'

/** The run's name: longer than the top bar of any window here. */
const LONG_NAME = `Demo ${'with a very long name '.repeat(20)}end`

/**
 * A file the server's tool finder takes as `claude`; nothing runs it. Without one, a machine with no `claude`, such as
 * CI, shows the setup check after a page load, not the viewer.
 */
function standInClaude(dir: string): string {
  const file = join(dir, process.platform === 'win32' ? 'claude.cmd' : 'claude')
  writeFileSync(file, '')
  chmodSync(file, 0o755)
  return file
}

/** Enough more drafts that the file list is taller than the window. */
const MORE = Array.from({ length: 24 }, (_, i) => i + 1)

/** A repo with one active plan, `demo`, whose run has a report, its drafts, and its plan doc. */
function makeRepo(dir: string, link: string): string {
  const repo = join(dir, 'demo-app')
  const page = (id: string) => `<!doctype html><title>${id}</title><p id="${id}">${id}</p>`
  const docs: Record<string, string> = {
    'README.md': '# pod docs\n\npod docs: 2\n',
    'handoff-queue.md': '# Handoff Queue\n',
    'plans/demo.md':
      `# Plan: ${LONG_NAME}\n\n_Generated: 2026-12-19 · Status: active_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|---|---|---|---|\n| core | Core | planned | — |\n`,
    'reports/demo.html': `${page('report')}<a id="link" href="${link}">link</a>`,
    'design-drafts/demo-look.html': page('look'),
    [`design-drafts/${LONG}`]: page('long'),
    ...Object.fromEntries(MORE.map((n) => [`design-drafts/demo-more-${n}.html`, page(`more-${n}`)])),
  }
  for (const [file, text] of Object.entries(docs)) {
    const path = join(repo, 'pod-docs', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return repo
}

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && (process.platform === 'win32' || process.platform === 'linux'))('frame links', () => {
  let h: Harness | undefined
  let stub: Server | undefined
  let stubUrl = ''
  let tempDir: string | undefined
  const stubHits: string[] = []

  beforeAll(async () => {
    stub = createServer((req, res) => {
      stubHits.push(req.url ?? '')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>stub</title><p id="stub">stub page</p>')
    })
    await new Promise<void>((resolve) => stub!.listen(0, '127.0.0.1', resolve))
    stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`
    tempDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-viewer-')))
    h = await launchHarness({ env: { OPENAFLOW_CLAUDE_BIN: standInClaude(tempDir) } })
  }, LAUNCH_MS + 10_000)

  afterAll(async () => {
    await h?.close()
    if (tempDir !== undefined) await removeWithRetry(tempDir)
    await new Promise<void>((resolve) => (stub ? stub.close(() => resolve()) : resolve()))
  }, 30_000)

  /** A sandboxed frame in the app's page, as the viewer frames a view file, on its own srcdoc page. */
  async function addFrame(name: string, body: string, style = '') {
    const page = h!.page
    await page.evaluate(
      ({ name, body, sandbox, style }) => {
        const frame = document.createElement('iframe')
        frame.style.cssText = style
        frame.name = name
        frame.setAttribute('sandbox', sandbox)
        frame.setAttribute('referrerpolicy', 'no-referrer')
        frame.srcdoc = `<!doctype html><title>${name}</title>${body}`
        document.body.append(frame)
      },
      { name, body, sandbox: SANDBOX, style },
    )
    await until(`the ${name} frame`, async () => {
      const f = page.frame({ name })
      return f !== null && (await f.locator('#ready').count().catch(() => 0)) === 1
    }, RUN_MS)
    return page.frame({ name })!
  }

  const opened = () => testHooks(h!).externalOpens()
  const windows = () => h!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

  test('frame links', async () => {
    await until('the test hook (is this a --test-hooks build?)', async () => Array.isArray(await opened().catch(() => undefined)), RUN_MS)
    expect(await opened()).toEqual([])
    const origin = baseUrl(h!)
    const off = `${stubUrl}/off-origin?q=1`
    const board = `${origin}/`
    const view = `${origin}/view/0123456789abcdef0123456789abcdef/reports/a%20b.html`

    const frame = await addFrame(
      'viewer',
      `<p id="ready">framed</p><a id="off" href="${off}">off</a><a id="board" href="${board}">board</a>`,
    )
    expect(frame.url()).toBe('about:srcdoc')

    // A click on an off-origin link: the frame stays on its page, and the URL is recorded as opened.
    await frame.locator('#off').click()
    await settle(async () => (await opened()).includes(off), OPEN_MS)
    expect(await opened()).toEqual([off])
    // A navigation that went through would have asked the stub; give it a moment to show.
    await sleep(500)
    expect(stubHits).toEqual([])
    expect(frame.url()).toBe('about:srcdoc')
    expect(await frame.locator('#ready').count()).toBe(1)

    // A link to the board's own page never loads in the frame, and opens nothing.
    await frame.locator('#board').click()
    await sleep(500)
    expect(frame.url()).toBe('about:srcdoc')
    expect(await frame.locator('#ready').count()).toBe(1)
    expect(await opened()).toEqual([off])

    // A new window for a same-origin view file: recorded after a click, and no app window opens.
    const blank = await addFrame('blank', `<p id="ready">framed</p><a id="view" href="${view}" target="_blank">view</a>`)
    await blank.locator('#view').click()
    await settle(async () => (await opened()).includes(view), OPEN_MS)
    await sleep(500)
    expect(await windows()).toBe(1)
    expect(await opened()).toEqual([off, view])

    // window.open of the board's own page: nothing opens, in the app or out of it.
    const boards = await addFrame('boards', `<p id="ready">framed</p><a id="board" href="${board}" target="_blank">board</a>`)
    await boards.locator('#board').click()
    await sleep(500)
    expect(await windows()).toBe(1)
    expect(await opened()).toEqual([off, view])

    // A link to another view file opens in the frame (a Markdown page's relative link), and nothing opens outside.
    // This branch has no /view/ route, so the frame may land on an error page: only that it left its page counts.
    const next = await addFrame('next', `<p id="ready">framed</p><a id="view" href="${view}">next</a>`)
    await next.locator('#view').click()
    await settle(async () => next.url() !== 'about:srcdoc', OPEN_MS)
    expect(next.url()).not.toBe('about:srcdoc')
    expect(await opened()).toEqual([off, view])

    // That click is used up: the page it opened can't open the browser with it.
    await next.evaluate((url) => void window.open(url, '_blank', 'noopener'), off)
    await sleep(500)
    expect(await opened()).toEqual([off, view])

    // The app's own page is where it was.
    expect(h!.page.url().startsWith(`${origin}/`)).toBe(true)
  }, RUN_MS * 4)

  /** Playwright's own `title()` read empty in these frames, so ask the page. */
  const titleOf = (frame: Frame) => frame.evaluate(() => document.title)
  /** The URLs opened since `before`, after a moment for a late one. */
  const openedSince = async (before: string[]) => {
    await sleep(700)
    return (await opened()).slice(before.length)
  }

  test("the app's page opens its links with no click while it holds no frame", async () => {
    const { page } = h!
    // A fresh page, without the frames of the test before.
    await page.reload()
    expect(await page.locator('iframe').count()).toBe(0)
    const before = await opened()
    await page.evaluate((url) => void window.open(url, '_blank', 'noopener,noreferrer'), `${stubUrl}/app`)
    expect(await openedSince(before)).toEqual([`${stubUrl}/app`])
  }, RUN_MS)

  test('a framed script opens nothing with no click', async () => {
    const before = await opened()
    const off = (how: string) => `${stubUrl}/silent-${how}`
    // At once, on load, and from a timer. Each way to ask: a new window, a script's click on a link, and the location.
    const frame = await addFrame(
      'silent',
      `<p id="ready">framed</p><a id="same" href="${off('link')}">a</a><a id="blank" target="_blank" href="${off('blank')}">b</a>
      <script>
        const ask = (when) => {
          window.open('${off('open')}?' + when, '_blank', 'noopener')
          window.open('${baseUrl(h!)}/view/0123456789abcdef0123456789abcdef/a.html', '_blank')
          document.getElementById('blank').click()
          document.getElementById('blank').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
          // A navigation while the page still loads would stop its load event.
          if (when !== 'now') {
            document.getElementById('same').click()
            location = '${off('location')}?' + when
          }
          document.title = 'asked ' + when
          document.body.dataset.asked = (document.body.dataset.asked ?? '') + ' ' + when
        }
        ask('now')
        addEventListener('load', () => ask('load'))
        setTimeout(() => ask('timer'), 200)
      </script>`,
    )
    await until('the last ask', async () => (await titleOf(frame)) === 'asked timer', OPEN_MS)
    expect(await frame.evaluate(() => document.body.dataset.asked)).toBe(' now load timer')
    // And a navigation at once.
    const early = await addFrame('early', `<p id="ready">framed</p><script>location = '${off('early')}'</script>`)
    expect(await openedSince(before)).toEqual([])
    for (const f of [frame, early]) {
      expect(f.url()).toBe('about:srcdoc')
      expect(await f.locator('#ready').count()).toBe(1)
    }
    expect(stubHits).toEqual([])
    expect(await windows()).toBe(1)
  }, RUN_MS * 2)

  test('one click in a frame is one open', async () => {
    const off = (how: string) => `${stubUrl}/click-${how}`
    const frame = await addFrame(
      'clicks',
      `<p id="ready">framed</p><a id="link" href="${off('link')}">link</a> <a id="blank" target="_blank" href="${off('blank')}">blank</a>
      <button id="many">many</button> <button id="late">late</button> <button id="soon">soon</button>
      <script>
        const on = (id, fn) => document.getElementById(id).addEventListener('click', fn)
        const open = (how) => window.open('${stubUrl}/click-' + how, '_blank', 'noopener')
        on('many', () => { for (let i = 0; i < 5; i++) open('many-' + i); location = '${off('many-location')}' })
        on('late', () => setTimeout(() => { open('late'); location = '${off('late-location')}'; document.title = 'late' }, 1600))
        on('soon', () => setTimeout(() => open('soon'), 200))
      </script>`,
    )
    const afterClick = async (id: string, options?: Parameters<Locator['click']>[0]) => {
      const before = await opened()
      await frame.locator(`#${id}`).click(options)
      if (id === 'late') await until('the late ask', async () => (await titleOf(frame)) === 'late', OPEN_MS)
      return openedSince(before)
    }
    expect(await afterClick('blank')).toEqual([off('blank')])
    expect(await afterClick('link')).toEqual([off('link')])
    expect(await afterClick('link')).toEqual([off('link')])
    expect(await afterClick('link', { button: 'middle' })).toEqual([off('link')])
    expect(await afterClick('link', { modifiers: ['Control'] })).toEqual([off('link')])
    expect(await afterClick('link', { button: 'right' })).toEqual([])
    expect(await afterClick('many')).toEqual([off('many-0')])
    expect(await afterClick('soon')).toEqual([off('soon')])
    expect(await afterClick('late')).toEqual([])
    expect(frame.url()).toBe('about:srcdoc')
    expect(stubHits).toEqual([])
  }, RUN_MS * 2)

  // Playwright's keys go past `before-input-event`, so main never sees one that goes to a frame. These are Windows'
  // own key messages, on the way that a real key takes.
  test.runIf(process.platform === 'win32')('Enter on a framed link opens it, and a letter opens nothing', async () => {
    const off = (how: string) => `${stubUrl}/key-${how}`
    const frame = await addFrame(
      'keys',
      `<p id="ready">framed</p><a id="link" href="${off('enter')}">link</a>
      <script>addEventListener('keydown', (e) => { document.title = e.key; if (e.key === 'k') window.open('${off('letter')}', '_blank', 'noopener') })</script>`,
    )
    const hwnd = await h!.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      win.focus()
      win.webContents.focus()
      return win.getNativeWindowHandle().readBigUInt64LE().toString()
    })
    const press = async (vk: number, scan: number, key: string) => {
      await frame.evaluate(() => {
        document.title = ''
        window.focus()
        document.getElementById('link')!.focus()
      })
      const post = (message: number, lParam: number) => `[void][W.U]::PostMessage([IntPtr]${hwnd}, ${message}, [IntPtr]${vk}, [IntPtr]${lParam})`
      const script = [
        `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'`,
        post(0x100, scan * 0x10000 + 1),
        post(0x101, 0xc0000000 + scan * 0x10000 + 1),
      ].join('; ')
      const before = await opened()
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
      await until(`the ${key} key in the frame`, async () => (await titleOf(frame)) === key, OPEN_MS)
      return openedSince(before)
    }
    expect(await press(0x4b, 0x25, 'k')).toEqual([])
    expect(await press(0x0d, 0x1c, 'Enter')).toEqual([off('enter')])
    expect(frame.url()).toBe('about:srcdoc')
  }, RUN_MS * 2)

  /** Presses a button of the app window through Windows UI Automation, as a screen reader does. */
  async function invokeByAutomation(name: string): Promise<void> {
    const hwnd = await h!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getNativeWindowHandle().readBigUInt64LE().toString())
    // The page's tree comes up a moment after the first ask.
    const script = `
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $name = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '${name}')
      foreach ($i in 1..50) {
        $el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]${hwnd}).FindFirst('Descendants', $name)
        if ($el) { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); 'pressed'; exit 0 }
        Start-Sleep -Milliseconds 200
      }`
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    expect(stdout.trim()).toBe('pressed')
  }

  test("a click on the app's page opens nothing for a framed script, and Open in browser works", async () => {
    await openReport()
    const { page } = h!
    const button = page.getByRole('button', { name: 'Open in browser' })
    const report = await page.locator('iframe').evaluate((el) => (el as HTMLIFrameElement).src)
    const afterPress = async (press: () => Promise<void>) => {
      const before = await opened()
      await press()
      return openedSince(before)
    }
    // The viewer's own button, after the page's reload: by mouse and by keyboard, each press once.
    expect(await afterPress(() => button.click())).toEqual([report])
    expect(await afterPress(() => button.press('Enter'))).toEqual([report])
    expect(await afterPress(() => button.press('Space'))).toEqual([report])
    // A press that sends main no input event, such as one by a screen reader.
    expect(await afterPress(() => button.evaluate((el) => (el as HTMLElement).click()))).toEqual([report])
    if (process.platform === 'win32') expect(await afterPress(() => invokeByAutomation('Open in browser'))).toEqual([report])

    // A link in the real report, on its /view/ page: nothing by a script's click, and one open by the user's.
    const link = page.frameLocator('iframe').locator('#link')
    expect(await afterPress(() => link.evaluate((el) => (el as HTMLElement).click()))).toEqual([])
    expect(await afterPress(() => link.click())).toEqual([`${stubUrl}/report-link`])
    expect(await framed('report')).toBe(true)

    // A framed script that asks all the time, while the user clicks a plain place and a group button of the page.
    const eager = await addFrame(
      'eager',
      `<p id="ready">framed</p><script>
        let asks = 0
        setInterval(() => { asks++; document.title = asks; window.open('${stubUrl}/eager', '_blank', 'noopener'); window.open('${report}', '_blank', 'noopener'); try { parent.openaflow.openViewFile('${report}') } catch {} location = '${stubUrl}/eager-location' }, 20)
      </script>`,
      // In view: the timers of a frame out of view run slowly.
      'position: fixed; right: 0; bottom: 0; width: 200px; height: 100px',
    )
    const asks = async () => Number(await titleOf(eager))
    await until('the first asks', async () => (await asks()) > 0, OPEN_MS)
    const start = await asks()
    expect(await afterPress(() => list().click())).toEqual([])
    expect(await afterPress(() => list().click())).toEqual([])
    expect(await afterPress(() => list().press('Enter'))).toEqual([])
    expect(await asks()).toBeGreaterThan(start + 20)
    // The app's own button still opens its file, once, beside that script.
    expect(await afterPress(() => button.click())).toEqual([report])
    // The frame has no bridge of its own.
    expect(await eager.evaluate(() => typeof (window as { openaflow?: unknown }).openaflow)).toBe('undefined')
    // The same script gets its one open from a click in its own frame: the asks did reach main.
    expect(await afterPress(() => eager.locator('#ready').click())).toHaveLength(1)
    expect(await windows()).toBe(1)
  }, RUN_MS * 4)

  /** Sizes the window. `free` lets it go under the app's minimum, as no user can. */
  const resize = (width: number, height: number, free = false) =>
    h!.app.evaluate(
      ({ BrowserWindow }, s) => {
        const win = BrowserWindow.getAllWindows()[0]!
        if (win.isMaximized()) win.unmaximize()
        if (s.free) win.setMinimumSize(1, 1)
        win.setSize(s.width, s.height)
        return win.getSize()
      },
      { width, height, free },
    )

  const framed = (word: string) => h!.page.frameLocator('iframe').locator(`#${word}`).count().then((n) => n === 1, () => false)
  const boxOf = async (what: Locator) => (await what.boundingBox())!
  const list = () => h!.page.getByRole('button', { name: /^Report/ })
  const dropdown = () => h!.page.getByRole('button', { name: /^Files: / })
  /** The page: its width, its window's size, and how far it scrolls each way. */
  const pageSize = () =>
    h!.page.evaluate(() => {
      const d = document.documentElement
      return { width: d.clientWidth, inner: innerWidth, height: innerHeight, sideways: d.scrollWidth - d.clientWidth, down: d.scrollHeight - d.clientHeight }
    })

  /** Opens a file of the demo run on a fresh page, and gives the file's hash maker. */
  async function openReport(): Promise<(file: string) => string> {
    const { page } = h!
    const demo = async () => (await getBoard(h!)).repos.find((r) => r.model.plans.some((p) => p.slug === 'demo'))
    if (!(await demo())) {
      const added = await pageRequest(page, { method: 'POST', path: '/api/repos', body: JSON.stringify({ path: makeRepo(tempDir!, `${stubUrl}/report-link`) }) })
      expect(added.status).toBe(201)
      await until('the plan on the Board', async () => (await demo()) !== undefined, RUN_MS)
    }
    const { id } = (await demo())!
    const hash = (file: string) => `#/${encodeURIComponent(id)}/demo/file/${encodeURIComponent(file)}`
    // A fresh page, without the frames that the first test added.
    await page.evaluate((to) => void (location.hash = to), hash('reports/demo.html'))
    await page.reload()
    await until('the report in the frame', () => framed('report'), RUN_MS)
    return hash
  }

  /** A long run name is cut inside the top bar, and Open in browser keeps its place and size. */
  async function expectTopBarFits(width: number): Promise<void> {
    const back = await boxOf(h!.page.getByRole('link', { name: LONG_NAME }))
    const button = h!.page.getByRole('button', { name: 'Open in browser' })
    const open = await boxOf(button)
    expect(back.x + back.width).toBeLessThan(open.x)
    expect(open.x + open.width).toBeLessThanOrEqual(width)
    expect(await button.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }

  test('the minimum window shows the file list', async () => {
    // The window asks for less than its minimum, so it lands on the minimum, as a user's drag does.
    const [width] = await resize(400, 400)
    expect(width).toBeLessThanOrEqual(800)
    await openReport()
    const size = await pageSize()
    // The list needs 768 px, and the window's own frame takes some of its 800.
    expect(size.width).toBeGreaterThanOrEqual(768)
    expect(await list().isVisible()).toBe(true)
    expect(await dropdown().count()).toBe(0)
    const files = await boxOf(h!.page.getByRole('navigation', { name: 'Files' }))
    const frame = await boxOf(h!.page.locator('iframe'))
    expect(frame.x).toBeCloseTo(files.x + files.width, 0)
    expect(frame.y).toBeCloseTo(files.y, 0)
    expect(frame.x + frame.width).toBeCloseTo(size.width, 0)
    expect(frame.y + frame.height).toBeCloseTo(size.height, 0)
    // The list is taller than the window. It scrolls by itself, and the page scrolls neither way.
    expect(await h!.page.getByRole('navigation', { name: 'Files' }).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
    expect([size.sideways, size.down]).toEqual([0, 0])
    await expectTopBarFits(size.width)
  }, RUN_MS * 4)

  test('the files change form once around 768 px', async () => {
    const { page } = h!
    try {
      await resize(900, 600, true)
      await openReport()
      const edge = 900 - (await pageSize()).inner
      // Each change of form, and each load of the frame, counts.
      await page.evaluate(() => {
        const seen = { forms: 0, loads: 0 }
        Object.assign(window, { seen })
        const isList = () => document.querySelector('nav[aria-label="Files"] h2') !== null
        let last = isList()
        new MutationObserver(() => {
          if (isList() === last) return
          last = !last
          seen.forms++
        }).observe(document.body, { childList: true, subtree: true })
        document.querySelector('iframe')!.addEventListener('load', () => seen.loads++)
      })
      const seen = () => page.evaluate(() => (window as unknown as { seen: { forms: number; loads: number } }).seen)
      // Slowly through the edge, down and up. A short window makes the narrow page scroll, so it may get a scroll bar.
      const down = [800, 785, 784, 783, 776, 769, 768, 767, 760, 752]
      let forms = 0
      let last = true
      for (const inner of [...down, ...down.toReversed()]) {
        await resize(inner + edge, 400)
        await until(`a window ${inner} px wide`, async () => (await pageSize()).inner === inner, OPEN_MS)
        await sleep(200)
        const size = await pageSize()
        const wide = await list().isVisible()
        // The form, and the layout around it, follow the page's own width.
        expect(wide, `${inner} px`).toBe(size.width >= 768)
        expect(await dropdown().count(), `${inner} px`).toBe(wide ? 0 : 1)
        const frame = await boxOf(page.locator('iframe'))
        expect(frame.x > 0, `${inner} px`).toBe(wide)
        expect(size.sideways, `${inner} px`).toBe(0)
        if (wide) expect(size.down, `${inner} px`).toBe(0)
        else {
          expect(size.down, `${inner} px`).toBeGreaterThan(0)
          expect(frame.height, `${inner} px`).toBeGreaterThanOrEqual(size.height * 0.8 - 1)
        }
        if (wide !== last) forms++
        last = wide
        expect((await seen()).forms, `${inner} px`).toBe(forms)
      }
      expect(await seen()).toEqual({ forms: 2, loads: 0 })
    } finally {
      await h!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(800, 600))
    }
  }, RUN_MS * 4)

  test('viewer dropdown', async () => {
    const { page } = h!
    try {
      await resize(720, 600, true)
      const hash = await openReport()
      const size = await pageSize()
      expect(size.width).toBeLessThan(768)
      const trigger = page.getByRole('button', { name: 'Files: demo.html' })
      const menu = page.getByRole('menu')
      expect(await trigger.isVisible()).toBe(true)
      expect(await list().count()).toBe(0)
      const sideways = async () => (await pageSize()).sideways
      expect(await sideways()).toBe(0)
      await expectTopBarFits(size.width)

      // A press inside the frame closes the menu.
      await trigger.click()
      await menu.waitFor({ state: 'visible', timeout: OPEN_MS })
      expect(await menu.getByRole('menuitem').count()).toBe(4 + MORE.length)
      expect(await sideways()).toBe(0)
      const frame = await boxOf(page.locator('iframe'))
      expect(frame.height).toBeGreaterThanOrEqual(size.height * 0.8 - 1)
      // The full menu covers all of the frame but its edge.
      await page.mouse.click(frame.x + 3, Math.min(frame.y + frame.height, size.height) - 20)
      await menu.waitFor({ state: 'hidden', timeout: OPEN_MS })
      expect(await framed('report')).toBe(true)

      // So does the focus going into the frame by itself: the page's window gets a real blur.
      await trigger.click()
      await menu.waitFor({ state: 'visible', timeout: OPEN_MS })
      await page.evaluate(() => document.querySelector('iframe')!.focus())
      await menu.waitFor({ state: 'hidden', timeout: OPEN_MS })

      // A pick frames the new file, and a long name is cut.
      await trigger.click()
      await menu.getByRole('menuitem', { name: LONG }).click()
      await until('the draft in the frame', () => framed('long'), RUN_MS)
      await menu.waitFor({ state: 'hidden', timeout: OPEN_MS })
      expect(await page.evaluate(() => location.hash)).toBe(hash(`design-drafts/${LONG}`))
      expect(await page.getByRole('button', { name: `Files: ${LONG}` }).isVisible()).toBe(true)
      expect(await sideways()).toBe(0)
    } finally {
      await h!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(800, 600))
    }
  }, RUN_MS * 4)
})
