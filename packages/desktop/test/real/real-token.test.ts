// The session token in the real desktop app: the page holds none, only the preload adds it, every read and action from
// outside the app gets 403, and the page's own Answer, Merge, Settings, and live board still work. Unpackaged, on temp
// folders only. `pnpm test:electron token` runs it after `pnpm build`. The queue line waits on the human, and the Answer
// test brings a reply, so the app would send a real toast: on Windows that writes Electron.lnk and a CLSID key for this
// exe. Each start turns toasts off in main, and the last test checks that the run left neither.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { beforeAll, describe, expect, test } from 'vitest'
import type { Board } from '@openaflow/model'
import { writeAppSession } from '@openaflow/model/testing'
import { baseUrl, DESKTOP, desktopLog, getBoard, harnessDir, killOurs, launchHarness as launchApp, pageRequest, packagedApp, removeWithRetry, sleep, standInClaude, type Harness } from '../electron-harness.ts'
import { clsidKeys, DEV_LNK, serverOf } from '../start-menu.ts'

const PACKAGED = packagedApp() !== undefined
const RUN_MS = 240_000
const QUEUE_LINE = '- `[2026-12-01 · PENDING · engineer → human · plan: alpha]` decision: the accent color. Options: white or blue. Value in use: white. **Resolution:** pending'
const PLAN = ['# Plan: Alpha token check', '', '_Generated: 2026-12-01 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | goal | planned | — |', ''].join('\n')

type World = { dir: string; repo: string }

const WINDOWS = process.platform === 'win32'

/**
 * The app, with toasts off. This test is about the token, and a real toast from an unpackaged run leaves Electron.lnk
 * and a CLSID key behind. Off in main, before any item can send: the first Board of a repo sends nothing.
 */
async function launchHarness(o: { dir: string }): Promise<Harness> {
  const h = await launchApp({ ...o, env: { OPENAFLOW_CLAUDE_BIN: standInClaude(o.dir) } })
  const supported = await h.app.evaluate(({ Notification }) => {
    Notification.isSupported = () => false
    return Notification.isSupported()
  })
  if (supported) {
    await h.close()
    throw new Error('toasts are still on in the app')
  }
  return h
}

/** What a toast from this run would leave: Electron.lnk's bytes, and the CLSID keys that name this run's exe. */
const leftovers = (exe: string, keysBefore: Set<string>) => ({
  lnk: existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined,
  keys: [...clsidKeys()].filter((k) => !keysBefore.has(k) && serverOf(k)?.toLowerCase() === exe.toLowerCase()),
})

/** A registered repo with one plan and one queue entry that waits on the human. */
function makeWorld(): World {
  const dir = harnessDir()
  const repo = join(dir, 'repos', 'token-repo')
  mkdirSync(join(repo, 'pod-docs', 'plans'), { recursive: true })
  mkdirSync(join(dir, 'cfg'), { recursive: true })
  writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
  writeFileSync(join(repo, 'pod-docs', 'plans', 'alpha.md'), PLAN)
  writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), `# Handoff Queue\n\n${QUEUE_LINE}\n`)
  writeFileSync(join(dir, 'cfg', 'config.json'), JSON.stringify({ version: 1, repos: [{ path: repo }] }))
  writeAppSession(join(dir, 'cfg'), repo, ['alpha', 'beta'])
  return { dir, repo }
}

async function until(what: string, ok: () => boolean | Promise<boolean>, ms: number, h: Harness): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    if (await Promise.resolve().then(ok).catch(() => false)) return
    if (Date.now() > end) {
      const main = await h.page.locator('main').innerText().catch(() => '(no page)')
      throw new Error(`timed out waiting for ${what}\npage:\n${main}\ndesktop.log:\n${desktopLog({ dir: h.dir } as never)}`)
    }
    await sleep(200)
  }
}

const health = async (port: number) => {
  try {
    return (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2_000) })).status === 200
  } catch {
    return false
  }
}

/** What a program outside the app gets: the page and every route, with no token. */
async function outside(h: Harness): Promise<{ page: string; reads: Record<string, number>; action: number }> {
  const page = await (await fetch(`${baseUrl(h)}/`)).text()
  const reads: Record<string, number> = {}
  for (const path of ['/api/board', '/api/events', '/api/agents/x/a1/timeline', '/api/tools', '/api/settings', '/api/health']) {
    const controller = new AbortController()
    reads[path] = (await fetch(`${baseUrl(h)}${path}`, { signal: controller.signal })).status
    controller.abort()
  }
  const action = await fetch(`${baseUrl(h)}/api/actions/tool-path`, {
    method: 'POST',
    headers: { Origin: baseUrl(h), 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'claude', path: null }),
  })
  return { page, reads, action: action.status }
}

const CLOSED = { '/api/board': 403, '/api/events': 403, '/api/agents/x/a1/timeline': 403, '/api/tools': 403, '/api/settings': 403, '/api/health': 200 }

/** The page's own look: no token meta, and the bridge's keys. */
const pageLook = (page: Page) =>
  page.evaluate(() => ({
    meta: document.querySelector('meta[name="openaflow-token"]') !== null,
    html: document.documentElement.outerHTML.includes('openaflow-token'),
    keys: Reflect.ownKeys((window as unknown as { openaflow: object }).openaflow).map(String),
  }))

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && !PACKAGED && (process.platform === 'linux' || process.platform === 'win32'))('the token in the real app (unpackaged)', () => {
  let exe = ''
  let keysBefore = new Set<string>()
  let lnkBefore: Buffer | undefined
  beforeAll(() => {
    if (!WINDOWS) return
    exe = realpathSync.native(createRequire(join(DESKTOP, 'package.json'))('electron') as string)
    // Read before any start. A read that fails throws here.
    keysBefore = clsidKeys()
    lnkBefore = existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined
  })

  test('outside the app: no token in the page, and every read and action is 403', async () => {
    const w = makeWorld()
    const h = await launchHarness({ dir: w.dir })
    try {
      const seen = await outside(h)
      expect(seen.page).toContain('<title>')
      expect(seen.page).not.toContain('openaflow-token')
      expect(seen.reads).toEqual(CLOSED)
      expect(seen.action).toBe(403)
      // The tool path stayed as it was.
      expect(existsSync(join(w.dir, 'cfg', 'tool-paths.json'))).toBe(false)

      const look = await pageLook(h.page)
      expect(look.meta).toBe(false)
      expect(look.html).toBe(false)
      expect(look.keys.some((k) => /token/i.test(k))).toBe(false)
      expect(look.keys).toContain('request')
      expect(look.keys).toContain('events')
    } finally {
      await h.close()
      await removeWithRetry(w.dir)
    }
  }, RUN_MS)

  test('another window gets nothing from main', async () => {
    const w = makeWorld()
    const h = await launchHarness({ dir: w.dir })
    try {
      // A second window on the board's own origin, with the same preload: not the app window, so main refuses it.
      const preload = join(w.dir, 'app', 'preload.cjs')
      const answer = await h.app.evaluate(
        async ({ BrowserWindow }, o) => {
          const other = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: o.preload } })
          try {
            await other.loadURL(o.url)
            return await other.webContents.executeJavaScript(`window.openaflow.request({ path: '/api/board' }).then((r) => 'resolved ' + r.status, (e) => e.message)`)
          } finally {
            other.destroy()
          }
        },
        { preload, url: `${baseUrl(h)}/` },
      )
      expect(answer).toBe('forbidden')
      // The app window still gets its answers.
      expect((await pageRequest(h.page, { path: '/api/board' })).status).toBe(200)
    } finally {
      await h.close()
      await removeWithRetry(w.dir)
    }
  }, RUN_MS)

  test('Answer, Merge, and Settings from the page, and the live board', async () => {
    const w = makeWorld()
    const h = await launchHarness({ dir: w.dir })
    try {
      await until('the repo on the Board', async () => (await getBoard(h)).repos.length === 1, 60_000, h)
      const board: Board = await getBoard(h)
      const repoId = board.repos[0]!.id

      // The live board: a new plan on disk reaches the page through the preload's event stream.
      await h.page.evaluate((id) => (location.hash = `#/${id}/alpha`), repoId)
      await until('the run in the page', () => h.page.getByRole('main').getByRole('heading', { level: 1, name: 'Alpha token check' }).isVisible(), 30_000, h)
      writeFileSync(join(w.repo, 'pod-docs', 'plans', 'beta.md'), PLAN.replace('Alpha token check', 'Beta live marker'))
      await until('the new plan in the page', async () => (await h.page.getByRole('complementary').innerText()).includes('Beta live marker'), 30_000, h)

      // The main column is the `main` size container on each of its pages: the run, the wide wave board, and settings.
      for (const [hash, part] of [[`#/${repoId}/alpha`, 'Next step'], [`#/${repoId}/alpha/board`, 'Back to the run'], ['#settings', 'Scrollback']] as const) {
        await h.page.evaluate((to) => (location.hash = to), hash)
        const main = h.page.getByRole('main').filter({ hasText: part })
        await until(`${part} in the page`, () => main.isVisible(), 30_000, h)
        expect(await main.evaluate((el) => [getComputedStyle(el).containerName, getComputedStyle(el).containerType]), part).toEqual(['main', 'inline-size'])
      }

      // Answer, through the page's own button and form.
      await h.page.evaluate((id) => (location.hash = `#/${id}/alpha`), repoId)
      await h.page.getByRole('tab', { name: 'Waiting' }).click()
      const answerButton = h.page.getByRole('button', { name: 'Answer', exact: true }).first()
      await until('the Answer button', () => answerButton.isVisible(), 30_000, h)
      await answerButton.click()
      await h.page.getByRole('textbox', { name: 'Your answer' }).fill('blue, from the token test')
      await h.page.getByRole('button', { name: 'Save answer' }).click()
      const queue = join(w.repo, 'pod-docs', 'handoff-queue.md')
      await until('the answer in the queue file', () => readFileSync(queue, 'utf8').includes('blue, from the token test'), 30_000, h)

      // Merge: the preview route answers past the guard (no PR waits here), never 403.
      const merge = await pageRequest(h.page, { method: 'POST', path: '/api/actions/merge-preview', body: JSON.stringify({ repoId, number: 999 }) })
      expect(merge.status, merge.body).toBe(404)
      expect(JSON.parse(merge.body)).toEqual({ error: 'not waiting on you' })

      // Settings: the page reads and saves them.
      await h.page.evaluate(() => (location.hash = '#settings'))
      const field = h.page.locator('#settings-scrollback')
      await until('the settings page, loaded', () => field.isVisible(), 30_000, h)
      const settings = await pageRequest(h.page, { method: 'POST', path: '/api/actions/settings', body: JSON.stringify({ scrollback: 1234 }) })
      expect(settings.status, settings.body).toBe(200)
      expect(JSON.parse((await pageRequest(h.page, { path: '/api/settings' })).body)).toMatchObject({ scrollback: 1234 })
    } finally {
      await h.close()
      await removeWithRetry(w.dir)
    }
  }, RUN_MS)

  test('a page reload, a server restart, and a second launch keep the page working', async () => {
    const w = makeWorld()
    const h = await launchHarness({ dir: w.dir })
    try {
      await until('the board in the page', async () => (await pageRequest(h.page, { path: '/api/board' })).status === 200, 30_000, h)

      await h.page.reload()
      await until('the board after a reload', async () => (await pageRequest(h.page, { path: '/api/board' })).status === 200, 30_000, h)
      expect((await pageLook(h.page)).meta).toBe(false)

      // A hard server kill: main restarts it once, with a new token, and the window loads again.
      const owner = join(w.dir, 'cfg', 'auto-continue-owner.json')
      await until('the owner file', () => existsSync(owner), 15_000, h)
      const server = (JSON.parse(readFileSync(owner, 'utf8')) as { pid: number }).pid
      killOurs(h, server)
      await until('/api/health to go', async () => !(await health(h.port)), 15_000, h)
      await until('/api/health to come back', () => health(h.port), 60_000, h)
      await until('the board through the new server', async () => (await pageRequest(h.page, { path: '/api/board' })).status === 200, 60_000, h)
      expect((await outside(h)).reads).toEqual(CLOSED)

      // A second launch shows the same window, which still reads the board.
      await h.app.evaluate(({ app }) => void app.emit('second-instance'))
      await sleep(1000)
      expect(await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
      expect((await pageRequest(h.page, { path: '/api/board' })).status).toBe(200)
    } finally {
      await h.close()
      await removeWithRetry(w.dir)
    }
  }, RUN_MS)


  // Runs last. Nothing to put back: the app never turned toasts on, so a leftover here is a bug in launchHarness.
  test.runIf(WINDOWS)('leaves no Start-menu shortcut and no activator key', () => {
    expect(leftovers(exe, keysBefore)).toEqual({ lnk: lnkBefore, keys: [] })
  })
})
