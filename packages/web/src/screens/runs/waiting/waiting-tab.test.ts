import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ActionReply } from '../../../actions-client.ts'
import type { AnswerState } from './answer-flow.ts'
import { confirmView, createMergeFlow, type MergeState, type Post } from '../repo-actions/merge-flow.ts'
import { createResumeFlow, resumeView, sendLabel, startedText } from '../repo-actions/resume-flow.ts'
import { DESKTOP_TERMINAL, hostedRow, type NextItem } from '../flow/next-step.ts'
import type { ReplyPanelView } from './reply-view.ts'
import type { WaitingRow } from './queue-view.ts'
import type { EntryKind } from './entry-kind.ts'
import { answerAnchor, groupOpen, kindChip, wouldClamp, moreLabel, toggleGroup, keepOpen, mergeAnchor, replyGhost, replySeen, rowMeta, toggleOpen, waitGroups } from './waiting-tab.ts'

const row = (line: string, over: Partial<WaitingRow> = {}): WaitingRow => ({
  key: `0:${line}`,
  line,
  chip: { cls: 's-you', label: 'PENDING' },
  route: 'engineer → human',
  body: line,
  text: line,
  kind: 'other',
  kindLabel: 'other',
  answerable: true,
  ...over,
})
const entry = (line: string, over: Partial<WaitingRow> = {}): NextItem => ({
  key: `entry:${line}`,
  tier: 'pending',
  status: 'needs-you',
  title: line,
  entry: row(line, over),
  action: { kind: 'answer', repoId: 'r', line },
})
/** A pending entry of the given kind. */
const kinded = (line: string, kind: EntryKind): NextItem => entry(line, { kind, kindLabel: kind })
const info = (line: string): NextItem => ({ ...entry(line, { yourAnswer: 'Your answer: x', answerable: false }), tier: 'info', status: 'idle', action: { kind: 'none' } })
const pr = (number: number): NextItem => ({
  key: `pr:${number}`,
  tier: 'merge',
  status: 'needs-you',
  title: `Merge PR #${number}`,
  action: { kind: 'merge', repoId: 'r', number },
})

const editing = (line: string, repoId = 'r'): AnswerState => ({ kind: 'editing', seq: 1, target: { repoId, line }, text: '' })
const loading = (number: number, repoId = 'r'): MergeState => ({ kind: 'loading', seq: 1, target: { repoId, number } })

describe('waiting tab', () => {
  it('open rows', () => {
    const keys = ['entry:a', 'pr:7', 'entry:b']
    // Opens, then closes, by key.
    const one = toggleOpen(new Set(), 'entry:a', keys)
    expect([...one]).toEqual(['entry:a'])
    const two = toggleOpen(one, 'pr:7', keys)
    expect([...two].sort()).toEqual(['entry:a', 'pr:7'])
    expect([...toggleOpen(two, 'entry:a', keys)]).toEqual(['pr:7'])
    // The set given is never changed.
    expect([...one]).toEqual(['entry:a'])

    // A toggle drops the keys whose item left the list, and a key not in the list doesn't open.
    expect([...toggleOpen(two, 'entry:b', ['entry:b', 'pr:7'])].sort()).toEqual(['entry:b', 'pr:7'])
    expect([...toggleOpen(new Set(), 'entry:gone', keys)]).toEqual([])

    // keepOpen prunes keys whose item left; with nothing to drop it hands back the same set, so no re-render.
    expect([...keepOpen(two, ['pr:7'])]).toEqual(['pr:7'])
    expect(keepOpen(two, keys)).toBe(two)
    expect([...keepOpen(two, [])]).toEqual([])

    // A repeated line keeps its own key: opening the second doesn't open the first.
    const twice = ['entry:x', 'entry:x#2']
    expect([...toggleOpen(new Set(), 'entry:x#2', twice)]).toEqual(['entry:x#2'])
  })

  it('row meta: route and date on one line', () => {
    expect(rowMeta(row('a', { date: '2026-10-19' }))).toBe('engineer → human · 2026-10-19')
    expect(rowMeta(row('a'))).toBe('engineer → human')
    expect(rowMeta(row('a', { route: '', date: '2026-10-19' }))).toBe('2026-10-19')
  })

  it('the answer form sits under its entry, or after the list once the entry left', () => {
    const items = [pr(7), entry('a'), entry('b')]
    expect(answerAnchor({ kind: 'idle', seq: 0 }, items, 'r')).toBeUndefined()
    expect(answerAnchor(editing('b'), items, 'r')).toBe('entry:b')
    // Another repo's form isn't shown here.
    expect(answerAnchor(editing('b', 'other'), items, 'r')).toBeUndefined()
    // Answered: the Board's line now carries the answer, so the answered row is the anchor.
    const answered = entry('b **Answer (human):** 50', { yourAnswer: 'Your answer: 50', answerable: false })
    expect(answerAnchor({ kind: 'saving', seq: 1, target: { repoId: 'r', line: 'b' }, text: '50' }, [pr(7), answered], 'r')).toBe(answered.key)
    // Gone from the list: after it, so a result is never lost.
    expect(answerAnchor(editing('b'), [pr(7)], 'r')).toBe('end')
    expect(answerAnchor(editing('b'), [], 'r')).toBe('end')
  })

  it('the merge confirm sits under its PR, or after the list once the PR left', () => {
    const items = [entry('a'), pr(7), pr(8)]
    expect(mergeAnchor({ kind: 'idle', seq: 0 }, items, 'r')).toBeUndefined()
    expect(mergeAnchor(loading(8), items, 'r')).toBe('pr:8')
    expect(mergeAnchor(loading(8, 'other'), items, 'r')).toBeUndefined()
    expect(mergeAnchor(loading(9), items, 'r')).toBe('end')
  })

  it('a sent reply keeps its row until you close its result', () => {
    const target = { repoId: 'r', run: 'alpha' }
    const reply: NextItem = { key: 'reply:alpha', tier: 'reply', status: 'ready', title: 'Send continue', action: { kind: 'reply', panel: { target, rows: [] } } }
    expect(replySeen([pr(7), reply])).toEqual({ key: 'reply:alpha', target })
    expect(replySeen([pr(7)])).toBeUndefined()
    // While listed, the row is the item itself; once it left, the last one seen stays as a ghost row.
    expect(replyGhost([pr(7), reply], { key: 'reply:alpha', target })).toBeUndefined()
    expect(replyGhost([pr(7)], { key: 'reply:alpha', target })).toEqual({ key: 'reply:alpha', target })
    expect(replyGhost([pr(7)], undefined)).toBeUndefined()
  })

  it('the kind dot and word: amber now and before, blue decision, grey other and someday', () => {
    expect(kindChip(row('a', { kind: 'now', kindLabel: 'now (pod side)' }))).toEqual({ cls: 's-you', label: 'now (pod side)' })
    expect(kindChip(row('a', { kind: 'before', kindLabel: 'before hosting' }))).toEqual({ cls: 's-you', label: 'before hosting' })
    expect(kindChip(row('a', { kind: 'decision', kindLabel: 'decision' }))).toEqual({ cls: 's-run', label: 'decision' })
    expect(kindChip(row('a', { kind: 'someday', kindLabel: 'someday' }))).toEqual({ cls: 's-idle', label: 'someday' })
    expect(kindChip(row('a'))).toEqual({ cls: 's-idle', label: 'other' })
    // A BLOCKED entry with no kind word reads blocked, never other.
    expect(kindChip(row('a', { chip: { cls: 's-bad', label: 'BLOCKED' } }))).toEqual({ cls: 's-bad', label: 'blocked' })
  })

  it('groups: the urgent rows, then pending by kind with a count, then the rest', () => {
    const blocked: NextItem = { ...entry('b0'), tier: 'blocked', status: 'blocked' }
    const items = [blocked, pr(7), kinded('n', 'now'), kinded('d1', 'decision'), kinded('d2', 'decision'), kinded('x', 'before'), kinded('o', 'other'), kinded('s', 'someday'), info('i')]
    const groups = waitGroups(items)
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.key), g.startsOpen])).toEqual([
      ['group:top', undefined, ['entry:b0', 'pr:7'], true],
      ['group:now', 'Now', ['entry:n'], true],
      ['group:decision', 'Decisions', ['entry:d1', 'entry:d2'], true],
      ['group:before', 'Before a step', ['entry:x'], true],
      ['group:other', 'Other', ['entry:o'], true],
      ['group:someday', 'Someday', ['entry:s'], false],
      ['group:info', 'No answer needed', ['entry:i'], true],
    ])
    // Every item lands in one group, in list order.
    expect(groups.flatMap((g) => g.items)).toEqual(items)
    // Empty groups are left out; the top group too.
    expect(waitGroups([kinded('s', 'someday')]).map((g) => g.key)).toEqual(['group:someday'])
    expect(waitGroups([])).toEqual([])
  })

  it('someday starts closed; its state is kept by key across Boards', () => {
    const items = [kinded('d', 'decision'), kinded('s', 'someday')]
    const [decision, someday] = waitGroups(items)
    const keys = waitGroups(items).map((g) => g.key)
    const none = new Set<string>()
    expect(groupOpen(decision!, none, [])).toBe(true)
    expect(groupOpen(someday!, none, [])).toBe(false)
    // A toggle flips a group from its start state, both ways.
    const flipped = toggleOpen(none, 'group:someday', keys)
    expect(groupOpen(someday!, flipped, [])).toBe(true)
    expect(groupOpen(decision!, toggleOpen(none, 'group:decision', keys), [])).toBe(false)
    // A new Board with the same groups keeps the state; a new entry in the group doesn't reset it.
    const next = waitGroups([...items, kinded('s2', 'someday')])
    const kept = keepOpen(flipped, next.map((g) => g.key))
    expect(kept).toBe(flipped)
    expect(groupOpen(next[1]!, kept, [])).toBe(true)
    // The group left (its last entry answered); when it comes back it starts closed again.
    const gone = keepOpen(flipped, waitGroups([kinded('d', 'decision')]).map((g) => g.key))
    expect(groupOpen(someday!, gone, [])).toBe(false)
  })

  it('a closed group opens while it holds the open answer form or merge confirm', () => {
    const [someday] = waitGroups([kinded('s', 'someday')])
    expect(groupOpen(someday!, new Set(), ['entry:s'])).toBe(true)
    expect(groupOpen(someday!, new Set(), [undefined, 'end', 'entry:other'])).toBe(false)
  })

  it('a header click leaves a group alone while it holds the open form, so it never closes later under you', () => {
    const items = [kinded('d', 'decision'), kinded('s', 'someday')]
    const groups = waitGroups(items)
    const keys = groups.map((g) => g.key)
    const someday = groups[1]!
    const opened = toggleGroup(new Set(), someday, keys, [])
    expect(groupOpen(someday, opened, [])).toBe(true)
    // The form is open in it: the click changes nothing (the same set), so Cancel leaves the group open.
    const clicked = toggleGroup(opened, someday, keys, ['entry:s'])
    expect(clicked).toBe(opened)
    expect(groupOpen(someday, clicked, [])).toBe(true)
    // With the form closed, the click closes it again; an anchor elsewhere doesn't hold it.
    expect(groupOpen(someday, toggleGroup(opened, someday, keys, [undefined, 'end', 'entry:d']), [])).toBe(false)
  })

  it('Show more shows only on a clamped body, and Show less while it is open', () => {
    expect(moreLabel(false, true)).toBe('Show more')
    expect(moreLabel(true, true)).toBe('Show less')
    // A body that fits in two lines gets neither, open or closed.
    expect(moreLabel(false, false)).toBeUndefined()
    expect(moreLabel(true, false)).toBeUndefined()
  })

  it('a body would clamp when its text is over two lines, open or closed', () => {
    // From the full text height and the line height, so the same rule holds while the entry is open:
    // an open body that wraps to 3 lines after a resize still gets Show less; one that fits again doesn't.
    expect(wouldClamp(63, 21)).toBe(true)
    expect(wouldClamp(42, 21)).toBe(false)
    expect(wouldClamp(21, 21)).toBe(false)
    // Sub-pixel rounding is not a third line.
    expect(wouldClamp(43, 21)).toBe(false)
    expect(wouldClamp(43.5, 21)).toBe(true)
    // Not laid out yet (hidden tab), or no line height to read: no control.
    expect(wouldClamp(0, 21)).toBe(false)
    expect(wouldClamp(63, Number.NaN)).toBe(false)
    expect(wouldClamp(63, 0)).toBe(false)
  })

  it('waiting tab keeps its results', async () => {
    // The tab's flows take no hook: it calls useMergeFlow() bare and gives its reply panels no onSent.
    const src = readFileSync(new URL('./WaitingTab.tsx', import.meta.url), 'utf8')
    expect(src).toMatch(/useMergeFlow\(\)/)
    expect(src).not.toMatch(/onMerged|onSent/)

    const calls: ((r: ActionReply<unknown>) => void)[] = []
    const post: Post = <T,>() => new Promise<ActionReply<T>>((resolve) => calls.push(resolve as (r: ActionReply<unknown>) => void))
    const tick = () => new Promise((r) => setTimeout(r, 0))
    // Merge with no hook: merged stays in the panel as today, with Merged and Close.
    const merge = createMergeFlow(() => {}, post)
    merge.open({ repoId: 'r', number: 7 })
    calls[0]!({ ok: true, data: { number: 7, url: 'u', title: 't', headSha: 'a'.repeat(40), state: 'open', checks: 'pass', mergeable: 'mergeable', mergeState: 'CLEAN' } })
    await tick()
    merge.merge()
    calls[1]!({ ok: true, data: { outcome: 'merged', number: 7, logged: true } })
    await tick()
    expect(confirmView(merge.state())).toMatchObject({ result: { words: 'Merged', chip: { label: 'merged' } }, closeLabel: 'Close' })

    // Continue with no hook: Sending… while in flight (the one change), then the started result block under its row.
    const resume = createResumeFlow({ repoId: 'r', run: 'alpha' }, () => {}, post)
    resume.press('continue')
    expect(sendLabel(resumeView(resume.state(), undefined), 'continue')).toBe('Sending…')
    calls[2]!({ ok: true, data: { outcome: 'started', logged: false } })
    await tick()
    expect(resumeView(resume.state(), undefined)).toEqual({
      busy: false,
      word: 'continue',
      result: { chip: { cls: 's-ok', label: 'started' }, words: startedText(undefined), note: 'Not saved to the action log.' },
    })
  })

  it('hosted rows', () => {
    const target = { repoId: 'r', run: 'plan-a' }
    const reply = (hosted?: ReplyPanelView['hosted']): NextItem => ({
      key: 'reply:plan-a',
      tier: 'reply',
      status: 'needs-you',
      title: 'Send continue',
      detail: 'Open the terminal and type `continue`.',
      action: { kind: 'reply', panel: { target, rows: [{ key: 'continue', word: 'continue', why: 'why' }], ...(hosted ? { hosted } : {}) } },
    })
    const waiting: NextItem = { key: 'waiting:m1', tier: 'pending', status: 'needs-you', goesOn: true, title: 'Claude waits for you in the terminal', detail: 'It may ask you to trust this folder.', action: { kind: 'open-terminal' } }

    // A hosted reply in the rest list and a waiting card: Open terminal, and the row's own words. The row draws no
    // reply panel (no Copy, no Run it yourself), which is what a `hostedRow` answer stands for.
    for (const item of [reply({ word: 'continue', stopped: false }), reply({ word: 'continue', stopped: true }), waiting]) {
      const view = hostedRow(item, true)
      expect(view, item.key).toEqual({ ...(item.detail === undefined ? {} : { detail: item.detail }), form: false, openTerminal: true })
    }
    // A stopped session that can resume keeps its own line.
    const resumable = reply({ word: 'continue', stopped: true, resumable: true })
    expect(hostedRow({ ...resumable, detail: "This run's terminal has stopped. Resume it in the Terminal tab, then type `continue`." }, true)?.detail).toContain('Resume it')

    // The browser has no terminal: the desktop note replaces the button.
    for (const item of [reply({ word: 'continue', stopped: false }), waiting]) {
      expect(hostedRow(item, false), item.key).toMatchObject({ openTerminal: false, note: DESKTOP_TERMINAL })
    }

    // Other rows are not hosted rows: an outside reply keeps its panel, and entries, PRs and info keep theirs.
    expect(hostedRow(reply(), true)).toBeUndefined()
    expect(hostedRow(entry('a'), true)).toBeUndefined()
    expect(hostedRow(pr(7), false)).toBeUndefined()
    expect(hostedRow(info('x'), true)).toBeUndefined()
  })
})
