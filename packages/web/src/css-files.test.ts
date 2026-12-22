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
