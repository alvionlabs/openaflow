import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'oxc-parser'
import { describe, expect, test } from 'vitest'

// The cards of a run, and the page that draws them, serve any way of working. pod's words and code end at its translator
// (model's run-cards.ts), so this test reads each general file and fails on a pod word or on an import of pod's code.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const STEPS = 'packages/model/src/steps.ts'
const ARCHIVE = 'packages/model/src/archive.ts'
const RUNS = 'packages/web/src/screens/runs'
const FLOW = `${RUNS}/flow`
/** The Archive draws what the app kept of a run, of any way of working. */
const ARCHIVE_PAGE = 'packages/web/src/screens/archive'
/** The files in the flow folder that are pod's: the header's text, and the Next step card. A new file is general. */
const PODS = ['NextStepButton.tsx', 'NextStepCard.tsx', 'next-step.ts', 'plan-view.ts', 'stop-log.ts'].map((f) => `${FLOW}/${f}`)

const listed = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.includes('.test.'))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).replaceAll('\\', '/'))
const GENERAL = [STEPS, ARCHIVE, ...listed(ARCHIVE_PAGE), ...listed(FLOW).filter((f) => !PODS.includes(f)), `${RUNS}/header/ProgressStrip.tsx`]

const WORDS = /(?<![a-z])(pod|plan|sprint|wave|slice|autopilot|engineer|reviewer|researcher|queue)s?(?![a-z])/gi

/** pod's words in a text, also inside a name such as `planView` or `WaveBoard`. An array's own `slice` is no pod word. */
const podWords = (code: string): string[] =>
  code.replaceAll(/\.slice\(/g, '.(').replaceAll(/([a-z0-9])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$3 $2').match(WORDS) ?? []

/** What a general file may take from the model: the general cards, what the Archive keeps, and the state of a run. */
const generalNames = new Set(['RunState', ...[STEPS, ARCHIVE].flatMap((f) => exportsOf(readFileSync(join(ROOT, f), 'utf8')))])
function exportsOf(code: string): string[] {
  return parseSync('steps.ts', code).module.staticExports.flatMap((e) => e.entries.flatMap((x) => (x.exportName.name ? [x.exportName.name] : [])))
}
/** Parts of the page that know no way of working. geometry.ts has the lines between two boxes. */
const SHARED = [
  'packages/web/src/components/',
  'packages/web/src/theme/',
  'packages/web/src/screens/board/geometry.ts',
  // How a general page asks the server.
  'packages/web/src/actions-client.ts',
  'packages/web/src/api-transport.ts',
  'packages/web/src/reload-flag.ts',
]

/** The imports of `file` that lead to pod's code: another file, or a name of the model that isn't of the general cards. */
function podImports(file: string, code: string): string[] {
  const { module } = parseSync(file, code)
  const taken = [
    ...module.staticImports.map((i) => ({ from: i.moduleRequest.value, names: i.entries.map((e) => e.importName.name ?? '*') })),
    ...module.staticExports.flatMap((e) => e.entries.flatMap((x) => (x.moduleRequest ? [{ from: x.moduleRequest.value, names: [x.importName.name ?? '*'] }] : []))),
    ...module.dynamicImports.map((i) => ({ from: code.slice(i.moduleRequest.start + 1, i.moduleRequest.end - 1), names: ['*'] })),
  ]
  return taken.flatMap(({ from, names }) => {
    if (from.startsWith('@openaflow/')) return names.filter((n) => file === STEPS || from !== '@openaflow/model' || !generalNames.has(n)).map((n) => `${n} from ${from}`)
    if (!from.startsWith('.')) return []
    const target = relative(ROOT, join(ROOT, dirname(file), from)).replaceAll('\\', '/')
    return GENERAL.includes(target) || SHARED.some((s) => target.startsWith(s)) ? [] : [target]
  })
}

describe('general steps know nothing of pod', () => {
  test.each(GENERAL)('%s', (file) => {
    const code = readFileSync(join(ROOT, file), 'utf8')
    expect(podWords(code)).toEqual([])
    expect(podImports(file, code)).toEqual([])
  })

  test('the check finds a planted word and a planted import', () => {
    expect(GENERAL).toEqual(expect.arrayContaining([STEPS, ARCHIVE, `${ARCHIVE_PAGE}/ArchiveScreen.tsx`, `${FLOW}/RunFlow.tsx`, `${FLOW}/card-view.ts`, `${FLOW}/CardDiagram.tsx`, `${FLOW}/canvas/FlowCanvas.tsx`, `${RUNS}/header/ProgressStrip.tsx`]))
    for (const planted of ['// the next wave', 'const planView = 1', 'isPODRun()', 'type WaveBoard = 1', "'sprint:one'", 'two engineers', 'ResearcherCard', 'x_queue']) expect(podWords(planted), planted).toHaveLength(1)
    expect(podWords('xs.slice(1); explanation; planet; a podium')).toEqual([])
    const file = `${FLOW}/card-view.ts`
    for (const planted of [
      "import { runCards } from '@openaflow/model'",
      "import type { Pipeline, CardFlow } from '@openaflow/model'",
      "import * as model from '@openaflow/model'",
      "import './plan-view.ts'",
      "export { runHeader } from './plan-view.ts'",
      "const x = import('../runs-view.ts')",
    ])
      expect(podImports(file, planted), planted).toHaveLength(1)
    expect(podImports(file, "import type { ArchivedPage, CardFlow } from '@openaflow/model'\nimport { cn } from '../../../components/ui/cn.ts'")).toEqual([])
    // The cards themselves import nothing of the model.
    expect(podImports(STEPS, "import type { BoardRepo } from './board.ts'")).toEqual(['packages/model/src/board.ts'])
  })
})
