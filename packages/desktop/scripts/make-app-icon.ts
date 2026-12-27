// `pnpm --filter @openaflow/desktop icons` runs this and make-tray-icons.ts. This one makes the exe and installer icon
// (icon.ico), the release's window icon (icon.png), and the Linux app icons (build/icons*), from one 512 px picture for
// each version of the app. To change a version's icon, replace its source picture and run the command.
// The output is committed. app-icon.test.ts checks that this script gives those same bytes.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Channel } from '@openaflow/server/link'
import { PNG } from 'pngjs'
import { IDENTITIES } from '../src/app/shell-config.ts'

const THIS_FILE = fileURLToPath(import.meta.url)
const pkg = join(dirname(THIS_FILE), '..')
/** The one picture each version's icons come from. Nightly's and Dev's are also their window icons. */
export const ICON_SOURCES: Record<Channel, string> = {
  release: join(pkg, '..', 'web', 'public', 'icons', 'icon-512.png'),
  nightly: join(pkg, IDENTITIES.nightly.icons, 'icon.png'),
  dev: join(pkg, IDENTITIES.dev.icons, 'icon.png'),
}
/** The versions that are packaged. Dev has no exe of its own and no installer. */
export const PACKAGED_ICONS = [
  { channel: 'release', linux: 'icons' },
  { channel: 'nightly', linux: 'icons-nightly' },
] as const
const SOURCE_SIZE = 512
const PNG_FROM = 256

/** The sizes Windows uses for the title bar, taskbar, and Start at 100% to 400% scaling, so it seldom has to rescale one. */
export const APP_ICON_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]
/** The hicolor sizes. Linux desktops look for 48 first, and GNOME's app grid uses 256. */
export const LINUX_ICON_SIZES = [16, 32, 48, 64, 128, 256, 512]

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** An area filter, weighted by alpha, in integers up to the last division, so the result is exact on any machine. */
export function shrink(source: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size * size * 4)
  const shared = gcd(SOURCE_SIZE, size)
  // One source pixel is `unit` wide on a grid that both sizes fit, and one output pixel is `span` wide.
  const unit = size / shared
  const span = SOURCE_SIZE / shared
  const overlap = (at: number, start: number) => Math.min((at + 1) * unit, start + span) - Math.max(at * unit, start)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [left, top] = [x * span, y * span]
      let [r, g, b, a] = [0, 0, 0, 0]
      for (let sy = Math.floor(top / unit); sy * unit < top + span; sy++) {
        for (let sx = Math.floor(left / unit); sx * unit < left + span; sx++) {
          const i = (sy * SOURCE_SIZE + sx) * 4
          const weight = overlap(sx, left) * overlap(sy, top) * source[i + 3]!
          r += source[i]! * weight
          g += source[i + 1]! * weight
          b += source[i + 2]! * weight
          a += weight
        }
      }
      const o = (y * size + x) * 4
      if (a > 0) {
        out[o] = Math.round(r / a)
        out[o + 1] = Math.round(g / a)
        out[o + 2] = Math.round(b / a)
      }
      out[o + 3] = Math.round(a / (span * span))
    }
  }
  return out
}

/** A 32-bit BMP entry: BGRA from the bottom row up, then an all-zero mask, as the alpha channel carries the shape. */
function bmpEntry(rgba: Buffer, size: number): Buffer {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(size * size * 4, 20)
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = ((size - 1 - y) * size + x) * 4
      pixels[to] = rgba[from + 2]!
      pixels[to + 1] = rgba[from + 1]!
      pixels[to + 2] = rgba[from]!
      pixels[to + 3] = rgba[from + 3]!
    }
  }
  const maskRow = Math.ceil(size / 32) * 4
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)])
}

/** Stored, not compressed: zlib's output differs between Node versions. */
function pngEntry(rgba: Buffer, size: number): Buffer {
  const png = new PNG({ width: size, height: size })
  rgba.copy(png.data)
  return PNG.sync.write(png, { deflateLevel: 0, filterType: 0, colorType: 6 })
}

export function readSource(channel: Channel): PNG {
  const source = PNG.sync.read(readFileSync(ICON_SOURCES[channel]))
  if (source.width !== SOURCE_SIZE || source.height !== SOURCE_SIZE) throw new Error(`${ICON_SOURCES[channel]} must be ${SOURCE_SIZE} px`)
  return source
}

export function renderLinuxIcons(channel: Channel): Record<string, Buffer> {
  const source = readSource(channel)
  return Object.fromEntries(LINUX_ICON_SIZES.map((size) => [`${size}x${size}.png`, size === SOURCE_SIZE ? readFileSync(ICON_SOURCES[channel]) : pngEntry(shrink(source.data, size), size)]))
}

export function renderAppIcon(channel: Channel): Buffer {
  const source = readSource(channel)
  const images = APP_ICON_SIZES.map((size) => {
    const rgba = shrink(source.data, size)
    return { size, bytes: size >= PNG_FROM ? pngEntry(rgba, size) : bmpEntry(rgba, size) }
  })

  const head = Buffer.alloc(6 + images.length * 16)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(({ size, bytes }, i) => {
    const at = 6 + i * 16
    head[at] = size === 256 ? 0 : size
    head[at + 1] = size === 256 ? 0 : size
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(bytes.length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += bytes.length
  })
  return Buffer.concat([head, ...images.map((image) => image.bytes)])
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === THIS_FILE) {
  copyFileSync(ICON_SOURCES.release, join(pkg, IDENTITIES.release.icons, 'icon.png'))
  for (const { channel, linux } of PACKAGED_ICONS) {
    const target = join(pkg, IDENTITIES[channel].icons, 'icon.ico')
    writeFileSync(target, renderAppIcon(channel))
    const folder = join(pkg, 'build', linux)
    mkdirSync(folder, { recursive: true })
    for (const [name, bytes] of Object.entries(renderLinuxIcons(channel))) writeFileSync(join(folder, name), bytes)
    console.log(`openaflow: wrote ${target} and ${folder}`)
  }
}
