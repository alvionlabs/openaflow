import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { bansOf, checkBans, expectedBans, oxlintBin, RULE, type Config, type Override } from './oxlint-bans.ts'

// When two Oxlint overrides set no-restricted-imports for one file, the later one replaces the earlier one, so each later
// override must repeat every ban of the earlier ones that the file also matches. This test lints one planted import per
// ban in a temp copy of the config, for one sample file per set of overrides, and fails when a file loses a ban that a
// matching override gives it. The expected bans come from the config itself: the union of every matching override's
// bans, where an override that turns the rule off clears the bans before it.

// Override globs that match no file in the repo yet. Each gets a made-up sample path instead of a real one. Any other
// glob that matches no file fails, because a typo in a glob would turn its bans off unseen. The list only shrinks: a pin
// that a real file now matches fails too, so delete it when the first such file lands.
// No server domain folder has a -view file yet (see the -view comment in .oxlintrc.json).
const NO_FILE_YET = [
  'packages/server/src/auto-continue/**/*-view.ts',
  'packages/server/src/board/**/*-view.ts',
  'packages/server/src/github/**/*-view.ts',
  'packages/server/src/lifecycle/**/*-view.ts',
  'packages/server/src/repos/**/*-view.ts',
  'packages/server/src/runs/**/*-view.ts',
  'packages/server/src/sessions/**/*-view.ts',
  'packages/server/src/settings/**/*-view.ts',
  'packages/server/src/tools/**/*-view.ts',
]

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The config as Oxlint reads it: `--print-config` gives plain JSON, with `error` as `deny` and `off` as `allow`. */
function realConfig(): Config {
  return JSON.parse(execFileSync(process.execPath, [oxlintBin(ROOT), '--print-config'], { cwd: ROOT, encoding: 'utf8', windowsHide: true })) as Config
}

function repoFiles(): string[] {
  return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean)
}

const check = (config: Config, files: string[], noFileYet: string[] = []) => checkBans(config, files, noFileYet, ROOT)

const off = (files: string[]): Override => ({ files, rules: { [RULE]: 'allow' } })
const ban = (files: string[], ...options: unknown[]): Override => ({ files, rules: { [RULE]: ['deny', ...options] } })

describe('the real .oxlintrc.json', () => {
  const config = realConfig()
  const files = repoFiles()

  test('gives each file every no-restricted-imports ban of every override it matches', () => {
    const result = check(config, files, NO_FILE_YET)
    expect(result.problems).toEqual([])
    // Not hollow: the run linted real samples, with a probe for each ban.
    expect(result.samples).toBeGreaterThanOrEqual(10)
    expect(result.probes).toBeGreaterThanOrEqual(15)
  })

  test('only the canvas folder may import React Flow', () => {
    const web = 'packages/web/src'
    const canvas = `${web}/screens/runs/flow/canvas`
    const banned = [`${web}/screens/runs/flow/RunFlow.tsx`, `${web}/screens/board/WaveBoard.tsx`, `${web}/board-client.ts`, `${web}/screens/board/board-view.ts`]
    const hasBan = (file: string) => expectedBans(config, file).some((b) => b.hits('@xyflow/react') && b.hits('@xyflow/react/base.css'))
    expect(files).toEqual(expect.arrayContaining(banned))
    expect([...banned, `${canvas}/FlowCanvas.tsx`].filter((file) => !hasBan(file))).toEqual([`${canvas}/FlowCanvas.tsx`])
  })

  test('only the SQLite provider uses SQLite, and only openRunStore imports the provider', () => {
    const src = 'packages/server/src'
    const server = files.filter((f) => f.startsWith(`${src}/`) && f.endsWith('.ts'))
    const free = (specifier: string) => server.filter((file) => !expectedBans(config, file).some((b) => b.hits(specifier)))
    const provider = server.filter((f) => f.startsWith(`${src}/runs/sqlite/`))
    expect(provider).not.toEqual([])
    expect(free('node:sqlite')).toEqual(provider)
    expect(free('x/sqlite/sqlite-run-store.ts')).toEqual([`${src}/runs/run-store.ts`, ...provider])
  })

  // The config with one change, for the two ways a ban drops: a ban missing from the override that wins, and a reorder.
  const viewIndex = () => {
    const i = (config.overrides ?? []).findIndex((o) => o.files.length === 1 && o.files[0] === 'packages/*/src/**/*-view.ts')
    expect(i).toBeGreaterThan(0)
    return i
  }

  test('fails, naming the file and the ban, when the -view override drops a ban it must repeat', () => {
    const changed = structuredClone(config)
    const view = changed.overrides![viewIndex()]!
    const [severity, options] = view.rules![RULE] as [string, { patterns: { group?: string[] }[] }]
    options.patterns = options.patterns.filter((p) => !p.group?.includes('**/api-transport'))
    view.rules![RULE] = [severity, options]
    const problems = check(changed, files, NO_FILE_YET).problems
    expect(problems.join('\n')).toMatch(/packages\/web\/src\/\S+-view\.ts loses the ban on group \*\*\/api-transport, \*\*\/api-transport\.\*/)
  })

  test('fails when the -view override moves before an override it must follow', () => {
    const changed = structuredClone(config)
    const [view] = changed.overrides!.splice(viewIndex(), 1)
    changed.overrides!.unshift(view!)
    const problems = check(changed, files, NO_FILE_YET).problems
    expect(problems.join('\n')).toMatch(/packages\/web\/src\/\S+-view\.ts loses the ban on path react /)
  })
})

describe('checkBans on made-up configs', () => {
  const files = ['packages/a/src/one.ts', 'packages/a/src/one-view.ts', 'packages/a/src/two-client.ts', 'packages/a/README.md']

  test('a file that matches several overrides keeps the union of their bans', () => {
    const config: Config = {
      overrides: [ban(['packages/a/**'], { paths: [{ name: 'left-pad', message: 'no left-pad' }] }), ban(['packages/a/src/**/*-view.ts'], { paths: ['lodash'] })],
    }
    expect(expectedBans(config, 'packages/a/src/one-view.ts').map((b) => b.label)).toEqual(['path left-pad', 'path lodash'])
    const problems = check(config, files).problems
    expect(problems).toEqual([expect.stringMatching(/^packages\/a\/src\/one-view\.ts loses the ban on path left-pad \(no left-pad\) from override 1 \(packages\/a\/\*\*\): override 2 \(packages\/a\/src\/\*\*\/\*-view\.ts\)/)])
  })

  test('a ban without a message, as a plain path or a plain pattern, counts too', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad', { patterns: ['**/secret/**'] }), ban(['packages/a/src/**/*-view.ts'], 'left-pad')] }
    expect(check(config, files).problems).toEqual([expect.stringMatching(/^packages\/a\/src\/one-view\.ts loses the ban on group \*\*\/secret\/\*\* from override 1/)])
  })

  test('a ban with a message and the same ban without one are one ban', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], { paths: [{ name: 'left-pad', message: 'no left-pad' }] }), ban(['packages/a/src/**/*-view.ts'], 'left-pad')] }
    expect(check(config, files).problems).toEqual([])
  })

  test('a regex ban is probed too', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], { patterns: [{ regex: '^node:' }] }), ban(['packages/a/src/**/*-view.ts'], 'left-pad')] }
    expect(check(config, files).problems).toEqual([expect.stringMatching(/^packages\/a\/src\/one-view\.ts loses the ban on regex \^node: from override 1/)])
  })

  test('an override that turns the rule off clears the bans before it', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad'), off(['packages/a/src/**/*-client.ts'])] }
    expect(expectedBans(config, 'packages/a/src/two-client.ts')).toEqual([])
    expect(check(config, files).problems).toEqual([])
  })

  test('its glob matching agrees with Oxlint: `*` stays in one folder', () => {
    // Oxlint applies a ban where the check expects none → a problem, so a disagreement can't pass unseen. Here they agree.
    const config: Config = { overrides: [ban(['packages/a/**'], 'lodash'), ban(['packages/a/src/*.ts'], 'lodash', 'left-pad')] }
    expect(expectedBans(config, 'packages/a/src/deep/x.ts').map((b) => b.label)).toEqual(['path lodash'])
    expect(check(config, ['packages/a/src/one.ts', 'packages/a/src/deep/x.ts']).problems).toEqual([])
  })

  test('a ban that Oxlint applies where the check expects none fails', () => {
    // The lint run is the backstop for any place where the check's own matching misses one of Oxlint's: here a
    // `group` without letter case catches the path's probe on a file that has no path ban.
    const config: Config = { overrides: [ban(['packages/a/src/*.ts'], { patterns: [{ group: ['**/Secret/**'] }] }), ban(['packages/a/README.md'], 'x/secret/x')] }
    expect(check(config, files).problems).toContain(
      'packages/a/src/one-view.ts gets the ban on path x/secret/x, but no override it matches gives it: this check\'s glob matching disagrees with Oxlint\'s.',
    )
  })

  test('a file that Oxlint skips loses its bans, and the check says Oxlint does not apply them', () => {
    const config: Config = { ignorePatterns: ['**/gen/**'], overrides: [ban(['packages/a/**'], 'left-pad'), ban(['packages/a/one.ts'], 'left-pad')] }
    expect(check(config, ['packages/a/gen/x.ts', 'packages/a/one.ts']).problems).toEqual([
      'packages/a/gen/x.ts loses the ban on path left-pad from override 1 (packages/a/**), the last override it matches: Oxlint does not apply it.',
    ])
  })

  test('a glob that matches no code file fails, unless it is pinned', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad'), ban(['packages/b/**/*-view.ts'], 'left-pad')] }
    expect(check(config, files).problems).toEqual(['override 2: glob packages/b/**/*-view.ts matches no code file in the repo. Fix the glob, or pin it in NO_FILE_YET.'])
    expect(check(config, files, ['packages/b/**/*-view.ts']).problems).toEqual([])
  })

  test('a pinned glob that a real file matches fails, and so does a pin that is no glob', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad')] }
    expect(check(config, files, ['packages/a/**', 'packages/c/**']).problems).toEqual([
      'NO_FILE_YET pins packages/a/** but packages/a/src/one-view.ts matches it: delete the pin.',
      'NO_FILE_YET pins packages/c/**, which is no glob of a no-restricted-imports override: delete the pin.',
    ])
  })

  test('a pinned glob gets made-up samples, so its bans are still checked', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad'), ban(['packages/a/src/**/*-view.ts'], 'left-pad'), ban(['packages/a/src/deep/**/*-view.ts'], 'lodash')] }
    expect(check(config, files, ['packages/a/src/deep/**/*-view.ts']).problems).toEqual([
      expect.stringMatching(/^packages\/a\/src\/deep\/x-view\.ts loses the ban on path left-pad from override 1/),
    ])
  })

  test('a pinned `**` glob gets a sample right in the folder and one in a subfolder', () => {
    // Only the sample right in the folder matches `deep/*.ts`, and only the one in a subfolder matches `deep/*/**`.
    const config: Config = {
      overrides: [ban(['packages/a/src/deep/*.ts'], 'left-pad'), ban(['packages/a/src/deep/*/**'], 'lodash'), ban(['packages/a/src/deep/**/*-view.ts'], 'react')],
    }
    expect(check(config, [...files, 'packages/a/src/deep/one.ts', 'packages/a/src/deep/sub/two.ts'], ['packages/a/src/deep/**/*-view.ts']).problems).toEqual([
      expect.stringMatching(/^packages\/a\/src\/deep\/x-view\.ts loses the ban on path left-pad from override 1/),
      expect.stringMatching(/^packages\/a\/src\/deep\/x\/x-view\.ts loses the ban on path lodash from override 2/),
    ])
  })

  test('a probe that another ban catches too fails, because dropping its own ban would go unseen', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'node:fs', { patterns: [{ regex: '^node:' }] })] }
    expect(check(config, files).problems).toContain('the probe node:fs for path node:fs is also caught by regex ^node:: dropping path node:fs would go unseen.')
  })

  test('a group catches another ban\'s probe without letter case, as Oxlint does', () => {
    // Oxlint matches `group` globs without letter case, so `**/SECRET/**` catches `x/secret/x`, the probe of the first
    // group. Dropping the first group from the -view override would then go unseen.
    const config: Config = {
      overrides: [
        ban(['packages/a/**'], { patterns: [{ group: ['**/secret/**', '**/vault/**'] }, { group: ['**/SECRET/**'] }] }),
        ban(['packages/a/src/**/*-view.ts'], { patterns: [{ group: ['**/SECRET/**'] }] }),
      ],
    }
    expect(check(config, files).problems).toContain(
      'the probe x/secret/x for group **/secret/**, **/vault/** is also caught by group **/SECRET/**: dropping group **/secret/**, **/vault/** would go unseen.',
    )
  })

  test('a path matches with letter case, as Oxlint does', () => {
    const config: Config = { overrides: [ban(['packages/a/**'], 'left-pad', 'Left-Pad')] }
    expect(check(config, files).problems.filter((p) => p.startsWith('the probe'))).toEqual([])
  })

  test('a ban shape it does not know fails loudly', () => {
    expect(() => bansOf(['deny', { paths: [{ name: 'x', importNames: ['y'] }] }])).toThrow(/importNames/)
    expect(() => bansOf(['deny', { patterns: ['!keep/**'] }])).toThrow(/!keep/)
    expect(() => bansOf(['deny', { patterns: [{ group: [] }] }])).toThrow(/empty group/)
    // A glob that the check's filled-in probe can't match, such as a brace list.
    expect(() => bansOf(['deny', { patterns: [{ group: ['{a,b}/**'] }] }])).toThrow(/does not match its own group \{a,b\}/)
    expect(() => bansOf(['deny', { patterns: [{ regex: '^zzz$' }] }])).toThrow(/no probe for regex \^zzz\$/)
  })

  test('a lint run with no report fails loudly', () => {
    // Oxlint skips the only sample, so it finds no file and prints a line before its JSON.
    const config: Config = { ignorePatterns: ['**/gen/**'], overrides: [ban(['packages/a/**'], 'left-pad')] }
    expect(() => check(config, ['packages/a/gen/x.ts'])).toThrow(/oxlint gave no JSON report .*No files found to lint/s)
  })
})
