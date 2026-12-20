// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom } from '../../../test/dom.ts'
import type { SetupState, ToolState } from './setup-view.ts'
import { SetupScreen } from './SetupScreen.tsx'

const git: ToolState = { tool: 'git', state: 'found', path: 'C:\\Git\\cmd\\git.exe', source: 'path' }
const missingGh: ToolState = { tool: 'gh', state: 'missing' }
const badClaude: ToolState = { tool: 'claude', state: 'bad-path', path: 'C:\\gone\\claude.cmd', source: 'settings' }
const state = (more: Partial<SetupState> = {}): SetupState => ({ tools: [git, missingGh, badClaude], busy: false, rowErrors: {}, ...more })

const screen = (setup: SetupState, gate = { save: vi.fn(async () => {}), recheck: vi.fn(async () => {}) }) => ({
  gate,
  ...renderDom(createElement(SetupScreen, { setup, gate })),
})

describe('path and recheck', () => {
  it('Enter in a tool\'s path field saves that tool\'s path once', async () => {
    const { user, getByRole, gate } = screen(state())
    await user.type(getByRole('textbox', { name: 'Path to gh' }), 'C:\\gh\\gh.exe{Enter}')
    expect(gate.save).toHaveBeenCalledTimes(1)
    expect(gate.save).toHaveBeenCalledWith('gh', 'C:\\gh\\gh.exe')
  })

  it('a press on Save saves that row\'s path once', async () => {
    const { user, getByRole, getAllByRole, gate } = screen(state())
    await user.type(getByRole('textbox', { name: 'Path to claude' }), 'D:\\c.cmd')
    // The claude row is the second form: its Save is the second Save.
    await user.click(getAllByRole('button', { name: 'Save' })[1]!)
    expect(gate.save).toHaveBeenCalledTimes(1)
    expect(gate.save).toHaveBeenCalledWith('claude', 'D:\\c.cmd')
  })

  it('the path fields and the buttons are the stock parts', () => {
    const { getByRole, getAllByRole } = screen(state())
    expect(getByRole('textbox', { name: 'Path to gh' }).getAttribute('data-slot')).toBe('input')
    expect(getByRole('button', { name: 'Recheck' }).getAttribute('data-slot')).toBe('button')
    for (const b of getAllByRole('button', { name: 'Save' })) expect(b.getAttribute('data-slot')).toBe('button')
  })

  it('Recheck runs the check once', async () => {
    const { user, getByRole, gate } = screen(state())
    await user.click(getByRole('button', { name: 'Recheck' }))
    expect(gate.recheck).toHaveBeenCalledTimes(1)
  })

  it('Save and Recheck are off while busy', async () => {
    const { user, getByRole, getAllByRole, gate } = screen(state({ busy: true }))
    expect((getByRole('button', { name: 'Recheck' }) as HTMLButtonElement).disabled).toBe(true)
    for (const b of getAllByRole('button', { name: 'Save' })) expect((b as HTMLButtonElement).disabled).toBe(true)
    await user.click(getByRole('button', { name: 'Recheck' }))
    expect(gate.recheck).not.toHaveBeenCalled()
  })

  it('a row error and a recheck error show as text', () => {
    const { getByText } = screen(state({ rowErrors: { gh: "That isn't gh" }, recheckError: 'Check failed' }))
    expect(getByText("That isn't gh")).toBeTruthy()
    expect(getByText('Check failed')).toBeTruthy()
  })
})
