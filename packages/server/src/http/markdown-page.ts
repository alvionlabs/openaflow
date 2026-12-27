// A state folder's `.md` file as one HTML page, for the view route. Raw HTML in the file shows as text, and the page
// loads nothing from outside. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/file-viewer.md (§5).

import MarkdownIt from 'markdown-it'

// `html: false`: raw HTML is escaped. `linkify: false`: bare URLs stay text. The default link check drops
// `javascript:`, `vbscript:`, `file:`, and `data:` links (but image data).
const md = new MarkdownIt({ html: false, linkify: false })

const ABSOLUTE_WEB = /^https?:/i

// An absolute web link opens outside the frame, with no opener and no referrer. A relative one opens in the frame.
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]!
  if (ABSOLUTE_WEB.test(token.attrGet('href') ?? '')) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return self.renderToken(tokens, idx, options)
}

const STYLE = [
  ':root { color-scheme: light dark; }',
  'body { margin: 0 auto; padding: 24px 16px; max-width: 760px; font: 15px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }',
  'pre, code { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13px; }',
  'pre { padding: 12px; overflow-x: auto; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px; }',
  'img { max-width: 100%; }',
  'table { border-collapse: collapse; display: block; overflow-x: auto; }',
  'th, td { padding: 4px 8px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); }',
  'blockquote { margin-left: 0; padding-left: 12px; border-left: 3px solid color-mix(in srgb, currentColor 30%, transparent); }',
].join('\n')

/** The whole page for the file `name` (its title, escaped) with the Markdown `text` rendered as its body. */
export function markdownPage(name: string, text: string): string {
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${md.utils.escapeHtml(name)}</title>`,
    `<style>\n${STYLE}\n</style>`,
    '</head>',
    `<body>\n${md.render(text)}</body>`,
    '</html>',
    '',
  ].join('\n')
}
