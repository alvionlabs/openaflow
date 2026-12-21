import type { Plugin } from 'vite'

// The CSS from before the move to shadcn goes in the cascade layer `old`, above Tailwind's reset and below its
// classes (the full order is in src/theme/index.css). A CSS import in a component can't name a layer, so this plugin
// wraps the file's text. A new CSS file under src/ goes in `old` too, unless it is listed here.

const SRC_CSS = /\/packages\/web\/src\/(.+\.css)$/
/** xterm's own CSS: with no layer, it would beat terminal.css. */
const XTERM_CSS = /\/node_modules\/@xterm\/xterm\/css\/xterm\.css$/
const NOT_OLD = new Set(['theme/index.css', 'theme/tokens.css', 'theme/fonts.css'])

/** `id` is Vite's module ID: a path, with a query in some cases. `?raw` and `?url` give JavaScript, not CSS. */
export function inOldLayer(id: string): boolean {
  const [path = '', query = ''] = id.replaceAll('\\', '/').split('?')
  if (/(^|&)(raw|url)\b/.test(query)) return false
  if (XTERM_CSS.test(path)) return true
  const file = SRC_CSS.exec(path)?.[1]
  return file !== undefined && !NOT_OLD.has(file)
}

/** `pre`, so it runs before Vite turns the CSS into a module. The wrapper adds no line, so line numbers stay. */
export function oldCssLayer() {
  return {
    name: 'old-css-layer',
    enforce: 'pre',
    transform: (code: string, id: string) => (inOldLayer(id) ? { code: `@layer old {${code}\n}`, map: null } : null),
  } satisfies Plugin
}
