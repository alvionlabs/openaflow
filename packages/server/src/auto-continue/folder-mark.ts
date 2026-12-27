// Which live servers use a config folder. Each marks it with an empty file of its own, `servers/<pid>-<start>-<id>`, so
// the one-time copy (settings/config-move.ts) never runs under one. The owner file can't say it: only a server that can
// type into a session takes that one, and only one at a time.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isServer, OWNER_FILE, processStartTime } from './owner-file.ts'
import { isPid, processAlive } from '../lifecycle/parent-link.ts'

export const MARKS_DIR = 'servers'
const MARK = /^(\d+)-(\d+)-[0-9a-f-]+$/

type Mark = { pid: number; startedAt?: number }
type Checks = { alive?: (pid: number) => boolean; startTime?: (pid: number) => number | undefined }

const code = (err: unknown) => (err as NodeJS.ErrnoException).code ?? 'unknown error'

/** The marks in `dir`, each with its file. Any other file there is none. */
function marksIn(dir: string): (Mark & { file: string })[] {
  let names: string[]
  try {
    names = readdirSync(join(dir, MARKS_DIR))
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const [, pid, startedAt] = MARK.exec(name) ?? []
    return isPid(Number(pid)) ? [{ pid: Number(pid), startedAt: Number(startedAt), file: join(dir, MARKS_DIR, name) }] : []
  })
}

/** The owner file's process: the only mark of an older version. */
function ownerOf(dir: string): Mark[] {
  try {
    const { pid, startedAt } = JSON.parse(readFileSync(join(dir, OWNER_FILE), 'utf8')) as { pid?: unknown; startedAt?: unknown }
    return isPid(pid) ? [{ pid, ...(typeof startedAt === 'number' ? { startedAt } : {}) }] : []
  } catch {
    return []
  }
}

/**
 * The process ID of a live server that uses `dir`, or `undefined` when there is none. A mark whose process ID went to
 * another program doesn't count. One that can't be told apart from that does: a missed copy is made at a later start.
 */
export function folderUser(dir: string, o: Checks = {}): number | undefined {
  const alive = o.alive ?? processAlive
  return [...ownerOf(dir), ...marksIn(dir)].find((m) => alive(m.pid) && isServer(m, o.startTime ?? processStartTime) !== false)?.pid
}

/**
 * Marks `dir`, an existing folder, for this server, and removes the marks of processes that are gone. Returns what
 * removes its own mark. Neither throws: a folder that can't take a mark is logged, and the server goes on.
 */
export function markFolder(dir: string, o: Pick<Checks, 'alive'> & { pid?: number; log?: (line: string) => void } = {}): () => void {
  const alive = o.alive ?? processAlive
  const file = join(dir, MARKS_DIR, `${o.pid ?? process.pid}-${Date.now()}-${randomUUID()}`)
  const remove = (path: string) => {
    try {
      rmSync(path, { force: true })
    } catch {
      // Its process is gone, or goes now: the mark holds nothing.
    }
  }
  for (const m of marksIn(dir)) if (!alive(m.pid)) remove(m.file)
  try {
    mkdirSync(join(dir, MARKS_DIR), { recursive: true })
    writeFileSync(file, '', { flag: 'wx' })
  } catch (err) {
    const log = o.log ?? ((line: string) => console.log(line))
    log(`openaflow: could not mark ${dir} as in use (${code(err)}); another start may copy it while this server runs`)
  }
  return () => remove(file)
}
