// The one-off run that an engineer works on, by the worktree that it made or works in. pod's `/pod:task` doesn't tell its
// engineer a branch: the engineer picks the name, and makes `<parent repo>/.claude/worktrees/<branch>`. Pure. Only the name
// leaves this file, never a command or a path.

/** A tool call, with the folder that it ran in. */
export type ToolCall = { name: string; input: Record<string, unknown>; cwd: string }

const WORKTREES = '/.claude/worktrees/'
const ONE_OFF = /^(?:task|fix)-[\w-]+$/

/** Forward slashes, no slash at the end, and one form for a drive: `E:\r`, `e:/r`, and Git Bash's `/e/r`. */
const normal = (p: string): string =>
  p
    .replaceAll('\\', '/')
    .replace(/^\/?([A-Za-z]):?(?=\/)/, (m, drive: string) => (/^(?:\/[A-Za-z]|[A-Za-z]:)$/.test(m) ? `${drive.toLowerCase()}:` : m))
    .replace(/\/+$/, '')

/** `path` from `dir`. Undefined when a text can't say where it is: a variable, `~`, or `..`. */
function resolve(dir: string | undefined, path: string): string | undefined {
  if (/[$~*`]|(?:^|\/)\.\.(?:\/|$)/.test(path)) return undefined
  const p = normal(path)
  if (/^(?:\/|[a-z]:)/.test(p)) return p
  return dir === undefined ? undefined : `${dir}/${p.replace(/^\.\//, '')}`
}

/** The words of one command, with their quotes off. */
const wordsOf = (command: string): string[] => [...command.matchAll(/"([^"]*)"|'([^']*)'|[^\s"']+/g)].map((m) => m[1] ?? m[2] ?? m[0])
/** The commands of a text, one after the other. What follows a `<<` is a file's text. */
const commandsOf = (text: string): string[] => text.split('<<')[0]!.replace(/\\\r?\n/g, ' ').match(/(?:"[^"]*"|'[^']*'|[^"';&|\n])+/g) ?? []

/** The `task-…` or `fix-…` branch of the engineer that made these calls. Undefined when they name none, or more than one. */
export function ownWorktree(calls: readonly ToolCall[]): string | undefined {
  const [first] = calls
  if (!first) return undefined
  // A session can stand in the worktree of an earlier task, so where the engineer began proves nothing.
  const root = normal(first.cwd).split(WORKTREES)[0]! + WORKTREES
  const folderOf = (path: string | undefined) => (path?.startsWith(root) ? path.slice(root.length).split('/')[0]! : undefined)
  const made = new Set<string>()
  const used = new Set<string>()
  // It made one that this can't name, so one that it only worked in can be another run's.
  let isUnread = false
  const note = (names: Set<string>, name: string | undefined) => {
    if (name !== undefined && ONE_OFF.test(name)) names.add(name)
  }

  for (const { name, input, cwd } of calls) {
    if ((name === 'Write' || name === 'Edit') && typeof input.file_path === 'string') note(used, folderOf(resolve(undefined, input.file_path)))
    if (name !== 'Bash' || typeof input.command !== 'string') continue
    let dir: string | undefined = normal(cwd)
    for (const command of commandsOf(input.command)) {
      const words = wordsOf(command)
      if (words[0] === 'cd') {
        dir = words[1] === undefined ? undefined : resolve(dir, words[1])
        note(used, folderOf(dir))
      }
      if (words[0] !== 'git') continue
      const from = words[1] === '-C' ? resolve(dir, words[2] ?? '') : dir
      const rest = words.slice(words[1] === '-C' ? 3 : 1)
      if (rest[0] !== 'worktree' || rest[1] !== 'add') continue
      const flag = rest.findIndex((w) => w === '-b' || w === '-B')
      const path = rest.find((w, i) => i > 1 && !w.startsWith('-') && (flag < 0 || i !== flag + 1))
      const at = resolve(from, path ?? '')
      if (at === undefined) isUnread = true
      const folder = folderOf(at)
      if (folder !== undefined) note(made, flag < 0 ? folder : rest[flag + 1])
    }
  }
  const names = made.size > 0 || isUnread ? made : used
  return names.size === 1 ? [...names][0] : undefined
}
