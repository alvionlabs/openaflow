// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildRepoModel, listRuns, type Board, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture } from '@openaflow/model/testing'
import { buttonsIn, primaryIn } from '../../../../test/markup.ts'
import { hashFor, type View } from '../../../selection.ts'
import { RunsScreen } from '../RunsScreen.tsx'
import { TYPED } from '../sessions/new-session-flow.ts'

// chess-web as in next-step.test.ts: plan sparring-ladder on wave 3 of sprint ladder, three PENDING entries for you.
const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`

const onlyQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = ['# Handoff Queue', '', ...lines, ''].join('\n')
}
const manual: Edit = (f) => {
  for (const doc of ['pod-docs/plans/sparring-ladder.md', LADDER]) f[doc] = f[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
const t1Pushed: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | #78 | pushed | medium |')
}
/** Three sprints: `warmup` done (two merged waves), `ladder` current as in the fixture, `rematch` named but not drafted. */
const threeSprints: Edit = (f) => {
  const plan = 'pod-docs/plans/sparring-ladder.md'
  f[plan] = f[plan]!.replace(/^(\| ladder \|.*\| active \| )— \|$/m, (_row, head: string) =>
    ['| warmup | Warm up | done | — |', `${head}warmup |`, '| rematch | Rematch | planned | ladder |'].join('\n'),
  )
  f['pod-docs/sprints/warmup.md'] = [
    '# Sprint: Warm up',
    '',
    '_From plan: pod-docs/plans/sparring-ladder.md · Slug: warmup · Status: done · Generated: 2026-10-17_',
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    '| 1 | A1 | First | warmup-A1 | #70 | merged | high | — |',
    '| 2 | B1 | Second | warmup-B1 | #71 | merged | high | A1 |',
    '',
  ].join('\n')
}
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return { id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra }
}
const boardOf = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos, actions: [] })

type Render = { repo: BoardRepo; run?: RunSummary; plan?: string; view?: View }

/** The screen's markup for a Board of `repo`, its run picked by plan (or given), with all tabs closed. */
function render({ repo, run, plan = PLAN, view = 'pipeline' }: Render): { html: string; run: RunSummary } {
  const board = boardOf(repo)
  const runs = listRuns(board, NOW)
  const selected = run ?? runs.find((r) => r.plan === plan)
  if (!selected) throw new Error(`no run ${plan}`)
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  return { html: renderToStaticMarkup(createElement(RunsScreen, { board, stream: 'live', runs, selected, view, slice: undefined, now: NOW, storage })), run: selected }
}

/** The Next step card's own markup. */
function cardOf(html: string): string {
  const m = /<section class="card[^"]*next-step[^"]*"[\s\S]*?<\/section>/.exec(html)
  expect(m, 'the Next step card').not.toBeNull()
  return m![0]
}
const text = (html: string) => html.replace(/<[^>]*>/g, ' ')

/** Renders with `window.openaflow` on the page, as the desktop app's preload puts it. */
function onPage<T>(openaflow: object, fn: () => T): T {
  const page = window as { openaflow?: unknown }
  page.openaflow = openaflow
  try {
    return fn()
  } finally {
    delete page.openaflow
  }
}
const count = (html: string, re: RegExp) => [...html.matchAll(new RegExp(re.source, 'g'))].length

const headerOf = (html: string) => /<header class="run-header"[\s\S]*?<\/header>/.exec(html)?.[0] ?? ''

/** The flow's own markup: its columns' captions, and each step card's class and text. */
function flowOf(html: string): { markup: string; captions: string[]; cards: { cls: string; markup: string; text: string }[] } {
  const m = /<section[^>]*aria-label="Run flow"[\s\S]*?<\/section>/.exec(html)
  expect(m, 'the flow').not.toBeNull()
  const markup = m![0]
  const captions = [...markup.matchAll(/<h2 class="flow-cap">([\s\S]*?)<\/h2>/g)].map((x) => text(x[1]!).trim())
  const cards = [...markup.matchAll(/<li class="(flow-step[^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map((x) => ({
    cls: x[1]!,
    markup: x[2]!,
    text: text(x[2]!).replace(/\s+/g, ' ').trim(),
  }))
  return { markup, captions, cards }
}

describe('run flow', () => {
  it('shows the plan as columns of step cards with arrows between them', () => {
    // /pod:code run, T1 pushed and PR #78 open: wave 3 is handed back to you.
    const { html, run } = render({ repo: chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }) })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    // No arrow icons: an SVG layer draws the path between the cards (filled in from the page's layout).
    expect(flow.markup).not.toMatch(/flow-arrow/)
    expect(flow.markup).toMatch(/<svg class="flow-lines" aria-hidden="true"/)
    // A grid: one row of headings, then row i holds every column's i-th card (3 at most here: the sprint's waves).
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:5;--flow-rows:3">/)
    const labels = ['Research', 'Plan interview', 'Look picked', 'Replied go', 'Wave 1', 'Wave 2', 'Wave 3', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // Each card: its label, its muted detail line, an SVG mark, and its state word for screen readers.
    expect(flow.cards[6]!.markup).toMatch(/<span class="flow-detail">PR #78 · you merge<\/span>/)
    for (const c of flow.cards) {
      expect(c.markup, c.text).toMatch(/<span class="flow-mark"[^>]*><svg/)
      expect(c.markup, c.text).toMatch(/<span class="sr-only">/)
    }
    expect(text(flow.markup)).not.toMatch(/[✓●○→•]/)
    // The step that needs you has the highlighted border; waiting ones are dim; done ones neither.
    const wave3 = flow.cards[6]!
    expect(wave3.cls).toMatch(/\byou\b/)
    expect(wave3.cls).toMatch(/\bhi\b/)
    expect(wave3.text).toMatch(/needs you/)
    const review = flow.cards[7]!
    expect(review.cls).toMatch(/\bdim\b/)
    expect(review.cls).not.toMatch(/\bhi\b/)
    // Plan interview is done: neither. Research (no report in the fixture) is skipped: dim.
    expect(flow.cards[1]!.cls).not.toMatch(/\b(hi|dim)\b/)
    expect(flow.cards[0]!.cls).toMatch(/\bskipped\b.*\bdim\b/)
    // No Merge in the flow: the Next step card holds the one Merge for this PR.
    expect(flow.markup).not.toMatch(/>Merge<|merge-pr-/)
    expect(count(flow.markup, /<button/)).toBe(1)
    expect(count(html, /id="merge-pr-78"/)).toBe(1)
    // The fold line for phones: the current step, with its mark, closed at start.
    const [fold] = buttonsIn(flow.markup)
    expect(fold!.text).toContain('Wave 3 · PR #78 · you merge')
    expect(fold!.html).toContain('<svg')
    expect(fold!.attrs['aria-expanded']).toBe('false')
    // The wave board link sits in the header's progress row (see its own tests); not in the flow.
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).toContain(`href="${hashFor(run, 'board')}"`)
  })

  it('several sprints stack in one Sprint column: five columns whatever the sprint count', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue(), threeSprints]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 2 of 3', 'Check', 'Ship'])
    // The Sprint column is the tallest: warmup, three waves, rematch.
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:5;--flow-rows:5">/)
    const labels = ['Research', 'Plan interview', 'Look picked', 'warmup', 'Wave 1', 'Wave 2', 'Wave 3', 'rematch', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // The finished sprint folds to one done card; the future one is one dim waiting card.
    expect(flow.cards[3]!.cls).toMatch(/\bdone\b/)
    expect(flow.cards[3]!.text).toMatch(/2 waves/)
    expect(flow.cards[7]!.cls).toMatch(/\bwait\b.*\bdim\b/)
  })

  it('an autopilot run has no Go card; its wave runs (highlighted) only while its own engineer works', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(flow.cards.some((c) => c.text.startsWith('Replied go'))).toBe(false)
    // Nothing runs and nothing asks: the wave in progress waits, dim.
    const idle = flow.cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(idle.cls).toMatch(/\bwait\b.*\bdim\b/)
    expect(idle.text).toMatch(/waiting/)
    // Autopilot merging T1's pushed PR #78: the run is running, so is the wave (highlighted), with no engineer.
    const pod = { id: 'e', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'sparring-ladder', lastAt: NOW - 10 * 60_000 }
    const merging = flowOf(render({ repo: chess([onlyQueue(), t1Pushed], { agents: [pod] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(merging.cls).toMatch(/\blive\b/)
    expect(merging.cls).toMatch(/\bhi\b/)
    expect(merging.text).toMatch(/running/)
    // T1's engineer at work: running, highlighted.
    const engineer = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, sprint: 'ladder', slice: 'T1', startedAt: NOW - 10 * 60_000, lastAt: NOW - 60_000 }
    const busy = flowOf(render({ repo: chess([onlyQueue()], { agents: [engineer] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(busy.cls).toMatch(/\blive\b/)
    expect(busy.cls).toMatch(/\bhi\b/)
    expect(busy.text).toMatch(/running/)
  })

  it('a fix run shows Build, Review and Ship, with no wave board link', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const { html } = render({ repo: chess([], { claims: [claim] }), plan: name })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Build', 'Review', 'Ship'])
    expect(flow.markup).not.toMatch(/flow-arrow/)
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:3;--flow-rows:2">/)
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
    // A fix run folds too: its first waiting step.
    expect(buttonsIn(flow.markup)[0]!.text).toContain('Engineer · not started')
    expect(html.indexOf('aria-label="Run flow"')).toBeLessThan(html.indexOf('next-step'))
  })

  it('stays off the wave board view', () => {
    const { html } = render({ repo: chess(), view: 'board' })
    expect(html).not.toMatch(/aria-label="Run flow"/)
    // The board view has Back to the run, not a link to itself.
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
  })

  it('an autopilot gate halt reads as a plain sentence with its PR as a link', () => {
    const url = 'https://github.com/iamphduc/pod-trial/pull/9'
    const halt = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, `gate 3 auto-merge-fail: wave PR ${url} has no passing CI`)
    const { html } = render({ repo: chess([onlyQueue(halt)]) })
    const card = cardOf(html)
    expect(card).toMatch(new RegExp(`<h2[^>]*class="next-title"[^>]*>Autopilot stopped: wave <a href="${url.replace(/[/.]/g, (c) => `\\${c}`)}">PR #9</a> couldn&#x27;t merge</h2>`))
    expect(text(card)).not.toMatch(/auto-merge-fail/)
  })
})

// Hosted sessions (terminal-tab N1): what the card draws in the desktop app (a terminal bridge on the page) and in the
// browser build (none).
describe('hosted cards', () => {
  const inDesktop = <T>(fn: () => T): T => onPage({ connectTerminals: () => Promise.resolve() }, fn)
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: '7f3c9a12-0000-4000-8000-00000000abcd',
    sessionId: 'sess-x',
    liveSession: 'sess-x',
    sessions: ['sess-x'],
    skill: 'plan',
    startedAt: NOW - 120_000,
    state: 'live',
    hooked: true,
    prompted: true,
    ...over,
  })
  const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }
  const bare = (extra: Partial<BoardRepo> = {}): BoardRepo => ({ id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
  const rowOf = (repo: BoardRepo) => listRuns(boardOf(repo), NOW).find((r) => r.plan === undefined)!

  it('the start card: the form in the desktop app, the desktop note in the browser', () => {
    const repo = bare()
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(desk).toMatch(/^<section class="card next-step"/)
    expect(text(desk)).toMatch(/No active plan/)
    expect(text(desk)).toMatch(/Pick what to start, then describe it\./)
    expect(desk).toMatch(/<form class="new-session"/)
    expect(desk).toMatch(/role="combobox"/)
    expect(text(desk)).toMatch(/Start with/)
    expect(text(desk)).toMatch(/What to build/)
    expect(desk).toMatch(/maxLength="2000"/)
    expect(desk).not.toMatch(/autofocus/i)
    expect(primaryIn(desk)).toEqual(['New session'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(text(web)).toMatch(/Open the desktop app to start a session\./)
    expect(web).not.toMatch(/<form|<button/)
  })

  it('the waiting card: Open terminal in the desktop app, the desktop note in the browser', () => {
    const repo = bare({ hosted: [session({ hooked: false, prompted: false })] })
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(text(desk)).toMatch(/Claude waits for you in the terminal/)
    expect(text(desk)).toMatch(/It may ask you to trust this folder or to sign in\. The app never answers for you\./)
    expect(text(desk)).toMatch(/Needs you/)
    expect(primaryIn(desk)).toEqual(['Open terminal'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
    expect(web).not.toMatch(/<button/)
  })

  it('the running card: Open terminal in the desktop app, the desktop note in the browser', () => {
    for (const state of ['starting', 'live'] as const) {
      const repo = bare({ hosted: [session({ state, prompted: false })] })
      const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
      expect(desk, state).toMatch(/^<section class="card next-step"/)
      expect(text(desk)).toContain('A session runs in this repo&#x27;s terminal')
      expect(text(desk).replace(/\s+/g, ' ')).toMatch(/It started with \/pod:plan \./)
      expect(desk).toContain('<code class="mono">/pod:plan</code>')
      expect(text(desk)).toMatch(/Running/)
      expect(text(desk)).not.toMatch(/Nothing to do|No active plan/)
      expect(primaryIn(desk)).toEqual(['Open terminal'])

      const web = cardOf(render({ repo, run: rowOf(repo) }).html)
      expect(text(web)).toContain('A session runs in this repo&#x27;s terminal')
      expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
      expect(web).not.toMatch(/<button/)
    }
  })

  it("a hosted run's reply: the word in code and Open terminal, no Continue, Copy or Run it yourself", () => {
    const eng = { id: 'e1', session: 'sess-1', type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 3_600_000, lastAt: NOW - 2_400_000 }
    const outside = chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [eng] })
    // Outside the app: today's Continue.
    expect(primaryIn(cardOf(inDesktop(() => render({ repo: outside }).html)))).toEqual(['Continue'])

    const hosted = { ...outside, hosted: [session({ sessionId: 'sess-1', liveSession: 'sess-1', sessions: ['sess-1'] })] }
    const desk = cardOf(inDesktop(() => render({ repo: hosted }).html))
    expect(text(desk)).toMatch(/Send continue/)
    expect(text(desk).replace(/\s+/g, ' ')).toMatch(/Open the terminal and type continue \./)
    expect(desk).toContain('<code class="mono">continue</code>')
    expect(primaryIn(desk)).toEqual(['Open terminal'])
    expect(text(desk)).not.toMatch(/\bCopy\b|Run it yourself|Continue\b/)

    const web = cardOf(render({ repo: hosted }).html)
    expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
    expect(web).not.toMatch(/<button/)
  })

  it('the line to type yourself, whole in one code span, until prompted', () => {
    const marker = '7f3c9a12-0000-4000-8000-0000000000ty'
    TYPED.remember(marker, '/pod:task fix `npm ci`')
    const repo = bare({ hosted: [session({ marker, prompted: false, typeYourself: true })] })
    const card = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(card).toContain('Type <code class="mono">/pod:task fix `npm ci`</code> in the terminal.')
    // The running card says nothing it started with: the line isn't typed yet.
    expect(text(card)).not.toMatch(/It started with/)
    // Prompted: gone.
    const done = bare({ hosted: [session({ marker, prompted: true })] })
    expect(text(cardOf(inDesktop(() => render({ repo: done, run: rowOf(done) }).html)))).not.toMatch(/in the terminal\./)
  })
})
