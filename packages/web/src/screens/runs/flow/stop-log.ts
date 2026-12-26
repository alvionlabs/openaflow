// The Next step card's "what happened" list (contract item 10): what you did on this stop, from the card's own
// results only. A merged merge and a sent word add a done item; nothing else does, and automatic sends
// never reach the card. The list resets on the first Board where the run leaves running (a new stop); a run switch
// remounts the card. Pure: NextStepCard keeps the log in its state and draws stopView with StopList.

import type { RunState } from '@openaflow/model'
import type { StopItem } from '../../../components/StopList.tsx'
import type { NextItem } from './next-step.ts'
import type { ReplyPanelView } from '../waiting/reply-view.ts'
import { NOT_LOGGED, stepView, STEP_IDLE, type Sent } from '../repo-actions/resume-flow.ts'

/** `merged`: the PR the item merged, so a card that still names it waits for the Board. `sent`: a word, so the current item reads `pod runs`. */
export type StopDone = { key: string; label: string; time: string; note?: string; merged?: number; sent?: true }
/** `running`: the run read running on the last Board seen. `n` numbers the items' keys. */
export type StopLog = { done: StopDone[]; running: boolean; n: number }

export const EMPTY_LOG: StopLog = { done: [], running: false, n: 0 }

/** Local `HH:MM`. */
function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const add = (log: StopLog, item: Omit<StopDone, 'key'>): StopLog => ({ ...log, done: [...log.done, { key: `done-${log.n}`, ...item }], n: log.n + 1 })

/** A `merged` reply: `Merged PR #N · HH:MM`. */
export function logMerged(log: StopLog, number: number, at: number): StopLog {
  return add(log, { label: `Merged PR #${number}`, time: clock(at), merged: number })
}

/** A word that Claude received: `Sent <text> · HH:MM`. */
export function logSent(log: StopLog, { text, at, logged }: Sent): StopLog {
  return add(log, { label: `Sent ${text}`, time: clock(at), sent: true, ...(logged ? {} : { note: NOT_LOGGED }) })
}

/** Each Board's state for the run. The first one out of running starts a new stop: the list empties. */
export function logRunState(log: StopLog, state: RunState): StopLog {
  const running = state === 'running'
  if (running === log.running) return log
  return running ? { ...log, running } : { ...log, done: [], running }
}

export type StopView = { items: StopItem[]; hideMerge: boolean }

/** The card's next action: its step's button label, else the card's title. */
const nextAction = (card: NextItem): string => (card.step ? stepView(STEP_IDLE, card.step).label : card.title)

/**
 * The list to draw, and whether the card's Merge hides. No done item: no list. The current item is `pod runs` after
 * a send, until the card offers a step again (`isOff`: its button is off) or says that a send went wrong; `Updating…` while
 * the card still names a PR the list shows merged (and that Merge hides); else the card's next action.
 */
export function stopView(log: StopLog, card: NextItem, isOff = false): StopView {
  const a = card.action
  const hideMerge = a.kind === 'merge' && log.done.some((d) => d.merged === a.number)
  if (log.done.length === 0) return { items: [], hideMerge }
  const last = log.done[log.done.length - 1]!
  const podTurn = last.sent === true && card.tier !== 'trouble' && (card.step === undefined || isOff)
  const label = podTurn ? 'pod runs' : hideMerge ? 'Updating…' : nextAction(card)
  const done = log.done.map(({ key, label, time, note }): StopItem => ({ key, label, time, state: 'done', ...(note ? { note } : {}) }))
  return { items: [...done, { key: 'now', label, time: '', state: 'current' }], hideMerge }
}

/** The model's text for a `continue` after a merge: `PR #N merged.`, or `PR #N merged: <what pod does>.` */
const MERGED_WHY = /^PR #(\d+) merged(?:\.|: (.+))$/

/** A reply's text, without the PR when the list already shows it merged (pick 1 b: `Continue so pod goes on`). */
function withoutMerged(log: StopLog, why: string): string {
  const m = MERGED_WHY.exec(why)
  if (!m || !log.done.some((d) => d.merged === Number(m[1]))) return why
  return `Continue so ${m[2] ?? 'pod goes on.'}`
}

/** The detail line of a card in the app's terminal: a PR that the list shows merged is named once. */
export const cardDetail = (log: StopLog, detail: string | undefined): string | undefined => detail && withoutMerged(log, detail)

/** The reply panel as the card draws it, with the same rule for its rows. A new object: the Waiting tab keeps the model's panel. */
export function cardPanel(log: StopLog, card: NextItem): ReplyPanelView | undefined {
  if (card.action.kind !== 'reply') return undefined
  const { panel } = card.action
  return { ...panel, rows: panel.rows.map((r) => ({ ...r, why: withoutMerged(log, r.why) })) }
}

export type Focusable = { focus(): void }
export type FocusRoot = { querySelector(selector: string): Focusable | null }
/** Marks a card's primary button, so focus can find it without reading a class. */
export const PRIMARY_MARK = 'data-primary'
/** The card's primary button: `PRIMARY_MARK` (`data-primary`), which NextStepCard puts on it. */
export const FOCUS_PRIMARY = 'button[data-primary]:not(:disabled)'
/** The card's title, by its hook. */
export const FOCUS_TITLE = '[data-slot="next-title"]'

/**
 * After the merge panel closes: the card's primary button (Continue, once the Board moved on), else its title. Only
 * when focus fell to the body with the panel: focus you moved elsewhere while it merged stays, so a key press meant
 * for that never lands on Continue.
 */
export function focusAfterMerge(card: FocusRoot | null, doc: { activeElement: unknown; body: unknown }): void {
  if (!card || (doc.activeElement !== null && doc.activeElement !== doc.body)) return
  ;(card.querySelector(FOCUS_PRIMARY) ?? card.querySelector(FOCUS_TITLE))?.focus()
}
