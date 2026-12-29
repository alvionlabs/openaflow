// The first prompt that the user sent in a session after a moment: neither one that waited since before it, nor a word that
// the app typed, nor one that Claude Code wrote. The hook lines look alike for all of these, so the terminal's keys decide:
// the app's own Enter is no key of the user.

import { sentPrompts, type HookState } from './hook-state.ts'
import type { HookReader } from './session-store.ts'
import type { TerminalChannel } from './terminal-channel.ts'

/** `text`: missing when the hook line was cut. */
export type UserPrompt = { at: number; text?: string }
export type UserPrompts = (marker: string, after: number) => Promise<UserPrompt | undefined>

export type UserPromptsDeps = {
  hooks: Pick<HookReader, 'read' | 'promptText'>
  /** Left out: no terminal host. */
  terminals?: Pick<TerminalChannel, 'keys'> | undefined
  keysMs?: number
}

/** A Board waits for the keys, so not for long. */
const KEYS_MS = 1_000
/** Claude Code handles these itself. Most versions write no prompt line for them. */
const HANDLED = /^\s*(?:\/(?:exit|quit|clear)|exit|quit)\s*$/i

export function createUserPrompts(d: UserPromptsDeps): UserPrompts {
  /** The user's Enters that may have sent a prompt. `undefined`: the session ended, or the host doesn't say. */
  async function enters(marker: string, hook: HookState): Promise<number[] | undefined> {
    if (!d.terminals) return undefined
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<undefined>((r) => (timer = setTimeout(r, d.keysMs ?? KEYS_MS, undefined)))
    const answer = await Promise.race([d.terminals.keys(marker).catch(() => undefined), late])
    clearTimeout(timer)
    const isAnswer = (at: number) => hook.questions.some((q) => q.from <= at && at <= (q.to ?? Number.POSITIVE_INFINITY))
    return answer?.keys.flatMap((k) => (k.kind === 'enter' && !isAnswer(k.at) ? [k.at] : []))
  }

  return async (marker, after) => {
    const hook = await d.hooks.read(marker)
    const later = hook ? sentPrompts(hook).filter((p) => p.at > after) : []
    if (!hook || later.length === 0) return undefined
    const keys = await enters(marker, hook)
    for (const p of later) {
      // With no keys, only a prompt whose Enter can't be from before.
      if (keys ? !keys.some((at) => at > after && at >= p.enterFrom && at <= p.at) : p.enterFrom <= after) continue
      const text = await d.hooks.promptText(marker, p.at)
      if (text === undefined || !HANDLED.test(text)) return { at: p.at, ...(text === undefined ? {} : { text }) }
    }
    return undefined
  }
}
