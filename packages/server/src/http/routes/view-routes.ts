// The file viewer's two routes. `POST /api/view` gives a state folder's view id; app.ts puts it behind the 64 KB
// body limit and the action guard. `GET /view/<id>/<path>` serves one file of that folder with no token, sandboxed,
// and framable only by the app's own origins. It answers every `/view` path itself, so none reaches the web app.
// The rules and why are in .openaflow/workflows/claude-pod/state/sprints/archive/file-viewer.md (§2–§5).

import type { Board, BoardRepo } from '@openaflow/model'
import { Hono, type Context } from 'hono'
import { markdownPage } from '../markdown-page.ts'
import type { ViewLinks } from '../view-links.ts'
import { readViewFile, stateFolderReal } from '../../repos/view-files.ts'

export type ViewRouteDeps = {
  /** The current Board. */
  board(): Board
  links: ViewLinks
  /** The request guard's ports: the origins that may frame a view page. */
  ports: readonly number[]
}

const ID = /^[0-9a-f]{32}$/

/** A repo's state folders: `pod-docs` with no `.openaflow/`, else each workflow's `stateDir`. */
export const stateFolders = (repo: BoardRepo): string[] => (repo.model.openaflow ? (repo.model.workflows ?? []).map((w) => w.stateDir) : ['pod-docs'])

/** The headers of every `/view` answer. No `X-Frame-Options`: `frame-ancestors` names who may frame it. */
export function viewHeaders(ports: readonly number[]): Record<string, string> {
  const origins = ports.flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]).join(' ')
  return {
    'Content-Security-Policy': `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors ${origins}`,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  }
}

/**
 * The path segments after `/view/<id>/`, each percent-decoded once, from the request's own path (not the router's,
 * which undoes escapes before splitting); undefined for a path that isn't `/view/<id>/<one or more segments>` or has
 * a malformed escape. The segment rules are `readViewFile`'s.
 */
export function viewPath(pathname: string): { id: string; names: string[] } | undefined {
  const parts = pathname.split('/')
  if (parts[0] !== '' || parts[1] !== 'view' || parts.length < 4) return undefined
  const id = parts[2]!
  if (!ID.test(id)) return undefined
  try {
    return { id, names: parts.slice(3).map((p) => decodeURIComponent(p)) }
  } catch {
    return undefined
  }
}

export function createViewRoutes(deps: ViewRouteDeps): Hono {
  const app = new Hono()
  const headers = viewHeaders(deps.ports)

  app.post('/api/view', async (c) => {
    // The action guard has checked the type, the token, and that the body is a JSON object.
    const body = (await c.req.json()) as Record<string, unknown>
    const { repoId, stateDir } = body
    if (typeof repoId !== 'string' || typeof stateDir !== 'string' || Object.keys(body).length !== 2) return c.json({ error: 'bad request' }, 400)
    const withId = deps.board().repos.filter((r) => r.id === repoId)
    if (withId.length > 1) return c.json({ error: 'ambiguous repo' }, 409)
    const repo = withId[0]
    if (!repo) return c.json({ error: 'not on the board' }, 404)
    const real = stateFolders(repo).includes(stateDir) ? await stateFolderReal(repo.path, stateDir) : undefined
    if (real === undefined) return c.json({ error: 'no state folder' }, 404)
    return c.json({ id: deps.links.idFor(real, repo.caseless === true) })
  })

  const serve = async (c: Context): Promise<Response> => {
    const notFound = () => c.json({ error: 'not found' }, 404)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return notFound()
    const asked = viewPath(new URL(c.req.url).pathname)
    const folder = asked && deps.links.folder(asked.id)
    if (!asked || folder === undefined) return notFound()
    // Read at each request, never cached: a file changed on disk answers its new bytes.
    const file = await readViewFile(folder, asked.names)
    if (!file) return notFound()
    const bytes = file.ext === '.md' ? Buffer.from(markdownPage(asked.names[asked.names.length - 1]!, file.bytes.toString('utf8'))) : file.bytes
    // Hono drops the body for a HEAD and keeps these headers.
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': file.type, 'Content-Length': String(bytes.length) } })
  }

  // Every `/view` answer gets the view headers, a 404 too; `/view/*` also matches the bare `/view`. Nothing here sets
  // X-Frame-Options, and the web app's headers never run for these paths.
  app.use('/view/*', async (c, next) => {
    await next()
    for (const [name, value] of Object.entries(headers)) c.res.headers.set(name, value)
  })
  app.all('/view/*', serve)
  return app
}
