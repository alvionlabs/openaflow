import type { Plugin } from 'vite'

// Puts each plain CSS file in its cascade layer (the full order is in src/theme/index.css). A CSS import in a component
// can't name a layer, so this plugin wraps the file's text.
//
// `old`: the CSS from before the move to shadcn, above Tailwind's reset and below its classes. A new CSS file under
// src/ goes here too, unless it is listed in NO_LAYER.
// `plain`: the CSS that stays, for what a class can't express. These are the files in src/theme/plain/, and xterm's own
// CSS: with no layer, it would beat every class. It is above `old`, and also below the classes.

const SRC_CSS = /\/packages\/web\/src\/(.+\.css)$/
const XTERM_CSS = /\/node_modules\/@xterm\/xterm\/css\/xterm\.css$/
const PLAIN_FOLDER = 'theme/plain/'
const NO_LAYER = new Set(['theme/index.css', 'theme/tokens.css', 'theme/fonts.css'])

/** `id` is Vite's module ID: a path, with a query in some cases. `?raw` and `?url` give JavaScript, not CSS. */
export function layerOf(id: string): 'old' | 'plain' | undefined {
  const [path = '', query = ''] = id.replaceAll('\\', '/').split('?')
  if (/(^|&)(raw|url)\b/.test(query)) return undefined
  if (XTERM_CSS.test(path)) return 'plain'
  const file = SRC_CSS.exec(path)?.[1]
  if (file === undefined || NO_LAYER.has(file)) return undefined
  return file.startsWith(PLAIN_FOLDER) ? 'plain' : 'old'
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
