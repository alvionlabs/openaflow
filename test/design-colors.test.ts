import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { THEMES, valueOf } from '../packages/web/src/theme/token-values.ts'

// Here and not in the web package: a package's test may not read a file of the repo's root.
test('DESIGN.md has the colors of the theme', () => {
  const text = readFileSync(new URL('../DESIGN.md', import.meta.url), 'utf8')
  for (const [theme, tokens] of THEMES) {
    const group = new RegExp(`^  ${theme}:\\r?\\n((?:    .+\\r?\\n)+)`, 'm').exec(text)?.[1] ?? ''
    const said = Object.fromEntries([...group.matchAll(/^ {4}([a-z-]+): "(#[0-9a-f]{6})"/gm)].map((m) => [`--${m[1]}`, m[2]]))
    expect(Object.keys(said).length, theme).toBeGreaterThan(10)
    expect(said, theme).toEqual(Object.fromEntries(Object.keys(said).map((name) => [name, valueOf(tokens, name)])))
  }
})
