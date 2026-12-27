import { describe, expect, it } from 'vitest'
import { buildFixPipeline, buildPipeline, buildRepoModel, listRuns, type AgentRun, type BoardRepo, type RunSummary } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture, withAppRuns, withAppSession } from '@openaflow/model/testing'
import { elementsIn, partsIn, statusesIn } from '../../../../test/markup.ts'
import { LogTab } from './LogTab.tsx'

// chess-web as in next-step.test.ts: plan sparring-ladder on wave 3 of sprint ladder, three PENDING entries for you.
const NOW = Date.UTC(2026, 9, 20, 12)
const MIN = 60_000
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`

const addQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = `${f[QUEUE]!.trimEnd()}\n${lines.join('\n')}\n`
}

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

/** The Log's blocks: each one's title, whether it and its table are named by it, its status, and its row groups. */
function blocksIn(html: string) {
  const sections = elementsIn(html, 'section').filter((s) => 'aria-labelledby' in s.attrs)
  return sections.map((section) => {
    const [title] = elementsIn(section.html, 'h3')
    const [table] = elementsIn(section.html, 'table')
    const names = [section.attrs['aria-labelledby'], table!.attrs['aria-labelledby']]
    const groups = elementsIn(section.html, 'tbody').map((body) => {
      const rows = elementsIn(body.html, 'tr').map((tr) => ({ head: elementsIn(tr.html, 'th')[0], cells: elementsIn(tr.html, 'td') }))
      const head = rows.find((r) => r.head)
      const slices = rows.filter((r) => !r.head).map(({ cells: [text, rail] }) => ({
        title: text!.text,
        tags: partsIn(text!.html, 'tag').map((t) => t.text),
        rail: rail!.text,
        status: statusesIn(rail!.html),
      }))
      return { head: head?.head?.text, status: head ? statusesIn(head.cells[0]!.html) : [], rows: slices }
    })
    return { title: title!.text, named: names.every((n) => n === title!.attrs['id']), status: statusesIn(section.html.slice(0, section.html.indexOf('<table'))), groups }
  })
}

describe('tab panels', () => {
  it('log blocks: one per sprint, named by its heading, its waves as row groups; a fix run has one Agents block', () => {
    const repo = chess()
    const run = runOf(repo)
    const pipeline = buildPipeline(repo, PLAN, NOW)!
    const plan = renderToStaticMarkup(createElement(LogTab, { repo, run, pipeline, now: NOW, actions: [] }))
    const blocks = blocksIn(plan)
    // chess-web has one sprint, ladder, with three waves.
    expect(blocks).toHaveLength(1)
    const [sprint] = blocks
    // The heading names the block and its table; the sprint's state sits beside it (the run's: nothing stops it, nothing runs).
    expect(sprint!.title).toBe('Sprint 1 · ladder')
    expect(sprint!.named).toBe(true)
    expect(sprint!.status).toEqual([{ word: 'waiting', tone: 's-idle' }])
    // One row group per wave: a `Wave N` header with its status, then its slices.
    expect(sprint!.groups.map((g) => [g.head, g.status.map((s) => s.word), g.rows.length])).toEqual(pipeline.log.map((g) => [`Wave ${g.wave}`, [g.status], g.rows.length]))
    // Each wave's header heads its row group, so a screen reader names the group by it.
    expect(elementsIn(plan, 'th').map((th) => th.attrs['scope'])).toEqual(pipeline.log.map(() => 'rowgroup'))
    const rowOf = (html: string, code: string) => blocksIn(html).flatMap((b) => b.groups.flatMap((g) => g.rows)).find((r) => r.title.startsWith(`${code} · `))!
    // Confidence is a quiet tag after the title and model; the status column holds no confidence.
    expect(rowOf(plan, 'L1')).toMatchObject({ title: expect.stringMatching(/ · opus medium confidence$/), tags: ['medium confidence'], rail: '', status: [] })
    // A running slice: its figures follow the title (after the model, before the tag); the rail holds only `running`.
    const t1 = { id: 't1', session: 's', type: 'pod:engineer', tokens: 392_000, ended: false, sprint: 'ladder', slice: 'T1', startedAt: NOW - 38 * MIN, lastAt: NOW - MIN }
    const live = chess([], { agents: [t1] })
    const livePlan = renderToStaticMarkup(createElement(LogTab, { repo: live, run: runOf(live), pipeline: buildPipeline(live, PLAN, NOW)!, now: NOW, actions: [] }))
    expect(rowOf(livePlan, 'T1')).toMatchObject({ title: expect.stringMatching(/ · opus · \d+ min · 392k tok$/), rail: 'running', status: [{ word: 'running', tone: 's-run' }] })
    // Each status cell holds only a status or nothing: no figures.
    for (const html of [plan, livePlan]) for (const row of blocksIn(html).flatMap((b) => b.groups.flatMap((g) => g.rows))) expect(row.rail).toBe(row.status.map((s) => s.word).join(' '))
    // A slice with no figures yet (T1, pending) leaves its status cell empty, so a phone shows no stray middle dot.
    expect(rowOf(plan, 'T1')).toMatchObject({ rail: '', status: [] })

    // A fix run's agent log: one block, headed Agents, its rows straight under it.
    const eng: AgentRun = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, branch: 'fix-scroll', startedAt: NOW - 10 * MIN, lastAt: NOW - MIN }
    const fixRepo: BoardRepo = withAppRuns({
      id: 'web',
      name: 'web',
      path: '/r/web',
      source: 'claim',
      model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }),
      agents: [eng],
      prs: [],
      claims: [{ portBase: 3100, repoPath: '/r/web', plan: 'fix-scroll' }],
    })
    const fix = renderToStaticMarkup(createElement(LogTab, { repo: fixRepo, run: runOf(fixRepo, 'fix-scroll'), fixPipeline: buildFixPipeline(fixRepo, 'fix-scroll', NOW)!, now: NOW, actions: [] }))
    const agents = blocksIn(fix)
    expect(agents.map((b) => [b.title, b.named, b.status])).toEqual([['Agents', true, []]])
    expect(agents[0]!.groups).toHaveLength(1)
    expect(agents[0]!.groups[0]!.head).toBeUndefined()
    // Its rows too: the label, then the time inline; the rail holds only the agent's state.
    expect(agents[0]!.groups[0]!.rows).toHaveLength(1)
    const [row] = agents[0]!.groups[0]!.rows
    expect(row!.title).toMatch(/^\S.* · \S/)
    expect(row!.status).toHaveLength(1)
    expect(row!.rail).toBe(row!.status[0]!.word)
  })

  it("the Log never disagrees with the runs list: the current sprint and its in-progress wave take the run's state", () => {
    const pair = (statuses: { word: string; tone: string | undefined }[]) => statuses.map((s) => [s.tone, s.word]).flat()
    const chipOf = (html: string) => pair(blocksIn(html).find((b) => b.title === 'Sprint 1 · ladder')!.status)
    const waveOf = (html: string, n: number) => pair(blocksIn(html).flatMap((b) => b.groups).find((g) => g.head === `Wave ${n}`)!.status)
    const logOf = (repo: BoardRepo) => {
      const run = runOf(repo)
      return { run, html: renderToStaticMarkup(createElement(LogTab, { repo, run, pipeline: buildPipeline(repo, PLAN, NOW)!, now: NOW, actions: [] })) }
    }
    // Halted: gate 3 BLOCKED to you.
    const halted = logOf(chess([addQueue(entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, 'gate 3 auto-merge-fail: PR #78 has no passing CI'))]))
    expect(halted.run.state).toBe('blocked')
    expect(chipOf(halted.html)).toEqual(['s-bad', 'blocked'])
    expect(waveOf(halted.html, 3)).toEqual(['s-bad', 'blocked'])
    // A BLOCKED from an engineer to you, no agents.
    const asks = logOf(chess([addQueue(entry('BLOCKED', 'engineer → human', `plan: ${PLAN}`, 'The rates file is missing.'))]))
    expect(asks.run.state).toBe('needs-you')
    expect(chipOf(asks.html)).toEqual(['s-you', 'needs you'])
    expect(waveOf(asks.html, 3)).toEqual(['s-you', 'needs you'])
    // Done waves keep their merged status.
    expect(waveOf(asks.html, 1)[1]).toMatch(/^merged/)
    // Idle (no asks, nothing runs): the sidebar keeps idle; the Log reads waiting, for the sprint and its wave.
    const idle = logOf(chess([(f) => (f[QUEUE] = '# Handoff Queue\n')]))
    expect(idle.run.state).toBe('idle')
    expect(chipOf(idle.html)).toEqual(['s-idle', 'waiting'])
    expect(waveOf(idle.html, 3)).toEqual(['s-idle', 'waiting'])
  })

  it("the open agent's row", () => {
    const eng = (id: string, branch: string, startedAt: number): AgentRun => ({ id, session: 's', type: 'pod:engineer', tokens: 0, ended: true, branch, startedAt, lastAt: startedAt + MIN })
    const repo: BoardRepo = withAppRuns({
      id: 'web',
      name: 'web',
      path: '/r/web',
      source: 'claim',
      model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }),
      agents: [eng('e1', 'fix-scroll', NOW - 20 * MIN), eng('e2', 'fix-scroll', NOW - 10 * MIN)],
      prs: [],
      claims: [{ portBase: 3100, repoPath: '/r/web', plan: 'fix-scroll' }],
    })
    const run = runOf(repo, 'fix-scroll')
    const fixPipeline = buildFixPipeline(repo, 'fix-scroll', NOW)!
    const rows = (agent?: string) => {
      const html = renderToStaticMarkup(createElement(LogTab, { repo, run, fixPipeline, agent, now: NOW, actions: [] }))
      const table = elementsIn(html, 'table')[0]!
      return elementsIn(table.html, 'tr').map((tr) => [elementsIn(tr.html, 'a')[0]?.attrs['href']?.split('/').at(-1), tr.attrs['aria-current']])
    }
    expect(rows('e2')).toEqual([['e1', undefined], ['e2', 'true']])
    expect(rows('e1')).toEqual([['e1', 'true'], ['e2', undefined]])
    expect(rows()).toEqual([['e1', undefined], ['e2', undefined]])
    // An agent this run doesn't have marks no row.
    expect(rows('gone')).toEqual([['e1', undefined], ['e2', undefined]])
  })

  it('log sections', () => {
    const other: AgentRun = { id: 'o1', session: 's', type: 'general-purpose', tokens: 0, ended: true, startedAt: NOW - 20 * MIN, lastAt: NOW - 10 * MIN }
    const at = (html: string, label: string) => {
      const i = html.indexOf(`aria-label="${label}"`)
      expect(i, label).toBeGreaterThanOrEqual(0)
      return i
    }

    // A plan: the slice log, then Other activity, then the Action log. No pipeline.
    const repo = withAppSession(chess([], { agents: [other] }), 'other', { sessionId: 's' })
    const run = runOf(repo)
    const pipeline = buildPipeline(repo, PLAN, NOW)!
    const action = { at: NOW - MIN, repoId: 'chess', repo: 'chess-web', target: 'PR #77', action: 'merge', result: 'merged' } as const
    const plan = renderToStaticMarkup(createElement(LogTab, { repo, run, pipeline, now: NOW, actions: [action] }))
    expect(at(plan, 'Slice log')).toBeLessThan(at(plan, 'Other activity'))
    expect(at(plan, 'Other activity')).toBeLessThan(at(plan, 'Action log'))
    expect(plan).not.toContain('aria-label="Agent log"')
    expect(plan).not.toContain('aria-label="Pipeline"')
    expect(plan).toContain('chess-web · PR #77')

    // A fix run: the agent log, then Other activity and the Action log. No pipeline, no slice log.
    const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }
    const eng: AgentRun = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, branch: 'fix-scroll', startedAt: NOW - 10 * MIN, lastAt: NOW - MIN }
    const fixRepo: BoardRepo = withAppSession({
      id: 'web',
      name: 'web',
      path: '/r/web',
      source: 'claim',
      model: buildRepoModel(files),
      agents: [eng, other],
      prs: [],
      claims: [{ portBase: 3100, repoPath: '/r/web', plan: 'fix-scroll' }],
    }, 'fix-scroll', { sessionId: 's' })
    const fixRun = runOf(fixRepo, 'fix-scroll')
    const fixPipeline = buildFixPipeline(fixRepo, 'fix-scroll', NOW)!
    const fix = renderToStaticMarkup(createElement(LogTab, { repo: fixRepo, run: fixRun, fixPipeline, now: NOW, actions: [] }))
    expect(at(fix, 'Agent log')).toBeLessThan(at(fix, 'Other activity'))
    expect(at(fix, 'Other activity')).toBeLessThan(at(fix, 'Action log'))
    expect(fix).not.toContain('aria-label="Slice log"')
    expect(fix).not.toContain('aria-label="Pipeline"')
    // The open engineer's view follows the agent log when an agent is picked.
    expect(fix).not.toContain('aria-label="Engineer for')
    const open = renderToStaticMarkup(createElement(LogTab, { repo: fixRepo, run: fixRun, fixPipeline, agent: 'e1', now: NOW, actions: [] }))
    expect(at(open, 'Agent log')).toBeLessThan(open.indexOf('aria-label="Engineer for'))
    expect(open.indexOf('aria-label="Engineer for')).toBeLessThan(at(open, 'Other activity'))

    // A fix with no agent yet: the empty note in place of the agent log.
    const idle = { ...fixRepo, agents: [] }
    const none = renderToStaticMarkup(createElement(LogTab, { repo: idle, run: runOf(idle, 'fix-scroll'), fixPipeline: buildFixPipeline(idle, 'fix-scroll', NOW)!, now: NOW, actions: [] }))
    expect(none).toContain('No agent has started on this fix yet.')
    expect(at(none, 'Action log')).toBeGreaterThan(none.indexOf('No agent has started'))

    // A /pod:task run with no agent yet: the note names a task.
    const task = withAppSession({ ...idle, claims: [{ portBase: 3100, repoPath: '/r/web', plan: 'task-scroll' }] }, 'task-scroll')
    const taskNone = renderToStaticMarkup(createElement(LogTab, { repo: task, run: runOf(task, 'task-scroll'), fixPipeline: buildFixPipeline(task, 'task-scroll', NOW)!, now: NOW, actions: [] }))
    expect(taskNone).toContain('No agent has started on this task yet.')
  })
})
