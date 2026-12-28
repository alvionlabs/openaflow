// The Next step card and the Waiting tab: the selected run's most urgent item and its one action, then everything else
// that waits on you. The rules are the model's (`nextStepItems`, next-steps.ts), which the desktop shell's toasts read
// too; this file adds the page's chips and the card's terminal parts. Pure; the card and the tab only render these.

import { nextStepItems, PLAN_DONE_TITLE, START_DETAIL, type AutoToggleView, type BoardRepo, type NextStepItem, type RunStep, type RunSummary } from '@openaflow/model'
import { waitingRows, type WaitingRow } from '../waiting/queue-view.ts'
import { kindChip } from '../waiting/waiting-tab.ts'
import { newSessionHash } from '../../../selection.ts'
import type { Chip } from '../runs-view.ts'

export {
  AT_WORK_DETAIL,
  BLOCKED_DETAIL,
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

/** The browser build's words in place of New session, and of Open terminal (sprint terminal-tab §7's browser rule). */
export const DESKTOP_START = 'Open the desktop app to start a session.'
export const DESKTOP_TERMINAL = 'Open the desktop app to use the terminal.'

/**
 * The selected run's Next step and the rest, with the page's chips; undefined with no run or repo, or a run of another
 * repo. `toggle`: the run's Auto-continue, when it is on.
 */
export function nextSteps(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number, toggle?: AutoToggleView): NextSteps | undefined {
  const steps = nextStepItems(run, repo, now, toggle)
  if (!steps) return undefined
  // waitingRows maps the model's entry rows one to one, with the same keys.
  const rows = new Map(waitingRows(repo, run, now).map((r) => [r.key, r]))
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
 * The marker of the session an item talks about, which Open terminal opens: a waiting, stop, trouble, or running card's, a
 * finished run's while Claude asks there, or the one a reply goes to. Undefined for an item that doesn't live in the app's terminal.
 */
export function terminalOf({ action, step }: NextItem): string | undefined {
  if (action.kind === 'open-terminal') return action.marker
  if (action.kind === 'finished') return action.terminal
  if (action.kind !== 'reply') return undefined
  return (step?.kind === 'send' ? step.send.marker : step?.marker) ?? action.panel.hosted?.marker
}

/**
 * What the card draws for a terminal: `detail` (in place of the item's), the link to the New session page (`newSession`),
 * the button of the run's `step`, the Open terminal button, or the desktop `note` in place of them. `terminals`: the
 * desktop app's terminal bridge is there.
 */
export type CardTerminal = { detail?: string; newSession?: string; step?: RunStep; openTerminal: boolean; note?: string }

export function cardTerminal(card: NextItem, terminals: boolean): CardTerminal {
  const a = card.action
  if (a.kind === 'new-session') {
    // A start card with its own message (an unsupported repo's) keeps it; the browser then adds the desktop note.
    // The browser can't start one, so its own words say which runs show here, then where to start one.
    const own = card.detail !== undefined && card.detail !== START_DETAIL ? card.detail : undefined
    if (terminals) return { detail: own ?? START_DETAIL, newSession: newSessionHash(a.repoId), openTerminal: false }
    if (own !== undefined) return { detail: own, openTerminal: false, note: DESKTOP_START }
    return { detail: `${START_DETAIL} ${DESKTOP_START}`, openTerminal: false }
  }
  if (terminalOf(card) === undefined) return { openTerminal: false }
  const detail = card.detail === undefined ? {} : { detail: card.detail }
  return terminals ? { ...detail, ...(card.step ? { step: card.step } : {}), openTerminal: true } : { ...detail, openTerminal: false, note: DESKTOP_TERMINAL }
}

/**
 * A hosted row in the Waiting tab's rest list (a hosted reply, or the waiting, stop, or trouble card): its words, its step's button, and
 * Open terminal, or the desktop note in the browser. Defined means the row draws no reply panel, so no Copy and no Run it yourself. Any other
 * row: undefined.
 */
export function hostedRow(item: NextItem, terminals: boolean): CardTerminal | undefined {
  return terminalOf(item) === undefined ? undefined : cardTerminal(item, terminals)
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

/** One button of the card's button row, in order. Open report, New session, and Start another are links to a hash (`href`), and Open PR to GitHub. */
export type CardButton =
  | { kind: 'new-session'; href: string; primary: boolean; small: boolean }
  | { kind: 'report' | 'start-another' | 'pr'; href: string; primary: boolean; small: boolean }
  | { kind: 'step'; step: RunStep; primary: boolean; small: boolean }
  | { kind: 'answer' | 'merge' | 'open-terminal'; primary: boolean; small: boolean }

/** Open terminal first, while Claude asks there. Then Start another, in the desktop app, and Open PR when the PR has a link. */
function finishedButtons({ repoId, pr, terminal }: Extract<NextItem['action'], { kind: 'finished' }>, terminals: boolean): CardButton[] {
  const asks = terminals && terminal !== undefined
  return [
    ...(asks ? [{ kind: 'open-terminal', primary: true, small: false } as const] : []),
    ...(terminals ? [{ kind: 'start-another', href: newSessionHash(repoId), primary: !asks, small: false } as const] : []),
    ...(pr?.url?.startsWith('https://') ? [{ kind: 'pr', href: pr.url, primary: false, small: false } as const] : []),
  ]
}

/**
 * The card's button row, in order (sprint file-viewer §10). The hand-back card (`PLAN_DONE_TITLE`, still an Answer):
 * Open report first, primary and small, then Answer small. Any other card: its own button stays primary (a
 * stopped run's step, then Open terminal), then Open report small. With `mergeSecondary`, Merge is never primary: Open report leads when there is one. A reply for another
 * terminal has only its panel's Copy buttons, so its row holds Open report alone.
 */
export function cardButtons(card: NextItem, terminals: boolean): CardButton[] {
  const a = card.action
  const { step, openTerminal, newSession } = cardTerminal(card, terminals)
  if (a.kind === 'finished') return finishedButtons(a, terminals)
  if (newSession !== undefined) return [{ kind: 'new-session', href: newSession, primary: true, small: false }]
  const own = a.kind === 'answer' || a.kind === 'merge' ? a.kind : openTerminal ? 'open-terminal' : undefined
  const ownButtons: CardButton[] = own === undefined ? [] : [{ kind: own, primary: card.mergeSecondary !== true && step === undefined, small: false }]
  if (step) ownButtons.unshift({ kind: 'step', step, primary: true, small: false })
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
