import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Pencil } from 'lucide-react'
import { FieldError } from '../../../components/FieldError.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Textarea } from '../../../components/ui/Textarea.tsx'
import type { RunHeader as Header } from '../flow/plan-view.ts'
import { createRenameFlow, NAME_MAX, shownName, type RenameState } from './rename-flow.ts'

const TITLE = 'text-xl leading-tight font-semibold wrap-anywhere @sm/main:text-2xl'

/**
 * The run's title, renamed in place: a double-click on it, or the pencil button beside it, turns it into a field. Enter
 * or leaving the field saves, Escape cancels. RunHeader keys it by the run's place on the page, so another run
 * starts closed, and a run that is folded into another one keeps the field. With no
 * `rename`, it is the title alone.
 */
export function RunTitle({ title, quiet, rename, titleRef }: { title: string; quiet: boolean; rename?: Header['rename']; titleRef?: Ref<HTMLHeadingElement> | undefined }) {
  const [state, setState] = useState<RenameState>({ kind: 'idle' })
  const [flow] = useState(() => rename && createRenameFlow({ repoId: rename.repoId, id: rename.id }, title, setState))
  const pencil = useRef<HTMLButtonElement>(null)
  /** The field closed by key: the focus goes to the pencil. */
  const byKey = useRef(false)
  const editing = state.kind === 'editing'
  const name = shownName(state, title)

  const id = rename?.id
  useEffect(() => {
    if (id !== undefined) flow?.seen(title, id)
  }, [flow, title, id])
  useEffect(() => () => flow?.dispose(), [flow])
  useLayoutEffect(() => {
    if (!editing && byKey.current) pencil.current?.focus()
    byKey.current = false
  }, [editing])

  return (
    <>
      <div className="group/title flex min-w-0 items-start gap-1">
        <h1
          ref={titleRef}
          className={cn(TITLE, 'min-w-0', quiet && name === title && 'text-muted-foreground', editing && 'sr-only')}
          tabIndex={-1}
          onDoubleClick={flow?.open}
        >
          {name}
        </h1>
        {state.kind === 'editing' && (
          // The margins take back the field's border and padding, so its text sits where the title's did.
          // `!`: the stock field sets a smaller text on wide screens.
          <Textarea
            aria-label="Run name"
            className={cn(TITLE, '-mx-[9px] -my-[3px] min-h-0 flex-1 resize-none px-2 py-0.5 text-xl! @sm/main:text-2xl!')}
            rows={1}
            maxLength={NAME_MAX}
            defaultValue={state.from}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const field = e.currentTarget
              // A name is one line: pasted line breaks and tabs become spaces, where the user sees them.
              if (/[\p{Cc}\u2028\u2029]/u.test(field.value)) field.value = field.value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
              e.preventDefault()
              if (e.key === 'Enter' && e.shiftKey) return
              byKey.current = true
              if (e.key === 'Enter') flow?.save(e.currentTarget.value)
              else flow?.cancel()
            }}
            // A blur that leaves the field focused is the window's: the user went to copy a name, and the field waits.
            onBlur={(e) => {
              if (document.activeElement !== e.currentTarget) flow?.save(e.currentTarget.value)
            }}
          />
        )}
        {flow && (
          <Button
            ref={pencil}
            variant="ghost"
            size="icon-sm"
            aria-label="Rename run"
            aria-disabled={state.kind === 'saving'}
            // While the field is open, it keeps its place, so the field's lines break as the title's did. No transition of
            // visibility: a button that is still hidden takes no focus, and the focus comes here as the field closes.
            className={cn(
              'relative -my-0.5 text-muted-foreground opacity-0 transition-[color,background-color,opacity] group-focus-within/title:opacity-100 group-hover/title:opacity-100 [@media(hover:none)]:opacity-100 [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-2',
              editing && 'invisible',
            )}
            onClick={flow.open}
          >
            <Pencil />
          </Button>
        )}
      </div>
      {state.kind === 'idle' && state.error !== undefined && <FieldError className="mt-1">{state.error}</FieldError>}
    </>
  )
}
