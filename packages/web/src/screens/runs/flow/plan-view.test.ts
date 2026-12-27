import { describe, expect, it } from 'vitest'
import { buildRepoModel, listRuns, type AgentRun, type BoardRepo, type Claim, type HostedSession, type PrStatus, type SavedRun, type RunSummary } from '@openaflow/model'
import { loadFixture, withAppRuns } from '@openaflow/model/testing'
import { runHeader, startedAgo } from './plan-view.ts'

const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'pod-docs/plans/sparring-ladder.md'
const LADDER = 'pod-docs/sprints/ladder.md'

/** chess-web as the fixture has it: plan sparring-ladder, an autopilot run on wave 3 of 3 of sprint ladder. */
function chess(edit: (files: Record<string, string>) => void = () => {}, extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  edit(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
/** The same run started with /pod:code: no autopilot line, so the pipeline has a Go step. */
const manual = (files: Record<string, string>) => {
  // The plan doc and the sprint doc both carry pod's autopilot line.
  for (const doc of [PLAN, LADDER]) files[doc] = files[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}

const runOf = (repo: BoardRepo, plan?: string) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === plan)
const ladderRun = { repoId: 'chess', repo: 'chess-web', plan: 'sparring-ladder', where: 'x', state: 'idle' } satisfies RunSummary

describe('plan view', () => {
  it('run header', () => {
    // Autopilot: Research skipped counts as done once a later step started, and Look unknown never does; the live wave is current.
    // The title is the plan's own title (the doc's `# Plan:` line), not its slug; the meta line names the repo and the kind.
    const auto = chess()
    expect(runHeader(runOf(auto, 'sparring-ladder'), auto, NOW)).toEqual({
      title: 'Sparring ladder to Liem',
      // No agents on the Board: the plan's autopilot stamp (2026-10-18T10:31Z) says when it started.
      meta: 'chess-web · Plan · started 2 days ago',
      segments: ['done', 'done', 'done', 'rest', 'done', 'done', 'current', 'rest', 'rest', 'rest'],
      wave: 'Wave 3 of 3',
    })
    // /pod:code: one more step, Go, which the drafted sprint proves.
    const code = chess(manual)
    expect(runHeader(runOf(code, 'sparring-ladder'), code, NOW)?.segments).toEqual(['done', 'done', 'done', 'rest', 'done', 'done', 'done', 'current', 'rest', 'rest', 'rest'])
    // A fresh plan: no sprint is drafted, so it waits for your go.
    const fresh = chess((f) => {
      manual(f)
      f[PLAN] = f[PLAN]!.replace(/^(\| ladder \|.*\|) active (\| — \|)$/m, '$1 planned $2')
      delete f[LADDER]
    })
    const header = runHeader(ladderRun, fresh, NOW)
    expect(header?.segments).toEqual(['done', 'done', 'done', 'rest', 'current', 'rest', 'rest', 'rest', 'rest'])
    expect(header).not.toHaveProperty('wave')
    // A run summary without a title still reads the plan's title from the repo.
    expect(header?.title).toBe('Sparring ladder to Liem')
  })

  it("run header: started is the earliest start among the run's own agents", () => {
    const agent = (id: string, startedAt: number | undefined, fields: Partial<AgentRun> = {}): AgentRun => ({
      id,
      session: 's',
      type: 'pod:engineer',
      tokens: 0,
      ended: true,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...fields,
    })
    const H = 3_600_000
    const repo = chess(() => {}, {
      agents: [
        agent('late', NOW - 2 * H, { plan: 'sparring-ladder' }),
        // Before the autopilot stamp, 2 days ago, so only this agent can give the time.
        agent('early', NOW - 75 * H, { sprint: 'ladder' }),
        // No start time: passed over.
        agent('untimed', undefined, { plan: 'sparring-ladder' }),
        // Another plan's agent never counts.
        agent('other', NOW - 900 * H, { plan: 'board-feel' }),
      ],
    })
    expect(runHeader(runOf(repo, 'sparring-ladder'), repo, NOW)?.meta).toBe('chess-web · Plan · started 3 days ago')
  })

  describe('run header: started falls back from the agents to the stamp to the Generated date', () => {
    const D = 24 * 3_600_000
    const agent = (id: string, startedAt: number): AgentRun => ({ id, session: 's', type: 'pod:engineer', tokens: 0, ended: true, startedAt, plan: 'sparring-ladder' })
    const meta = (repo: BoardRepo, days?: number) => runHeader(runOf(repo, 'sparring-ladder'), repo, NOW, days)?.meta
    /** No autopilot stamp; `generated` replaces the doc's `Generated:` date (none: the field goes). */
    const noStamp = (generated?: string) => (f: Record<string, string>) => {
      manual(f)
      f[PLAN] = f[PLAN]!.replace(/Generated: 2026-10-17 · /, generated === undefined ? '' : `Generated: ${generated} · `)
    }

    /** The plan's autopilot stamp set to `at`. */
    const stampAt = (at: number) => (f: Record<string, string>) => {
      f[PLAN] = f[PLAN]!.replace(/started=\S+/, `started=${new Date(at).toISOString().replace('.000', '')}`)
    }
    /**
     * A time shown as a date is its local day, which depends on the time zone (noon UTC is the next day
     * in Auckland), so the expected text comes from the same local getters.
     */
    const dayOf = (at: number) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date(at).getMonth()]} ${new Date(at).getDate()}`

    it('with a stamp: the earliest of the stamp and every read agent start', () => {
      // The stamp says 2 days ago; the agent, 5 hours ago: the run started at the stamp.
      expect(meta(chess(() => {}, { agents: [agent('a', NOW - 5 * 3_600_000)] }))).toBe('chess-web · Plan · started 2 days ago')
      // An agent before the stamp (a resumed autopilot rewrote it): the agent's time.
      expect(meta(chess(() => {}, { agents: [agent('a', NOW - 5 * D)] }))).toBe('chess-web · Plan · started 5 days ago')
      // A day short of the 30-day window still reads as N days ago.
      expect(meta(chess(() => {}, { agents: [agent('a', NOW - 29 * D + 60_000)] }))).toBe('chess-web · Plan · started 28 days ago')
    })

    it('with a stamp: a read agent near or past the window edge still counts, shown as a date', () => {
      // The reviewer's case: stamp 13 days back, agents 30 and 20 days back: the 30-day agent started the run.
      const repro = chess(stampAt(NOW - 13 * D), { agents: [agent('old', NOW - 30 * D), agent('mid', NOW - 20 * D)] })
      expect(meta(repro)).toBe(`chess-web · Plan · started ${dayOf(NOW - 30 * D)}`)
      // A read agent 40 days back with a 13-day stamp: its start is true, so it counts, as a date.
      expect(meta(chess(stampAt(NOW - 13 * D), { agents: [agent('a', NOW - 40 * D)] }))).toBe(`chess-web · Plan · started ${dayOf(NOW - 40 * D)}`)
      // Exactly at the edge (window less a day) is a date too.
      expect(meta(chess(() => {}, { agents: [agent('a', NOW - 29 * D)] }))).toBe(`chess-web · Plan · started ${dayOf(NOW - 29 * D)}`)
      // A stamp itself past the edge reads as a date.
      expect(meta(chess(stampAt(NOW - 45 * D)))).toBe(`chess-web · Plan · started ${dayOf(NOW - 45 * D)}`)
    })

    it('no stamp: an agent clearly inside the window reads as N ago; near the edge, the Generated date, else the agent as a date', () => {
      const inside = chess(noStamp(), { agents: [agent('a', NOW - 6 * D)] })
      expect(meta(inside, 30)).toBe('chess-web · Plan · started 6 days ago')
      // With a 7-day window, 6 days back is at the edge: older agents may be unread. No Generated date: the agent's day.
      expect(meta(inside, 7)).toBe(`chess-web · Plan · started ${dayOf(NOW - 6 * D)}`)
      // At the edge with a Generated date: the date.
      expect(meta(chess(noStamp('2026-10-01'), { agents: [agent('a', NOW - 6 * D)] }), 7)).toBe('chess-web · Plan · started Oct 1')
      expect(meta(chess(noStamp('2026-08-01'), { agents: [agent('a', NOW - 40 * D)] }))).toBe('chess-web · Plan · started Aug 1')
      // The earliest wins: an edge agent (29.5 days back, Sep 20 or 21 by zone) before the Generated day (Oct 5) reads as its own day.
      expect(meta(chess(noStamp('2026-10-05'), { agents: [agent('a', NOW - 29.5 * D)] }))).toBe(`chess-web · Plan · started ${dayOf(NOW - 29.5 * D)}`)
    })

    it('no stamp and no agent: the Generated date, as a date, never as N days ago', () => {
      expect(meta(chess(noStamp('2026-10-12')))).toBe('chess-web · Plan · started Oct 12')
      expect(meta(chess(noStamp('2026-01-05')))).toBe('chess-web · Plan · started Jan 5')
      // Another year names it.
      expect(meta(chess(noStamp('2025-12-01')))).toBe('chess-web · Plan · started Dec 1, 2025')
    })

    it('no agent, no stamp, and no Generated date: no started part', () => {
      expect(meta(chess(noStamp()))).toBe('chess-web · Plan')
    })
  })

  it('run header for a fix run: the PR title without its prefix, else the slug made readable', () => {
    const name = 'fix-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const fix = { repoId: 'chess', repo: 'chess-web', plan: name, fix: 'sprint-column', where: 'working', state: 'running' } satisfies RunSummary
    const pr = (title: string | undefined): PrStatus => ({ number: 58, state: 'open', checks: 'none', checkedAt: NOW, branch: name, ...(title === undefined ? {} : { title }) })
    const titleWith = (title: string | undefined) => runHeader(fix, chess(() => {}, { claims: [claim], prs: [pr(title)] }), NOW)?.title

    // No PR yet: the slug, dashes to spaces, first letter capital.
    expect(runHeader(fix, chess(() => {}, { claims: [claim] }), NOW)).toEqual({ title: 'Sprint column', meta: 'chess-web · Fix', segments: ['done', 'current', 'rest', 'rest', 'rest', 'rest'] })
    // A PR whose title gh didn't give: the slug too.
    expect(titleWith(undefined)).toBe('Sprint column')
    // The conventional-commit prefix goes, with any scope and breaking mark; the rest keeps its case as written.
    expect(titleWith("fix(runs): the log's rail holds only a status")).toBe("the log's rail holds only a status")
    expect(titleWith('fix(server): gh pr list times out')).toBe('gh pr list times out')
    expect(titleWith('fix: iOS drag sticks')).toBe('iOS drag sticks')
    expect(titleWith('feat!: drop the strip')).toBe('drop the strip')
    expect(titleWith('refactor(model, web)!:   tidy the flow')).toBe('tidy the flow')
    expect(titleWith('FEAT(runs): Calm header')).toBe('Calm header')
    // A title with no prefix stays as it is; a word that isn't a commit type isn't a prefix.
    expect(titleWith('Calm the run header')).toBe('Calm the run header')
    expect(titleWith('Note: keep this')).toBe('Note: keep this')
    // Nothing left after the prefix, or a blank title: the slug.
    expect(titleWith('fix(runs): ')).toBe('Sprint column')
    expect(titleWith('   ')).toBe('Sprint column')
    // The slug's own dashes and underscores all become spaces.
    expect(runHeader({ ...fix, fix: 'run_header-spacing' }, chess(() => {}, { claims: [claim] }), NOW)?.title).toBe('Run header spacing')

    // Started: the earliest of the fix run's engineers and reviewers.
    const engineer: AgentRun = { id: 'e1', session: 's', type: 'pod:engineer', branch: name, startedAt: NOW - 5 * 60_000, tokens: 0, ended: false }
    const started = chess(() => {}, { claims: [claim], agents: [engineer] })
    expect(runHeader(fix, started, NOW)?.meta).toBe('chess-web · Fix · started 5 min ago')
    // A fix run has no plan doc to fall back on, so its earliest agent counts whatever the window.
    const old = chess(() => {}, { claims: [claim], agents: [{ ...engineer, startedAt: NOW - 40 * 24 * 3_600_000 }] })
    expect(runHeader(fix, old, NOW, 30)?.meta).toBe('chess-web · Fix · started 40 days ago')
  })

  it('run header for a /pod:task run: Task in the meta line; the name as a fix run reads it', () => {
    const name = 'task-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const task = { repoId: 'chess', repo: 'chess-web', plan: name, fix: 'sprint-column', where: 'build', state: 'running' } satisfies RunSummary
    const engineer: AgentRun = { id: 'e1', session: 's', type: 'pod:engineer', branch: name, startedAt: NOW - 5 * 60_000, tokens: 0, ended: false }
    expect(runHeader(task, chess(() => {}, { claims: [claim] }), NOW)).toEqual({ title: 'Sprint column', meta: 'chess-web · Task', segments: ['done', 'current', 'rest', 'rest', 'rest', 'rest'] })
    expect(runHeader(task, chess(() => {}, { claims: [claim], agents: [engineer] }), NOW)?.meta).toBe('chess-web · Task · started 5 min ago')
    const pr: PrStatus = { number: 58, state: 'open', checks: 'none', checkedAt: NOW, branch: name, title: 'feat(model): read task runs' }
    expect(runHeader(task, chess(() => {}, { claims: [claim], prs: [pr] }), NOW)?.title).toBe('read task runs')
  })

  it('the header of a saved run', () => {
    const H = 3_600_000
    const read = (over: Partial<SavedRun>, extra: Partial<BoardRepo> = {}) => {
      const repo = chess(() => {}, { saved: [{ id: 'a', kind: 'work', startedAt: NOW - H, sessions: [], ref: 'sparring-ladder', ...over }], ...extra })
      return runHeader(listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.id === 'a'), repo, NOW)
    }
    const title = 'Sparring ladder to Liem'
    const rename = (name: string) => ({ repoId: 'chess', id: 'a', name })
    // No name, or the plan's own: the small line has nothing to add. The stamp, 2 days ago, is before the saved start.
    for (const over of [{}, { name: title, nameFrom: 'claude' as const }]) {
      expect(read(over)).toMatchObject({ title, meta: 'chess-web · Plan · started 2 days ago', rename: rename(title) })
    }
    // Another name: the plan's title is on the small line. Only the user's text is a name that will change.
    for (const nameFrom of ['text', 'claude', 'user'] as const) {
      const header = read({ name: 'Ladder', nameFrom })
      expect(header).toMatchObject({ title: 'Ladder', meta: `chess-web · Plan · ${title} · started 2 days ago`, rename: rename('Ladder') })
      expect(header?.quiet, nameFrom).toBe(nameFrom === 'text' ? true : undefined)
    }
    // The saved start is the earlier one.
    expect(read({ startedAt: NOW - 75 * H })?.meta).toBe('chess-web · Plan · started 3 days ago')
    // A plan written today, with no agent yet: its saved time says more than its day.
    const today = (files: Record<string, string>) => {
      for (const doc of [PLAN, LADDER]) files[doc] = files[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '').replace(/Generated: \d{4}-\d{2}-\d{2}/, 'Generated: 2026-10-20')
    }
    const model = chess(today).model
    expect(read({ startedAt: NOW - 60_000 }, { model })?.meta).toBe('chess-web · Plan · started 1 min ago')

    // A one-off run, and a run with no plan yet: its name, its kind of work, and its start.
    const claims = [{ portBase: 3100, repoPath: '/c', plan: 'task-scroll' }]
    expect(read({ ref: 'task-scroll', name: 'Scroll', nameFrom: 'user' }, { claims })).toMatchObject({ title: 'Scroll', meta: 'chess-web · Task · started 1 h ago' })
    const session: HostedSession = { marker: 'm', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'plan', startedAt: NOW - H, state: 'live', hooked: true, prompted: true }
    const talk = { ref: undefined, sessions: ['m'] }
    expect(read(talk, { hosted: [session] })).toEqual({ title: 'Plan session', meta: 'chess-web · started 1 h ago', segments: [], rename: rename('Plan session') })
    expect(read({ ...talk, name: 'why', nameFrom: 'text' }, { hosted: [session] })).toEqual({ title: 'why', quiet: true, meta: 'chess-web · Plan session · started 1 h ago', segments: [], rename: rename('why') })
  })

  it('run header for a repo row, a plan the repo lacks, and no run', () => {
    const repo = chess()
    // A repo with no plan: the repo is the title, so the meta line has nothing more to say.
    const row = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' } satisfies RunSummary
    expect(runHeader(row, repo, NOW)).toEqual({ title: 'chess-web', meta: '', segments: [] })
    // A plan the repo doesn't have: its slug made readable, no strip.
    expect(runHeader({ ...row, plan: 'gone-plan' }, repo, NOW)).toEqual({ title: 'Gone plan', meta: 'chess-web · Plan', segments: [] })

    expect(runHeader(undefined, repo, NOW)).toBeUndefined()
    expect(runHeader(row, undefined, NOW)).toBeUndefined()
    // Another repo's run never reads as this repo's.
    expect(runHeader({ ...row, repoId: 'other' }, repo, NOW)).toBeUndefined()
  })

  it('started time reads like a CI page', () => {
    const S = 1000
    const M = 60 * S
    const H = 60 * M
    const D = 24 * H
    const cases: [number, string][] = [
      [-5 * M, 'just now'], // a clock ahead of ours
      [0, 'just now'],
      [59 * S, 'just now'],
      [M, '1 min ago'],
      [59 * M + 59 * S, '59 min ago'],
      [H, '1 h ago'],
      [23 * H + 59 * M, '23 h ago'],
      [D, '1 day ago'],
      [2 * D + 23 * H, '2 days ago'],
      [45 * D, '45 days ago'],
    ]
    expect(cases.map(([ago]) => startedAgo(NOW - ago, NOW))).toEqual(cases.map(([, words]) => words))
  })
})
