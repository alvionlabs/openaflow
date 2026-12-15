// The run model: one repo's pod docs read into plans → sprints → waves → slices,
// plus the handoff queue. Built on the ported pod-flow parsers (left unchanged)
// and the format readers. Pure: it takes the files' text, never reads them.
// The rules and why are in pod-docs/feature-details/run-model.md.

import { docsVersion, needsYou, planExtras, planFacts, prRef, sliceDeps, stagingBranch, type DocsVersion, type PlanFacts, type PrRef } from './formats.ts'
import { QUEUE_LINE, queueLines, splitAnswer } from './queue-answer.ts'
import { isDone, parsePlan, parseQueue, parseSprint, readTable, type PlanDoc, type QueueEntry, type Row, type SprintDoc } from './pod-flow/model.ts'
import { repoWorkflows, type RepoWorkflow } from './repo-workflows.ts'

/** Repo-relative path → file text. Keys may use `/` or `\`. A file not in the map doesn't exist. */
export type RepoFiles = Record<string, string>

export { cleanAnswer, isAnswerable, queueLines, splitAnswer, withAnswer, type CleanAnswer } from './queue-answer.ts'

/**
 * A handoff queue entry. `line` is its whole line, trimmed, and is its identity for writes; `date` the
 * header's first part; `answer` the text after the first `**Answer (human):**`. `body` never holds the answer.
 * `stateDir`: the folder whose `handoff-queue.md` holds it; absent means `pod-docs`.
 */
export type QueueItem = QueueEntry & { needsYou: boolean; line: string; date?: string; answer?: string; stateDir?: string }

export type SliceModel = {
  code: string
  title: string
  branch: string
  status: string
  confidence: string
  pr: PrRef
  dependsOn: string[]
  /** From the slice's `**Model:**` line: its first word, lowercased. */
  model?: string
  /** From the slice's `**Files owned:**` field, in order, without `(new)`. */
  filesOwned: string[]
  /** From the slice's `**One-way door:**` line; absent when it says none. */
  oneWayDoor?: string
}

export type WaveModel = { wave: number; slices: SliceModel[] }

export type SprintModel = {
  slug: string
  goal: string
  status: 'planned' | 'active' | 'done' | 'unknown'
  hasDoc: boolean
  isArchived: boolean
  waves: WaveModel[]
  currentWave?: number
}

export type PlanModel = {
  slug: string
  title: string
  status: string
  portBase?: number
  go: 'unknown'
  sprints: SprintModel[]
  queue: QueueItem[]
  currentSprint?: string
  /** Set (true) on a `/pod:autopilot` run: its active sprint doc, or the plan doc while no sprint doc is active, has the `<!-- autopilot-run … -->` line. */
  autopilot?: true
  /** The state folder its plan doc is in; absent means `pod-docs`. */
  stateDir?: string
} & PlanFacts

/**
 * `research`: the report slugs in `<state>/research` (directly, `.md` only). `staging`: the staging branch
 * a `merge target: staging` decision names in `<state>/decisions.md`. Both optional, so older Boards still read.
 * `openaflow` and `workflows`: set only when the repo has a `.openaflow/` folder; absent, the docs are `pod-docs/`.
 */
export type RepoModel = {
  docs: DocsVersion
  plans: PlanModel[]
  queue: QueueItem[]
  research?: string[]
  staging?: string
  openaflow?: true
  workflows?: RepoWorkflow[]
  /**
   * The repo-relative keys of the files directly in `plans/`, `plans/archive/`, `sprints/`, `sprints/archive/`,
   * `reports/`, `design-drafts/`, and `research/` of each supported state folder, sorted, each once. Absent when none.
   */
  stateFiles?: string[]
}

const LEGACY = 'pod-docs'

/**
 * The run model of one repo. Never throws: a missing or odd file gives unknown, empty, or absent fields.
 * No `.openaflow/` key → today's model of `pod-docs/`. With it → one model per workflow state folder, merged.
 */
export function buildRepoModel(files: RepoFiles): RepoModel {
  const repo = normalizeKeys(files)
  const workflows = repoWorkflows(files)
  if (workflows[0]?.legacy) return buildPart(repo, LEGACY)
  return mergeParts(
    workflows,
    workflows.map((w) => buildPart(repo, w.stateDir)),
  )
}

/** One state folder's model. Only a non-legacy folder stamps `stateDir` on its plans and entries. */
function buildPart(repo: Map<string, string>, stateDir: string): RepoModel {
  const docs = docsVersion(repo.get(`${stateDir}/README.md`))
  if (!docs.supported) return { docs, plans: [], queue: [] }

  const stamp = stateDir === LEGACY ? undefined : stateDir
  const queue = readQueue(repo.get(`${stateDir}/handoff-queue.md`) ?? '', stamp)
  const planDocs = readPlans(repo, stateDir)
  const sprintDocs = readSprints(repo, stateDir)
  const joined = joinSprints(planDocs, sprintDocs)
  const plans = planDocs.map(({ doc, md }) => {
    const plan = buildPlan(doc, md, joined.get(doc.slug) ?? [], queue)
    if (stamp !== undefined) plan.stateDir = stamp
    return plan
  })
  const out: RepoModel = { docs, plans, queue, research: mdIn(repo, `${stateDir}/research/`).map((f) => f.slug) }
  const staging = stagingBranch(repo.get(`${stateDir}/decisions.md`))
  if (staging !== undefined) out.staging = staging
  const listed = filesIn(repo, stateDir)
  if (listed.length > 0) out.stateFiles = listed
  return out
}

/** The folders of a state folder whose direct files the viewer can list. */
const FILE_FOLDERS = ['plans/', 'plans/archive/', 'sprints/', 'sprints/archive/', 'reports/', 'design-drafts/', 'research/']

/** The keys of the files directly in the state folder's `FILE_FOLDERS`, sorted. */
function filesIn(repo: Map<string, string>, stateDir: string): string[] {
  const found = [...repo.keys()].filter((key) =>
    FILE_FOLDERS.some((folder) => {
      const prefix = `${stateDir}/${folder}`
      const name = key.startsWith(prefix) ? key.slice(prefix.length) : ''
      return name !== '' && !name.includes('/')
    }),
  )
  return found.sort(compare)
}

/**
 * The workflows' parts, in workflow order. `docs`: the first supported part's, else the first part's, else
 * unsupported. A plan slug already taken by an earlier workflow is left out; every queue entry stays.
 * `research` joins, each slug once; `staging` is the first one found.
 */
function mergeParts(workflows: RepoWorkflow[], parts: RepoModel[]): RepoModel {
  const docs = parts.find((p) => p.docs.supported)?.docs ?? parts[0]?.docs ?? docsVersion(undefined)
  const slugs = new Set<string>()
  const plans: PlanModel[] = []
  for (const plan of parts.flatMap((p) => p.plans)) {
    if (slugs.has(plan.slug)) continue
    slugs.add(plan.slug)
    plans.push(plan)
  }
  const out: RepoModel = {
    docs,
    plans,
    queue: parts.flatMap((p) => p.queue),
    research: [...new Set(parts.flatMap((p) => p.research ?? []))],
    openaflow: true,
    workflows,
  }
  const staging = parts.find((p) => p.staging !== undefined)?.staging
  if (staging !== undefined) out.staging = staging
  // Each part's keys start with its own folder, so none repeats.
  const listed = parts.flatMap((p) => p.stateFiles ?? []).sort(compare)
  if (listed.length > 0) out.stateFiles = listed
  return out
}

/** The queue's entries, each with its line, date, and answer. `parseQueue` and `queueLines` match one for one. */
function readQueue(md: string, stateDir: string | undefined): QueueItem[] {
  const lines = queueLines(md)
  return parseQueue(md).map((entry, i) => {
    const line = lines[i] ?? ''
    const m = QUEUE_LINE.exec(line)
    const date = (m?.[1] ?? '').split('·')[0]?.trim()
    const { body, answer } = splitAnswer(m?.[2] ?? '')
    const item: QueueItem = { ...entry, body, needsYou: needsYou(entry), line }
    if (date) item.date = date
    if (answer !== undefined) item.answer = answer
    if (stateDir !== undefined) item.stateDir = stateDir
    return item
  })
}

function normalizeKeys(files: RepoFiles): Map<string, string> {
  const map = new Map<string, string>()
  for (const [key, text] of Object.entries(files)) map.set(key.replaceAll('\\', '/'), text)
  return map
}

/** The `.md` files directly in `folder`, by name without `.md`, sorted. */
function mdIn(repo: Map<string, string>, folder: string): { slug: string; md: string }[] {
  const found: { slug: string; md: string }[] = []
  for (const [key, md] of repo) {
    if (!key.startsWith(folder) || !key.endsWith('.md')) continue
    const slug = key.slice(folder.length, -'.md'.length)
    if (slug !== '' && !slug.includes('/')) found.push({ slug, md })
  }
  return found.sort((a, b) => compare(a.slug, b.slug))
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Every plan doc, live and archived, sorted by slug. The same slug in both → the archived copy. */
function readPlans(repo: Map<string, string>, stateDir: string): { doc: PlanDoc; md: string }[] {
  const bySlug = new Map<string, string>()
  for (const { slug, md } of mdIn(repo, `${stateDir}/plans/`)) bySlug.set(slug, md)
  for (const { slug, md } of mdIn(repo, `${stateDir}/plans/archive/`)) bySlug.set(slug, md)
  return [...bySlug]
    .sort(([a], [b]) => compare(a, b))
    .map(([slug, md]) => {
      const doc = parsePlan(md, slug)
      // A table row with an empty Sprint cell names nothing, so it's skipped.
      return { doc: { ...doc, sprints: doc.sprints.filter((s) => s.slug !== '') }, md }
    })
}

type SprintFile = { doc: SprintDoc; md: string }

/** Every sprint doc by its slug. The same slug live and archived → the archived copy. */
function readSprints(repo: Map<string, string>, stateDir: string): Map<string, SprintFile> {
  const bySlug = new Map<string, SprintFile>()
  const add = (folder: string, isArchived: boolean) => {
    for (const { slug, md } of mdIn(repo, folder)) {
      const parsed = parseSprint(md, isArchived, slug)
      if (!parsed) continue
      const doc = parsed.plan === '' ? { ...parsed, plan: statePlan(md, stateDir) } : parsed
      bySlug.set(doc.slug, { doc, md })
    }
  }
  add(`${stateDir}/sprints/`, false)
  add(`${stateDir}/sprints/archive/`, true)
  return bySlug
}

/**
 * The plan a sprint doc's `From plan:` names under its own state folder (the pod-flow parser reads only
 * `pod-docs/plans/`); else `''`. A path under another workflow's folder names no plan here.
 */
function statePlan(md: string, stateDir: string): string {
  const folder = stateDir.replaceAll('.', '\\.')
  return new RegExp(`From plan:\\s*${folder}/plans/([\\w-]+)\\.md`).exec(md)?.[1] ?? ''
}

/**
 * Each plan's sprint docs. A doc joins the plan its `From plan:` names; with none, the first plan
 * (by slug) whose sprint table lists it. A doc naming a plan that doesn't exist, or listed by no plan, is dropped.
 */
function joinSprints(plans: { doc: PlanDoc }[], sprints: Map<string, SprintFile>): Map<string, SprintFile[]> {
  const joined = new Map<string, SprintFile[]>()
  for (const file of sprints.values()) {
    const owner = file.doc.plan
      ? plans.find((p) => p.doc.slug === file.doc.plan)
      : plans.find((p) => p.doc.sprints.some((s) => s.slug === file.doc.slug))
    if (!owner) continue
    joined.set(owner.doc.slug, [...(joined.get(owner.doc.slug) ?? []), file])
  }
  return joined
}

function buildPlan(doc: PlanDoc, md: string, files: SprintFile[], queue: QueueItem[]): PlanModel {
  const docBySlug = new Map(files.map((f) => [f.doc.slug, f]))
  const rows = doc.sprints.map((row) => buildSprint(row, docBySlug.get(row.slug)))
  // Docs whose `From plan:` names this plan but whose table doesn't list them come after the table rows.
  const listed = new Set(doc.sprints.map((s) => s.slug))
  const extra = files.filter((f) => !listed.has(f.doc.slug)).map((f) => buildSprint(undefined, f))
  const sprints = [...rows, ...extra]

  const slugs = new Set(sprints.map((s) => s.slug))
  const plan: PlanModel = {
    slug: doc.slug,
    title: doc.title,
    status: doc.status,
    ...planExtras(md),
    ...planFacts(md),
    sprints,
    queue: queue.filter((e) => (e.plan ? e.plan === doc.slug : e.sprint !== undefined ? slugs.has(e.sprint) : isHandBackOf(e, doc.slug))),
  }
  const current = doc.status === 'archived' ? undefined : sprints.find((s) => s.status !== 'done')
  if (current) plan.currentSprint = current.slug
  // The active sprint doc decides; between sprints (no doc yet) or after the last, the plan doc.
  const active = current ? docBySlug.get(current.slug) : undefined
  if (AUTOPILOT_RUN.test(active ? active.md : md)) plan.autopilot = true
  return plan
}

/** pod's autopilot counter line, `<!-- autopilot-run: started=… sprints=… waves=… -->`. Only its start counts: the fields may be anything. */
const AUTOPILOT_RUN = /^[ \t]*<!--\s*autopilot-run(?![\w-])/im

/**
 * An entry with no `plan:` or `sprint:` that is the orchestrator's hand-back of plan `slug`: its body starts
 * `plan <slug> complete` (the slug may be in backticks). pod writes the hand-back that way, often untagged.
 */
function isHandBackOf(e: QueueItem, slug: string): boolean {
  if (!/^orchestrator\b/i.test(e.route.trim())) return false
  const head = /^plan\s+`?([\w.-]+)`?\s+complete\b/i.exec(e.body.trim())
  return head?.[1] === slug
}

type PlanRow = PlanDoc['sprints'][number]

function buildSprint(row: PlanRow | undefined, file: SprintFile | undefined): SprintModel {
  const slug = row?.slug ?? file?.doc.slug ?? ''
  const sprint: SprintModel = {
    slug,
    goal: row?.goal ?? '',
    status: sprintStatus(row?.status, file?.doc.isArchived),
    hasDoc: file !== undefined,
    isArchived: file?.doc.isArchived ?? false,
    waves: file ? buildWaves(file) : [],
  }
  // A done sprint has no current wave, even with a blocked or skipped slice left on its board.
  const open = sprint.status === 'done' ? [] : (file?.doc.rows.filter((r) => !isDone(r)).map((r) => r.wave) ?? [])
  if (open.length > 0) sprint.currentWave = Math.min(...open)
  return sprint
}

/** Row `done` or archived doc → done; row `active` or a live doc → active; row `planned` → planned; else unknown. */
function sprintStatus(row: string | undefined, isArchived: boolean | undefined): SprintModel['status'] {
  const status = row?.trim().toLowerCase()
  if (status === 'done' || isArchived === true) return 'done'
  if (status === 'active' || isArchived === false) return 'active'
  if (status === 'planned') return 'planned'
  return 'unknown'
}

function buildWaves({ doc, md }: SprintFile): WaveModel[] {
  // parseSprint drops the Depends on column, so it's read from the same table, row for row.
  const { headers, rows } = readTable(md, 'Wave')
  const depsAt = headers.indexOf('depends on')
  const waves = new Map<number, SliceModel[]>()
  doc.rows.forEach((row, i) => {
    const cell = depsAt < 0 ? '' : (rows[i]?.[depsAt] ?? '')
    const slices = waves.get(row.wave) ?? []
    slices.push(buildSlice(row, cell, sliceDetail(md, row.slice)))
    waves.set(row.wave, slices)
  })
  return [...waves].sort(([a], [b]) => a - b).map(([wave, slices]) => ({ wave, slices }))
}

function buildSlice(row: Row, depsCell: string, detail: SliceDetail): SliceModel {
  return {
    code: row.slice,
    title: row.title,
    branch: row.branch,
    status: row.status,
    confidence: row.confidence,
    pr: prRef(row.pr, row.status),
    dependsOn: sliceDeps(depsCell),
    ...detail,
  }
}

type SliceDetail = Pick<SliceModel, 'model' | 'filesOwned' | 'oneWayDoor'>

/**
 * The slice's fields from its `### <code>: <title>` section (exact code match; the first such section),
 * which runs to the next `##` or `###` heading. No section → no model or door, and no files.
 */
export function sliceDetail(md: string, code: string): SliceDetail {
  const lines = md.split(/\r?\n/)
  const start = lines.findIndex((line) => {
    const heading = /^###\s+([^:]+):/.exec(line)
    return heading?.[1]?.trim() === code
  })
  if (start < 0) return { filesOwned: [] }
  const end = lines.findIndex((line, i) => i > start && /^#{2,3}\s/.test(line))
  const section = lines.slice(start + 1, end < 0 ? undefined : end)

  const detail: SliceDetail = { filesOwned: filesOwned(field(section, 'Files owned')) }
  const model = field(section, 'Model')?.split(/\s+/)[0]?.replace(/[.,;:]+$/, '').toLowerCase()
  if (model) detail.model = model
  const door = field(section, 'One-way door')?.trim()
  if (door && !/^none\b/i.test(door)) detail.oneWayDoor = door
  return detail
}

/**
 * A `- **<name>:** …` field of a slice section: its text, then the text of the deeper lines under it.
 * Only a top-level bullet counts, so `**Model:**` inside another field's text isn't the field.
 */
function field(section: string[], name: string): string | undefined {
  const label = `- **${name}:**`
  const at = section.findIndex((line) => line.startsWith(label))
  const first = section[at]
  if (first === undefined) return undefined
  const text = [first.slice(label.length).trim()]
  for (const line of section.slice(at + 1)) {
    if (!/^\s+\S/.test(line)) break
    text.push(line.trim())
  }
  return text.filter((t) => t !== '').join('\n')
}

/**
 * Backticked paths in order; with none, the text split on commas. Bullet labels and
 * notes in brackets after an item (`(new)`, `(new, incl. a.ts, b.ts)`) drop out.
 */
function filesOwned(text: string | undefined): string[] {
  if (!text) return []
  const plain = dropNotes(text)
  const ticked = [...plain.matchAll(/`([^`]+)`/g)].map((m) => cleanPath(m[1] ?? ''))
  const paths = ticked.length > 0 ? ticked : plain.replace(/^-\s*\*\*[^*]+:\*\*/gm, ',').split(/[,\n]/).map(cleanPath)
  // A dash alone names no file.
  return paths.filter((p) => p !== '' && !/^[-—–]+$/.test(p))
}

const cleanPath = (p: string) => p.replace(/\(new\)/gi, '').trim()

/**
 * The text without notes in brackets: a `(` at the start or after a space, outside
 * backticks, to its matching `)`, with nested brackets and backticks inside. A
 * bracket inside a path (`app/(group)/page.tsx`) follows no space, so it stays.
 */
function dropNotes(text: string): string {
  let out = ''
  let depth = 0
  let ticked = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '`') ticked = !ticked
    else if (!ticked && c === '(' && (depth > 0 || i === 0 || /\s/.test(text[i - 1]!))) {
      depth++
      continue
    } else if (!ticked && c === ')' && depth > 0) {
      depth--
      continue
    }
    if (depth === 0) out += c
  }
  // An unclosed bracket would swallow the rest; keep the text as written instead.
  return depth === 0 ? out : text
}
