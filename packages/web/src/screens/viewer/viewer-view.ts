// The viewer screen's view-model (file-viewer §7, §11): which state the screen is in, its back link, its rail, and
// the frame's address. Pure. The frame's address is built here only, from a view id the server gave and a path that
// `runFiles` lists, never from other input: the desktop app does not check a frame's first load (D1).

import { hashFor, runFiles, runName, type Board, type RunFileKind, type RunSummary } from '@openaflow/model'
import { VIEW_ID, type ViewLink } from '../../view-client.ts'

// The screen's words (§11).
export const LOADING = 'Loading…'
export const GONE = "This run isn't on the board anymore."
export const NOT_IN_RUN = "This file isn't in this run."
export const OPEN_IN_BROWSER = 'Open in browser'
export const TRY_AGAIN = 'Try again'
export const FILES = 'Files'
export const CHOOSE_FILE = 'Choose a file'
const HEADINGS: Record<RunFileKind, string> = { report: 'Report', design: 'Design', research: 'Research', plan: 'Plan' }
/** The groups, in the order the list shows them. */
export const KINDS: readonly RunFileKind[] = ['report', 'design', 'research', 'plan']

/** The frame's sandbox: its scripts run, but in an opaque origin, so they can't reach the page or the API (§4). */
export const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox'
/** Keeps the view id out of the frame's requests to other sites. */
export const FRAME_REFERRER = 'no-referrer'

/** Where the page's ask for the view link stands (view-client.ts). */
export type LinkState = { status: 'asking' } | { status: 'ok'; id: string } | { status: 'failed'; message: string; reload?: true }

/** An answer as the screen keeps it: for which repo and folder (`key`), and in which restart epoch it was asked. */
export type LinkAnswer = { key: string; epoch: number; state: LinkState }

/**
 * The answer the screen may use: one for another repo or folder, or one asked before the API's last restart (an
 * older `epoch`, see `dropsLinks`), reads as still asking. So no frame ever gets an id the page knows may be dead.
 */
export const shownLink = (answer: LinkAnswer | undefined, key: string | undefined, epoch: number): LinkState =>
  answer !== undefined && answer.key === key && answer.epoch === epoch ? answer.state : { status: 'asking' }

/** The client's answer as the screen keeps it. */
export const linkState = (link: ViewLink): LinkState =>
  link.ok ? { status: 'ok', id: link.id } : { status: 'failed', message: link.message, ...(link.reload ? { reload: true as const } : {}) }

export type ViewerKey = { repoId: string; plan: string | undefined; file: string }
export type Back = { href: string; label: string }
export type RailRow = { name: string; path: string; href: string; current: boolean }
export type RailGroup = { kind: RunFileKind; heading: string; rows: RailRow[] }
/** `retry`: Try again can help. A stale token can't be fixed by a retry; the Reload banner says what to do. */
export type ViewError = { message: string; retry: boolean }

export type Viewer =
  | { kind: 'loading' }
  | { kind: 'gone'; back: Back }
  | { kind: 'not-in-run'; back: Back; rail: RailGroup[] }
  | {
      kind: 'ready'
      back: Back
      rail: RailGroup[]
      /** The file's name: the frame's title. */
      title: string
      /** What to ask `POST /api/view` for. */
      ask: { repoId: string; stateDir: string }
      /** The frame's address; set only once the id is known. Open in browser is off without it. */
      frame?: string
      error?: ViewError
    }

/** `/view/<id>/<path>`, each segment of the path encoded; undefined for an id the server would never give. */
export function framePath(id: string, path: string): string | undefined {
  if (!VIEW_ID.test(id)) return undefined
  return `/view/${id}/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** The frame's address as an absolute URL on the page's origin, for Open in browser. */
export const openUrl = (frame: string, origin: string): string => new URL(frame, origin).href

/**
 * The viewer's state: loading with no Board; gone when the Board has no such run; not in run when `runFiles` doesn't
 * list the path (a one-off run lists none); else ready, with the frame once `link` gives an id.
 */
export function viewerView(board: Board | undefined, run: RunSummary | undefined, key: ViewerKey, link?: LinkState): Viewer {
  if (!board) return { kind: 'loading' }
  if (!run) {
    const href = `#/${encodeURIComponent(key.repoId)}${key.plan === undefined ? '' : `/${encodeURIComponent(key.plan)}`}`
    return { kind: 'gone', back: { href, label: key.plan ?? key.repoId } }
  }
  const repo = board.repos.find((r) => r.id === run.repoId)
  const back = { href: hashFor(run), label: runName(run, repo) }
  const plan = run.fix === undefined && run.plan !== undefined ? repo?.model.plans.find((p) => p.slug === run.plan) : undefined
  const files = repo && plan ? runFiles(repo.model, plan) : []
  const rail = KINDS.map((kind) => ({
    kind,
    heading: HEADINGS[kind],
    rows: files
      .filter((f) => f.kind === kind)
      .map((f) => ({ name: f.name, path: f.path, href: hashFor(run, 'file', f.path), current: f.path === key.file })),
  })).filter((g) => g.rows.length > 0)
  const open = files.find((f) => f.path === key.file)
  if (!repo || !plan || !open) return { kind: 'not-in-run', back, rail }
  const ready = { kind: 'ready' as const, back, rail, title: open.name, ask: { repoId: repo.id, stateDir: plan.stateDir ?? 'pod-docs' } }
  if (link?.status === 'failed') return { ...ready, error: { message: link.message, retry: link.reload !== true } }
  const frame = link?.status === 'ok' ? framePath(link.id, open.path) : undefined
  return frame === undefined ? ready : { ...ready, frame }
}
