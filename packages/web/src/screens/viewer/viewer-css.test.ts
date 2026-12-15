import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, 'viewer.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = readFileSync(join(here, '../../theme/tokens.css'), 'utf8')

type Rule = { selectors: string[]; body: string; media?: string }

/** Flat list of style rules; a rule inside `@media` carries its condition. */
function rules(text: string, media?: string): Rule[] {
  const out: Rule[] = []
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) break
    const prelude = text.slice(i, open).trim()
    let depth = 0
    let close = open
    for (; close < text.length; close++) {
      if (text[close] === '{') depth++
      else if (text[close] === '}' && --depth === 0) break
    }
    const body = text.slice(open + 1, close)
    if (prelude.startsWith('@media')) out.push(...rules(body, prelude.replace(/^@media\s*/, '').trim()))
    else out.push({ selectors: prelude.split(',').map((s) => s.trim()), body, ...(media === undefined ? {} : { media }) })
    i = close + 1
  }
  return out
}

function decls(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of body.matchAll(/([a-z-]+)\s*:\s*([^;}]+)/gi)) out[m[1]!.toLowerCase()] = m[2]!.trim()
  return out
}

const all = rules(css)
/** The declarations every rule for `selector` sets, in order, for the given media (none: the wide layout). */
const style = (selector: string, media?: string) =>
  Object.assign({}, ...all.filter((r) => r.selectors.includes(selector) && r.media === media).map((r) => decls(r.body))) as Record<string, string>
const NARROW = '(max-width: 820px)'

describe('layout', () => {
  it('the screen loads its CSS', () => {
    expect(readFileSync(join(here, 'ViewerScreen.tsx'), 'utf8')).toContain("import './viewer.css'")
  })

  it('the rail is 200 px beside the frame, and the frame column takes the rest without pushing the page sideways', () => {
    expect(style('.viewer-body')).toMatchObject({ display: 'flex' })
    expect(style('.viewer-body')['flex-direction'] ?? 'row').toBe('row')
    expect(style('.viewer-rail')).toMatchObject({ width: '200px', flex: 'none' })
    expect(style('.viewer-main')).toMatchObject({ 'min-width': '0' })
    expect(style('.viewer-frame')).toMatchObject({ width: '100%' })
  })

  it("the rail's open row has the --hover fill; rows cut long names with an ellipsis", () => {
    expect(style('.viewer-rail a[aria-current="page"]')).toMatchObject({ background: 'var(--hover)' })
    expect(style('.viewer-rail a')).toMatchObject({ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' })
  })

  it('at ≤ 820 px the rail stacks above the frame', () => {
    expect(all.some((r) => r.media === NARROW)).toBe(true)
    expect(style('.viewer-body', NARROW)).toMatchObject({ 'flex-direction': 'column' })
    expect(style('.viewer-rail', NARROW)).toMatchObject({ width: 'auto' })
    // The frame keeps a reading height when the page scrolls instead.
    expect(style('.viewer-frame', NARROW)['min-height']).toBeDefined()
  })

  it('uses only theme tokens: no raw colors, and every var() is a token', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).not.toMatch(/\b(rgb|rgba|hsl|hsla|oklch)\(/i)
    for (const r of all) {
      for (const [prop, value] of Object.entries(decls(r.body))) {
        if (/color|background|border|outline|fill|stroke/.test(prop)) expect(value, `${r.selectors.join(', ')} ${prop}`).not.toMatch(/\b(white|black|red|blue|gray|grey)\b/i)
        if (prop === 'font-size') expect(value, `${r.selectors.join(', ')} font-size`).toMatch(/^var\(--size-[a-z]+\)$/)
      }
    }
    const used = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!)
    expect(used.length).toBeGreaterThan(0)
    for (const name of used) expect(tokens, name).toContain(`${name}:`)
  })

  it('gaps, padding, and margins are multiples of 4 px', () => {
    for (const r of all) {
      for (const [prop, value] of Object.entries(decls(r.body))) {
        if (!/^(gap|padding|margin)/.test(prop)) continue
        for (const px of value.matchAll(/(\d+)px/g)) expect(Number(px[1]) % 4, `${r.selectors.join(', ')} ${prop}: ${value}`).toBe(0)
      }
    }
  })
})
