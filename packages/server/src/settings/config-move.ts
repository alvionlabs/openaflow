// The one-time copy of the config folder from before the rename to OpenAFlow. The rules are in
// pod-docs/feature-details/server.md, under "Config folder".

import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** `copied`: done now. `none`: no old folder. `kept`: the new folder exists. `failed`: logged. `in-use`: a live server runs on the old folder. */
export type MoveResult = 'copied' | 'none' | 'kept' | 'failed' | 'in-use'

export type CopyFile = (from: string, to: string) => Promise<void>
export type SetTimes = (path: string, atime: Date, mtime: Date) => Promise<void>

export type MoveOptions = {
  /** The old folder, or undefined when there is none to copy from (a set `OPENAFLOW_CONFIG_DIR`). */
  from: string | undefined
  to: string
  /** Whether a process runs. The server passes lifecycle's `processAlive`; settings/ doesn't import lifecycle/. */
  alive: (pid: number) => boolean
  log?: (line: string) => void
  error?: (line: string) => void
  /** Default: `fs.copyFile`. Tests pass one that fails. */
  copyFile?: CopyFile
  /** How often a busy needed file is tried. Default: 5 tries, 500 ms apart, about 2 s in all. */
  retry?: { tries: number; waitMs: number }
  /** Default: `fs.utimes`. Tests pass one that fails. */
  utimes?: SetTimes
  /** Default: `process.platform`. Not on win32, each copy then gets its source's times. */
  platform?: NodeJS.Platform
}

/** It names a live process of the old folder's server: a copy would make this server think another one owns auto-continue. */
const OWNER_FILE = 'auto-continue-owner.json'
const NOT_COPIED = new Set([OWNER_FILE])
/** A lock another program holds for a moment. Windows also says EPERM for a file open with no sharing. */
const BUSY = new Set(['EBUSY', 'EPERM'])
/** A copy takes seconds, so a part copy this old has no live owner. */
const STALE_MS = 3600_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const code = (err: unknown) => (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err))
const isFolder = async (path: string) => (await stat(path).catch(() => undefined))?.isDirectory() === true
const exists = async (path: string) => (await stat(path).catch(() => undefined)) !== undefined

/** Removes `<to>.moving-*` folders older than an hour. A newer one may be another start's copy right now. */
async function removeStaleParts(to: string): Promise<void> {
  const prefix = `${basename(to)}.moving-`
  const names = await readdir(dirname(to)).catch(() => [] as string[])
  for (const name of names.filter((n) => n.startsWith(prefix))) {
    const path = join(dirname(to), name)
    const info = await stat(path).catch(() => undefined)
    if (info && Date.now() - info.mtimeMs > STALE_MS) await rm(path, { recursive: true, force: true }).catch(() => {})
  }
}

/** The live process the old folder's owner file names, if any. No file, a bad file, or a dead pid: none. */
async function liveHolder(from: string, alive: (pid: number) => boolean): Promise<number | undefined> {
  const text = await readFile(join(from, OWNER_FILE), 'utf8').catch(() => '')
  let pid: unknown
  try {
    pid = (JSON.parse(text) as { pid?: unknown }).pid
  } catch {
    return undefined
  }
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : undefined
}

/**
 * Gives `dest` the times of `src`. `fs.copyFile` keeps them on Windows only, and `pruneLogs` reads a resume log's
 * modified time. A failure logs one line and never fails the copy.
 */
async function keepTimes(src: string, dest: string, setTimes: SetTimes, error: (line: string) => void): Promise<void> {
  try {
    const info = await stat(src)
    await setTimes(dest, info.atime, info.mtime)
  } catch (err) {
    error(`openaflow: could not keep the modified time of ${src} in the old config folder copy (${code(err)})`)
  }
}

/** Every file under `dir`, relative to it. Folders that can't be read count as having no files. */
async function filesUnder(dir: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) {
    const r = rel ? join(rel, e.name) : e.name
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)))
    else if (e.isFile()) out.push(r)
  }
  return out
}

/**
 * If `to` doesn't exist and `from` is a folder, copies `from` into `to` and leaves `from` as a backup.
 * - Needed: every top-level file but the owner file. A busy one is tried again; one that still fails fails the copy.
 * - Best effort: files in folders (`resume-logs/`). One that can't be read is skipped and logged.
 * - Not on Windows, each copy then gets its source's times. One that fails is logged, and the copy goes on.
 * Each call copies into its own `<to>.moving-<id>` and renames it into place, so `to` appears whole or not at all.
 * The call whose rename loses to another start's returns `kept`. Never throws. On `failed`, the caller runs on `from`
 * and doesn't create `to`, so the next start tries again (`liveConfigDir`).
 */
export async function moveOldConfig(o: MoveOptions): Promise<MoveResult> {
  const { from, to } = o
  const log = o.log ?? ((line) => console.log(line))
  const error = o.error ?? ((line) => console.error(line))
  const copy = o.copyFile ?? copyFile
  const retry = o.retry ?? { tries: 5, waitMs: 500 }
  const setTimes = (o.platform ?? process.platform) === 'win32' ? undefined : (o.utimes ?? utimes)
  await removeStaleParts(to)
  if (await exists(to)) return 'kept'
  if (from === undefined || !(await isFolder(from))) return 'none'
  // A server still runs on the old folder (a start whose copy failed): a copy now would split its writes from ours.
  const holder = await liveHolder(from, o.alive)
  if (holder !== undefined) {
    log(`openaflow: the old config folder ${from} is in use by process ${holder}; this start uses it too, and a later start copies it`)
    return 'in-use'
  }

  const part = `${to}.moving-${randomUUID()}`
  let failedFile = ''
  try {
    await mkdir(part, { recursive: true })
    for (const rel of await filesUnder(from)) {
      const src = join(from, rel)
      const dest = join(part, rel)
      const needed = dirname(rel) === '.'
      if (needed && NOT_COPIED.has(rel)) continue
      if (!needed) await mkdir(dirname(dest), { recursive: true })
      let copied = false
      for (let tryNo = 1; ; tryNo++) {
        try {
          await copy(src, dest)
          copied = true
          break
        } catch (err) {
          if (!needed) {
            error(`openaflow: skipped ${src} in the old config folder copy (${code(err)})`)
            break
          }
          if (!BUSY.has(code(err)) || tryNo >= retry.tries) {
            failedFile = src
            throw err
          }
          await sleep(retry.waitMs)
        }
      }
      // Outside the retry: a failed time is not a failed copy.
      if (copied && setTimes) await keepTimes(src, dest, setTimes, error)
    }
    await rename(part, to)
  } catch (err) {
    await rm(part, { recursive: true, force: true }).catch(() => {})
    // Another start's copy got there first: that folder is whole, so it counts.
    if (await exists(to)) return 'kept'
    const what = failedFile ? `${failedFile} of the old config folder ${from}` : `the old config folder ${from}`
    error(`openaflow: could not copy ${what} to ${to} (${code(err)}); this start uses the old folder, and the next start tries again`)
    return 'failed'
  }
  log(`openaflow: copied the old config folder ${from} to ${to}; the old folder stays as a backup`)
  return 'copied'
}
