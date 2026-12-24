import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { elementsIn, partIn, partsIn } from '../../../../test/markup.ts'
import type { RunHeader as Header, Segment } from '../flow/plan-view.ts'
import { RunHeader } from './RunHeader.tsx'

const header = (segments: Segment[] = [], over: Partial<Header> = {}): Header => ({ title: 'Sparring ladder', meta: 'chess-web · Plan', segments, ...over })
const html = (props: Parameters<typeof RunHeader>[0]) => renderToStaticMarkup(createElement(RunHeader, props))

describe('run header', () => {
  it('the link keeps its name', () => {
    const h = html({ header: header(), boardHref: '#/chess/sparring-ladder/board' })
    const links = elementsIn(h, 'a')
    expect(links).toHaveLength(1)
    expect(links[0]!.attrs).toMatchObject({ href: '#/chess/sparring-ladder/board', 'aria-label': 'Open the wave board' })
    // Both labels are in the one link; the width of the main column shows one of them.
    expect(partIn(links[0]!.html, 'board-link-long').text).toBe('Open the wave board')
    expect(partIn(links[0]!.html, 'board-link-short').text).toBe('Wave board')
    expect(elementsIn(html({ header: header() }), 'a')).toEqual([])
  })

  it('the progress strip', () => {
    const h = html({ header: header(['done', 'done', 'current', 'rest']) })
    const strip = partIn(h, 'progress-strip')
    expect(strip.attrs).toMatchObject({ role: 'img', 'aria-label': '2 of 4 steps done' })
    expect(elementsIn(strip.html, 'i').map((i) => i.attrs['data-state'])).toEqual(['done', 'done', 'current', 'rest'])

    // A long run has a mark per step too.
    const long = html({ header: header(Array<Segment>(40).fill('rest')) })
    expect(elementsIn(partIn(long, 'progress-strip').html, 'i')).toHaveLength(40)

    // No steps: no strip. The row still shows for a wave, and is gone when it has nothing.
    const wave = html({ header: header([], { wave: 'Wave 1 of 2' }) })
    expect(partsIn(wave, 'progress-strip')).toEqual([])
    expect(wave).toMatch(/aria-label="Run progress"/)
    expect(wave).toMatch(/>Wave 1 of 2</)
    expect(html({ header: header() })).not.toMatch(/Run progress/)
  })
})
