import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The moved screens are Tailwind classes in the markup. Plain CSS stays only for what a class can't express, and it
// sits in theme/plain/ (see old-css-layer.ts for its layer).

/** Every CSS file under a folder of src/, at any depth, as a path from that folder. */
const cssIn = (folder: string): string[] =>
  readdirSync(fileURLToPath(new URL(`./${folder}/`, import.meta.url)), { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.css'))
    .sort()

describe('where CSS files may be', () => {
  it('has none in the run screen', () => {
    expect(cssIn('screens/runs')).toEqual([])
  })

  it('has none in the shared components', () => {
    expect(cssIn('components')).toEqual([])
  })

  it('has only the connector lines and the terminal in theme/plain', () => {
    expect(cssIn('theme/plain')).toEqual(['connectors.css', 'terminal.css'])
  })
})
