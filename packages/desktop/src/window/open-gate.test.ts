import { describe, expect, test } from 'vitest'
import { createOpenGate, OPEN_AFTER_PRESS_MS, type PressInput } from './open-gate.ts'

const ORIGIN = 'http://127.0.0.1:3130'
const OFF = 'https://example.com/a'
const VIEW = `${ORIGIN}/view/0123456789abcdef0123456789abcdef/reports/a.html`

const CLICK: PressInput = { type: 'mouseUp', button: 'left' }
const ENTER: PressInput = { type: 'keyDown', key: 'Enter', isAutoRepeat: false, isComposing: false }

function gateAt() {
  const clock = { ms: 5000 }
  const gate = createOpenGate({ origin: () => ORIGIN, now: () => clock.ms })
  return {
    clock,
    gate,
    /** An input inside a frame: Electron tells main only through the `before-…` event. */
    inFrame: (...inputs: PressInput[]) => inputs.forEach((i) => gate.anyInput(i)),
    /** An input on the app's page: both events, in Electron's order. */
    onPage: (...inputs: PressInput[]) =>
      inputs.forEach((i) => {
        gate.anyInput(i)
        gate.pageInput(i)
      }),
    /** What a framed script gets for an off-origin URL each way, asked on its own gate state. */
    open: (url = OFF) => gate.newWindow(url, true),
  }
}

describe('a framed file', () => {
  test('opens nothing with no input', () => {
    const { gate, open } = gateAt()
    expect(open()).toBe('deny')
    expect(open(VIEW)).toBe('deny')
    expect(gate.frameNavigate(OFF)).toBe('deny')
  })

  test.each([
    ['a click', CLICK],
    ['a middle click', { type: 'mouseUp', button: 'middle' }],
    ['Enter', ENTER],
  ])('opens once after %s in the frame', (_name, press) => {
    const byWindow = gateAt()
    byWindow.inFrame(press)
    expect([byWindow.open(), byWindow.open(), byWindow.open(VIEW)]).toEqual(['external', 'deny', 'deny'])

    const byView = gateAt()
    byView.inFrame(press)
    expect([byView.open(VIEW), byView.open()]).toEqual(['external', 'deny'])

    // One press is one open, whichever way the script asks.
    const byNavigate = gateAt()
    byNavigate.inFrame(press)
    expect([byNavigate.gate.frameNavigate(OFF), byNavigate.gate.frameNavigate(OFF), byNavigate.open()]).toEqual(['external', 'deny', 'deny'])
  })

  test('each press gives one more open', () => {
    const { inFrame, open } = gateAt()
    inFrame(CLICK)
    expect(open()).toBe('external')
    inFrame(CLICK)
    expect(open()).toBe('external')
    // Presses don't add up.
    inFrame(CLICK, CLICK)
    expect([open(), open()]).toEqual(['external', 'deny'])
  })

  test.each<[string, PressInput]>([
    ['the press before the release', { type: 'mouseDown', button: 'left' }],
    ['a right click', { type: 'mouseUp', button: 'right' }],
    ['a back button', { type: 'mouseUp', button: 'back' }],
    ['a mouse move', { type: 'mouseMove', button: 'left' }],
    ['a wheel', { type: 'mouseWheel' }],
    ['a letter', { type: 'keyDown', key: 'k' }],
    ['Space, which scrolls', { type: 'keyDown', key: ' ' }],
    ['the release of Space', { type: 'keyUp', key: ' ' }],
    ['the release of Enter', { type: 'keyUp', key: 'Enter' }],
    ['a held Enter', { ...ENTER, isAutoRepeat: true }],
    ['Enter in an input method', { ...ENTER, isComposing: true }],
  ])('opens nothing after %s', (_name, input) => {
    const { gate, inFrame, open } = gateAt()
    inFrame(input)
    expect(open()).toBe('deny')
    expect(gate.frameNavigate(OFF)).toBe('deny')
  })

  test('opens up to the time limit, and not after it', () => {
    const { clock, gate, inFrame, open } = gateAt()
    inFrame(CLICK)
    clock.ms += OPEN_AFTER_PRESS_MS
    expect(open()).toBe('external')
    inFrame(CLICK)
    clock.ms += OPEN_AFTER_PRESS_MS + 1
    expect(open()).toBe('deny')
    expect(gate.frameNavigate(OFF)).toBe('deny')
  })

  test('opens nothing off-origin after a click on the page', () => {
    const { gate, inFrame, onPage, open } = gateAt()
    onPage(CLICK)
    expect(open()).toBe('deny')
    expect(gate.frameNavigate(OFF)).toBe('deny')
    // The page's click also ends an earlier click in the frame.
    inFrame(CLICK)
    onPage(CLICK)
    expect(open()).toBe('deny')
    expect(gate.frameNavigate(OFF)).toBe('deny')
  })

  test('a refused URL does not use the click', () => {
    const { gate, inFrame, open } = gateAt()
    inFrame(CLICK)
    expect(open(`${ORIGIN}/`)).toBe('deny')
    expect(open('javascript:alert(1)')).toBe('deny')
    expect(gate.frameNavigate(`${ORIGIN}/api/board`)).toBe('deny')
    expect(open()).toBe('external')
  })

  test('a click that opens a view file in the frame is used up', () => {
    const { gate, inFrame, onPage, open } = gateAt()
    inFrame(CLICK)
    expect(gate.frameNavigate(VIEW)).toBe('allow')
    expect(open()).toBe('deny')
    // So is a click on the page that loads a file in the frame.
    onPage(CLICK)
    expect(gate.frameNavigate(VIEW)).toBe('allow')
    expect(open(VIEW)).toBe('deny')
  })

  test('moves between view files with no click', () => {
    const { gate } = gateAt()
    expect(gate.frameNavigate(VIEW)).toBe('allow')
    expect(gate.frameNavigate('about:srcdoc')).toBe('allow')
    expect(gate.frameNavigate(`${ORIGIN}/`)).toBe('deny')
  })
})

describe("the app's own page", () => {
  test('opens its links at any time while it holds no frame', () => {
    const { gate } = gateAt()
    expect([gate.newWindow(OFF, false), gate.newWindow(OFF, false), gate.newWindow(VIEW, false)]).toEqual(['external', 'external', 'external'])
    expect(gate.newWindow(`${ORIGIN}/`, false)).toBe('deny')
  })

  test.each<[string, PressInput[]]>([
    ['a click', [CLICK]],
    ['a tap', [{ type: 'gestureTap' }]],
    ['Enter', [{ type: 'rawKeyDown', key: 'Enter' }]],
    ['Space', [{ type: 'keyDown', key: ' ' }, { type: 'keyUp', key: ' ' }]],
  ])('opens a view file beside a frame, once after %s', (_name, inputs) => {
    const { clock, onPage, open } = gateAt()
    onPage(...inputs)
    expect([open(VIEW), open(VIEW)]).toEqual(['external', 'deny'])
    onPage(...inputs)
    clock.ms += OPEN_AFTER_PRESS_MS + 1
    expect(open(VIEW)).toBe('deny')
  })

  test.each<[string, PressInput]>([
    ['a right click', { type: 'mouseUp', button: 'right' }],
    ['a letter', { type: 'rawKeyDown', key: 'k' }],
    ['a scroll', { type: 'gestureScrollUpdate' }],
    ['a held Enter', { type: 'rawKeyDown', key: 'Enter', isAutoRepeat: true }],
  ])('gives no open beside a frame after %s', (_name, input) => {
    const { onPage, open } = gateAt()
    onPage(input)
    expect(open(VIEW)).toBe('deny')
  })
})
