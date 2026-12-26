// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildRepoModel, type AgentRun, type BoardRepo, type Claim, type PrStatus, type ReplySignal, type RunSummary } from '@openaflow/model'
import { withAppRuns } from '@openaflow/model/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NO_SESSION, replyPanel } from './reply-view.ts'
import { renderDom } from '../../../../test/dom.ts'
import { buttonsIn, partIn, partsIn } from '../../../../test/markup.ts'
import { ReplyChat, ReplyPanel } from './ReplyPanel.tsx'

const NOW = Date.UTC(2026, 9, 21, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

const PLAN = [
  '# Plan: alpha',
  '',
  '_Generated: 2026-10-21 · Status: active · Grilled-with: grilling_',
  '',
  '## Sprint sequence',
  '',
  '| Sprint | Goal | Status | Depends on |',
  '|--------|------|--------|------------|',
  '| one | goal | active | — |',
  '',
].join('\n')

const SPRINT = [
  '# Sprint: one',
  '',
  '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-21_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | A1 | Title | one-A1 | [#7](https://github.com/o/r/pull/7) | pushed | medium | — |',
  '',
].join('\n')

const PATH = 'E:\\Projects\\some repo with a long folder name'

function repo(agents: AgentRun[] = [], path = PATH): BoardRepo {
  const model = buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': PLAN, 'pod-docs/sprints/one.md': SPRINT })
  return withAppRuns({ id: 'id-r', name: 'r', path, source: 'registered', model, agents, prs: [], claims: [] })
}

const agent = (over: Partial<AgentRun>): AgentRun => ({ id: 'a1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'alpha', ...over })
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'id-r', repo: 'r', plan: 'alpha', where: 'one · wave 1/1', state: 'needs-you', ...over })

describe('reply panel', () => {
  describe('the copied cd command', () => {
    it('an unsafe Windows path shows the folder, no cd in any row, and no empty row', () => {
      const unsafe = 'E:\\Projects\\a$(calc)'
      const panel = (id: string) => replyPanel(run(), repo([agent({ session: id, lastAt: NOW - 40 * MIN })], unsafe), NOW)!
      const withResume = renderToStaticMarkup(createElement(ReplyChat, { view: panel('s1') }))
      expect(withResume).not.toContain('aria-label="Copy cd command"')
      expect(withResume).not.toContain('cd &quot;')
      expect(withResume).toContain(unsafe)
      expect(withResume).toContain('claude --resume s1')
      // One row per command that exists: the resume line only.
      expect(partsIn(withResume, 'reply-cmd').map((r) => r.text)).toEqual(['claude --resume s1 Copy'])
      // Neither command: no row at all, only the session line and the folder.
      const bare = renderToStaticMarkup(createElement(ReplyChat, { view: panel('odd id') }))
      expect(partsIn(bare, 'reply-cmd')).toEqual([])
      expect(bare).toContain(unsafe)
    })

    it('a safe path keeps its cd row and shows no extra folder line', () => {
      const chat = renderToStaticMarkup(createElement(ReplyChat, { view: replyPanel(run(), repo([agent({ session: 's1', lastAt: NOW - 40 * MIN })]), NOW)! }))
      expect(chat).toContain('aria-label="Copy cd command"')
      expect(chat).not.toContain('Open this folder yourself')
    })
  })
})

// One fixture per signal, the same shapes as the model's auto-continue tests.

type SprintRow = [slug: string, status: string]
type BoardRow = [wave: number, code: string, pr: string, status: string]

const planDoc = (sprints: SprintRow[]) =>
  [
    '# Plan: alpha',
    '',
    '_Generated: 2026-10-22 · Status: active · Grilled-with: grilling_',
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([s, st]) => `| ${s} | goal | ${st} | — |`),
    '',
  ].join('\n')

const sprintDoc = (slug: string, rows: BoardRow[]) =>
  [
    `# Sprint: ${slug}`,
    '',
    `_From plan: pod-docs/plans/alpha.md · Slug: ${slug} · Status: active · Generated: 2026-10-22_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    ...rows.map(([w, code, pr, status]) => `| ${w} | ${code} | Title | ${slug}-${code} | ${pr} | ${status} | medium | — |`),
    '',
  ].join('\n')

type Opts = { sprints?: SprintRow[]; docs?: Record<string, BoardRow[]>; queue?: string[] }
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })
const claim = (plan: string): Claim => ({ portBase: 3100, repoPath: '/r', plan })
const link = (n: number) => `[#${n}](https://github.com/o/r/pull/${n})`
const handBack = (n: number) =>
  `- \`[2026-10-22 · PENDING · orchestrator → human · plan: alpha]\` plan alpha complete — final PR https://github.com/o/r/pull/${n}, review pass, 0 open entries **Resolution:** pending`

function planRepo(opts: Opts, extra: Partial<BoardRepo> = {}): BoardRepo {
  const files: Record<string, string> = {
    'pod-docs/README.md': README,
    'pod-docs/plans/alpha.md': planDoc(opts.sprints ?? [['one', 'active']]),
    'pod-docs/handoff-queue.md': (opts.queue ?? []).join('\n'),
  }
  for (const [s, rows] of Object.entries(opts.docs ?? {})) files[`pod-docs/sprints/${s}.md`] = sprintDoc(s, rows)
  const a = agent({ session: 'sess-1', startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN })
  return withAppRuns({ id: 'id-r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: [a], prs: [], claims: [], ...extra })
}

const FIX = 'fix-scroll'
function fixRepo(state: PrStatus['state']): BoardRepo {
  const eng = agent({ id: 'e1', plan: undefined, branch: FIX, session: 'sess-1', startedAt: NOW - 90 * MIN, lastAt: NOW - 60 * MIN })
  const rev = agent({ id: 'r1', plan: undefined, type: 'pod:reviewer', kind: 'fix', branch: FIX, session: 'sess-1', startedAt: NOW - 50 * MIN, lastAt: NOW - 5 * MIN })
  return withAppRuns({
    id: 'id-r',
    name: 'r',
    path: '/r',
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': README }),
    agents: [eng, rev],
    prs: [gh(36, state, { branch: FIX })],
    claims: [claim(FIX)],
  })
}

const HALT = '- `[2026-10-22 · BLOCKED · orchestrator → human · plan: alpha]` Halted at gate 1. **Resolution:** pending'

const PUSHED: BoardRow[] = [
  [1, 'A1', `${link(5)} merged`, 'done'],
  [2, 'B1', link(7), 'pushed'],
]
const DONE: Opts = { sprints: [['one', 'done']], docs: { one: [[1, 'A1', 'merged', 'done']] }, queue: [handBack(12)] }
const BETWEEN: Opts = { sprints: [['one', 'done'], ['two', 'planned']], docs: { one: [[1, 'A1', 'merged', 'done']] } }
const FRESH: Opts = { sprints: [['one', 'planned'], ['two', 'planned']] }

type Sends = Partial<Record<string, 'continue' | 'go'>>
/** Each signal's repo and run, with the send each word's row gets. */
const BY_SIGNAL: Record<ReplySignal, { repo: BoardRepo; run: string; sends: Sends }> = {
  'wave-waiting': { repo: planRepo({ docs: { one: PUSHED } }), run: 'alpha', sends: {} },
  'wave-merged': { repo: planRepo({ docs: { one: PUSHED } }, { prs: [gh(7, 'merged')] }), run: 'alpha', sends: { continue: 'continue' } },
  'sprint-done': { repo: planRepo(BETWEEN), run: 'alpha', sends: { continue: 'continue' } },
  'final-waiting': { repo: planRepo(DONE), run: 'alpha', sends: {} },
  'final-merged': { repo: planRepo(DONE, { claims: [claim('alpha')], prs: [gh(12, 'merged')] }), run: 'alpha', sends: { continue: 'continue' } },
  'not-started': { repo: planRepo(FRESH), run: 'alpha', sends: { go: 'go' } },
  'fix-waiting': { repo: fixRepo('open'), run: FIX, sends: {} },
  'fix-merged': { repo: fixRepo('merged'), run: FIX, sends: { continue: 'continue' } },
  answered: { repo: planRepo({ docs: { one: [[1, 'A1', '—', 'in progress']] }, queue: [`${HALT} **Answer (human):** retry`] }), run: 'alpha', sends: { continue: 'continue' } },
}

const merged = (session: string): BoardRepo => {
  const r = repo([agent({ session, startedAt: NOW - 50 * MIN, lastAt: NOW - 40 * MIN })])
  r.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
  return r
}
const html = (r: BoardRepo) => {
  const view = replyPanel(run(), r, NOW)
  return renderToStaticMarkup(createElement(ReplyPanel, { view, target: view!.target }))
}
/** The send buttons (Continue or Go) of a render, as the page's own Button parts. */
const sendsIn = (page: string) => buttonsIn(page).filter((b) => b.name === 'Continue' || b.name === 'Go')
const SEND_BUTTON = { test: (page: string) => sendsIn(page).some((b) => b.name === 'Continue' && b.attrs['data-slot'] === 'button') }

describe('send buttons need a safe session', () => {
  it('no button without a safe session, Copy either way', () => {
    // The runner's rule: the id pattern, and no leading dash (it would read as a flag).
    const unsafe = ['odd id', '-bare', '--resume', 'a'.repeat(65), 'abc;calc', '../x', 'é']
    for (const id of unsafe) {
      const page = html(merged(id))
      expect(page, id).toContain('aria-label="Copy continue"')
      expect(SEND_BUTTON.test(page), id).toBe(false)
    }
    // No session at all: Copy, no button.
    const lone = repo()
    lone.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
    expect(html(lone)).toContain('aria-label="Copy continue"')
    expect(SEND_BUTTON.test(html(lone))).toBe(false)
  })

  it('a safe session shows the button beside Copy', () => {
    for (const id of ['0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a', 'a', 'A-1', 'a'.repeat(64), 'x-']) {
      const page = html(merged(id))
      expect(page, id).toContain('aria-label="Copy continue"')
      expect(SEND_BUTTON.test(page), id).toBe(true)
    }
  })
})

describe('run it yourself', () => {
  const ID = '0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a'
  const render = (r: BoardRepo, framed?: boolean) => {
    const view = replyPanel(run(), r, NOW)
    return renderToStaticMarkup(createElement(ReplyPanel, { view, target: view!.target, ...(framed === undefined ? {} : { framed }) }))
  }

  it('run it yourself', () => {
    const page = render(merged(ID))
    // The commands sit behind a closed Run it yourself.
    expect(buttonsIn(page).find((b) => b.name === 'Run it yourself')!.attrs['aria-expanded']).toBe('false')
    expect(page).not.toContain(`Session ${ID}`)
    expect(page).not.toContain('aria-label="Copy cd command"')
    expect(page).not.toContain('aria-label="Copy resume command"')
    expect(page).not.toContain(`claude --resume ${ID}`)
    // The rows stay in view: word, why, Copy, and Continue following send.
    expect(page).toContain('PR #7 merged.')
    expect(page).toContain('aria-label="Copy continue"')
    expect(SEND_BUTTON.test(page)).toBe(true)
    const waiting = repo([agent({ session: ID, startedAt: NOW - 50 * MIN, lastAt: NOW - 40 * MIN })])
    expect(SEND_BUTTON.test(render(waiting))).toBe(false) // the PR isn't merged: no send, Copy only
    expect(render(waiting)).toContain('aria-label="Copy continue"')
    // Go follows send too.
    const go = replyPanel(run(), BY_SIGNAL['not-started'].repo, NOW)!
    expect(sendsIn(renderToStaticMarkup(createElement(ReplyPanel, { view: go, target: go.target }))).map((b) => b.name)).toEqual(['Go'])

    // Framed by default: the panel's frame and heading. framed={false} drops both, for use in the card.
    expect(partIn(page, 'reply-panel').attrs).toHaveProperty('data-framed')
    expect(page).toContain('Reply pod waits for</span>')
    expect(render(merged(ID), true)).toBe(page)
    const bare = render(merged(ID), false)
    expect(partIn(bare, 'reply-panel').attrs).not.toHaveProperty('data-framed')
    expect(bare).not.toContain('Reply pod waits for</span>')
    expect(SEND_BUTTON.test(bare)).toBe(true)
    expect(buttonsIn(bare).find((b) => b.name === 'Run it yourself')!.attrs['aria-expanded']).toBe('false')

    // What opens: the session line, cd and claude --resume, each with Copy.
    const s = replyPanel(run(), merged(ID), NOW)!
    const chat = renderToStaticMarkup(createElement(ReplyChat, { view: s }))
    expect(chat).toContain(`Session ${ID}`)
    expect(chat).toContain('aria-label="Copy cd command"')
    expect(chat).toContain(`claude --resume ${ID}`)
    expect(chat).toContain('aria-label="Copy resume command"')
    // No session: the no-session note is what opens.
    const lone = repo()
    lone.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
    expect(renderToStaticMarkup(createElement(ReplyChat, { view: replyPanel(run(), lone, NOW)! }))).toContain(NO_SESSION)
    expect(render(lone)).not.toContain(NO_SESSION)
  })
})

describe('reply controls', () => {
  const ID = '0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a'
  const view = () => replyPanel(run(), merged(ID), NOW)!

  /** The page's `request`, held open until the test answers it. */
  function pending() {
    const calls: { path: string; answer(status: number, body: object): void }[] = []
    ;(window as unknown as { openaflow: unknown }).openaflow = {
      request: ({ path }: { path: string }) =>
        new Promise((resolve) => calls.push({ path, answer: (status, body) => resolve({ status, body: JSON.stringify(body) }) })),
      events: () => () => {},
    }
    return calls
  }

  it('Run it yourself starts closed and opens by a press', async () => {
    const dom = renderDom(createElement(ReplyPanel, { view: view(), target: view().target, framed: false }))
    const toggle = dom.getByRole('button', { name: 'Run it yourself' })
    // A Collapsible's trigger.
    expect(toggle.getAttribute('data-slot')).toBe('collapsible-trigger')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText(/claude --resume/)).toBeNull()
    await dom.user.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(dom.getByText(`claude --resume ${ID}`)).toBeTruthy()
    // Enter closes it again.
    toggle.focus()
    await dom.user.keyboard('{Enter}')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText(/claude --resume/)).toBeNull()
  })

  it('Continue and Go are off while sending', async () => {
    const calls = pending()
    const dom = renderDom(createElement(ReplyPanel, { view: view(), target: view().target }))
    const send = dom.getByRole('button', { name: 'Continue' }) as HTMLButtonElement
    expect(send.disabled).toBe(false)
    expect(send.getAttribute('data-slot')).toBe('button')
    await dom.user.click(send)
    expect(calls.map((c) => c.path)).toHaveLength(1)
    // The one running send turns the button off, and the press does not send twice.
    const busy = dom.getAllByRole('button').find((b) => (b as HTMLButtonElement).disabled && b.textContent !== 'Copy')
    expect(busy).toBeTruthy()
    await dom.user.click(busy!)
    expect(calls).toHaveLength(1)
  })

  it('Go is a stock button too, and is off while sending', async () => {
    const calls = pending()
    const go = replyPanel(run(), BY_SIGNAL['not-started'].repo, NOW)!
    const dom = renderDom(createElement(ReplyPanel, { view: go, target: go.target }))
    const send = dom.getByRole('button', { name: 'Go' }) as HTMLButtonElement
    expect(send.getAttribute('data-slot')).toBe('button')
    await dom.user.click(send)
    expect(calls).toHaveLength(1)
    expect((dom.getByRole('button', { name: /Go|Sending/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
