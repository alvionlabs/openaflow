import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { oxlintBin } from './oxlint-bans.ts'

// The Tailwind class rules of .oxlintrc.json, run on planted files in a temp copy of what the lint reads: the lint
// configs, .gitignore (Oxlint skips node_modules by it), the wrapper plugin, the name list, and the web package's CSS. Links stand in for node_modules, so the real
// Oxlint and the real plugin run with the real config.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const WEB = 'packages/web'
const LIST = `${WEB}/old-class-names.json`

const UNKNOWN = 'better-tailwindcss(no-unknown-classes)'
const CONFLICT = 'better-tailwindcss(no-conflicting-classes)'
const DUPLICATE = 'better-tailwindcss(no-duplicate-classes)'
const ORDER = 'better-tailwindcss(enforce-consistent-class-order)'

/** One fault per rule. Each trips its own rule only. */
const FAULTS = { [UNKNOWN]: 'flxe', [CONFLICT]: 'block flex', [DUPLICATE]: 'flex flex', [ORDER]: 'p-2 flex' }

let dir = ''

const put = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'class-lint-')))
  for (const file of ['package.json', '.oxlintrc.json', '.ls-lint.yml', '.gitignore', `${WEB}/package.json`, `${WEB}/class-lint-plugin.mjs`, LIST]) {
    cpSync(join(ROOT, file), join(dir, file))
  }
  for (const file of readdirSync(join(ROOT, WEB, 'src'), { recursive: true, encoding: 'utf8' })) {
    if (file.endsWith('.css')) cpSync(join(ROOT, WEB, 'src', file), join(dir, WEB, 'src', file))
  }
  // A junction needs no admin right on Windows, and other systems ignore the word.
  for (const modules of ['node_modules', `${WEB}/node_modules`]) symlinkSync(join(ROOT, modules), join(dir, modules), 'junction')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

type Report = { diagnostics: { code: string; filename: string; message: string }[] }

/** Lint the temp copy; give the sorted rule codes per planted file, by its name with no folder. */
function lint(): Record<string, string[]> {
  const run = spawnSync(process.execPath, [oxlintBin(ROOT), '--deny-warnings', '--format', 'json'], { cwd: dir, encoding: 'utf8', windowsHide: true })
  let report: Report
  try {
    report = JSON.parse(run.stdout) as Report
  } catch {
    throw new Error(`oxlint gave no JSON report (exit ${run.status}): ${(run.stderr || run.stdout).slice(0, 2000)}`)
  }
  const codes: Record<string, Set<string>> = {}
  for (const d of report.diagnostics) (codes[d.filename.split(/[\\/]/).at(-1)!] ??= new Set()).add(d.code)
  expect(run.status).toBe(report.diagnostics.length > 0 ? 1 : 0)
  return Object.fromEntries(Object.entries(codes).map(([file, set]) => [file, [...set].sort()]))
}

const plant = (name: string, code: string) => put(`${WEB}/src/planted/${name}.tsx`, code)
const paragraph = (classes: string) => `export const P = () => <p className="${classes}" />\n`

/** A color that only our own theme gives: with the wrong entry file, Tailwind does not know it. */
function themeColor(): string {
  const name = /--color-([a-z-]+): var\(/.exec(readFileSync(join(ROOT, WEB, 'src/theme/index.css'), 'utf8'))?.[1]
  if (!name) throw new Error('theme/index.css maps no color')
  return `bg-${name}`
}

describe('the class rules of pnpm lint', () => {
  test('each bad class string fails', () => {
    Object.values(FAULTS).forEach((classes, i) => plant(`Bad${i}`, paragraph(classes)))
    plant('Choice', `export const P = ({ on }: { on: boolean }) => <p className={on ? 'flxe' : \`flex \${on} flxe2\`} />\n`)
    for (const name of ['cls', 'rowClass', 'className']) plant(`Constant-${name}`, `export const ${name} = 'flxe'\n`)
    plant('Constant-map', `export const toneClass = { run: 'flex', bad: 'flxe' }\n`)
    plant('Clean', paragraph(`flex ${themeColor()} p-2 hover:underline`))
    plant('Empty', paragraph(''))
    expect(lint()).toEqual({
      ...Object.fromEntries(Object.keys(FAULTS).map((code, i) => [`Bad${i}.tsx`, [code]])),
      'Choice.tsx': [UNKNOWN],
      ...Object.fromEntries(['cls', 'rowClass', 'className'].map((name) => [`Constant-${name}.tsx`, [UNKNOWN]])),
      'Constant-map.tsx': [UNKNOWN],
    })
  })

  test('strings in cn, cva, and buttonVariants', () => {
    const places: Record<string, (classes: string) => string> = {
      Cn: (c) => `import { cn } from 'cn'\nexport const x = (on: boolean) => cn('m-1', on && '${c}')\n`,
      CnKey: (c) => `import { cn } from 'cn'\nexport const x = (on: boolean) => cn({ '${c}': on })\n`,
      CvaBase: (c) => `import { cva } from 'class-variance-authority'\nexport const x = cva('${c}')\n`,
      CvaVariant: (c) => `import { cva } from 'class-variance-authority'\nexport const x = cva('m-1', { variants: { size: { sm: '${c}' } } })\n`,
      CvaCompound: (c) => `import { cva } from 'class-variance-authority'\nexport const x = cva('m-1', { compoundVariants: [{ className: '${c}' }] })\n`,
      Variants: (c) => `import { buttonVariants } from '../components/ui/Button.tsx'\nexport const x = buttonVariants({ variant: 'ghost', size: 'sm', className: '${c}' })\n`,
    }
    const expected: Record<string, string[]> = {}
    for (const [place, code] of Object.entries(places)) {
      Object.entries(FAULTS).forEach(([rule, classes], i) => {
        plant(`${place}${i}`, code(classes))
        expected[`${place}${i}.tsx`] = [rule]
      })
      // Its variant and size are words, not classes.
      plant(`${place}Clean`, code('flex p-2'))
    }
    expect(lint()).toEqual(expected)
  })

  test('old names last as long as their CSS', () => {
    put(LIST, JSON.stringify(['listed-name']))
    put(`${WEB}/src/screens/planted-old.css`, `/* .in-comment { } */\n@import './in-import.css';\n.plain-name,\n:is(.is-name):not(.not-name) > a { background: url(./in-url.woff2); content: '.in-string'; margin: .5rem }\n@layer old.in-layer { .nested-name { color: red; &.amp-name { color: blue } } }\n`)
    for (const name of ['plain-name', 'is-name', 'not-name', 'nested-name', 'amp-name']) plant(`Css-${name}`, paragraph(name))
    for (const name of ['in-comment', 'in-import', 'in-url', 'woff2', 'in-string', 'in-layer', 'plain-nam', 'plain-name-2']) plant(`No-${name}`, paragraph(name))
    plant('Listed', paragraph('listed-name'))
    plant('Both', paragraph('plain-name listed-name flxe'))
    const never = Object.fromEntries(['in-comment', 'in-import', 'in-url', 'woff2', 'in-string', 'in-layer', 'plain-nam', 'plain-name-2'].map((n) => [`No-${n}.tsx`, [UNKNOWN]]))
    expect(lint()).toEqual({ ...never, 'Both.tsx': [UNKNOWN] })

    rmSync(join(dir, WEB, 'src/screens/planted-old.css'))
    const gone = Object.fromEntries(['plain-name', 'is-name', 'not-name', 'nested-name', 'amp-name'].map((n) => [`Css-${n}.tsx`, [UNKNOWN]]))
    expect(lint()).toEqual({ ...never, ...gone, 'Both.tsx': [UNKNOWN] })
  })

  test('a name list that is missing or is no list of names fails the lint', () => {
    plant('Clean', paragraph('flex'))
    for (const text of ['{', '{"a": 1}', '[1]']) {
      put(LIST, text)
      expect(() => lint(), text).toThrow(/old-class-names\.json/)
    }
    rmSync(join(dir, LIST))
    expect(() => lint()).toThrow(/old-class-names\.json/)
  })

  test('pnpm lint runs the class rules', () => {
    const { scripts } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { scripts: { lint: string } }
    const env = { ...process.env }
    const path = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    env[path] = `${join(dir, 'node_modules', '.bin')}${delimiter}${env[path]}`
    const run = () => {
      const { status, stdout, stderr } = spawnSync(scripts.lint, { cwd: dir, shell: true, encoding: 'utf8', windowsHide: true, env })
      return { status, out: stdout + stderr }
    }
    plant('Planted', paragraph('flex'))
    expect(run()).toMatchObject({ status: 0 })
    plant('Planted', paragraph('flxe'))
    const bad = run()
    expect(bad.status).not.toBe(0)
    expect(bad.out).toContain('no-unknown-classes')
    // The import bans of the same files still hold.
    plant('Planted', `import '../api-transport.ts'\n${paragraph('flex')}`)
    const ban = run()
    expect(ban.status).not.toBe(0)
    expect(ban.out).toContain('no-restricted-imports')
  })
})
