// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { RESTARTED, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { ADD_ALREADY, ADD_BAD_PATH, CREATED_LINE, PODDOCS_WARNING, SETUP_ALREADY, SETUP_BUSY, SETUP_FAILED, SETUP_MISSING, TRY_AGAIN, RELOAD, type AddResult } from '../../../add-repo.ts'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { AddRepoAdded, AddRepoConfirm, AddRepoForm } from './AddRepoDialog.tsx'
import { ADDED_CLOSE_MS, BRIDGE_FAILED, canAdd, createAddRepoFlow, pathHint, type AddRepoState } from './add-repo-flow.ts'

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** A flow over fakes: `picks` and `posts` answer in order; each call takes the next one. */
function setup(opts: { bridge: boolean }) {
  const picks: ReturnType<typeof deferred<string | null>>[] = []
  const posts: ReturnType<typeof deferred<AddResult>>[] = []
  const pick = vi.fn(() => {
    const d = deferred<string | null>()
    picks.push(d)
    return d.promise
  })
  const post = vi.fn((_path: string) => {
    const d = deferred<AddResult>()
    posts.push(d)
    return d.promise
  })
  const setups: ReturnType<typeof deferred<ActionReply<{ outcome: string }>>>[] = []
  const setupRepo = vi.fn((_path: string) => {
    const d = deferred<ActionReply<{ outcome: string }>>()
    setups.push(d)
    return d.promise
  })
  const onClose = vi.fn()
  const seen: AddRepoState[] = []
  const listeners: ((s: AddRepoState) => void)[] = []
  const flow = createAddRepoFlow({ ...(opts.bridge ? { pick } : {}), post, setupRepo, onClose }, (s) => {
    seen.push(s)
    listeners[0]?.(s)
  })
  const listen = (fn: (s: AddRepoState) => void) => void (listeners[0] = fn)
  return { flow, listen, pick, post, setupRepo, onClose, picks, posts, setups, seen }
}

/** The names of the dialog's buttons, in order; `off` names those turned off. */
const buttons = (dom: Dom) => dom.getAllByRole('button').map((b) => b.textContent)
const off = (dom: Dom) => dom.getAllByRole('button').flatMap((b) => ((b as HTMLButtonElement).disabled ? [b.textContent] : []))

const form = (s: AddRepoState) => {
  if (s.kind !== 'form') throw new Error(`expected the form, got ${s.kind}`)
  return s
}

describe('desktop: the form first', () => {
  it('opens the modal with an empty path and Browse…; no folder dialog until Browse…', async () => {
    const t = setup({ bridge: true })
    expect(t.flow.state()).toEqual({ kind: 'form', path: '', busy: false, canChoose: true })
    expect(canAdd(t.flow.state())).toBe(false)
    await tick()
    expect(t.pick).not.toHaveBeenCalled()
    t.flow.choose()
    expect(t.pick).toHaveBeenCalledTimes(1)
  })

  it('a typed path adds with no folder dialog', () => {
    const t = setup({ bridge: true })
    t.flow.type(' /home/me/repo ')
    void t.flow.add()
    expect(t.pick).not.toHaveBeenCalled()
    expect(t.post).toHaveBeenCalledWith('/home/me/repo')
  })

  it('a picked folder fills the field, posts nothing, turns Add on, and moves focus to Add', async () => {
    const t = setup({ bridge: true })
    t.flow.choose()
    t.picks[0]!.resolve('/home/me/chess-web')
    await tick()
    const s = form(t.flow.state())
    expect(s).toEqual({ kind: 'form', path: '/home/me/chess-web', busy: false, canChoose: true, focus: 'add' })
    expect(canAdd(s)).toBe(true)
    expect(t.post).not.toHaveBeenCalled()
    expect(t.onClose).not.toHaveBeenCalled()
  })

  it('a picked folder clears a path error, so Add turns on', async () => {
    const t = setup({ bridge: true })
    t.flow.type('/home/me/chess-web')
    void t.flow.add()
    t.posts[0]!.resolve({ status: 409, error: 'already registered' })
    await tick()
    expect(canAdd(t.flow.state())).toBe(false)
    t.flow.choose()
    t.picks[0]!.resolve('/home/me/ytb-feed')
    await tick()
    const s = form(t.flow.state())
    expect(s).toMatchObject({ path: '/home/me/ytb-feed', busy: false })
    expect(s.error).toBeUndefined()
    expect(s.pathError).toBeUndefined()
    expect(canAdd(s)).toBe(true)
    expect(t.post).toHaveBeenCalledTimes(1)
  })

  it('a picked folder clears a system error too', async () => {
    const t = setup({ bridge: true })
    t.flow.choose()
    t.picks[0]!.reject(new Error('dialog failed'))
    await tick()
    t.flow.choose()
    t.picks[1]!.resolve('/home/me/chess-web')
    await tick()
    expect(form(t.flow.state()).error).toBeUndefined()
  })

  for (const answer of [null, '']) {
    it(`a cancelled pick (${JSON.stringify(answer)}) changes nothing and gives focus back to Browse…`, async () => {
      const t = setup({ bridge: true })
      t.flow.type('/home/me/chess-web')
      void t.flow.add()
      t.posts[0]!.resolve({ status: 409, error: 'already registered' })
      await tick()
      const before = form(t.flow.state())
      t.flow.choose()
      t.picks[0]!.resolve(answer)
      await tick()
      expect(t.flow.state()).toEqual({ ...before, focus: 'browse' })
      expect(canAdd(t.flow.state())).toBe(false)
      expect(t.post).toHaveBeenCalledTimes(1)
      expect(t.onClose).not.toHaveBeenCalled()
    })
  }

  for (const word of ['forbidden', 'dialog failed']) {
    it(`a pick that fails (${word}) shows the type-the-path message in the box and keeps the path`, async () => {
      const t = setup({ bridge: true })
      t.flow.type('/home/me/chess-web')
      t.flow.choose()
      t.picks[0]!.reject(new Error(word))
      await tick()
      const s = form(t.flow.state())
      expect(BRIDGE_FAILED).toBe("The folder dialog didn't open. You can type the path")
      expect(s).toMatchObject({ path: '/home/me/chess-web', busy: false, error: BRIDGE_FAILED, focus: 'path' })
      expect(s.pathError).toBeUndefined()
      expect(canAdd(s)).toBe(true)
      expect(t.post).not.toHaveBeenCalled()
      expect(t.onClose).not.toHaveBeenCalled()
    })
  }

  it('while a pick is out the modal is busy: Add, Browse…, Cancel, and typing do nothing', async () => {
    const t = setup({ bridge: true })
    t.flow.type('/home/me/old')
    t.flow.choose()
    expect(form(t.flow.state()).busy).toBe(true)
    expect(canAdd(t.flow.state())).toBe(false)
    void t.flow.add()
    t.flow.choose()
    t.flow.cancel()
    t.flow.type('/x')
    expect(t.post).not.toHaveBeenCalled()
    expect(t.pick).toHaveBeenCalledTimes(1)
    expect(t.onClose).not.toHaveBeenCalled()
    expect(form(t.flow.state()).path).toBe('/home/me/old')
    t.picks[0]!.resolve('/home/me/new')
    await tick()
    expect(form(t.flow.state())).toMatchObject({ path: '/home/me/new', busy: false })
  })

  it('Add after a pick posts that path; 201 closes', async () => {
    const t = setup({ bridge: true })
    t.flow.choose()
    t.picks[0]!.resolve('E:\\code\\chess-web')
    await tick()
    const added = t.flow.add()
    expect(t.post).toHaveBeenCalledTimes(1)
    expect(t.post).toHaveBeenCalledWith('E:\\code\\chess-web')
    expect(form(t.flow.state()).busy).toBe(true)
    t.posts[0]!.resolve({ status: 201 })
    await added
    expect(t.onClose).toHaveBeenCalledTimes(1)
    expect(t.flow.state().kind).toBe('closed')
  })

  it('Add after a pick, refused as already added: the inline path error, the path kept, Add off', async () => {
    const t = setup({ bridge: true })
    t.flow.choose()
    t.picks[0]!.resolve('E:\\code\\chess-web')
    await tick()
    const added = t.flow.add()
    t.posts[0]!.resolve({ status: 409, error: 'already registered' })
    await added
    const s = form(t.flow.state())
    // Add was off while busy, so focus goes back to the field to fix the path.
    expect(s).toMatchObject({ path: 'E:\\code\\chess-web', busy: false, error: ADD_ALREADY, pathError: true, canChoose: true, focus: 'path' })
    expect(canAdd(s)).toBe(false)
    expect(t.onClose).not.toHaveBeenCalled()
  })

  it('Add after a pick that throws (board out of reach): the box says try again, Add on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = setup({ bridge: true })
    t.flow.choose()
    t.picks[0]!.resolve('E:\\code\\chess-web')
    await tick()
    const added = t.flow.add()
    t.posts[0]!.reject(new TypeError('Failed to fetch'))
    await added
    const s = form(t.flow.state())
    expect(s).toMatchObject({ path: 'E:\\code\\chess-web', error: TRY_AGAIN, busy: false, focus: 'path' })
    expect(s.pathError).toBeUndefined()
    expect(canAdd(s)).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(UNREACHABLE))
    warn.mockRestore()
  })

  it('after close, nothing more happens', async () => {
    const t = setup({ bridge: true })
    t.flow.cancel()
    t.flow.type('x')
    void t.flow.add()
    t.flow.choose()
    t.flow.cancel()
    expect(t.post).not.toHaveBeenCalled()
    expect(t.pick).not.toHaveBeenCalled()
    expect(t.onClose).toHaveBeenCalledTimes(1)
    expect(t.flow.state().kind).toBe('closed')
  })
})

describe('browser path field', () => {
  it('opens the empty field at once, with no Browse…; choose does nothing', () => {
    const t = setup({ bridge: false })
    const s = form(t.flow.state())
    expect(s).toEqual({ kind: 'form', path: '', busy: false, canChoose: false })
    t.flow.choose()
    expect(t.flow.state()).toEqual(s)
  })

  it('blank keeps Add off and posts nothing', () => {
    const t = setup({ bridge: false })
    expect(canAdd(t.flow.state())).toBe(false)
    t.flow.type('   ')
    expect(canAdd(t.flow.state())).toBe(false)
    void t.flow.add()
    expect(t.post).not.toHaveBeenCalled()
    t.flow.type('/home/me/repo')
    expect(canAdd(t.flow.state())).toBe(true)
  })

  it('the path is trimmed', () => {
    const t = setup({ bridge: false })
    t.flow.type('  /home/me/repo\t')
    void t.flow.add()
    expect(t.post).toHaveBeenCalledWith('/home/me/repo')
    expect(form(t.flow.state()).path).toBe('  /home/me/repo\t')
  })

  it('a second Add while posting sends nothing, and the modal is busy', async () => {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    void t.flow.add()
    expect(form(t.flow.state()).busy).toBe(true)
    expect(canAdd(t.flow.state())).toBe(false)
    void t.flow.add()
    t.flow.cancel()
    expect(t.post).toHaveBeenCalledTimes(1)
    expect(t.onClose).not.toHaveBeenCalled()
    t.posts[0]!.resolve({ status: 400, error: 'not a directory' })
    await tick()
    expect(form(t.flow.state())).toMatchObject({ busy: false, error: ADD_BAD_PATH })
    // Typing clears the error; Add then sends again.
    t.flow.type('/home/me/repo2')
    expect(form(t.flow.state()).error).toBeUndefined()
    void t.flow.add()
    expect(t.post).toHaveBeenCalledTimes(2)
  })

  it('an error turns Add off; a change to the path turns it on again', async () => {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    void t.flow.add()
    t.posts[0]!.resolve({ status: 409, error: 'already registered' })
    await tick()
    const s = form(t.flow.state())
    expect(s).toMatchObject({ path: '/home/me/repo', busy: false, error: ADD_ALREADY })
    expect(canAdd(s)).toBe(false)
    // Enter (add) does nothing while the error shows.
    void t.flow.add()
    expect(t.post).toHaveBeenCalledTimes(1)
    expect(form(t.flow.state()).busy).toBe(false)
    // A change to the path clears the error and turns Add on.
    t.flow.type('/home/me/repo2')
    expect(form(t.flow.state()).error).toBeUndefined()
    expect(canAdd(t.flow.state())).toBe(true)
    // A change to a blank path clears the error, but Add stays off.
    t.flow.type('  ')
    expect(form(t.flow.state()).error).toBeUndefined()
    expect(canAdd(t.flow.state())).toBe(false)
  })

  it('canAdd: an idle form with a path and no error', () => {
    const base = { kind: 'form', path: '/a', busy: false, canChoose: false } as const
    expect(canAdd(base)).toBe(true)
    expect(canAdd({ ...base, error: ADD_ALREADY, pathError: true })).toBe(false)
    // An error that isn't about the path keeps Add on, so the same path can be tried again.
    expect(canAdd({ ...base, error: TRY_AGAIN })).toBe(true)
    expect(canAdd({ ...base, error: '' })).toBe(true)
    expect(canAdd({ ...base, busy: true })).toBe(false)
    expect(canAdd({ kind: 'closed' })).toBe(false)
  })

  it('Cancel closes; 201 closes', async () => {
    const a = setup({ bridge: false })
    a.flow.cancel()
    expect(a.onClose).toHaveBeenCalledTimes(1)
    expect(a.flow.state().kind).toBe('closed')

    const b = setup({ bridge: false })
    b.flow.type('/home/me/repo')
    void b.flow.add()
    b.posts[0]!.resolve({ status: 201 })
    await tick()
    expect(b.onClose).toHaveBeenCalledTimes(1)
  })

  it('every change reaches onChange', () => {
    const t = setup({ bridge: false })
    t.flow.type('/a')
    expect(t.seen.at(-1)).toEqual(t.flow.state())
  })
})

describe('the path hint', () => {
  it('shows a path in the form of the user\'s own system', () => {
    expect(pathHint('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')).toBe('C:\\code\\my-repo')
    expect(pathHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')).toBe('/Users/you/code/my-repo')
    expect(pathHint('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36')).toBe('/home/you/code/my-repo')
    expect(pathHint('')).toBe('/home/you/code/my-repo')
  })
})

describe('add repo dialog', () => {
  type Form = Extract<AddRepoState, { kind: 'form' }>
  const draw = async (state: Form) => {
    const dom = renderDom(createElement(AddRepoForm, { state, flow: setup({ bridge: state.canChoose }).flow }))
    await dom.findByRole('dialog', { name: 'Add repo' })
    return { dom, field: dom.getByLabelText("The repo folder's full path") as HTMLInputElement }
  }
  /** The whole dialog, as AddRepoDialog wires it, over the fakes of `setup`. */
  function Live({ t }: { t: ReturnType<typeof setup> }) {
    const [state, setState] = useState(t.flow.state())
    t.listen(setState)
    if (state.kind === 'form') return createElement(AddRepoForm, { state, flow: t.flow })
    if (state.kind === 'confirm') return createElement(AddRepoConfirm, { state, flow: t.flow })
    return state.kind === 'added' ? createElement(AddRepoAdded, { state, flow: t.flow }) : null
  }

  it('opens with focus in the path field, and Enter adds', async () => {
    const t = setup({ bridge: true })
    const dom = renderDom(createElement(Live, { t }))
    const field = await dom.findByLabelText("The repo folder's full path")
    await dom.waitFor(() => expect(document.activeElement).toBe(field))
    expect(buttons(dom)).toEqual(['Browse…', 'Cancel', 'Add'])
    expect(off(dom)).toEqual(['Add'])
    await dom.user.keyboard('/home/me/repo{Enter}')
    expect(t.post.mock.calls).toEqual([['/home/me/repo']])
  })

  for (const message of [ADD_ALREADY, ADD_BAD_PATH]) {
    it(`path error "${message}": the field is marked, the error shows under it only, and Add is off`, async () => {
      const { dom, field } = await draw({ kind: 'form', path: '/nope', busy: false, canChoose: true, error: message, pathError: true })
      const errors = dom.getAllByRole('alert')
      expect(errors.map((e) => e.textContent)).toEqual([message])
      expect(errors[0]!.dataset['slot']).toBe('modal-field-error')
      expect(field.getAttribute('aria-invalid')).toBe('true')
      expect(field.getAttribute('aria-describedby')).toBe(errors[0]!.id)
      // Under the field, in its group.
      expect(field.compareDocumentPosition(errors[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(dom.getByText("The repo folder's full path").parentElement!.contains(errors[0]!)).toBe(true)
      expect(off(dom)).toEqual(['Add'])
    })
  }

  for (const message of [TRY_AGAIN, RELOAD, BRIDGE_FAILED]) {
    it(`system error "${message}": in the box only, the field not marked, and Add on`, async () => {
      const { dom, field } = await draw({ kind: 'form', path: '/home/me/repo', busy: false, canChoose: true, error: message })
      const errors = dom.getAllByRole('alert')
      expect(errors.map((e) => e.textContent)).toEqual([message])
      expect(errors[0]!.dataset['slot']).toBe('modal-alert')
      expect(field.hasAttribute('aria-invalid')).toBe(false)
      expect(field.getAttribute('aria-describedby')).toBe(errors[0]!.id)
      expect(off(dom)).toEqual([])
    })
  }

  it('without the bridge: no Browse…, no error, and Add on for a path', async () => {
    const { dom, field } = await draw({ kind: 'form', path: '/home/me/repo', busy: false, canChoose: false })
    expect(buttons(dom)).toEqual(['Cancel', 'Add'])
    expect(off(dom)).toEqual([])
    expect(dom.queryByRole('alert')).toBeNull()
    expect(field.hasAttribute('aria-describedby')).toBe(false)
  })

  it('while busy the field is read-only and every button is off', async () => {
    const { dom, field } = await draw({ kind: 'form', path: '/home/me/repo', busy: true, canChoose: true })
    expect(field.readOnly).toBe(true)
    expect(off(dom)).toEqual(['Browse…', 'Cancel', 'Add'])
  })

  it('a refused Add gives focus back to the field, and a picked folder moves it to Add', async () => {
    const t = setup({ bridge: true })
    const dom = renderDom(createElement(Live, { t }))
    const field = await dom.findByLabelText("The repo folder's full path")
    await dom.user.type(field, '/nope')
    await dom.user.click(dom.getByRole('button', { name: 'Add' }))
    t.posts[0]!.resolve({ status: 409, error: 'already registered' })
    await dom.findByRole('alert')
    await dom.waitFor(() => expect(document.activeElement).toBe(field))
    await dom.user.click(dom.getByRole('button', { name: 'Browse…' }))
    t.picks[0]!.resolve('/home/me/repo')
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Add' })))
  })

  it('each next step opens with focus on its main button, and Create takes it back after a refusal', async () => {
    const t = setup({ bridge: false })
    const dom = renderDom(createElement(Live, { t }))
    await dom.user.type(await dom.findByLabelText("The repo folder's full path"), '/home/me/repo{Enter}')
    t.posts[0]!.resolve({ status: 201, openaflow: false, podDocs: true })
    await dom.findByRole('dialog', { name: 'Create .openaflow/ in this repo?' })
    const create = dom.getByRole('button', { name: 'Create' })
    await dom.waitFor(() => expect(document.activeElement).toBe(create))
    await dom.user.keyboard('{Enter}')
    expect(off(dom)).toEqual(['Not now', 'Create'])
    t.setups[0]!.resolve({ ok: false, status: 500, message: 'setup failed: EIO' })
    await dom.findByRole('alert')
    await dom.waitFor(() => expect(document.activeElement).toBe(create))
  })

  it('the added step opens with focus on Close', async () => {
    const t = setup({ bridge: false })
    const dom = renderDom(createElement(Live, { t }))
    await dom.user.type(await dom.findByLabelText("The repo folder's full path"), '/home/me/repo{Enter}')
    t.posts[0]!.resolve({ status: 201, openaflow: false, podDocs: false })
    await dom.waitFor(() => expect(t.setupRepo).toHaveBeenCalled())
    t.setups[0]!.resolve({ ok: false, status: 500, message: 'setup failed: EIO' })
    await dom.findByRole('dialog', { name: 'Repo added' })
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Close' })))
  })
})

describe('an error that is not about the path', () => {
  it('keeps Add on, so you can try the same path again', async () => {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    const added = t.flow.add()
    t.posts[0]!.resolve({ status: 500, error: 'config unreadable' })
    await added
    expect(form(t.flow.state())).toMatchObject({ path: '/home/me/repo', error: TRY_AGAIN })
    expect(canAdd(t.flow.state())).toBe(true)
    // Add again with the same path: it posts, and a 201 closes the modal.
    const again = t.flow.add()
    expect(t.post).toHaveBeenCalledTimes(2)
    expect(t.post).toHaveBeenLastCalledWith('/home/me/repo')
    t.posts[1]!.resolve({ status: 201 })
    await again
    expect(t.onClose).toHaveBeenCalledTimes(1)
  })

  it('a reload message keeps Add on too', async () => {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    const added = t.flow.add()
    t.posts[0]!.resolve({ status: 403, error: RESTARTED })
    await added
    expect(form(t.flow.state())).toMatchObject({ error: RELOAD })
    expect(canAdd(t.flow.state())).toBe(true)
  })
})

describe('the setup confirm after Add', () => {
  /** A flow that has added `/home/me/repo` and got `reply`. */
  async function added(reply: AddResult) {
    const t = setup({ bridge: false })
    t.flow.type(' /home/me/repo ')
    const p = t.flow.add()
    t.posts[0]!.resolve(reply)
    await p
    return t
  }
  const confirm = (s: AddRepoState) => {
    if (s.kind !== 'confirm') throw new Error(`expected the confirm step, got ${s.kind}`)
    return s
  }

  it('asks after add: a 201 with openaflow false moves to the confirm step and does not close', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    expect(t.flow.state()).toEqual({ kind: 'confirm', path: '/home/me/repo', busy: false, warn: true })
    expect(t.onClose).not.toHaveBeenCalled()
    expect(t.setupRepo).not.toHaveBeenCalled()
  })

  it('create sets up: Create posts setup-workflow with the added path, and a 200 closes', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    const done = t.flow.create()
    expect(t.setupRepo).toHaveBeenCalledTimes(1)
    expect(t.setupRepo).toHaveBeenCalledWith('/home/me/repo')
    expect(confirm(t.flow.state()).busy).toBe(true)
    t.setups[0]!.resolve({ ok: true, data: { outcome: 'created' } })
    await done
    expect(t.flow.state()).toEqual({ kind: 'closed' })
    expect(t.onClose).toHaveBeenCalledTimes(1)
  })

  it('create is one post at a time, and Not now waits while it runs', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    const done = t.flow.create()
    void t.flow.create()
    t.flow.notNow()
    expect(t.setupRepo).toHaveBeenCalledTimes(1)
    expect(t.onClose).not.toHaveBeenCalled()
    t.setups[0]!.resolve({ ok: true, data: { outcome: 'created' } })
    await done
    expect(t.onClose).toHaveBeenCalledTimes(1)
  })

  it('not now writes nothing: it closes and posts no setup', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    t.flow.notNow()
    expect(t.flow.state()).toEqual({ kind: 'closed' })
    expect(t.onClose).toHaveBeenCalledTimes(1)
    expect(t.setupRepo).not.toHaveBeenCalled()
    expect(t.post).toHaveBeenCalledTimes(1)
  })

  it('cancel (Escape) at the confirm step is Not now', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    t.flow.cancel()
    expect(t.onClose).toHaveBeenCalledTimes(1)
    expect(t.setupRepo).not.toHaveBeenCalled()
  })

  const failures: [string, ActionReply<{ outcome: string }>, string][] = [
    ['already set up', { ok: false, status: 409, message: 'already set up' }, SETUP_ALREADY],
    ['workflow missing', { ok: false, status: 409, message: 'workflow missing' }, SETUP_MISSING],
    ['setup in progress', { ok: false, status: 409, message: 'setup in progress' }, SETUP_BUSY],
    ['setup failed: EACCES', { ok: false, status: 500, message: 'setup failed: EACCES' }, SETUP_FAILED],
    ['not a repo', { ok: false, status: 404, message: 'not a repo' }, TRY_AGAIN],
    ['a stale token', { ok: false, status: 403, message: RELOAD }, RELOAD],
    ['no connection', { ok: false, status: 0, message: UNREACHABLE }, TRY_AGAIN],
  ]
  for (const [name, reply, words] of failures) {
    it(`setup failure (${name}): the words show, the confirm step stays, and Create works again`, async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const t = await added({ status: 201, openaflow: false, podDocs: true })
      const first = t.flow.create()
      t.setups[0]!.resolve(reply)
      await first
      expect(t.flow.state()).toEqual({ kind: 'confirm', path: '/home/me/repo', busy: false, warn: true, error: words })
      expect(t.onClose).not.toHaveBeenCalled()
      const again = t.flow.create()
      expect(t.setupRepo).toHaveBeenCalledTimes(2)
      t.setups[1]!.resolve({ ok: true, data: { outcome: 'created' } })
      await again
      expect(t.onClose).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })
  }

  it('setup failure: a post that throws reads as a failed setup, and the exact cause goes to the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    const p = t.flow.create()
    t.setups[0]!.reject(new Error('boom'))
    await p
    expect(t.flow.state()).toMatchObject({ kind: 'confirm', busy: false, error: TRY_AGAIN })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  for (const [name, reply] of [['true', { status: 201, openaflow: true }], ['no field', { status: 201 }]] as const) {
    it(`already set up closes: a 201 with openaflow ${name} closes as before, with no setup`, async () => {
      const t = await added(reply)
      expect(t.flow.state()).toEqual({ kind: 'closed' })
      expect(t.onClose).toHaveBeenCalledTimes(1)
      expect(t.setupRepo).not.toHaveBeenCalled()
    })
  }

  it('a refused add (409) never reaches the confirm step', async () => {
    const t = await added({ status: 409, error: 'already registered', openaflow: false })
    expect(t.flow.state().kind).toBe('form')
  })

  it('cancel (Escape) while Create runs does nothing, and the answer still lands', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    const p = t.flow.create()
    t.flow.cancel()
    expect(t.flow.state()).toEqual({ kind: 'confirm', path: '/home/me/repo', busy: true, warn: true })
    expect(t.onClose).not.toHaveBeenCalled()
    t.setups[0]!.resolve({ ok: false, status: 500, message: 'setup failed: EIO' })
    await p
    expect(t.flow.state()).toMatchObject({ kind: 'confirm', busy: false, error: SETUP_FAILED })
  })

  it('create and not now do nothing outside the confirm step', () => {
    const t = setup({ bridge: false })
    void t.flow.create()
    t.flow.notNow()
    expect(t.setupRepo).not.toHaveBeenCalled()
    expect(t.onClose).not.toHaveBeenCalled()
  })

  describe('the dialog', () => {
    type Confirm = Extract<AddRepoState, { kind: 'confirm' }>
    const draw = async (state: Confirm) => {
      const dom = renderDom(createElement(AddRepoConfirm, { state, flow: setup({ bridge: false }).flow }))
      const box = await dom.findByRole('dialog', { name: 'Create .openaflow/ in this repo?' })
      return { dom, box }
    }

    it('the question, the facts under an open Details, then Not now and Create', async () => {
      const { dom, box } = await draw({ kind: 'confirm', path: '/home/me/repo', busy: false, warn: true })
      expect(box.querySelector('details')!.open).toBe(true)
      expect([...box.querySelectorAll('dt, dd')].map((e) => e.textContent)).toEqual(['Folder', '/home/me/repo', 'Creates', '.openaflow/workflows/claude-pod/'])
      expect(dom.getByText(PODDOCS_WARNING)).toBeTruthy()
      expect(buttons(dom)).toEqual(['Not now', 'Create'])
      expect(off(dom)).toEqual([])
      expect(dom.queryByRole('alert')).toBeNull()
    })

    it('busy turns both buttons off', async () => {
      const { dom } = await draw({ kind: 'confirm', path: '/r', busy: true })
      expect(off(dom)).toEqual(['Not now', 'Create'])
    })

    it('an error shows once, with Create on; no warn flag, no warning', async () => {
      const { dom } = await draw({ kind: 'confirm', path: '/r', busy: false, error: SETUP_FAILED })
      expect(dom.getAllByRole('alert').map((e) => e.textContent)).toEqual([SETUP_FAILED])
      expect(off(dom)).toEqual([])
      expect(dom.queryByText(PODDOCS_WARNING)).toBeNull()
    })
  })
})

describe('Add repo on a repo with no .openaflow/ and no pod-docs/', () => {
  /** A flow that has posted `/home/me/repo` and got a 201 with `openaflow: false, podDocs: false`. Needs fake timers. */
  async function addedPlain() {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    // Add's promise waits for setup too, so the test lets the answer land instead of awaiting it.
    void t.flow.add()
    t.posts[0]!.resolve({ status: 201, openaflow: false, podDocs: false })
    await vi.advanceTimersByTimeAsync(0)
    return t
  }
  type Added = Extract<AddRepoState, { kind: 'added' }>
  const drawAdded = async (state: Added) => {
    const dom = renderDom(createElement(AddRepoAdded, { state, flow: setup({ bridge: false }).flow }))
    await dom.findByRole('dialog', { name: 'Repo added' })
    return dom
  }

  it('sets up with no question: setup is posted at once, no confirm step, and success closes with the created line', async () => {
    vi.useFakeTimers()
    try {
      const t = await addedPlain()
      expect(t.setupRepo).toHaveBeenCalledTimes(1)
      expect(t.setupRepo).toHaveBeenCalledWith('/home/me/repo')
      // The modal stays busy while setup runs: nothing to press, nothing to cancel.
      expect(t.flow.state()).toMatchObject({ kind: 'form', busy: true })
      t.flow.cancel()
      void t.flow.add()
      expect(t.post).toHaveBeenCalledTimes(1)
      t.setups[0]!.resolve({ ok: true, data: { outcome: 'created' } })
      await vi.advanceTimersByTimeAsync(0)
      expect(t.seen.some((s) => s.kind === 'confirm')).toBe(false)
      expect(t.flow.state()).toEqual({ kind: 'added', path: '/home/me/repo' })
      expect(t.onClose).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(ADDED_CLOSE_MS - 1)
      expect(t.onClose).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(t.flow.state()).toEqual({ kind: 'closed' })
      expect(t.onClose).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sets up with no question: Close or Escape closes the created line at once, and the timer then does nothing', async () => {
    vi.useFakeTimers()
    try {
      const t = await addedPlain()
      t.setups[0]!.resolve({ ok: true, data: { outcome: 'created' } })
      await vi.advanceTimersByTimeAsync(0)
      t.flow.cancel()
      expect(t.onClose).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(ADDED_CLOSE_MS)
      expect(t.onClose).toHaveBeenCalledTimes(1)
      expect(t.seen.filter((s) => s.kind === 'closed')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  const failures: [string, ActionReply<{ outcome: string }> | 'throws', string][] = [
    ['already set up', { ok: false, status: 409, message: 'already set up' }, SETUP_ALREADY],
    ['workflow missing', { ok: false, status: 409, message: 'workflow missing' }, SETUP_MISSING],
    ['setup in progress', { ok: false, status: 409, message: 'setup in progress' }, SETUP_BUSY],
    ['setup failed: EACCES', { ok: false, status: 500, message: 'setup failed: EACCES' }, SETUP_FAILED],
    ['a stale token', { ok: false, status: 403, message: RELOAD }, RELOAD],
    ['no connection', { ok: false, status: 0, message: UNREACHABLE }, TRY_AGAIN],
    ['a post that throws', 'throws', TRY_AGAIN],
  ]
  for (const [name, reply, words] of failures) {
    it(`silent setup failure (${name}): the repo stays added, the words show, and the modal waits for Close`, async () => {
      vi.useFakeTimers()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const t = await addedPlain()
        if (reply === 'throws') t.setups[0]!.reject(new Error('boom'))
        else t.setups[0]!.resolve(reply)
        await vi.advanceTimersByTimeAsync(0)
        expect(t.flow.state()).toEqual({ kind: 'added', path: '/home/me/repo', error: words })
        // The repo was added (201): nothing removes it, and no second add or setup is sent.
        expect(t.post).toHaveBeenCalledTimes(1)
        expect(t.setupRepo).toHaveBeenCalledTimes(1)
        // A failure never closes by itself: the words stay until you close.
        await vi.advanceTimersByTimeAsync(ADDED_CLOSE_MS * 2)
        expect(t.onClose).not.toHaveBeenCalled()
        t.flow.cancel()
        expect(t.onClose).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
        vi.useRealTimers()
      }
    })
  }

  it('the added step: the line as a live status, then one Close button', async () => {
    const dom = await drawAdded({ kind: 'added', path: '/home/me/repo' })
    expect(CREATED_LINE).toBe('Created .openaflow/workflows/claude-pod/')
    expect(dom.getByRole('status').textContent).toBe(CREATED_LINE)
    expect(dom.queryByRole('alert')).toBeNull()
    expect(buttons(dom)).toEqual(['Close'])
  })

  it('the added step after a failed setup: the words in the box, and no created line', async () => {
    const dom = await drawAdded({ kind: 'added', path: '/home/me/repo', error: SETUP_BUSY })
    expect(dom.getAllByRole('alert').map((e) => e.textContent)).toEqual([SETUP_BUSY])
    expect(dom.queryByRole('status')).toBeNull()
    expect(buttons(dom)).toEqual(['Close'])
  })
})

describe('Add repo on a repo with pod-docs/', () => {
  async function added(reply: AddResult) {
    const t = setup({ bridge: false })
    t.flow.type('/home/me/repo')
    const p = t.flow.add()
    t.posts[0]!.resolve(reply)
    await p
    return t
  }
  it('asks with a warning for pod-docs: the confirm step with the warning; Not now writes nothing', async () => {
    const t = await added({ status: 201, openaflow: false, podDocs: true })
    expect(t.flow.state()).toEqual({ kind: 'confirm', path: '/home/me/repo', busy: false, warn: true })
    expect(t.setupRepo).not.toHaveBeenCalled()
    t.flow.notNow()
    expect(t.onClose).toHaveBeenCalledTimes(1)
    expect(t.setupRepo).not.toHaveBeenCalled()
  })

  it('asks with a warning for pod-docs: an answer with no podDocs field asks too (safe side), with the warning', async () => {
    const t = await added({ status: 201, openaflow: false })
    expect(t.flow.state()).toEqual({ kind: 'confirm', path: '/home/me/repo', busy: false, warn: true })
    expect(t.setupRepo).not.toHaveBeenCalled()
  })

  it('openaflow true closes as before, whatever podDocs says', async () => {
    for (const podDocs of [true, false]) {
      const t = await added({ status: 201, openaflow: true, podDocs })
      expect(t.flow.state()).toEqual({ kind: 'closed' })
      expect(t.setupRepo).not.toHaveBeenCalled()
    }
  })
})

describe('buttons and first focus', () => {
  const footer = () => [...document.querySelectorAll('[data-slot="dialog-footer"] button')].map((b) => b.textContent)

  it('each step shows Cancel (or Not now) before its action, and its first focus is unchanged', async () => {
    const t = setup({ bridge: true })
    function Live() {
      const [state, setState] = useState(t.flow.state())
      t.listen(setState)
      if (state.kind === 'form') return createElement(AddRepoForm, { state, flow: t.flow })
      if (state.kind === 'confirm') return createElement(AddRepoConfirm, { state, flow: t.flow })
      return state.kind === 'added' ? createElement(AddRepoAdded, { state, flow: t.flow }) : null
    }
    const dom = renderDom(createElement(Live))
    const field = await dom.findByLabelText("The repo folder's full path")
    await dom.waitFor(() => expect(document.activeElement).toBe(field))
    expect(footer()).toEqual(['Cancel', 'Add'])
    await dom.user.type(field, '/home/me/repo{Enter}')
    t.posts[0]!.resolve({ status: 201, openaflow: false, podDocs: true })
    await dom.findByRole('dialog', { name: 'Create .openaflow/ in this repo?' })
    // The facts, open in the shared Details box.
    const facts = document.querySelector<HTMLDetailsElement>('[data-slot="modal-details"]')
    expect(facts?.open).toBe(true)
    expect([...facts!.querySelectorAll('dt, dd')].map((e) => e.textContent)).toEqual(['Folder', '/home/me/repo', 'Creates', '.openaflow/workflows/claude-pod/'])
    expect(footer()).toEqual(['Not now', 'Create'])
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Create' })))
  })

  it('the added step has one action, Close, with focus', async () => {
    const t = setup({ bridge: false })
    const dom = renderDom(createElement(AddRepoAdded, { state: { kind: 'added', path: '/r' } as never, flow: t.flow }))
    await dom.findByRole('dialog', { name: 'Repo added' })
    expect(footer()).toEqual(['Close'])
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Close' })))
  })
})
