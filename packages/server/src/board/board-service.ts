// Builds the Board: every registered repo plus every repo a port claim names,
// each with its run model, its pod agents, its live PRs, and its claims.
// Reads only; the one file the board writes is its config (repos-config.ts).
// The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/server.md.

import path from 'node:path'
import {
  buildRepoModel,
  closedFinalPrs,
  fixRunNames,
  goneRefs,
  handBackPr,
  isRun,
  listedFixRuns,
  parseAgentTranscript,
  stagingBranches,
  settlingPr,
  type ActionEntry,
  type AutoToggle,
  type AutoToggleView,
  type AgentRun,
  type Board,
  type BoardRepo,
  type Claim,
  type GhRead,
  type HostedSession,
  type PrStatus,
  type RepoModel,
  type SendTrouble,
  repoPathKey,
  sessionLabel,
} from '@openaflow/model'
import { readClaims } from './claims.ts'
import { createLeftoverClaims } from './leftover-claims.ts'
import type { GhReader } from '../github/gh.ts'
import { ignoresCase as probeIgnoresCase, normalizeRepoPath, repoIds, sameRepoPath } from '../repos/repo-paths.ts'
import { createBranchReader } from '../repos/local-branches.ts'
import { readRepoFiles } from '../repos/repo-files.ts'
import { agentOverAt, agentWork, type HookState } from '../sessions/hook-state.ts'
import { hostedSession, resumeFacts, resumeOf, type HookReader, type SessionGap, type StoredSession } from '../sessions/session-store.ts'
import type { SessionLabel } from '../sessions/terminal-channel.ts'
import { loadRepos } from '../repos/repos-config.ts'
import type { WorkflowBundle } from '../repos/workflow-resolver.ts'
import { agentOfRepo, createAgentFileCache, createSessionCwdCache, listAgentFiles, type AgentFile } from './transcript-files.ts'
import { sessionFileOf } from '../sessions/session-paths.ts'
import type { BoardStart, RunKeeper } from '../runs/run-keeper.ts'

export type BoardServiceDeps = {
  configFile: string
  portsDir: string
  claudeDir: string
  transcriptDays: number
  platform: NodeJS.Platform
  gh: GhReader
  now?: () => number
  ignoresCase?: (dir: string) => Promise<boolean>
  /** The action log's newest entries, read on every build. No dep, no `actions` on the Board. */
  actions?: () => ActionEntry[]
  /** The auto-continue toggles, read on every build. No dep, no `autoContinue` on the Board. */
  autoContinue?: () => AutoToggle[]
  /** Why nothing goes out by itself for this toggle, by its `repoPathKey` and run. */
  blockedOf?: (path: string, run: string) => AutoToggleView['blocked']
  /** The sends that went wrong (send-path.ts), read on every build: each goes on the repo of its session. */
  sendTroubles?: () => Promise<SendTrouble[]>
  /**
   * The session store's records and their hook files, read on every build. No dep, no `hosted` on any repo.
   * `gap`: why the list can miss sessions. `labels` gets every open session's label at the first build, then whenever the list differs from the last one.
   */
  hosted?: { list(): StoredSession[]; gap?(): SessionGap | undefined; hooks: Pick<HookReader, 'read'>; labels?: (labels: SessionLabel[]) => void }
  /** The bundled workflow plugin, read on every build. No dep, or no bundle: no `workflow` on the Board. */
  workflow?: () => WorkflowBundle | undefined
  /**
   * Whether Claude Code's managed settings turn on `disableSideloadFlags` (`blocksSideload`). Called at most once per
   * build, and only when a session ended before its first hook line. No dep: no session is `blocked`.
   */
  sideload?: () => Promise<boolean>
  /** The saved runs, brought up to date on every build. No dep, or a store that fails: no `saved`, `refs`, or `archive`. */
  runs?: Pick<RunKeeper, 'before' | 'sync' | 'status'>
  /** The console. Left out: `console.log`. */
  log?: (line: string) => void
}

export type BoardService = {
  /** Reads every repo's files now. Uses gh's cached PRs; never waits on gh. */
  build(): Promise<Board>
  /** Asks gh about each readable repo's live PRs. `true` when anything gh knows changed. */
  refreshGh(board: Board): Promise<boolean>
}

/** When gh answered for each head branch, by the path of its repo, as of the moment that the Board read its PRs. */
type GhAnswers = Map<string, ReadonlyMap<string, number | undefined>>

type RepoEntry = { path: string; caseless: boolean; registered: boolean; claims: Claim[] }

export function createBoardService(deps: BoardServiceDeps): BoardService {
  const now = deps.now ?? Date.now
  const ignoresCase = deps.ignoresCase ?? probeIgnoresCase
  // Each transcript's AgentRun (or undefined for a non-pod agent), never its text.
  const agentRuns = createAgentFileCache((text) => parseAgentTranscript(text))
  // Which folder each session started in, from the head of its own file: its agents are placed by it.
  const sessionCwds = createSessionCwdCache()
  const localBranches = createBranchReader()
  const leftovers = createLeftoverClaims({ ...deps, now })
  // An unreadable config (a half-saved edit, say) keeps the last list it read.
  let lastRegistered: string[] = []
  // The labels last sent; none yet, so the first build sends.
  let lastLabels: string | undefined
  let runsFailed = false

  /** The registered paths, and whether the config file exists but couldn't be read this time. */
  async function registered(): Promise<{ paths: string[]; unreadable: boolean }> {
    const loaded = await loadRepos(deps.configFile)
    if ('repos' in loaded) lastRegistered = loaded.repos
    return { paths: lastRegistered, unreadable: 'error' in loaded }
  }

  async function safeClaims(): Promise<Claim[]> {
    try {
      return await readClaims(deps.portsDir)
    } catch {
      return []
    }
  }

  /** Registered paths then claimed ones, merged by Repo identity. The first spelling of a repo wins. */
  async function repoEntries(): Promise<{ entries: RepoEntry[]; configUnreadable: boolean }> {
    const entries: RepoEntry[] = []
    const find = async (raw: string): Promise<RepoEntry> => {
      const p = normalizeRepoPath(raw, deps.platform)
      const hit = entries.find((e) => sameRepoPath(e.path, p, deps.platform, e.caseless))
      if (hit) return hit
      const entry: RepoEntry = { path: p, caseless: await ignoresCase(p), registered: false, claims: [] }
      entries.push(entry)
      return entry
    }
    const config = await registered()
    for (const p of config.paths) (await find(p)).registered = true
    for (const c of await safeClaims()) {
      const entry = await find(c.repoPath)
      entry.claims.push({ ...c, repoPath: entry.path })
    }
    return { entries, configUnreadable: config.unreadable }
  }

  /** The repo's pod agents. Adds its listed files to `listed`, so the build keeps their cache. */
  async function agentsOf(entry: RepoEntry, listed: AgentFile[], sessionFiles: string[]): Promise<AgentRun[]> {
    const files = await listAgentFiles(deps.claudeDir, entry.path, deps.transcriptDays, now())
    listed.push(...files)
    // One stat per session this build, however many agents it has.
    const cwdOf = new Map<string, Promise<string | undefined>>()
    const sessionCwd = (session: string) => {
      let cwd = cwdOf.get(session)
      if (!cwd) {
        const file = sessionFileOf(deps.claudeDir, entry.path, session)
        sessionFiles.push(file)
        cwd = sessionCwds.read(file)
        cwdOf.set(session, cwd)
      }
      return cwd
    }
    const runs: AgentRun[] = []
    for (const file of files) {
      try {
        const run = await agentRuns.read(file)
        const agent = run && agentOfRepo(run, await sessionCwd(file.session), entry, deps.platform)
        if (agent) runs.push(agent)
      } catch {
        // A transcript deleted between listing and reading is left out.
      }
    }
    return runs
  }

  /**
   * The agents with what the app knows of each from its session (`AgentRun.work`), for one that wrote no end. An agent runs in
   * the program of its session: once that closed, or a newer one resumed the session, only an agent that wrote since is another program's.
   */
  async function withWork(agents: AgentRun[], hosted: readonly HostedSession[]): Promise<AgentRun[]> {
    const { hooks } = deps.hosted ?? {}
    if (!hooks) return agents
    const lines = new Map<string, Promise<HookState | undefined>>()
    const linesOf = (marker: string) => {
      const read = lines.get(marker) ?? hooks.read(marker)
      lines.set(marker, read)
      return read
    }
    return Promise.all(
      agents.map(async (a) => {
        if (a.ended || a.session === '') return a
        const holders = hosted.filter((h) => h.sessions.includes(a.session))
        const isGone = (h: HostedSession) => (a.lastAt ?? 0) < h.startedAt || ((h.state === 'ended' || h.state === 'stopped') && (h.endedAt === undefined || (a.lastAt ?? 0) <= h.endedAt))
        // The program that ran it closed, or a newer one has the session.
        const goneAt = (h: HostedSession) => ((a.lastAt ?? 0) < h.startedAt ? h.startedAt : h.endedAt)
        const over = (times: (number | undefined)[]) => ({ ...a, work: 'over' as const, ...(times.every((t) => t !== undefined) ? { overAt: Math.max(...times) } : {}) })
        if (holders.length > 0 && holders.every(isGone)) return over(holders.map(goneAt))
        const found: AgentRun['work'][] = []
        const times = holders.filter((h) => isGone(h) || h.state !== 'live').map((h) => (isGone(h) ? goneAt(h) : undefined))
        for (const h of holders.filter((h) => !isGone(h) && h.state === 'live')) {
          const hook = await linesOf(h.marker)
          found.push(hook && agentWork(hook, a))
          times.push(hook && agentOverAt(hook, a))
        }
        const work = found.find((w) => w === 'on') ?? found.find((w) => w !== undefined)
        return work === undefined ? a : work === 'over' ? over(times) : { ...a, work }
      }),
    )
  }

  /** What gh has answered, for the asks `refresh` makes. A head asked both ways counts as a plain head there too. */
  function readsOf(repoPath: string, numbers: number[], heads: string[], stagingHeads: string[]): GhRead[] {
    const { prRead, branchRead } = deps.gh
    if (!prRead || !branchRead) return []
    return [
      ...numbers.map((pr) => ({ pr, read: prRead(repoPath, pr) })),
      ...heads.map((branch) => ({ branch, read: branchRead(repoPath, branch) })),
      ...stagingHeads.filter((b) => !heads.includes(b)).map((branch) => ({ branch, staging: true as const, read: branchRead(repoPath, branch) })),
    ]
  }

  /**
   * Every record as a `HostedSession` with its hook state, in store order. A session that ended with no hook line and
   * no prompt is `blocked: 'sideload'` when the managed settings turn sideloading off (sprint default-workflow §7):
   * claude refused the `--plugin-dir` flags before its first hook could run.
   */
  async function hostedAll(records: readonly StoredSession[], hidden: ReadonlySet<string> | undefined): Promise<HostedSession[]> {
    const hooks = deps.hosted?.hooks
    if (!hooks) return []
    // A hidden one leaves the Board in `sync`: until then its id says which agents are of an archived run.
    const all = await Promise.all(records.map(async (r) => hostedSession(r, hidden?.has(r.marker) ? undefined : await hooks.read(r.marker))))
    const qualifies = (h: HostedSession) => !hidden?.has(h.marker) && h.state === 'ended' && !h.hooked && !h.prompted
    if (!deps.sideload || !all.some(qualifies)) return all
    const blocked = await deps.sideload().catch(() => false)
    return blocked ? all.map((h) => (qualifies(h) ? { ...h, blocked: 'sideload' as const } : h)) : all
  }

  /**
   * The repo's hosted sessions, oldest first; `{}` when it has none. An ended or stopped one also says whether
   * Resume can start it, against the open sessions of every repo (`all`), on the Board or not.
   */
  async function hostedOf(entry: RepoEntry, records: readonly StoredSession[], all: readonly HostedSession[]): Promise<{ hosted?: HostedSession[] }> {
    const mine = all.filter((_, i) => sameRepoPath(entry.path, normalizeRepoPath(records[i]!.repoPath, deps.platform), deps.platform, entry.caseless))
    if (mine.length === 0) return {}
    const open = all.filter((h) => h.state === 'starting' || h.state === 'live').map((h) => h.sessions)
    const hosted = await Promise.all(
      mine.map(async (h) =>
        h.state === 'ended' || h.state === 'stopped' ? { ...h, resume: resumeOf(await resumeFacts(entry.path, h.liveSession, deps.claudeDir), h.liveSession, open) } : h,
      ),
    )
    return { hosted: hosted.sort((a, b) => a.startedAt - b.startedAt) }
  }

  /** Sends every open session's label when the list differs from the last one sent, or none was sent yet. */
  function sendLabels(repos: readonly BoardRepo[]): void {
    const send = deps.hosted?.labels
    if (!send) return
    const labels = repos.flatMap((repo) =>
      (repo.hosted ?? []).filter((h) => h.state === 'starting' || h.state === 'live').map((h) => ({ id: h.marker, label: sessionLabel(repo, h, now()) })),
    )
    const key = JSON.stringify(labels)
    if (key === lastLabels) return
    lastLabels = key
    send(labels)
  }

  /** Runs a step of the saved runs. A failure takes nothing off the Board: the runs list then works by the files alone. */
  async function withRuns<T>(step: (runs: NonNullable<BoardServiceDeps['runs']>) => Promise<T>): Promise<T | undefined> {
    if (!deps.runs) return undefined
    try {
      return await step(deps.runs)
    } catch (err) {
      // Once, not at each Board. Only the error's kind: a message could hold a run's name.
      if (!runsFailed) (deps.log ?? console.log)(`openaflow: could not bring the saved runs up to date (${err instanceof Error ? err.name : typeof err}); the board shows runs without them`)
      runsFailed = true
      return undefined
    }
  }

  async function buildRepo(
    entry: RepoEntry,
    id: string,
    listed: AgentFile[],
    sessionFiles: string[],
    records: readonly StoredSession[],
    all: readonly HostedSession[],
    start: BoardStart | undefined,
    answers: GhAnswers,
  ): Promise<BoardRepo> {
    const base = {
      id,
      name: pathFor(deps.platform).basename(entry.path) || entry.path,
      path: entry.path,
      ...(entry.caseless ? { caseless: true as const } : {}),
      source: entry.registered ? (entry.claims.length > 0 ? 'both' : 'registered') : 'claim',
      claims: entry.claims,
      ...(await hostedOf(entry, records, all)),
    } as const
    let model: RepoModel
    try {
      model = buildRepoModel(await readRepoFiles(entry.path))
    } catch (err) {
      return { ...base, error: folderError(err), model: buildRepoModel({}), agents: [], prs: [] }
    }
    const agents = await withWork(await agentsOf(entry, listed, sessionFiles), base.hosted ?? [])
    // The runs gh is asked about need the sessions, the agents, and the branches, but no PR.
    const known: BoardRepo = { ...base, claims: await leftovers.mark(entry, model, entry.claims), model, agents, prs: [] }
    const refs = start?.refsOf(known)
    const others = start?.headsOf(known) ?? []
    if (others.length > 0) known.heads = others
    // A saved run whose branch wasn't asked for would read as cleaned up.
    const branches = await localBranches(entry.path, [...new Set([...model.plans.map((p) => p.slug), ...fixRunNames(known), ...(refs ?? []), ...others])])
    if (branches) known.branches = branches
    // Again, now that the branches say which runs are cleaned up. A live saved run is among them in any case.
    const shown = start?.refsOf(known)
    if (shown) known.refs = shown
    const numbers = prNumbers(known, now())
    const numbered = numbers
      .map((n) => deps.gh.get(entry.path, n))
      .filter((pr): pr is PrStatus => pr !== undefined)
    // A fix run's PR or a plan's final PR, found by its head branch; it replaces the same PR found by number.
    const heads = prBranches(known, now())
    const byBranch = heads
      .map((b) => deps.gh.getBranch(entry.path, b))
      .filter((pr): pr is PrStatus => pr !== undefined)
    const found = [...numbered.filter((p) => !byBranch.some((b) => b.number === p.number)), ...byBranch]
    // A staging branch's PR to main, once a plan reached its final PR (its base may name the branch). It
    // replaces the same PR found by number, which has no `branch`, so the staging
    // rules still find it; a PR a fix or plan branch found stays as it is.
    const stagingHeads = stagingBranches({ model, claims: entry.claims, prs: found })
    const staging = stagingHeads
      .map((b) => deps.gh.getBranch(entry.path, b))
      .filter((pr): pr is PrStatus => pr !== undefined && !byBranch.some((p) => p.number === pr.number))
    const prs = [...found.filter((p) => !staging.some((s) => s.number === p.number)), ...staging]
    // With no await after the reads above, so a read mark and its PR are from one moment.
    const ghReads = readsOf(entry.path, numbers, heads, stagingHeads)
    // From this moment too: an answer that lands later can have a PR that this Board doesn't.
    answers.set(entry.path, new Map(heads.map((b) => [b, deps.gh.branchReadAt?.(entry.path, b)])))
    return { ...known, prs, ...(ghReads.length > 0 ? { ghReads } : {}) }
  }

  return {
    async build() {
      const { entries, configUnreadable } = await repoEntries()
      const listed: AgentFile[] = []
      const sessionFiles: string[] = []
      const { ids } = repoIds(entries, deps.platform)
      const records = deps.hosted?.list() ?? []
      const gap = deps.hosted?.gap?.()
      const start = await withRuns((runs) => runs.before(records, now()))
      const all = await hostedAll(records, start?.hidden)
      const answers: GhAnswers = new Map()
      const repos = await Promise.all(entries.map((e, i) => buildRepo(e, ids[i]!, listed, sessionFiles, records, all, start, answers)))
      // Forget transcripts no repo listed this time: out of the day window, deleted, or their repo gone.
      agentRuns.retain(listed)
      sessionCwds.retain(sessionFiles)
      repos.sort((a, b) => compare(a.name.toLowerCase(), b.name.toLowerCase()) || compare(a.path, b.path))
      const troubles = (await deps.sendTroubles?.()) ?? []
      for (const repo of repos) {
        const mine = troubles.filter((t) => repo.hosted?.some((h) => h.marker === t.marker))
        if (mine.length > 0) repo.sendTrouble = mine
      }
      // Named before the runs were: without the store, the list has what is found.
      for (const repo of repos) {
        delete repo.refs
        delete repo.heads
      }
      const synced = start && (await withRuns((runs) => runs.sync(repos, now(), { isWhole: !configUnreadable && gap !== 'unreadable', records, hasGap: gap !== undefined, answeredAt: (path, branch) => answers.get(path)?.get(branch) })))
      if (synced) runsFailed = false
      sendLabels(repos)
      const board: Board = { generatedAt: now(), gh: deps.gh.status(), repos, transcriptDays: deps.transcriptDays }
      const checkedAt = deps.gh.checkedAt()
      if (checkedAt !== undefined) board.ghCheckedAt = checkedAt
      if (configUnreadable) board.configError = 'config unreadable'
      if (synced) board.archive = synced.archive
      const runStore = deps.runs?.status()
      if (runStore) board.runStore = runStore
      if (deps.actions) board.actions = deps.actions()
      const bundle = deps.workflow?.()
      if (bundle) board.workflow = { source: bundle.source, version: bundle.version }
      // The toggles that are on, under each repo's id now, with the stop each last sent, so a sent stop is never due again.
      if (deps.autoContinue) {
        board.autoContinue = deps.autoContinue().flatMap(({ path, ...toggle }) => {
          const repo = repos.find((r) => repoPathKey(r) === path)
          const blocked = deps.blockedOf?.(path, toggle.run)
          return repo ? [{ repoId: repo.id, ...toggle, ...(blocked ? { blocked } : {}) }] : []
        })
      }
      return board
    },
    async refreshGh(board) {
      let changed = false
      // One repo at a time: the first call settles `gh auth status` for the rest.
      for (const repo of board.repos) {
        if (repo.error !== undefined) continue
        const heads = prBranches(repo, now())
        // The PR that gh found last on the branch was an ended run's of that name, so it isn't on the Board. A merged one
        // is final for gh, unless the branch is asked about as one that is used again.
        const again = heads.filter((b) => isLeftOut(repo, deps.gh.getBranch(repo.path, b)))
        const once = heads.filter((b) => !again.includes(b))
        if (await deps.gh.refresh(repo.path, prNumbers(repo, now()), once, [...stagingBranches(repo), ...again])) changed = true
      }
      return changed
    },
  }
}

/**
 * The PRs the board asks gh about: per plan that isn't archived, the open PRs
 * of its current sprint's slices, plus its hand-back PR (the model's `handBackPr`). Then the PR
 * that settles each pending entry (`settlingPr`), so its merged state can make the entry Done; once each, and
 * only while the entry is pending (a merged PR is final in the gh cache, so it is asked once). In first-seen order.
 */
export function livePrNumbers(model: RepoModel): number[] {
  const numbers = new Set<number>()
  for (const plan of model.plans) {
    // Its hand-back entry, while it is pending, gives its final PR below.
    if (plan.status === 'archived') continue
    const sprint = plan.sprints.find((s) => s.slug === plan.currentSprint)
    for (const slice of sprint?.waves.flatMap((w) => w.slices) ?? []) {
      if (slice.pr.state === 'open' && slice.pr.number !== undefined) numbers.add(slice.pr.number)
    }
    const handBack = handBackPr(plan)
    if (handBack !== undefined) numbers.add(handBack)
  }
  for (const e of model.queue) {
    const n = settlingPr(e)
    if (n !== undefined) numbers.add(n)
  }
  return [...numbers]
}

/** The PRs gh is asked about by number: `livePrNumbers`, then the final PRs that only a closed entry names. */
const prNumbers = (repo: BoardRepo, now: number) => [...new Set([...livePrNumbers(repo.model), ...closedFinalPrs(repo, now)])]

/**
 * The plan branches the board asks gh about by head, for a final PR pod opened before it wrote the
 * hand-back: per plan in its final review or close-out with no pending hand-back (that PR is asked by
 * number). In close-out: an archived or done plan that is a run in the list (`isRun`), or any other plan with
 * every sprint done. Any PR on the branch counts, whatever its base (a plan doc doesn't record its merge-target).
 */
export function finalPrBranches(repo: BoardRepo, now: number): string[] {
  const finished = new Set(['archived', 'done'])
  return repo.model.plans
    .filter((plan) => {
      if (handBackPr(plan) !== undefined) return false
      if (finished.has(plan.status)) return isRun(repo, plan, now)
      return plan.sprints.length > 0 && plan.sprints.every((s) => s.status === 'done')
    })
    .map((plan) => plan.slug)
}

/** The head branches gh is asked about: those of the one-off (task or fix) runs in the list, each final PR's, those of saved runs whose plan file is gone, and the other branches of saved runs. */
const prBranches = (repo: BoardRepo, now: number) => [...new Set([...listedFixRuns(repo, now), ...finalPrBranches(repo, now), ...goneRefs(repo), ...(repo.heads ?? [])])]

const isLeftOut = (repo: BoardRepo, pr: PrStatus | undefined) => pr !== undefined && !repo.prs.some((p) => p.number === pr.number)

function folderError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT') return 'repo folder not found'
  if (code === 'ENOTDIR' || (err instanceof Error && err.message.startsWith('not a directory'))) return 'not a directory'
  return 'repo folder unreadable'
}

const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix)
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
