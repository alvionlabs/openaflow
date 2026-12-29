import type { AgentTimeline, Board } from '@openaflow/model'
import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { AGENT_ID } from '../board/agent-timeline.ts'
import { actionGuard, readGuard, requestGuard } from './guard.ts'
import type { AddRepoError } from '../repos/repos-config.ts'
import { createToolRoutes, type ToolRoutesDeps } from './routes/tool-routes.ts'
import { createViewRoutes } from './routes/view-routes.ts'
import type { ViewLinks } from './view-links.ts'

export const PING_MS = 15_000
/** The largest request body `/api/actions/*` and `POST /api/repos` take. Every real one is under 1 KB. */
export const BODY_LIMIT = 64 * 1024

/**
 * The header of `GET /api/health` that names this server start, so the page can notice a restart that no check saw
 * fail. Its own random value, never from the token or a view id, and no route takes it: the route needs no token.
 */
export const START_HEADER = 'X-OpenAFlow-Start'

/** Where the routes get the Board. The board watcher is one. */
export type BoardSource = {
  board(): Board
  subscribe(fn: (b: Board) => void): () => void
  rebuild(): Promise<void>
}

export type AppDeps = {
  /** The API and web ports: the only ones the request guard lets in. */
  ports: readonly number[]
  source: BoardSource
  addRepo: (path: string) => Promise<{ path: string } | { error: AddRepoError }>
  /** One board agent's tool timeline; undefined when it isn't on the Board or its file is gone. */
  timeline: (repoId: string, agentId: string) => Promise<AgentTimeline | undefined>
  pingMs?: number
  /** The per-launch session token every action request must carry. */
  token: string
  /**
   * The desktop server: the board, its events, and the timeline need the token too, as the tool list does. Dev and a
   * plain `pnpm start` leave them open, because a browser's EventSource can't send a header.
   */
  guardReads?: boolean
  /** The action routes, mounted at /api/actions behind the action guard. */
  actions?: Hono
  /** The built web app (production), mounted after every API route and behind the request guard. With none, a page route gets 404. */
  web?: Hono | undefined
  /** The tool finder (production), for `GET /api/tools` and `POST /api/actions/tool-path`. With none, neither route exists: 404. */
  tools?: ToolRoutesDeps | undefined
  /** The saved-screen route (`createScreenRoutes`), mounted at /api/sessions behind the read guard. With none: 404. */
  screens?: Hono | undefined
  /** `GET /api/settings` (`createSettingsRead`), mounted at /api/settings behind the read guard. With none: 404. */
  settings?: Hono | undefined
  /** `GET /api/archive/<id>` (`createArchiveRead`), mounted at /api/archive behind the read guard. With none: 404. */
  archive?: Hono | undefined
  /**
   * The view ids (`createViewLinks`), one map per server start, so every app built from it keeps its ids. With it,
   * `POST /api/view` (behind the action guard) and `GET /view/*` (no token) exist, before the web app. With none: 404.
   */
  views?: ViewLinks | undefined
}

/**
 * Whether `<repo>/.openaflow` exists as anything: a folder, a file, or a link, a broken one too (`lstat`, not `stat`).
 * The page sets it up only when this is false, and setup refuses the same cases (setup-routes.ts).
 */
export const hasOpenaflow = (repo: string): Promise<boolean> => exists(repo, '.openaflow')

/**
 * Whether `<repo>/pod-docs` exists as anything, by the same rule. Setup hides a `pod-docs/` repo's runs from the board,
 * so the page sets up with no question only when this is false (decisions.md, 2026-11-24).
 */
export const hasPodDocs = (repo: string): Promise<boolean> => exists(repo, 'pod-docs')

async function exists(repo: string, name: string): Promise<boolean> {
  try {
    await lstat(path.join(repo, name))
    return true
  } catch (err) {
    // Only a missing name is false: an unreadable repo folder must not lead to a write in it, or to one with no question.
    return (err as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

const ADD_REPO_STATUS = { 'not absolute': 400, 'not a local path': 400, 'not a directory': 400, 'already registered': 409, 'config unreadable': 500 } as const

/**
 * The HTTP app. Routes live under /api; the web dev server proxies to it. Every
 * route sits behind the request guard, and `actions` (mounted at /api/actions)
 * and `POST /api/repos` also behind a 64 KB body limit (413) and the action
 * guard (a POST of a JSON object with the session token). With no `actions`,
 * a request past it gets 404. Any other path is a 404 with a JSON body; with
 * `web`, the web app answers it.
 */
export function createApp(deps: AppDeps): Hono {
  const pingMs = deps.pingMs ?? PING_MS
  const app = new Hono()
  app.use('*', requestGuard({ ports: deps.ports }))
  // `/api/actions/*` also matches the bare `/api/actions`.
  const guard = actionGuard({ ports: deps.ports, token: deps.token })
  // After the request guard's Host and Origin checks, before the action guard reads the body.
  const limit = bodyLimit({ maxSize: BODY_LIMIT, onError: (c) => c.json({ error: 'payload too large' }, 413) })
  app.use('/api/actions/*', limit, guard)
  // Adding a repo makes the board read its files and run gh in it, so it's guarded like an action.
  app.use('/api/repos', limit, guard)
  // A view id lets any program read a state folder until the server stops: only the app's own page may ask for one.
  app.use('/api/view', limit, guard)
  if (deps.actions) app.route('/api/actions', deps.actions)
  if (deps.tools) {
    app.use('/api/tools', readGuard({ ports: deps.ports, token: deps.token }))
    app.route('/', createToolRoutes(deps.tools))
  }
  if (deps.screens) {
    // Screen text can hold what the user typed: the token is required, as for the tool list.
    app.use('/api/sessions/*', readGuard({ ports: deps.ports, token: deps.token }))
    app.route('/api/sessions', deps.screens)
  }
  if (deps.settings) {
    // The settings name programs a session starts with: the token is required, as for the tool list.
    app.use('/api/settings', readGuard({ ports: deps.ports, token: deps.token }))
    app.route('/api/settings', deps.settings)
  }
  if (deps.archive) {
    // An archived run's name can be the user's own text: the token is required, as for the tool list.
    app.use('/api/archive/*', readGuard({ ports: deps.ports, token: deps.token }))
    app.route('/api/archive', deps.archive)
  }
  // One app is built per server start (start-server.ts), so this is one id per start.
  const startId = randomUUID()
  // In a header: checks outside the page compare the body exactly.
  app.get('/api/health', (c) => c.json({ ok: true }, 200, { [START_HEADER]: startId }))

  if (deps.guardReads) {
    // The Board and the transcripts tell what the human works on: only the app's own page may read them.
    const reads = readGuard({ ports: deps.ports, token: deps.token })
    app.use('/api/board', reads)
    app.use('/api/events', reads)
    app.use('/api/agents/*', reads)
  }

  app.get('/api/board', (c) => c.json(deps.source.board()))

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      // Boards are written in order, one at a time; a client that left gets no more.
      let queue: Promise<void> = Promise.resolve()
      const send = (b: Board) => {
        queue = queue.then(() => stream.writeSSE({ event: 'board', data: JSON.stringify(b) })).catch(() => {})
      }
      send(deps.source.board())
      const unsubscribe = deps.source.subscribe(send)
      const ping = setInterval(() => {
        queue = queue.then(() => stream.write(': ping\n\n')).then(
          () => {},
          () => {},
        )
      }, pingMs)
      await new Promise<void>((resolve) => {
        const stop = () => {
          clearInterval(ping)
          unsubscribe()
          resolve()
        }
        if (stream.aborted) stop()
        else stream.onAbort(stop)
      })
    }),
  )

  app.get('/api/agents/:repoId/:agentId/timeline', async (c) => {
    const { repoId, agentId } = c.req.param()
    const timeline = AGENT_ID.test(agentId) ? await deps.timeline(repoId, agentId) : undefined
    return timeline ? c.json(timeline) : c.json({ error: 'not found' }, 404)
  })

  app.post('/api/repos', async (c) => {
    // The action guard has checked the type, the token, and that the body is a JSON object.
    const repoPath = ((await c.req.json()) as { path?: unknown }).path
    if (typeof repoPath !== 'string') return c.json({ error: 'bad request' }, 400)

    let result: Awaited<ReturnType<AppDeps['addRepo']>>
    try {
      result = await deps.addRepo(repoPath)
    } catch {
      return c.json({ error: 'config unwritable' }, 500)
    }
    if ('error' in result) return c.json({ error: result.error }, ADD_REPO_STATUS[result.error])
    // The new repo is on the board, and sent to every client, before the 201.
    await deps.source.rebuild()
    const [openaflow, podDocs] = await Promise.all([hasOpenaflow(result.path), hasPodDocs(result.path)])
    return c.json({ path: result.path, openaflow, podDocs }, 201)
  })

  // Before the web app: every `/view` path is answered here, so none falls through to the page.
  if (deps.views) app.route('/', createViewRoutes({ board: () => deps.source.board(), links: deps.views, ports: deps.ports }))
  if (deps.web) app.route('/', deps.web)
  // In dev no web app is mounted: an unknown path is JSON, as web-app.ts answers /api/* in production.
  app.notFound((c) => c.json({ error: 'not found' }, 404))

  return app
}
