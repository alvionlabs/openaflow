// The button that moves a stopped run on, and what its last press came to. The card draws it as its main button; a Waiting
// row draws it small and outlined. Glue: the rules are in resume-flow.ts.

import type { RunStep } from '@openaflow/model'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { DotLine } from '../../../components/DotLine.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { stepView } from '../repo-actions/resume-flow.ts'
import type { StepControl } from '../repo-actions/use-step-flow.ts'
import { WrapperErrorBox } from '../sessions/WrapperErrorBox.tsx'

type ButtonProps = { step: RunStep; control: StepControl } & Pick<Parameters<typeof Button>[0], 'variant' | 'size'>

export function NextStepButton({ step, control, ...look }: ButtonProps) {
  const view = stepView(control.state, step)
  return (
    <Button {...look} disabled={view.disabled} onClick={() => control.press(step)}>
      {view.label}
    </Button>
  )
}

/** Under the buttons, until the next press or until the run moves on. */
export function NextStepMessage({ step, control }: { step: RunStep; control: StepControl }) {
  const { message } = stepView(control.state, step)
  if (!message) return null
  if (message.wrapper) return <WrapperErrorBox title={message.text} wrapper={message.wrapper} onOpenSettings={control.openSettings} />
  if (message.tone === 'blocked') return <AlertMessage message={message.text} />
  return (
    <DotLine tone="needs-you" role="alert" className="max-w-[72ch] text-sm wrap-anywhere">
      {message.text}
    </DotLine>
  )
}
