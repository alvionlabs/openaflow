// The settings page (settings §8, draft §6): it takes the main column beside the sidebar, with Back. Each change
// saves at once. The rules are in settings-view.ts; this file only wires them.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { FieldError } from '../../components/FieldError.tsx'
import { CopyButton } from '../../components/CopyButton.tsx'
import { AlertMessage } from '../../components/AlertMessage.tsx'
import { loginBridge } from '../../desktop-bridge.ts'
import { Button } from '../../components/ui/Button.tsx'
import { Input } from '../../components/ui/Input.tsx'
import { Label } from '../../components/ui/Label.tsx'
import { Switch } from '../../components/ui/Switch.tsx'
import { readSettings, resetWrapper, saveSettings } from './settings-client.ts'
import { canRetry, createSettingsFlow, pageSections, type FieldName, type FieldState, type SettingsFlow, type SettingsState } from './settings-view.ts'

type Ready = Extract<SettingsState, { kind: 'ready' }>
type Handlers = Pick<SettingsFlow, 'retry' | 'type' | 'commit' | 'escape' | 'toggleLogin' | 'resetWrapper'>

/** The page with its own flow on the real requests and the desktop shell's login calls (none in the browser build). */
export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const [state, setState] = useState<SettingsState>({ kind: 'loading' })
  const [flow] = useState(() =>
    createSettingsFlow({ load: () => readSettings(), save: (c) => saveSettings(c), reset: () => resetWrapper(), login: loginBridge() }, setState),
  )
  useEffect(() => {
    flow.start()
    return () => flow.stop()
  }, [flow])
  return <SettingsPage state={state} flow={flow} onBack={onBack} />
}

const errorId = (name: string) => `settings-${name}-error`

/** A label, its control, an error, and help, 8 px apart (DESIGN.md, Forms and errors). */
const fieldClass = 'grid min-w-0 justify-items-start gap-2'
const labelClass = 'text-sm font-medium'
const helpClass = 'max-w-[72ch] text-sm text-muted-foreground'
const codeClass = 'font-mono text-[0.8125rem] text-foreground'
const noteClass = 'max-w-[72ch] text-sm wrap-anywhere text-muted-foreground'

/** Back, the title, then the sections the view has. */
export function SettingsPage({ state, flow, onBack }: { state: SettingsState; flow: Handlers; onBack: () => void }) {
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <h1 className="text-lg leading-tight font-medium tracking-normal">Settings</h1>
      </div>
      {state.kind === 'loading' && (
        <p className="text-muted-foreground" role="status">
          Loading settings…
        </p>
      )}
      {state.kind === 'failed' && (
        <div className="grid gap-4">
          <AlertMessage message={state.message} />
          {canRetry(state) && (
            <div>
              <Button variant="outline" onClick={flow.retry}>
                Try again
              </Button>
            </div>
          )}
        </div>
      )}
      {state.kind === 'ready' && <Sections state={state} flow={flow} />}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-4" aria-label={title}>
      <h2 className="border-b pb-2 text-lg leading-tight font-medium tracking-normal">{title}</h2>
      {children}
    </section>
  )
}

function Sections({ state, flow }: { state: Ready; flow: Handlers }) {
  const login = state.login
  const shown = pageSections(state.view, login !== undefined)
  const wrapper = state.view.wrapper
  const build = state.view.app?.build
  return (
    <>
      {shown.general && login && (
        <Section title="General">
          <div className={fieldClass}>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Switch
                id="settings-login"
                checked={login.on}
                aria-describedby={login.error ? `settings-login-line ${errorId('login')}` : 'settings-login-line'}
                disabled={login.busy}
                onCheckedChange={flow.toggleLogin}
              />
              <Label htmlFor="settings-login">Open at login</Label>
            </div>
            <small id="settings-login-line" className={helpClass}>
              Start {state.view.app?.name ?? 'OpenAFlow'} in the tray when you sign in.
            </small>
            {login.error && <FieldError id={errorId('login')}>{login.error}</FieldError>}
          </div>
        </Section>
      )}
      <Section title="Terminals">
        <div className={fieldClass}>
          <label className={labelClass} htmlFor="settings-scrollback">
            Scrollback
          </label>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Field name="scrollback" field={state.fields.scrollback} flow={flow} number />
            <span className="text-sm text-muted-foreground">lines per terminal</span>
          </div>
          {state.fields.scrollback.error && <FieldError id={errorId('scrollback')}>{state.fields.scrollback.error}</FieldError>}
          <small className={helpClass}>Kept for the screen you see after a reopen and next to Resume. Applies to new sessions.</small>
        </div>
      </Section>
      {wrapper && shown.wrapper && (
        <Section title="Run wrapper">
          <div className={fieldClass}>
            <label className={labelClass} htmlFor="settings-runWrapper">
              Wrapper command
            </label>
            <Field name="runWrapper" field={state.fields.runWrapper} flow={flow} />
            {state.fields.runWrapper.error && <FieldError id={errorId('runWrapper')}>{state.fields.runWrapper.error}</FieldError>}
            <small className={helpClass}>
              Runs before <code className={codeClass}>claude</code>, with no shell. Placeholders: <code className={codeClass}>{'{runId}'}</code>,{' '}
              <code className={codeClass}>{'{unit}'}</code>. Leave it empty for no wrapper.
            </small>
          </div>
          <div className={fieldClass}>
            <label className={labelClass} htmlFor="settings-stopCommand">
              Stop command
            </label>
            <Field name="stopCommand" field={state.fields.stopCommand} flow={flow} />
            {state.fields.stopCommand.error && <FieldError id={errorId('stopCommand')}>{state.fields.stopCommand.error}</FieldError>}
          </div>
          <div className={fieldClass}>
            <span className={labelClass} id="settings-preview-label">
              Full command for a new session
            </span>
            {/* The command as the server gives it, wrapped anywhere so a long path never overflows. */}
            <div
              className="min-w-0 justify-self-stretch rounded-sm border bg-card px-3 py-2 font-mono text-[0.8125rem] leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground tabular-nums"
              data-slot="settings-preview"
            >
              {wrapper.preview}
            </div>
            {shown.wrapper.fallback !== undefined && (
              <p className={noteClass} data-slot="settings-note">
                {shown.wrapper.fallback}
              </p>
            )}
            {shown.wrapper.stopNote !== undefined && (
              <p className={noteClass} data-slot="settings-note">
                {shown.wrapper.stopNote}
              </p>
            )}
          </div>
          <div className={fieldClass}>
            <div>
              <Button variant="outline" disabled={!shown.wrapper.reset || state.reset.busy} onClick={flow.resetWrapper}>
                Reset to default
              </Button>
              {state.reset.error && (
                <FieldError id={errorId('reset')} className="mt-2">
                  {state.reset.error}
                </FieldError>
              )}
            </div>
          </div>
        </Section>
      )}
      {build !== undefined && (
        <Section title="Version">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <p className="min-w-0 text-sm wrap-anywhere">{build}</p>
            <CopyButton text={build} what="version" />
          </div>
        </Section>
      )}
    </>
  )
}

/** One text field: it saves on a changed blur or Enter, and Escape puts the saved text back. */
export function Field({ name, field, flow, number = false }: { name: FieldName; field: FieldState; flow: Handlers; number?: boolean }) {
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      flow.commit(name, 'enter')
    } else if (e.key === 'Escape') {
      e.preventDefault()
      flow.escape(name)
    }
  }
  return (
    <Input
      id={`settings-${name}`}
      className={number ? 'w-36 font-mono text-sm' : 'font-mono text-sm'}
      type={number ? 'number' : 'text'}
      inputMode={number ? 'numeric' : undefined}
      autoComplete="off"
      spellCheck={false}
      value={field.text}
      readOnly={field.busy}
      aria-invalid={field.invalid ? 'true' : undefined}
      aria-describedby={field.error ? errorId(name) : undefined}
      onChange={(e) => flow.type(name, e.target.value)}
      onBlur={() => flow.commit(name, 'blur')}
      onKeyDown={onKey}
    />
  )
}
