import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Board, HostedSession, RunSummary } from '@openaflow/model'
import { backHash, followRepoId, newSessionHash, moveAfterRemoval, hashFor, nextBack, parseHash, rememberRepoPaths, resolveSelection, SETTINGS_HASH, startClock, LIVE_TICK_MS, wakeAtSilence } from './selection.ts'

const run = (repoId: string, plan?: string): RunSummary => ({
  repoId,
  repo: repoId,
  where: 'x',
  state: plan ? 'running' : 'idle',
  ...(plan ? { plan } : {}),
})

const runs = [run('e--projects-a', 'alpha'), run('e--projects-a', 'beta'), run('e--projects-b')]

describe('selected run', () => {
  it('the hash picks the run', () => {
    expect(resolveSelection(runs, '#/e--projects-a/beta').run).toBe(runs[1])
    expect(resolveSelection(runs, '#/e--projects-b').run).toBe(runs[2])
  })

  it('an unknown, empty, or malformed hash gives the first run', () => {
    for (const hash of ['', '#', '#/', '#/nope/alpha', '#/e--projects-a/gamma', '#/e--projects-a', 'garbage', '#/%E0%A4%A']) {
      expect(resolveSelection(runs, hash).run).toBe(runs[0])
    }
  })

  it('the hash of a run that left the list opens the page of its repo, not a run of another one', () => {
    expect(resolveSelection(runs, '#/e--projects-b/alpha')).toMatchObject({ run: runs[2], view: 'pipeline', hash: '#/e--projects-b' })
    // Where a removal planned another run, that one wins.
    expect(resolveSelection(runs, '#/e--projects-b/alpha', undefined, undefined, '#/e--projects-a/beta').run).toBe(runs[1])
  })

  it('no runs gives none, and an empty hash, so a removed run hash leaves the URL', () => {
    expect(resolveSelection([], '#/e--projects-a/alpha')).toEqual({ run: undefined, view: 'pipeline', slice: undefined, hash: '' })
    expect(resolveSelection([], '').hash).toBe('')
  })

  it('when the selected run vanishes, the selection moves to the first and the hash follows', () => {
    const before = resolveSelection(runs, '#/e--projects-a/beta')
    expect(before.hash).toBe('#/e--projects-a/beta')
    const after = resolveSelection([runs[0]!, runs[2]!], before.hash!)
    expect(after.run).toBe(runs[0])
    expect(after.hash).toBe('#/e--projects-a/alpha')
  })
})

describe('selection follows the hash', () => {
  it('a selected run that moves in the list stays selected', () => {
    const hash = hashFor(runs[1]!)
    const moved = [runs[2]!, runs[1]!, runs[0]!]
    expect(resolveSelection(moved, hash).run).toBe(runs[1])
    expect(resolveSelection(moved, hash).hash).toBe(hash)
    const front = [runs[1]!, runs[0]!, runs[2]!]
    expect(resolveSelection(front, hash).run).toBe(runs[1])
  })

  it('a hash that picks nothing falls to the new first run, not the old one', () => {
    const moved = [runs[2]!, runs[0]!, runs[1]!]
    expect(resolveSelection(moved, '').run).toBe(runs[2])
  })
})

describe('routes', () => {
  const slicesOf = (r: RunSummary) => (r.plan === 'alpha' ? ['L1', 'H 1'] : [])

  it('a plan slug "board" is a plan in the two-segment form', () => {
    expect(parseHash('#/r/board')).toEqual({ repoId: 'r', plan: 'board', view: 'pipeline' })
    const own = [run('r', 'board')]
    expect(resolveSelection(own, '#/r/board')).toMatchObject({ run: own[0], view: 'pipeline', hash: '#/r/board' })
    expect(resolveSelection(own, '#/r/board/board')).toMatchObject({ run: own[0], view: 'board', hash: '#/r/board/board' })
  })

  it('the board hash picks the board view, and a slice on the board opens it', () => {
    expect(resolveSelection(runs, '#/e--projects-a/alpha/board', slicesOf)).toEqual({
      run: runs[0],
      view: 'board',
      slice: undefined,
      hash: '#/e--projects-a/alpha/board',
    })
    expect(resolveSelection(runs, '#/e--projects-a/alpha/board/H%201', slicesOf)).toEqual({
      run: runs[0],
      view: 'board',
      slice: 'H 1',
      hash: '#/e--projects-a/alpha/board/H%201',
    })
  })

  it('a code not on the shown board is dropped, and the hash follows', () => {
    expect(resolveSelection(runs, '#/e--projects-a/alpha/board/Z9', slicesOf)).toMatchObject({
      view: 'board',
      slice: undefined,
      hash: '#/e--projects-a/alpha/board',
    })
    expect(resolveSelection(runs, '#/e--projects-a/beta/board/L1', slicesOf)).toMatchObject({
      run: runs[1],
      slice: undefined,
      hash: '#/e--projects-a/beta/board',
    })
  })

  it('a plan-less run never gets the board view', () => {
    expect(hashFor(runs[2]!, 'board', 'L1')).toBe('#/e--projects-b')
    // `#/e--projects-b/board` names plan "board", which repo b doesn't have.
    expect(resolveSelection(runs, '#/e--projects-b/board').run).toBe(runs[2])
    expect(resolveSelection(runs, '#/e--projects-b/board').view).toBe('pipeline')
  })

  it('a hash naming no run gives the first run’s pipeline', () => {
    expect(resolveSelection(runs, '#/nope/alpha/board/L1', slicesOf)).toEqual({
      run: runs[0],
      view: 'pipeline',
      slice: undefined,
      hash: '#/e--projects-a/alpha',
    })
  })
})

describe("a saved run's hash", () => {
  const id = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const other = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const hash = `#/notes/run/${id}`
  const page = run('notes')

  it('opens the run before it has a plan, after it got one, and after it was folded into another', () => {
    const talk = { ...run('notes'), id }
    // Its own row, never the page of the repo, whichever comes first.
    for (const rows of [[talk, page], [page, talk]]) {
      expect(resolveSelection(rows, hash)).toMatchObject({ run: talk, hash })
      expect(resolveSelection(rows, '#/notes').run).toBe(page)
    }
    // The plan's form then takes the URL, and still opens the run.
    const planned = { ...run('notes', 'tags'), id }
    expect(resolveSelection([page, planned], hash)).toMatchObject({ run: planned, hash: '#/notes/tags' })
    const joined = { ...run('notes', 'tags'), id: other, was: [id] }
    expect(resolveSelection([page, joined], hash)).toMatchObject({ run: joined, hash: '#/notes/tags' })
    expect(resolveSelection([page, joined], '#/notes/tags').run).toBe(joined)
  })

  it('of a run that is gone opens the page of its repo', () => {
    expect(resolveSelection([{ ...run('notes'), id: other }, page], hash)).toMatchObject({ run: page, hash: '#/notes' })
  })
})

describe('live clock', () => {
  afterEach(() => vi.useRealTimers())

  it('ticks every 30 s until stopped', () => {
    vi.useFakeTimers()
    const ticks: number[] = []
    const stop = startClock((now) => ticks.push(now))
    expect(LIVE_TICK_MS).toBe(30_000)
    vi.advanceTimersByTime(29_999)
    expect(ticks).toHaveLength(0)
    vi.advanceTimersByTime(1)
    vi.advanceTimersByTime(30_000)
    expect(ticks).toHaveLength(2)
    stop()
    vi.advanceTimersByTime(90_000)
    expect(ticks).toHaveLength(2)
  })

  it('also ticks at the moment that a session with no signal reads waiting, one session after the other', () => {
    vi.useFakeTimers()
    const at = Date.now()
    const session = (marker: string, startedAt: number, over: Partial<HostedSession> = {}): HostedSession =>
      ({ marker, sessionId: marker, liveSession: marker, sessions: [marker], skill: 'task', startedAt, state: 'live', hooked: false, prompted: false, ...over })
    const boardOf = (...hosted: HostedSession[]) => ({ repos: [{ hosted }, {}] }) as unknown as Board
    // A start that got no answer, and one whose prompt didn't come after its first signal.
    const noAnswer = session('starting', at, { state: 'starting' })
    const noPrompt = session('prompt', at, { hooked: true, startText: 'prompt', turn: { state: 'ended', why: 'done', at: at + 2_000, atStart: 'startup' } })
    const two = boardOf(noAnswer, noPrompt, session('a', at), session('b', at + 4_000), session('signal', at + 1_000, { hooked: true }), session('ended', at + 2_000, { state: 'ended' }))
    // As the page does it: each tick sets the time, and the time sets the next wake-up.
    const ticks: number[] = []
    let stop = () => {}
    const wake = (now: number) => {
      stop = wakeAtSilence(two, now, (next) => {
        ticks.push(next - at)
        wake(next)
      })
    }
    wake(at)
    vi.advanceTimersByTime(9_999)
    expect(ticks).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(ticks).toEqual([10_000, 12_000, 14_000, 30_000])
    // Stopped, or with nobody silent: no tick.
    stop()
    wakeAtSilence(boardOf(session('c', Date.now())), Date.now(), () => ticks.push(-1))()
    for (const none of [undefined, boardOf(), boardOf(session('signal', Date.now(), { hooked: true }))]) wakeAtSilence(none, Date.now(), () => ticks.push(-1))
    vi.advanceTimersByTime(60_000)
    expect(ticks).toHaveLength(4)
  })
})

describe('fix run routes', () => {
  const fix: RunSummary = { repoId: 'r', repo: 'web', plan: 'fix-scroll', fix: 'scroll', where: 'build', state: 'running' }
  const plan: RunSummary = { repoId: 'r', repo: 'web', plan: 'alpha', where: 'x', state: 'idle' }
  const all = [fix, plan]
  const slicesOf = (r: RunSummary) => (r.plan === 'alpha' ? ['A1'] : [])
  const agentsOf = (r: RunSummary) => (r.fix === 'scroll' ? ['a1'] : [])

  it('a fix run is picked by its claim name', () => {
    expect(resolveSelection(all, '#/r/fix-scroll')).toMatchObject({ run: fix, view: 'pipeline', hash: '#/r/fix-scroll' })
  })

  it('a fix run never gets the wave board; the hash follows', () => {
    expect(resolveSelection(all, '#/r/fix-scroll/board', slicesOf, agentsOf)).toMatchObject({ run: fix, view: 'pipeline', slice: undefined, hash: '#/r/fix-scroll' })
    expect(hashFor(fix, 'board')).toBe('#/r/fix-scroll')
  })

  it('the agent route opens one of the run’s agents; an unknown one falls back to the pipeline', () => {
    expect(parseHash('#/r/fix-scroll/agent/a1')).toEqual({ repoId: 'r', plan: 'fix-scroll', view: 'agent', agent: 'a1' })
    expect(resolveSelection(all, '#/r/fix-scroll/agent/a1', slicesOf, agentsOf)).toEqual({ run: fix, view: 'agent', slice: undefined, agent: 'a1', hash: '#/r/fix-scroll/agent/a1' })
    expect(resolveSelection(all, '#/r/fix-scroll/agent/zz', slicesOf, agentsOf)).toMatchObject({ view: 'pipeline', agent: undefined, hash: '#/r/fix-scroll' })
    expect(parseHash('#/r/fix-scroll/agent')).toBeUndefined()
  })

  it('a plan run never gets the agent route', () => {
    expect(resolveSelection(all, '#/r/alpha/agent/a1', slicesOf, () => ['a1'])).toMatchObject({ run: plan, view: 'pipeline', agent: undefined, hash: '#/r/alpha' })
    expect(hashFor(plan, 'agent', 'a1')).toBe('#/r/alpha')
  })
})

describe('fallback while a remove is in flight', () => {
  it('a hash whose run vanished goes to the fallback run, not the first run', () => {
    const left = [runs[0]!, runs[2]!]
    const s = resolveSelection(left, '#/e--projects-a/beta', undefined, undefined, '#/e--projects-b')
    expect(s.run).toBe(runs[2])
    expect(s.hash).toBe('#/e--projects-b')
  })

  it('a live hash keeps its run, and a fallback that names no run falls to the first run', () => {
    expect(resolveSelection(runs, '#/e--projects-a/beta', undefined, undefined, '#/e--projects-b').run).toBe(runs[1])
    expect(resolveSelection([runs[0]!], '#/e--projects-a/beta', undefined, undefined, '#/gone').run).toBe(runs[0])
    expect(resolveSelection([runs[0]!], '#/e--projects-a/beta', undefined, undefined, undefined).run).toBe(runs[0])
  })
})

describe('a repo whose id changed', () => {
  const A = { id: 'x-chess-web', path: 'E:\\x\\chess-web' }
  const B = { id: 'x-chess-web-abc123', path: 'E:\\x\\chess-web' }
  const seen = () => {
    const known = new Map<string, string>()
    rememberRepoPaths(known, [A])
    rememberRepoPaths(known, [B])
    return known
  }

  it('the hash follows the repo to its new id, in every view', () => {
    for (const rest of ['', '/alpha', '/alpha/board', '/alpha/board/A1', '/fix-a/agent/x1']) {
      expect(followRepoId(`#/x-chess-web${rest}`, seen(), [B])).toBe(`#/x-chess-web-abc123${rest}`)
    }
    // And back, when the clash ends.
    expect(followRepoId('#/x-chess-web-abc123/alpha', seen(), [A])).toBe('#/x-chess-web/alpha')
  })

  it('a hash whose id is on the Board, or was never seen, or whose repo left stays as it is', () => {
    expect(followRepoId('#/x-chess-web-abc123/alpha', seen(), [B])).toBe('#/x-chess-web-abc123/alpha')
    expect(followRepoId('#/never/alpha', seen(), [B])).toBe('#/never/alpha')
    expect(followRepoId('#/x-chess-web/alpha', seen(), [{ id: 'y', path: 'E:\\y' }])).toBe('#/x-chess-web/alpha')
    expect(followRepoId('', seen(), [B])).toBe('')
    expect(followRepoId('garbage', seen(), [B])).toBe('garbage')
  })

  it('a removed repo’s id, now another repo’s, names that repo: the id on the Board wins', () => {
    const known = new Map<string, string>()
    rememberRepoPaths(known, [{ id: 'p', path: 'E:\\a' }])
    rememberRepoPaths(known, [{ id: 'p', path: 'E:\\b' }])
    expect(followRepoId('#/p/alpha', known, [{ id: 'p', path: 'E:\\b' }])).toBe('#/p/alpha')
  })
})

describe('settings route', () => {
  it('#settings is the settings view: no run, no repo, and never a hash to write back', () => {
    expect(SETTINGS_HASH).toBe('#settings')
    expect(parseHash('#settings')).toBeUndefined()
    const shown = { run: undefined, view: 'pipeline', slice: undefined, hash: undefined, settings: true }
    expect(resolveSelection(runs, '#settings')).toEqual(shown)
    // No runs would give the empty hash; a remove's fallback would name a run. Neither rewrites the page.
    expect(resolveSelection([], '#settings')).toEqual(shown)
    expect(resolveSelection(runs, '#settings', () => [], () => [], '#/e--projects-a/beta')).toEqual(shown)
    // Any other hash is no settings view.
    for (const hash of ['', '#/e--projects-a/alpha', '#settings/', '#Settings', '#/settings']) expect(resolveSelection(runs, hash).settings).toBeUndefined()
  })

  it('a repo id change never moves #settings', () => {
    const known = new Map([['old', '/p']])
    expect(followRepoId('#settings', known, [{ id: 'new', path: '/p' }])).toBe('#settings')
  })

  it('Back goes to the hash before #settings, else the empty hash', () => {
    // A reload on #settings: nothing before it.
    expect(backHash(undefined)).toBe('')
    const run = '#/e--projects-a/beta'
    let back = nextBack(undefined, run, SETTINGS_HASH)
    expect(backHash(back)).toBe(run)
    // #settings again (the tray, or W5's Open settings) keeps the first one.
    back = nextBack(back, SETTINGS_HASH, SETTINGS_HASH)
    expect(backHash(back)).toBe(run)
    // Leaving the page forgets it, so the next visit records its own.
    back = nextBack(back, SETTINGS_HASH, '#/e--projects-b')
    expect(back).toBeUndefined()
    expect(backHash(nextBack(back, '#/e--projects-b', SETTINGS_HASH))).toBe('#/e--projects-b')
    // From no hash at all: back to none.
    expect(backHash(nextBack(undefined, '', SETTINGS_HASH))).toBe('')
    // Moves between runs record nothing.
    expect(nextBack(undefined, run, '#/e--projects-b')).toBeUndefined()
  })

  it('a remove or an archive never moves the page off #settings', () => {
    expect(moveAfterRemoval('#/e--projects-b', false)).toBe('#/e--projects-b')
    expect(moveAfterRemoval(undefined, false)).toBeUndefined()
    expect(moveAfterRemoval('#/e--projects-b', true)).toBeUndefined()
    expect(moveAfterRemoval('', true)).toBeUndefined()
  })
})

describe('New session route', () => {
  it('names a repo or none, selects no run, and keeps its hash, also for a repo that is gone', () => {
    for (const [hash, newSession] of [
      ['#new', {}],
      [newSessionHash('e--projects-b'), { repoId: 'e--projects-b' }],
      [newSessionHash('a b/c'), { repoId: 'a b/c' }],
      ['#new/nope', { repoId: 'nope' }],
      ['#new/%E0%A4%A', {}],
    ] as const) {
      expect(resolveSelection(runs, hash), hash).toEqual({ run: undefined, view: 'pipeline', slice: undefined, hash, newSession })
    }
    // Not this page: a repo with the id `new`, and anything longer.
    const own = [run('new')]
    expect(resolveSelection(own, '#/new').run).toBe(own[0])
    for (const hash of ['#newer', '#new/a/b']) expect(resolveSelection(runs, hash).newSession, hash).toBeUndefined()
  })

  it('follows its repo to a new id, and Settings goes back to it', () => {
    const known = new Map([['a', '/x/a']])
    expect(followRepoId('#new/a', known, [{ id: 'a~2', path: '/x/a' }])).toBe(newSessionHash('a~2'))
    expect(followRepoId('#new', known, [{ id: 'a~2', path: '/x/a' }])).toBe('#new')
    expect(nextBack(undefined, '#new/a', SETTINGS_HASH)).toBe('#new/a')
  })
})

describe('file view', () => {
  const fileHash = (repoId: string, plan: string, path: string) => `#/${repoId}/${plan}/file/${encodeURIComponent(path)}`
  const oneOff = run('e--projects-a', 'task-fix-x')
  const withOneOff = [...runs, { ...oneOff, fix: 'fix-x' }]

  it('a file hash selects the viewer on its run, with the decoded path and no hash to write back', () => {
    const hash = fileHash('e--projects-a', 'beta', 'reports/a b.html')
    expect(resolveSelection(runs, hash)).toEqual({ run: runs[1], view: 'file', slice: undefined, file: 'reports/a b.html', hash: undefined })
  })

  it('a file hash is never rewritten: not when its run is gone, nor with no runs, nor with a remove in flight', () => {
    const gone = fileHash('e--projects-a', 'gamma', 'reports/x.html')
    expect(resolveSelection(runs, gone)).toEqual({ run: undefined, view: 'file', slice: undefined, file: 'reports/x.html', hash: undefined })
    expect(resolveSelection([], gone)).toEqual({ run: undefined, view: 'file', slice: undefined, file: 'reports/x.html', hash: undefined })
    // A remove's fallback names another run; the viewer still never moves to it.
    const shown = resolveSelection(runs, gone, () => [], () => [], '#/e--projects-a/beta')
    expect(shown.run).toBeUndefined()
    expect(shown.hash).toBeUndefined()
    // Another repo's run with the same plan is not the named run.
    expect(resolveSelection(runs, fileHash('e--projects-b', 'alpha', 'x.md')).run).toBeUndefined()
  })

  it('a file hash on a one-off run names that run; the viewer decides it has no files', () => {
    const shown = resolveSelection(withOneOff, fileHash('e--projects-a', 'task-fix-x', 'reports/x.html'))
    expect(shown.view).toBe('file')
    expect(shown.run).toBe(withOneOff[3])
    expect(shown.hash).toBeUndefined()
  })

  it('a malformed file hash is no file view, and resolves as any unknown hash', () => {
    expect(resolveSelection(runs, '#/e--projects-a/alpha/file/%E0')).toMatchObject({ run: runs[0], view: 'pipeline', hash: '#/e--projects-a/alpha' })
    expect(resolveSelection(runs, '#/e--projects-a/alpha/file/')).toMatchObject({ run: runs[0], view: 'pipeline', hash: '#/e--projects-a/alpha' })
  })

  it('other hashes resolve as before, with no file', () => {
    for (const hash of ['', '#/e--projects-a/beta', '#/e--projects-a/beta/board', '#/e--projects-b', '#settings']) {
      expect(resolveSelection(runs, hash).view).not.toBe('file')
      expect(resolveSelection(runs, hash).file).toBeUndefined()
    }
  })

  it('a file hash follows its repo to a new id', () => {
    const known = new Map([['old', '/p']])
    expect(followRepoId('#/old/alpha/file/reports%2Fx.html', known, [{ id: 'new', path: '/p' }])).toBe('#/new/alpha/file/reports%2Fx.html')
  })
})

describe("the Archive's hashes", () => {
  const [GONE, OLDER, LIVE, FOLDED, UNKNOWN] = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [string, string, string, string, string]
  const runs: RunSummary[] = [{ repoId: 'a', repo: 'a', id: LIVE, plan: 'x', where: '', state: 'idle', was: [FOLDED] }]
  const archived = [{ id: GONE, was: [OLDER], repo: 'a', name: 'Old', about: 'Task', endedAt: 1, by: 'finish' as const }]
  const at = (hash: string, fallback?: string) => resolveSelection(runs, hash, undefined, undefined, fallback, archived)

  it('opens the list and one run, with no run selected, and keeps the hash', () => {
    expect(at('#archive')).toMatchObject({ run: undefined, hash: '#archive', archive: {} })
    expect(at('#archive/gone')).toMatchObject({ run: undefined, hash: '#archive/gone', archive: { id: 'gone' } })
    // Also with no Board list, and with no runs at all.
    expect(resolveSelection([], '#archive')).toMatchObject({ hash: '#archive', archive: {} })
  })

  it('leads the old link of an archived run to its page, also by an old id, and no other link', () => {
    for (const hash of [`#/a/run/${GONE}`, `#/a/run/${OLDER}`]) expect(at(hash)).toMatchObject({ hash: `#archive/${GONE}`, archive: { id: GONE } })
    for (const hash of [`#/a/run/${LIVE}`, `#/a/run/${FOLDED}`, `#/a/run/${UNKNOWN}`]) expect(at(hash).archive).toBeUndefined()
    // The run that a removal planned to go to wins.
    expect(at(`#/a/run/${GONE}`, '#/a/x').run?.id).toBe(LIVE)
  })
})
