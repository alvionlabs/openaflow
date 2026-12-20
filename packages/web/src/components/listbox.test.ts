import { describe, expect, it } from 'vitest'
import { CLOSED, TYPEAHEAD_MS, closeListbox, hoverAt, listPlacement, listboxKey, pickAt, toggleListbox, type ListboxItem, type ListboxKey, type ListboxState } from './listbox.ts'

// The "Start with" listbox (sprint terminal-tab §8): a button that opens a list of options, Plain session after a
// divider. Focus stays on the button; the keys follow the select-only combobox pattern, with wrap.

const ITEMS: ListboxItem[] = [
  { kind: 'option', value: 'plan', label: 'Plan', command: '/pod:plan', line: 'Interview, then write a plan.' },
  { kind: 'option', value: 'ship', label: 'Ship an idea', command: '/pod:ship', line: 'Research, plan, and build in one go.' },
  { kind: 'option', value: 'task', label: 'One task', command: '/pod:task', line: 'One change, one engineer, one PR.' },
  { kind: 'option', value: 'research', label: 'Research', command: '/pod:research', line: 'Look into a question and write a report.' },
  { kind: 'option', value: 'idea', label: 'Park an idea', command: '/pod:idea', line: 'Save an idea for later.' },
  { kind: 'divider' },
  { kind: 'option', value: 'plain', label: 'Plain session', line: 'Claude with no prompt.' },
]
const DIVIDER = 5
const indexOf = (value: string) => ITEMS.findIndex((i) => i.kind === 'option' && i.value === value)

type Key = string | (Partial<ListboxKey> & { key: string })

/** A controlled listbox: each pick becomes the value, as the form does. */
function driver(value = 'plan', items: readonly ListboxItem[] = ITEMS) {
  let state: ListboxState = CLOSED
  let now = 1_000
  const picks: string[] = []
  const press = (key: Key, after = 50) => {
    now += after
    const e = typeof key === 'string' ? { key } : key
    const step = listboxKey(items, value, state, { now, ...e })
    state = step.state
    if (step.pick !== undefined) {
      picks.push(step.pick)
      value = step.pick
    }
    return step
  }
  return {
    press,
    get state() {
      return state
    },
    set state(s: ListboxState) {
      state = s
    },
    get value() {
      return value
    },
    picks,
    wait: (ms: number) => (now += ms),
  }
}

describe('listbox', () => {
  it('keyboard', () => {
    const d = driver()

    // Closed: arrow down opens on the current pick, and takes the key.
    expect(d.press('ArrowDown').handled).toBe(true)
    expect(d.state.open).toBe(true)
    expect(d.state.active).toBe(indexOf('plan'))

    // Down moves, skips the divider, and wraps.
    for (const v of ['ship', 'task', 'research', 'idea', 'plain', 'plan']) {
      expect(d.press('ArrowDown').handled).toBe(true)
      expect(d.state.active, v).toBe(indexOf(v))
    }
    // Up wraps to the end and skips the divider on the way back.
    d.press('ArrowUp')
    expect(d.state.active).toBe(indexOf('plain'))
    d.press('ArrowUp')
    expect(d.state.active).toBe(indexOf('idea'))
    expect(d.state.active).not.toBe(DIVIDER)

    d.press('Home')
    expect(d.state.active).toBe(indexOf('plan'))
    d.press('End')
    expect(d.state.active).toBe(indexOf('plain'))

    // Enter picks and closes.
    expect(d.press('Enter')).toMatchObject({ handled: true, pick: 'plain' })
    expect(d.state.open).toBe(false)
    expect(d.value).toBe('plain')

    // Opened again, the list starts on the current pick.
    d.press('ArrowUp')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plain') })

    // Escape closes and keeps the old pick, and takes the key, so a modal around it stays open.
    d.press('Home')
    const esc = d.press('Escape')
    expect(esc.handled).toBe(true)
    expect(esc.pick).toBeUndefined()
    expect(d.state.open).toBe(false)
    expect(d.value).toBe('plain')
    // Closed, Escape is not the listbox's: the modal closes as before.
    expect(d.press('Escape').handled).toBe(false)

    // Space opens, and picks while open.
    d.press(' ')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plain') })
    d.press('Home')
    expect(d.press(' ')).toMatchObject({ handled: true, pick: 'plan' })
    expect(d.state.open).toBe(false)

    // Enter opens too.
    d.press('Enter')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plan') })

    // Tab closes and keeps the old pick; focus moves on, so the key is not taken.
    d.press('ArrowDown')
    const tab = d.press('Tab')
    expect(tab).toMatchObject({ handled: false })
    expect(tab.pick).toBeUndefined()
    expect(d.state.open).toBe(false)
    expect(d.value).toBe('plan')

    // Alt+Down opens; Alt+Up picks and closes.
    d.press({ key: 'ArrowDown', altKey: true })
    expect(d.state).toMatchObject({ open: true, active: indexOf('plan') })
    d.press('ArrowDown')
    expect(d.press({ key: 'ArrowUp', altKey: true })).toMatchObject({ handled: true, pick: 'ship' })
    expect(d.state.open).toBe(false)

    // Home and End open at the first and last option.
    d.press('End')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plain') })
    d.press('Escape')
    d.press('Home')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plan') })
    d.press('Escape')

    // Keys with Ctrl or Meta are the page's.
    expect(d.press({ key: 'p', ctrlKey: true }).handled).toBe(false)
    expect(d.press({ key: 'ArrowDown', metaKey: true }).handled).toBe(false)
    expect(d.state.open).toBe(false)
    expect(d.picks).toEqual(['plain', 'plan', 'ship'])
  })

  it('typeahead', () => {
    const d = driver()
    // Closed, a letter opens on the next option that starts with it.
    expect(d.press('p').handled).toBe(true)
    expect(d.state).toMatchObject({ open: true, active: indexOf('idea') })
    // The same letter again cycles through the options that start with it, past the divider.
    d.press('p')
    expect(d.state.active).toBe(indexOf('plain'))
    d.press('P')
    expect(d.state.active).toBe(indexOf('plan'))

    // After a pause the search starts again.
    d.wait(TYPEAHEAD_MS + 1)
    d.press('r')
    expect(d.state.active).toBe(indexOf('research'))

    // Letters typed close together are one prefix, matched from the active option on.
    d.wait(TYPEAHEAD_MS + 1)
    d.press('p')
    d.press('l')
    d.press('a')
    d.press('i')
    expect(d.state.active).toBe(indexOf('plain'))
    // Space inside a word is part of it, and does not pick.
    expect(d.press(' ').pick).toBeUndefined()
    d.press('s')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plain') })

    // No match: the active option stays.
    d.wait(TYPEAHEAD_MS + 1)
    expect(d.press('z').handled).toBe(true)
    expect(d.state.active).toBe(indexOf('plain'))

    // After the pause, Space picks again.
    d.wait(TYPEAHEAD_MS + 1)
    expect(d.press(' ')).toMatchObject({ pick: 'plain' })
  })

  it('pointer: a click picks and closes, a hover moves, and the divider does nothing', () => {
    let state = toggleListbox(ITEMS, 'plan', CLOSED)
    expect(state).toMatchObject({ open: true, active: indexOf('plan') })
    state = hoverAt(ITEMS, state, indexOf('task'))
    expect(state.active).toBe(indexOf('task'))
    expect(hoverAt(ITEMS, state, DIVIDER)).toEqual(state)
    expect(hoverAt(ITEMS, state, 99)).toEqual(state)

    const onDivider = pickAt(ITEMS, state, DIVIDER)
    expect(onDivider.pick).toBeUndefined()
    expect(onDivider.state.open).toBe(true)

    const step = pickAt(ITEMS, state, indexOf('plain'))
    expect(step.pick).toBe('plain')
    expect(step.state.open).toBe(false)

    // The button toggles; a blur closes and keeps the pick.
    expect(toggleListbox(ITEMS, 'plan', state).open).toBe(false)
    expect(closeListbox(state)).toEqual(CLOSED)
  })

  it('edges: an unknown value opens on the first option; one option wraps to itself; no option never opens', () => {
    const d = driver('gone')
    d.press('ArrowDown')
    expect(d.state).toMatchObject({ open: true, active: indexOf('plan') })

    const one: ListboxItem[] = [{ kind: 'divider' }, { kind: 'option', value: 'only', label: 'Only' }, { kind: 'divider' }]
    const o = driver('only', one)
    o.press('ArrowDown')
    expect(o.state.active).toBe(1)
    o.press('ArrowDown')
    expect(o.state.active).toBe(1)
    o.press('ArrowUp')
    expect(o.state.active).toBe(1)

    const none = driver('x', [{ kind: 'divider' }])
    expect(none.press('ArrowDown').handled).toBe(false)
    expect(none.state.open).toBe(false)
    expect(toggleListbox([], 'x', CLOSED).open).toBe(false)
  })
})

describe('list placement', () => {
  // The list is fixed to the viewport, so a modal panel's overflow never clips it.
  const button = { top: 100, bottom: 140, left: 40, width: 320 }
  const vp = { width: 1280, height: 900 }

  it('under the button, as wide, 4 px below, with the room left as its height cap', () => {
    expect(listPlacement(button, vp, 360)).toEqual({ top: 144, left: 40, width: 320, maxHeight: 420 })
    expect(listPlacement({ ...button, top: 500, bottom: 540 }, vp, 300)).toEqual({ top: 544, left: 40, width: 320, maxHeight: 900 - 544 - 8 })
  })

  it('above the button when the list fits there and not below', () => {
    const low = { ...button, top: 700, bottom: 740 }
    expect(listPlacement(low, vp, 360)).toEqual({ bottom: 900 - 700 + 4, left: 40, width: 320, maxHeight: 420 })
  })

  it('stays below when neither side fits and below has more room, and never leaves the viewport', () => {
    const mid = { top: 200, bottom: 240, left: 300, width: 320 }
    const short = { width: 375, height: 600 }
    const p = listPlacement(mid, short, 900)
    expect(p).toEqual({ top: 244, left: 375 - 8 - 320, width: 320, maxHeight: 600 - 244 - 8 })
    // A button wider than the viewport keeps the margin on the left.
    expect(listPlacement({ ...mid, left: 0, width: 400 }, short, 100).left).toBe(8)
  })
})
