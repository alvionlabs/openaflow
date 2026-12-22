import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The screens are Tailwind classes in their markup. Plain CSS stays only for what a class can't express, and it sits in
// theme/plain/ (see plain-css-layer.ts for its layer). These checks read the source, so they also cover a file that no
// screen imports.

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url))
const SKIP = new Set(['node_modules', 'dist', 'release'])
const TEXT_FILE = /\.(css|html|json|md|svg|ya?ml|[cm]?[jt]sx?)$/

/** Every text file under `folder` of packages/, at any depth, as a path from packages/ with `/`. */
function filesIn(folder: string): string[] {
  return readdirSync(join(PACKAGES, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : filesIn(path)
    return TEXT_FILE.test(entry.name) ? [path] : []
  })
}

const read = (path: string) => readFileSync(join(PACKAGES, path), 'utf8')

describe('where CSS files may be', () => {
  it('has only the three theme files, and the connector lines and the terminal in theme/plain', () => {
    const css = filesIn('web/src').filter((path) => path.endsWith('.css'))
    expect(css.sort()).toEqual(['fonts.css', 'index.css', 'plain/connectors.css', 'plain/terminal.css', 'tokens.css'].map((file) => `web/src/theme/${file}`))
  })
})

describe('no old color name', () => {
  // Built from parts, so this file does not hold them. `hover`, `raised`, and `faint` live on as Tailwind names (bg-hover).
  const OLD = [...['bg', 'fg', 'surface', 'raised', 'hover', 'focus', 'faint', 'border-strong'], 'color-surface'].map((name) => `-${'-'}${name}`)
  const oldNames = (text: string) => OLD.filter((name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text))

  it('sees each name, and no longer name that starts or ends with one', () => {
    for (const name of OLD) expect(oldNames(`a { color: var(${name}) }`)).toEqual([name])
    expect(oldNames('bg-raised text-faint var(--color-hover) var(--background) --bg-x --focus-visible a--fg')).toEqual([])
  })

  it('no file of the web and desktop packages holds one', () => {
    const files = [...filesIn('web'), ...filesIn('desktop')]
    expect(files.length).toBeGreaterThan(200)
    expect(files.flatMap((path) => oldNames(read(path)).map((name) => `${path}: ${name}`))).toEqual([])
  })
})

describe('no viewport width query', () => {
  // Layouts follow named containers (@container/main), not the window. The stock parts in components/ui keep their own.
  const RULES: [what: string, found: RegExp][] = [
    ['@apply', /@apply\b/],
    // In CSS, in an `[@media(...)]:` class, and in a string for matchMedia. An unprefixed width needs its unit here, so
    // that `if (width > 0)` in code passes.
    ['a width query', /\(\s*(?:(?:min|max)-(?:device-)?width\s*:|(?:device-)?width\s*(?::|[<>]=?)[^)]*?(?:px|r?em)\b|[\d.]+(?:px|r?em)\s*[<>]=?\s*(?:device-)?width\b)/],
    // A container's variant starts with `@`, so it passes: `@sm/main:`, `@max-2xl/main:`.
    ['a viewport class', /(?<![\w@-])(?:not-)?(?:(?:min-|max-)?(?:sm|md|lg|xl|2xl)|(?:min|max)-\[[^\]\s]+\]):(?=[\w[!*@-])/],
  ]
  const faults = (path: string, text: string): string[] => {
    // A container query in CSS, and a comment, may name a width.
    const code = path.endsWith('.css') ? text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@container[^{]*/g, '') : text
    return RULES.filter(([what, found]) => found.test(code) && !(what === 'a viewport class' && path.startsWith('web/src/components/ui/'))).map(([what]) => what)
  }

  it('sees each kind', () => {
    const bad: [path: string, text: string, what: string][] = [
      ['a.css', '.a { @apply flex; }', '@apply'],
      ...['(max-width: 820px)', 'screen and (min-width:40rem)', '(width >= 40rem)', '(width<820px)', '(400px <= width <= 700px)', '(max-device-width: 1px)'].map((q): [string, string, string] => ['a.css', `@media ${q} { a { color: red } }`, 'a width query']),
      ['a.ts', "window.matchMedia('(max-width: 820px)')", 'a width query'],
      ['a.ts', 'const q = `(min-width: ${WIDE}px)`', 'a width query'],
      ['a.ts', 'matchMedia(`(width < ${WIDE}px)`)', 'a width query'],
      ['A.tsx', '<p className="[@media(min-width:600px)]:flex" />', 'a width query'],
      ...['sm:flex', 'p-2 md:hidden', 'max-lg:flex', 'hover:xl:flex', '2xl:p-2', 'min-[600px]:flex', 'max-[40rem]:flex', 'not-sm:flex', 'sm:-mt-2', 'md:[color:red]'].map((c): [string, string, string] => ['A.tsx', `<p className="${c}" />`, 'a viewport class']),
      ['web/src/components/ui/Button.tsx', "matchMedia('(max-width: 1px)')", 'a width query'],
    ]
    for (const [path, text, what] of bad) expect(faults(path, text), text).toEqual([what])
  })

  it('lets a container query, another media query, and the stock parts pass', () => {
    const good: [path: string, text: string][] = [
      ['a.css', '/* no @apply, no (max-width: 1px) */ @media (prefers-color-scheme: dark) { a { width: 2px } }'],
      ['a.css', '@media (prefers-reduced-motion: reduce) and (hover: hover) { a { max-width: 20px } }'],
      ['a.css', '@container main (width >= 42rem) { a { color: red } }'],
      ['a.ts', "matchMedia('(prefers-color-scheme: dark)')"],
      ['a.ts', 'if (width > 0) f((width: number) => width < 768, { sm: 1, md: "x" })'],
      ['A.tsx', '<p className="@container/main @sm/main:flex @max-2xl/main:p-2 @min-[40rem]:p-2 @2xl:flex data-[size=sm]:p-2 max-w-[72ch] motion-reduce:hidden hover:flex" />'],
      ['web/src/components/ui/Dialog.tsx', '<p className="sm:flex-row" />'],
    ]
    for (const [path, text] of good) expect(faults(path, text), text).toEqual([])
  })

  it('no source file of the web package has one', () => {
    const files = [...filesIn('web/src').filter((path) => !/\.test\.tsx?$/.test(path)), 'web/index.html']
    expect(files.length).toBeGreaterThan(80)
    expect(files.flatMap((path) => faults(path, read(path)).map((what) => `${path}: ${what}`))).toEqual([])
  })
})
