import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import tailwind from 'eslint-plugin-better-tailwindcss'

// The Tailwind class lint, as .oxlintrc.json loads it: eslint-plugin-better-tailwindcss with one change. Its
// `no-unknown-classes` rule also knows each class that a CSS file under src/ styles, and each name in
// old-class-names.json. The config is plain JSON and can't read files, so this file does it, on each run: a deleted CSS
// file ends its names.

const SRC = join(import.meta.dirname, 'src')
const LIST = join(import.meta.dirname, 'old-class-names.json')

/** The classes in a CSS text's selectors: not in comments, strings, at-rules, or values. */
function classesIn(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, ' ')
  const selectors = [...bare.matchAll(/([^{};]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith('@'))
  return selectors.flatMap((s) => [...s.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]))
}

function listedNames() {
  let names
  try {
    names = JSON.parse(readFileSync(LIST, 'utf8'))
  } catch (e) {
    throw new Error(`old-class-names.json: ${e.message}`, { cause: e })
  }
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw new Error('old-class-names.json: must be a list of names')
  return names
}

const cssFiles = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'))
const known = new Set([...cssFiles.flatMap((f) => classesIn(readFileSync(join(SRC, f), 'utf8'))), ...listedNames()])
// The rule takes patterns, so each name becomes one that matches the whole name only.
const ignore = [...known].map((name) => `^${name.replace(/[^\w-]/g, '\\$&')}$`)

const unknown = tailwind.rules['no-unknown-classes']

export default {
  ...tailwind,
  rules: {
    ...tailwind.rules,
    'no-unknown-classes': {
      ...unknown,
      create: (context) => unknown.create(Object.create(context, { options: { value: [{ ...context.options[0], ignore }] } })),
    },
  },
}
