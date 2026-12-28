// The Archive's requests. Every failure comes back as a value, never as a throw.

import { postAction } from '../../actions-client.ts'

/** Marks these runs as seen. A failure says nothing: they stay new, and the next visit posts them again. */
export const postSeen = (ids: string[]) => postAction('archive-seen', { ids })
