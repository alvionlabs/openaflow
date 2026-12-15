// The files the view route serves from one state folder. Each request names the file by its path segments, already
// percent-decoded once; nothing here trusts them. The rules and why are in pod-docs/sprints/file-viewer.md (§1, §3).

import { open, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { MAX_DOC_BYTES } from './repo-files.ts'

/** The largest image the view route serves. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024

const HTML = 'text/html; charset=utf-8'

/** Lowercase extension → the type it is served as. `.md` is served as a rendered HTML page. */
export const VIEW_TYPES: Readonly<Record<string, string>> = {
  '.html': HTML,
  '.md': HTML,
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

/** The doc types: capped at `MAX_DOC_BYTES`. Every other view type is an image, capped at `MAX_IMAGE_BYTES`. */
const DOCS = new Set(['.html', '.md', '.css', '.js'])

/** `ext`: the real file's lowercase extension; `type`: its `VIEW_TYPES` type. */
export type ViewFile = { ext: string; type: string; bytes: Buffer }

/** A path segment can't be empty, `.` or `..`, or hold `/`, `\`, `:`, NUL, or another control character. */
// oxlint-disable-next-line no-control-regex -- control characters are what this refuses.
const BAD_SEGMENT =/[/\\:\u0000-\u001f\u007f]/

const viewType = (name: string): string | undefined => {
  const ext = path.extname(name).toLowerCase()
  return Object.hasOwn(VIEW_TYPES, ext) ? ext : undefined
}

/**
 * The file at `names` under `folderReal` (a real path), read now; `undefined` when a name is bad, the asked name or the
 * real file has no view type, the real path (after every link, symlink, or junction) is not strictly inside
 * `folderReal`, it is not a plain file, it is over its cap, or it can't be read. Type and size are checked on the open
 * handle, so a file swapped after the path check can't slip past them.
 */
export async function readViewFile(folderReal: string, names: readonly string[]): Promise<ViewFile | undefined> {
  if (names.length === 0 || names.some((n) => n === '' || n === '.' || n === '..' || BAD_SEGMENT.test(n))) return undefined
  if (viewType(names[names.length - 1]!) === undefined) return undefined
  let handle
  let ext: string | undefined
  try {
    const real = await realpath(path.join(folderReal, ...names))
    ext = viewType(real)
    if (ext === undefined || !isInside(folderReal, real)) return undefined
    // The real path is opened, so the checked path is the one read.
    handle = await open(real, 'r')
  } catch {
    return undefined
  }
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > (DOCS.has(ext) ? MAX_DOC_BYTES : MAX_IMAGE_BYTES)) return undefined
    return { ext, type: VIEW_TYPES[ext]!, bytes: await handle.readFile() }
  } catch {
    return undefined
  } finally {
    await handle.close()
  }
}

/**
 * The real path of `<repo>/<stateDir>` (a repo-relative folder with `/`) when it is a folder strictly inside the
 * repo's real path; `undefined` when it is missing, not a folder, linked out of the repo, or the repo is gone.
 */
export async function stateFolderReal(repoPath: string, stateDir: string): Promise<string | undefined> {
  try {
    const repoReal = await realpath(repoPath)
    const real = await realpath(path.join(repoPath, ...stateDir.split('/')))
    return isInside(repoReal, real) && (await stat(real)).isDirectory() ? real : undefined
  } catch {
    return undefined
  }
}

/** Whether `real` is strictly inside `root`, both real paths. `relative` keeps `C:\x-other` out of `C:\x` and ignores case on win32. */
function isInside(root: string, real: string): boolean {
  const rel = path.relative(root, real)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}
