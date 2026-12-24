import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'

// The check behind test/oxlint-bans.test.ts. It takes the config and the repo's file list as plain data, so the test can
// run it on changed or made-up configs as well as on the real one. Oxlint itself decides which bans a file gets: the
// check plants one import per ban in a temp copy and lints it once.

export const RULE = 'no-restricted-imports'

export type Override = { files: string[]; rules?: Record<string, unknown> | null }
export type Config = { ignorePatterns?: string[]; rules?: Record<string, unknown> | null; overrides?: Override[] | null }

/** One ban. `key` names what it bans, so the same ban with another message is the same ban. */
export type Ban = { key: string; label: string; message?: string; probe: string; hits: (specifier: string) => boolean }

export type BanCheck = { problems: string[]; samples: number; probes: number }

export const oxlintBin = (root: string) => join(root, 'node_modules', 'oxlint', 'bin', 'oxlint')

// A regex ban needs an import it catches, and no string can be built from a regex in general. The first probe here that
// the regex matches is used; add one when a new regex ban has none.
const REGEX_PROBES = ['node:fs', 'fs', '../start-server']

const CODE_FILE = /\.(ts|tsx|mts|js|jsx|mjs)$/

const OFF = new Set(['off', 'allow', 0])

const glob = (file: string, pattern: string) => posix.matchesGlob(file, pattern)

/** A glob with each wildcard filled in, so the result matches the glob. */
const fillGlob = (pattern: string) => pattern.replaceAll('**', 'x').replaceAll('*', 'x')

function only(entry: Record<string, unknown>, allowed: string[], where: string) {
  const extra = Object.keys(entry).filter((k) => !allowed.includes(k))
  if (extra.length > 0) throw new Error(`${RULE}: ${where} uses ${extra.join(', ')}, which this check does not handle. Teach test/oxlint-bans.ts about it.`)
}

function pathBan(name: string, message?: string): Ban {
  return { key: `path ${name}`, label: `path ${name}`, message, probe: name, hits: (s) => s === name }
}

function groupBan(group: string[], message?: string): Ban {
  const negated = group.find((g) => g.startsWith('!'))
  if (negated) throw new Error(`${RULE}: the negated pattern ${negated} is not handled by this check. Teach test/oxlint-bans.ts about it.`)
  const label = `group ${group.join(', ')}`
  const first = group[0]
  if (first === undefined) throw new Error(`${RULE}: a pattern has an empty group.`)
  const probe = fillGlob(first)
  // Oxlint matches a `group` without letter case (a path or a regex with it), so a group in other letters still
  // catches a probe.
  const hits = (s: string) => group.some((g) => glob(s.toLowerCase(), g.toLowerCase()))
  if (!hits(probe)) throw new Error(`${RULE}: the probe ${probe} does not match its own ${label}.`)
  return { key: label, label, message, probe, hits }
}

function regexBan(source: string, message?: string): Ban {
  const re = new RegExp(source)
  const probe = REGEX_PROBES.find((p) => re.test(p))
  if (probe === undefined) throw new Error(`${RULE}: no probe for regex ${source}. Add an import it catches to REGEX_PROBES in test/oxlint-bans.ts.`)
  return { key: `regex ${source}`, label: `regex ${source}`, message, probe, hits: (s) => re.test(s) }
}

/** The bans one rule value sets, or `off`. A shape the check does not know throws, so no ban slips past it. */
export function bansOf(value: unknown): Ban[] | 'off' {
  const [severity, ...options] = Array.isArray(value) ? value : [value]
  if (OFF.has(severity as string | number)) return 'off'
  const bans: Ban[] = []
  for (const option of options) {
    if (typeof option === 'string') {
      bans.push(pathBan(option))
      continue
    }
    only(option, ['paths', 'patterns'], 'an option')
    for (const path of option.paths ?? []) {
      if (typeof path === 'string') bans.push(pathBan(path))
      else {
        only(path, ['name', 'message'], `path ${path.name}`)
        bans.push(pathBan(path.name, path.message))
      }
    }
    for (const pattern of option.patterns ?? []) {
      if (typeof pattern === 'string') bans.push(groupBan([pattern]))
      else if ('regex' in pattern) {
        only(pattern, ['regex', 'message'], `regex ${pattern.regex}`)
        bans.push(regexBan(pattern.regex, pattern.message))
      } else {
        only(pattern, ['group', 'message'], `a pattern`)
        bans.push(groupBan(pattern.group, pattern.message))
      }
    }
  }
  return bans
}

type Walk = { bans: Map<string, { ban: Ban; from: number }>; winner: number }

/** Walk the overrides a file matches, in order: each adds its bans, and one that turns the rule off clears them. */
function walk(config: Config, file: string): Walk {
  const bans = new Map<string, { ban: Ban; from: number }>()
  let winner = -1
  const apply = (value: unknown, index: number) => {
    const set = bansOf(value)
    winner = index
    if (set === 'off') bans.clear()
    else for (const ban of set) if (!bans.has(ban.key)) bans.set(ban.key, { ban, from: index })
  }
  if (config.rules && RULE in config.rules) apply(config.rules[RULE], -1)
  ;(config.overrides ?? []).forEach((o, i) => {
    if (o.rules && RULE in o.rules && o.files.some((g) => glob(file, g))) apply(o.rules[RULE], i)
  })
  return { bans, winner }
}

/** The bans a file must get: the union of the bans of every override it matches, after the last one that turns the rule off. */
export function expectedBans(config: Config, file: string): Ban[] {
  return [...walk(config, file).bans.values()].map((b) => b.ban)
}

/** The config with this rule's parts alone. The temp copy has no node_modules, so it can't load a JS plugin such as the Tailwind class lint. */
const bansOnly = ({ ignorePatterns, rules, overrides }: Config): Config => {
  const pick = (from: Config['rules']) => (from && RULE in from ? { [RULE]: from[RULE] } : {})
  return { ignorePatterns, rules: pick(rules), overrides: (overrides ?? []).map((o) => ({ files: o.files, rules: pick(o.rules) })) }
}

/** Lint the planted files once; give the 1-based lines where the rule fired, per file. */
function lint(config: Config, planted: Map<string, string>, root: string): Map<string, Set<number>> {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-bans-'))
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify(bansOnly(config)))
    for (const [file, source] of planted) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), source)
    }
    const run = spawnSync(process.execPath, [oxlintBin(root), '-c', '.oxlintrc.json', '--format', 'json', '.'], { cwd: dir, encoding: 'utf8', windowsHide: true })
    let report: { diagnostics: { code: string; filename: string; labels: { span: { line: number } }[] }[] }
    try {
      report = JSON.parse(run.stdout)
    } catch {
      throw new Error(`oxlint gave no JSON report (exit ${run.status}): ${run.stderr || run.stdout}`)
    }
    const fired = new Map<string, Set<number>>()
    for (const d of report.diagnostics) {
      if (d.code !== `eslint(${RULE})`) continue
      const file = d.filename.replaceAll('\\', '/')
      const lines = fired.get(file) ?? new Set<number>()
      for (const label of d.labels) lines.add(label.span.line)
      fired.set(file, lines)
    }
    return fired
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Check that every file keeps each no-restricted-imports ban of every override it matches. `files` are repo-relative
 * paths with `/`. `noFileYet` pins the override globs that match no code file yet: each gets a made-up sample.
 */
export function checkBans(config: Config, files: string[], noFileYet: string[], root: string): BanCheck {
  const problems: string[] = []
  const overrides = config.overrides ?? []
  const banning = overrides.map((o, i) => ({ o, i })).filter(({ o }) => o.rules && RULE in o.rules)
  const name = (i: number) => (i < 0 ? 'the top-level rules' : `override ${i + 1} (${overrides[i]!.files.join(', ')})`)
  const matching = (file: string) => banning.filter(({ o }) => o.files.some((g) => glob(file, g))).map(({ i }) => i)

  // One sample per set of matching overrides: two files that match the same overrides get the same bans.
  const code = files.filter((f) => CODE_FILE.test(f)).sort()
  const samples = new Map<string, string>()
  const addSample = (file: string) => {
    const set = matching(file)
    if (set.length > 0 && !samples.has(set.join())) samples.set(set.join(), file)
  }
  code.forEach(addSample)

  const globs = new Set(banning.flatMap(({ o }) => o.files))
  for (const pin of noFileYet) {
    const hit = code.find((f) => glob(f, pin))
    if (!globs.has(pin)) problems.push(`NO_FILE_YET pins ${pin}, which is no glob of a ${RULE} override: delete the pin.`)
    else if (hit) problems.push(`NO_FILE_YET pins ${pin} but ${hit} matches it: delete the pin.`)
  }
  for (const { o, i } of banning) {
    for (const g of o.files) {
      if (code.some((f) => glob(f, g))) continue
      if (!noFileYet.includes(g)) {
        problems.push(`override ${i + 1}: glob ${g} matches no code file in the repo. Fix the glob, or pin it in NO_FILE_YET.`)
        continue
      }
      // A `**` can be no folder or some folders, and other overrides may match only one of the two, so take both.
      for (const made of [fillGlob(g.replaceAll('**/', '')), fillGlob(g)]) {
        if (glob(made, g)) addSample(made)
      }
    }
  }

  // Each ban gets one probe line in every sample. A probe that another ban also catches would hide that its own ban
  // dropped.
  const universe = new Map<string, Ban>()
  for (const { o } of banning) {
    const set = bansOf(o.rules![RULE])
    if (set !== 'off') for (const ban of set) if (!universe.has(ban.key)) universe.set(ban.key, ban)
  }
  const all = [...universe.values()]
  for (const ban of all) {
    for (const other of all) {
      if (other !== ban && other.hits(ban.probe)) problems.push(`the probe ${ban.probe} for ${ban.label} is also caught by ${other.label}: dropping ${ban.label} would go unseen.`)
    }
  }
  const line = new Map(all.map((ban, i) => [ban.key, i + 1]))
  const source = all.map((ban) => `import '${ban.probe}'\n`).join('')

  const fired = lint(config, new Map([...samples.values()].map((f) => [f, source])), root)
  for (const sample of samples.values()) {
    const { bans, winner } = walk(config, sample)
    const got = fired.get(sample) ?? new Set<number>()
    for (const { ban, from } of bans.values()) {
      if (got.has(line.get(ban.key)!)) continue
      const said = ban.message ? ` (${ban.message})` : ''
      problems.push(
        winner === from
          ? `${sample} loses the ban on ${ban.label}${said} from ${name(from)}, the last override it matches: Oxlint does not apply it.`
          : `${sample} loses the ban on ${ban.label}${said} from ${name(from)}: ${name(winner)} sets ${RULE} later and replaces it, so it must repeat that ban.`,
      )
    }
    for (const ban of all) {
      if (got.has(line.get(ban.key)!) && !bans.has(ban.key)) {
        problems.push(`${sample} gets the ban on ${ban.label}, but no override it matches gives it: this check's glob matching disagrees with Oxlint's.`)
      }
    }
  }
  return { problems, samples: samples.size, probes: all.length }
}
