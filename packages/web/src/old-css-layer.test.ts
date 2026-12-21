import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { inOldLayer, oldCssLayer } from '../old-css-layer.ts'

// Vite's IDs use forward slashes on every OS, and a pnpm package resolves to its folder in the store.
const src = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/')
const store = `${src.replace(/packages\/web\/src\/$/, '')}node_modules/.pnpm`

const OLD = [
  `${src}theme/base.css`,
  `${src}components/modal.css`,
  `${src}screens/runs/shared.css`,
  `${src}screens/runs/terminal/terminal.css`,
  `${store}/@xterm+xterm@6.0.0/node_modules/@xterm/xterm/css/xterm.css`,
]
const NOT_OLD = [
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
]

describe('old CSS layer', () => {
  it('which files are layered', () => {
    for (const id of OLD) expect(inOldLayer(id), id).toBe(true)
    for (const id of NOT_OLD) expect(inOldLayer(id), id).toBe(false)
    // The dev server's own queries, and a Windows path as Node writes it.
    expect(inOldLayer(`${src}components/modal.css?t=1766000000000`)).toBe(true)
    expect(inOldLayer(`${src}components/modal.css?direct`)).toBe(true)
    expect(inOldLayer('E:\\openaflow\\packages\\web\\src\\components\\modal.css')).toBe(true)
  })

  it('wraps an old file in the layer, on the same lines, and leaves any other file alone', () => {
    const { transform } = oldCssLayer()
    const css = '/* a */\na {\n  color: red;\n}\n'
    const out = transform(css, `${src}components/modal.css`)?.code ?? ''
    expect(out).toMatch(/^@layer old \{/)
    expect(out.trimEnd().endsWith('}')).toBe(true)
    expect(out).toContain(css)
    expect(out.split('\n').indexOf('  color: red;')).toBe(css.split('\n').indexOf('  color: red;'))
    expect(transform(css, `${src}theme/tokens.css`)).toBeNull()
  })
})
