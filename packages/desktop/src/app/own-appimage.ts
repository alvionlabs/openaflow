// Which AppImage this process runs from, if any. No `node:` import: the sandboxed preload imports login-item.ts.

export type AppImageFacts = {
  env: Record<string, string | undefined>
  /** This process's own program. */
  execPath: string
  /** The path with its links followed. It may throw for a missing path. */
  realPath(path: string): string
}

/**
 * The AppImage's own path, only when this process runs from it. A terminal inside one version passes APPIMAGE and
 * APPDIR on, so in another version they name the wrong file: the runtime unpacks or mounts the app at APPDIR, and this
 * program must be in there.
 */
export function ownAppImage(o: AppImageFacts): string | undefined {
  const { APPIMAGE, APPDIR } = o.env
  if (!APPIMAGE || !APPDIR) return undefined
  let dir: string
  try {
    dir = o.realPath(APPDIR).replace(/\/+$/, '')
  } catch {
    // Another app's folder, already gone.
    return undefined
  }
  return dir !== '' && o.execPath.startsWith(`${dir}/`) ? APPIMAGE : undefined
}
