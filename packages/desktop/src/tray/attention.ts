// What needs the human right now: a Board as items, for the toasts and the tray dot. The rule is the
// web page's: the model's Next step card and its rest (`nextStepItems`), cut to three tiers. Pure. The rules are in
// pod-docs/feature-details/toasts.md.

import {
  autoWillSend,
  hashFor,
  listRuns,
  nextStepItems,
  runName,
  runReplies,
  type AutoToggleView,
  type Board,
  type NextStepItem,
  type RunReply,
  type RunSummary,
} from '@openaflow/model'

export type AttentionTier = 'blocked' | 'merge' | 'reply'
export type AttentionItem = {
  /** `<repoId>\n<key>`, stable across Boards: `entry:<line>`, `pr:<number>`, `trouble:<marker>:<time>`, or the stop's key. */
  id: string
  /** The repo the item belongs to. */
  repoId: string
  tier: AttentionTier
  /** The run's human name. */
  run: string
  title: string
  /** Opens the run. */
  hash: string
}

/** The tiers that count. A send that went wrong waits for you in the terminal, as a reply does. */
const TIERS: Partial<Record<NextStepItem['tier'], AttentionTier>> = { blocked: 'blocked', trouble: 'reply', merge: 'merge', reply: 'reply' }

/** A bad repo's row has nothing the human can act on from a toast. */
const unreadable = (run: RunSummary) => run.state === 'error' || run.state === 'unsupported'

/** Every item, in list order: by run, then by tier inside a run. An item two runs list belongs to the first. */
export function attentionItems(board: Board, now: number): AttentionItem[] {
  const items = new Map<string, AttentionItem>()
  for (const run of listRuns(board, now)) {
    const repo = board.repos.find((r) => r.id === run.repoId)
    const steps = unreadable(run) ? undefined : nextStepItems(run, repo, now)
    if (!repo || !steps) continue
    const toggle = board.autoContinue?.find((t) => t.repoId === repo.id && t.run === run.plan)
    // What the board sends by itself needs no human, unless half-typed text holds it.
    const isAuto = toggle !== undefined && toggle.blocked === undefined && autoWillSend(repo, toggle, now) !== undefined
    const found = [steps.card, ...steps.rest].filter((item) => TIERS[item.tier] !== undefined)
    for (const item of found) {
      if (isAuto && item.tier === 'reply') continue
      const key = item.action.kind === 'reply' ? replyKey(toggle, item, found, runReplies(repo, item.action.panel.target.run, now)[0]) : item.key
      if (key === undefined) continue
      const id = `${repo.id}\n${key}`
      if (!items.has(id)) items.set(id, { id, repoId: repo.id, tier: TIERS[item.tier]!, run: runName(run, repo), title: item.title, hash: hashFor(run) })
    }
  }
  return [...items.values()]
}

/**
 * The reply's own stop key, or undefined when it isn't an item of its own: the reply that follows a merge the run already
 * lists, and a one-off run's merge that its toggle already sent for. The board won't send a stop again after its send
 * failed to start, so that stays an item, as `failed:<key>`.
 */
function replyKey(toggle: AutoToggleView | undefined, item: NextStepItem, found: NextStepItem[], stop: RunReply | undefined): string | undefined {
  if (item.action.kind !== 'reply' || !stop) return undefined
  if (found.some((other) => other.action.kind === 'merge' && other.action.number === stop.pr)) return undefined
  if (toggle?.lastKey === stop.key) {
    // A send of this stop failed to start, on any run. The board won't retry that key, so the item stays until a send starts.
    // Its own key, so it sends a toast even when this app run already showed the stop.
    if (toggle.lastFailed) return `failed:${stop.key}`
    // A fix run stays listed long after its merge. Sent already: a toast would only offer the same word again, into a session
    // that may still be busy with it.
    if (stop.signal === 'fix-merged') return undefined
  }
  return stop.key
}
