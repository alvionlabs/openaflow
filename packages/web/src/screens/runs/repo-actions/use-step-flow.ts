// One run's step button, held by the screen: the Next step card and the Waiting tab share it, so a step that moves from one
// to the other keeps its press. Glue: the rules are in resume-flow.ts.

import { useEffect, useMemo, useState } from 'react'
import type { RunStep, RunSummary } from '@openaflow/model'
import { SETTINGS_HASH } from '../sessions/new-session-flow.ts'
import { createStepFlow, stepId, STEP_IDLE, type Sent, type StepState } from './resume-flow.ts'

export type StepControl = {
  state: StepState
  press(step: RunStep): void
  openSettings(): void
  /** The last word Claude received from a press on this run. */
  sent?: Sent
}

/** `step`: the selected run's, wherever it shows. Undefined for a row with no run. */
export function useStepFlow(run: RunSummary | undefined, step: RunStep | undefined, go: (hash: string) => void): StepControl | undefined {
  // What the flow of one run said. Another run's flow never shows here, also when its answer comes late.
  const [said, setSaid] = useState<{ of: object; state: StepState; sent?: Sent } | undefined>()
  const repoId = run?.repoId
  const plan = run?.plan
  const flow = useMemo(() => {
    if (repoId === undefined || plan === undefined) return undefined
    const of = {}
    const steps = createStepFlow({ repoId, run: plan }, (state) => setSaid((s) => ({ ...(s?.of === of ? s : {}), of, state })), {
      onSent: (sent) => setSaid({ of, state: STEP_IDLE, sent }),
    })
    return { of, ...steps }
  }, [repoId, plan])
  useEffect(() => () => flow?.dispose(), [flow])
  const id = stepId(step)
  useEffect(() => {
    if (run) flow?.board(step, run.state)
  }, [flow, id, run?.state])
  if (!flow) return undefined
  const own = said?.of === flow.of ? said : undefined
  return { state: own?.state ?? STEP_IDLE, press: flow.press, openSettings: () => go(SETTINGS_HASH), ...(own?.sent ? { sent: own.sent } : {}) }
}
