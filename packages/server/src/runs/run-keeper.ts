// The run keeper: the one writer of the saved runs. It makes a run at Start, finds which run a session belongs to, takes
// over the runs of the version before, and names them. The rules are sprint saved-runs' shared contract §3 and §5
// (.openaflow/workflows/claude-pod/state/sprints/saved-runs.md).

import { randomUUID } from 'node:crypto'
import { joinedRun, listRuns, planlessState, rowSessions, runAgents, shownSession, type Board, type BoardRepo, type HostedSession, type SavedRun, type SkillId } from '@openaflow/model'
import { sameRepoPath } from '../repos/repo-paths.ts'
import { sessionFileOf } from '../sessions/session-paths.ts'
import type { TitleReader } from '../sessions/session-title.ts'
import type { RunChange, RunStore, StoredRun } from './run-store.ts'

export type RunStart = { marker: string; repoPath: string; skill: SkillId; text: string; startedAt: number }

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
  /**
   * Brings the saved runs up to date with a new Board's repos, then fills each repo's `saved`. It rejects when the store
   * fails, and then no repo has `saved`. `isWhole: false`: some repos are missing, so the first start isn't over yet.
   */
  sync(repos: BoardRepo[], now: number, o?: { isWhole?: boolean }): Promise<void>
  /** The user's own name for a run, by its id or that of a run folded into it. `false`: no such run. Rejects when the store fails. */
  rename(id: string, name: string): Promise<boolean>
  /** What the Board says about the store. `undefined`: all is well. */
  status(): Board['runStore']
  /** Waits for the changes asked for so far, then closes the store. */
  close(): Promise<void>
}

export type RunKeeperDeps = {
  store: RunStore
  /** Whether this server saves runs. One that doesn't only reads them. */
  writable: boolean
  platform: NodeJS.Platform
  claudeDir: string
  titles: TitleReader
  /** A UUID v4. Left out: `crypto.randomUUID`. */
  newId?: () => string
}

export const NAME_MAX = 120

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

/** What the Board shows of a stored run. */
function toSaved({ repoPath: _path, state: _state, fromStart: _start, ...run }: StoredRun): SavedRun {
  return run
}

/** A session (by its marker now) that named or touched a listed run, and when it first did. */
type Touch = { ref: string; marker: string; at: number }
const byTime = (a: { at: number }, b: { at: number }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
const isOpen = (h: HostedSession) => h.state === 'starting' || h.state === 'live'

export function createRunKeeper(deps: RunKeeperDeps): RunKeeper {
  const { store } = deps
  const newId = deps.newId ?? randomUUID
  /**
   * The marker that took a session's place, or `undefined` for one that never started. A Board can be older than the
   * change, and then still has the old marker.
   */
  const moved = new Map<string, string | undefined>()
  /** Changes that must not be lost when the store fails for a moment: the next turn tries them again. */
  const owed: (() => Promise<void>)[] = []
  let isImported = false
  let last: Promise<unknown> = Promise.resolve()

  const payOwed = async () => {
    while (owed.length > 0) {
      await owed[0]!()
      owed.shift()
    }
  }

  /** Runs `work` after every change asked for before it, so a read and the `apply` after it never mix with another one. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(async () => {
      await payOwed()
      return work()
    })
    last = done.catch(() => {})
    return done
  }

  /** Asks for a change that nobody waits for. The store itself logs why it fails. */
  const owe = (work: () => Promise<void>) => {
    if (!deps.writable) return
    owed.push(work)
    inTurn(async () => {}).catch(() => {})
  }

  const markerNow = (marker: string): string | undefined => {
    let now: string | undefined = marker
    while (now !== undefined && moved.has(now)) now = moved.get(now)
    return now
  }

  /** The repo's sessions, each with its marker now. */
  const sessionsOf = (repo: BoardRepo) =>
    (repo.hosted ?? []).flatMap((session) => {
      const marker = markerNow(session.marker)
      return marker === undefined ? [] : [{ session, marker }]
    })

  const inRepo = (repo: BoardRepo, run: StoredRun) => sameRepoPath(repo.path, run.repoPath, deps.platform, repo.caseless === true)

  /** The changes that bring one repo's runs up to date. `runs` are the ones saved for it. It writes nothing. */
  async function changesOf(repo: BoardRepo, runs: readonly StoredRun[], now: number, isFirstStart: boolean): Promise<RunChange[]> {
    const changes: RunChange[] = []
    // The runs as they are after `changes`.
    let saved = runs.map((r) => ({ ...r, sessions: [...r.sessions] }))
    const sessions = sessionsOf(repo)
    const add = (run: Omit<StoredRun, 'id' | 'repoPath' | 'was'>) => {
      const whole = { id: newId(), repoPath: repo.path, ...run }
      changes.push({ do: 'add', run: whole })
      saved.push({ ...whole, sessions: [...whole.sessions] })
    }
    const holder = (ref: string) => saved.find((r) => r.ref === ref)

    // `saved` isn't on the repo yet, so these are the runs that today's rules list.
    const listed = listRuns({ generatedAt: now, gh: 'unknown', repos: [repo] }, now).flatMap(({ plan, state }) => (plan === undefined ? [] : [{ ref: plan, state }]))
    const touches: Touch[] = []
    const startOf = new Map<string, number>()
    for (const { ref } of listed) {
      const agents = runAgents(repo, ref, now)
      const mine: Touch[] = []
      for (const { session, marker } of sessions) {
        const times = [
          ...agents.filter((a) => a.session !== '' && session.sessions.includes(a.session)).map((a) => a.startedAt ?? a.lastAt ?? now),
          ...(session.plans ?? []).filter((p) => p.slug === ref).map((p) => p.at),
        ]
        if (times.length > 0) mine.push({ ref, marker, at: Math.min(...times) })
      }
      touches.push(...mine)
      const start = Math.min(...agents.flatMap((a) => a.startedAt ?? []), ...mine.map((t) => t.at))
      startOf.set(ref, Number.isFinite(start) ? start : now)
    }
    touches.sort(byTime)

    // 1. A run with no `ref` takes the listed run that one of its sessions touched first.
    for (const { ref, marker } of touches) {
      if (holder(ref)) continue
      const run = saved.find((r) => r.ref === undefined && r.sessions.includes(marker))
      if (!run) continue
      Object.assign(run, { ref, kind: 'work' })
      changes.push({ do: 'set', id: run.id, fields: { ref, kind: 'work' } })
    }
    // 2. Any other listed run is a new one.
    for (const { ref } of listed) {
      if (holder(ref)) continue
      add({ ref, kind: 'work', startedAt: startOf.get(ref)!, sessions: [...new Set(touches.filter((t) => t.ref === ref).map((t) => t.marker))] })
    }
    // Every listed run is saved now. A later session joins the one it touched, and its own run with no `ref` is folded into it.
    for (const { ref, marker } of touches) {
      const into = holder(ref)!
      const own = saved.find((r) => r.ref === undefined && r.sessions.includes(marker))
      if (own) {
        changes.push({ do: 'fold', id: own.id, into: into.id })
        if (own.nameFrom === 'user' && own.name !== undefined && into.nameFrom !== 'user') {
          Object.assign(into, { name: own.name, nameFrom: own.nameFrom })
          changes.push({ do: 'set', id: into.id, fields: { name: own.name, nameFrom: own.nameFrom } })
        }
        into.sessions.push(...own.sessions.filter((s) => !into.sessions.includes(s)))
        saved = saved.filter((r) => r !== own)
      } else if (!into.sessions.includes(marker)) {
        into.sessions.push(marker)
        changes.push({ do: 'link', id: into.id, session: marker })
      }
    }

    // The first start after the update: each session with no run that is open, or that its repo's page shows.
    if (isFirstStart) {
      const shown = shownSession(rowSessions(repo, undefined, now))
      for (const { session, marker } of sessions) {
        if (session !== shown && !(isOpen(session) && joinedRun(repo, session, now) === undefined)) continue
        if (saved.some((r) => r.sessions.includes(marker))) continue
        add({ kind: session.skill === 'plain' ? 'talk' : 'work', startedAt: session.startedAt, sessions: [marker] })
      }
    }

    // The repo as the list will have it, so the saved state is the one that shows. A run with no session left keeps its last one.
    const after: BoardRepo = { ...repo, hosted: sessions.map(({ session, marker }) => ({ ...session, marker })), saved: saved.map(toSaved) }
    const isKept = (run: StoredRun) => sessions.some(({ marker }) => run.sessions.includes(marker))
    for (const run of saved) {
      const fields: Extract<RunChange, { do: 'set' }>['fields'] = {}
      const state = run.ref !== undefined ? listed.find((l) => l.ref === run.ref)?.state : isKept(run) ? planlessState(after, run, now).state : undefined
      if (state !== undefined && state !== run.state) fields.state = state
      const file = titleFile(repo, run)
      const title = file === undefined ? undefined : shortName((await deps.titles.read(file)) ?? '')
      if (title !== undefined) Object.assign(fields, { name: title, nameFrom: 'claude' })
      if (Object.keys(fields).length > 0) changes.push({ do: 'set', id: run.id, fields })
    }
    return changes
  }

  /** The file that can hold Claude's title for the run: that of its first session, while the title can still replace the name. */
  function titleFile(repo: BoardRepo, run: StoredRun): string | undefined {
    if (!run.fromStart || run.nameFrom === 'claude' || run.nameFrom === 'user') return undefined
    const first = sessionsOf(repo).find((s) => s.marker === run.sessions[0])
    return first && sessionFileOf(deps.claudeDir, repo.path, first.session.sessionId)
  }

  async function update(repos: readonly BoardRepo[], runs: StoredRun[], now: number, isWhole: boolean): Promise<StoredRun[]> {
    isImported ||= await store.imported()
    const isFirstStart = !isImported && isWhole
    const changes: RunChange[] = []
    const files: string[] = []
    for (const repo of repos) {
      const mine = runs.filter((r) => inRepo(repo, r))
      files.push(...mine.flatMap((r) => titleFile(repo, r) ?? []))
      changes.push(...(await changesOf(repo, mine, now, isFirstStart)))
    }
    deps.titles.retain(files)
    if (isFirstStart) changes.push({ do: 'mark-imported' })
    if (changes.length === 0) return runs
    await store.apply(changes)
    isImported ||= isFirstStart
    return store.list()
  }

  return {
    async started({ marker, repoPath, skill, text, startedAt }) {
      if (!deps.writable) return undefined
      const id = newId()
      const name = shortName(text)
      const run: StoredRun = { id, repoPath, kind: skill === 'plain' ? 'talk' : 'work', startedAt, sessions: [marker], fromStart: true }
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
        await store.apply([{ do: 'relink', from, to }])
        moved.set(from, to)
      }),
    sync: (repos, now, o = {}) =>
      inTurn(async () => {
        const runs = await store.list()
        const saved = deps.writable ? await update(repos, runs, now, o.isWhole !== false) : runs
        for (const repo of repos) {
          const mine = saved.filter((r) => inRepo(repo, r))
          if (mine.length > 0) repo.saved = mine.map(toSaved)
        }
      }),
    rename: (id, name) =>
      inTurn(async () => {
        const run = (await store.list()).find((r) => r.id === id || r.was?.includes(id))
        if (!run) return false
        await store.apply([{ do: 'set', id: run.id, fields: { name, nameFrom: 'user' } }])
        return true
      }),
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
