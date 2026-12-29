import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Board, NewActionEntry } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createApp } from '../app.ts'
import { createLeftoverClaims } from '../../board/leftover-claims.ts'
import { createBoardService } from '../../board/board-service.ts'
import { createGhReader, type GhExec } from '../../github/gh.ts'
import { createRemoveRepoRoutes, type RemoveRepoRouteDeps } from './remove-repo-routes.ts'
import { removeRepo } from '../../repos/repos-config.ts'
import { ignoresCase } from '../../repos/repo-paths.ts'
import { MAX_DOC_BYTES } from '../../repos/repo-files.ts'
import { projectDirName } from '../../sessions/session-paths.ts'
import { createSessionToken } from '../session-token.ts'

const API = 3060
const WEB = 3061
const TOKEN = createSessionToken()
const HEADERS = { host: `127.0.0.1:${API}`, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json', 'x-openaflow-token': TOKEN }
const NOW = Date.parse('2026-11-01T12:00:00Z')
const platform = process.platform

const PLAN = ['# Plan: alpha', '', '_Generated: 2026-11-01 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | goal | active | — |', ''].join('\n')

let root: string
let cfgFile: string
/** Registered only. */
let regPath: string
/** Registered, and also named by a port claim. */
let bothPath: string
/** Named only by a port claim. */
let claimPath: string

async function makeRepo(path: string) {
  await mkdir(join(path, 'pod-docs', 'plans'), { recursive: true })
  await writeFile(join(path, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
  await writeFile(join(path, 'pod-docs', 'plans', 'alpha.md'), PLAN)
  await writeFile(join(path, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
}

/** Every file under a folder with its bytes, so a test can show nothing in it changed. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const name of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue
    const full = join(name.parentPath, name.name)
    out[full.slice(dir.length)] = await readFile(full, 'utf8')
  }
  return out
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-remove-')))
  regPath = join(root, 'repos', 'reg')
  bothPath = join(root, 'repos', 'both')
  claimPath = join(root, 'repos', 'claim')
  for (const p of [regPath, bothPath, claimPath]) await makeRepo(p)
  cfgFile = join(root, 'cfg', 'config.json')
  await mkdir(join(root, 'cfg'), { recursive: true })
  await writeFile(cfgFile, JSON.stringify({ version: 1, repos: [{ path: regPath }, { path: bothPath }] }))
  await mkdir(join(root, 'ports'))
  await writeFile(join(root, 'ports', '3100'), `${claimPath} alpha`)
  await writeFile(join(root, 'ports', '3110'), `${bothPath} alpha`)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const ghExec = (async (args: string[]) => (args[0] === 'auth' ? { status: 'ok', stdout: '' } : { status: 'ok', stdout: '[]' })) as GhExec

type SetupOpts = { append?: (e: NewActionEntry) => Promise<boolean>; removeRepo?: RemoveRepoRouteDeps['removeRepo']; forgetToggles?: RemoveRepoRouteDeps['forgetToggles']; mapBoard?: (b: Board) => Board }

/** The remove route behind the real app and guard, over a real board service, config file, and temp repos. */
async function setup(opts: SetupOpts = {}) {
  const logged: NewActionEntry[] = []
  const events: string[] = []
  const service = createBoardService({
    configFile: cfgFile,
    portsDir: join(root, 'ports'),
    claudeDir: join(root, 'claude'),
    transcriptDays: 30,
    platform,
    gh: createGhReader({ exec: ghExec, now: () => NOW }),
    now: () => NOW,
  })
  const build = async () => (opts.mapBoard ?? ((b: Board) => b))(await service.build())
  let board: Board = await build()
  const source = {
    board: () => board,
    subscribe: () => () => {},
    rebuild: async () => {
      events.push('rebuild')
      board = await build()
    },
  }
  const routes = createRemoveRepoRoutes({
    board: source.board,
    removeRepo: opts.removeRepo ?? ((p) => removeRepo(cfgFile, p, platform)),
    rebuild: source.rebuild,
    forgetToggles: opts.forgetToggles ?? (async () => {}),
    claims: createLeftoverClaims({ portsDir: join(root, 'ports'), claudeDir: join(root, 'claude'), platform, now: () => NOW }),
    log: {
      append: async (e) => {
        events.push('log')
        if (opts.append) return opts.append(e)
        logged.push(e)
        return true
      },
    },
  })
  const app = createApp({
    ports: [API, WEB],
    token: TOKEN,
    source,
    addRepo: async () => ({ error: 'not a directory' }),
    timeline: async () => undefined,
    actions: new Hono().route('/', routes),
  })
  const idOf = (path: string) => board.repos.find((r) => r.path === path)!.id
  const post = (body: unknown, headers: Record<string, string> = HEADERS, method = 'POST') =>
    app.request('/api/actions/remove-repo', { method, headers, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) })
  return { post, logged, events, board: () => board, idOf }
}

const config = async () => JSON.parse(await readFile(cfgFile, 'utf8')) as { version: number; repos: { path: string }[] }

describe('remove-repo route', () => {
  test('a failed toggle clear still removes the repo, and the log says so', async () => {
    const s = await setup({
      forgetToggles: async () => {
        throw new Error('disk full')
      },
    })
    const res = await s.post({ repoId: s.idOf(regPath) })
    expect(await res.json()).toMatchObject({ outcome: 'removed' })
    expect(s.logged[0]).toMatchObject({ result: 'removed', message: "Couldn't clear its auto-continue toggle." })
  })

  test('removes a registered repo from the config and the Board, logs it, and leaves its folder alone', async () => {
    const s = await setup()
    const id = s.idOf(regPath)
    const before = await snapshot(regPath)
    const res = await s.post({ repoId: id })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ outcome: 'removed', path: regPath, logged: true })
    expect((await config()).repos).toEqual([{ path: bothPath }])
    expect(s.board().repos.map((r) => r.path)).not.toContain(regPath)
    expect(await snapshot(regPath)).toEqual(before)
    expect(s.logged).toEqual([{ action: 'remove-repo', repoId: id, repo: 'reg', target: regPath, result: 'removed' }])
    // The Board carries the change and the log entry before the response.
    expect(s.events).toEqual(['log', 'rebuild'])
  })

  test('the last registered repo: the config keeps an empty list', async () => {
    await writeFile(cfgFile, JSON.stringify({ version: 1, repos: [{ path: regPath }] }))
    await rm(join(root, 'ports'), { recursive: true })
    const s = await setup()
    expect((await s.post({ repoId: s.idOf(regPath) })).status).toBe(200)
    expect(await config()).toEqual({ version: 1, repos: [] })
    expect(s.board().repos).toEqual([])
  })

  test('a repo listed only through a port claim is not registered, and nothing changes', async () => {
    const s = await setup()
    const id = s.idOf(claimPath)
    const before = await readFile(cfgFile)
    const res = await s.post({ repoId: id })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not registered' })
    expect(await readFile(cfgFile)).toEqual(before)
    expect(s.logged).toEqual([])
  })

  test('a repo in the config and a claim leaves the config but stays on the Board through its claim', async () => {
    const s = await setup()
    const res = await s.post({ repoId: s.idOf(bothPath) })
    expect(res.status).toBe(200)
    expect((await config()).repos).toEqual([{ path: regPath }])
    expect(s.board().repos.find((r) => r.path === bothPath)?.source).toBe('claim')
  })

  test('a repo already gone from the Board or the file is refused, with no write and no log', async () => {
    const s = await setup()
    const id = s.idOf(regPath)
    for (const body of [{ repoId: 'nope' }]) {
      const res = await s.post(body)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not on the board' })
    }
    // Hand-edited out after the Board was built.
    await writeFile(cfgFile, JSON.stringify({ version: 1, repos: [{ path: bothPath }] }))
    const before = await readFile(cfgFile)
    const res = await s.post({ repoId: id })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not registered' })
    expect(await readFile(cfgFile)).toEqual(before)
    expect(s.logged).toEqual([])
  })

  test('the config changed on disk since load: removes from the current file, never writes back a stale list', async () => {
    const s = await setup()
    const extra = join(root, 'repos', 'added-by-hand')
    await writeFile(cfgFile, JSON.stringify({ version: 1, repos: [{ path: regPath }, { path: extra }] }))
    expect((await s.post({ repoId: s.idOf(regPath) })).status).toBe(200)
    // bothPath was in the loaded list, but the file no longer had it; it doesn't come back.
    expect((await config()).repos).toEqual([{ path: extra }])
  })

  test('an unreadable config is refused with the error Add repo uses and stays byte for byte', async () => {
    const s = await setup()
    await writeFile(cfgFile, '{not json')
    const res = await s.post({ repoId: s.idOf(regPath) })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'config unreadable' })
    expect(await readFile(cfgFile, 'utf8')).toBe('{not json')
    expect(s.logged).toEqual([])
  })

  test('a write that throws is 500 config unwritable and logged as failed', async () => {
    const s = await setup({ removeRepo: () => Promise.reject(new Error('EACCES')) })
    const id = s.idOf(regPath)
    const res = await s.post({ repoId: id })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'config unwritable' })
    expect(s.logged).toEqual([{ action: 'remove-repo', repoId: id, repo: 'reg', target: regPath, result: 'failed', message: 'config unwritable' }])
  })

  test('two quick removes of the same repo: one removes, the other is refused', async () => {
    const s = await setup()
    const id = s.idOf(regPath)
    const [a, b] = await Promise.all([s.post({ repoId: id }), s.post({ repoId: id })])
    expect([a.status, b.status].sort()).toEqual([200, 404])
    expect((await config()).repos).toEqual([{ path: bothPath }])
    expect(s.logged).toHaveLength(1)
  })

  test('two quick removes of two repos both land', async () => {
    const s = await setup()
    const [a, b] = await Promise.all([s.post({ repoId: s.idOf(regPath) }), s.post({ repoId: s.idOf(bothPath) })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect((await config()).repos).toEqual([])
  })

  test('a log that fails still answers removed, with logged false', async () => {
    const s = await setup({ append: async () => false })
    const res = await s.post({ repoId: s.idOf(regPath) })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ outcome: 'removed', path: regPath, logged: false })
  })

  test('validates the body', async () => {
    const s = await setup()
    const before = await readFile(cfgFile)
    for (const body of [{}, { repoId: 7 }, { repoId: null }, { repoId: ['x'] }]) {
      const res = await s.post(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toEqual({ error: 'bad request' })
    }
    expect(await readFile(cfgFile)).toEqual(before)
  })

  test('the action guard: bad token, foreign Host, foreign or missing Origin, and GET are refused before anything is written', async () => {
    const s = await setup()
    const body = { repoId: s.idOf(regPath) }
    const before = await readFile(cfgFile)
    const { origin: _o, ...noOrigin } = HEADERS
    const cases: [Record<string, string>, string, number, string][] = [
      [{ ...HEADERS, 'x-openaflow-token': 'wrong' }, 'POST', 403, 'bad token'],
      [{ ...HEADERS, 'x-openaflow-token': '' }, 'POST', 403, 'bad token'],
      [{ ...HEADERS, host: `evil.example:${API}` }, 'POST', 403, 'forbidden host'],
      [{ ...HEADERS, origin: 'http://evil.example' }, 'POST', 403, 'forbidden origin'],
      [noOrigin, 'POST', 403, 'forbidden origin'],
      [HEADERS, 'GET', 405, 'method not allowed'],
      [HEADERS, 'DELETE', 405, 'method not allowed'],
    ]
    for (const [headers, method, status, error] of cases) {
      const res = await s.post(body, headers, method)
      expect(res.status, `${method} ${error}`).toBe(status)
      expect(await res.json()).toEqual({ error })
    }
    expect(await readFile(cfgFile)).toEqual(before)
    expect(s.logged).toEqual([])
  })
})

describe('remove-repo route: leftover port claims', () => {
  const MIN = 60_000
  const ports = () => join(root, 'ports')
  const claim = async (port: number, text: string, age = 180 * MIN) => {
    await writeFile(join(ports(), String(port)), text)
    await utimes(join(ports(), String(port)), new Date(NOW - age), new Date(NOW - age))
  }
  const claimsNow = async () => Object.fromEntries(await Promise.all((await readdir(ports())).map(async (f) => [Number(f), await readFile(join(ports(), f), 'utf8')])))
  /** The plan `old` in its place, as pod leaves an archived one. `state`: the folder of its docs. */
  const planOld = async (path: string, status: string, state = 'pod-docs') => {
    await mkdir(join(path, state, 'plans'), { recursive: true })
    await writeFile(join(path, state, 'plans', 'old.md'), PLAN.replace('Plan: alpha', 'Plan: old').replace(' · Status: active', status))
  }
  const ARCHIVED = ' · Status: archived'
  /** A plan that somebody moved to `plans/archive/`. */
  const movedPlan = async (path: string, name: string, status = 'archived') => {
    await mkdir(join(path, 'pod-docs', 'plans', 'archive'), { recursive: true })
    await writeFile(join(path, 'pod-docs', 'plans', 'archive', `${name}.md`), PLAN.replace('Status: active', `Status: ${status}`))
  }
  /** The repo has git, the archived plan `old`, and these refs under `refs/`. */
  const gitRepo = async (path: string, ...refs: string[]) => {
    await makeRepo(path)
    await mkdir(join(path, '.git', 'refs', 'heads'), { recursive: true })
    await planOld(path, ARCHIVED)
    for (const ref of refs) {
      await mkdir(join(path, '.git', 'refs', ref, '..'), { recursive: true })
      await writeFile(join(path, '.git', 'refs', ref), `${'a'.repeat(40)}\n`)
    }
  }
  /** The plan `old` as a pod run at work writes it. `state`: the folder of its docs. */
  const livePlan = (path: string, state?: string) => planOld(path, ' · Status: active', state)
  /** A workflow of the repo with the archived plan `old`. `version`: of its docs. Answers the folder of its docs. */
  const workflow = async (name: string, version: number | 'folder' | 'large' | undefined) => {
    const state = `.openaflow/workflows/${name}/state`
    const readme = join(claimPath, state, 'README.md')
    await planOld(claimPath, ARCHIVED, state)
    if (version === 'folder') await mkdir(readme)
    else if (version !== undefined) await writeFile(readme, `# pod docs\n\npod docs: ${version === 'large' ? 2 : version}\n${version === 'large' ? ' '.repeat(MAX_DOC_BYTES) : ''}`)
    return state
  }
  /** Makes `path` a worktree of the repo, as git writes one. */
  const worktree = async (path: string, repo = claimPath) => {
    const own = join(repo, '.git', 'worktrees', 'w')
    await mkdir(own, { recursive: true })
    await mkdir(path, { recursive: true })
    await writeFile(join(own, 'gitdir'), `${join(path, '.git')}\n`)
    await writeFile(join(own, 'commondir'), '../..\n')
    await writeFile(join(path, '.git'), `gitdir: ${own}\n`)
    return path
  }
  /** A git repo with no pod docs of any kind. */
  const bareRepo = async () => {
    await rm(join(claimPath, 'pod-docs'), { recursive: true })
    await mkdir(join(claimPath, '.git', 'refs', 'heads'), { recursive: true })
  }
  /** A folder link: a junction on Windows, which needs no admin rights. The target can be gone. */
  const link = (at: string, target: string) => symlink(target, at, platform === 'win32' ? 'junction' : 'dir')
  const readme = async (path: string, version: number) => {
    await mkdir(join(path, 'pod-docs'), { recursive: true })
    await writeFile(join(path, 'pod-docs', 'README.md'), `# pod docs\n\npod docs: ${version}\n`)
  }
  const agent = async (path: string, age: number) => {
    const dir = join(root, 'claude', 'projects', projectDirName(path), 's1', 'subagents')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'agent-a.jsonl'), '{}\n')
    await utimes(join(dir, 'agent-a.jsonl'), new Date(NOW - age), new Date(NOW - age))
  }
  const left = (b: Board, path: string) => b.repos.find((r) => r.path === path)?.claims.filter((c) => c.leftover).map((c) => c.portBase)

  test('a repo that only old claims list is removed with them, and every other claim stays', async () => {
    await gitRepo(claimPath, 'heads/main')
    await agent(claimPath, 121 * MIN)
    // The plan is archived in each place: the docs, and those of an old worktree.
    await planOld(await worktree(join(claimPath, '.claude', 'worktrees', 'other')), ARCHIVED)
    await claim(3100, `${claimPath}/ old\n`)
    await movedPlan(claimPath, 'moved')
    await claim(3150, `${claimPath} moved`)
    await claim(3200, `${claimPath} task-done`)
    // Where the file system ignores case, this names the same repo, and its claim goes too.
    const upper = join(root, 'repos', 'CLAIM')
    const knowsCase = !(await ignoresCase(claimPath))
    const others = {
      3300: `${claimPath}-2 task-done`,
      3400: `${claimPath} 2 task-done`,
      3500: `${claimPath}/inner task-done`,
      ...(knowsCase ? { 3600: `${upper} task-done` } : {}),
      3700: 'not a claim',
    }
    for (const [port, text] of Object.entries(others)) await claim(Number(port), text)
    for (const p of [`${claimPath}-2`, `${claimPath} 2`, join(claimPath, 'inner')]) await gitRepo(p)
    if (knowsCase) await gitRepo(upper)
    const s = await setup()
    const id = s.idOf(claimPath)
    expect(left(s.board(), claimPath)).toEqual([3100, 3150, 3200])
    const before = await snapshot(claimPath)
    const res = await s.post({ repoId: id, path: claimPath, claims: [3200, 3100, 3150], kept: [] })
    expect(await res.json()).toEqual({ outcome: 'removed', path: claimPath, logged: true })
    expect(await claimsNow()).toEqual({ ...others, 3110: `${bothPath} alpha` })
    expect(await snapshot(claimPath)).toEqual(before)
    expect(s.board().repos.map((r) => r.path)).not.toContain(claimPath)
    expect(s.logged).toEqual([{ action: 'remove-repo', repoId: id, repo: 'claim', target: claimPath, result: 'removed', message: 'Deleted port claims 3100, 3150, 3200.' }])
  })

  test.each<[string, string, () => Promise<unknown>]>([
    ['a one-off run', 'task-old-demo', async () => {}],
    ['any other name', 'old-demo', () => worktree(join(root, 'elsewhere'))],
    ['a one-off run, with docs in a worktree only', 'task-old-demo', async () => readme(await worktree(join(root, 'elsewhere')), 2)],
    // A plain file proves that no docs are under it.
    ...['docs', 'pod-docs', '.openaflow'].map((file): [string, string, () => Promise<unknown>] => [`any other name, where ${file} is a plain file`, 'old-demo', () => writeFile(join(claimPath, file), 'x')]),
  ])('a repo with no pod docs is removed with the old claim of %s', async (_name, plan, more) => {
    await bareRepo()
    await more()
    await claim(3100, `${claimPath} ${plan}`)
    const s = await setup()
    expect(left(s.board(), claimPath)).toEqual([3100])
    expect((await s.post({ repoId: s.idOf(claimPath), claims: [3100], kept: [] })).status).toBe(200)
    expect(Object.keys(await claimsNow())).toEqual(['3110'])
    expect(s.board().repos.map((r) => r.path)).not.toContain(claimPath)
  })

  const unreadOf = async () => (await setup()).board().repos.find((r) => r.path === claimPath)!.claims.map((c) => [c.leftover, c.unread])

  test('the Board does not blame the docs for a claim that stays for its branch', async () => {
    await gitRepo(claimPath, 'heads/task-x')
    await claim(3100, `${claimPath} task-x`)
    expect(await unreadOf()).toEqual([[undefined, undefined]])
  })

  test.each<[string, () => Promise<unknown>]>([
    ['of another version', () => readme(claimPath, 3)],
    ...['docs', 'pod-docs', '.openaflow'].map((dir): [string, () => Promise<unknown>] => [`where ${dir} leads nowhere`, () => link(join(claimPath, dir), join(root, 'away'))]),
    // The app reads no docs outside the repo, though these are good.
    ['where pod-docs leads out of the repo', async () => {
      await gitRepo(join(root, 'out'))
      await link(join(claimPath, 'pod-docs'), join(root, 'out', 'pod-docs'))
    }],
    ['where a workflow leads out of the repo', async () => {
      await readme(join(root, 'out'), 2)
      await mkdir(join(claimPath, '.openaflow', 'workflows', 'a'), { recursive: true })
      await link(join(claimPath, '.openaflow', 'workflows', 'a', 'state'), join(root, 'out', 'pod-docs'))
    }],
    ['of a workflow with a name that the app does not take', () => workflow('My_flow', 2)],
    ['in pod-docs, beside an .openaflow with no workflow', async () => {
      await readme(claimPath, 2)
      await mkdir(join(claimPath, '.openaflow'))
    }],
  ])('the Board says that a claim stays because the app can not read docs %s', async (_name, make) => {
    await bareRepo()
    await make()
    await claim(3100, `${claimPath} task-old`)
    expect(await unreadOf()).toEqual([[undefined, true]])
  })

  test('a registered repo leaves the config with its old claims, and one that a run may hold keeps it on the Board', async () => {
    await gitRepo(regPath, 'heads/task-live')
    await claim(3100, `${regPath} old`)
    await claim(3200, `${regPath} task-live`)
    const s = await setup()
    const res = await s.post({ repoId: s.idOf(regPath), claims: [3100], kept: [3200] })
    expect(res.status).toBe(200)
    expect((await config()).repos).toEqual([{ path: bothPath }])
    expect(Object.keys(await claimsNow())).toEqual(['3110', '3200'])
    expect(s.board().repos.find((r) => r.path === regPath)).toMatchObject({ source: 'claim', claims: [{ portBase: 3200 }] })
  })

  test.each<[string, string, () => Promise<unknown>]>([
    ['a plan that is not archived', 'alpha', () => gitRepo(claimPath)],
    ['a plan in the archive folder that is not archived', 'moved', async () => {
      await gitRepo(claimPath)
      await movedPlan(claimPath, 'moved', 'active')
    }],
    ['a plan that the repo has no file of', 'gone', () => gitRepo(claimPath)],
    ['an archived plan with its branch', 'old', () => gitRepo(claimPath, 'heads/old')],
    ['an archived plan whose branch is on the remote only', 'old', () => gitRepo(claimPath, 'remotes/origin/old')],
    ['an archived plan whose branch is on a remote with a slash in its name', 'old', () => gitRepo(claimPath, 'remotes/team/fork/old')],
    ['an archived plan whose branch is packed for such a remote', 'old', async () => {
      await gitRepo(claimPath)
      await writeFile(join(claimPath, '.git', 'packed-refs'), `${'a'.repeat(40)} refs/remotes/team/fork/old\n`)
    }],
    ['an archived plan whose remote branch is packed', 'old', async () => {
      await gitRepo(claimPath)
      await writeFile(join(claimPath, '.git', 'packed-refs'), `${'a'.repeat(40)} refs/remotes/origin/old\n`)
    }],
    ['a plan that has the name of an archived one', 'old', async () => {
      await gitRepo(claimPath)
      await movedPlan(claimPath, 'old')
      await livePlan(claimPath)
    }],
    ['a plan that has the name of an archived one in another workflow', 'old', async () => {
      await gitRepo(claimPath)
      await workflow('a', 2)
      await livePlan(claimPath, await workflow('b', 2))
    }],
    ['a live plan in a workflow whose docs have another version', 'old', async () => {
      await gitRepo(claimPath)
      await workflow('a', 2)
      await livePlan(claimPath, await workflow('b', 1))
    }],
    ['a live plan in the pod-docs of a repo that is set up', 'old', async () => {
      await gitRepo(claimPath)
      await workflow('a', 2)
      await livePlan(claimPath)
    }],
    ['a live plan in a workflow with a name that the app does not take', 'old', async () => {
      await gitRepo(claimPath)
      await workflow('a', 2)
      await livePlan(claimPath, await workflow('My_flow', 2))
    }],
    ...([['has another version', 3], ['has no README', undefined], ['has a README that can not be read', 'folder'], ['has a README that is too large', 'large']] as const).map(
      ([what, version]): [string, string, () => Promise<unknown>] => [`a repo with a workflow that ${what}, and so with plans that nobody can see`, 'old', async () => {
        await gitRepo(claimPath)
        await workflow('a', 2)
        await workflow('b', version)
      }],
    ),
    ['a repo that is set up, and whose pod-docs have another version', 'old', async () => {
      await gitRepo(claimPath)
      await workflow('a', 2)
      await writeFile(join(claimPath, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 3\n')
    }],
    ['a live plan in a worktree of the repo', 'old', async () => {
      await gitRepo(claimPath)
      await livePlan(await worktree(join(claimPath, '.claude', 'worktrees', 'old-w1')))
    }],
    ['an archived plan, and a worktree whose docs lead nowhere', 'old', async () => {
      await gitRepo(claimPath)
      await link(join(await worktree(join(root, 'elsewhere')), 'pod-docs'), join(root, 'away'))
    }],
    ...[['pod-docs', 'plans'], ['.openaflow', 'workflows']].map(([over, name]): [string, string, () => Promise<unknown>] => [
      `an archived plan, and a worktree whose ${over}/${name} leads nowhere`,
      'old',
      async () => {
        await gitRepo(claimPath)
        const dir = join(await worktree(join(root, 'elsewhere')), over!)
        await mkdir(dir)
        await link(join(dir, name!), join(root, 'away'))
      },
    ]),
    ['a live plan in a worktree that is elsewhere', 'old', async () => {
      await gitRepo(claimPath)
      await livePlan(await worktree(join(root, 'elsewhere')), '.openaflow/workflows/a/state')
    }],
    ['a plan that is archived in the main folder, and live in the same place of a worktree', 'old', async () => {
      await gitRepo(claimPath)
      await livePlan(await worktree(join(root, 'elsewhere')), await workflow('a', 2))
    }],
    ...([['with no status', ''], ['with a status that the app does not know', ' · Status: parked']] as const).map(([what, status]): [string, string, () => Promise<unknown>] => [
      `a plan ${what} in a worktree`,
      'old',
      async () => {
        await gitRepo(claimPath)
        await planOld(await worktree(join(root, 'elsewhere')), status)
      },
    ]),
    ['an archived plan whose doc in a worktree is too large to read', 'old', async () => {
      await gitRepo(claimPath)
      await planOld(await worktree(join(root, 'elsewhere')), ARCHIVED + ' '.repeat(MAX_DOC_BYTES))
    }],
    ['an archived plan whose doc in a worktree can not be read', 'old', async () => {
      await gitRepo(claimPath)
      await mkdir(join(await worktree(join(root, 'elsewhere')), 'pod-docs', 'plans', 'old.md'), { recursive: true })
    }],
    ['a repo with a worktree whose folder went away', 'old', async () => {
      await gitRepo(claimPath)
      await rm(await worktree(join(root, 'elsewhere')), { recursive: true })
    }],
    ['a live plan in the main folder, when the claim names a worktree', 'old', async () => {
      const main = join(root, 'main')
      await gitRepo(main)
      await livePlan(main)
      await gitRepo(claimPath)
      await rm(join(claimPath, '.git'), { recursive: true })
      await worktree(claimPath, main)
    }],
    ...['codebase-structure.md', 'handoff-queue.md'].map((file): [string, string, () => Promise<unknown>] => [`a repo with pod's first docs, of which it has ${file}`, 'task-x', async () => {
      await bareRepo()
      await mkdir(join(claimPath, 'docs'))
      await writeFile(join(claimPath, 'docs', file), '# x\n')
    }]),
    ['a repo whose pod-docs have no README', 'task-x', async () => {
      await bareRepo()
      await mkdir(join(claimPath, 'pod-docs'))
    }],
    ['a repo whose .openaflow has no workflow', 'task-x', async () => {
      await bareRepo()
      await mkdir(join(claimPath, '.openaflow'))
    }],
    ['a repo with no docs, and a live plan in a worktree', 'old', async () => {
      await bareRepo()
      const path = await worktree(join(root, 'elsewhere'))
      await readme(path, 2)
      await livePlan(path)
    }],
    ['a repo with no docs, and a name that the docs of its worktree do not know', 'gone', async () => {
      await bareRepo()
      await readme(await worktree(join(root, 'elsewhere')), 2)
    }],
    ['a repo with no docs, and docs in a worktree that can not be read', 'task-x', async () => {
      await bareRepo()
      await readme(await worktree(join(root, 'elsewhere')), 3)
    }],
    ['a repo with no docs, and a task with its branch', 'task-x', async () => {
      await bareRepo()
      await writeFile(join(claimPath, '.git', 'refs', 'heads', 'task-x'), `${'a'.repeat(40)}\n`)
    }],
    ['a task whose branch is on the remote only', 'task-x', () => gitRepo(claimPath, 'remotes/origin/task-x')],
    ['a task with its branch', 'task-x', () => gitRepo(claimPath, 'heads/task-x')],
    ['a repo whose branches can not be read', 'task-x', () => makeRepo(claimPath)],
    ['an agent of the repo that worked 2 hours ago', 'task-x', async () => {
      await gitRepo(claimPath)
      await agent(claimPath, 120 * MIN)
    }],
    ['a claim that is new: the run has no branch and no agent yet', 'task-new', async () => {
      await gitRepo(claimPath)
      await claim(3100, `${claimPath} task-new`, 119 * MIN)
    }],
  ])('a claim stays for %s', async (_name, plan, make) => {
    await claim(3100, `${claimPath} ${plan}`)
    await make()
    const s = await setup()
    expect(left(s.board(), claimPath)).toEqual([])
    const before = await claimsNow()
    // Also when a page says that it goes.
    const id = s.idOf(claimPath)
    expect((await s.post({ repoId: id, claims: [3100], kept: [] })).status).toBe(409)
    expect((await s.post({ repoId: id, claims: [], kept: [3100] })).status).toBe(404)
    expect([await claimsNow(), s.logged]).toEqual([before, []])
  })

  test('nothing changes when the claims are not those that the dialog named', async () => {
    await gitRepo(regPath)
    await claim(3100, `${regPath} old`)
    const s = await setup()
    // A run starts while the dialog is open.
    await claim(3200, `${regPath} task-new`, 0)
    const before = [await config(), await claimsNow()]
    const res = await s.post({ repoId: s.idOf(regPath), claims: [3100], kept: [] })
    expect([res.status, await res.json()]).toEqual([409, { error: 'claims changed' }])
    expect([await config(), await claimsNow()]).toEqual(before)
    // The next dialog names it.
    expect(s.board().repos.find((r) => r.path === regPath)!.claims.map((c) => [c.portBase, c.leftover])).toEqual([[3100, true], [3200, undefined]])
  })

  test('a claim that another run took in the last moment stays, and the answer says so', async () => {
    await gitRepo(regPath)
    await claim(3100, `${regPath} old`)
    const taken = `${bothPath} task-other`
    const s = await setup({
      removeRepo: async (p) => {
        await claim(3100, taken, 0)
        return removeRepo(cfgFile, p, platform)
      },
    })
    const id = s.idOf(regPath)
    const res = await s.post({ repoId: id, claims: [3100], kept: [] })
    expect([res.status, await res.json()]).toEqual([500, { error: 'claims unwritable' }])
    expect((await claimsNow())[3100]).toBe(taken)
    expect(s.logged).toEqual([{ action: 'remove-repo', repoId: id, repo: 'reg', target: regPath, result: 'failed', message: "Couldn't delete port claim 3100." }])
  })

  test('validates the claims of the body', async () => {
    const s = await setup()
    for (const claims of ['3100', [3100.5], ['3100'], {}]) expect((await s.post({ repoId: s.idOf(regPath), claims, kept: [] })).status, JSON.stringify(claims)).toBe(400)
    expect((await s.post({ repoId: s.idOf(regPath), claims: [] })).status).toBe(400)
  })
})

describe('remove-repo route: two repos with the same id', () => {
  // A real Board gives these two distinct ids (`repoIds`); the Board is forced here, because the route keeps its
  // path check and its 409 as a safety check.
  const share = (b: Board): Board => ({ ...b, repos: b.repos.map((r) => (r.name.startsWith('chess') ? { ...r, id: 'shared-id' } : r)) })
  let dash: string
  let under: string
  beforeEach(async () => {
    dash = join(root, 'repos', 'chess-web')
    under = join(root, 'repos', 'chess_web')
    await makeRepo(dash)
    await makeRepo(under)
    await rm(join(root, 'ports'), { recursive: true })
    await writeFile(cfgFile, JSON.stringify({ version: 1, repos: [{ path: dash }, { path: under }] }))
  })

  test('without a path the id is ambiguous: 409, and nothing changes', async () => {
    const s = await setup({ mapBoard: share })
    const before = await readFile(cfgFile)
    const res = await s.post({ repoId: s.idOf(dash) })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'ambiguous repo' })
    expect(await readFile(cfgFile)).toEqual(before)
    expect(s.logged).toEqual([])
  })

  test('with its path each one is removed, and only that one', async () => {
    const s = await setup({ mapBoard: share })
    const id = s.idOf(under)
    const res = await s.post({ repoId: id, path: under })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ outcome: 'removed', path: under, logged: true })
    expect((await config()).repos).toEqual([{ path: dash }])
    expect(s.board().repos.map((r) => r.path)).toEqual([dash])
    expect(s.logged).toEqual([{ action: 'remove-repo', repoId: id, repo: 'chess_web', target: under, result: 'removed' }])
    expect((await s.post({ repoId: id, path: dash })).status).toBe(200)
    expect((await config()).repos).toEqual([])
  })

  test('a path that is not the Board repo with that id is not on the board', async () => {
    const s = await setup({ mapBoard: share })
    const before = await readFile(cfgFile)
    for (const path of [join(root, 'repos', 'chess.web'), regPath]) {
      const res = await s.post({ repoId: s.idOf(dash), path })
      expect(res.status, path).toBe(404)
      expect(await res.json()).toEqual({ error: 'not on the board' })
    }
    expect(await readFile(cfgFile)).toEqual(before)
  })

  test('a path that is not a string is a bad request', async () => {
    const s = await setup({ mapBoard: share })
    const res = await s.post({ repoId: s.idOf(dash), path: 7 })
    expect(res.status).toBe(400)
  })
})
