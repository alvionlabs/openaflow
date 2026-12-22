// Reads string renders (`renderToStaticMarkup`) by what a part is, not by its exact class text or attribute order.

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e]!)
const words = (html: string) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

export type Element = { tag: string; attrs: Record<string, string>; html: string; text: string }

const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/

/** Every element in the page's order: its attributes, the markup inside it, and its words. */
function allIn(html: string): Element[] {
  const found: Element[] = []
  const open: { e: Element; from: number }[] = []
  // React escapes `>` in an attribute, so the first one ends the tag.
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [whole, slash, tag = '', rest = ''] = m
    if (!slash) {
      const attrs = Object.fromEntries([...rest.matchAll(/([^\s=]+)="([^"]*)"/g)].map((a) => [a[1]!, decode(a[2]!)]))
      const e: Element = { tag, attrs, html: '', text: '' }
      found.push(e)
      if (!VOID.test(tag) && !rest.endsWith('/')) open.push({ e, from: m.index + whole.length })
      continue
    }
    const at = open.findLastIndex((o) => o.e.tag === tag)
    if (at < 0) continue
    const { e, from } = open[at]!
    e.html = html.slice(from, m.index)
    e.text = words(e.html)
    open.length = at
  }
  return found
}

/** Every `tag` element. */
export const elementsIn = (html: string, tag: string): Element[] => allIn(html).filter((e) => e.tag === tag)

/** Every part with this `data-slot`. */
export const partsIn = (html: string, slot: string): Element[] => allIn(html).filter((e) => e.attrs['data-slot'] === slot)

/** The one part with this `data-slot`; any other number of them fails. */
export function partIn(html: string, slot: string): Element {
  const parts = partsIn(html, slot)
  if (parts.length !== 1) throw new Error(`expected one data-slot="${slot}", found ${parts.length}`)
  return parts[0]!
}

/** Every dot and word: its word (empty for the dot alone) and its `data-tone`. */
export const statusesIn = (html: string) => partsIn(html, 'status').map((e) => ({ word: e.text, tone: e.attrs['data-tone'] }))

const classesOf = (e: Element) => (e.attrs['class'] ?? '').split(/\s+/)

/** Every button, with its name: its `aria-label`, else its words. */
export const buttonsIn = (html: string) => elementsIn(html, 'button').map((b) => ({ ...b, name: b.attrs['aria-label'] ?? b.text }))

export type TabMarkup = { label: string; open: boolean; html: string }

/** Each tab (`role="tab"`) in order: its label, whether it is open (`aria-selected`), and the markup inside it. */
export function tabsIn(html: string): TabMarkup[] {
  return elementsIn(html, 'button').flatMap((b) => (b.attrs['role'] === 'tab' ? [{ label: b.text, open: b.attrs['aria-selected'] === 'true', html: b.html }] : []))
}

/**
 * The names of the primary buttons, and links drawn as one, in order: the stock Button's default variant, known by its
 * `bg-primary` class; no other variant has that class.
 */
export function primaryIn(html: string): string[] {
  return allIn(html).flatMap((e) => (/^(?:button|a)$/.test(e.tag) && classesOf(e).includes('bg-primary') ? [e.attrs['aria-label'] ?? e.text] : []))
}
