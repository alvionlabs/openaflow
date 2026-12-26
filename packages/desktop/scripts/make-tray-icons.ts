// `pnpm --filter @openaflow/desktop icons` runs this and make-app-icon.ts. This one makes each version's tray icons, from
// that version's source picture (ICON_SOURCES).
// The output is committed. tray-assets.test.ts checks that this script gives those same bytes.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Channel } from '@openaflow/server/link'
import { PNG } from 'pngjs'
import { IDENTITIES } from '../src/app/shell-config.ts'
import { readSource, shrink } from './make-app-icon.ts'

const THIS_FILE = fileURLToPath(import.meta.url)
const pkg = join(dirname(THIS_FILE), '..')
const TOKENS = join(pkg, '..', 'web', 'src', 'theme', 'tokens.css')

/** Electron picks the file for the display's scale. 1.25 and 1.5 are common on Windows. */
export const TRAY_ICONS = [
  { name: 'tray.png', size: 16, dot: false },
  { name: 'tray@1.25x.png', size: 20, dot: false },
  { name: 'tray@1.5x.png', size: 24, dot: false },
  { name: 'tray@2x.png', size: 32, dot: false },
  { name: 'tray-dot.png', size: 16, dot: true },
  { name: 'tray-dot@1.25x.png', size: 20, dot: true },
  { name: 'tray-dot@1.5x.png', size: 24, dot: true },
  { name: 'tray-dot@2x.png', size: 32, dot: true },
]

/** The dot's size, as a part of the icon: its radius, and the clear ring that keeps it apart from the icon. */
const DOT_RADIUS = 0.22
const DOT_RING = 0.06

export function darkNeedsYou(css: string): string {
  const value = /\[data-theme="dark"\]\s*\{[^}]*--needs-you:\s*(#[0-9a-fA-F]{6})/.exec(css)?.[1]
  if (value === undefined) throw new Error('no dark --needs-you in tokens.css')
  return value.toLowerCase()
}

/** Hard edges, so each dot pixel is the token's exact color. */
function addDot(png: PNG, color: string): void {
  const size = png.width
  const radius = size * DOT_RADIUS
  const ring = radius + size * DOT_RING
  const center = size - radius
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center)
      if (distance > ring) continue
      const o = (y * size + x) * 4
      const inDot = distance <= radius
      png.data[o] = inDot ? r : 0
      png.data[o + 1] = inDot ? g : 0
      png.data[o + 2] = inDot ? b : 0
      png.data[o + 3] = inDot ? 255 : 0
    }
  }
}

export function renderTrayIcons(channel: Channel): Record<string, Buffer> {
  const source = readSource(channel)
  const color = darkNeedsYou(readFileSync(TOKENS, 'utf8'))
  const out: Record<string, Buffer> = {}
  for (const { name, size, dot } of TRAY_ICONS) {
    const png = new PNG({ width: size, height: size })
    shrink(source.data, size).copy(png.data)
    if (dot) addDot(png, color)
    // Stored, not compressed: zlib's output differs between Node versions, and these files are tiny.
    out[name] = PNG.sync.write(png, { deflateLevel: 0, filterType: 0, colorType: 6 })
  }
  return out
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === THIS_FILE) {
  for (const { channel, icons } of Object.values(IDENTITIES)) {
    const folder = join(pkg, icons)
    mkdirSync(folder, { recursive: true })
    for (const [name, bytes] of Object.entries(renderTrayIcons(channel))) writeFileSync(join(folder, name), bytes)
    console.log(`openaflow: wrote the tray icons in ${folder}`)
  }
}
