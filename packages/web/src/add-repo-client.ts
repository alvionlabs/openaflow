// Adding a repo: the POST to /api/repos. Its words and the result's type are in add-repo.ts; the Add repo flow
// (screens/runs/repo-actions/add-repo-flow.ts) drives them.

import { NEED_RELOAD, RESTARTED, type ActionDeps } from './actions-client.ts'
import type { AddResult } from './add-repo.ts'
import { apiFetch } from './api-transport.ts'
import { noToken, staleToken } from './reload-flag.ts'

export type PostRepoDeps = ActionDeps

/**
 * POST /api/repos with the page's session token, as the action client sends it. The
 * browser adds the `Origin` header the server's guard checks. No token on the page →
 * nothing is sent and the error asks for a reload; a token from before an API restart →
 * the same words the actions use.
 */
export async function postRepo(path: string, deps: PostRepoDeps = {}): Promise<AddResult> {
  const send = apiFetch(deps)
  if (!send) {
    noToken(deps.flag)
    return { status: 0, error: NEED_RELOAD }
  }
  const res = await send('/api/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  let error: unknown
  let openaflow: unknown
  let podDocs: unknown
  try {
    const body = (await res.json()) as { error?: unknown; openaflow?: unknown; podDocs?: unknown } | null
    error = body?.error
    openaflow = body?.openaflow
    podDocs = body?.podDocs
  } catch {
    error = undefined
  }
  if (staleToken(res.status, error, deps.flag)) return { status: 403, error: RESTARTED }
  if (typeof error === 'string' && error.length > 0) return { status: res.status, error }
  const result: AddResult = { status: res.status }
  if (typeof openaflow === 'boolean') result.openaflow = openaflow
  if (typeof podDocs === 'boolean') result.podDocs = podDocs
  return result
}
