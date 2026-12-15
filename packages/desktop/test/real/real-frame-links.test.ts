import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { baseUrl, launchHarness, LAUNCH_MS, sleep, testHooks, type Harness } from '../electron-harness.ts'

// The desktop link rules for a framed page (file-viewer §8), in the real app window: a sandboxed frame as the viewer
// makes it, and main's will-frame-navigate and window-open handlers. A test-hooks build records each external open
// and opens no browser. The frame's page is its own srcdoc, so the test needs no `/view/` route. Its off-origin link
// goes to a stub server here, which counts each request: a frame that left its page would ask it.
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

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && (process.platform === 'win32' || process.platform === 'linux'))('frame links', () => {
  let h: Harness | undefined
  let stub: Server | undefined
  let stubUrl = ''
  const stubHits: string[] = []

  beforeAll(async () => {
    stub = createServer((req, res) => {
      stubHits.push(req.url ?? '')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>stub</title><p id="stub">stub page</p>')
    })
    await new Promise<void>((resolve) => stub!.listen(0, '127.0.0.1', resolve))
    stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`
    h = await launchHarness()
  }, LAUNCH_MS + 10_000)

  afterAll(async () => {
    await h?.close()
    await new Promise<void>((resolve) => (stub ? stub.close(() => resolve()) : resolve()))
  }, 30_000)

  /** A sandboxed frame in the app's page, as the viewer frames a view file, on its own srcdoc page. */
  async function addFrame(name: string, body: string) {
    const page = h!.page
    await page.evaluate(
      ({ name, body, sandbox }) => {
        const frame = document.createElement('iframe')
        frame.name = name
        frame.setAttribute('sandbox', sandbox)
        frame.setAttribute('referrerpolicy', 'no-referrer')
        frame.srcdoc = `<!doctype html><title>${name}</title>${body}`
        document.body.append(frame)
      },
      { name, body, sandbox: SANDBOX },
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

    // window.open of a same-origin view file (Open in browser): recorded, and no app window opens.
    await frame.evaluate((url) => void window.open(url, '_blank', 'noopener'), view)
    await settle(async () => (await opened()).includes(view), OPEN_MS)
    await sleep(500)
    expect(await windows()).toBe(1)
    expect(await opened()).toEqual([off, view])

    // window.open of the board's own page: nothing opens, in the app or out of it.
    await frame.evaluate((url) => void window.open(url, '_blank'), board)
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

    // The app's own page is where it was.
    expect(h!.page.url().startsWith(`${origin}/`)).toBe(true)
  }, RUN_MS * 4)
})
