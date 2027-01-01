// The run keeper: the one writer of the saved runs. It makes a run at Start, finds which run a session belongs to, takes
// over the runs of the version before, names them, and says when one finished. It knows a way of working only as a
// `RunWork`. The rules are sprint saved-runs' shared contract §3 and §5, and sprint run-end's §2 to §4, §7, and §12
// (.openaflow/workflows/claude-pod/state/sprints/).

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  allNames,
  buildRepoModel,
  joinedRun,
  listRuns,
  rowSessions,
  sessionName,
  shownSession,
  type ArchivedPage,
  type ArchivedRun,
  type Board,
  type BoardRepo,
  type EndedRef,
  type FoundRun,
  type HostedSession,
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
import type { NewRun, RunChange, RunNameOf, RunStore, StoredRun } from './run-store.ts'

export type RunStart = { marker: string; repoPath: string; skill: SkillId; text: string; startedAt: number }
/** What the keeper reads of a session's record. */
export type SessionState = Pick<StoredSession, 'marker' | 'state'>

/** What the saved runs say before a Board is read. */
export type BoardStart = {
  /** The closed sessions that only archived runs have: they aren't on the Board, and nothing reads their hook file. */
  hidden: ReadonlySet<string>
  /** The plans and branches of the repo's runs that can show, from its sessions and agents, before its PRs are known. `undefined`: until the first start is over, those that are found. */
  refsOf(repo: BoardRepo): string[] | undefined
}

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
   * Brings the saved runs up to date with a new Board's repos, then fills each repo's `saved` and `refs`, and answers the
   * archived runs. It rejects when the store fails, and then it changed no repo. `isWhole: false`: some repos or
   * the sessions are missing, so the first start isn't over yet. `records`: every session the app has. Left out: those of the
   * repos. `hasGap`: sessions from before are missing in it, so none that isn't there was dismissed.
   */
  sync(repos: BoardRepo[], now: number, o?: { isWhole?: boolean; records?: readonly SessionState[]; hasGap?: boolean }): Promise<{ archive: ArchivedRun[] }>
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
  /** The first prompt that the user sent in a session after a time. Left out: only work that its agents began, or a plan that it named, says that a session goes on. */
  prompts?: UserPrompts
  /** Turns off the Auto-continue of a run that goes to the Archive. It rejects when that can't be saved, and the run then stays. */
  autoOff?: (repo: Pick<BoardRepo, 'path' | 'caseless'>, ref: string) => Promise<void>
  /** Gives the Auto-continue of a run to the name that it goes by now (`to`). It rejects when that can't be saved, and the next Board tries again. */
  autoMove?: (repo: BoardRepo, from: string, to: string, now: number) => Promise<void>
  /** A UUID v4. Left out: `crypto.randomUUID`. */
  newId?: () => string
}

export const NAME_MAX = 120
/** How often a change is made anew because another server on the same config folder saved one first. */
const TRIES = 10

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

/** It takes new work: it is live, and it didn't finish. */
const isOpenRun = (run: StoredRun) => isLive(run) && run.finishedAt === undefined
/** When the run ended, and `undefined` for one that takes new work. */
const endedAt = (run: StoredRun) => run.finishedAt ?? run.archivedAt
/** Every plan and branch of the run, the one that it goes by first. */
const namesIn = (run: StoredRun) => unique(allNames({ ...run, others: run.names?.map((n) => n.name) }))

/** The run that has this plan or branch now: the newest one that takes new work. One that ended takes none from another session. */
const holderIn = (runs: readonly StoredRun[], name: string) => runs.findLast((r) => isOpenRun(r) && namesIn(r).includes(name))

/**
 * The names that the page shows for a live run. A run that ended and goes on can have one that a newer run took meanwhile:
 * the newer run keeps it. `runs`: all of the repo.
 */
const shownNames = (run: StoredRun, runs: readonly StoredRun[]) => namesIn(run).filter((name) => (holderIn(runs, name) ?? run) === run)

/** What the Board shows of a live run. */
function toSaved({ repoPath: _path, state: _state, fromStart: _start, archivedAt: _at, archivedBy: _by, seen: _seen, names, ref: _ref, record, ...run }: StoredRun, [ref, ...others]: readonly string[]): SavedRun {
  const isBranch = names?.some((n) => n.name === ref && n.isBranch)
  const saved = { ...run, ...(ref === undefined ? {} : { ref }), ...(others.length > 0 ? { others } : {}), ...(isBranch ? { isBranch } : {}) }
  if (run.finishedAt === undefined || !record) return saved
  return { ...saved, ...(record.left.length > 0 ? { left: record.left } : {}), ...prsOf(record) }
}

const prsOf = (record: StoredRun['record']) => ({ ...(record?.pr ? { pr: record.pr } : {}), ...(record?.prs ? { prs: record.prs } : {}) })

/** Every PR of a record. */
const prsIn = (record: StoredRun['record']) => record?.prs ?? (record?.pr ? [record.pr] : [])

/** When and how a run ended, for each of its plans and branches: it finished, or the user archived it. */
function endOf(run: StoredRun): EndedRef[] {
  const at = endedAt(run)
  if (at === undefined) return []
  const prs = prsIn(run.record).map((pr) => pr.number)
  return namesIn(run).map((ref) => ({ ref, at, sessions: run.sessions, ...(prs.length > 0 ? { prs } : {}) }))
}

/** What says whose an agent is: which sessions a run has, and from when to when it took work. */
function toOwned(run: StoredRun): OwnedRun {
  const [ref, ...others] = namesIn(run)
  const at = endedAt(run)
  return {
    id: run.id,
    sessions: run.sessions,
    startedAt: run.startedAt,
    ...(ref === undefined ? {} : { ref }),
    ...(others.length > 0 ? { others } : {}),
    ...(run.fromStart ? { fromStart: true as const } : {}),
    ...(at === undefined ? {} : { endedAt: at }),
  }
}

/** The run that takes what a session does now: one that takes new work, else the newest one that it had. */
function homeOf(runs: readonly StoredRun[], marker: string): StoredRun | undefined {
  const mine = runs.filter((r) => r.sessions.includes(marker))
  return mine.findLast(isOpenRun) ?? mine.findLast(isLive) ?? mine.at(-1)
}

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
    const saved = live.map((r) => toSaved(r, shownNames(r, live)))
    const names = unique([...saved.flatMap(allNames), ...more])
    const again = runs.filter((r) => !isLive(r)).flatMap(endOf).filter((e) => names.includes(e.ref))
    const clean = again.length > 0 ? work.without(repo, again) : repo
    return work.withoutOldPrs({ ...work.own(clean, runs.map(toOwned)), refs: unique([...saved.flatMap((r) => r.ref ?? []), ...more]), saved })
  }

  /**
   * Whether the session of a touch joins the run that has the plan already. `own`: the run of that session. Only one that did
   * nothing yet does, and never by a branch: a session with work of its own stays with its own run.
   */
  const joins = (t: RunTouch, own: StoredRun | undefined): boolean => t.by !== 'branch' && (own === undefined || (isOpenRun(own) && own.ref === undefined && !t.hasOwnWork))

  /**
   * Whether work goes on in a session of an ended run: the user sent a prompt there, it named a plan, or, in a run that
   * finished, an agent began. Not in a closed session of an archived run: no Board has it.
   */
  async function goesOn(repo: BoardRepo, run: StoredRun, runs: readonly StoredRun[]): Promise<boolean> {
    const at = (run.archivedBy === 'user' ? run.archivedAt : undefined) ?? endedAt(run)!
    for (const s of repo.hosted ?? []) {
      if (!run.sessions.includes(s.marker) || homeOf(runs, s.marker) !== run) continue
      if (!isLive(run) && !isOpen(s) && !wereOpen.has(s.marker)) continue
      if (s.plans?.some((p) => p.at > at)) return true
      if (run.finishedAt !== undefined && repo.agents.some((a) => a.session !== '' && s.sessions.includes(a.session) && (a.startedAt ?? 0) > at)) return true
      if (await deps.prompts?.(s.marker, at)) return true
    }
    return false
  }

  /** What the app keeps of a run. `repo`: the repo as the page has it. */
  function recordOf(repo: BoardRepo, run: StoredRun, now: number): RunRecord {
    const shown = repo.saved?.find((r) => r.id === run.id) ?? toSaved(run, namesIn(run))
    const whole = { ...repo, saved: [...(repo.saved ?? []).filter((r) => r.id !== run.id), shown] }
    const bare: RunSummary = { repoId: repo.id, repo: repo.name, id: run.id, ...(shown.ref === undefined ? {} : { plan: shown.ref }), where: '', state: 'idle' }
    const record = work.record(whole, rowsOf(whole, now).find((r) => r.id === run.id) ?? bare, now)
    // It ended before, and went on: gh can have no word any more of a PR that it had then.
    const known = prsIn(record)
    const prs = [...prsIn(run.record).filter((pr) => !known.some((p) => p.number === pr.number)), ...known]
    // A rename can be newer than the Board.
    return { ...record, ...(prs[0] ? { pr: prs[0] } : {}), ...(prs.length > 1 ? { prs } : {}), ...(run.name === undefined ? {} : { name: run.name }) }
  }

  /** Turns off the Auto-continue of a run, by the names that it can go by. `false`: it couldn't, so the run must not change yet. */
  const turnOff = async (repo: BoardRepo, names: readonly string[]) => {
    try {
      for (const name of names) await deps.autoOff?.(repo, name)
      return true
    } catch {
      return false
    }
  }

  /**
   * A run has one Auto-continue, under the name that it goes by: one under another of its names goes there. That is done after
   * each change is saved, and at each Board, so a stop in between, or a save that failed, loses nothing.
   */
  async function moveSwitches(repo: BoardRepo, runs: readonly StoredRun[], now: number): Promise<void> {
    const live = runs.filter((r) => isLive(r) && isIn(repo, r))
    for (const run of live) {
      const [to, ...others] = shownNames(run, live)
      for (const from of others) await deps.autoMove?.(repo, from, to!, now).catch(() => {})
    }
  }

  /** The changes that bring one repo's runs up to date. `runs`: all that are saved for it. It writes nothing. */
  async function changesOf(board: BoardRepo, runs: readonly StoredRun[], now: number, o: { isSettled: boolean; isFirstStart: boolean }): Promise<RunChange[]> {
    const repo = asNow(board)
    const sessions = repo.hosted ?? []
    const changes: RunChange[] = []
    // The runs as they are after `changes`.
    let saved = runs.map((r) => ({ ...r, sessions: [...r.sessions] }))
    const add = (run: Omit<NewRun, 'id' | 'repoPath'>): StoredRun => {
      const whole = { id: newId(), repoPath: repo.path, ...run }
      changes.push({ do: 'add', run: whole })
      const mine = { ...whole, sessions: [...whole.sessions] }
      saved.push(mine)
      return mine
    }
    const holder = (name: string) => holderIn(saved, name)
    const attach = (run: StoredRun, { name, isBranch }: RunNameOf) => {
      const isNamed = run.ref !== undefined
      if (!isNamed) {
        Object.assign(run, { ref: name, kind: 'work' })
        changes.push({ do: 'set', id: run.id, fields: { ref: name, kind: 'work' } })
      }
      if (!isNamed && !isBranch) return
      // With a second one, the first is kept too: the run can go by the other one later.
      for (const n of [...(isNamed && !run.names ? [{ name: run.ref! }] : []), { name, ...(isBranch ? { isBranch } : {}) }]) {
        run.names = [...(run.names ?? []), n]
        changes.push({ do: 'attach', id: run.id, ...n })
      }
    }

    // 1. A run is live again when work goes on in its session: whatever happens there is its own.
    for (const run of saved) {
      if (isOpenRun(run) || !o.isSettled || !(await goesOn(repo, run, saved))) continue
      for (const field of ['finishedAt', 'archivedAt', 'archivedBy', 'seen'] as const) delete run[field]
      changes.push({ do: 'restore', id: run.id })
    }

    let found = foundIn(repo, saved, now, o.isSettled)
    // Another session works under a name of a finished run that is still in the list: that one goes to the Archive at once.
    for (const old of saved) {
      const names = namesIn(old)
      if (!isLive(old) || old.finishedAt === undefined || !found.some((f) => names.includes(f.ref))) continue
      if (await turnOff(repo, names)) {
        Object.assign(old, { archivedAt: now, archivedBy: 'finish' })
        changes.push({ do: 'archive', id: old.id, at: now, by: 'finish' })
      } else found = found.filter((f) => !names.includes(f.ref))
    }

    const touches = found.flatMap((f) => f.touches.map((t) => ({ ...t, name: f.ref, ...(f.isBranch ? { isBranch: f.isBranch } : {}) })))
    // A live run takes a session that names it also when nothing else of it is there.
    const quiet = unique(saved.filter(isOpenRun).flatMap(namesIn)).filter((name) => !found.some((f) => f.ref === name))
    if (quiet.length > 0) {
      for (const s of boardOf(repo, saved).hosted ?? []) for (const { slug, at } of s.plans ?? []) if (quiet.includes(slug)) touches.push({ name: slug, marker: s.marker, at })
    }
    touches.sort(byTime)

    // 2. Each plan and branch goes to the run of the session that worked on it first, and a session joins the run of a plan.
    for (const touch of touches) {
      const { name, marker } = touch
      const own = homeOf(saved, marker)
      const into = holder(name)
      if (!into) {
        if (own) {
          if (isOpenRun(own)) attach(own, touch)
          continue
        }
        // No run has the session: the app couldn't save one when it began.
        const startedAt = found.find((f) => f.ref === name)?.startedAt ?? touch.at
        attach(add({ kind: 'work', startedAt, sessions: [marker] }), touch)
      } else if (into.sessions.includes(marker)) {
        continue
      } else if (!joins(touch, own) && (own || o.isSettled)) {
        if (!own) add({ kind: 'work', startedAt: touch.at, sessions: [marker] })
      } else if (own) {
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

    // A branch of a run's session is the run's also when it was cleaned up before a Board saw it: its PR can still be open.
    if (o.isSettled) {
      for (const f of work.branches(repo, now)) {
        for (const { marker, by } of f.touches) {
          const own = homeOf(saved, marker)
          if (by !== 'branch' || !own || !isOpenRun(own) || own.ref === undefined || holder(f.ref)) continue
          if (saved.some((r) => r.sessions.includes(marker) && namesIn(r).includes(f.ref))) continue
          attach(own, { name: f.ref, ...(f.isBranch ? { isBranch: f.isBranch } : {}) })
        }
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

    // What finished, read as the page will have it.
    let after = boardOf(repo, saved)
    const shownRef = (run: StoredRun) => after.saved?.find((r) => r.id === run.id)?.ref

    // Of several plans, the run goes by the one that it works on. Its Auto-continue follows once that is saved (`moveSwitches`);
    // an old switch under the new name is none of this run's.
    for (const run of saved.filter((r) => isOpenRun(r) && r.names !== undefined && r.ref !== undefined)) {
      const { ref } = run
      const names = shownNames(run, saved)
      const main = names.length > 1 ? work.main(after, names) : names[0]
      if (main === undefined || main === ref || names[0] !== ref || !(await turnOff(repo, [main]))) continue
      run.ref = main
      changes.push({ do: 'set', id: run.id, fields: { ref: main } })
      after = boardOf(repo, saved)
    }

    const over = saved.filter((r) => isOpenRun(r) && shownRef(r) !== undefined && work.isFinished(after, shownRef(r)!, now))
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
  async function update(repos: readonly BoardRepo[], records: ReadonlySet<string>, now: number, o: { isWhole?: boolean; hasGap?: boolean }): Promise<StoredRun[]> {
    const same = await change(async (runs) => {
      const changes = await changesOfAll(repos, runs, records, now, o)
      return { answer: changes.length === 0 ? runs : undefined, changes }
    })
    return same ?? store.list()
  }

  async function changesOfAll(repos: readonly BoardRepo[], runs: readonly StoredRun[], records: ReadonlySet<string>, now: number, o: { isWhole?: boolean; hasGap?: boolean }): Promise<RunChange[]> {
    const isSettled = await settled()
    const isFirstStart = !isSettled && o.isWhole !== false
    const changes: RunChange[] = []
    const files: string[] = []
    for (const board of repos) {
      const mine = runs.filter((r) => isIn(board, r))
      const repo = asNow(board)
      files.push(...mine.flatMap((r) => titleFrom(repo, r, mine)?.file ?? []))
      changes.push(...(await changesOf(board, mine, now, { isSettled, isFirstStart })))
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
      ...prsOf(record),
      ...(by === 'finish' && !run.seen ? { isNew: true as const } : {}),
      ...(canRestore(run, records) ? { canRestore: true as const } : {}),
    }
  }

  const hiddenOf = (runs: readonly StoredRun[], records: readonly SessionState[]) => {
    const left = leftOver(runs)
    return new Set(records.filter((r) => !isOpen(r) && left.has(markerNow(r.marker) ?? '')).map((r) => r.marker))
  }

  /** Fills the repo for the page. */
  function fill(board: BoardRepo, runs: readonly StoredRun[], hidden: ReadonlySet<string>, now: number, isSettled: boolean): void {
    const repo = asNow(board)
    const mine = runs.filter((r) => isIn(board, r))
    // A plan or branch of a session that has a run shows in that run, once a server saved it there.
    const isNew = ({ ref, touches }: FoundRun) => !holderIn(mine, ref) && !touches.some((t) => homeOf(mine, t.marker)?.ref !== undefined)
    const more = deps.writable ? [] : foundIn(repo, mine, now, isSettled).filter(isNew).map((f) => f.ref)
    const { refs, saved, agents, prs, earlierPrs, model, hosted } = boardOf(repo, mine, more)
    // Each session keeps the marker that the rest of this Board has.
    const shown = (board.hosted ?? []).flatMap((s) => {
      if (hidden.has(s.marker)) return []
      const now = hosted?.find((h) => h.marker === markerNow(s.marker))
      return [now === undefined ? s : now.marker === s.marker ? now : { ...now, marker: s.marker }]
    })
    Object.assign(board, { refs, agents, prs, model, ...(earlierPrs ? { earlierPrs } : {}) })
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
            const mine = runs.filter((r) => isIn(board, r))
            return unique([...mine.filter(isLive).flatMap(namesIn), ...foundIn(asNow(board), mine, now, true).map((f) => f.ref)])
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
        for (const repo of repos) {
          fill(repo, runs, hidden, now, isSettled)
          if (deps.writable) await moveSwitches(repo, runs, now)
        }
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
          if (!(await turnOff(repo, shownNames(run, runs.filter((r) => isIn(repo, r)))))) throw new Error('auto-continue could not be turned off')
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
          if (run.ref !== undefined && runs.some((r) => isLive(r) && namesIn(r).includes(run.ref!) && isIn(repo, r))) return no('newer run')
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
