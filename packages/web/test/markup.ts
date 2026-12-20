// Reads string renders (`renderToStaticMarkup`) by what a part is, not by its exact class text or attribute order.
// While sprint shadcn-controls runs, each reader takes the old markup and the new one, so a screen can move to the new
// parts without breaking another screen's tests. Slice Z1 removes the old half.

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e]!)
const words = (html: string) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

export type Element = { tag: string; attrs: Record<string, string>; html: string; text: string }

/** Every `tag` element in order: its attributes, the markup inside it, and its words. Not for a tag nested in itself. */
export function elementsIn(html: string, tag: string): Element[] {
  // React escapes `>` in an attribute, so the first one ends the tag.
  return [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => ({
    tag,
    attrs: Object.fromEntries([...m[1]!.matchAll(/([^\s=]+)="([^"]*)"/g)].map((a) => [a[1]!, decode(a[2]!)])),
    html: m[2]!,
    text: words(m[2]!),
  }))
}

const classesOf = (e: Element) => (e.attrs['class'] ?? '').split(/\s+/)

/** Every button, with its name: its `aria-label`, else its words. */
export const buttonsIn = (html: string) => elementsIn(html, 'button').map((b) => ({ ...b, name: b.attrs['aria-label'] ?? b.text }))

export type TabMarkup = { label: string; open: boolean; html: string }

/** Each tab in order: its label, whether it is open, and the markup inside it. Old: `.tab` with `aria-expanded`. New: `role="tab"` with `aria-selected`. */
export function tabsIn(html: string): TabMarkup[] {
  return elementsIn(html, 'button').flatMap((b) => {
    if (b.attrs['role'] === 'tab') return [{ label: b.text, open: b.attrs['aria-selected'] === 'true', html: b.html }]
    if (classesOf(b).includes('tab')) return [{ label: b.text, open: b.attrs['aria-expanded'] === 'true', html: b.html }]
    return []
  })
}

/**
 * The names of the primary buttons, and links drawn as one, in order. Old: `.btn.primary`. New: the stock Button's default
 * variant, known by its `bg-primary` class; no other variant has that class.
 */
export function primaryIn(html: string): string[] {
  const all = /<(button|a)\b/g
  const found: string[] = []
  for (const m of html.matchAll(all)) {
    const e = elementsIn(html.slice(m.index), m[1]!)[0]
    if (!e) continue
    const classes = classesOf(e)
    if (classes.includes('bg-primary') || (classes.includes('btn') && classes.includes('primary'))) found.push(e.attrs['aria-label'] ?? e.text)
  }
  return found
}
