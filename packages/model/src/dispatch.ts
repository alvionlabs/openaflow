// The board's read of one pod dispatch prompt: sprint, slice, branch, plan, and
// round, plus a reviewer's kind and PR, read only from the prompt's fields (a name
// that starts a line, a list item, or a `·`-separated part), plus the sprint
// planner's and reporter's plan prose. Pure.
// The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/run-model.md.

import type { parseDispatch } from './pod-flow/model.ts'

/** The ported fields, plus a reviewer's `kind` (`plan` or `fix`) and PR number. */
export type DispatchFields = ReturnType<typeof parseDispatch> & { kind: string | undefined; pr: number | undefined }

/** A line's start: indent, then an optional list marker (`-`, `*`, `+`, `1.`, `1)`). */
const LINE_START = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/

/** A field name, bold or not, an optional bracketed note, then a colon (inside or after the bold). */
const fieldHead = (name: string) => `(?:\\*\\*)?(?:${name})(?:[ \\t]*\\([^)\\n]*\\))?(?::\\*\\*|\\*\\*[ \\t]*:|[ \\t]*:)`

/** Any field name, so a `·` part counts only on a line that starts with a field. */
const ANY_FIELD = new RegExp(`^${fieldHead('[A-Za-z][\\w -]{0,40}?')}`)

/** Backtick spans blanked to spaces, so a quoted field never counts and offsets stay put. */
const blankCode = (line: string) => line.replace(/`[^`]*`/g, (s) => ' '.repeat(s.length))

/** A fence line: indent, an optional list marker, 3+ backticks or tildes, then its info text. */
const FENCE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/

/**
 * The prompt's lines, each line of a fenced code block (``` or ~~~, fence lines too)
 * blanked, so a field in a quoted example never counts. A fence closes on a line of only
 * the same character, at least as many; an unclosed fence runs to the end, as in
 * CommonMark. A backtick fence whose info text holds a backtick is inline code, not a fence.
 */
function unfencedLines(prompt: string): string[] {
  let open: string | undefined
  return prompt.split(/\r?\n/).map((line) => {
    if (open !== undefined) {
      const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (close !== undefined && close[0] === open[0] && close.length >= open.length) open = undefined
      return ''
    }
    const m = FENCE.exec(line)
    if (!m || (m[1]![0] === '`' && m[2]!.includes('`'))) return line
    open = m[1]!
    return ''
  })
}

const isSlash = (c: string | undefined) => c === '/' || c === '\\'

/** The two characters after a value make it a path: `/` or `\`, or a drive's `:` then one (`E:/`, `E:\`). */
const isPath = (next: string | undefined, after: string | undefined) => isSlash(next) || (next === ':' && isSlash(after))

/** A sentence end (`.`, then space) before a capital letter: `… repo. Plan slug: x.` */
const SENTENCE = /\.[ \t]+(?=[A-Z*])/g

/**
 * Where on one line a field can start, in line order: the line itself (after its list
 * marker); when that starts with a field, each part after a ` · `; and each new sentence.
 * Each is outside backticks. `whole` marks a `**` that may open a whole bold field.
 */
function fieldStarts(line: string): { at: number; text: string; whole?: true }[] {
  const lead = LINE_START.exec(line)?.[0].length ?? 0
  const plain = blankCode(line)
  const starts: { at: number; text: string; whole?: true }[] = [{ at: lead, text: line.slice(lead) }]
  const skip = (i: number) => i + (/^[ \t]*/.exec(line.slice(i))?.[0].length ?? 0)
  if (ANY_FIELD.test(line.slice(lead))) {
    for (let i = plain.indexOf('·', lead); i >= 0; i = plain.indexOf('·', i + 1)) starts.push({ at: skip(i + 1), text: line.slice(skip(i + 1)) })
  }
  for (const m of plain.matchAll(SENTENCE)) starts.push({ at: m.index + m[0].length, text: line.slice(m.index + m[0].length) })
  for (let i = plain.indexOf('**'); i >= 0; i = plain.indexOf('**', i + 2)) starts.push({ at: i, text: line.slice(i), whole: true })
  return starts.sort((a, b) => a.at - b.at)
}

/** What `field` reads: one word, or a branch, whose name can have parts with a slash between them (`feature/login`). */
const WORD = '[\\w.-]+'
const BRANCH = '\\w[\\w.-]*(?:/[\\w.-]+)*'

/**
 * The value of the first field `name` in the prompt, in document order. A field starts a
 * line, a list item, a `·` part, or a sentence (`slice code: D1`, `- **slice code:** D1`,
 * `**plan slug (= plan branch):** x`, `… · round: 2`, `… repo. Plan slug: x.`), or is one
 * whole bold span anywhere (`… — **round: 2**`). A trailing `.` drops; a value that's a
 * path gives nothing (see `isPath`), and that still ends the search for this name. A name mid-sentence or in backticks never counts, and
 * `merge-target branch` is not `branch`.
 */
function field(lines: string[], name: string, value = WORD): string | undefined {
  const head = new RegExp(`^${fieldHead(name)}[ \\t]*\`?(${value}|)(.?)(.?)`, 'i')
  const whole = new RegExp(`^\\*\\*(?:${name})[ \\t]*:[ \\t]*\`?([\\w.-]+?)\\.?\`?\\*\\*`, 'i')
  for (const line of lines) {
    for (const start of fieldStarts(line)) {
      const m = (start.whole ? whole : head).exec(start.text)
      if (!m) continue
      const value = m[1]!.replace(/\.+$/, '')
      return value === '' || isPath(m[2], m[3]) ? undefined : value
    }
  }
  return undefined
}

/** A GitHub pull URL, optionally in backticks or angle brackets: its number. */
const PULL_URL = /^`?<?https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)(?![\w/])/i

/**
 * The PR number of the first `PR URL` or `PR` field, read where `field` reads a field
 * (not a whole bold span). A value that isn't a GitHub pull URL gives nothing, and that
 * still ends the search, as in `field`.
 */
function prField(lines: string[]): number | undefined {
  const head = new RegExp(`^${fieldHead('pr(?: url)?')}[ \\t]*`, 'i')
  for (const line of lines) {
    for (const start of fieldStarts(line)) {
      const m = start.whole ? null : head.exec(start.text)
      if (!m) continue
      const n = PULL_URL.exec(start.text.slice(m[0].length))?.[1]
      return n === undefined ? undefined : Number(n)
    }
  }
  return undefined
}

/** Pod dispatched the engineer for one task, outside any sprint. */
const STANDALONE = /\bstandalone\b/i
/** A one-off run's branch name. */
const ONE_OFF_NAME = '(?:task|fix)-[\\w-]+'
/** Ends the name. A `.` ends it only as the end of a sentence, so `task-a.b` gives nothing, and neither does a path. */
const NAME_END = '(?![\\w/\\\\-]|\\.(?![\\s`)*]|$))'
/** `Slug / branch: task-x`, `Task slug / branch: task-x`. */
const SLUG_BRANCH = new RegExp(`^${fieldHead('(?:task )?slug ?/ ?branch')}[ \\t]*\`?(${ONE_OFF_NAME})${NAME_END}`, 'i')
/** `Slug: x → branch task-x`, `slug: x (branch task-x)`. */
const SLUG_THEN_BRANCH = new RegExp(`^${fieldHead('(?:task )?slug')}[ \\t]*\`?[\\w-]+\`?[ \\t]*(?:→|->|\\()[ \\t]*branch[ \\t]+\`?(${ONE_OFF_NAME})${NAME_END}`, 'i')
const WORKTREE_FIELD = new RegExp(`^${fieldHead('worktree(?: path)?')}[ \\t]*\`?([^\`\\n]*)`, 'i')
/** Where a path starts in a text: a drive, `/`, `\\\\`, `~/`, `./`, or `../`, at the text's start or after a space or a `(`. */
const PATH_START = /(?<=^|[\s(])(?:[A-Za-z]:[/\\]|\/|\\\\|~[/\\]|\.{1,2}[/\\])/g
/** The worktree folder at the end of its path. A folder or a file inside it doesn't match. */
const WORKTREE_END = new RegExp(`[/\\\\]\\.claude[/\\\\]worktrees[/\\\\](${ONE_OFF_NAME})[/\\\\]?(?=[.,;]?(?:[\\s)]|$))`, 'i')

/**
 * `worktree path: …/.claude/worktrees/task-x`, by the field's first path only. That path goes on to the next one, not to a
 * `. ` or a `, `, because a folder name can hold those (`E:/1. Projects`).
 */
function worktreeName(text: string): string | undefined {
  const value = WORKTREE_FIELD.exec(text)?.[1]
  if (value === undefined) return undefined
  const second = [...value.matchAll(PATH_START)].find((m) => /[/\\]/.test(value.slice(0, m.index)))
  return WORKTREE_END.exec(value.slice(0, second?.index))?.[1]
}

/** The first name that `read` finds where a field can start, as in `field`. */
function firstName(lines: string[], read: (text: string) => string | undefined): string | undefined {
  for (const line of lines) {
    for (const start of fieldStarts(line)) {
      const name = start.whole ? undefined : read(start.text)
      if (name !== undefined) return name
    }
  }
  return undefined
}

/** The prose sprint planners and reporters are dispatched with: "… sprint doc for plan `<slug>`", "… feature details for plan `<slug>` in …". */
const PLAN_PROSE = /\bfor plan `([\w.-]+)`/

const isType = (type: string, role: string) => new RegExp(`(^|:)${role}$`).test(type)

/** The roles whose plan pod names only in prose: the sprint planner, and the reporter at plan complete. */
const readsPlanProse = (type: string) => isType(type, 'sprint-planner') || isType(type, 'reporter')

/**
 * The dispatch fields of an agent of type `agentType`, each from its field only.
 * Fenced code blocks never count. Plan, the first source that gives a value: a `plan slug`
 * field, a `plan` field, then (sprint planners and reporters only) the exact prose form
 * ``for plan `<slug>` ``. A source that gives nothing (no field, or a path) never blocks
 * the next one. Branch: the `branch name` field, then a `branch` field, so a `Branch: …` sentence in a
 * /pod:task engineer's task text (which comes before `branch name`) never counts. A standalone engineer with no
 * `branch name` field, no sprint, and no slice also gets the `task-…` or `fix-…` name of its slug field, which wins over a
 * `branch` field, or of its worktree path, which wins over a `branch` field with no such name. Engineers get no plan.
 * Reviewers alone get `kind` and `pr`.
 */
export function readDispatch(prompt: string, agentType: string): DispatchFields {
  const lines = unfencedLines(prompt)
  const round = Number(field(lines, 'round'))
  const plan = isType(agentType, 'engineer')
    ? undefined
    : (field(lines, 'plan slug') ??
      field(lines, 'plan') ??
      (readsPlanProse(agentType) ? PLAN_PROSE.exec(lines.join('\n'))?.[1] : undefined))
  const reviewer = isType(agentType, 'reviewer')
  const sprint = field(lines, 'sprint slug')
  const slice = field(lines, 'slice code')
  const oneOff = (...reads: ((text: string) => string | undefined)[]): string | undefined => {
    if (!isType(agentType, 'engineer') || sprint !== undefined || slice !== undefined || !STANDALONE.test(prompt)) return undefined
    return reads.map((read) => firstName(lines, read)).find((name) => name !== undefined)
  }
  const branch = field(lines, 'branch', BRANCH)
  const byWorktree = branch !== undefined && new RegExp(`^${ONE_OFF_NAME}$`, 'i').test(branch) ? undefined : oneOff(worktreeName)
  return {
    sprint,
    slice,
    branch: field(lines, 'branch name', BRANCH) ?? oneOff((text) => SLUG_BRANCH.exec(text)?.[1], (text) => SLUG_THEN_BRANCH.exec(text)?.[1]) ?? byWorktree ?? branch,
    plan,
    round: Number.isInteger(round) && round > 0 ? round : undefined,
    kind: reviewer ? field(lines, 'kind') : undefined,
    pr: reviewer ? prField(lines) : undefined,
  }
}
