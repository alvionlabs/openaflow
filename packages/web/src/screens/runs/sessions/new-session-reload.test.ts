// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRuns, type BoardRepo } from '@openaflow/model'
import { createElement } from 'react'
import { renderDom } from '../../../../test/dom.ts'
import { postAction, RELOAD } from '../../../actions-client.ts'
import { reloadFlag } from '../../../reload-flag.ts'
import { NewSessionDialog } from './NewSessionDialog.tsx'
import { nextSteps } from '../flow/next-step.ts'
import { NextStepCard } from '../flow/NextStepCard.tsx'

// The real start card and the real New session dialog, each with a start that failed on a stale token. Only the
// session hook is replaced, so both open on that failed state.
vi.mock('./NewSessionForm.tsx', async (actual) => {
  const real = await actual<typeof import('./NewSessionForm.tsx')>()
  const noop = () => {}
  const flow = { board: noop, dispose: noop, start: noop, edit: noop, openSettings: noop }
  return { ...real, useNewSession: () => [{ kind: 'idle', error: RELOAD }, flow] }
})

const NOW = Date.UTC(2026, 10, 21, 12)
const repo: BoardRepo = {
  id: 'notes',
  name: 'notes-app',
  path: '/n',
  source: 'registered',
  model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }),
  agents: [],
  prs: [],
  claims: [],
}

// The desktop preload's terminal bridge, as the desktop app has it: the card shows its form.
beforeAll(() => void Object.assign(window, { openaflow: { connectTerminals: () => Promise.resolve() } }))
afterAll(() => void delete (window as { openaflow?: unknown }).openaflow)

beforeAll(async () => {
  await postAction('new-session', {}, { fetch: async () => new Response(JSON.stringify({ error: 'bad token' }), { status: 403 }), token: () => 'k' })
})

describe('New session after a stale token: one Reload on the page', () => {
  it('the Next step start card shows the line with no Reload: the banner is in view', () => {
    expect(reloadFlag.get()).toBe(true)
    const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === undefined)!
    const card = nextSteps(run, repo, NOW)!.card
    expect(card.action.kind).toBe('new-session')
    const dom = renderDom(createElement(NextStepCard, { repo, run, card }))
    expect(dom.getByRole('combobox', { name: 'Start with' })).toBeTruthy()
    expect(dom.getByRole('alert').textContent).toBe('Reload, then try again')
    expect(dom.queryByRole('button', { name: 'Reload' })).toBeNull()
  })

  it('the New session dialog shows exactly one Reload beside the line: it covers the banner', async () => {
    const dom = renderDom(createElement(NewSessionDialog, { repo, onClose: () => {} }))
    await dom.findByRole('dialog', { name: 'New session in notes-app' })
    expect(dom.getByRole('alert').textContent).toContain('Reload, then try again')
    expect(dom.getAllByRole('button', { name: 'Reload' })).toHaveLength(1)
  })
})

describe('New session dialog focus', () => {
  it('opens in the text field, and gives focus back to the header ⋯', async () => {
    const menu = createElement('button', { id: 'run-menu-trigger' }, 'Menu')
    const dom = renderDom(createElement('div', {}, menu, createElement(NewSessionDialog, { repo, onClose: () => {} })))
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByLabelText('What to build')))
    dom.rerender(createElement('div', {}, menu))
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Menu' })))
  })
})
