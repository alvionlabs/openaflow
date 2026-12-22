import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The screens are Tailwind classes in their markup. Plain CSS stays only for what a class can't express, and it sits in
// theme/plain/ (see plain-css-layer.ts for its layer).

const SRC = fileURLToPath(new URL('.', import.meta.url))

describe('where CSS files may be', () => {
  it('has only the three theme files, and the connector lines and the terminal in theme/plain', () => {
    const css = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => path.endsWith('.css'))
      .sort()
    expect(css).toEqual(['theme/fonts.css', 'theme/index.css', 'theme/plain/connectors.css', 'theme/plain/terminal.css', 'theme/tokens.css'])
  })
})
