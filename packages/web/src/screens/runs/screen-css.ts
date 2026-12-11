// For the CSS tests: screen 1's CSS files in the order the page loads them. Each part's rules sit beside its component,
// so a test of the screen's look reads all of them. The order follows the imports from RunsScreen.tsx, statement by
// statement, each module's own imports first: the order Vite joins CSS in, which decides the cascade.

import { readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '..', '..')

/** A side-effect import (`import './x.css'`), or a value import with `from`. Type-only imports load nothing. */
const IMPORT = /^import\s+'([^']+)'|^import(?!\s+type\b)\s[^']*?\sfrom\s+'([^']+)'/gm

/** The absolute paths of the CSS files under screens/runs/, in load order. */
export function screenCssFiles(): string[] {
  const seen = new Set<string>()
  const css: string[] = []
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const spec = m[1] ?? m[2]!
      if (!spec.startsWith('.')) continue
      const target = join(dirname(file), spec)
      if (!target.startsWith(web + sep)) continue
      if (target.endsWith('.css')) {
        if (target.startsWith(here + sep) && !css.includes(target)) css.push(target)
      } else if (/\.tsx?$/.test(target)) visit(target)
    }
  }
  visit(join(here, 'RunsScreen.tsx'))
  return css
}

/** Screen 1's CSS as one text, comments kept, in load order. */
export const screenCss = () => screenCssFiles().map((f) => readFileSync(f, 'utf8')).join('\n')
