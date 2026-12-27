// The skills a new hosted session can start with, in the order the New session page shows them as buttons.
// Pure. The `/pod:` prefix lives only here: `openaflow-plugin` changes it in this one place.

export type SkillId = 'init' | 'plan' | 'ship' | 'task' | 'research' | 'idea' | 'plain'
/** `label` names the kind of work; `line` says in one sentence what it does. */
export type Skill = { id: SkillId; command?: string; label: string; line: string }

const PREFIX = '/pod:'

const skill = (id: Exclude<SkillId, 'plain'>, label: string, line: string): Skill => ({ id, command: `${PREFIX}${id}`, label, line })

/** The fixed list. `plain` starts a session with no skill, so it has no command. */
export const SKILLS: readonly Skill[] = [
  skill('init', 'Map', 'Read the code and write the docs that the other kinds of work need.'),
  { id: 'plain', label: 'Just talk', line: 'Think it through first.' },
  skill('plan', 'Plan', 'Interview, then write a plan.'),
  skill('task', 'Task', 'One change, one PR.'),
  skill('ship', 'Ship', 'Research, plan, and build.'),
  skill('research', 'Research', 'Look into a question.'),
  skill('idea', 'Idea', 'Save an idea for later.'),
]

/** Only the ids of the fixed list, compared exactly. */
export const isSkillId = (x: unknown): x is SkillId => typeof x === 'string' && SKILLS.some((s) => s.id === x)

/** The slash command of `id`, or `undefined` for `plain`. */
export const skillCommand = (id: SkillId): string | undefined => SKILLS.find((s) => s.id === id)?.command
