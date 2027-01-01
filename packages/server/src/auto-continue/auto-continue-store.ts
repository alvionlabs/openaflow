// The auto-continue toggles: `<config dir>/auto-continue.json` = `{ "runs": AutoToggle[] }`.
// Read once at start, failing closed (missing, unreadable, or bad → off). Each change writes the
// whole file atomically, one change at a time, and only then takes effect in memory.
// The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/resume.md.

import { readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ANSWERED_KEYS_MAX, upperDrive, withAnsweredKey, type AutoToggle } from '@openaflow/model'

export type AutoContinueStore = {
  /** The toggles that are on, in the order they were turned on. */
  list(): AutoToggle[]
  /** On adds the toggle with no `lastKey` (again: clears it); off removes it. Throws when the save fails, and nothing changes. */
  set(path: string, run: string, on: boolean): Promise<void>
  /**
   * Saves the stop a toggle last sent for, and an `answered` key in its `answeredKeys` too. `false` when the
   * toggle is gone; throws when the save fails, and nothing changes.
   */
  saveKey(path: string, run: string, key: string): Promise<boolean>
  /**
   * Undoes `saveKey` of `key`, whose send typed nothing: the toggle is as `before` again. `false` when it has another key
   * by now; throws when the save fails, and nothing changes.
   */
  putBack(path: string, run: string, key: string, before: AutoToggle): Promise<boolean>
  /**
   * The run goes by `to` now: its toggle under `from` goes there, with what it sent. `due`: a stop that waits for a word
   * at that moment, which gets none by itself. It reads the file first, since another server on the folder can have moved it already.
   * With no toggle under `from` it does nothing. Throws when the save fails, and nothing changes.
   */
  move(path: string, from: string, to: string, due?: string): Promise<void>
  /** Forgets every toggle of this repo path. Throws when the save fails, and nothing changes. */
  forgetPath(path: string): Promise<void>
}

export function createAutoContinueStore(o: { file: string; write?: (file: string, text: string) => Promise<void> }): AutoContinueStore {
  const write = o.write ?? writeAtomic
  let toggles = parseFile(o.file) ?? []
  // Changes run one at a time, so each write holds every change before it.
  let chain: Promise<unknown> = Promise.resolve()

  /** Saves `change(toggles)` and then uses it. `undefined` from `change` saves nothing. `read`: the toggles to use from now on. */
  function update(change: (current: AutoToggle[]) => AutoToggle[] | undefined, read = () => toggles): Promise<boolean> {
    const run = chain.then(async () => {
      toggles = read()
      const next = change(toggles)
      if (next === undefined) return false
      await write(o.file, JSON.stringify({ runs: next }, null, 2) + '\n')
      toggles = next
      return true
    })
    chain = run.catch(() => {})
    return run
  }

  const same = (t: AutoToggle, path: string, run: string) => t.path === path && t.run === run

  return {
    list: () => toggles.map((t) => ({ ...t })),
    async set(path, run, on) {
      await update((current) => {
        const rest = current.filter((t) => !same(t, path, run))
        if (on) {
          const at = current.findIndex((t) => same(t, path, run))
          // Turning on again keeps its place in the list and clears its key.
          if (at === -1) return [...rest, { path, run }]
          return current.map((t, i) => (i === at ? { path, run } : t))
        }
        return rest.length === current.length ? undefined : rest
      })
    },
    saveKey: (path, run, key) =>
      update((current) => (current.some((t) => same(t, path, run)) ? current.map((t) => (same(t, path, run) ? saved(t, key) : t)) : undefined)),
    putBack: (path, run, key, before) =>
      update((current) =>
        current.some((t) => same(t, path, run) && t.lastKey === key) ? current.map((t) => (same(t, path, run) ? { ...before } : t)) : undefined,
      ),
    async move(path, from, to, due) {
      if (!toggles.some((t) => same(t, path, from))) return
      await update((current) => {
        const old = current.find((t) => same(t, path, from))
        if (!old) return undefined
        // Keys that never send again, whatever the run sends under its new name.
        const sent = [...(old.answeredKeys ?? []), old.lastKey, due].filter((k) => k !== undefined)
        const moved: AutoToggle = { ...old, run: to, ...(sent.length > 0 ? { answeredKeys: [...new Set(sent)].slice(-ANSWERED_KEYS_MAX) } : {}) }
        return current.filter((t) => !same(t, path, to)).map((t) => (t === old ? moved : t))
      }, () => parseFile(o.file) ?? toggles)
    },
    async forgetPath(path) {
      await update((current) => {
        const rest = current.filter((t) => t.path !== path)
        return rest.length === current.length ? undefined : rest
      })
    },
  }
}

/** The toggle after a send of `key`. */
function saved(t: AutoToggle, key: string): AutoToggle {
  const answeredKeys = withAnsweredKey(t.answeredKeys, key)
  return answeredKeys === undefined ? { ...t, lastKey: key } : { ...t, lastKey: key, answeredKeys }
}

/** The good toggles in the file, each path with an upper-case drive letter, first of each run only. Missing → none. `undefined`: it can't be read, or is no such file. A toggle with no path (saved before toggles had one) reads off. Any other field is dropped, such as `lastFailed` from a version that sent with `claude -p`. */
function parseFile(file: string): AutoToggle[] | undefined {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? [] : undefined
  }
  const runs = data && typeof data === 'object' && !Array.isArray(data) ? (data as { runs?: unknown }).runs : undefined
  if (!Array.isArray(runs)) return undefined
  const out: AutoToggle[] = []
  for (const r of runs) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue
    const { path: saved, run, lastKey, answeredKeys } = r as Record<string, unknown>
    if (typeof saved !== 'string' || typeof run !== 'string' || (lastKey !== undefined && typeof lastKey !== 'string')) continue
    // A key saved before `repoPathKey` upper-cased the drive letter; the next save writes it so.
    const path = upperDrive(saved)
    if (out.some((t) => t.path === path && t.run === run)) continue
    const t: AutoToggle = lastKey === undefined ? { path, run } : { path, run, lastKey }
    // A bad list is dropped and the toggle kept; only its strings count.
    if (Array.isArray(answeredKeys)) t.answeredKeys = answeredKeys.filter((k): k is string => typeof k === 'string')
    out.push(t)
  }
  return out
}

/** A temp file beside it, then a rename, so a crash leaves the old file or the new one. Owner-only on POSIX. */
async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600 })
    await renameWithRetry(temp, file)
  } catch (err) {
    await rm(temp, { force: true })
    throw err
  }
}

/** On Windows a rename over a file another process has open (a watcher, a virus scan) fails for a moment. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
    }
  }
}
