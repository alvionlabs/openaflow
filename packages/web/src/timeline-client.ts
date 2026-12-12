// Screen 3's tool timeline: the GET of /api/agents/:repoId/:agentId/timeline. The loader (timeline-loader.ts) decides
// when to fetch.

import { readFetch, type ApiFetch } from './api-transport.ts'
import type { FetchJson } from './timeline-loader.ts'

/** GET as JSON through the page's own origin, with the token where the build has one; the body only on a 2xx. */
export const fetchJsonVia =
  (fetchFn: ApiFetch = readFetch()): FetchJson =>
  async (url) => {
    const res = await fetchFn(url, { cache: 'no-store' })
    return { status: res.status, body: res.ok ? await res.json() : undefined }
  }
