// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildRepoModel, listRuns, type BoardRepo, type PrStatus, type RunSummary } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture, withAppRuns } from '@openaflow/model/testing'
import { renderDom } from '../../../../test/dom.ts'
import { buttonsIn, elementsIn, partIn, partsIn, statusesIn } from '../../../../test/markup.ts'
import { nextSteps, type NextItem } from '../flow/next-step.ts'
import { AnswerForm } from './AnswerForm.tsx'
import { WaitingTab } from './WaitingTab.tsx'

// chess-web as in next-step.test.ts: plan sparring-ladder on wave 3 of sprint ladder, three PENDING entries for you.
const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`
const T1_BLOCKED = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', "T1 can't reach the rates file.")
const ANSWERED = `${entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'Pick the step size.')} **Answer (human):** 50`

const addQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = `${f[QUEUE]!.trimEnd()}\n${lines.join('\n')}\n`
}
const manual: Edit = (f) => {
  for (const doc of ['pod-docs/plans/sparring-ladder.md', LADDER]) f[doc] = f[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
const t1Pushed: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | #78 | pushed | medium |')
}
const gh = (number: number, state: PrStatus['state']): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
const runOf = (repo: BoardRepo, plan: string | undefined = PLAN): RunSummary => {
  const r = listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((x) => x.plan === plan)
  if (!r) throw new Error(`no run ${plan}`)
  return r
}

/** The markup of each row, by its item key. */
function rowsOf(html: string, items: NextItem[]): Map<string, string> {
  const rows = partsIn(html, 'wait-row')
  expect(rows).toHaveLength(items.length)
  return new Map(items.map((it, i) => [it.key, rows[i]!.html]))
}
const ANSWER = />Answer<\/button>/
const MERGE = />Merge<\/button>/

describe('tab panels', () => {
  it('waiting rows', () => {
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED, ANSWERED)], { prs: [gh(78, 'open')] })
    const run = runOf(repo)
    const steps = nextSteps(run, repo, NOW)!
    // The blocked entry takes the card; the PR, the PENDING entries and the answered one wait in the tab.
    const rest = steps.rest
    const answerable = rest.find((i) => i.tier === 'pending')!
    const info = rest.find((i) => i.tier === 'info')!
    const prItem = rest.find((i) => i.tier === 'merge')!
    expect([answerable, info, prItem].every(Boolean)).toBe(true)

    const html = renderToStaticMarkup(createElement(WaitingTab, { repo, run, items: rest }))
    const rows = rowsOf(html, rest)
    // An answerable entry has Answer; an info entry has none; a PR row has Merge and no Answer.
    expect(rows.get(answerable.key)).toMatch(ANSWER)
    expect(rows.get(answerable.key)).not.toMatch(MERGE)
    expect(rows.get(info.key)).not.toMatch(ANSWER)
    expect(rows.get(info.key)).not.toMatch(MERGE)
    expect(rows.get(prItem.key)).toMatch(MERGE)
    expect(rows.get(prItem.key)).not.toMatch(ANSWER)
    // The info entry keeps your answer in view; nothing else on it acts.
    expect(rows.get(info.key)).toContain('Your answer: 50')
    expect(rows.get(info.key)!.match(/<button/g)).toHaveLength(1)

    // An entry row: one toggle, closed, holding the kind, route · date, and the body clamped to 2 lines.
    const head = rows.get(answerable.key)!
    const [toggle] = buttonsIn(head)
    expect(toggle!.attrs['aria-expanded']).toBe('false')
    expect(toggle!.text).toContain('engineer → human · 2026-10-')
    expect(partIn(toggle!.html, 'wait-body').attrs).toHaveProperty('data-clamp')
    expect(statusesIn(toggle!.html)).toEqual([{ word: answerable.entry!.kindLabel, tone: 's-idle' }])
    // The PR's Merge button carries the id MergeConfirm returns focus to, and is closed.
    expect(buttonsIn(rows.get(prItem.key)!).find((b) => b.name === 'Merge')!.attrs).toMatchObject({ id: 'merge-pr-78', 'aria-expanded': 'false' })
    // No form or confirm is open until a press.
    expect(html).not.toContain('aria-label="Answer this entry"')
    expect(elementsIn(html, 'section').filter((e) => e.attrs['aria-label']?.startsWith('Merge '))).toEqual([])
    expect(html).not.toContain('Nothing else waits on you.')

    // Nothing waiting: the empty note, and no list.
    const empty = renderToStaticMarkup(createElement(WaitingTab, { repo, run, items: [] }))
    expect(empty).toContain('Nothing else waits on you.')
    expect(empty).not.toContain('<li')
  })

  it('waiting rows: a reply row shows the reply panel without its frame', () => {
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] })
    const run = runOf(repo)
    const rest = nextSteps(run, repo, NOW)!.rest
    const reply = rest.find((i) => i.tier === 'reply')!
    expect(reply).toBeDefined()
    const html = renderToStaticMarkup(createElement(WaitingTab, { repo, run, items: [reply] }))
    expect(html).toContain('aria-label="Copy continue"')
    expect(html).not.toContain('Reply pod waits for</span>')
    expect(partIn(html, 'reply-panel').attrs).not.toHaveProperty('data-framed')
  })
})

describe('a reply row that left the Board', () => {
  it('keeps one empty row, for the last result', () => {
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] })
    const run = runOf(repo)
    const reply = nextSteps(run, repo, NOW)!.rest.find((i) => i.tier === 'reply')!
    const dom = renderDom(createElement(WaitingTab, { repo, run, items: [reply] }))
    dom.rerender(createElement(WaitingTab, { repo, run, items: [] }))
    expect(partsIn(dom.container.innerHTML, 'wait-row').map((r) => r.html)).toEqual([''])
  })

  it('keeps the reason of a failed send', async () => {
    const calls = requests()
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] })
    const run = runOf(repo)
    const found = nextSteps(run, repo, NOW)!.rest.find((i) => i.tier === 'reply')!
    if (found.action.kind !== 'reply') throw new Error('no reply')
    const panel = found.action.panel
    const reply: NextItem = { ...found, action: { kind: 'reply', panel: { ...panel, rows: panel.rows.map((r) => ({ ...r, send: 'continue' as const })) } } }
    const dom = renderDom(createElement(WaitingTab, { repo, run, items: [reply] }))
    await dom.user.click(dom.getByRole('button', { name: 'Continue' }))
    calls[0]!.answer(409, { error: 'session is busy' })
    const reason = (await dom.findByRole('alert')).textContent
    dom.rerender(createElement(WaitingTab, { repo, run, items: [] }))
    expect(dom.getByRole('alert').textContent).toBe(reason)
    await dom.user.click(dom.getByRole('button', { name: 'Close' }))
    expect(dom.queryByRole('alert')).toBeNull()
  })
})

describe('answer form', () => {
  it('shows the full entry text above the answer box when given', () => {
    const state = { kind: 'editing', seq: 1, target: { repoId: 'chess', line: 'x' }, text: '' } as const
    const flow = { open() {}, type() {}, save() {}, cancel() {}, key() {} } as unknown as Parameters<typeof AnswerForm>[0]['flow']
    const body = 'gate 3 auto-merge-fail: wave PR https://github.com/o/r/pull/9 has no passing CI and the whole story'
    const html = renderToStaticMarkup(createElement(AnswerForm, { state, flow, note: 'n', entry: body }))
    expect(elementsIn(html, 'p')[0]!.text).toBe(body)
    expect(html.indexOf(body)).toBeLessThan(html.indexOf('<textarea'))
    // Without it, no entry line.
    expect(elementsIn(renderToStaticMarkup(createElement(AnswerForm, { state, flow, note: 'n' })), 'p').map((p) => p.text)).toEqual(['n'])
  })
})

// jsdom has no ResizeObserver; the entry toggle measures its text with one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The page's `request`, each call held until the test answers it. */
function requests() {
  const calls: { path: string; body: unknown; answer(status: number, body: object): void }[] = []
  ;(window as unknown as { openaflow: unknown }).openaflow = {
    request: ({ path, body }: { path: string; body?: string }) =>
      new Promise((resolve) => calls.push({ path, body: body && JSON.parse(body), answer: (status, reply) => resolve({ status, body: JSON.stringify(reply) }) })),
    events: () => () => {},
  }
  return calls
}
afterEach(() => void delete (window as unknown as { openaflow?: unknown }).openaflow)

const kinded = (line: string, kind: 'decision' | 'someday'): NextItem => ({
  key: `entry:${line}`,
  tier: 'pending',
  status: 'needs-you',
  title: line,
  entry: { key: `0:${line}`, line, chip: { cls: 's-you', label: 'PENDING' }, route: 'engineer → human', body: line, text: line, kind, kindLabel: kind, answerable: true },
  action: { kind: 'answer', repoId: 'chess', line },
})

describe('waiting rows open and close', () => {
  const repo = chess([manual])
  const run = runOf(repo)
  const tab = (items: NextItem[]) => renderDom(createElement(WaitingTab, { repo, run, items }))

  it('a group heading opens and closes by click and by Enter; Someday starts closed', async () => {
    const dom = tab([kinded('Pick the colors.', 'decision'), kinded('Maybe a sound.', 'someday')])
    // The Decisions group starts open, with its row closed; Someday starts closed.
    const decisions = dom.getByRole('button', { name: /^Decisions/ })
    const someday = dom.getByRole('button', { name: /^Someday/ })
    expect(decisions.getAttribute('data-slot')).toBe('collapsible-trigger')
    expect(decisions.getAttribute('aria-expanded')).toBe('true')
    expect(someday.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText('Maybe a sound.')).toBeNull()

    // A group opens by click and closes by Enter.
    await dom.user.click(someday)
    expect(someday.getAttribute('aria-expanded')).toBe('true')
    expect(dom.getByText('Maybe a sound.')).toBeTruthy()
    someday.focus()
    await dom.user.keyboard('{Enter}')
    expect(someday.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText('Maybe a sound.')).toBeNull()
  })

  it('a row opens its text in the stock panel', async () => {
    const dom = tab([kinded('Pick the colors.', 'decision')])
    const row = dom.getByRole('button', { name: /engineer → human/ })
    const text = () => dom.container.textContent!.split('Pick the colors.').length - 1
    const panel = () => partsIn(dom.container.innerHTML, 'collapsible-content').find((p) => p.text === 'Pick the colors.')
    const closed = () => {
      expect(row.getAttribute('aria-expanded')).toBe('false')
      // Closed, the trigger holds the text, cut to two lines, and no panel holds it.
      expect(partIn(row.innerHTML, 'wait-body').attrs).toHaveProperty('data-clamp')
      expect(row.textContent).toContain('Pick the colors.')
      expect(panel()).toBeUndefined()
      expect(text()).toBe(1)
    }
    const open = () => {
      expect(row.getAttribute('aria-expanded')).toBe('true')
      // Open, the panel holds the whole text, and the trigger keeps only the meta line.
      expect(panel()).toBeDefined()
      expect(partIn(panel()!.html, 'wait-body').attrs).not.toHaveProperty('data-clamp')
      expect(row.textContent).toContain('decision · engineer → human')
      expect(row.textContent).not.toContain('Pick the colors.')
      expect(text()).toBe(1)
    }
    expect(row.getAttribute('data-slot')).toBe('collapsible-trigger')
    closed()
    // The press lands on the text, which leaves the trigger as it opens: focus stays on the trigger.
    await dom.user.click(dom.getByText('Pick the colors.'))
    open()
    expect(document.activeElement).toBe(row)
    await dom.user.click(row)
    closed()
    for (const key of ['{Enter}', ' ']) {
      await dom.user.keyboard(key)
      open()
      expect(document.activeElement).toBe(row)
      await dom.user.keyboard(key)
      closed()
      expect(document.activeElement).toBe(row)
    }
  })

  it("a row's action stays outside its panel and its trigger, open or closed", async () => {
    const dom = tab([kinded('Pick the colors.', 'decision')])
    const row = dom.getByRole('button', { name: /engineer → human/ })
    const outside = (el: HTMLElement) => el.closest('[data-slot=collapsible]') === dom.getByRole('region', { name: 'Decisions' })
    expect(outside(dom.getByRole('button', { name: 'Answer' }))).toBe(true)
    await dom.user.click(row)
    expect(outside(dom.getByRole('button', { name: 'Answer' }))).toBe(true)
    // The form, too: it stays with its text while the row closes and opens.
    await dom.user.click(dom.getByRole('button', { name: 'Answer' }))
    await dom.user.keyboard('blue')
    expect(outside(dom.getByRole('textbox', { name: 'Your answer' }))).toBe(true)
    await dom.user.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect((dom.getByRole('textbox', { name: 'Your answer' }) as HTMLTextAreaElement).value).toBe('blue')
  })

  it('a group with the open form ignores a press on its heading', async () => {
    const dom = tab([kinded('Maybe a sound.', 'someday')])
    const someday = dom.getByRole('button', { name: /^Someday/ })
    await dom.user.click(someday)
    await dom.user.click(dom.getByRole('button', { name: 'Answer' }))
    await dom.user.click(someday)
    expect(someday.getAttribute('aria-expanded')).toBe('true')
    expect(dom.getByRole('textbox', { name: 'Your answer' })).toBeTruthy()
  })

  it('the dot of a kind never breathes: a decision is no running work', () => {
    const html = renderToStaticMarkup(createElement(WaitingTab, { repo, run, items: [kinded('Pick the colors.', 'decision')] }))
    expect(statusesIn(html)).toEqual([{ word: 'decision', tone: 's-run' }])
    expect(html).not.toContain('animate-breathe')
  })
})

describe('open rows across Board updates', () => {
  const repo = chess([manual])
  const run = runOf(repo)
  // A new Board sends new objects for the same entries.
  const board = (...lines: string[]) => createElement(WaitingTab, { repo, run, items: lines.map((l) => kinded(l, 'decision')) })
  const state = (dom: ReturnType<typeof renderDom>) =>
    dom.getAllByRole('button', { name: /engineer → human/ }).map((b) => b.getAttribute('aria-expanded'))

  it('stays open while its entry stays, and is closed when the entry leaves and comes back', async () => {
    const dom = renderDom(board('One.', 'Two.'))
    await dom.user.click(dom.getByText('Two.'))
    expect(state(dom)).toEqual(['false', 'true'])
    dom.rerender(board('One.', 'Two.'))
    expect(state(dom)).toEqual(['false', 'true'])
    expect(dom.getByText('Two.').closest('button')).toBeNull()
    // Another entry leaves or joins above it: the open row is still that entry's.
    dom.rerender(board('Zero.', 'Two.'))
    expect(state(dom)).toEqual(['false', 'true'])

    dom.rerender(board('Zero.'))
    dom.rerender(board('Zero.', 'Two.'))
    expect(state(dom)).toEqual(['false', 'false'])
    expect(dom.getByText('Two.').closest('button')).not.toBeNull()
  })
})

describe('Show more and Show less in a row', () => {
  const repo = chess([manual])
  const run = runOf(repo)
  // jsdom lays nothing out: each text says its own height, at 20 px a line.
  const heights: Record<string, number> = { 'Two lines.': 40, 'Three lines.': 60 }
  const real = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!
  let sheet: HTMLStyleElement
  beforeEach(() => {
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      get(this: Element) {
        return heights[this.textContent ?? ''] ?? 0
      },
    })
    sheet = document.head.appendChild(document.createElement('style'))
    sheet.textContent = '[data-slot=wait-body] { line-height: 20px }'
  })
  afterEach(() => {
    Object.defineProperty(Element.prototype, 'scrollHeight', real)
    sheet.remove()
  })

  it('Show more is in the trigger of a cut text, and Show less while it is open', async () => {
    const dom = renderDom(createElement(WaitingTab, { repo, run, items: [kinded('Two lines.', 'decision'), kinded('Three lines.', 'decision')] }))
    const [short, long] = dom.getAllByRole('button', { name: /engineer → human/ })
    expect(short!.textContent).not.toContain('Show')
    expect(long!.textContent).toMatch(/Show more$/)
    await dom.user.click(short!)
    await dom.user.click(long!)
    // A text that fits gets neither word, open or closed.
    expect(short!.getAttribute('aria-expanded')).toBe('true')
    expect(short!.textContent).not.toContain('Show')
    expect(long!.textContent).toMatch(/Show less$/)
    expect(long!.textContent).not.toContain('Three lines.')
    expect(long!.textContent).not.toContain('Show more')
    await dom.user.click(long!)
    expect(long!.textContent).toMatch(/Show more$/)
  })

  it('a text that changes under the same key is measured again', () => {
    const item = (text: string): NextItem => {
      const i = kinded('x', 'decision')
      return { ...i, entry: { ...i.entry!, text } }
    }
    const tab = (text: string) => createElement(WaitingTab, { repo, run, items: [item(text)] })
    const dom = renderDom(tab('Three lines.'))
    expect(dom.getByText('Show more')).toBeTruthy()
    dom.rerender(tab('Two lines.'))
    expect(dom.queryByText('Show more')).toBeNull()
  })
})

describe('answer form focus', () => {
  const repo = chess([manual])
  const run = runOf(repo)
  const tab = () => renderDom(createElement(WaitingTab, { repo, run, items: [kinded('Pick the colors.', 'decision')] }))

  it('Answer opens the form with focus in the text, Escape closes it with focus back on Answer', async () => {
    const dom = tab()
    const answer = dom.getByRole('button', { name: 'Answer' })
    expect(answer.getAttribute('data-slot')).toBe('button')
    await dom.user.click(answer)
    const text = dom.getByRole('textbox', { name: 'Your answer' })
    expect(text.getAttribute('data-slot')).toBe('textarea')
    expect(document.activeElement).toBe(text)
    await dom.user.keyboard('{Escape}')
    expect(dom.queryByRole('textbox', { name: 'Your answer' })).toBeNull()
    expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Answer' }))
  })

  it('while saving, the text is read-only and Save and Cancel are off', async () => {
    const calls = requests()
    const dom = tab()
    await dom.user.click(dom.getByRole('button', { name: 'Answer' }))
    await dom.user.keyboard('blue')
    await dom.user.click(dom.getByRole('button', { name: 'Save answer' }))
    expect(calls).toHaveLength(1)
    const text = dom.getByRole('textbox', { name: 'Your answer' }) as HTMLTextAreaElement
    expect(text.getAttribute('data-slot')).toBe('textarea')
    expect(text.readOnly).toBe(true)
    expect((dom.getByRole('button', { name: 'Save answer' }) as HTMLButtonElement).disabled).toBe(true)
    expect((dom.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('merge confirm focus', () => {
  const repo = chess([manual, t1Pushed], { prs: [gh(78, 'open')] })
  const run = runOf(repo)
  const merge: NextItem = { key: 'pr:78', tier: 'merge', status: 'needs-you', goesOn: true, title: 'Merge PR #78', action: { kind: 'merge', repoId: 'chess', number: 78 } }
  const PREVIEW = { number: 78, url: 'https://github.com/o/r/pull/78', title: 'T1', headSha: 'abcdef0123456', state: 'open', checks: 'pass', mergeable: 'mergeable', mergeState: 'clean' }

  async function opened() {
    const calls = requests()
    const dom = renderDom(createElement(WaitingTab, { repo, run, items: [merge] }))
    const button = dom.getByRole('button', { name: 'Merge' })
    expect(button.getAttribute('data-slot')).toBe('button')
    await dom.user.click(button)
    calls[0]!.answer(200, PREVIEW)
    const confirm = await dom.findByRole('region', { name: /^Merge / })
    return { dom, button, confirm }
  }

  it('Merge opens its confirm with focus inside; Cancel returns focus to that Merge button', async () => {
    const { dom, button, confirm } = await opened()
    expect(confirm.contains(document.activeElement)).toBe(true)
    await dom.user.click(dom.getByRole('button', { name: 'Cancel' }))
    expect(dom.queryByRole('region', { name: /^Merge / })).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('Escape returns focus to that Merge button', async () => {
    const { dom, button, confirm } = await opened()
    expect(confirm.contains(document.activeElement)).toBe(true)
    await dom.user.keyboard('{Escape}')
    expect(dom.queryByRole('region', { name: /^Merge / })).toBeNull()
    expect(document.activeElement).toBe(button)
  })
})

describe('a failure shows its dot and its reason', () => {
  const repo = chess([manual])
  const run = runOf(repo)
  const LINE = 'Pick the colors.'
  const answerable: NextItem = { ...kinded(LINE, 'decision'), entry: { ...kinded(LINE, 'decision').entry!, keep: 'blue' } }
  const merge: NextItem = { key: 'pr:78', tier: 'merge', status: 'needs-you', goesOn: true, title: 'Merge PR #78', action: { kind: 'merge', repoId: 'chess', number: 78 } }
  const PREVIEW = { number: 78, url: 'https://github.com/o/r/pull/78', title: 'T1', headSha: 'abcdef0123456', state: 'open', checks: 'pass', mergeable: 'mergeable', mergeState: 'clean' }
  const tab = (item: NextItem) => renderDom(createElement(WaitingTab, { repo, run, items: [item] }))
  const lineOf = (dom: ReturnType<typeof renderDom>, tone: string) => partsIn(dom.container.innerHTML, 'dot-line').filter((l) => l.attrs['data-tone'] === tone).map((l) => l.text)

  it('a refused Keep: the reason under the row, until Dismiss', async () => {
    const calls = requests()
    const dom = tab(answerable)
    await dom.user.click(dom.getByRole('button', { name: 'Keep' }))
    calls[0]!.answer(200, { outcome: 'failed', message: "Couldn't write the queue.", logged: true })
    expect((await dom.findByRole('alert')).textContent).toBe("Couldn't write the queue.")
    expect(lineOf(dom, 'blocked')).toEqual(["Couldn't write the queue."])
    await dom.user.click(dom.getByRole('button', { name: 'Dismiss' }))
    expect(dom.queryByRole('alert')).toBeNull()
  })

  it('a refused answer: the reason describes the text box', async () => {
    const calls = requests()
    const dom = tab(answerable)
    await dom.user.click(dom.getByRole('button', { name: 'Answer' }))
    await dom.user.keyboard('blue')
    await dom.user.click(dom.getByRole('button', { name: 'Save answer' }))
    calls[0]!.answer(404, { error: 'not waiting on you' })
    const alert = await dom.findByRole('alert')
    expect(lineOf(dom, 'blocked')).toEqual([alert.textContent])
    expect(dom.getByRole('textbox', { name: 'Your answer' }).getAttribute('aria-describedby')).toBe(alert.id)
  })

  it('a failed answer: its status and words, with your text kept', async () => {
    const calls = requests()
    const dom = tab(answerable)
    await dom.user.click(dom.getByRole('button', { name: 'Answer' }))
    await dom.user.keyboard('blue')
    await dom.user.click(dom.getByRole('button', { name: 'Save answer' }))
    calls[0]!.answer(200, { outcome: 'failed', message: "Couldn't write the queue.", logged: false })
    const words = await dom.findByText("Couldn't write the queue.")
    expect(statusesIn(words.closest('[role=status]')!.innerHTML)).toEqual([{ word: 'failed', tone: 's-bad' }])
    expect(dom.getByText('Not saved to the action log.')).toBeTruthy()
    expect((dom.getByRole('textbox', { name: 'Your answer' }) as HTMLTextAreaElement).value).toBe('blue')
  })

  it('a merge that is blocked, fails, or has no answer', async () => {
    const calls = requests()
    const dom = tab(merge)
    await dom.user.click(dom.getByRole('button', { name: 'Merge' }))
    // No answer: the error, and Try again.
    calls[0]!.answer(502, { error: 'gh failed' })
    const alert = await dom.findByRole('alert')
    expect(lineOf(dom, 'blocked')).toEqual([alert.textContent])
    // Blocked: the reason in the needs-you tone describes the button, which is off.
    await dom.user.click(dom.getByRole('button', { name: 'Try again' }))
    calls[1]!.answer(200, { ...PREVIEW, mergeable: 'conflicting' })
    const off = (await dom.findByRole('button', { name: 'Merge (merge commit)' })) as HTMLButtonElement
    expect(off.disabled).toBe(true)
    const [why] = lineOf(dom, 'needs-you')
    expect(why).toMatch(/conflicts/)
    expect(document.getElementById(off.getAttribute('aria-describedby')!)!.textContent).toBe(why)
    await dom.user.click(dom.getByRole('button', { name: 'Cancel' }))
    // Failed: its status and gh's words.
    await dom.user.click(dom.getByRole('button', { name: 'Merge' }))
    calls[2]!.answer(200, PREVIEW)
    await dom.user.click(await dom.findByRole('button', { name: 'Merge (merge commit)' }))
    calls[3]!.answer(200, { outcome: 'failed', number: 78, message: 'The base branch policy prohibits the merge.', logged: true })
    const words = await dom.findByText('The base branch policy prohibits the merge.')
    expect(statusesIn(words.closest('[role=status]')!.innerHTML)).toEqual([{ word: 'failed', tone: 's-bad' }])
  })
})
