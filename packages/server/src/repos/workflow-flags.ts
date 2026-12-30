// The flags that load a set-up repo's bundled workflow in `claude`, in every command: a new hosted session, a hosted
// Resume (session-command.ts), and the settings preview.
//
// A Read allow rule lets claude read the workflow's own files with no prompt, through the Read tool and through the
// shell commands that only read. Not `--add-dir`: since v2.1.326 claude asks at each start whether you trust such a
// folder, and the session stands still until you answer. An Edit deny rule covers the folder too, because the per-user
// install folder on Windows is writable. From https://code.claude.com/docs/en/permissions:
// - "By default, Claude Code combines the permission rules from every settings level and from command line arguments":
//   the flags add a rule, and the user's own rules stay.
// - "Rules are evaluated in order: deny, then ask, then allow." So a deny or ask rule of the user wins over this allow.
// - "`Edit` rules apply to all built-in tools that edit files." `Write(path)` rules don't match: "Claude Code checks
//   file permissions against `Edit(path)` and `Read(path)` rules." So the deny rule is `Edit(...)` alone.
// - "`//path` | Absolute path from filesystem root"; "On Windows, paths are normalized to POSIX form before matching.
//   `C:\Users\alice` becomes `/c/Users/alice`". Patterns use gitignore syntax, where "`**` matches across directories".
// - An allow rule holds "only when both the requested path and the file it resolves to match", so the folder must be a
//   real path (workflow-resolver.ts).
// `claude --help` lists `--allowedTools <tools...>` and `--disallowedTools <tools...>`: each takes every word up to the
// next flag, so each is followed by a flag here, and the workflow's `--plugin-dir` comes last.

const GLOB = /[*?[\]]/g

/**
 * `//<folder>/**`: every file under `dir`, an absolute folder. Windows paths take their POSIX form (`C:\a` is
 * `/c/a`, a share `\\host\share` is `//host/share`). Glob characters in a folder name are escaped with `\`, as gitignore
 * reads them, so they match only themselves.
 */
function under(dir: string, platform: NodeJS.Platform): string {
  let posix = platform === 'win32' ? dir.replaceAll('\\', '/').replace(/^([A-Za-z]):\//, (_, d: string) => `/${d.toLowerCase()}/`) : dir
  posix = posix.replace(/\/+$/, '')
  return `/${posix.replace(GLOB, (c) => `\\${c}`)}/**`
}

/** The allow rule: read every file under `dir`. */
export const readAllowRule = (dir: string, platform: NodeJS.Platform): string => `Read(${under(dir, platform)})`

/** The deny rule: edit no file under `dir`. */
export const editDenyRule = (dir: string, platform: NodeJS.Platform): string => `Edit(${under(dir, platform)})`

/**
 * `--allowedTools <read rule> --disallowedTools <edit rule> --plugin-dir <dir>`. `rules: false` leaves both rules out, for
 * the one command line that can't carry them (session-command.ts passes them in a settings file).
 */
export function workflowFlags(dir: string, o: { platform: NodeJS.Platform; rules?: boolean }): string[] {
  const rules = o.rules === false ? [] : ['--allowedTools', readAllowRule(dir, o.platform), '--disallowedTools', editDenyRule(dir, o.platform)]
  return [...rules, '--plugin-dir', dir]
}
