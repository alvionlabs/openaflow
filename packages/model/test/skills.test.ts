import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { isSkillId, SKILLS, skillCommand } from '../src/index.ts'

/** `packages/workflow/`: the lock, and the plugin the workflow build makes from it. */
const workflow = new URL('../../workflow/', import.meta.url)

describe('skills', () => {
  // Needs `pnpm --filter @openaflow/workflow build`, which `pnpm verify` runs before the tests.
  test('each skill exists in the shipped pod', () => {
    const lock = readFileSync(new URL('workflow.lock.json', workflow), 'utf8')
    expect(readFileSync(new URL('dist/claude-pod.stamp.json', workflow), 'utf8'), 'dist is stale: build the workflow').toBe(lock)
    const names = SKILLS.flatMap((s) => s.name ?? [])
    const missing = names.filter((name) => !existsSync(new URL(`dist/claude-pod/skills/${name}/SKILL.md`, workflow)))
    expect(missing).toEqual([])
  })

  test('the skill list', () => {
    expect(SKILLS.map((s) => s.id)).toEqual(['init', 'plan', 'ship', 'task', 'research', 'idea', 'plain'])
    expect(SKILLS.map((s) => s.command)).toEqual(['/pod:init', '/pod:plan', '/pod:ship', '/pod:task', '/pod:research', '/pod:idea', undefined])
    expect(SKILLS.map((s) => s.name)).toEqual(['init', 'plan', 'ship', 'task', 'research', 'idea', undefined])
    expect(SKILLS[0]).toEqual({ id: 'init', name: 'init', command: '/pod:init', label: 'Map the project', line: 'Map the codebase and write the smoke recipe.' })
    expect(skillCommand('research')).toBe('/pod:research')
    expect(skillCommand('plain')).toBeUndefined()
    // only the fixed ids count; nothing else reads as a skill
    for (const id of ['init', 'plan', 'ship', 'task', 'research', 'idea', 'plain']) expect(isSkillId(id)).toBe(true)
    for (const bad of ['', 'Plan', 'pod:plan', '/pod:plan', ' init', 'teach', 'toString', '__proto__', undefined, null, 1, {}]) {
      expect(isSkillId(bad)).toBe(false)
    }
  })
})
