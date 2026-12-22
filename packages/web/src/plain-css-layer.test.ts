import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { layerOf, plainCssLayer } from '../plain-css-layer.ts'

// Vite's IDs use forward slashes on every OS, and a pnpm package resolves to its folder in the store.
const src = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/')
const store = `${src.replace(/packages\/web\/src\/$/, '')}node_modules/.pnpm`

const OLD = [
  `${src}theme/base.css`,
  `${src}components/modal.css`,
  `${src}screens/runs/shared.css`,
  `${src}screens/runs/terminal/terminal.css`,
  // Only the folder theme/plain/ counts, not the word.
  `${src}theme/plain.css`,
  `${src}screens/plain/list.css`,
]
const PLAIN = [
  `${src}theme/plain/connectors.css`,
  `${store}/@xterm+xterm@6.0.0/node_modules/@xterm/xterm/css/xterm.css`,
]
const NO_LAYER = [
  `${src}theme/tokens.css`,
  `${src}theme/fonts.css`,
  `${src}theme/index.css`,
  `${store}/tw-animate-css@1.5.0/node_modules/tw-animate-css/dist/tw-animate.css`,
  `${store}/tailwindcss@4.3.5/node_modules/tailwindcss/index.css`,
  // Not CSS, or CSS read as text.
  `${src}main.tsx`,
  `${src}components/modal.css.ts`,
  `${src}components/modal.css?raw`,
  `${src}components/modal.css?url`,
  `${src}theme/plain/connectors.css?raw`,
  `${src}theme/plain/connectors.css?url`,
]

describe('CSS layers', () => {
  it('which files are layered', () => {
    const cases = [...OLD.map((id) => [id, 'old'] as const), ...PLAIN.map((id) => [id, 'plain'] as const), ...NO_LAYER.map((id) => [id, undefined] as const)]
    for (const [id, layer] of cases) {
      expect(layerOf(id), id).toBe(layer)
      // A Windows path as Node writes it.
      expect(layerOf(id.replaceAll('/', '\\')), id).toBe(layer)
      // The dev server's own queries.
      if (!id.includes('?')) for (const query of ['?t=1766000000000', '?direct']) expect(layerOf(id + query), id + query).toBe(layer)
    }
  })

  it('wraps a file in its layer, on the same lines, and leaves any other file alone', () => {
    const { transform } = plainCssLayer()
    const css = '/* a */\na {\n  color: red;\n}\n'
    for (const [id, layer] of [[OLD[1]!, 'old'], [PLAIN[0]!, 'plain'], [PLAIN[1]!, 'plain']] as const) {
      const out = transform(css, id)?.code ?? ''
      expect(out, id).toMatch(new RegExp(`^@layer ${layer} \\{`))
      expect(out.trimEnd().endsWith('}'), id).toBe(true)
      expect(out, id).toContain(css)
      expect(out.split('\n').indexOf('  color: red;'), id).toBe(css.split('\n').indexOf('  color: red;'))
    }
    expect(transform(css, `${src}theme/tokens.css`)).toBeNull()
  })

  it('the theme orders the layers: plain above old, and both below the classes', () => {
    // A layer that this line does not name would land above every class.
    const css = readFileSync(new URL('./theme/index.css', import.meta.url), 'utf8')
    expect(/^@layer ([\w, ]+);/m.exec(css)?.[1]).toBe('theme, base, old, plain, components, utilities')
  })
})
