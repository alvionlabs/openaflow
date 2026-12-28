// The Archive's requests. Every failure comes back as a value, never as a throw.

import type { ArchivedPage } from '@openaflow/model'
import { postAction, savedScreen } from '../../actions-client.ts'
import { apiFetch } from '../../api-transport.ts'
import { staleToken } from '../../reload-flag.ts'

/** Marks these runs as seen. A failure says nothing: they stay new, and the next visit posts them again. */
export const postSeen = (ids: string[]) => postAction('archive-seen', { ids })

export type ArchivedRead = { page: ArchivedPage; screen?: string } | { failed: 'not there' | 'not read' }

/** One archived run, with the last screen of its session when there is one. */
export async function readArchived(id: string): Promise<ArchivedRead> {
  const send = apiFetch()
  if (!send) return { failed: 'not read' }
  try {
    const res = await send(`/api/archive/${encodeURIComponent(id)}`, { method: 'GET' })
    if (res.status === 404) return { failed: 'not there' }
    const body = (await res.json()) as ArchivedPage & { error?: unknown }
    if (res.status === 403) staleToken(403, body.error)
    if (res.status !== 200) return { failed: 'not read' }
    const screen = body.session === undefined ? undefined : await savedScreen(body.session)
    return { page: body, ...(screen === undefined ? {} : { screen }) }
  } catch {
    return { failed: 'not read' }
  }
}

/** Puts a run that the user archived back in the sidebar. A run that is live by now answers the same. */
export const postRestore = (id: string) => postAction('restore-run', { id })
