// The hosted sessions the app started: `<config dir>/sessions.json`, their state changes, the reconcile at each start,
// and each one's hook state file. Only a server with a terminal channel writes the file; any server reads it.
// The shapes are sprint terminal-tab's shared contract §3; the rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/hosted-sessions.md.

import { readFileSync, statSync } from 'node:fs'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isSkillId, type HostedSession, type SessionJob, type SessionResume, type SkillId, type StartText, type StopReason, type StoredSessionState } from '@openaflow/model'
import { promptText, readHookState, type HookState } from './hook-state.ts'
import { isScrollback } from '../settings/settings-store.ts'
import type { SessionInfo, TerminalEvent } from './terminal-channel.ts'
import { sessionFileOf } from './session-paths.ts'

export type StoredSession = {
  marker: string
  repoPath: string
  sessionId: string
  skill: SkillId
  startedAt: number
  state: StoredSessionState
  pid?: number
  endedAt?: number
  exitCode?: number
  /** Only with state `stopped`. */
  stopReason?: StopReason
  /** The start line went to the user to type; the text is never stored. */
  typeYourself?: true
  /** The start carried a text, which is never stored (`HostedSession.startText`). */
  startText?: StartText
  /** The marker of the session this one resumes. Only while `starting`: every change out of it drops it. */
  resumedFrom?: string
  /** The scrollback its start used: an integer from 100 to 100,000. */
  scrollback?: number
  /** The stop command its start used, filled with its marker: main runs it when it ends or sweeps the session. */
  stop?: string[]
  /** The plans that the sessions this one resumes named, oldest first: their hook file is gone. At most `PLANS_MAX`. */
  plans?: StoredPlan[]
  /** When the jobs of the sessions this one resumes began, oldest first: their hook file is gone. At most `JOBS_MAX`. */
  jobs?: SessionJob[]
  /**
   * The Claude sessions that the ones this resumes held before a `/clear`, oldest first: their hook file is gone, and a
   * one-off run ties to the app only by its agents' session. At most `PAST_SESSIONS_MAX`.
   */
  pastSessions?: string[]
}

export type StoredPlan = { slug: string; at: number }
/** How many plans a resumed record keeps, the newest ones. */
export const PLANS_MAX = 20
/** How many jobs a resumed record keeps, the newest ones. */
export const JOBS_MAX = 20
/** How many past sessions a resumed record keeps, the newest ones. */
export const PAST_SESSIONS_MAX = 20

/** `partial`: the file was written after one that couldn't be read, so sessions from before are missing. */
export type SessionsFile = { v: 1; sessions: StoredSession[]; partial?: true }

/** Why the list can miss sessions: its file can't be read, or it was written anew after one that couldn't. */
export type SessionGap = 'unreadable' | 'partial'

export type SessionStore = {
  /** The records, oldest first. A read-only store reads the file again when it changed. */
  list(): StoredSession[]
  /** As of the last `list`. `undefined`: the list has every session. */
  gap(): SessionGap | undefined
  /** Saves a new record (state `starting`). Memory changes at once; the promise settles after the write. */
  add(record: StoredSession): Promise<void>
  /** `started`: a `starting` record is `live` with its pid. */
  started(marker: string, pid: number): Promise<void>
  /** `start-failed`: a `starting` record is removed. */
  failed(marker: string): Promise<void>
  /** `exit`: a `starting` or `live` record is `ended`. */
  exited(marker: string, exitCode: number): Promise<void>
  /** `lost`: each named `starting` or `live` record is `stopped · terminals restarted`. */
  lost(ids: readonly string[]): Promise<void>
  /** Removes the record of a session that another one resumed. `false` when there was none. */
  remove(marker: string): Promise<boolean>
  /** Applies a reconcile's states to the records it names. Internal to `reconcileSessions`. */
  settle(changes: ReadonlyMap<string, Partial<StoredSession>>): Promise<void>
  /** Settles once every write asked for so far is done. */
  saved(): Promise<void>
  /** Called after each change in memory. Returns the unsubscribe. */
  onChange(fn: () => void): () => void
}

/** A run marker or session id: a lowercase UUID v4. The marker names the hook file that Resume deletes. */
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const STATES = new Set<unknown>(['starting', 'live', 'ended', 'stopped'] satisfies StoredSessionState[])
const REASONS = new Set<unknown>(['terminals restarted', 'app closed'] satisfies StopReason[])
/** How long the reconcile waits before it asks again after a failure other than `terminals unavailable`. */
export const RECONCILE_RETRY_MS = 30_000
const UNAVAILABLE = 'terminals unavailable'

const isOpen = (r: StoredSession) => r.state === 'starting' || r.state === 'live'
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** A stop command (session-life §3): 1 to 32 strings, each 1,024 characters at most, the first absolute. */
const isStop = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= 32 && v.every((s) => typeof s === 'string' && s.length <= 1024) && path.isAbsolute(v[0] as string)

const isPlan = (v: unknown): v is StoredPlan => isRecord(v) && typeof v.slug === 'string' && /^[\w-]+$/.test(v.slug) && isTime(v.at)

/** One stored record, or `undefined` for one that breaks a rule. Unknown keys are dropped. */
function readRecord(v: unknown): StoredSession | undefined {
  if (!isRecord(v)) return undefined
  const { marker, repoPath, sessionId, skill, startedAt, state, pid, endedAt, exitCode, stopReason, typeYourself, startText, resumedFrom, scrollback, stop, plans, jobs, pastSessions } = v
  if (typeof marker !== 'string' || !UUID_V4.test(marker) || typeof sessionId !== 'string' || !UUID_V4.test(sessionId)) return undefined
  if (typeof repoPath !== 'string' || repoPath === '' || !isSkillId(skill) || !isTime(startedAt) || !STATES.has(state)) return undefined
  if (pid !== undefined && !(Number.isSafeInteger(pid) && (pid as number) > 0)) return undefined
  if ((endedAt !== undefined && !isTime(endedAt)) || (exitCode !== undefined && !Number.isInteger(exitCode))) return undefined
  if (stopReason !== undefined && (state !== 'stopped' || !REASONS.has(stopReason))) return undefined
  if (typeYourself !== undefined && typeYourself !== true) return undefined
  const out: StoredSession = { marker, repoPath, sessionId, skill, startedAt, state: state as StoredSessionState }
  if (pid !== undefined) out.pid = pid as number
  if (endedAt !== undefined) out.endedAt = endedAt
  if (exitCode !== undefined) out.exitCode = exitCode as number
  if (stopReason !== undefined) out.stopReason = stopReason as StopReason
  if (typeYourself) out.typeYourself = true
  if (startText === 'prompt' || startText === 'slash') out.startText = startText
  // A bad one, or one on a record past `starting`, is dropped; the record itself is still good.
  if (state === 'starting' && typeof resumedFrom === 'string' && UUID_V4.test(resumedFrom)) out.resumedFrom = resumedFrom
  // The same for what its start used.
  if (isScrollback(scrollback)) out.scrollback = scrollback
  if (isStop(stop)) out.stop = [...stop]
  const named = Array.isArray(plans) ? plans.filter(isPlan).map(({ slug, at }) => ({ slug, at })) : []
  if (named.length > 0) out.plans = named.slice(-PLANS_MAX)
  const began = Array.isArray(jobs) ? jobs.flatMap((j: unknown) => (isRecord(j) && isTime(j.at) ? [{ at: j.at, ...(j.maybe === true ? { maybe: true as const } : {}) }] : [])) : []
  if (began.length > 0) out.jobs = began.slice(-JOBS_MAX)
  const past = Array.isArray(pastSessions) ? pastSessions.filter((s) => typeof s === 'string' && UUID_V4.test(s)) : []
  if (past.length > 0) out.pastSessions = past.slice(-PAST_SESSIONS_MAX)
  return out
}

/** `r` with no `resumedFrom`: it leaves `starting`. */
const leftStarting = ({ resumedFrom: _, ...r }: StoredSession): StoredSession => r

type ReadSessions = { records: StoredSession[]; gap?: SessionGap }

/** The file's records. A missing file is empty; one that can't be read says so in `gap`, with one log line. */
function readStore(file: string, log: (line: string) => void): ReadSessions {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { records: [] }
    log(`openaflow: could not read ${path.basename(file)}; no hosted sessions are listed`)
    return { records: [], gap: 'unreadable' }
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  if (!isRecord(data) || data.v !== 1 || !Array.isArray(data.sessions)) {
    log(`openaflow: ${path.basename(file)} is unreadable; no hosted sessions are listed until the next change`)
    return { records: [], gap: 'unreadable' }
  }
  const out: StoredSession[] = []
  for (const raw of data.sessions) {
    const r = readRecord(raw)
    if (r && !out.some((o) => o.marker === r.marker)) out.push(r)
  }
  return { records: out, ...(data.partial === true ? { gap: 'partial' as const } : {}) }
}

/** The file's size and change time, or `''` when it is missing. */
function fileStamp(file: string): string {
  try {
    const s = statSync(file)
    return `${s.size}:${s.mtimeMs}`
  } catch {
    return ''
  }
}

/**
 * Told of a change that the saved runs follow, before the listeners, whether a route or a late event of the host made it.
 * Not called for a read-only store.
 */
export type SessionFollower = {
  /** A session never started, and its record goes. */
  startFailed(marker: string): void
  /** `to` resumed `from`, and it did start. Also when that is known only late: after a `504`, or at the next reconcile. */
  resumed(from: string, to: string): void
}

export function createSessionStore(o: { file: string; writable: boolean; now: () => number; log: (line: string) => void; follower?: SessionFollower }): SessionStore {
  let { records, gap } = readStore(o.file, o.log)
  let readStamp = o.writable ? '' : fileStamp(o.file)
  const listeners = new Set<() => void>()
  let writes: Promise<void> = Promise.resolve()
  let tempCount = 0

  /** Writes the whole store to a temp file, then renames it over the real one. One write at a time, in order. */
  const save = (): Promise<void> => {
    const body: SessionsFile = { v: 1, sessions: records, ...(gap ? { partial: true as const } : {}) }
    const text = JSON.stringify(body, null, 2) + '\n'
    writes = writes.then(async () => {
      const temp = `${o.file}.${process.pid}.${++tempCount}.tmp`
      try {
        await writeFile(temp, text, { encoding: 'utf8', mode: 0o600 })
        await rename(temp, o.file)
      } catch (err) {
        o.log(`openaflow: could not save ${path.basename(o.file)}: ${(err as NodeJS.ErrnoException).code ?? String(err)}`)
        await unlink(temp).catch(() => {})
      }
    })
    return writes
  }

  /** Swaps in the new list, tells listeners, and saves. A read-only store changes nothing. */
  const commit = (next: StoredSession[]): Promise<void> => {
    if (!o.writable) return Promise.resolve()
    records = next
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
    for (const fn of [...listeners]) fn()
    return save()
  }

  /** `r` as it leaves `starting` because its program did start. */
  const didStart = (r: StoredSession): StoredSession => {
    if (o.writable && r.resumedFrom !== undefined) o.follower?.resumed(r.resumedFrom, r.marker)
    return leftStarting(r)
  }

  /** Changes one record when `when` holds for it; an unknown marker changes nothing. */
  const change = (marker: string, when: (r: StoredSession) => boolean, to: (r: StoredSession) => StoredSession | undefined): Promise<void> => {
    const i = records.findIndex((r) => r.marker === marker)
    if (i < 0 || !when(records[i]!)) return Promise.resolve()
    const next = to(records[i]!)
    return commit(next ? records.map((r, j) => (j === i ? next : r)) : records.filter((_, j) => j !== i))
  }

  return {
    list() {
      if (!o.writable) {
        const stamp = fileStamp(o.file)
        if (stamp !== readStamp) {
          readStamp = stamp
          ;({ records, gap } = readStore(o.file, o.log))
        }
      }
      return records
    },
    gap: () => gap,
    add: (record) => commit([...records.filter((r) => r.marker !== record.marker), record]),
    started: (marker, pid) => change(marker, (r) => r.state === 'starting', (r) => ({ ...didStart(r), state: 'live', pid })),
    failed: (marker) => change(marker, (r) => r.state === 'starting', () => {
        if (o.writable) o.follower?.startFailed(marker)
        return undefined
      }),
    exited: (marker, exitCode) => change(marker, isOpen, (r) => ({ ...didStart(r), state: 'ended', exitCode, endedAt: o.now() })),
    lost(ids) {
      const named = new Set(ids)
      if (!records.some((r) => named.has(r.marker) && isOpen(r))) return Promise.resolve()
      const at = o.now()
      return commit(records.map((r) => (named.has(r.marker) && isOpen(r) ? { ...leftStarting(r), state: 'stopped', stopReason: 'terminals restarted', endedAt: at } : r)))
    },
    async remove(marker) {
      if (!records.some((r) => r.marker === marker)) return false
      await commit(records.filter((r) => r.marker !== marker))
      return o.writable
    },
    settle(changes) {
      if (changes.size === 0) return Promise.resolve()
      // Each reconcile change moves its record to `live`, `ended`, or `stopped`: out of `starting`.
      return commit(
        records.map((r) => {
          const to = changes.get(r.marker)
          return to ? { ...(to.state === 'live' || to.state === 'ended' ? didStart(r) : leftStarting(r)), ...to } : r
        }),
      )
    },
    saved: () => writes,
    onChange(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
  }
}

/** Applies the channel's events to the store. Returns the unsubscribe. */
export function followChannel(store: SessionStore, channel: { onEvent(fn: (e: TerminalEvent) => void): () => void }): () => void {
  return channel.onEvent((e) => {
    if (e.op === 'started') void store.started(e.id, e.pid)
    else if (e.op === 'start-failed') void store.failed(e.id)
    else if (e.op === 'exit') void store.exited(e.id, e.exitCode)
    else void store.lost(e.ids)
  })
}

/**
 * At a start with a terminal channel: asks the host which sessions it holds, and settles the `starting` and `live`
 * records there were when it asked. A record that changed meanwhile, or one added since, is left alone. `terminals
 * unavailable` stops them; any other failure asks once more `retryMs` later, then changes nothing.
 * Answers the markers it set to `stopped · app closed`, oldest first: main sweeps what they left behind.
 */
export async function reconcileSessions(
  store: SessionStore,
  o: { list(): Promise<SessionInfo[]>; retryMs?: number; wait?: (ms: number) => Promise<void> },
): Promise<string[]> {
  const asked = new Map(store.list().filter(isOpen).map((r) => [r.marker, r.state]))
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()))
  for (let attempt = 1; attempt <= 2; attempt++) {
    let listed: SessionInfo[] | undefined
    let error = ''
    try {
      listed = await o.list()
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    if (listed === undefined && error !== UNAVAILABLE) {
      if (attempt === 1) await wait(o.retryMs ?? RECONCILE_RETRY_MS)
      continue
    }
    const changes = new Map<string, Partial<StoredSession>>()
    for (const r of store.list()) {
      if (asked.get(r.marker) !== r.state) continue
      if (listed === undefined) {
        changes.set(r.marker, { state: 'stopped', stopReason: 'terminals restarted' })
        continue
      }
      const info = listed.find((s) => s.id === r.marker)
      if (!info) changes.set(r.marker, { state: 'stopped', stopReason: 'app closed' })
      else if (info.live) changes.set(r.marker, { state: 'live', pid: info.pid })
      else changes.set(r.marker, { state: 'ended' })
    }
    await store.settle(changes)
    return [...changes].filter(([, c]) => c.stopReason === 'app closed').map(([marker]) => marker)
  }
  return []
}

/** Reads `<hooks dir>/<marker>.jsonl` with `readHookState`, again only when its size or change time differs. */
export function createHookReader(dir: string, o: { readText?(file: string): Promise<string> } = {}) {
  const readText = o.readText ?? ((file: string) => readFile(file, 'utf8'))
  const cache = new Map<string, { stamp: string; state: HookState }>()
  return {
    async read(marker: string): Promise<HookState | undefined> {
      if (!UUID_V4.test(marker)) return undefined
      const file = path.join(dir, `${marker}.jsonl`)
      let stamp: string
      try {
        const s = await stat(file)
        stamp = `${s.size}:${s.mtimeMs}`
      } catch {
        cache.delete(marker)
        return undefined
      }
      const hit = cache.get(marker)
      if (hit?.stamp === stamp) return hit.state
      try {
        const state = readHookState(await readText(file))
        cache.set(marker, { stamp, state })
        return state
      } catch {
        cache.delete(marker)
        return undefined
      }
    },
    /** The text of one prompt, read anew: nothing keeps it. */
    async promptText(marker: string, at: number): Promise<string | undefined> {
      if (!UUID_V4.test(marker)) return undefined
      return readText(path.join(dir, `${marker}.jsonl`)).then((text) => promptText(text, at), () => undefined)
    },
    /** Forgets every marker not in the list. */
    retain(markers: readonly string[]) {
      const keep = new Set(markers)
      for (const m of cache.keys()) if (!keep.has(m)) cache.delete(m)
    },
  }
}

export type HookReader = ReturnType<typeof createHookReader>

/** The plans the record took on at a Resume, and those its sessions named, each once with its newest time, oldest first. */
function plansOf(r: StoredSession, sessions: readonly string[], hook: HookState | undefined): StoredPlan[] {
  const newest = new Map<string, number>()
  const named = (hook?.plans ?? []).filter((p) => sessions.includes(p.session))
  for (const p of [...(r.plans ?? []), ...named]) newest.set(p.slug, Math.max(p.at, newest.get(p.slug) ?? p.at))
  return [...newest].map(([slug, at]) => ({ slug, at })).sort((a, b) => a.at - b.at)
}

/** A stored record and its hook state as the Board's `HostedSession`. Hook events give ids, plan slugs, and times only, never text. */
export function hostedSession(r: StoredSession, hook: HookState | undefined): HostedSession {
  const starts = (hook?.events ?? []).filter((e) => e.event === 'SessionStart' && e.session !== '')
  const sessions = [...new Set([r.sessionId, ...(r.pastSessions ?? []), ...starts.map((e) => e.session)])]
  const out: HostedSession = {
    marker: r.marker,
    sessionId: r.sessionId,
    liveSession: hook?.live?.session ?? r.sessionId,
    sessions,
    skill: r.skill,
    startedAt: r.startedAt,
    state: r.state,
    hooked: starts.length > 0,
    prompted: (hook?.events ?? []).some((e) => e.event === 'UserPromptSubmit'),
  }
  if (r.stopReason !== undefined) out.stopReason = r.stopReason
  if (r.endedAt !== undefined) out.endedAt = r.endedAt
  if (r.exitCode !== undefined) out.exitCode = r.exitCode
  if (r.typeYourself) out.typeYourself = true
  if (r.startText) out.startText = r.startText
  if (r.scrollback !== undefined) out.scrollback = r.scrollback
  if (hook?.turn) out.turn = hook.turn
  if (hook?.continuedAt !== undefined) out.continuedAt = hook.continuedAt
  if (hook?.stoppedAt !== undefined) out.stoppedAt = hook.stoppedAt
  const plans = plansOf(r, sessions, hook)
  if (plans.length > 0) out.plans = plans
  const jobs = [...(r.jobs ?? []), ...(hook?.jobs ?? [])]
  if (jobs.length > 0) out.jobs = jobs
  return out
}

/** What Resume needs to know from disk: whether the repo folder and the live session's conversation file are there. */
export type ResumeFacts = { folder: boolean; conversation: boolean }

const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false)
const isFile = (p: string) => stat(p).then((s) => s.isFile(), () => false)

/**
 * Reads `ResumeFacts` for a session in `repoPath` whose live session is `liveSession`. The conversation is
 * `<claude dir>/projects/<projectDirName(repoPath)>/<liveSession>.jsonl`; a live session that isn't a UUID v4 (it
 * comes from a hook line) names no file, so it has no conversation.
 */
export async function resumeFacts(repoPath: string, liveSession: string, claudeDir: string): Promise<ResumeFacts> {
  const [folder, conversation] = await Promise.all([isDir(repoPath), UUID_V4.test(liveSession) ? isFile(sessionFileOf(claudeDir, repoPath, liveSession)) : false])
  return { folder, conversation }
}

/**
 * Whether Resume can start `liveSession` again. First match: no repo folder, no conversation file, a `starting` or
 * `live` session in any repo that holds it (`open`: each open session's `sessions`), else `ok`.
 */
export function resumeOf(facts: ResumeFacts, liveSession: string, open: readonly (readonly string[])[]): SessionResume {
  if (!facts.folder) return 'no folder'
  if (!facts.conversation) return 'no conversation'
  if (open.some((sessions) => sessions.includes(liveSession))) return 'in use'
  return 'ok'
}
