import { execFile } from 'node:child_process'
import type { GhStatus, PrStatus } from '@openaflow/model'
import { resolveBin, safeChildEnv } from '../tools/bin-path.ts'

// The contract types live in the model; re-exported for callers of this module.
export type { GhStatus, PrStatus }

/** `not-found`: the `gh` binary isn't on PATH. `failed`: it ran and exited non-zero, timed out, or was killed. */
export type ExecResult = { status: 'ok' | 'failed' | 'not-found'; stdout: string; stderr?: string }
/** `timeoutMs` replaces the 10 s default (the merge call waits 60 s). */
export type ExecOptions = { timeoutMs?: number }
export type GhExec = (args: string[], cwd: string, opts?: ExecOptions) => Promise<ExecResult>

export type GhReader = {
  status(): GhStatus
  /** When `gh auth status` last ran. */
  checkedAt(): number | undefined
  get(repoPath: string, n: number): PrStatus | undefined
  /** The PR found by its head branch (a one-off run's `task-<slug>` or `fix-<slug>`, or a plan's final PR on `<plan-slug>`), with `branch` set. */
  getBranch(repoPath: string, branch: string): PrStatus | undefined
  /** The other PRs of the last answer for this head branch, newest first. */
  getEarlier?(repoPath: string, branch: string): PrStatus[]
  /** Whether gh has answered for this PR once. A failed read isn't an answer. No method: the Board says nothing. */
  prRead?(repoPath: string, n: number): boolean
  /** Whether gh has answered for this head branch once. A list with no PR is an answer. */
  branchRead?(repoPath: string, branch: string): boolean
  /**
   * Fetches the PRs that are due, by number and by head branch. `staging` heads are asked about even
   * after a merge (every plan reuses the branch). A head with no open PR slows to NO_PR_SLOW_MS after
   * NO_PR_ASK_LIMIT asks. `true` when the gh status or
   * any PR's number, state, checks, url, draft flag, or no-review flag changed.
   */
  refresh(repoPath: string, numbers: number[], branches?: string[], staging?: string[]): Promise<boolean>
}

/** The reader the merge routes use: it can also drop a PR, so the next refresh fetches it again. */
export type GhCache = GhReader & {
  /** Drops the PR's entry by number and any branch entry holding that number, final or not. */
  forget(repoPath: string, n: number): void
}

export const AUTH_RECHECK_MS = 60_000
export const PR_CACHE_MS = 30_000
/**
 * How many asks a branch with no open PR gets at PR_CACHE_MS: 2 hours' worth. It counts asks, not
 * time, so a laptop sleep or a gh logout, when nothing is asked, doesn't use it up.
 */
export const NO_PR_ASK_LIMIT = (2 * 60 * 60_000) / PR_CACHE_MS
/** How often a branch is asked about after NO_PR_ASK_LIMIT, in clock time, so a PR opened later still shows. */
export const NO_PR_SLOW_MS = 5 * 60_000
export const GH_TIMEOUT_MS = 10_000
const PR_FIELDS = 'number,state,url,statusCheckRollup,baseRefName,mergedAt,createdAt,isDraft'
/**
 * `title` names a fix run in its header; `body` holds the no-review marker, read into a flag at parse
 * and never kept. Only PRs found by branch need them.
 */
const LIST_FIELDS = `${PR_FIELDS},headRefName,title,body`
/** The text pod's PR template writes for a `/pod:task --no-review` PR; any match in the body counts. */
const NO_REVIEW_MARKER = 'skipped (--no-review)'
/** A branch gh can't read as a flag, with no spaces or shell characters. */
const BRANCH = /^[A-Za-z0-9][\w./-]{0,199}$/

/** Runs `file` directly (no shell) with a 10 s timeout (or `opts.timeoutMs`) and prompts turned off. */
export const createExec =
  (file: string, env: NodeJS.ProcessEnv = process.env): GhExec =>
  (args, cwd, opts) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: opts?.timeoutMs ?? GH_TIMEOUT_MS,
        windowsHide: true,
        shell: false,
        // gh lets CLICOLOR_FORCE beat NO_COLOR, and a colored answer isn't JSON.
        env: { ...safeChildEnv(env), GH_PROMPT_DISABLED: '1', NO_COLOR: '1', CLICOLOR_FORCE: '0' },
      },
      (err, stdout, stderr) => {
        const out = { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }
        if (!err) return resolve({ status: 'ok', ...out })
        const code = (err as NodeJS.ErrnoException).code
        resolve({ status: code === 'ENOENT' ? 'not-found' : 'failed', ...out })
      },
    )
  })

/** The `gh` binary on the env's PATH. */
/**
 * The absolute path of `gh` on the env's PATH, from absolute entries only, never the
 * current or the repo's folder: a cloned repo could hold its own `gh.exe`. On Windows only
 * `gh.com` and `gh.exe` count, as for the bare-name lookup this replaces (a `.cmd` or `.bat`
 * can't run without a shell).
 */
export const ghBin = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined =>
  resolveBin('gh', env, platform, { exts: ['.com', '.exe'] })

/**
 * Runs `gh` with `env`, by the absolute path `ghBin` finds. The path is looked up once and
 * kept; while none is found, each call looks again (so a `gh` installed later is used) and
 * answers `not-found`.
 */
export const createGhExec = (env: NodeJS.ProcessEnv = process.env): GhExec => {
  let exec: GhExec | undefined
  return (args, cwd, opts) => {
    if (!exec) {
      const file = ghBin(env)
      if (!file) return Promise.resolve({ status: 'not-found', stdout: '' })
      exec = createExec(file, env)
    }
    return exec(args, cwd, opts).then((r) => {
      // The kept gh is gone (uninstalled or moved): look it up again next time.
      if (r.status === 'not-found') exec = undefined
      return r
    })
  }
}

/**
 * Runs the `gh` the tool finder found, with its merged env. Both are read at each call, so a
 * Recheck takes effect with no restart. Nothing found answers `not-found`.
 */
export const createFoundGhExec =
  (found: { path(tool: 'gh'): string | undefined; env(): NodeJS.ProcessEnv }): GhExec =>
  (args, cwd, opts) => {
    const file = found.path('gh')
    return file ? createExec(file, found.env())(args, cwd, opts) : Promise.resolve({ status: 'not-found', stdout: '' })
  }

/** Runs `gh`. */
export const defaultGhExec: GhExec = createGhExec()

/** A head-branch entry only: `noPrAsks`, the asks in a row that left it with no open PR, and `earlier`, the other PRs on it. */
type Entry = { value?: PrStatus; earlier?: PrStatus[]; fetchedAt?: number; inflight?: Promise<boolean>; noPrAsks?: number; read?: true }

export function createGhReader(opts: { exec?: GhExec; now?: () => number; ghFound?: () => boolean } = {}): GhCache {
  const exec = opts.exec ?? defaultGhExec
  const now = opts.now ?? Date.now
  let status: GhStatus = 'unknown'
  let authAt: number | undefined
  let authInflight: Promise<boolean> | undefined
  const cache = new Map<string, Entry>()
  /** When a read last saw each PR as a draft. Not in an entry: a PR read by its branch is read by its number later, or the other way round. */
  const drafts = new Map<string, number>()

  const keyOf = (repoPath: string, n: number) => `${n}\u0000${repoPath}`
  const branchKey = (repoPath: string, branch: string) => `branch\u0000${branch}\u0000${repoPath}`

  const safeExec = async (args: string[], cwd: string): Promise<ExecResult> => {
    try {
      return await exec(args, cwd)
    } catch {
      return { status: 'failed', stdout: '' }
    }
  }

  const setStatus = (next: GhStatus) => {
    const changed = next !== status
    status = next
    return changed
  }

  /** Runs `gh auth status` when it's due; returns whether the status changed. */
  const checkAuth = (cwd: string): Promise<boolean> => {
    if (authInflight) return authInflight
    // A Recheck that found gh ends a `missing` status at the next refresh, with no 60 s wait.
    const foundSince = status === 'missing' && opts.ghFound?.() === true
    if (!foundSince && authAt !== undefined && now() - authAt < AUTH_RECHECK_MS) return Promise.resolve(false)
    authInflight = (async () => {
      const r = await safeExec(['auth', 'status'], cwd)
      authAt = now()
      return setStatus(r.status === 'ok' ? 'ok' : r.status === 'not-found' ? 'missing' : 'logged-out')
    })().finally(() => {
      authInflight = undefined
    })
    return authInflight
  }

  /**
   * Runs one gh read for an entry and keeps what `parse` makes of it; `undefined` keeps the last value.
   * `answered`: the output is an answer even with no PR in it. The read mark and the value land together,
   * so a Board never shows a read with its PR still missing.
   */
  const fetchInto = async (
    args: string[],
    repoPath: string,
    entry: Entry,
    parse: (stdout: string, at: number) => PrStatus | undefined,
    answered: (stdout: string) => boolean = () => false,
  ): Promise<boolean> => {
    const askedAt = now()
    const r = await safeExec(args, repoPath)
    const at = now()
    entry.fetchedAt = at
    if (r.status === 'not-found') return setStatus('missing')
    if (r.status !== 'ok') return false
    const next = parse(r.stdout, at)
    if (next || answered(r.stdout)) entry.read = true
    if (!next) return false
    const prev = entry.value
    const pr = keyOf(repoPath, next.number)
    const draftAt = drafts.get(pr)
    // Claude can stop while gh answers, so it counts from the ask.
    if (next.isDraft) drafts.set(pr, Math.max(askedAt, draftAt ?? askedAt))
    else if (next.state === 'open' && draftAt !== undefined) next.draftAt = draftAt
    entry.value = next
    return (
      !prev ||
      prev.number !== next.number ||
      prev.state !== next.state ||
      prev.checks !== next.checks ||
      prev.url !== next.url ||
      prev.isDraft !== next.isDraft ||
      prev.reviewSkipped !== next.reviewSkipped
    )
  }

  /**
   * Fetches an entry when it's due: not final, and not fetched in the last `waitMs`. By number,
   * merged and closed are final. By branch, only merged is: a closed PR can be reopened, or a new PR
   * opened on the same branch, while the run lasts.
   */
  const refreshEntry = (key: string, fetch: (entry: Entry) => Promise<boolean>, isFinal: (pr: PrStatus) => boolean, waitMs: (entry: Entry) => number = () => PR_CACHE_MS): Promise<boolean> => {
    let entry = cache.get(key)
    if (!entry) cache.set(key, (entry = {}))
    if (entry.inflight) return entry.inflight
    if (entry.value && isFinal(entry.value)) return Promise.resolve(false)
    if (entry.fetchedAt !== undefined && now() - entry.fetchedAt < waitMs(entry)) return Promise.resolve(false)
    const e = entry
    e.inflight = fetch(e).finally(() => {
      e.inflight = undefined
    })
    return e.inflight
  }

  const refreshPr = (repoPath: string, n: number) =>
    refreshEntry(
      keyOf(repoPath, n),
      (e) => fetchInto(['pr', 'view', String(n), '--json', PR_FIELDS], repoPath, e, (out, at) => parsePrView(out, n, at)),
      (pr) => pr.state !== 'open',
    )

  /**
   * Counts an ask that left the entry with no open PR, or clears the count on an open one. A failed
   * ask counts too, or a branch gh can never read (a folder with no remote) would cost 30 s asks with
   * no end. Merged on a plan or fix head is final, so only a reused head is asked on and slows.
   */
  const countNoPr = (e: Entry) => {
    e.noPrAsks = e.value?.state === 'open' ? 0 : (e.noPrAsks ?? 0) + 1
  }

  const branchWaitMs = (e: Entry) => ((e.noPrAsks ?? 0) >= NO_PR_ASK_LIMIT ? NO_PR_SLOW_MS : PR_CACHE_MS)

  /** A branch no longer asked about loses its count: when it returns, it starts again at the normal rate. */
  const clearUnasked = (repoPath: string, asked: string[]) => {
    const keys = new Set(asked.map((b) => branchKey(repoPath, b)))
    for (const [key, entry] of cache) {
      if (key.startsWith('branch\u0000') && key.endsWith(`\u0000${repoPath}`) && !keys.has(key)) entry.noPrAsks = 0
    }
  }

  /** `reused`: a branch every plan merges through (staging), so even a merged PR on it is asked about again. */
  const refreshBranch = (repoPath: string, branch: string, reused = false) =>
    refreshEntry(
      branchKey(repoPath, branch),
      async (e) => {
        const changed = await fetchInto(['pr', 'list', '--head', branch, '--state', 'all', '--json', LIST_FIELDS, '--limit', '10'], repoPath, e, (out, at) => {
          const [pr, ...earlier] = parsePrList(out, branch, at)
          if (pr) e.earlier = earlier
          return pr
        }, isList)
        countNoPr(e)
        return changed
      },
      (pr) => !reused && pr.state === 'merged',
      branchWaitMs,
    )

  return {
    status: () => status,
    checkedAt: () => authAt,
    get: (repoPath, n) => cache.get(keyOf(repoPath, n))?.value,
    getBranch: (repoPath, branch) => cache.get(branchKey(repoPath, branch))?.value,
    getEarlier: (repoPath, branch) => cache.get(branchKey(repoPath, branch))?.earlier ?? [],
    prRead: (repoPath, n) => cache.get(keyOf(repoPath, n))?.read === true,
    branchRead: (repoPath, branch) => cache.get(branchKey(repoPath, branch))?.read === true,
    forget(repoPath, n) {
      cache.delete(keyOf(repoPath, n))
      for (const [key, entry] of cache) {
        const pr = entry.value
        if (pr?.number === n && pr.branch !== undefined && key === branchKey(repoPath, pr.branch)) cache.delete(key)
      }
    },
    async refresh(repoPath, numbers, branches = [], staging = []) {
      let changed = await checkAuth(repoPath)
      if (status !== 'ok') return changed
      const wanted = [...new Set(numbers)].filter((n) => Number.isSafeInteger(n) && n > 0)
      const heads = [...new Set(branches)].filter((b) => BRANCH.test(b))
      const reused = [...new Set(staging)].filter((b) => BRANCH.test(b) && !heads.includes(b))
      clearUnasked(repoPath, [...heads, ...reused])
      const results = await Promise.all([
        ...wanted.map((n) => refreshPr(repoPath, n)),
        ...heads.map((b) => refreshBranch(repoPath, b)),
        ...reused.map((b) => refreshBranch(repoPath, b, true)),
      ])
      for (const r of results) changed ||= r
      return changed
    },
  }
}

/** gh's answer to `pr list`, with or without a PR in it. */
function isList(stdout: string): boolean {
  try {
    return Array.isArray(JSON.parse(stdout))
  } catch {
    return false
  }
}

const STATES: Record<string, PrStatus['state']> = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }
// CheckRun conclusions and StatusContext states that mean the check failed.
const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'])

/** Maps `gh pr view --json number,state,url,statusCheckRollup` output; `undefined` when it isn't usable. */
export function parsePrView(stdout: string, n: number, checkedAt: number): PrStatus | undefined {
  let data: unknown
  try {
    data = JSON.parse(stdout)
  } catch {
    return undefined
  }
  return prOf(data, n, checkedAt)
}

function prOf(data: unknown, n: number, checkedAt: number): PrStatus | undefined {
  if (!data || typeof data !== 'object') return undefined
  const d = data as Record<string, unknown>
  const state = typeof d.state === 'string' ? STATES[d.state] : undefined
  if (!state) return undefined
  const pr: PrStatus = { number: n, state, checks: rollupChecks(d.statusCheckRollup), checkedAt }
  if (typeof d.url === 'string' && d.url) pr.url = d.url
  // GitHub keeps the flag on a PR that is closed. It matters only while the PR can still be merged.
  if (state === 'open' && d.isDraft === true) pr.isDraft = true
  if (typeof d.baseRefName === 'string' && d.baseRefName) pr.base = d.baseRefName
  const mergedAt = typeof d.mergedAt === 'string' ? Date.parse(d.mergedAt) : NaN
  if (Number.isFinite(mergedAt)) pr.mergedAt = mergedAt
  const openedAt = typeof d.createdAt === 'string' ? Date.parse(d.createdAt) : NaN
  if (Number.isFinite(openedAt)) pr.openedAt = openedAt
  if (typeof d.title === 'string' && d.title) pr.title = d.title
  return pr
}

/**
 * Maps `gh pr list --head <branch> --json <LIST_FIELDS>` output to the branch's PRs, with `branch` set. The first is
 * the branch's PR: the open one, else the newest. Entries for another head are skipped. Empty when the output
 * isn't a list or holds no usable entry (no PR yet). The body only sets `reviewSkipped`.
 */
export function parsePrList(stdout: string, branch: string, checkedAt: number): PrStatus[] {
  let data: unknown
  try {
    data = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const prs: PrStatus[] = []
  for (const item of data) {
    const d = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (d.headRefName !== branch || typeof d.number !== 'number' || !Number.isSafeInteger(d.number) || d.number < 1) continue
    const pr = prOf(d, d.number, checkedAt)
    if (!pr) continue
    if (typeof d.body === 'string' && d.body.includes(NO_REVIEW_MARKER)) pr.reviewSkipped = true
    prs.push(pr)
  }
  const open = prs.find((p) => p.state === 'open')
  const rest = prs.filter((p) => p !== open).sort((a, b) => b.number - a.number)
  return [...(open ? [open] : []), ...rest].map((p) => ({ ...p, branch }))
}

type Item = Record<string, unknown>

/** ms since epoch. NaN for no usable time, such as gh's zero time `0001-01-01T00:00:00Z`. */
const timeOf = (v: unknown): number => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN
  return ms > 0 ? ms : NaN
}
/** One that waits for a runner has no start yet, and is newer than any that has one. */
const startOf = (c: Item): number => {
  const ms = timeOf(c.startedAt)
  if (!Number.isNaN(ms)) return ms
  return c.status === 'COMPLETED' ? timeOf(c.completedAt) : Number.POSITIVE_INFINITY
}

/**
 * A cancelled check that a later run of the same name and workflow replaced. GitHub keeps both on the commit, such as
 * after ready, draft, ready. A failure always counts, also when a later run passed: `gh pr view` doesn't give the event,
 * so a failed push run looks the same as an older run of the PR. A later run that was skipped tested nothing, so it
 * replaces nothing. Nor does one with a name or a time missing.
 */
const isReplaced = (c: Item, all: readonly Item[]): boolean =>
  c.conclusion === 'CANCELLED' &&
  typeof c.name === 'string' &&
  typeof c.workflowName === 'string' &&
  all.some((d) => d.name === c.name && d.workflowName === c.workflowName && d.conclusion !== 'SKIPPED' && startOf(d) > startOf(c))

/** The checks of a `statusCheckRollup`, without the cancelled ones that a later run replaced: any failed → fail, any not done → pending, none or all skipped → none, else pass. */
export function rollupChecks(rollup: unknown): PrStatus['checks'] {
  if (!Array.isArray(rollup) || rollup.length === 0) return 'none'
  let pending = false
  let isSkipped = true
  const items = rollup.map((item) => (item && typeof item === 'object' ? item : {}) as Item)
  for (const c of items) {
    if (isReplaced(c, items)) continue
    if (c.__typename === 'StatusContext' || (c.status === undefined && typeof c.state === 'string')) {
      const s = String(c.state)
      if (FAILED.has(s)) return 'fail'
      if (s !== 'SUCCESS') pending = true
      isSkipped = false
    } else if (c.status !== 'COMPLETED') {
      pending = true
    } else if (FAILED.has(String(c.conclusion))) {
      return 'fail'
    } else if (c.conclusion !== 'SKIPPED') {
      isSkipped = false
    }
  }
  return pending ? 'pending' : isSkipped ? 'none' : 'pass'
}
