import { describe, expect, test, vi } from 'vitest'
import type { BridgeCaller } from './folder-bridge.ts'
import { createViewBridge, viewAnswerOf } from './view-bridge.ts'
import { originOf } from './window-rules.ts'

type Win = { id: number }
const WIN: Win = { id: 1 }
const ORIGIN = originOf(3130)
const VIEW = `${ORIGIN}/view/0123456789abcdef0123456789abcdef/reports/a%20b.html`

const setup = (o: { origin?: string | undefined; win?: Win | undefined } = {}) => {
  const state = { origin: 'origin' in o ? o.origin : ORIGIN, win: 'win' in o ? o.win : WIN }
  const openExternal = vi.fn()
  return { bridge: createViewBridge<Win>({ origin: () => state.origin, appWindow: () => state.win, openExternal }), openExternal, state }
}
const caller = (o: Partial<BridgeCaller<Win>> = {}): BridgeCaller<Win> => ({ window: WIN, isMainFrame: true, url: `${ORIGIN}/#/repo/plan/file/a`, ...o })

describe('view bridge', () => {
  test("the app's page opens a view file, each time it asks", () => {
    const { bridge, openExternal } = setup()
    expect(bridge.open(caller(), VIEW)).toEqual({ opened: true })
    expect(bridge.open(caller(), VIEW)).toEqual({ opened: true })
    expect(openExternal.mock.calls).toEqual([[VIEW], [VIEW]])
  })

  test('refuses other callers', () => {
    const refused: Array<[string, BridgeCaller<Win>, { origin?: string | undefined; win?: Win | undefined }?]> = [
      ['a subframe on the origin', caller({ isMainFrame: false })],
      ['a framed view file', caller({ isMainFrame: false, url: VIEW })],
      ['another port', caller({ url: `${originOf(3131)}/` })],
      ['about:srcdoc', caller({ url: 'about:srcdoc' })],
      ['an empty url', caller({ url: '' })],
      ['no window', caller({ window: undefined })],
      ['another window', caller({ window: { id: 2 } })],
      ['no origin yet', caller(), { origin: undefined }],
      ['the app window is closed', caller(), { win: undefined }],
    ]
    for (const [name, c, o] of refused) {
      const { bridge, openExternal } = setup(o)
      expect(bridge.open(c, VIEW), name).toEqual({ error: 'forbidden' })
      expect(openExternal, name).not.toHaveBeenCalled()
    }
  })

  test('refuses any URL but a view file on the current origin', () => {
    const { bridge, openExternal, state } = setup()
    const bad: unknown[] = [
      'https://example.com/',
      'https://example.com/view/0123456789abcdef0123456789abcdef/a.html',
      `${originOf(3131)}/view/0123456789abcdef0123456789abcdef/a.html`,
      `${ORIGIN}/`,
      `${ORIGIN}/view/`,
      `${ORIGIN}/view/../api/board`,
      `${ORIGIN}/api/board`,
      '/view/0123456789abcdef0123456789abcdef/a.html',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      '',
      undefined,
      null,
      7,
      { href: VIEW },
      [VIEW],
    ]
    for (const url of bad) expect(bridge.open(caller(), url), JSON.stringify(url)).toEqual({ error: 'bad request' })
    // After a restart on another port, the old link is dead.
    state.origin = originOf(3140)
    expect(bridge.open(caller({ url: `${originOf(3140)}/` }), VIEW)).toEqual({ error: 'bad request' })
    expect(openExternal).not.toHaveBeenCalled()
  })
})

test('viewAnswerOf resolves an open and rejects the rest with a word', () => {
  expect(viewAnswerOf({ opened: true })).toBeUndefined()
  expect(() => viewAnswerOf({ error: 'forbidden' })).toThrow(new Error('forbidden'))
  expect(() => viewAnswerOf({ error: 'bad request' })).toThrow(new Error('bad request'))
  for (const reply of [undefined, null, {}, { opened: false }, { error: 'other' }]) expect(() => viewAnswerOf(reply), JSON.stringify(reply)).toThrow(new Error('open failed'))
})
