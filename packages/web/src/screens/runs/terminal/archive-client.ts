// The `archive-run` request. Its refusal says why the run's session can't end, which `postAction` drops. Every failure comes
// back as a value, never as a throw.

import type { ArchiveRunResult, SessionWhy } from '@openaflow/model'
import { NEED_RELOAD, RESTARTED, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { apiFetch } from '../../../api-transport.ts'
import { noToken, staleToken } from '../../../reload-flag.ts'

/** The answer of `archive-run`. `why`: with `session at work`. */
export type ArchiveReply = ActionReply<ArchiveRunResult> & { why?: SessionWhy }
export type ArchiveBody = { repoId: string; id: string; by: 'leave' | 'user'; end?: true }

const WHYS: readonly unknown[] = ['works', 'command', 'asks', 'text', 'unknown'] satisfies SessionWhy[]

/** Like `postAction`, and it keeps the refusal's `why`. */
export async function postArchive(body: ArchiveBody): Promise<ArchiveReply> {
  const send = apiFetch()
  if (!send) {
    noToken()
    return { ok: false, status: 0, message: NEED_RELOAD }
  }
  try {
    const res = await send('/api/actions/archive-run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = (await res.json().catch(() => undefined)) as (ArchiveRunResult & { error?: unknown; why?: unknown }) | undefined
    if (res.ok && data) return { ok: true, data }
    if (staleToken(res.status, data?.error)) return { ok: false, status: 403, message: RESTARTED }
    const message = typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`
    return { ok: false, status: res.status, message, ...(WHYS.includes(data?.why) ? { why: data!.why as SessionWhy } : {}) }
  } catch {
    return { ok: false, status: 0, message: UNREACHABLE }
  }
}
