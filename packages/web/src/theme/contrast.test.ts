import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DARK_PICK, DARK_SYSTEM, ROOT, THEMES, contrast, valueOf } from './token-values.ts'

// The stock shadcn `neutral` theme, our five status colors, and the old names that the old CSS still reads:
// [light, dark]. Each old name goes with the last rule that reads it.
const PALETTE: Record<string, [string, string]> = {
  '--background': ['#ffffff', '#0a0a0a'],
  '--foreground': ['#0a0a0a', '#fafafa'],
  '--card': ['#ffffff', '#171717'],
  '--card-foreground': ['#0a0a0a', '#fafafa'],
  '--popover': ['#ffffff', '#171717'],
  '--popover-foreground': ['#0a0a0a', '#fafafa'],
  '--primary': ['#171717', '#e5e5e5'],
  '--primary-foreground': ['#fafafa', '#171717'],
  '--secondary': ['#f5f5f5', '#262626'],
  '--secondary-foreground': ['#171717', '#fafafa'],
  '--muted': ['#f5f5f5', '#262626'],
  '--muted-foreground': ['#737373', '#a1a1a1'],
  '--accent': ['#f5f5f5', '#262626'],
  '--accent-foreground': ['#171717', '#fafafa'],
  '--destructive': ['#e7000b', '#ff6467'],
  '--border': ['#e5e5e5', 'rgb(255 255 255 / 10%)'],
  '--input': ['#e5e5e5', 'rgb(255 255 255 / 15%)'],
  '--ring': ['#a1a1a1', '#737373'],

  '--blocked': ['#d0262f', '#ff5f5f'],
  '--needs-you': ['#b25d00', '#f5a623'],
  '--running': ['#0068d6', '#52a8ff'],
  '--ready': ['#1a8a45', '#3ecf72'],
  '--idle': ['#7d7d7d', '#8f8f8f'],

  '--bg': ['#ffffff', '#0a0a0a'],
  '--fg': ['#0a0a0a', '#fafafa'],
  '--surface': ['#ffffff', '#171717'],
  '--hover': ['#f5f5f5', '#262626'],
  '--border-strong': ['#d4d4d4', '#404040'],
  '--focus': ['#171717', '#e5e5e5'],
  '--faint': ['#737373', '#737373'],
}

const TEXT: [text: string, ground: string][] = [
  ...['--background', '--card', '--popover', '--muted', '--accent'].map((g): [string, string] => ['--foreground', g]),
  ...['--background', '--card', '--popover'].map((g): [string, string] => ['--muted-foreground', g]),
  ['--primary-foreground', '--primary'],
  ['--destructive', '--background'],
  ['--destructive', '--card'],
]

describe('theme', () => {
  it('palette', () => {
    for (const [i, [theme, tokens]] of THEMES.entries()) {
      const want = Object.fromEntries(Object.entries(PALETTE).map(([name, pair]) => [name, pair[i]]))
      const got = Object.fromEntries(Object.keys(PALETTE).map((name) => [name, valueOf(tokens, name)]))
      expect(got, theme).toEqual(want)
    }
    // Only these colors: an old name goes with the last rule that reads it. Fonts, sizes, and corners are not colors.
    const notColor = /^(color-scheme|--font|--mono|--size-|--radius)/
    for (const [theme, tokens] of [['light', ROOT], ['dark pick', DARK_PICK], ['dark system', DARK_SYSTEM]] as const) {
      expect(Object.keys(tokens).filter((name) => !notColor.test(name)).sort(), theme).toEqual(Object.keys(PALETTE).filter((name) => theme === 'light' || tokens[name] !== undefined).sort())
    }
    expect(DARK_SYSTEM).toEqual(DARK_PICK)
    expect([ROOT['color-scheme'], DARK_PICK['color-scheme']]).toEqual(['light', 'dark'])
    // Scripts read these outside the CSS, so each is a plain hex value where it is written.
    for (const tokens of [ROOT, DARK_PICK]) {
      for (const name of ['--needs-you', '--surface', '--fg', '--focus', '--border-strong']) expect(tokens[name], name).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('text contrast', () => {
    for (const [theme, tokens] of THEMES) {
      const v = (name: string) => valueOf(tokens, name)
      for (const [text, ground] of TEXT) expect(contrast(v(text), v(ground)), `${theme}: ${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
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
