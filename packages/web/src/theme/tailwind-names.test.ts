import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'tailwindcss'
import { beforeAll, describe, expect, it } from 'vitest'
import { THEMES, valueOf } from './token-values.ts'

// What Tailwind makes of our theme: index.css goes through the real compiler, with only the class names we ask for.

const here = dirname(fileURLToPath(import.meta.url))
const packages = createRequire(import.meta.url)
const PACKAGE_CSS: Record<string, string> = { tailwindcss: 'tailwindcss/index.css', 'tw-animate-css': 'tw-animate-css' }

async function loadStylesheet(id: string, base: string) {
  const file = id.startsWith('.') ? join(base, id) : packages.resolve(PACKAGE_CSS[id] ?? id)
  return { path: file, base: dirname(file), content: readFileSync(file, 'utf8') }
}

/** Each class and its one declaration, from the sprint's color table: the value in light, then in dark. */
const COLORS: [name: string, declaration: string, light: string, dark: string][] = [
  ['bg-raised', 'background-color: var(--secondary)', '#ebebeb', '#1a1a1a'],
  ['bg-hover', 'background-color: var(--accent)', '#e8e8e8', '#202020'],
  ['text-faint', 'color: #737373', '#737373', '#737373'],
  ['border-line', 'border-color: var(--line)', '#d4d4d4', '#404040'],
  ['bg-blocked', 'background-color: var(--blocked)', '#d0262f', '#ff5f5f'],
  ['bg-needs-you', 'background-color: var(--needs-you)', '#b25d00', '#f5a623'],
  ['bg-running', 'background-color: var(--running)', '#0068d6', '#52a8ff'],
  ['bg-ready', 'background-color: var(--ready)', '#1a8a45', '#3ecf72'],
  ['bg-idle', 'background-color: var(--idle)', '#7d7d7d', '#8f8f8f'],
]

let css = ''

/** The text between the braces that follow `head`, or '' when `head` is not in the CSS. */
function body(head: string): string {
  const at = css.indexOf(`${head} {`)
  if (at < 0) return ''
  const open = css.indexOf('{', at)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i).replace(/\s+/g, ' ').trim()
  }
  return ''
}

beforeAll(async () => {
  const theme = await compile(readFileSync(join(here, 'index.css'), 'utf8'), { base: here, loadStylesheet })
  css = theme.build([...COLORS.map(([name]) => name), '@card-row/card:flex-row', 'animate-breathe'])
})

describe('tailwind names', () => {
  it('our color names', () => {
    // A whole match: an old name in a value, such as var(--raised), fails here.
    expect(COLORS.map(([name]) => [name, body(`.${name}`)])).toEqual(COLORS.map(([name, declaration]) => [name, `${declaration};`]))
    for (const [i, [theme, tokens]] of THEMES.entries()) {
      for (const [name, declaration, ...values] of COLORS) {
        const value = declaration.slice(declaration.indexOf(': ') + 2)
        expect(valueOf({ ...tokens, value }, 'value'), `${theme}: ${name}`).toBe(values[i])
      }
    }
  })

  it('container size and animation', () => {
    // 11.875rem is 190 px, and the query holds at that width: a card of 189 px stacks.
    expect(body('@container card (width >= 11.875rem)')).toBe('.\\@card-row\\/card\\:flex-row { flex-direction: row; }')
    expect(body('.animate-breathe')).toBe('animation: breathe 2s ease-in-out infinite;')
    expect(body('@keyframes breathe')).toBe('0%, 100% { opacity: 1; } 50% { opacity: 0.45; }')
  })

  it('base rules', () => {
    // The compiled CSS is the same with @apply, so this reads the source, without its comments.
    expect(readFileSync(join(here, 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('@apply')
    // Tailwind adds the plain --ring for a browser with no color-mix().
    const half = 'outline-color: color-mix(in oklab, var(--ring) 50%, transparent);'
    expect(body('  *')).toBe(`border-color: var(--border); outline-color: var(--ring); @supports (color: color-mix(in lab, red, red)) { ${half} }`)
    expect(body('  html')).toBe('font-family: var(--font);')
    expect(body('  body')).toBe('background-color: var(--background); color: var(--foreground);')
  })
})
