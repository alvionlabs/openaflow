import { AlertBox } from '../../../components/AlertBox.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import type { WrapperError } from './new-session-flow.ts'

/**
 * The alert box for a run wrapper or stop command refusal (draft section 4): the title, the line, the reason as code
 * (it wraps, whatever its length), and Open settings. Used by the New session page, the step button, and the stop bar.
 */
export function WrapperErrorBox({ title, wrapper, onOpenSettings, id }: { title: string; wrapper: WrapperError; onOpenSettings(): void; id?: string }) {
  return (
    <AlertBox id={id}>
      <div className="grid min-w-0 gap-2 text-sm">
        <p className="font-bold wrap-anywhere text-foreground">{title}</p>
        <p className="text-muted-foreground">{wrapper.line}</p>
        <code className="min-w-0 font-mono text-[0.8125rem] wrap-anywhere whitespace-pre-wrap text-muted-foreground">{wrapper.code}</code>
        <div>
          <Button variant="outline" onClick={onOpenSettings}>
            Open settings
          </Button>
        </div>
      </div>
    </AlertBox>
  )
}
