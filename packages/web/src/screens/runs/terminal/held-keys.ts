// A key that is still down when the focus moves into a terminal never reaches the session. Claude's permission box has
// "Yes" as its first choice, so a held Enter would approve what the user never read. The app never answers for the user.

const TERMINAL = '[data-slot="term"]'

/**
 * Watches every key press on the page, and stops one in a terminal that didn't begin in that terminal, until the key is up:
 * its repeats, and its last events. It must watch before a terminal is there, so it covers each way in. A new press, and a
 * key held from the terminal, go on as they are. Returns a function that ends the watch.
 */
export function guardHeldKeys(win: Window): () => void {
  // Where each key that is down went down: its terminal, or null for the rest of the page.
  const held = new Map<string, Element | null>()
  const onKey = (e: KeyboardEvent) => {
    const at = e.target instanceof Element ? e.target.closest(TERMINAL) : null
    const key = e.code || e.key
    // A repeat of a key that isn't in the map went down where the page didn't see it.
    if (e.type === 'keydown' && !e.repeat && !held.has(key)) held.set(key, at)
    // An input method can send a key with no press of its own.
    const isForeign = at !== null && held.get(key) !== at && (held.has(key) || !e.isComposing)
    if (e.type === 'keyup') {
      held.delete(key)
      // macOS sends no keyup for a key that comes up while Command is down.
      if (e.key === 'Meta') held.clear()
    }
    if (!isForeign) return
    // Neither xterm nor the browser, which would put the character in xterm's input.
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  // Another window gets the keyup.
  const onBlur = () => held.clear()
  const types = ['keydown', 'keypress', 'keyup'] as const
  // First of all listeners, before a press can move the focus.
  for (const type of types) win.addEventListener(type, onKey, true)
  win.addEventListener('blur', onBlur)
  return () => {
    for (const type of types) win.removeEventListener(type, onKey, true)
    win.removeEventListener('blur', onBlur)
  }
}
