import { describe, expect, it } from 'vitest'
import { RESTARTED } from './actions-client.ts'
import { formView } from './screens/runs/waiting/answer-flow.ts'
import { confirmView as mergeView } from './screens/runs/repo-actions/merge-flow.ts'
import { createStepFlow, stepView } from './screens/runs/repo-actions/resume-flow.ts'
import { afterRecheck, afterSave, type SetupState } from './screens/setup/setup-view.ts'

const SHORT = 'Reload, then try again'

describe('the failed action says only to reload; the banner says why', () => {
  // Each of these shows the action client's message as it came: the client's words are the screen's words.
  it('Merge, Answer, a step, and the setup check show the short line', async () => {
    const word = RESTARTED
    expect(mergeView({ kind: 'error', seq: 1, target: { repoId: 'r', number: 7 }, message: word })?.error).toBe(SHORT)
    expect(formView({ kind: 'error', seq: 1, target: { repoId: 'r', line: 'l' }, text: 'x', message: word })?.error).toBe(SHORT)
    for (const step of [
      { kind: 'send', send: { word: 'continue', key: 'k', marker: 'm' } },
      { kind: 'resume', marker: 'm', word: 'go' },
    ] as const) {
      const flow = createStepFlow({ repoId: 'r', run: 'a' }, () => {}, { post: async () => ({ ok: false, status: 403, message: word }) })
      flow.press(step)
      await new Promise((r) => setTimeout(r, 0))
      expect(stepView(flow.state(), step).message?.text).toBe(SHORT)
    }
    const setup: SetupState = { tools: [], busy: true, rowErrors: {} }
    const saved = afterSave(setup, 'claude', { ok: false, status: 403, message: word })
    expect(saved.view === 'setup' && saved.setup.rowErrors.claude).toBe(SHORT)
    const rechecked = afterRecheck(setup, { ok: false, message: word })
    expect(rechecked.view === 'setup' && rechecked.setup.recheckError).toBe(SHORT)
  })
})
