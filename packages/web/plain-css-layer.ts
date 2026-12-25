import type { Plugin } from 'vite'

// Puts plain CSS in the cascade layer `plain` (the full order is in src/theme/index.css), below Tailwind's classes. A
// CSS import in a component can't name a layer, so this plugin wraps the file's text. With no layer, a file would beat
// every class.
//
// It takes xterm's own CSS, React Flow's (whose own layer, `xyflow`, then sits inside `plain`: alone, it would land above
// every class), and every CSS file under src/, except the three theme files. Our own belong in
// src/theme/plain/, and css-files.test.ts fails on one anywhere else.

const SRC_CSS = /\/packages\/web\/src\/(.+\.css)$/
const XTERM_CSS = /\/node_modules\/@xterm\/xterm\/css\/xterm\.css$/
const REACT_FLOW_CSS = /\/node_modules\/@xyflow\/react\/dist\/base\.css$/
const NO_LAYER = new Set(['theme/index.css', 'theme/tokens.css', 'theme/fonts.css'])

/** `id` is Vite's module ID: a path, with a query in some cases. `?raw` and `?url` give JavaScript, not CSS. */
export function layerOf(id: string): 'plain' | undefined {
  const [path = '', query = ''] = id.replaceAll('\\', '/').split('?')
  if (/(^|&)(raw|url)\b/.test(query)) return undefined
  if (XTERM_CSS.test(path) || REACT_FLOW_CSS.test(path)) return 'plain'
  const file = SRC_CSS.exec(path)?.[1]
  return file === undefined || NO_LAYER.has(file) ? undefined : 'plain'
}

/** `pre`, so it runs before Vite turns the CSS into a module. The wrapper adds no line, so line numbers stay. */
export function plainCssLayer() {
  return {
    name: 'plain-css-layer',
    enforce: 'pre',
    transform: (code: string, id: string) => {
      const layer = layerOf(id)
      return layer === undefined ? null : { code: `@layer ${layer} {${code}\n}`, map: null }
    },
  } satisfies Plugin
}
