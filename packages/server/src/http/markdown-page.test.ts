import { describe, expect, test } from 'vitest'
import { markdownPage } from './markdown-page.ts'

/** The page's body: the part between `<body>` and `</body>`. */
const body = (page: string) => page.slice(page.indexOf('<body>') + '<body>'.length, page.lastIndexOf('</body>'))

describe('rendering', () => {
  test('headings and links render', () => {
    const out = body(markdownPage('a.md', '# Title\n\n## Part\n\nSee [the plan](plans/x.md).\n'))
    expect(out).toContain('<h1>Title</h1>')
    expect(out).toContain('<h2>Part</h2>')
    expect(out).toContain('<a href="plans/x.md">the plan</a>')
  })

  test('raw HTML shows as text', () => {
    const out = body(markdownPage('a.md', '<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n<iframe src="https://e.example"></iframe>\n\ninline <script>x()</script> too\n'))
    expect(out).not.toMatch(/<script|<img|<iframe/i)
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;')
    expect(out).toContain('&lt;iframe src=&quot;https://e.example&quot;&gt;&lt;/iframe&gt;')
  })

  test('a javascript:, vbscript:, file:, or data: link has no href', () => {
    const out = body(markdownPage('a.md', '[a](javascript:alert(1)) [b](vbscript:x) [c](file:///etc/passwd) [d](data:text/html,x) [e](JAVASCRIPT:alert(1))\n'))
    expect(out).not.toContain('<a ')
    expect(out).not.toContain('href')
  })

  test('a mermaid fence and any other fence are <pre><code>', () => {
    const out = body(markdownPage('a.md', '```mermaid\ngraph TD; A-->B\n```\n\n```\nplain <b>\n```\n'))
    expect(out).toContain('<pre><code class="language-mermaid">graph TD; A--&gt;B\n</code></pre>')
    expect(out).toContain('<pre><code>plain &lt;b&gt;\n</code></pre>')
  })

  test('an absolute http(s) link opens in a new window with no opener or referrer', () => {
    const out = body(markdownPage('a.md', '[x](https://github.com/x) [y](http://example.com/y) [z](HTTPS://E.EXAMPLE/z)\n'))
    expect(out).toContain('<a href="https://github.com/x" target="_blank" rel="noopener noreferrer">x</a>')
    expect(out).toContain('<a href="http://example.com/y" target="_blank" rel="noopener noreferrer">y</a>')
    expect(out).toMatch(/<a href="https:\/\/e\.example\/z" target="_blank" rel="noopener noreferrer">z<\/a>/i)
  })

  test('a relative link stays as written and opens in the frame', () => {
    const out = body(markdownPage('a.md', '[d](../feature-details/x.md) [s](#part) [m](mailto:a@b.c)\n'))
    expect(out).toContain('<a href="../feature-details/x.md">d</a>')
    expect(out).toContain('<a href="#part">s</a>')
    expect(out).not.toContain('target=')
  })

  test('bare URLs are not turned into links', () => {
    expect(body(markdownPage('a.md', 'see https://github.com/x\n'))).not.toContain('<a ')
  })

  test('an empty file is an empty page', () => {
    expect(body(markdownPage('a.md', '')).trim()).toBe('')
  })
})

describe('wrapper', () => {
  test('the page is a whole document with the escaped file name as its title', () => {
    const page = markdownPage('<b>&"x".md', '# hi\n')
    expect(page.startsWith('<!doctype html>')).toBe(true)
    expect(page).toContain('<meta charset="utf-8">')
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(page).toContain('<title>&lt;b&gt;&amp;&quot;x&quot;.md</title>')
    expect(page).not.toContain('<b>&"x"')
  })

  test('one inline style with color-scheme and system fonts, and no outside resource', () => {
    const page = markdownPage('a.md', '# hi\n')
    expect(page.match(/<style>/g)).toHaveLength(1)
    expect(page).toContain('color-scheme: light dark')
    expect(page).toContain('system-ui')
    for (const bad of ['<link', '<script', '@import', 'url(']) expect(page.toLowerCase(), bad).not.toContain(bad)
  })
})
