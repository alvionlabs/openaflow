import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DARK_PICK, DARK_SYSTEM, ROOT, THEMES, contrast, over, valueOf } from './token-values.ts'

// The Calm black palette (plan shadcn-look, sprint shadcn-look §2), our own line color, and our five status colors:
// [light, dark].
const PALETTE: Record<string, [string, string]> = {
  '--background': ['#ffffff', '#000000'],
  '--foreground': ['#171717', '#ededed'],
  '--card': ['#f5f5f5', '#0f0f0f'],
  '--card-foreground': ['#171717', '#ededed'],
  '--popover': ['#f5f5f5', '#0f0f0f'],
  '--popover-foreground': ['#171717', '#ededed'],
  '--primary': ['#171717', '#ededed'],
  '--primary-foreground': ['#ffffff', '#0a0a0a'],
  '--secondary': ['#ebebeb', '#1a1a1a'],
  '--secondary-foreground': ['#171717', '#ededed'],
  '--muted': ['#ebebeb', '#1a1a1a'],
  '--muted-foreground': ['#636363', '#a1a1a1'],
  '--accent': ['#e8e8e8', '#202020'],
  '--accent-foreground': ['#171717', '#ededed'],
  '--destructive': ['#c10007', '#ff6467'],
  '--destructive-solid': ['#d0262f', '#d0262f'],
  '--border': ['#e2e2e2', '#262626'],
  '--input': ['#e2e2e2', '#262626'],
  '--ring': ['#0068d6', '#52a8ff'],
  '--line': ['#d4d4d4', '#404040'],

  '--blocked': ['#d0262f', '#ff5f5f'],
  '--needs-you': ['#b25d00', '#f5a623'],
  '--running': ['#0068d6', '#52a8ff'],
  '--ready': ['#1a8a45', '#3ecf72'],
  '--idle': ['#7d7d7d', '#8f8f8f'],
}

const GROUNDS = ['--background', '--card', '--popover', '--muted', '--accent']

// [text, ground]: a token name, or a plain #rrggbb. The focused red menu item's ground is the red tint on the menu
// panel: 10% in light, 20% in dark (DropdownMenu.tsx).
const TEXT = (theme: 'light' | 'dark', v: (name: string) => string): [text: string, ground: string][] => [
  ...GROUNDS.map((g): [string, string] => ['--foreground', g]),
  ...GROUNDS.map((g): [string, string] => ['--muted-foreground', g]),
  // The number on a stack of cards.
  ['--foreground', '--border'],
  ['--primary-foreground', '--primary'],
  ...['--background', '--card', '--popover', '--accent'].map((g): [string, string] => ['--destructive', g]),
  ['#ffffff', '--destructive-solid'],
  // A link's hover color, on the page and on the fill.
  ['--ring', '--background'],
  ['--ring', '--card'],
  ['--destructive', over(v('--destructive'), theme === 'light' ? 0.1 : 0.2, v('--popover'))],
]

describe('theme', () => {
  it('palette', () => {
    for (const [i, [theme, tokens]] of THEMES.entries()) {
      const want = Object.fromEntries(Object.entries(PALETTE).map(([name, pair]) => [name, pair[i]]))
      const got = Object.fromEntries(Object.keys(PALETTE).map((name) => [name, tokens[name] === undefined ? undefined : valueOf(tokens, name)]))
      expect(got, theme).toEqual(want)
    }
    // Only these colors. The fonts and the corner size are not colors.
    const notColor = /^(color-scheme|--font|--mono|--radius)$/
    for (const [theme, tokens] of [['light', ROOT], ['dark pick', DARK_PICK], ['dark system', DARK_SYSTEM]] as const) {
      expect(Object.keys(tokens).filter((name) => !notColor.test(name)).sort(), theme).toEqual(Object.keys(PALETTE).filter((name) => theme === 'light' || tokens[name] !== undefined).sort())
    }
    expect(DARK_SYSTEM).toEqual(DARK_PICK)
    expect([ROOT['color-scheme'], DARK_PICK['color-scheme']]).toEqual(['light', 'dark'])
    // Scripts read these outside the CSS, so each is a plain hex value where it is written.
    for (const tokens of [ROOT, DARK_PICK]) {
      for (const name of ['--needs-you', '--card', '--foreground', '--ring', '--line']) expect(tokens[name], name).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('DESIGN.md has the values of the theme', () => {
    const text = readFileSync(new URL('../../../../DESIGN.md', import.meta.url), 'utf8')
    for (const [theme, tokens] of THEMES) {
      const group = new RegExp(`^  ${theme}:\\r?\\n((?:    .+\\r?\\n)+)`, 'm').exec(text)?.[1] ?? ''
      const said = Object.fromEntries([...group.matchAll(/^ {4}([a-z-]+): "(#[0-9a-f]{6})"/gm)].map((m) => [`--${m[1]}`, m[2]]))
      expect(Object.keys(said).length, theme).toBeGreaterThan(10)
      expect(said, theme).toEqual(Object.fromEntries(Object.keys(said).map((name) => [name, valueOf(tokens, name)])))
    }
  })

  it('has a reader for each name', () => {
    // A name that nothing reads goes. index.css reads most of them for Tailwind; terminal-theme.ts reads by name.
    const readers = ['./index.css', './terminal-theme.ts'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join()
    const names = Object.keys(ROOT).filter((name) => name.startsWith('--'))
    expect(names.length).toBeGreaterThan(20)
    expect(names.filter((name) => !readers.includes(`var(${name})`) && !readers.includes(`'${name}'`))).toEqual([])
  })

  it('text contrast', () => {
    for (const [theme, tokens] of THEMES) {
      const v = (name: string) => (name.startsWith('#') ? name : valueOf(tokens, name))
      for (const [text, ground] of TEXT(theme, v)) expect(contrast(v(text), v(ground)), `${theme}: ${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the focus ring and the blue of what runs stand out', () => {
    // A ring, a sign, or an arrow is not text: WCAG asks 3:1 against what it sits on, the page or a fill.
    for (const [theme, tokens] of THEMES) {
      for (const ground of ['--background', '--card']) {
        for (const color of ['--ring', '--running']) expect(contrast(valueOf(tokens, color), valueOf(tokens, ground)), `${theme}: ${color} on ${ground}`).toBeGreaterThanOrEqual(3)
      }
    }
  })
})

describe('theme variants', () => {
  it('the stock Tabs reads its orientation through the theme', () => {
    const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
    const tabs = readFileSync(new URL('../components/ui/Tabs.tsx', import.meta.url), 'utf8')
    // shadcn's own CSS maps these short names to Base UI's `data-orientation`; Tailwind alone would read them as
    // `[data-horizontal]`, which nothing sets, so the stock class strings need them here.
    for (const way of ['horizontal', 'vertical']) {
      expect(tabs, way).toMatch(new RegExp(`\\bdata-${way}[:/]`))
      expect(css, way).toMatch(new RegExp(`@custom-variant data-${way} \\{\\s*&:where\\(\\[data-orientation='${way}'\\]\\)`))
    }
  })
})
