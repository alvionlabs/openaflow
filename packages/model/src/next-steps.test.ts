import { describe, expect, it } from 'vitest'
import { loadFixture, withAppRuns, withAppSession } from '../test/load-fixture.ts'
import type { BoardRepo, Claim, HostedSession, PrStatus, SavedRun } from './board.ts'
import { ASKS_DETAIL, BLOCKED_DETAIL, emptyMessage, entryRows, FINISHED_DETAIL, FINISHED_TITLE, MORE_DETAIL, MORE_TITLE, nextStepItems, NO_STATE, NOTHING_TITLE, PLAN_DONE_DETAIL, PLAN_DONE_TITLE, READ_TERMINAL, REPO_BLOCKED_DETAIL, RUNNING_TITLE, SESSION_ENDED_TITLE, START_DETAIL, START_TITLE, waitingEntries, type NextStepItem } from './next-steps.ts'
import { runCards } from './run-cards.ts'
import { buildRepoModel } from './run-model.ts'
import { listRows, listRuns, type RunSummary } from './runs.ts'

// The words-only core behind web's Next step card and the desktop shell's toasts. Web's next-step.test.ts covers every
// rule through the page's layer; these cases pin what the core alone must give: no chips, the order, and the cards.

const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`
const T1_BLOCKED = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', "T1 can't reach the rates file.")
const PICK = entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'decision: pick the step size.')
const UNJOINED = entry('PENDING', 'orchestrator → human', '', 'Check the npm cache.')
const NOTE = entry('NOTE', 'engineer → human', 'sprint: ladder · slice: T1', 'The rates file moved.')

const onlyQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = ['# Handoff Queue', '', ...lines, ''].join('\n')
}
/** Started with /pod:code: no autopilot line in the plan doc or the sprint doc. */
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
const runOf = (repo: BoardRepo, plan: string | undefined): RunSummary => {
  const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === plan)
  if (!run) throw new Error(`no run ${plan}`)
  return run
}
/** The cards of the run's flow. */
const flowCards = (repo: BoardRepo, run: RunSummary) => runCards(repo, run, NOW).slots.flatMap((s) => s.cards)
/** The run, or with no plan the repo's own row, as the page lists it. */
const rowOf = (repo: BoardRepo, plan: string | undefined): RunSummary => listRows({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === plan)!
const all = (s: { card: NextStepItem; rest: NextStepItem[] } | undefined) => (s ? [s.card, ...s.rest] : [])

describe('next step items', () => {
  it('a blocked entry heads the card, in words only: no chip on the item or its row', () => {
    const repo = chess([onlyQueue(T1_BLOCKED)])
    const steps = nextStepItems(runOf(repo, PLAN), repo, NOW)
    expect(steps?.card).toMatchObject({ key: `entry:${T1_BLOCKED}`, tier: 'blocked', detail: BLOCKED_DETAIL, action: { kind: 'answer', repoId: 'chess', line: T1_BLOCKED } })
    expect(steps?.card).not.toHaveProperty('kind')
    expect(steps?.card.entry).not.toHaveProperty('chip')
    expect(steps?.card.entry).toMatchObject({ line: T1_BLOCKED, kind: 'other', answerable: true })
  })

  it('orders blocked, merge, reply, pending, then info', () => {
    const repo = chess([manual, onlyQueue(NOTE, PICK, T1_BLOCKED), t1Pushed], { prs: [gh(78, 'open')] })
    const steps = nextStepItems(runOf(repo, PLAN), repo, NOW)
    expect(all(steps).map((i) => i.tier)).toEqual(['blocked', 'merge', 'reply', 'pending', 'info'])
    expect(all(steps).map((i) => i.key)).toEqual([`entry:${T1_BLOCKED}`, 'pr:78', `reply:${PLAN}`, `entry:${PICK}`, `entry:${NOTE}`])
  })

  it('each note shows in one place: a run has its own, and the repo page has the ones for the whole repo', () => {
    const TASK = 'task-scroll'
    const stop = entry('BLOCKED', 'orchestrator → human', '', 'Sign in to npm again.')
    const taskNote = entry('PENDING', 'engineer → human', `slice: ${TASK}`, 'Pick a scroll speed.')
    const claims: Claim[] = [{ portBase: 3100, repoPath: '/c', plan: TASK }]
    const repo = chess([onlyQueue(UNJOINED, PICK, stop, taskNote)], { claims })
    const linesOf = (plan: string | undefined) => all(nextStepItems(rowOf(repo, plan), repo, NOW)).flatMap((i) => (i.entry ? [i.entry.line] : []))
    expect(linesOf(PLAN)).toEqual([PICK])
    expect(linesOf(TASK)).toEqual([taskNote])
    expect(linesOf(undefined)).toEqual([stop, UNJOINED])
    // The stop heads the repo's own page, with its answer.
    expect(nextStepItems(rowOf(repo, undefined), repo, NOW)?.card).toMatchObject({ tier: 'blocked', status: 'blocked', detail: REPO_BLOCKED_DETAIL, action: { kind: 'answer', line: stop } })
    // A stop that names the one-off run heads its card, and the run's state says the same. A note does neither.
    const taskStop = entry('BLOCKED', 'engineer → human', `slice: ${TASK}`, 'The rates file is missing.')
    const stopped = chess([onlyQueue(taskNote, taskStop)], { claims })
    expect(rowOf(repo, TASK).state).toBe('idle')
    expect(nextStepItems(rowOf(repo, TASK), repo, NOW)?.card.tier).toBe('nothing')
    expect(rowOf(stopped, TASK).state).toBe('blocked')
    expect(nextStepItems(rowOf(stopped, TASK), stopped, NOW)?.card).toMatchObject({ tier: 'blocked', status: 'blocked', detail: BLOCKED_DETAIL, entry: { line: taskStop } })
    expect(rowOf(stopped, PLAN).state).not.toBe('blocked')
    // The one-off run left the list: its note stays readable, on the repo's page.
    expect(waitingEntries({ ...repo, branches: [] }, rowOf({ ...repo, branches: [] }, undefined), NOW).map((e) => e.line)).toContain(taskNote)
  })

  it("the page of a repo with runs offers more work, and doesn't say that it has no plan", () => {
    const repo = chess([onlyQueue()])
    expect(nextStepItems(rowOf(repo, undefined), repo, NOW)?.card).toMatchObject({ key: 'new-session', title: MORE_TITLE, detail: MORE_DETAIL })
  })

  it('a repeated line keys its repeat #2, so a key never depends on where it sits', () => {
    const repo = chess([onlyQueue(T1_BLOCKED, T1_BLOCKED)])
    expect(all(nextStepItems(runOf(repo, PLAN), repo, NOW)).map((i) => i.key)).toEqual([`entry:${T1_BLOCKED}`, `entry:${T1_BLOCKED}#2`])
  })

  it('nothing to act on: a repo row gets the start card; an unreadable one keeps its empty message', () => {
    const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }
    const bare: BoardRepo = { id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [] }
    expect(nextStepItems(runOf(bare, undefined), bare, NOW)).toEqual({
      card: { key: 'new-session', tier: 'nothing', status: 'idle', title: START_TITLE, detail: START_DETAIL, action: { kind: 'new-session', repoId: 'notes' } },
      rest: [],
    })
    // A set-up repo with no docs in its state: the start card still, its detail names Map.
    const unset: BoardRepo = { ...bare, model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }) }
    const row = runOf(unset, undefined)
    expect(row.state).toBe('unsupported')
    expect(emptyMessage(row, unset)).toBe(NO_STATE)
    expect(nextStepItems(row, unset, NOW)?.card).toMatchObject({ key: 'new-session', detail: NO_STATE })
  })

  it('no run, no repo, or a run of another repo: undefined', () => {
    const repo = chess()
    const run = runOf(repo, PLAN)
    expect(nextStepItems(undefined, repo, NOW)).toBeUndefined()
    expect(nextStepItems(run, undefined, NOW)).toBeUndefined()
    expect(nextStepItems({ ...run, repoId: 'other' }, repo, NOW)).toBeUndefined()
  })

  it('entry rows map the waiting entries one to one', () => {
    const repo = chess([onlyQueue(PICK, NOTE)])
    const run = runOf(repo, PLAN)
    const rows = entryRows(repo, run, NOW)
    expect(rows.map((r) => r.line)).toEqual(waitingEntries(repo, run, NOW).map((e) => e.line))
    expect(rows.map((r) => r.key)).toEqual(rows.map((r, i) => `${i}:${r.line}`))
    expect(rows.find((r) => r.line === PICK)).toMatchObject({ kind: 'decision', text: 'pick the step size.' })
    expect(entryRows(undefined, run, NOW)).toEqual([])
  })
})

// Pod's own sentences (sprint true-status, contract 5): a door PR's warning, and a final review that still fails.
describe('merge warnings', () => {
  const orch = (body: string, fields = `plan: ${PLAN}`) => entry('PENDING', 'orchestrator → human', fields, body)
  const DOOR = orch('one-way door in PR #78 — drops the `rates` table, undo: restore the dump, then run `git revert abc123`')
  const complete = (review: string) => orch(`plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review ${review}, 0 open entries sorted in the hand-back`)
  const card = (repo: BoardRepo) => nextStepItems(runOf(repo, PLAN), repo, NOW)!.card
  const DOOR_TEXT = 'One-way door: drops the rates table, undo: restore the dump, then run git revert abc123.'

  it('warnings on a merge card: the door text of that PR, and a failed check adds its own', () => {
    const wave = (queue: string[], checks: PrStatus['checks']) => chess([manual, onlyQueue(...queue), t1Pushed], { prs: [{ ...gh(78, 'open'), checks }] })
    expect(card(wave([DOOR], 'pass'))).toMatchObject({ key: 'pr:78', action: { kind: 'merge', number: 78 }, warnings: [DOOR_TEXT] })
    expect(card(wave([DOOR], 'fail')).warnings).toEqual([DOOR_TEXT, 'A check failed.'])
    // An entry with no plan still names its PR.
    expect(card(wave([orch('**one-way door in PR `#78`** — drops the `rates` table, undo: restore the dump, then run `git revert abc123`', '')], 'fail')).warnings).toEqual([DOOR_TEXT, 'A check failed.'])
    // Another PR's door, a resolved one, and checks still running warn of nothing.
    const others = [DOOR.replace('#78', '#79'), DOOR.replace('**Resolution:** pending', '**Resolution:** 2026-10-20 — accepted, PR #78 merged')]
    for (const checks of ['pass', 'pending', 'none'] as const) expect(card(wave(others, checks)), checks).not.toHaveProperty('warnings')
  })

  it('a door entry is never the card while its PR waits, stays answerable in the rest, and is the card once merged', () => {
    // Under autopilot the open wave PR isn't yours to merge: still no main action on the door.
    const auto = nextStepItems(runOf(chess([onlyQueue(DOOR), t1Pushed], { prs: [gh(78, 'open')] }), PLAN), chess([onlyQueue(DOOR), t1Pushed], { prs: [gh(78, 'open')] }), NOW)!
    expect(auto.card.key).toBe('nothing')
    expect(auto.rest).toMatchObject([{ key: `entry:${DOOR}`, action: { kind: 'answer' } }])
    const merged = card(chess([onlyQueue(DOOR), t1Pushed], { prs: [gh(78, 'merged')] }))
    expect(merged).toMatchObject({ key: `entry:${DOOR}`, entry: { done: 'PR #78 merged' } })
  })

  it('the final review still fails: a warning and a secondary Merge on the card, and an orange review in the flow', () => {
    const review = (repo: BoardRepo) => flowCards(repo, runOf(repo, PLAN)).find((c) => c.key === 'reviewer')
    const at = (words: string, state: PrStatus['state'] = 'open') => chess([manual, onlyQueue(complete(words))], { prs: [gh(80, state)] })
    for (const words of ['still failing', '**still failing**']) {
      expect(card(at(words))).toMatchObject({ key: 'pr:80', warnings: ['The final review still fails.'], mergeSecondary: true })
      expect(review(at(words))).toMatchObject({ state: 'you', detail: 'problems left' })
    }
    const pass = at('pass')
    expect(card(pass)).toMatchObject({ key: 'pr:80' })
    expect(card(pass)).not.toHaveProperty('warnings')
    expect(card(pass)).not.toHaveProperty('mergeSecondary')
    expect(review(pass)?.state).not.toBe('you')
    // Merged anyway: you took it, so nothing is left for you.
    expect(review(at('still failing', 'merged'))?.state).not.toBe('you')
  })
})

// Sprint true-status, contract 4: what the card says once the run's own session stands still, or asks.
describe('a session that stopped', () => {
  const at = NOW - 5 * 60_000
  const ended = (why: 'done' | 'error' | 'interrupted'): Partial<HostedSession> => ({ turn: { state: 'ended', why, at } })
  const base = (edits: Edit[], extra: Partial<BoardRepo> = {}) => ({ ...chess(edits, extra), hosted: undefined })
  const cards = (edits: Edit[], over: Partial<HostedSession>, extra: Partial<BoardRepo> = {}, run = PLAN) => {
    const repo = withAppSession(base(edits, extra), run, over)
    return nextStepItems(runOf(repo, run), repo, NOW)!
  }
  const auto = [onlyQueue(PICK)]
  const byHand = [manual, onlyQueue(PICK)]
  const terminal = { tier: 'reply', status: 'needs-you', action: { kind: 'open-terminal' } }

  it('the card of a stopped run', () => {
    // Session ended: Resume when it works, else a new session, because pod reads its place from the docs.
    const closed = { state: 'ended' as const, turn: { state: 'working' as const, at } }
    expect(cards(byHand, { ...closed, resume: 'no folder' }).card).toMatchObject({
      ...terminal,
      title: "This run's Claude session has ended",
      detail: `Resume can't start it again: the Terminal tab says why. To go on, press New session and enter \`/pod:code ${PLAN}\`.`,
    })
    expect(cards(byHand, { ...closed, resume: 'no folder' }).card).not.toHaveProperty('step')
    // An API error and an interrupt: on both kinds of run.
    const goOn = { ...terminal, detail: 'Send `continue` to go on.', step: { kind: 'send', send: { word: 'continue', key: `stop:mark-${PLAN}:${at}`, marker: `mark-${PLAN}` } } }
    for (const edits of [auto, byHand]) {
      expect(cards(edits, ended('error')).card).toMatchObject({ ...goOn, title: 'Claude stopped on an API error' })
      expect(cards(edits, ended('interrupted')).card).toMatchObject({ ...goOn, title: 'Claude was interrupted' })
    }
    // Autopilot's turn ended normally, and nothing on the board says why.
    expect(cards(auto, ended('done')).card).toMatchObject({
      ...terminal,
      title: 'Autopilot stopped at its limit',
      detail: `Send \`/pod:autopilot ${PLAN}\` to go on.`,
      step: { kind: 'send', send: { word: 'autopilot' } },
    })
    // Anything else: today's reply, else Claude waits. An answered note gives the reply.
    const answered = [manual, onlyQueue(`${PICK} **Answer (human):** 4`)]
    const waits = cards(byHand, ended('done')).card
    expect(waits).toMatchObject({ ...terminal, title: 'Claude waits for you in the terminal', detail: 'Open the terminal and read its last message.' })
    expect(waits).not.toHaveProperty('step')
    const reply = cards(answered, ended('done'))
    expect(reply.card).toMatchObject({ key: `reply:${PLAN}`, title: 'Send continue', detail: 'You answered 1 entry: reply continue so pod reads it.', step: { kind: 'send', send: { word: 'continue' } } })
    // One card says how to go on, never two.
    expect(all(cards(answered, ended('error'))).filter((i) => i.tier === 'reply')).toHaveLength(1)
    // A one-off run has no pod command to type.
    const task = { claims: [{ portBase: 3100, repoPath: '/c', plan: 'task-scroll' }] }
    expect(cards(byHand, ended('done'), task, 'task-scroll').card.title).toBe('Claude waits for you in the terminal')
    expect(cards(byHand, { ...closed, resume: 'no folder' }, task, 'task-scroll').card.detail).toBe("Resume can't start it again: the Terminal tab says why.")
  })

  it('resume first, then the word', () => {
    const answered = [manual, onlyQueue(`${PICK} **Answer (human):** 4`)]
    const marker = `mark-${PLAN}`
    const closed = { state: 'ended' as const, turn: { state: 'ended' as const, why: 'done' as const, at }, resume: 'ok' as const }
    const back = (atStart: 'resume' | 'clear') => ({ turn: { state: 'ended' as const, why: 'done' as const, at: at + 60_000, atStart }, prompted: false })
    for (const [edits, word, text] of [
      [auto, 'autopilot', `/pod:autopilot ${PLAN}`],
      [byHand, 'continue', 'continue'],
      [answered, 'continue', 'continue'],
    ] as const) {
      const before = cards([...edits], closed).card
      expect(before.step).toEqual({ kind: 'resume', marker, word })
      expect(before.detail).toContain(`Resume it, then send \`${text}\`.`)
      const after = cards([...edits], back('resume')).card
      expect(after.step).toMatchObject({ kind: 'send', send: { word, marker } })
      // The session is only back: no limit stopped it, and nothing failed.
      expect(after.title).toBe(edits === answered ? 'Send continue' : 'Claude waits for you in the terminal')
    }
    // An empty conversation after /clear is no limit either.
    expect(cards(auto, back('clear')).card).toMatchObject({ title: 'Claude waits for you in the terminal', step: { kind: 'send', send: { word: 'autopilot' } } })
  })

  it('the card speaks for the session that touched the run last, also while an older one is open', () => {
    const planned = withAppSession(base(auto), PLAN, ended('done'))
    const repo = withAppSession(planned, PLAN, { marker: 'mark-built', sessionId: 'built', sessions: ['built'], state: 'ended', resume: 'ok', plans: [{ slug: PLAN, at: at }], turn: { state: 'working', at } })
    expect(nextStepItems(runOf(repo, PLAN), repo, NOW)!.card).toMatchObject({
      key: `stop:mark-built:${at}`,
      title: "This run's Claude session has ended",
      step: { kind: 'resume', marker: 'mark-built', word: 'autopilot' },
    })
  })

  it('a draft that holds Auto-continue: the card says why it waits', () => {
    const repo = withAppSession(base([manual, onlyQueue(), t1Pushed], { prs: [gh(78, 'merged')] }), PLAN, ended('done'))
    const card = (over: { blocked?: 'draft'; lastKey?: string }) => nextStepItems(runOf(repo, PLAN), repo, NOW, { repoId: 'chess', run: PLAN, ...over })!.card
    expect(card({ blocked: 'draft' })).toMatchObject({ title: 'Send continue', step: { kind: 'send' } })
    expect(card({ blocked: 'draft' }).detail).toMatch(/^Auto-continue waits: .*input box/)
    expect(card({}).detail).toBe('PR #78 merged.')
    // Not due any more: the old mark says nothing.
    expect(card({ blocked: 'draft', lastKey: 'wave-merged:78' }).detail).toBe('PR #78 merged.')
  })

  it('a send that went wrong', () => {
    const trouble = (outcome: 'left' | 'differs' | 'unconfirmed', run = PLAN) => ({ sendTrouble: [{ run, marker: `mark-${PLAN}`, at, word: 'continue' as const, outcome }] })
    const titles = new Set<string>()
    for (const outcome of ['left', 'differs', 'unconfirmed'] as const) {
      // Before a PR to merge; after a BLOCKED.
      const s = cards([manual, onlyQueue(PICK), t1Pushed], ended('done'), { prs: [gh(78, 'open')], ...trouble(outcome) })
      expect(s.card).toMatchObject({ key: `trouble:mark-${PLAN}:${at}`, tier: 'trouble', action: { kind: 'open-terminal' } })
      expect(s.card.detail).toContain('Auto-continue is off for this run.')
      expect(s.card.detail).toContain('`continue`')
      expect(s.rest.map((i) => i.key)).toContain('pr:78')
      const blocked = cards([onlyQueue(T1_BLOCKED)], ended('done'), trouble(outcome))
      expect(blocked.card.key).toBe(`entry:${T1_BLOCKED}`)
      expect(blocked.rest[0]!.tier).toBe('trouble')
      titles.add(s.card.title)
    }
    expect(titles.size).toBe(3)
    // Nothing offers to send again beside it, on the card or in the rest: a second word could follow the first.
    for (const edits of [auto, byHand, [manual, onlyQueue(`${PICK} **Answer (human):** 4`)]]) {
      const s = cards([...edits], ended('done'), trouble('unconfirmed'))
      expect(s.card.tier).toBe('trouble')
      expect(all(s).filter((i) => i.step !== undefined || i.tier === 'reply')).toEqual([])
    }
    // It also comes before Claude's own question. Another run's trouble shows nothing here.
    expect(cards(byHand, { turn: { state: 'asks', at } }, trouble('differs')).card.tier).toBe('trouble')
    expect(all(cards(byHand, ended('done'), trouble('left', 'other'))).some((i) => i.tier === 'trouble')).toBe(false)
    // The run got another name since the send.
    const saved = [{ id: 'x', kind: 'work' as const, startedAt: 1, ref: PLAN, others: ['task-old'], sessions: [`mark-${PLAN}`] }]
    expect(cards(byHand, ended('done'), { ...trouble('left', 'task-old'), saved, refs: [PLAN] }).card.tier).toBe('trouble')
  })

  it('a BLOCKED, a plan-complete entry, a handed-back PR and a merged one come before it', () => {
    const complete = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass, 0 open entries`)
    for (const over of [ended('done'), ended('error'), { state: 'ended' as const }]) {
      for (const by of [[], [manual]]) {
        const key = (edits: Edit[], prs: PrStatus[]) => {
          const s = cards([...by, ...edits], over, { prs })
          expect(all(s).some((i) => i.key.startsWith('stop:'))).toBe(false)
          return s.card.key
        }
        expect(key([onlyQueue(T1_BLOCKED)], [])).toBe(`entry:${T1_BLOCKED}`)
        // Answered: pod reads the answer on its reply, so that is the card.
        for (const line of [T1_BLOCKED, T1_BLOCKED.replace('engineer', 'orchestrator')]) expect(key([onlyQueue(`${line} **Answer (human):** retry`)], [])).toBe(`reply:${PLAN}`)
        expect(key([onlyQueue(complete)], [gh(80, 'open')])).toBe('pr:80')
        expect(key([onlyQueue(), t1Pushed], [gh(78, 'open')])).toBe('pr:78')
        expect(key([onlyQueue(), t1Pushed], [gh(78, 'merged')])).toBe(`reply:${PLAN}`)
      }
    }
  })

  it('Claude asks: the waiting card, under a BLOCKED only, and nothing to type', () => {
    const asks = { turn: { state: 'asks' as const, at } }
    const s = cards([manual, onlyQueue(PICK), t1Pushed], asks, { prs: [gh(78, 'open')] })
    expect(s.card).toMatchObject({ key: `waiting:mark-${PLAN}`, status: 'needs-you', goesOn: true, title: 'Claude waits for you in the terminal', action: { kind: 'open-terminal' } })
    expect(s.card.detail).toContain('permission')
    expect(s.rest.map((i) => i.key)).toEqual(['pr:78', `entry:${PICK}`])
    expect(cards([onlyQueue(T1_BLOCKED)], asks).card.key).toBe(`entry:${T1_BLOCKED}`)
    // A session that joins no run: the repo row reads the same.
    const row = withAppSession(base([onlyQueue()]), 'nothing-here', asks)
    const run = runOf(row, undefined)
    expect(run.state).toBe('needs-you')
    expect(nextStepItems(run, row, NOW)!.card).toMatchObject({ key: 'waiting:mark-nothing-here', detail: s.card.detail })
  })

  it('Claude asks: the card says the same as the orange one of the flow', () => {
    const read = (kind?: 'permission' | 'question' | 'plan') => {
      const repo = withAppSession(base(byHand), PLAN, { turn: { state: 'asks', at, ...(kind && { kind }) } })
      const run = runOf(repo, PLAN)
      const orange = flowCards(repo, run).find((c) => c.terminal !== undefined)!
      return { card: nextStepItems(run, repo, NOW)!.card, says: orange.detail }
    }
    for (const kind of ['permission', 'question', 'plan'] as const) {
      const { card, says } = read(kind)
      expect(card).toEqual({ ...read().card, detail: `It ${says}. The app never answers for you.` })
    }
    expect(read()).toMatchObject({ card: { detail: ASKS_DETAIL }, says: 'waits for your answer' })
  })

  it('pod works on past the hand-back: Merge stays, and the card says running', () => {
    const complete = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass, 0 open entries`)
    const repo = withAppSession(base([onlyQueue(complete)], { prs: [gh(80, 'open')] }), PLAN, { turn: { state: 'working', at } })
    expect(runOf(repo, PLAN).state).toBe('running')
    expect(nextStepItems(runOf(repo, PLAN), repo, NOW)!.card).toMatchObject({ key: 'pr:80', status: 'running' })
  })
})

// Sprint file-viewer §10: a finished plan's card opens its report.
describe('a finished run', () => {
  const pr = { number: 80, url: 'https://github.com/o/r/pull/80' }
  const finished = (over: Partial<HostedSession> = {}, end: Partial<SavedRun> = { pr }, queue: string[] = []) => {
    const repo = chess([onlyQueue(...queue)], { refs: [PLAN], hosted: [], saved: [{ id: 'a', kind: 'work', ref: PLAN, startedAt: 1, sessions: ['m'], finishedAt: NOW, left: ['the local branch x'], ...end }] })
    return withAppSession(repo, PLAN, { marker: 'm', turn: { state: 'ended', why: 'done', at: NOW - 60_000 }, ...over })
  }
  const stepsOf = (repo: BoardRepo) => nextStepItems(runOf(repo, PLAN), repo, NOW)!

  it('has the Finished card, and nothing to send', () => {
    const own = { kind: 'finished', repoId: 'chess' }
    // Also while the user types on in its session, or after it closed.
    for (const over of [{}, { turn: { state: 'working', at: NOW } }, { state: 'ended', resume: 'ok' }] as const) {
      const { card, rest } = stepsOf(finished(over))
      expect(card).toMatchObject({ tier: 'nothing', status: 'finished', title: FINISHED_TITLE, detail: FINISHED_DETAIL, left: ['the local branch x'] })
      expect(card.action).toStrictEqual({ ...own, pr })
      expect(card).not.toHaveProperty('step')
      expect(rest).toEqual([])
    }
    const bare = stepsOf(finished({}, { left: [] })).card
    expect(bare.action).toStrictEqual(own)
    expect(bare).not.toHaveProperty('left')
  })

  it('opens the terminal while Claude asks', () => {
    const asks = stepsOf(finished({ turn: { state: 'asks', at: NOW, kind: 'permission' } }))
    expect(asks).toMatchObject({ card: { tier: 'nothing', status: 'finished', title: FINISHED_TITLE, action: { kind: 'finished', pr, terminal: 'm' } }, rest: [] })
    expect(asks.card.detail).toContain('asks for permission')
  })

  it('keeps its open notes, and none of them stops it', () => {
    const done = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass, 0 open entries`)
    const { card, rest } = stepsOf(finished({}, { pr }, [done, PICK]))
    expect(card.title).toBe(FINISHED_TITLE)
    expect(rest.map((i) => [i.entry?.line, i.tier, i.goesOn, i.status])).toEqual([[PICK, 'pending', true, 'idle'], [done, 'pending', true, 'idle']])
  })
})

describe('a run with no plan yet', () => {
  const stop = entry('BLOCKED', 'orchestrator → human', '', 'Sign in to npm again.')
  const session = (over: Partial<HostedSession>): HostedSession => ({ marker: 'm', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'plan', startedAt: NOW - 60_000, state: 'live', hooked: true, prompted: true, ...over })
  const files = (docs: string) => ({ 'pod-docs/README.md': `# pod docs\n\npod docs: ${docs}\n`, [QUEUE]: `${stop}\n${UNJOINED}\n` })
  const repoWith = (over: Partial<HostedSession>, docs = '2', kind: 'work' | 'talk' = 'work'): BoardRepo => ({
    id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files(docs)), agents: [], prs: [], claims: [],
    hosted: [session(over)],
    saved: [{ id: 'a', kind, startedAt: NOW - 60_000, sessions: ['m'] }],
  })
  const rows = (repo: BoardRepo) => listRows({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)
  const stepsOf = (repo: BoardRepo) => nextStepItems(rows(repo).find((r) => r.id === 'a'), repo, NOW)

  it('its card is about its session, with none of the notes of the repo', () => {
    const open = { kind: 'open-terminal', marker: 'm' }
    // Also in a repo whose docs can't be read. Nothing here is a stop, so nothing raises a toast or a banner.
    for (const docs of ['2', '1']) {
      expect(stepsOf(repoWith({}, docs))).toMatchObject({ card: { tier: 'nothing', status: 'running', title: RUNNING_TITLE, action: open }, rest: [] })
      expect(stepsOf(repoWith({ turn: { state: 'asks', at: NOW } }, docs))).toMatchObject({ card: { tier: 'pending', goesOn: true, status: 'needs-you', detail: ASKS_DETAIL, action: open }, rest: [] })
      for (const state of ['ended', 'stopped'] as const) {
        const [can, cannot] = (['ok', 'no conversation'] as const).map((resume) => stepsOf(repoWith({ state, resume }, docs))!)
        for (const steps of [can!, cannot!]) expect(steps).toMatchObject({ card: { tier: 'nothing', status: 'idle', title: SESSION_ENDED_TITLE, action: open }, rest: [] })
        expect(can!.card.detail).toMatch(/^Resume it in the Terminal tab/)
        expect(cannot!.card.detail).toMatch(/^Resume can't start it again/)
      }
    }
  })

  it('after an ended turn, it has the state of the run and points to the last message of Claude, and raises no toast', () => {
    const end = (why: 'done' | 'error' | 'interrupted', atStart?: 'startup' | 'clear' | 'resume'): Partial<HostedSession> => ({ turn: { state: 'ended', why, at: NOW, ...(atStart ? { atStart } : {}) } })
    const read = (over: Partial<HostedSession>, kind: 'work' | 'talk') => {
      const repo = repoWith(over, '2', kind)
      const steps = stepsOf(repo)!
      expect(steps.rest).toEqual([])
      expect(steps.card).toMatchObject({ status: rows(repo).find((r) => r.id === 'a')!.state, action: { kind: 'open-terminal', marker: 'm' } })
      // These two are the only tiers that raise neither a toast nor a banner.
      if (steps.card.tier !== 'nothing') expect(steps.card).toMatchObject({ tier: 'pending', goesOn: true })
      expect([RUNNING_TITLE, NOTHING_TITLE]).not.toContain(steps.card.title)
      return steps.card
    }
    for (const over of [end('done'), end('done', 'resume'), end('error'), end('interrupted')]) {
      for (const kind of ['work', 'talk'] as const) expect(read(over, kind).detail, JSON.stringify(over)).toBe(READ_TERMINAL)
    }
    expect([read(end('done'), 'work').status, read(end('done'), 'talk').status, read(end('error'), 'talk').status]).toEqual(['needs-you', 'idle', 'needs-you'])
    // An empty conversation has no last message.
    for (const start of ['startup', 'clear'] as const) expect(read({ ...end('done', start), prompted: false }, 'work').detail).not.toBe(READ_TERMINAL)
  })

  it('its session went on in another run: Open terminal still opens it', () => {
    const repo = { ...repoWith({ plans: [{ slug: 'alpha', at: NOW }] }), model: buildRepoModel({ ...files('2'), 'pod-docs/plans/alpha.md': '# Plan: Alpha\n\n_Generated: 2026-10-18 · Status: active_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|---|---|---|---|\n| one | g | planned | — |\n' }) }
    expect(stepsOf(repo)?.card).toMatchObject({ status: 'idle', action: { kind: 'open-terminal', marker: 'm' } })
  })

  it("the notes stay on the repo's page, which knows that the repo has a run", () => {
    const repo = repoWith({})
    const page = rows(repo).find((r) => r.id === undefined)
    expect(waitingEntries(repo, rows(repo).find((r) => r.id === 'a'), NOW)).toEqual([])
    expect(all(nextStepItems(page, repo, NOW)).flatMap((i) => (i.entry ? [i.entry.line] : []))).toEqual([stop, UNJOINED])
    const quiet = { ...repo, model: buildRepoModel({ ...files('2'), [QUEUE]: '' }) }
    expect(nextStepItems(rows(quiet).find((r) => r.id === undefined), quiet, NOW)?.card).toMatchObject({ key: 'new-session', title: MORE_TITLE })
  })
})

describe('plan report', () => {
  const MIN = 60_000
  const REPORT = `#/chess/${PLAN}/file/${encodeURIComponent(`reports/${PLAN}.html`)}`
  const withReport: Edit = (f) => {
    f[`pod-docs/reports/${PLAN}.html`] = ''
  }
  // The final PR merged and an engineer works on, so no Merge and no reply hides the hand-back.
  const DONE = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan \`${PLAN}\` complete — final PR https://github.com/o/r/pull/80, review pass, 0 open entries`)
  const live = [{ id: 'e2', session: 's2', type: 'pod:engineer', tokens: 0, ended: false, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 10 * MIN, lastAt: NOW }]
  const goneOn = { prs: [gh(80, 'merged')], agents: live }
  const HALT = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, 'Gate 1: T1 is blocked, the rates file is missing.')
  const steps = (repo: BoardRepo, plan = PLAN) => nextStepItems(runOf(repo, plan), repo, NOW)!
  const sprintDone: Edit = (f) => {
    const doc = 'pod-docs/plans/sparring-ladder.md'
    f[doc] = f[doc]!.replace(/(\| ladder \|.*\| )active( \| — \|)/, '$1done$2')
  }
  const claims: Claim[] = [{ portBase: 3100, repoPath: '/c', plan: PLAN }]
  const finalMerged = gh(80, 'merged')
  const stagingOpen: PrStatus = { ...gh(91, 'open'), branch: 'pod-staging', base: 'main' }

  it('plan complete card', () => {
    for (const done of [DONE, DONE.replace(`\`${PLAN}\``, PLAN), DONE.replace(`plan \`${PLAN}\` complete`, `**Plan ${PLAN} complete**`)]) {
      const plain = steps(chess([manual, onlyQueue(done)], goneOn))
      const found = steps(chess([manual, withReport, onlyQueue(done)], goneOn))
      expect(plain.card.key).toBe(`entry:${done}`)
      expect(plain.card).not.toHaveProperty('report')
      expect(found.card).toEqual({ ...plain.card, title: PLAN_DONE_TITLE, detail: PLAN_DONE_DETAIL, report: REPORT })
      expect(found.card).toMatchObject({ title: 'The plan is done', detail: 'Read what it built.' })
      expect(found.rest).toEqual(plain.rest)
    }
    // The last plan-complete entry is the hand-back: a repeat (#2) is it, so the first as the card keeps its words.
    const twice = steps(chess([manual, withReport, onlyQueue(DONE, DONE)], goneOn))
    expect(twice.card).toMatchObject({ key: `entry:${DONE}`, report: REPORT })
    expect(twice.card.title).toMatch(/^plan sparring-ladder complete/)
    expect(twice.rest.map((i) => [i.key, 'report' in i])).toEqual([[`entry:${DONE}#2`, false]])
  })

  it('report on other cards', () => {
    // The final PR: Merge stays the card, with its own title, and gets the report.
    const final = steps(chess([manual, withReport, onlyQueue(DONE)], { prs: [gh(80, 'open')] }))
    expect(final.card).toMatchObject({ key: 'pr:80', tier: 'merge', title: 'Merge PR #80', report: REPORT })
    // The staging → main PR, once the final PR merged.
    const staging = steps(chess([manual, sprintDone, withReport, onlyQueue(DONE)], { claims, prs: [{ ...finalMerged, branch: PLAN, base: 'pod-staging', mergedAt: NOW - 60 * MIN }, stagingOpen] }))
    expect(staging.card).toMatchObject({ key: 'pr:91', title: 'Merge PR #91', report: REPORT })
    // A reply: the final PR merged and a safe session, so Send continue is the card.
    const agents = [{ id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN }]
    const reply = steps(chess([manual, withReport, onlyQueue(DONE)], { prs: [gh(80, 'merged')], agents }))
    expect(reply.card).toMatchObject({ tier: 'reply', title: 'Send continue', report: REPORT })
    // A blocked entry over the hand-back keeps its words too.
    const blocked = steps(chess([manual, withReport, onlyQueue(DONE, HALT)]))
    expect(blocked.card).toMatchObject({ key: `entry:${HALT}`, tier: 'blocked', report: REPORT })
    expect(blocked.card.title).not.toBe(PLAN_DONE_TITLE)
    // The hand-back answered, waiting for pod to read it: no action is left, so the calm card carries the report.
    const answered = steps(chess([manual, withReport, onlyQueue(`${DONE} **Answer (human):** thanks`)], goneOn))
    expect(answered.card).toMatchObject({ key: 'nothing', tier: 'nothing', report: REPORT })
    for (const s of [final, staging, reply, blocked, answered]) expect(s.rest.filter((i) => 'report' in i)).toEqual([])
  })

  it('no report', () => {
    const none = (s: { card: NextStepItem; rest: NextStepItem[] }) => all(s).filter((i) => 'report' in i)
    // No report file.
    expect(none(steps(chess([manual, onlyQueue(DONE)], goneOn)))).toEqual([])
    // No pending hand-back: none at all, one closed with an answer, one from an engineer, one for another plan, one that only mentions it.
    const resolved = `${DONE.replace('**Resolution:** pending', '**Answer (human):** ok **Resolution:** read by pod')}`
    const fromEngineer = entry('PENDING', 'engineer → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass`)
    const otherPlan = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'plan old-ladder complete — final PR https://github.com/o/r/pull/80, review pass')
    const mention = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `Is plan ${PLAN} complete?`)
    // A BLOCKED between agents is listed, but it isn't to you.
    const toEngineer = entry('BLOCKED', 'orchestrator → engineer', `plan: ${PLAN}`, `plan ${PLAN} complete.`)
    // An entry that joins no plan is no plan's hand-back, whatever it says.
    const unjoined = entry('PENDING', 'orchestrator → human', '', 'Plan complete.')
    for (const queue of [[], [resolved], [fromEngineer], [otherPlan], [mention], [toEngineer], [unjoined]]) {
      const s = steps(chess([manual, withReport, onlyQueue(...queue)]))
      expect(none(s), queue.join()).toEqual([])
      expect(all(s).map((i) => i.title)).not.toContain(PLAN_DONE_TITLE)
    }
    // A one-off run with a report named after it: no report, and none in its rest.
    const name = 'fix-scroll'
    const fixDone = entry('PENDING', 'orchestrator → human', '', `plan ${name} complete.`)
    const fixRepo = chess([withReport, (f) => (f[`pod-docs/reports/${name}.html`] = ''), onlyQueue(fixDone, DONE)], {
      claims: [{ portBase: 3100, repoPath: '/c', plan: name }],
      agents: [{ id: 'f1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, branch: name, startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN }],
      prs: [{ ...gh(36, 'open'), branch: name }],
    })
    const fix = steps(fixRepo, name)
    expect(runOf(fixRepo, name).fix).toBeDefined()
    expect(none(fix)).toEqual([])
    // A repo row names no plan: no report either.
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    expect(none(nextStepItems(row, chess([withReport, onlyQueue(DONE)]), NOW)!)).toEqual([])
  })
})
