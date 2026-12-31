// The one-off run that an engineer works on, by the worktree that it made or works in: a look at one says nothing. pod's `/pod:task` doesn't tell its
// engineer a branch: the engineer picks the name, and makes `<parent repo>/.claude/worktrees/<branch>`. Pure. Only the name
// leaves this file, never a command or a path.

/** A tool call, with the folder that it ran in. */
export type ToolCall = { name: string; input: Record<string, unknown>; cwd: string }

const WORKTREES = '/.claude/worktrees/'
/** The options of `git worktree add` whose next word is their value. */
const TAKES_VALUE = new Set(['-b', '-B', '--reason'])
const ONE_OFF = /^(?:task|fix)-[\w-]+$/

/** Forward slashes, no slash at the end, and one form for a drive: `E:\r`, `e:/r`, and Git Bash's `/e/r`. */
const normal = (p: string): string =>
  p
    .replaceAll('\\', '/')
    .replace(/^\/?([A-Za-z]):?(?=\/|$)/, (m, drive: string) => (/^(?:\/[A-Za-z]|[A-Za-z]:)$/.test(m) ? `${drive.toLowerCase()}:` : m))
    .replace(/\/+$/, '')

/** `path` from `dir`. Undefined when a text can't say where it is: a variable, `~`, or `..`. */
function resolve(dir: string | undefined, path: string): string | undefined {
  if (/[$~*`]|(?:^|\/)\.\.(?:\/|$)/.test(path)) return undefined
  const p = normal(path)
  if (/^(?:\/|[a-z]:)/.test(p)) return p
  return dir === undefined ? undefined : `${dir}/${p.replace(/^\.\//, '')}`
}

/** A subshell, or a move that isn't the command's first word. */
const MOVES = /[(`]|(?:^|\s)(?:cd|pushd|popd)(?=\s|$)/

/** The words of one command, with their quotes off. */
const wordsOf = (command: string): string[] => [...command.matchAll(/"([^"]*)"|'([^']*)'|[^\s"']+/g)].map((m) => m[1] ?? m[2] ?? m[0])
/** A `<<` text up to its last line. What stands after the `<<` on its own line stays. */
const HEREDOC = /<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[^\n]*\n)*?[ \t]*\2(?=\r?\n|$)/g
/** The commands of a text, one after the other. What follows a `<<` that this can't read is a file's text too. */
const commandsOf = (text: string): string[] => text.replace(HEREDOC, '$3').split('<<')[0]!.replace(/^[ \t]*#.*$/gm, '').replace(/\\\r?\n/g, ' ').match(/(?:"[^"]*"|'[^']*'|[^"';&|\n])+/g) ?? []

/** The `task-…` or `fix-…` branch of the engineer that made these calls. Undefined when they name none, or more than one. */
export function ownWorktree(calls: readonly ToolCall[]): string | undefined {
  const [first] = calls
  if (!first) return undefined
  // A session can stand in the worktree of an earlier task, so where the engineer began proves nothing.
  const root = normal(first.cwd).split(WORKTREES)[0]! + WORKTREES
  const folderOf = (path: string | undefined) => (path?.startsWith(root) ? path.slice(root.length).split('/')[0]! : undefined)
  /** Of each worktree that it made or worked in. */
  const names = new Set<string>()
  /** The folders with no branch of a one-off run, such as one to compare with. Their names can look like one. */
  const scratch = new Set<string>()
  const note = (name: string | undefined) => {
    if (name !== undefined && ONE_OFF.test(name)) names.add(name)
  }

  for (const { name, input, cwd } of calls) {
    if ((name === 'Write' || name === 'Edit') && typeof input.file_path === 'string') note(folderOf(resolve(undefined, input.file_path)))
    if (name !== 'Bash' || typeof input.command !== 'string') continue
    let dir: string | undefined = normal(cwd)
    for (const command of commandsOf(input.command)) {
      const words = wordsOf(command)
      if (words[0] === 'cd') dir = words[1] === undefined || words[1].startsWith('-') ? undefined : resolve(dir, words[1])
      // A subshell, or a move that this doesn't read: from here on, only a full path says where a command runs.
      else if (words[0] !== 'git' && MOVES.test(command.replace(/"[^"]*"|'[^']*'/g, ''))) dir = undefined
      if (words[0] !== 'git') continue
      let from = dir
      let at = 1
      for (; words[at] === '-C' || words[at] === '-c'; at += 2) if (words[at] === '-C') from = resolve(from, words[at + 1] ?? '')
      const rest = words.slice(at)
      if (rest[0] === 'commit' || rest[0] === 'push') note(folderOf(from))
      if (rest[0] !== 'worktree' || rest[1] !== 'add') continue
      const [path = '', commit] = rest.filter((w, i) => i > 1 && !/^(?:-|\d?[<>])/.test(w) && !TAKES_VALUE.has(rest[i - 1]!))
      const folder = folderOf(resolve(from, path))
      if (folder === undefined) continue
      const flag = rest.findIndex((w) => w === '-b' || w === '-B')
      // With no commit, git makes a branch with the folder's name.
      const branch = flag >= 0 ? rest[flag + 1] : rest.includes('--detach') || rest.includes('-d') ? undefined : (commit ?? folder)
      if (branch !== undefined && ONE_OFF.test(branch)) names.add(branch)
      else scratch.add(folder)
    }
  }
  const own = [...names].filter((name) => !scratch.has(name))
  return own.length === 1 ? own[0] : undefined
}
