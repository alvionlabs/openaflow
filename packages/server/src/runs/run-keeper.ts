// The run keeper: the one writer of the saved runs. It makes a run at Start, finds which run a session belongs to, takes
// over the runs of the version before, names them, and says when one finished. It knows a way of working only as a
// `RunWork`. The rules are sprint saved-runs' shared contract §3 and §5, and sprint run-end's §2 to §4, §7, and §12
// (.openaflow/workflows/claude-pod/state/sprints/).

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  buildRepoModel,
  joinedRun,
  listRuns,
  namesOf,
  rowSessions,
  sessionName,
  shownSession,
  type AgentRun,
  type ArchivedPage,
  type ArchivedRun,
  type Board,
  type BoardRepo,
  type EndedRef,
  type FoundRun,
  type HostedSession,
  type MovedBranch,
  type OwnedRun,
  type RunRecord,
  type RunSummary,
  type RunTouch,
  type RunWork,
  type SavedRun,
  type SkillId,
} from '@openaflow/model'
import { sameRepoPath } from '../repos/repo-paths.ts'
import { sessionFileOf } from '../sessions/session-paths.ts'
import type { StoredSession } from '../sessions/session-store.ts'
import type { TitleReader } from '../sessions/session-title.ts'
import type { UserPrompts } from '../sessions/user-prompts.ts'
import type { NewRun, RunChange, RunStore, StoredRun } from './run-store.ts'

export type RunStart = { marker: string; repoPath: string; skill: SkillId; text: string; startedAt: number }
/** What the keeper reads of a session's record. */
export type SessionState = Pick<StoredSession, 'marker' | 'state'>

/** What the saved runs say before a Board is read. */
export type BoardStart = {
  /** The closed sessions that only archived runs have: they aren't on the Board, and nothing reads their hook file. */
  hidden: ReadonlySet<string>
  /** The runs of the repo that can show, from its sessions and agents, before its PRs are known. `undefined`: until the first start is over, those that are found. */
  refsOf(repo: BoardRepo): string[] | undefined
  /** The other branches whose PR the runs of the repo need: see `BoardRepo.heads`. */
  headsOf(repo: BoardRepo): string[]
}

/** When gh said which PR the branch has: the PRs beside it are not older. */
export type AnsweredAt = (repoPath: string, branch: string) => number | undefined

export type RunKeeper = {
  /**
   * Saves the run of a new session, and answers its id: `undefined` when it couldn't, and the session starts all the same.
   * Call it before the session's record is added, so no Board has the session without its run.
   */
  started(start: RunStart): Promise<string | undefined>
  /** The session never started: the run that Start made for it goes. */
  startFailed(marker: string): void
  /** `to` takes the place of `from` in every run. */
  resumed(from: string, to: string): void
  /** Call it first for each Board. It rejects when the store fails. */
  before(records: readonly SessionState[], now: number): Promise<BoardStart>
  /**
   * Brings the saved runs up to date with a new Board's repos, then fills each repo's `saved`, `refs`, and `heads`, and answers the
   * archived runs. It rejects when the store fails, and then it changed no repo. `isWhole: false`: some repos or
   * the sessions are missing, so the first start isn't over yet. `records`: every session the app has. Left out: those of the
   * repos. `hasGap`: sessions from before are missing in it, so none that isn't there was dismissed.
   * `answeredAt`: what gh had said when the PRs of these repos were read. Left out: nothing, so no branch is attached to a run.
   */
  sync(repos: BoardRepo[], now: number, o?: { isWhole?: boolean; records?: readonly SessionState[]; hasGap?: boolean; answeredAt?: AnsweredAt }): Promise<{ archive: ArchivedRun[] }>
  /** The user's own name for a run, by its id or that of a run folded into it. `false`: no such run in the list. Rejects when the store fails. */
  rename(id: string, name: string): Promise<boolean>
  /** A saved run by its id, or that of a run folded into it, also an archived one. `alone`: its sessions that no other live run has. */
  find(id: string): Promise<{ run: StoredRun; alone: string[] } | undefined>
  /** Moves a run of the Board's `repo` to the Archive, and turns off its Auto-continue. `repeat`: it is there already. */
  archive(repo: BoardRepo, id: string, by: ArchivedRun['by'], now: number): Promise<'archived' | 'repeat' | 'not a run' | 'not finished'>
  /** Brings back a run that the user archived by hand. `repeat`: it is live. `repos`: those of the Board. */
  restore(id: string, records: readonly SessionState[], repos?: readonly BoardRepo[]): Promise<'restored' | 'repeat' | 'not a run' | 'finished' | 'newer run' | 'nothing to restore'>
  /** The user saw these runs in the Archive. An id that names none is ignored. */
  seen(ids: readonly string[]): Promise<void>
  /** The sessions that only archived runs have, each with the time when the last of them was archived. */
  leftSessions(): Promise<Map<string, number>>
  /** One archived run. `repos`: those of the Board. */
  page(id: string, repos: readonly BoardRepo[], records: readonly SessionState[]): Promise<ArchivedPage | undefined>
  /** What the Board says about the store. `undefined`: all is well. */
  status(): Board['runStore']
  /** Waits for the changes asked for so far, then closes the store. */
  close(): Promise<void>
}

export type RunKeeperDeps = {
  store: RunStore
  /** The way of working: which runs there are, and when one is over. */
  work: RunWork
  /** Whether this server saves runs. One that doesn't only reads them. */
  writable: boolean
  platform: NodeJS.Platform
  claudeDir: string
  titles: TitleReader
  /** The first prompt that the user sent in a session after a time. Left out: a session of archived runs never gets a new one. */
  prompts?: UserPrompts
  /** Turns off the Auto-continue of a run that goes to the Archive. It rejects when that can't be saved, and the run then stays. */
  autoOff?: (repo: Pick<BoardRepo, 'path' | 'caseless'>, ref: string) => Promise<void>
  /** A UUID v4. Left out: `crypto.randomUUID`. */
  newId?: () => string
}

export const NAME_MAX = 120
/** How often a change is made anew because another server on the same config folder saved one first. */
const TRIES = 10
/**
 * How long a new branch waits for gh and for an engineer at work to say whose it is, before it is a run of its own. Longer
 * than the slowest pace at which gh is asked about a branch (`NO_PR_SLOW_MS`).
 */
export const MOVE_WAIT_MS = 10 * 60_000
/**
 * With no Board for longer than this, the wait begins anew: the computer slept, so gh wasn't asked. A Board comes each
 * 30 s while the app is at work (`TICK_MS`), a little later when gh is slow.
 */
const MOVE_GAP_MS = 2 * 60_000

/** The first line of `text`, cut at a word to `NAME_MAX` characters with `…`. `undefined`: no text. */
export function shortName(text: string): string | undefined {
  const line = (text.trim().split(/[\r\n\u2028\u2029]/, 1)[0] ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= NAME_MAX) return line || undefined
  const head = line.slice(0, NAME_MAX)
  const space = head.lastIndexOf(' ')
  // A first word longer than the limit is cut inside, but never inside a character.
  const cut = space > 0 ? head.slice(0, space) : head.slice(0, -1).replace(/[\uD800-\uDBFF]$/, '')
  return `${cut}…`
}

/** The kind of work in a record, which is also the name of a run with none of its own. An older version saved a talk as `Just talk`. */
const talkNow = (words: string | undefined) => (words === 'Just talk' ? sessionName({ skill: 'plain' }) : words)

const isLive = (run: StoredRun) => run.archivedAt === undefined
const has = (run: StoredRun, id: string) => run.id === id || run.was?.includes(id) === true

/** What the Board shows of a live run. */
function toSaved({ repoPath: _path, state: _state, fromStart: _start, archivedAt: _at, archivedBy: _by, seen: _seen, record, ...run }: StoredRun): SavedRun {
  if (run.finishedAt === undefined || !record) return run
  return { ...run, ...(record.left.length > 0 ? { left: record.left } : {}), ...(record.pr ? { pr: record.pr } : {}) }
}

/** When and how a run with a `ref` ended, for each name that it had: it finished, or the user archived it. */
function endOf(run: StoredRun): EndedRef[] {
  const { sessions, finishedAt, archivedAt, record } = run
  const at = finishedAt ?? archivedAt
  if (at === undefined) return []
  return namesOf(run).map((ref) => ({ ref, at, sessions, ...(record?.pr ? { pr: record.pr.number } : {}) }))
}

/** What says whose an agent is: which sessions a run has, and from when to when it took work. */
const toOwned = ({ id, ref, branches, sessions, startedAt, fromStart, finishedAt, archivedAt }: StoredRun): OwnedRun => ({
  id,
  sessions,
  startedAt,
  ...(ref === undefined ? {} : { ref }),
  ...(branches ? { branches } : {}),
  ...(fromStart ? { fromStart } : {}),
  ...((finishedAt ?? archivedAt) === undefined ? {} : { endedAt: finishedAt ?? archivedAt }),
})

const byTime = (a: { at: number }, b: { at: number }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
const isOpen = (h: { state: HostedSession['state'] }) => h.state === 'starting' || h.state === 'live'
const unique = <T>(xs: readonly T[]) => [...new Set(xs)]
const rowsOf = (repo: BoardRepo, now: number) => listRuns({ generatedAt: now, gh: 'unknown', repos: [repo] }, now)

/** The sessions that some archived run has, and no live one. */
function leftOver(runs: readonly StoredRun[]): Map<string, number> {
  const live = new Set(runs.filter(isLive).flatMap((r) => r.sessions))
  const left = new Map<string, number>()
  for (const { sessions, archivedAt } of runs) {
    if (archivedAt === undefined) continue
    for (const marker of sessions) if (!live.has(marker)) left.set(marker, Math.max(archivedAt, left.get(marker) ?? archivedAt))
  }
  return left
}

/** A run that the user archived before it finished can come back, while something of it is there. */
const canRestore = (run: StoredRun, records: ReadonlySet<string>) =>
  run.archivedBy === 'user' && run.finishedAt === undefined && (run.ref !== undefined || run.sessions.some((m) => records.has(m)))

/** The live run that has the name: the one whose `ref` it is, else the first one that has it as a branch. */
const liveWith = (runs: readonly StoredRun[], name: string) => runs.find((r) => isLive(r) && r.ref === name) ?? runs.find((r) => isLive(r) && namesOf(r).includes(name))

/**
 * The runs, each live one only with the branches that no other live run has. Two can have one branch only after the version
 * before, which doesn't know `branches`, made a run of it.
 */
function apart(runs: readonly StoredRun[]): StoredRun[] {
  return runs.map((run) => {
    if (!run.branches || !isLive(run)) return run
    const { branches, ...rest } = run
    const own = branches.filter((branch) => liveWith(runs, branch) === run)
    return own.length === 0 ? rest : { ...rest, branches: own }
  })
}

/** An answer that changes nothing. */
const no = <T extends string>(answer: T) => ({ answer, changes: [] })

export function createRunKeeper(deps: RunKeeperDeps): RunKeeper {
  const { store, work } = deps
  const newId = deps.newId ?? randomUUID
  /**
   * The marker that took a session's place, or `undefined` for one that never started. A Board can be older than the
   * change, and then still has the old marker.
   */
  const moved = new Map<string, string | undefined>()
  /** The sessions started since this server's start: a Board can be older than their record. */
  const begun = new Set<string>()
  /** Changes that must not be lost when the store fails for a moment: the next turn tries them again. */
  const owed: (() => Promise<void>)[] = []
  /** Since when each branch waits, by the run that it may be of (`MOVE_WAIT_MS`), and the last Board that it waited on. */
  const waits = new Map<string, { since: number; last: number }>()
  /** The sessions that were open at the last Board: one that closed since is looked at once more. */
  let wereOpen: ReadonlySet<string> = new Set()
  let isImported = false
  let last: Promise<unknown> = Promise.resolve()

  const payOwed = async () => {
    while (owed.length > 0) {
      await owed[0]!()
      owed.shift()
    }
  }

  /** Runs `work` after every change asked for before it, so a read and the `apply` after it never mix with another one. */
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const done = last.then(async () => {
      await payOwed()
      return job()
    })
    last = done.catch(() => {})
    return done
  }

  /**
   * Saves the changes that follow from the saved runs, and answers what `plan` does. When another server saved something
   * since they were read, `plan` runs again on the runs of now, so two servers never save one run twice.
   */
  async function change<T>(plan: (runs: StoredRun[]) => Promise<{ answer: T; changes: RunChange[] }>): Promise<T> {
    for (let i = 0; i < TRIES; i++) {
      const runs = await store.list()
      const { answer, changes } = await plan(runs)
      if (changes.length === 0 || (await store.apply(changes, runs))) return answer
    }
    throw new Error('another server changes the runs all the time')
  }

  /** Asks for a change that nobody waits for. The store itself logs why it fails. */
  const owe = (job: () => Promise<void>) => {
    if (!deps.writable) return
    owed.push(job)
    inTurn(async () => {}).catch(() => {})
  }

  const markerNow = (marker: string): string | undefined => {
    let now: string | undefined = marker
    while (now !== undefined && moved.has(now)) now = moved.get(now)
    return now
  }

  const markersOf = (records: readonly SessionState[]) => new Set(records.flatMap((r) => markerNow(r.marker) ?? []))

  /** The repo with each session's marker as it is now, and without what an earlier Board saved on it. */
  function asNow({ refs: _refs, saved: _saved, ...board }: BoardRepo): BoardRepo {
    const repo = { ...board, agents: board.agents.map(({ runs: _, ...a }) => a) }
    if (!repo.hosted) return repo
    const hosted = repo.hosted.flatMap((s) => {
      const marker = markerNow(s.marker)
      return marker === undefined ? [] : [marker === s.marker ? s : { ...s, marker }]
    })
    return { ...repo, hosted }
  }

  const isIn = (repo: { path: string; caseless?: boolean }, run: Pick<StoredRun, 'repoPath'>) => sameRepoPath(repo.path, run.repoPath, deps.platform, repo.caseless === true)

  /** The saved runs of the repo. */
  const runsIn = (repo: { path: string; caseless?: boolean }, runs: readonly StoredRun[]) => apart(runs.filter((r) => isIn(repo, r)))
  const movedIn = (repo: BoardRepo, runs: readonly StoredRun[], now: number, answeredAt?: AnsweredAt): MovedBranch[] =>
    work.moved(repo, runs.map(toOwned), now, (branch) => answeredAt?.(repo.path, branch))
  /** The found runs that no live run has, and that can't be the moved work of one. */
  const loose = (found: readonly FoundRun[], runs: readonly StoredRun[], moved: readonly MovedBranch[]) =>
    found.map((f) => f.ref).filter((ref) => !liveWith(runs, ref) && !moved.some((m) => m.branch === ref))
  /** The branches to ask gh about beside the `ref` of each run. */
  const headsOf = (runs: readonly StoredRun[], moved: readonly MovedBranch[]) => {
    const live = runs.filter(isLive)
    return unique([...live.flatMap((r) => (r.branches ? namesOf(r) : [])), ...moved.map((m) => m.branch)]).filter((name) => !live.some((r) => r.ref === name))
  }

  const settled = async () => (isImported ||= await store.imported())

  /**
   * The runs that are there in the repo, by what an ended run left: a name of one counts only for new work. Until the first
   * start is over, also each one that a port claim names: the version before listed it for that. `runs`: all that are saved for the repo.
   */
  function foundIn(repo: BoardRepo, runs: readonly StoredRun[], now: number, isSettled: boolean): FoundRun[] {
    const ends = runs.flatMap(endOf)
    const all = work.found(repo, now)
    const again = ends.filter((e) => all.some((f) => f.ref === e.ref))
    const found = again.length > 0 ? work.found(work.without(repo, again), now) : all
    if (isSettled) return found
    const claimed = new Set(repo.claims.map((c) => c.plan))
    // With no word about the branches, each run that an app session worked on is there.
    const { branches: _none, ...open } = repo
    const others = work.found(open, now).filter(({ ref }) => claimed.has(ref) && !found.some((f) => f.ref === ref) && !ends.some((e) => e.ref === ref))
    return [...found, ...others]
  }

  /**
   * The repo as the page gets it: the live runs, and nothing of an ended run, or of an older PR, on one that has its name
   * now. `more`: found runs that aren't saved, because this server only reads.
   */
  function boardOf(repo: BoardRepo, runs: readonly StoredRun[], more: readonly string[] = []): BoardRepo {
    const live = runs.filter(isLive)
    const refs = unique([...live.flatMap((r) => r.ref ?? []), ...more])
    const names = [...refs, ...live.flatMap(namesOf)]
    const again = runs.filter((r) => !isLive(r)).flatMap(endOf).filter((e) => names.includes(e.ref))
    const clean = again.length > 0 ? work.without(repo, again) : repo
    return work.withoutOldPrs({ ...work.own(clean, runs.map(toOwned)), refs, saved: live.map(toSaved) })
  }

  /**
   * Whether the session of a touch goes on with that run. A command or a plan file says so. When only an agent named it, the
   * session can be another run's that looks at this one: a branch in a dispatch never moves a session that has a run, and a
   * plan does only when the session did nothing else in that job. `touches`: all of the repo's, oldest first.
   */
  function goesOn(t: RunTouch & { ref: string }, runs: readonly StoredRun[], touches: readonly (RunTouch & { ref: string })[]): boolean {
    if (t.by === undefined || !runs.some((r) => r.sessions.includes(t.marker))) return true
    return t.by === 'plan' && !touches.some((u) => u.marker === t.marker && u.ref !== t.ref && u.job === t.job && u.at < t.at)
  }

  /** What the app keeps of a run. `repo`: the repo as the page has it. */
  function recordOf(repo: BoardRepo, run: StoredRun, now: number): RunRecord {
    const saved = [...(repo.saved ?? []).filter((r) => r.id !== run.id), toSaved(run)]
    const whole = { ...repo, saved }
    const bare: RunSummary = { repoId: repo.id, repo: repo.name, id: run.id, ...(run.ref === undefined ? {} : { plan: run.ref }), where: '', state: 'idle' }
    const record = work.record(whole, rowsOf(whole, now).find((r) => r.id === run.id) ?? bare, now)
    // A rename can be newer than the Board.
    return run.name === undefined ? record : { ...record, name: run.name }
  }

  /** Turns off the run's Auto-continue. `false`: it couldn't, so the run must not end yet. */
  const turnOff = async (repo: BoardRepo, ref: string) => {
    try {
      await deps.autoOff?.(repo, ref)
      return true
    } catch {
      return false
    }
  }

  /** The changes that bring one repo's runs up to date. `runs`: all that are saved for it. It writes nothing. */
  async function changesOf(board: BoardRepo, runs: readonly StoredRun[], now: number, o: { isSettled: boolean; isFirstStart: boolean; answeredAt?: AnsweredAt }): Promise<RunChange[]> {
    const repo = asNow(board)
    const sessions = repo.hosted ?? []
    const changes: RunChange[] = []
    // The runs as they are after `changes`.
    let saved = runs.map((r) => ({ ...r, sessions: [...r.sessions] }))
    const add = (run: Omit<NewRun, 'id' | 'repoPath'>) => {
      const whole = { id: newId(), repoPath: repo.path, ...run }
      changes.push({ do: 'add', run: whole })
      saved.push({ ...whole, sessions: [...whole.sessions] })
    }
    /** The live run that has the name. A run that ended takes no new work. */
    const holder = (ref: string) => liveWith(saved.filter((r) => r.finishedAt === undefined), ref)
    const goTo = (run: StoredRun, branch: string) => {
      run.branches = [...(run.branches ?? []).filter((b) => b !== branch), branch]
      changes.push({ do: 'branch', id: run.id, branch })
    }
    /** The branches that wait: a later Board says whose they are. */
    let waiting: string[] = []
    /** Attaches each branch that the work of a run moved to, one at a time: each one can say more about the next. */
    const attach = () => {
      for (;;) {
        const moved = movedIn(repo, saved, now, o.answeredAt)
        const next = moved.find((m) => m.isSure)
        if (!next) {
          waiting = moved.filter((m) => {
            const key = JSON.stringify([m.id, m.branch])
            const known = waits.get(key)
            const since = known && now - known.last <= MOVE_GAP_MS ? known.since : now
            waits.set(key, { since, last: now })
            return now - since < MOVE_WAIT_MS
          }).map((m) => m.branch)
          return
        }
        goTo(saved.find((r) => r.id === next.id)!, next.branch)
      }
    }
    const planless = (marker: string) => saved.find((r) => isLive(r) && r.ref === undefined && r.sessions.includes(marker))

    let found = foundIn(repo, saved, now, o.isSettled)
    // New work has the name of a finished run that is still in the list: that one goes to the Archive at once.
    for (const old of saved) {
      if (!isLive(old) || old.finishedAt === undefined || !found.some((f) => namesOf(old).includes(f.ref))) continue
      if (await turnOff(repo, old.ref!)) {
        Object.assign(old, { archivedAt: now, archivedBy: 'finish' })
        changes.push({ do: 'archive', id: old.id, at: now, by: 'finish' })
      } else found = found.filter((f) => !namesOf(old).includes(f.ref))
    }

    const touches = found.flatMap(({ ref, touches: mine }) => mine.map((t) => ({ ref, ...t })))
    // A live run takes a session that names it also when nothing else of it is there.
    const quiet = unique(saved.flatMap((r) => namesOf(r).filter((name) => holder(name) === r && !found.some((f) => f.ref === name))))
    if (quiet.length > 0) {
      for (const s of boardOf(repo, saved).hosted ?? []) for (const { slug, at } of s.plans ?? []) if (quiet.includes(slug)) touches.push({ ref: slug, marker: s.marker, at })
    }
    touches.sort(byTime)

    // 1. A branch that the work of a run moved to is that run's. A run with no `ref` takes the found run that one of its sessions touched first.
    attach()
    for (const { ref, marker } of touches) {
      const run = holder(ref) || waiting.includes(ref) ? undefined : planless(marker)
      if (!run) continue
      Object.assign(run, { ref, kind: 'work' })
      changes.push({ do: 'set', id: run.id, fields: { ref, kind: 'work' } })
      attach()
    }
    // 2. Any other found run is a new one, the one that was touched first before the others.
    const begin = (ref: string) => touches.find((t) => t.ref === ref)?.at ?? Number.POSITIVE_INFINITY
    for (const { ref, startedAt } of found.toSorted((x, y) => byTime({ at: begin(x.ref) }, { at: begin(y.ref) }))) {
      if (holder(ref) || waiting.includes(ref)) continue
      const mine = touches.filter((t) => t.ref === ref)
      add({ ref, kind: 'work', startedAt: startedAt ?? now, sessions: unique(mine.filter((t, i) => i === 0 || goesOn(t, saved, touches)).map((t) => t.marker)) })
      attach()
    }
    // Every found run is saved now, or waits. A later session joins the one it touched, and its own run with no `ref` is folded into it.
    for (const touch of touches) {
      const { ref, marker } = touch
      const into = holder(ref)
      if (!into) continue
      // It joined before: a run with no `ref` that has it too came back from the Archive, and stays a run of its own.
      if (into.sessions.includes(marker) || !goesOn(touch, saved, touches)) continue
      const own = planless(marker)
      if (own) {
        changes.push({ do: 'fold', id: own.id, into: into.id })
        if (own.nameFrom === 'user' && own.name !== undefined && into.nameFrom !== 'user') {
          Object.assign(into, { name: own.name, nameFrom: own.nameFrom })
          changes.push({ do: 'set', id: into.id, fields: { name: own.name, nameFrom: own.nameFrom } })
        }
        into.sessions.push(...own.sessions.filter((s) => !into.sessions.includes(s)))
        saved = saved.filter((r) => r !== own)
      } else {
        into.sessions.push(marker)
        changes.push({ do: 'link', id: into.id, session: marker })
      }
    }

    // A session that only archived runs have goes on when the user sends a prompt there: that is a talk of its own.
    if (deps.prompts && o.isSettled) {
      for (const [marker, archivedAt] of leftOver(saved)) {
        const session = sessions.find((s) => s.marker === marker)
        if (!session || !(isOpen(session) || wereOpen.has(marker))) continue
        const prompt = await deps.prompts(marker, archivedAt)
        if (!prompt) continue
        const name = shortName(prompt.text ?? '')
        add({ kind: 'talk', startedAt: prompt.at, sessions: [marker], fromStart: true, ...(name === undefined ? {} : { name, nameFrom: 'text' as const }) })
      }
    }

    // The first start after the update: each session with no run that is open, or that its repo's page shows.
    if (o.isFirstStart) {
      const shown = shownSession(rowSessions(repo, undefined, now))
      for (const session of sessions) {
        if (session !== shown && !(isOpen(session) && joinedRun(repo, session, now) === undefined)) continue
        if (saved.some((r) => r.sessions.includes(session.marker))) continue
        add({ kind: session.skill === 'plain' ? 'talk' : 'work', startedAt: session.startedAt, sessions: [session.marker] })
      }
    }

    // What finished, read as the page will have it, once each run is on the branch that its newest agent names.
    let after = boardOf(repo, saved)
    const back = saved.filter((r) => isLive(r) && r.finishedAt === undefined && r.branches).flatMap((run) => {
      const names = namesOf(run)
      const at = (a: AgentRun) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY
      const own = after.agents.filter((a) => a.runs?.[0] === run.id && a.branch !== undefined && names.includes(a.branch))
      const newest = own.reduce<AgentRun | undefined>((x, y) => (x && at(x) > at(y) ? x : y), undefined)
      return newest && newest.branch !== names.at(-1) ? [{ run, branch: newest.branch! }] : []
    })
    for (const { run, branch } of back) goTo(run, branch)
    if (back.length > 0) after = boardOf(repo, saved)
    const over = saved.filter((r) => isLive(r) && r.ref !== undefined && r.finishedAt === undefined && work.isFinished(after, r.ref, now))
    for (const run of over) {
      const { flow, ...record } = recordOf(after, run, now)
      Object.assign(run, { finishedAt: now, record })
      changes.push({ do: 'finish', id: run.id, at: now, record: { ...record, ...(flow ? { flow } : {}) } })
    }
    if (over.length > 0) after = boardOf(repo, saved)

    // The saved state is the one that shows. A run that the list has no row for keeps its last one.
    const rows = rowsOf(after, now)
    for (const run of saved.filter(isLive)) {
      const fields: Extract<RunChange, { do: 'set' }>['fields'] = {}
      const state = rows.find((r) => r.id === run.id)?.state
      if (state !== undefined && state !== run.state) fields.state = state
      const from = titleFrom(repo, run, saved)
      const title = from && shortName((await deps.titles.read(from.file, from.after)) ?? '')
      if (title !== undefined) Object.assign(fields, { name: title, nameFrom: 'claude' })
      if (Object.keys(fields).length > 0) changes.push({ do: 'set', id: run.id, fields })
    }
    return changes
  }

  /**
   * The file that can hold Claude's title for the run: that of its first session, while the title can still replace the name.
   * A run that began in the middle of a session takes only a title from after that (`after`). `runs`: those of the repo.
   */
  function titleFrom(repo: BoardRepo, run: StoredRun, runs: readonly StoredRun[]): { file: string; after?: number } | undefined {
    if (!run.fromStart || run.nameFrom === 'claude' || run.nameFrom === 'user' || run.finishedAt !== undefined || !isLive(run)) return undefined
    const first = repo.hosted?.find((s) => s.marker === run.sessions[0])
    if (!first) return undefined
    const isLater = runs.some((r) => r.startedAt < run.startedAt && r.sessions.includes(first.marker))
    return isLater ? { file: sessionFileOf(deps.claudeDir, repo.path, first.liveSession), after: run.startedAt } : { file: sessionFileOf(deps.claudeDir, repo.path, first.sessionId) }
  }

  /** The version before kept no word of a dismiss: a run with no `ref` whose sessions are all gone was dismissed. */
  function dismissed(repos: readonly BoardRepo[], runs: readonly StoredRun[], records: ReadonlySet<string>, now: number): RunChange[] {
    const gone = runs.filter((r) => isLive(r) && r.ref === undefined && !r.sessions.some((m) => records.has(m) || begun.has(m)))
    return gone.map((run) => {
      const board = repos.find((r) => isIn(r, run))
      const repo: BoardRepo = board ? asNow(board) : { id: run.repoPath, name: nameOf(run, repos), path: run.repoPath, source: 'registered', model: buildRepoModel({}), agents: [], prs: [], claims: [] }
      return { do: 'archive', id: run.id, at: now, by: 'user', record: recordOf(repo, run, now) }
    })
  }

  /** The saved runs, once each is up to date. */
  async function update(repos: readonly BoardRepo[], records: ReadonlySet<string>, now: number, o: { isWhole?: boolean; hasGap?: boolean; answeredAt?: AnsweredAt }): Promise<StoredRun[]> {
    const same = await change(async (runs) => {
      const changes = await changesOfAll(repos, runs, records, now, o)
      return { answer: changes.length === 0 ? runs : undefined, changes }
    })
    return same ?? store.list()
  }

  async function changesOfAll(repos: readonly BoardRepo[], runs: readonly StoredRun[], records: ReadonlySet<string>, now: number, o: { isWhole?: boolean; hasGap?: boolean; answeredAt?: AnsweredAt }): Promise<RunChange[]> {
    const isSettled = await settled()
    const isFirstStart = !isSettled && o.isWhole !== false
    const changes: RunChange[] = []
    const files: string[] = []
    for (const board of repos) {
      const mine = runsIn(board, runs)
      const repo = asNow(board)
      files.push(...mine.flatMap((r) => titleFrom(repo, r, mine)?.file ?? []))
      changes.push(...(await changesOf(board, mine, now, { isSettled, isFirstStart, ...(o.answeredAt ? { answeredAt: o.answeredAt } : {}) })))
    }
    deps.titles.retain(files)
    if (isFirstStart) changes.push(...(o.hasGap ? [] : dismissed(repos, runs, records, now)), { do: 'mark-imported' })
    return changes
  }

  /** The repo's name on the Board, or its folder's. */
  const nameOf = (run: StoredRun, repos: readonly BoardRepo[]) =>
    repos.find((r) => isIn(r, run))?.name ?? ((deps.platform === 'win32' ? path.win32 : path.posix).basename(run.repoPath) || run.repoPath)

  function archivedRow(run: StoredRun, repos: readonly BoardRepo[], records: ReadonlySet<string>): ArchivedRun {
    const { record } = run
    const by = run.archivedBy ?? 'user'
    return {
      id: run.id,
      ...(run.was ? { was: run.was } : {}),
      repo: nameOf(run, repos),
      name: (run.name === undefined ? talkNow(record?.name) : record?.name) ?? run.name ?? 'Session',
      about: talkNow(record?.about) ?? 'Session',
      endedAt: run.finishedAt ?? run.archivedAt!,
      by,
      ...(record?.pr ? { pr: record.pr } : {}),
      ...(by === 'finish' && !run.seen ? { isNew: true as const } : {}),
      ...(canRestore(run, records) ? { canRestore: true as const } : {}),
    }
  }

  const hiddenOf = (runs: readonly StoredRun[], records: readonly SessionState[]) => {
    const left = leftOver(runs)
    return new Set(records.filter((r) => !isOpen(r) && left.has(markerNow(r.marker) ?? '')).map((r) => r.marker))
  }

  /** Fills the repo for the page. */
  function fill(board: BoardRepo, runs: readonly StoredRun[], hidden: ReadonlySet<string>, now: number, isSettled: boolean, answeredAt?: AnsweredAt): void {
    const repo = asNow(board)
    const mine = runsIn(board, runs)
    const moved = movedIn(repo, mine, now, answeredAt)
    const more = deps.writable ? [] : loose(foundIn(repo, mine, now, isSettled), mine, moved)
    const heads = headsOf(mine, moved)
    const { refs, saved, agents, prs, model, hosted } = boardOf(repo, mine, more)
    // Each session keeps the marker that the rest of this Board has.
    const shown = (board.hosted ?? []).flatMap((s) => {
      if (hidden.has(s.marker)) return []
      const now = hosted?.find((h) => h.marker === markerNow(s.marker))
      return [now === undefined ? s : now.marker === s.marker ? now : { ...now, marker: s.marker }]
    })
    Object.assign(board, { refs, agents, prs, model })
    if (heads.length > 0) board.heads = heads
    if (saved && saved.length > 0) board.saved = saved
    if (shown.length > 0) board.hosted = shown
    else delete board.hosted
  }

  return {
    async started({ marker, repoPath, skill, text, startedAt }) {
      if (!deps.writable) return undefined
      begun.add(marker)
      const id = newId()
      const name = shortName(text)
      const run: NewRun = { id, repoPath, kind: skill === 'plain' ? 'talk' : 'work', startedAt, sessions: [marker], fromStart: true }
      if (name !== undefined) Object.assign(run, { name, nameFrom: 'text' })
      return inTurn(() => store.apply([{ do: 'add', run }])).then(
        () => id,
        () => undefined,
      )
    },
    startFailed: (marker) =>
      owe(async () => {
        const gone = (await store.list()).filter((r) => r.fromStart && r.ref === undefined && r.sessions.length === 1 && r.sessions[0] === marker)
        if (gone.length > 0) await store.apply(gone.map(({ id }) => ({ do: 'remove', id })))
        moved.set(marker, undefined)
      }),
    resumed: (from, to) =>
      owe(async () => {
        begun.add(to)
        await store.apply([{ do: 'relink', from, to }])
        moved.set(from, to)
      }),
    before: (records, now) =>
      inTurn(async () => {
        const runs = await store.list()
        const isSettled = await settled()
        return {
          hidden: hiddenOf(runs, records),
          refsOf(board) {
            if (!isSettled) return undefined
            const mine = runsIn(board, runs)
            const repo = asNow(board)
            return unique([...mine.filter(isLive).flatMap((r) => r.ref ?? []), ...loose(foundIn(repo, mine, now, true), mine, movedIn(repo, mine, now))])
          },
          headsOf(board) {
            const mine = runsIn(board, runs)
            return headsOf(mine, movedIn(asNow(board), mine, now))
          },
        }
      }),
    sync: (repos, now, o = {}) =>
      inTurn(async () => {
        const records = o.records ?? repos.flatMap((r) => r.hosted ?? [])
        const markers = markersOf(records)
        const runs = deps.writable ? await update(repos, markers, now, o) : await store.list()
        const isSettled = await settled()
        wereOpen = new Set(records.filter(isOpen).flatMap((r) => markerNow(r.marker) ?? []))
        const hidden = hiddenOf(runs, records)
        for (const repo of repos) fill(repo, runs, hidden, now, isSettled, o.answeredAt)
        const left = leftOver(runs)
        const open = records.filter((r) => isOpen(r) && left.has(markerNow(r.marker) ?? ''))
        const rows = runs.filter((r) => !isLive(r)).map((r) => {
          const mine = open.filter((s) => r.sessions.includes(markerNow(s.marker)!)).map((s) => s.marker)
          return { ...archivedRow(r, repos, markers), ...(mine.length > 0 ? { openSessions: mine } : {}) }
        })
        return { archive: rows.sort((a, b) => b.endedAt - a.endedAt) }
      }),
    rename: (id, name) =>
      inTurn(async () => {
        const run = (await store.list()).find((r) => isLive(r) && has(r, id))
        if (!run) return false
        await store.apply([{ do: 'set', id: run.id, fields: { name, nameFrom: 'user' } }])
        return true
      }),
    find: (id) =>
      inTurn(async () => {
        const runs = await store.list()
        const run = runs.find((r) => has(r, id))
        if (!run) return undefined
        const others = new Set(runs.filter((r) => r !== run && isLive(r)).flatMap((r) => r.sessions))
        return { run, alone: run.sessions.filter((m) => !others.has(m)) }
      }),
    archive: (repo, id, by, now) =>
      inTurn(() =>
        change(async (runs) => {
          const run = runs.find((r) => has(r, id))
          if (!run) return no('not a run')
          if (!isLive(run)) return no('repeat')
          if (!isIn(repo, run)) return no('not a run')
          if (by === 'finish' && run.finishedAt === undefined) return no('not finished')
          if (run.ref !== undefined && !(await turnOff(repo, run.ref))) throw new Error('auto-continue could not be turned off')
          // What a finished run was is saved since it finished.
          return { answer: 'archived', changes: [{ do: 'archive', id: run.id, at: now, by, ...(run.finishedAt === undefined ? { record: recordOf(repo, run, now) } : {}) }] }
        }),
      ),
    restore: (id, records, repos = []) =>
      inTurn(() =>
        change(async (runs) => {
          const run = runs.find((r) => has(r, id))
          if (!run) return no('not a run')
          if (isLive(run)) return no('repeat')
          if (run.finishedAt !== undefined) return no('finished')
          // The run's own spelling of the path can differ from the newer one's. Off the Board, the system's usual rule counts.
          const repo = repos.find((r) => isIn(r, run)) ?? { path: run.repoPath, caseless: deps.platform === 'win32' || deps.platform === 'darwin' }
          if (runs.some((r) => isLive(r) && isIn(repo, r) && namesOf(r).some((name) => namesOf(run).includes(name)))) return no('newer run')
          if (!canRestore(run, markersOf(records))) return no('nothing to restore')
          return { answer: 'restored', changes: [{ do: 'restore', id: run.id }] }
        }),
      ),
    seen: (ids) =>
      inTurn(async () => {
        const fresh = (await store.list()).filter((r) => !isLive(r) && r.archivedBy === 'finish' && !r.seen && ids.some((id) => has(r, id)))
        if (fresh.length > 0) await store.apply(fresh.map(({ id }) => ({ do: 'seen', id })))
      }),
    // Not in turn: the end of a session must see a restore at once, and not wait for a Board.
    leftSessions: async () => leftOver(await store.list()),
    async page(id, repos, records) {
      const run = (await store.list()).find((r) => !isLive(r) && has(r, id))
      if (!run) return undefined
      const markers = markersOf(records)
      const flow = await store.flow(run.id)
      const session = run.sessions.findLast((m) => markers.has(m))
      return { ...archivedRow(run, repos, markers), startedAt: run.startedAt, left: run.record?.left ?? [], ...(flow ? { flow } : {}), ...(session === undefined ? {} : { session }) }
    },
    status() {
      const status = store.status()
      return status.state === 'ok' ? undefined : status
    },
    async close() {
      await last
      await store.close()
    },
  }
}
