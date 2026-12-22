import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { createSetupGate } from './setup-client.ts'
import { SETUP_NOTE, setupRows, type SetupRow, type SetupState, type ToolName } from './setup-view.ts'
import { DotLine } from '../../components/DotLine.tsx'
import { Status } from '../../components/Status.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
import { Input } from '../../components/ui/Input.tsx'
import { ReloadBanner } from '../../components/ReloadBanner.tsx'
import type { ReloadFlag } from '../../reload-flag.ts'

type Gate = ReturnType<typeof createSetupGate>

/** Shows its children (the board) only once the gate says board, so nothing in them starts before that. */
export function SetupGate({ children }: { children: ReactNode }) {
  const [gate] = useState(() => createSetupGate())
  const state = useSyncExternalStore(gate.subscribe, gate.state)
  useEffect(() => gate.start(), [gate])
  if (state.view === 'checking') return null
  if (state.view === 'setup') return <SetupScreen setup={state.setup} gate={gate} />
  return <>{children}</>
}

/** The setup check: a page with no sidebar, shown in place of the board while a tool isn't found. */
export function SetupScreen({ setup, gate, reloadFlag }: { setup: SetupState; gate: Pick<Gate, 'save' | 'recheck'>; reloadFlag?: ReloadFlag }) {
  return (
    <main className="mx-auto grid max-w-220 min-w-0 content-start gap-8 px-6 pt-12 pb-16">
      {/* The grid gap already spaces the banner from the heading. */}
      <ReloadBanner flag={reloadFlag} className="mb-0" />
      <div className="grid gap-2">
        <h1 className="text-xl leading-tight font-semibold tracking-tight">Setup check</h1>
        <p className="text-sm text-muted-foreground">OpenAFlow needs these tools before it can show your runs.</p>
      </div>
      <ul className="grid border-t">
        {setupRows(setup).map((row) => (
          <Row key={row.tool} row={row} busy={setup.busy} onSave={(text) => void gate.save(row.tool, text)} />
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <Button variant="outline" disabled={setup.busy} onClick={() => void gate.recheck()}>
          Recheck
        </Button>
        {setup.recheckError && <DotLine tone="blocked">{setup.recheckError}</DotLine>}
      </div>
      <p className="max-w-[72ch] text-[0.8125rem] text-muted-foreground">{SETUP_NOTE}</p>
    </main>
  )
}

function Row({ row, busy, onSave }: { row: SetupRow; busy: boolean; onSave: (text: string) => void }) {
  return (
    // One grid per row with the same tracks, so each column lines up from row to row.
    <li className="grid grid-cols-[88px_56px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b py-3" data-slot="setup-row">
      <Status tone={row.cls} className="justify-self-start">
        {row.word}
      </Status>
      <span className="font-mono text-sm font-medium">{row.tool}</span>
      {/* A tool with no field: its path takes the field's room too. */}
      <div className={cn('min-w-0 text-sm wrap-anywhere text-muted-foreground', !row.field && 'col-[3/-1]')}>
        {row.path !== undefined && <div className="font-mono text-[0.8125rem]">{row.path}</div>}
        {row.fix && (
          <div>
            {row.fix.lead}
            {row.fix.link && (
              <a href={row.fix.link.href} target="_blank" rel="noreferrer">
                {row.fix.link.label}
              </a>
            )}
            {row.fix.rest}
          </div>
        )}
      </div>
      {row.field && <PathField tool={row.tool} busy={busy} onSave={onSave} />}
      {row.error && (
        <DotLine tone="blocked" className="col-[3/-1]">
          {row.error}
        </DotLine>
      )}
    </li>
  )
}

function PathField({ tool, busy, onSave }: { tool: ToolName; busy: boolean; onSave: (text: string) => void }) {
  const [text, setText] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave(text)
  }
  return (
    <form className="flex min-w-0 items-center gap-2" onSubmit={submit}>
      <Input
        className="flex-1"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Path to ${tool}`}
        aria-label={`Path to ${tool}`}
        spellCheck={false}
      />
      <Button type="submit" variant="outline" size="sm" disabled={busy}>
        Save
      </Button>
    </form>
  )
}
