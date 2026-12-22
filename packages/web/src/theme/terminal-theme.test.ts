import { describe, expect, it } from 'vitest'
import { TERMINAL_FONT_SIZE, readTerminalLook, terminalLook, watchTerminalLook, type StyleSource } from './terminal-theme.ts'
import { THEMES, contrast, over, valueOf, type Tokens } from './token-values.ts'

// The terminal's look comes from the page's tokens (plan terminal-host, ## Look; sprint terminal-tab §8).

const [light, dark] = THEMES.map(([, tokens]) => tokens) as [Tokens, Tokens]

/** The names that go with the old CSS. The terminal must work without them. */
const OLD_NAMES = ['--bg', '--fg', '--surface', '--raised', '--hover', '--focus', '--faint', '--border-strong']

/** A computed style as the browser gives it, with no old name: `var()` followed, and the space after the colon kept. */
const styleOf = (tokens: Tokens): StyleSource => ({
  getPropertyValue: (name) => (name in tokens && !OLD_NAMES.includes(name) ? ` ${valueOf(tokens, name)}` : ''),
})

/** The terminal's colors in each theme, as the person sees them. */
const COLORS = {
  light: { background: '#f5f5f5', foreground: '#171717', cursor: '#0068d6', cursorAccent: '#f5f5f5', selectionBackground: '#d4d4d4', selectionForeground: '#171717' },
  dark: { background: '#0f0f0f', foreground: '#ededed', cursor: '#52a8ff', cursorAccent: '#0f0f0f', selectionBackground: '#404040', selectionForeground: '#ededed' },
}

// The page's own window fits both, so a screen passes `window` with no cast.
const windowFits: typeof window extends Parameters<typeof watchTerminalLook>[0] & Parameters<typeof readTerminalLook>[0] ? true : false = true

describe('terminal theme', () => {
  it('theme from tokens', () => {
    expect(windowFits).toBe(true)
    expect(TERMINAL_FONT_SIZE).toBe(13)
    for (const [name, t] of THEMES) {
      const look = terminalLook(styleOf(t))
      expect(look.theme, name).toEqual(COLORS[name])
      expect(look.fontFamily, name).toBe(t['--mono'])
      expect(look.fontSize, name).toBe(13)
      // ANSI colours stay xterm's own.
      expect(Object.keys(look.theme).some((k) => /black|red|green|yellow|blue|magenta|cyan|white|extended/i.test(k)), name).toBe(false)
    }
    // Light and dark differ where the tokens do.
    expect(terminalLook(styleOf(light)).theme.background).not.toBe(terminalLook(styleOf(dark)).theme.background)
  })

  it('a token the page lacks leaves xterm its default, and the font a generic mono', () => {
    const look = terminalLook(styleOf({ '--foreground': '#123456' }))
    expect(look.theme).toEqual({ foreground: '#123456', selectionForeground: '#123456' })
    expect(look.fontFamily).toBe('monospace')
    expect(look.fontSize).toBe(13)
  })

  it('reads the root element computed style', () => {
    const root = { tag: 'html' }
    const seen: unknown[] = []
    const win = {
      document: { documentElement: root },
      getComputedStyle: (el: unknown) => {
        seen.push(el)
        return styleOf(dark)
      },
    }
    expect(readTerminalLook(win).theme.background).toBe(dark['--card'])
    expect(seen).toEqual([root])
  })

  it('follows the page theme: a data-theme change and a system change each read again, until stopped', () => {
    let tokens: Record<string, string> = dark
    let mutate: (() => void) | undefined
    let observed: { target: unknown; options: unknown } | undefined
    let disconnected = 0
    const mediaListeners = new Set<() => void>()
    const root = {}
    const win = {
      document: { documentElement: root },
      getComputedStyle: () => styleOf(tokens),
      MutationObserver: class {
        constructor(cb: () => void) {
          mutate = cb
        }
        observe(target: unknown, options: unknown) {
          observed = { target, options }
        }
        disconnect() {
          disconnected++
        }
      },
      matchMedia: (query: string) => {
        expect(query).toBe('(prefers-color-scheme: dark)')
        return {
          addEventListener: (_: 'change', fn: () => void) => mediaListeners.add(fn),
          removeEventListener: (_: 'change', fn: () => void) => mediaListeners.delete(fn),
        }
      },
    }
    const looks: string[] = []
    const stop = watchTerminalLook(win, (look) => looks.push(look.theme.background!))
    expect(observed).toEqual({ target: root, options: { attributes: true, attributeFilter: ['data-theme'] } })

    tokens = light
    mutate!()
    tokens = dark
    for (const fn of mediaListeners) fn()
    expect(looks).toEqual([light['--card'], dark['--card']])

    stop()
    expect(disconnected).toBe(1)
    expect(mediaListeners.size).toBe(0)
  })

  it('contrast', () => {
    for (const [name, t] of THEMES) {
      const { theme } = terminalLook(styleOf(t))
      for (const key of ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'selectionForeground'] as const) {
        expect(/^#[0-9a-f]{6}$/i.test(theme[key] ?? ''), `${name}: ${key} is ${theme[key]}`).toBe(true)
      }
      const bg = theme.background!
      const checks: [string, number, number][] = [
        ['text on the terminal', contrast(theme.foreground!, bg), 4.5],
        // The DOM renderer paints the selection colour as given; the canvas ones lay it at 30% over the background.
        ['text on the selection', contrast(theme.selectionForeground!, theme.selectionBackground!), 4.5],
        ['text on the faint selection', contrast(theme.selectionForeground!, over(theme.selectionBackground!, 0.3, bg)), 4.5],
        ['the cursor on the terminal', contrast(theme.cursor!, bg), 3],
        ['the letter under a block cursor', contrast(theme.cursorAccent!, theme.cursor!), 4.5],
      ]
      for (const [what, ratio, min] of checks) expect(ratio, `${name}: ${what} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min)
    }
  })
})
