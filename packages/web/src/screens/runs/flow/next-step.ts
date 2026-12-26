// The Next step card and the Waiting tab: the selected run's most urgent item and its one action, then everything else
// that waits on you. The rules are the model's (`nextStepItems`, next-steps.ts), which the desktop shell's toasts read
// too; this file adds the page's chips and the card's terminal parts. Pure; the card and the tab only render these.

import { nextStepItems, ONLY_APP_RUNS, PLAN_DONE_TITLE, START_DETAIL, type BoardRepo, type NextStepItem, type RunSummary } from '@openaflow/model'
import { waitingRows, type WaitingRow } from '../waiting/queue-view.ts'
import { kindChip } from '../waiting/waiting-tab.ts'
import type { Chip } from '../runs-view.ts'

export {
  AT_WORK_DETAIL,
  BLOCKED_DETAIL,
  canOpenNewSession,
  hostedResumable,
  hostedStopped,
  NOTHING_TITLE,
  PENDING_DETAIL,
  PLAN_DONE_DETAIL,
  PLAN_DONE_TITLE,
  RUNNING_TITLE,
  START_DETAIL,
  START_TITLE,
  WAITING_DETAIL,
  WAITING_TITLE,
  type NextAction,
  type NextStatus,
} from '@openaflow/model'

export type NextItem = Omit<NextStepItem, 'entry'> & {
  /** Queue items: the Waiting on you row. */
  entry?: WaitingRow
  /** A pending or blocked entry's kind as a dot and word (kindChip); none for `other`. */
  kind?: Chip
}
/** `card` is the first action item; `rest` is every other item (the Waiting tab's count is its length). */
export type NextSteps = { card: NextItem; rest: NextItem[] }

/** The browser build's words in place of the form, and of Open terminal (sprint terminal-tab §7's browser rule). */
export const DESKTOP_START = 'Open the desktop app to start a session.'
export const DESKTOP_TERMINAL = 'Open the desktop app to use the terminal.'

/** The selected run's Next step and the rest, with the page's chips; undefined with no run or repo, or a run of another repo. */
export function nextSteps(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number): NextSteps | undefined {
  const steps = nextStepItems(run, repo, now)
  if (!steps) return undefined
  // waitingRows maps the model's entry rows one to one, with the same keys.
  const rows = new Map(waitingRows(repo, run).map((r) => [r.key, r]))
  const dress = ({ entry, ...item }: NextStepItem): NextItem => {
    const row = entry && rows.get(entry.key)
    if (!row) return item
    // An answerable entry (blocked or pending; never info) shows its kind, unless the kind is `other`.
    const kind = item.tier === 'info' || row.kind === 'other' ? {} : { kind: kindChip(row) }
    return { ...item, ...kind, entry: row }
  }
  // A Waiting row draws one detail line and always a quiet Merge, so its warnings join that line.
  const flat = ({ warnings, mergeSecondary: _, ...item }: NextItem): NextItem => (warnings ? { ...item, detail: [item.detail, ...warnings].join(' ') } : item)
  return { card: dress(steps.card), rest: steps.rest.map((i) => flat(dress(i))) }
}

/**
 * What the card draws for a terminal: `detail` (in place of the item's), the New session `form`, the Open terminal
 * button, or the desktop `note` in its place. `terminals`: the desktop app's terminal bridge is there.
 */
export type CardTerminal = { detail?: string; form: boolean; openTerminal: boolean; note?: string }

export function cardTerminal(card: NextItem, terminals: boolean): CardTerminal {
  const a = card.action
  if (a.kind === 'new-session') {
    // A start card with its own message (an unsupported repo's) keeps it; the browser then adds the desktop note.
    // The browser has no form, so its own words say which runs show here, then where to start one.
    const own = card.detail !== undefined && card.detail !== START_DETAIL ? card.detail : undefined
    if (terminals) return { detail: own ?? START_DETAIL, form: true, openTerminal: false }
    if (own !== undefined) return { detail: own, form: false, openTerminal: false, note: DESKTOP_START }
    return { detail: `${ONLY_APP_RUNS} ${DESKTOP_START}`, form: false, openTerminal: false }
  }
  if (a.kind !== 'open-terminal' && !(a.kind === 'reply' && a.panel.hosted)) return { form: false, openTerminal: false }
  const detail = card.detail === undefined ? {} : { detail: card.detail }
  return terminals ? { ...detail, form: false, openTerminal: true } : { ...detail, form: false, openTerminal: false, note: DESKTOP_TERMINAL }
}

/**
 * A hosted row in the Waiting tab's rest list (a hosted reply, or the waiting or stop card): its words and Open terminal, or the
 * desktop note in the browser. Defined means the row draws no reply panel, so no Copy and no Run it yourself. Any other
 * row: undefined.
 */
export function hostedRow(item: NextItem, terminals: boolean): CardTerminal | undefined {
  const a = item.action
  if (a.kind !== 'open-terminal' && !(a.kind === 'reply' && a.panel.hosted)) return undefined
  return cardTerminal(item, terminals)
}

/** `text` cut at its backticks: the parts between a pair show as code. An unpaired backtick stays text. */
export function codeParts(text: string): { code: boolean; text: string }[] {
  const out: { code: boolean; text: string }[] = []
  let at = 0
  for (const m of text.matchAll(/`([^`]+)`/g)) {
    if (m.index > at) out.push({ code: false, text: text.slice(at, m.index) })
    out.push({ code: true, text: m[1]! })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ code: false, text: text.slice(at) })
  return out
}

/** One button of the card's button row, in order. Open report is a link to the viewer hash (`href`). */
export type CardButton =
  | { kind: 'report'; href: string; primary: boolean; small: boolean }
  | { kind: 'answer' | 'merge' | 'open-terminal'; primary: boolean; small: boolean }

/**
 * The card's button row, in order (sprint file-viewer §10). The hand-back card (`PLAN_DONE_TITLE`, still an Answer):
 * Open report first, primary and small, then Answer small. Any other card: its own button stays primary, then Open
 * report small. With `mergeSecondary`, Merge is never primary: Open report leads when there is one. A reply's own buttons are its panel's rows, so its row holds Open report alone. No report: today's buttons.
 */
export function cardButtons(card: NextItem, terminals: boolean): CardButton[] {
  const a = card.action
  const own = a.kind === 'answer' || a.kind === 'merge' ? a.kind : cardTerminal(card, terminals).openTerminal ? 'open-terminal' : undefined
  const ownButtons: CardButton[] = own === undefined ? [] : [{ kind: own, primary: card.mergeSecondary !== true, small: false }]
  if (card.report === undefined) return ownButtons
  if (a.kind === 'answer' && card.title === PLAN_DONE_TITLE) {
    return [
      { kind: 'report', href: card.report, primary: true, small: true },
      { kind: 'answer', primary: false, small: true },
    ]
  }
  if (card.mergeSecondary) return [{ kind: 'report', href: card.report, primary: true, small: true }, ...ownButtons.map((b) => ({ ...b, small: true }))]
  return [...ownButtons, { kind: 'report', href: card.report, primary: false, small: true }]
}
