// For the theme's tests: the values in tokens.css, and the contrast math (WCAG 2.x).

import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

export type Tokens = Record<string, string>

/** The declarations of the block after `selector`, as written. */
function block(selector: string): Tokens {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no block in tokens.css: ${selector}`)
  const open = css.indexOf('{', at)
  const body = css.slice(open + 1, css.indexOf('}', open))
  return Object.fromEntries([...body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/gi)].map((m) => [m[1]!, m[2]!.trim()]))
}

export const ROOT = block(':root')
/** Dark by the theme pick, and dark by the system. */
export const DARK_PICK = block(':root[data-theme="dark"]')
export const DARK_SYSTEM = block(':root:not([data-theme="light"])')

export const THEMES: readonly (readonly ['light' | 'dark', Tokens])[] = [
  ['light', ROOT],
  ['dark', { ...ROOT, ...DARK_PICK }],
]

/** A token's value with each `var()` followed, as the browser computes it. */
export function valueOf(tokens: Tokens, name: string): string {
  const value = tokens[name]
  if (value === undefined) throw new Error(`no token ${name}`)
  return value.replace(/var\((--[a-z0-9-]+)\)/g, (_, next: string) => valueOf(tokens, next))
}

function rgb(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1]
  if (hex === undefined) throw new Error(`not a #rrggbb color: ${value}`)
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
}

function luminance(value: string): number {
  const [r, g, b] = rgb(value).map((v) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** `a` at `alpha` over `b`, as hex. */
export function over(a: string, alpha: number, b: string): string {
  const [x, y] = [rgb(a), rgb(b)]
  return '#' + x.map((v, i) => Math.round(v * alpha + y[i]! * (1 - alpha)).toString(16).padStart(2, '0')).join('')
}
