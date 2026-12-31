// The skills a new hosted session can start with, in the order the New session page shows them as buttons, and the limit of its text.
// Pure. The `/pod:` prefix lives only here: `openaflow-plugin` changes it in this one place.

export type SkillId = 'init' | 'plan' | 'ship' | 'task' | 'research' | 'idea' | 'plain'
/** `label` names the kind of work; `line` says in one sentence what it does. A talk has no command and no line. */
export type Skill = { id: SkillId; command?: string; label: string; line?: string }

const PREFIX = '/pod:'

const skill = (id: Exclude<SkillId, 'plain'>, label: string, line: string): Skill => ({ id, command: `${PREFIX}${id}`, label, line })

/** The fixed list. `plain` is a session with no skill: it has no button, and its label is the name of a talk. */
export const SKILLS: readonly Skill[] = [
  skill('init', 'Map', 'Write the docs that skills need.'),
  skill('plan', 'Plan', 'Interview, then write a plan.'),
  skill('task', 'Task', 'One change, one PR.'),
  skill('ship', 'Ship', 'Research, plan, and build.'),
  skill('research', 'Research', 'Look into a question.'),
  skill('idea', 'Idea', 'Save an idea for later.'),
  { id: 'plain', label: 'Talk' },
]

/** Only the ids of the fixed list, compared exactly. */
export const isSkillId = (x: unknown): x is SkillId => typeof x === 'string' && SKILLS.some((s) => s.id === x)

/** The slash command of `id`, or `undefined` for `plain`. */
export const skillCommand = (id: SkillId): string | undefined => SKILLS.find((s) => s.id === id)?.command

/** What a session works on: a talk whose text starts with a skill's command (`/pod:task`) is that skill, with the rest as its text. */
export function startedWork(skill: SkillId, text: string): { skill: SkillId; text: string } {
  const [command = ''] = text.trim().split(/\s/, 1)
  const typed = skill === 'plain' ? SKILLS.find((s) => s.command === command) : undefined
  return typed ? { skill: typed.id, text: text.trim().slice(command.length).trim() } : { skill, text }
}

/**
 * Whether Claude is sure to send a prompt line for a start with this text. It sends none for a command of its own such as
 * `/help`, and none for one it doesn't know. It does send one for a command that the user made, for some of its own, such as
 * `/init`, and for a text such as `/tmp is full`. Only Claude can tell those apart, so of the slash texts, only a pod command
 * and one whose first word is a path count here.
 */
export const sendsPrompt = (text: string): boolean => !text.startsWith('/') || text.startsWith(PREFIX) || /^\/\S*\//.test(text)

/**
 * The most characters a new session's text can have. The text is one argument on `claude`'s command line, and Windows
 * sets the limit: 32,767 UTF-16 units for the whole line. A character takes at most two of them (an emoji, or a quote with
 * its backslash), so this leaves about 12,000 for the paths and flags. cmd.exe takes only 8,191, but the text never goes
 * through it: there the user types it in the terminal (`typeYourself`). On Linux one argument can have 128 KiB, and this is
 * at most 40 KB. The 64 KB limits of a request and of a hook line hold it too.
 */
export const START_TEXT_MAX = 10_000

/** The length of a start's text as the limit counts it: in characters (an emoji is one), with no space at its ends. */
export const startTextLength = (text: string): number => [...text.trim()].length
