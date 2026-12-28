// Renaming a saved run from its header: posts `rename-run` once, shows the new name at once, and puts the old one back
// with a short message when the save is refused. Pure; RunTitle.tsx is the glue.

import type { RenameRunResult } from '@openaflow/model'
import { postAction, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { refusalText, warnUnknown } from '../repo-actions/remove-flow.ts'

/** How long a save may take before it counts as not reached, so the title can be edited again. */
export const RENAME_WAIT_MS = 10_000
export const NAME_MAX = 120

export const RENAME_ERRORS: ReadonlyMap<string, string> = new Map([
  // The field sends no other bad request: only a long name that was there before, and then edited.
  ['bad request', `A name can have up to ${NAME_MAX} characters`],
  ['not a run', 'This run is already gone'],
  ['no run store', "Runs aren't being saved now"],
  [UNREACHABLE, "Can't reach the board"],
])

/** A saved name that the Board may not have yet: it shows while the Board still says `over`. */
type Ahead = { name: string; over: string }

export type RenameState =
  | { kind: 'idle'; ahead?: Ahead; error?: string }
  /** `from`: the title in the field when it opened. */
  | { kind: 'editing'; from: string; ahead?: Ahead }
  | { kind: 'saving'; name: string }

/** The title to show: `board` is the Board's. */
export function shownName(s: RenameState, board: string): string {
  if (s.kind === 'saving') return s.name
  return s.ahead?.over === board ? s.ahead.name : board
}

export type RenameInput = { repoId: string; id: string; name: string }
export type RenameDeps = { post?: (input: RenameInput) => Promise<ActionReply<RenameRunResult>> }

export type RenameFlow = {
  /** Opens the field with the title that shows; ignored while a save is out. */
  open(): void
  /** Sends the trimmed name, or nothing when it is empty or unchanged; the field closes either way. */
  save(text: string): void
  cancel(): void
  /** The Board's title and the run's id, at each change: the run can be folded into another one. The name goes to the id of then. */
  seen(board: string, id: string): void
  /** The title left the page: a late answer is dropped. */
  dispose(): void
}

export function createRenameFlow({ repoId, id }: Omit<RenameInput, 'name'>, board: string, onChange: (s: RenameState) => void, deps: RenameDeps = {}): RenameFlow {
  const post = deps.post ?? ((input: RenameInput) => postAction<RenameRunResult>('rename-run', input, { signal: AbortSignal.timeout(RENAME_WAIT_MS) }))
  let state: RenameState = { kind: 'idle' }
  let ahead: Ahead | undefined
  let alive = 0

  const set = (s: RenameState) => {
    state = s
    onChange(s)
  }
  const idle = (error?: string) => set({ kind: 'idle', ...(ahead ? { ahead } : {}), ...(error === undefined ? {} : { error }) })

  return {
    open() {
      if (state.kind !== 'idle') return
      set({ kind: 'editing', from: shownName(state, board), ...(ahead ? { ahead } : {}) })
    },
    save(text) {
      if (state.kind !== 'editing') return
      const name = text.trim()
      if (name === '' || name === state.from) return idle()
      const over = board
      const mine = alive
      set({ kind: 'saving', name })
      void post({ repoId, id, name }).then((reply) => {
        if (mine !== alive) return
        if (!reply.ok) {
          warnUnknown('rename', RENAME_ERRORS, reply)
          return idle(refusalText(RENAME_ERRORS, reply.message))
        }
        ahead = board === over ? { name: reply.data.name, over } : undefined
        idle()
      })
    },
    cancel() {
      if (state.kind === 'editing') idle()
    },
    seen(next, nextId) {
      board = next
      id = nextId
      if (ahead && ahead.over !== next) ahead = undefined
    },
    dispose() {
      alive++
    },
  }
}
