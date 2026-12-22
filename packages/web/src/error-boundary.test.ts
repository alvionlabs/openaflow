// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderDom } from '../test/dom.ts'
import { nextBoundaryState, RENDER_FAILED } from './error-boundary.ts'
import { ErrorBoundary } from './ErrorBoundary.tsx'

describe('nextBoundaryState', () => {
  it('an unfailed boundary follows the reset key', () => {
    expect(nextBoundaryState({ failed: false, key: 1 }, 2)).toEqual({ failed: false, key: 2 })
  })
  it('a failed boundary stays failed while the key is the same', () => {
    expect(nextBoundaryState({ failed: true, key: 1 }, 1)).toEqual({ failed: true, key: 1 })
  })
  it('a failed boundary resets when the key changes', () => {
    expect(nextBoundaryState({ failed: true, key: 1 }, 2)).toEqual({ failed: false, key: 2 })
  })
  it('an undefined key before the first board still resets on the first board', () => {
    expect(nextBoundaryState({ failed: true, key: undefined }, 5)).toEqual({ failed: false, key: 5 })
  })
})

describe('ErrorBoundary', () => {
  afterEach(() => vi.restoreAllMocks())
  let broken = false
  const Page = () => {
    if (broken) throw new Error('bad board')
    return createElement('p', {}, 'the page')
  }
  const at = (resetKey: number) => createElement(ErrorBoundary, { resetKey, children: createElement(Page) })

  it('the notice shows in place of the page', () => {
    // React and the boundary both log the error.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    broken = true
    const dom = renderDom(at(1))
    const notice = dom.getByRole('alert')
    expect(dom.getByRole('main').contains(notice)).toBe(true)
    // A dot and a word, then what happened.
    const status = notice.querySelector('[data-slot="status"]')!
    expect([status.textContent, status.getAttribute('data-tone')]).toEqual([RENDER_FAILED.chip.label, RENDER_FAILED.chip.cls])
    expect(notice.textContent).toBe(RENDER_FAILED.chip.label + RENDER_FAILED.text)
    expect(dom.queryByText('the page')).toBeNull()

    // It stays while the board is the same, and the page is back once a new board renders.
    broken = false
    dom.rerender(at(1))
    expect(dom.getByRole('alert')).toBeTruthy()
    dom.rerender(at(2))
    expect(dom.queryByRole('alert')).toBeNull()
    expect(dom.getByText('the page')).toBeTruthy()
  })
})
