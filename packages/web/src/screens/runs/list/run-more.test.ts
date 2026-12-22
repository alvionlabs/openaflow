// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Board, BoardRepo, RunSummary } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
import { RunsList } from './RunsList.tsx'
import { moreButtonId } from '../repo-actions/remove-flow.ts'
import { switchView } from '../repo-actions/resume-flow.ts'


const repo = (over: Partial<BoardRepo>): BoardRepo =>
  ({ id: 'ra', name: 'alpha-repo', path: 'C:/code/alpha-repo', source: 'registered', claims: [], model: { plans: [], queue: [] }, agents: [], prs: [], ...over }) as BoardRepo
const run = (repoId: string, name: string, plan: string): RunSummary => ({ repoId, repo: name, plan, title: plan, where: '', state: 'idle' }) as RunSummary

describe('the card menu', () => {
  const runs = [run('ra', 'alpha-repo', 'x'), run('ra', 'alpha-repo', 'y'), run('rc', 'claimed', 'z')]
  const repos = [repo({}), repo({ id: 'rc', name: 'claimed', path: 'C:/code/claimed', source: 'claim' })]
  const show = (onRemove: (r: RunSummary) => void = () => {}) =>
    renderDom(createElement(RunsList, { runs, selected: runs[0], repos, removable: (r: RunSummary) => r.repoId === 'ra', onRemove }))

  it('a card whose repo can be removed has a ⋯ named for its run, outside the link; other cards have none', () => {
    const dom = show()
    const more = dom.getAllByRole('button')
    expect(more.map((b) => b.getAttribute('aria-label'))).toEqual(['More for x (alpha-repo)', 'More for y (alpha-repo)'])
    expect(more.map((b) => b.id)).toEqual([moreButtonId(runs[0]!), moreButtonId(runs[1]!)])
    for (const b of more) {
      expect(b.closest('a')).toBeNull()
      expect(b.textContent).toBe('')
      expect(b.getAttribute('aria-expanded')).toBe('false')
    }
    expect([...document.querySelectorAll('li')].map((li) => li.querySelectorAll('button').length)).toEqual([1, 1, 0])
    expect(dom.queryByRole('menu')).toBeNull()
  })

  it("its menu has one item, which asks once to remove that run's repo", async () => {
    const onRemove = vi.fn()
    const dom = show(onRemove)
    await dom.user.click(dom.getByRole('button', { name: 'More for y (alpha-repo)' }))
    await dom.findByRole('menu')
    expect(dom.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Remove repo'])
    expect(onRemove).not.toHaveBeenCalled()
    await dom.user.click(dom.getByRole('menuitem'))
    expect(onRemove.mock.calls).toEqual([[runs[1]]])
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
  })

  it('works by keys, and Escape closes it with focus on its own ⋯', async () => {
    const onRemove = vi.fn()
    const dom = show(onRemove)
    const more = dom.getByRole('button', { name: 'More for y (alpha-repo)' })
    more.focus()
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(document.activeElement?.textContent).toBe('Remove repo'))
    // Remove repo, with its icon before the word.
    const item = dom.getByRole('menuitem', { name: 'Remove repo' })
    expect(item.firstElementChild?.tagName.toLowerCase()).toBe('svg')
    expect(item.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
    await dom.waitFor(() => expect(document.activeElement).toBe(more))
    expect(onRemove).not.toHaveBeenCalled()
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(document.activeElement?.textContent).toBe('Remove repo'))
    await dom.user.keyboard('{Enter}')
    expect(onRemove.mock.calls).toEqual([[runs[1]]])
  })
})

describe('run name in the list', () => {
  const nameOf = (title: string) => {
    const r = { ...run('ra', 'alpha-repo', 'x'), title }
    const html = renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] }))
    return /<b>([\s\S]*?)<\/b>/.exec(html)![1]
  }

  it('keeps a hyphenated word whole, since a hyphen is a line break opportunity', () => {
    expect(nameOf('claim-only run')).toBe('<span class="run-word">claim-only</span> run')
    expect(nameOf('a fix-sprint-column b-c')).toBe('a <span class="run-word">fix-sprint-column</span> <span class="run-word">b-c</span>')
  })

  it('leaves a name with no hyphen as plain text', () => {
    expect(nameOf('Three sprints in flight')).toBe('Three sprints in flight')
  })
})

describe('sidebar card wording', () => {
  it('the list comment says dot then word, as the card shows it', () => {
    expect(readFileSync(join(import.meta.dirname, 'RunsList.tsx'), 'utf8')).toMatch(/its state as a dot and a word/)
  })

  it('leaves a long word with no separator as plain text, for the card to fit whole', () => {
    for (const title of ['authentication', 'skyscraperviewpanel']) {
      const r = { ...run('ra', 'alpha-repo', 'x'), title }
      const html = renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] }))
      expect(html).toContain(`<b>${title}</b>`)
    }
  })
})

describe('underscores in the sidebar card', () => {
  const listed = (over: Partial<RunSummary>) => {
    const r = { ...run('ra', 'alpha-repo', 'x'), ...over }
    return renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] }))
  }

  it('gives a name word a line break opportunity after each underscore, and keeps it in its own box', () => {
    const html = listed({ title: 'internationalization_settings run' })
    expect(/<b>([\s\S]*?)<\/b>/.exec(html)![1]).toBe('<span class="run-word">internationalization_<wbr/>settings</span> run')
  })

  it('does the same on the repo line, whose text stays the same', () => {
    expect(listed({ repo: 'open_aflow' })).toContain('<span class="run-repo muted">open_<wbr/>aflow</span>')
    expect(listed({ repo: 'chess-web' })).toContain('<span class="run-repo muted">chess-web</span>')
  })
})

describe('a card with no repo line', () => {
  it('renders an empty second line, for the card to hide or keep by its layout', () => {
    const r = { repoId: 'ra', repo: 'alpha-repo', where: '', state: 'idle' } as RunSummary
    const html = renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] }))
    expect(html).toContain('<span class="run-line"></span>')
  })
})

describe("the card link's accessible name", () => {
  const link = (over: Partial<RunSummary>) => {
    const r = { ...run('ra', 'alpha-repo', 'x'), ...over }
    return /<a class="run"[^>]*>/.exec(renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] })))![0]
  }

  it('holds name, status, then repo as plain text, with no space after an underscore', () => {
    expect(link({ title: 'Three sprints in flight', repo: 'pod_trial_mock', state: 'blocked' })).toContain('aria-label="Three sprints in flight blocked pod_trial_mock"')
    // In the markup, the status comes right after the name, on the title row, and the repo line after it.
    const r = { ...run('ra', 'alpha-repo', 'x'), title: 'Three sprints in flight', repo: 'pod_trial_mock', state: 'blocked' } as RunSummary
    const dom = renderDom(createElement(RunsList, { runs: [r], selected: r, repos: [repo({})] }))
    const name = dom.getByText('Three sprints in flight')
    const status = dom.getByText('blocked')
    expect(name.nextElementSibling).toBe(status)
    expect(status.nextElementSibling?.textContent).toBe('pod_trial_mock')
  })

  it('keeps an underscored name whole, and leaves out a repo line the card does not have', () => {
    const r = { repoId: 'ra', repo: 'internationalization_settings', where: '', state: 'unsupported' } as RunSummary
    const html = renderToStaticMarkup(createElement(RunsList, { runs: [r], selected: r, repos: [repo({ name: 'internationalization_settings' })] }))
    expect(html).toContain('aria-label="internationalization_settings update pod"')
    // The visual break stays.
    expect(html).toContain('internationalization_<wbr/>settings')
  })

  it('ends with the fix tag on a fix run, where the card shows it', () => {
    // With no PR on the Board, a fix run is named from its slug, as on the card.
    expect(link({ repo: 'chess-web', state: 'running', fix: 'list-timeouts' })).toContain('aria-label="List timeouts running chess-web fix"')
  })
})

describe('Auto-continue sign on a card', () => {
  const runs = [run('ra', 'alpha-repo', 'x'), run('ra', 'alpha-repo', 'y'), { repoId: 'ra', repo: 'alpha-repo', where: '', state: 'idle' } as RunSummary]
  const fix = { ...run('ra', 'alpha-repo', 'task-scroll'), fix: 'scroll', state: 'needs-you' } as RunSummary
  const board = { generatedAt: 0, gh: 'ok', repos: [repo({})], autoContinue: [{ repoId: 'ra', run: 'x' }, { repoId: 'ra', run: 'task-scroll' }] } as Board
  const items = (list: RunSummary[]) =>
    renderToStaticMarkup(createElement(RunsList, { runs: list, selected: list[0], repos: [repo({})], auto: (r: RunSummary) => switchView(r, board)?.on === true })).match(
      /<li class="run-item">[\s\S]*?<\/li>/g,
    )!
  const SIGN = '<span class="run-auto" role="img" aria-label="Auto-continue on" title="Auto-continue on"><svg[^>]*lucide-fast-forward[^>]*>(?:(?!</svg>).)*</svg></span>'

  it('an auto-continue run shows the fast-forward icon on the title row, named Auto-continue on, and no chip', () => {
    const [on] = items(runs)
    // Right after the name, before the status: the title row.
    expect(on).toMatch(new RegExp(`<b>x</b>${SIGN}<span class="status [^"]*">idle</span><span class="run-line">`))
    expect(on).not.toContain('chip tag">auto')
    expect(on).toContain('aria-label="x idle auto-continue on alpha-repo"')
    // The status line holds only the dot and the word: nothing follows the status before the repo line.
    expect(/<span class="status [^"]*">([\s\S]*?)<\/span>/.exec(on!)![1]).toBe('idle')
  })

  it('an off run and a repo row show no icon, and their names have no auto-continue', () => {
    const [, off, row] = items(runs)
    for (const item of [off!, row!]) {
      expect(item).not.toContain('run-auto')
      expect(item).not.toContain('>auto<')
      expect(/aria-label="([^"]*)"/.exec(item)![1]).not.toMatch(/\bauto/)
    }
  })

  it('a one-off run keeps its kind tag on the repo line, and the icon on the title row', () => {
    const [card] = items([fix])
    expect(card).toMatch(new RegExp(`</b>${SIGN}<span class="status [^"]*">needs you</span>`))
    expect(card).toMatch(/<span class="run-repo muted">alpha-repo<\/span><span class="chip tag">task<\/span>/)
    expect(card).toMatch(/aria-label="Scroll needs you auto-continue on alpha-repo task"/)
  })

  it('with no auto rule, no card has the icon', () => {
    const html = renderToStaticMarkup(createElement(RunsList, { runs, selected: runs[0], repos: [repo({})] }))
    expect(html).not.toContain('run-auto')
    expect(html).not.toContain('>auto<')
  })
})
