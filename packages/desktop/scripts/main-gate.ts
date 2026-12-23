// The rule of a release: a pushed tag publishes only from a commit that is on main and whose pod-ci run there succeeded.
// `release-gate.ts` runs it, as the first job of release.yml, before the long builds. A dry run creates no release, so it
// goes on from any branch. That job installs no packages, so import nothing but Node's own modules here.

/** The fields read of a run in GitHub's "List workflow runs" answer. */
export type CiRun = {
  id: number
  event: string
  head_branch: string | null
  head_sha: string
  status: string | null
  conclusion: string | null
  /** The start of the run's last attempt. A rerun keeps the ID and gets a new start. */
  run_started_at: string
}

const short = (sha: string) => sha.slice(0, 7)

/**
 * Throws unless the pod-ci run of this commit on main succeeded, and says what to do. With several runs, the one that
 * started last decides, so a green run doesn't hide a later red one.
 */
export function checkMainRuns(runs: CiRun[], sha: string): void {
  const [last] = runs
    .filter((r) => r.event === 'push' && r.head_branch === 'main' && r.head_sha === sha)
    .sort((a, b) => Date.parse(b.run_started_at) - Date.parse(a.run_started_at))
  if (last === undefined) {
    throw new Error(`there is no pod-ci run on main for ${short(sha)}. If you merged it just now, wait for its run. Only the last commit of a push to main gets a run, so otherwise tag that commit, such as the merge commit.`)
  }
  if (last.status !== 'completed') throw new Error(`pod-ci run ${last.id} for ${short(sha)} is not done (${last.status}). Wait for it: gh run watch ${last.id}`)
  if (last.conclusion === 'success') return
  if (last.conclusion === 'cancelled') {
    throw new Error(`pod-ci run ${last.id} for ${short(sha)} was cancelled, as a newer push to main does. When no other pod-ci run on main is going (a rerun cancels it), run it again: gh run rerun ${last.id}`)
  }
  throw new Error(`pod-ci run ${last.id} ended as ${last.conclusion} on ${short(sha)}. Fix main, delete this tag, and tag the fixed commit. If only a flaky test failed: gh run rerun ${last.id} --failed`)
}

/** Answers what it checked. Throws when the release must stop, also when GitHub's answer can't be read. */
export async function checkRelease(env: Record<string, string | undefined>): Promise<string> {
  const event = env.GITHUB_EVENT_NAME
  if (event === 'workflow_dispatch') return 'a dry run creates no release, so its commit needs no pod-ci run'
  if (event !== 'push') throw new Error(`release.yml runs on a tag push or a manual run, not on the event ${JSON.stringify(event)}`)
  const { GITHUB_API_URL: api, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = env
  if (!api || !repo || !sha) throw new Error('GITHUB_API_URL, GITHUB_REPOSITORY, or GITHUB_SHA is missing')

  /** The answer's body; undefined for a 404. */
  const get = async (path: string): Promise<Record<string, unknown> | undefined> => {
    try {
      const res = await fetch(`${api}/repos/${repo}/${path}`, {
        headers: { Accept: 'application/vnd.github+json', ...(env.GH_TOKEN ? { Authorization: `Bearer ${env.GH_TOKEN}` } : {}) },
        signal: AbortSignal.timeout(30_000),
      })
      if (res.status === 404) return undefined
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as Record<string, unknown>
    } catch (err) {
      throw new Error(`can't read GitHub (${path}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // `ahead` and `identical` say how main stands to the commit: main holds it. A commit with no shared history is a 404.
  const compare = await get(`compare/${sha}...main?per_page=1`)
  if (compare?.status !== 'ahead' && compare?.status !== 'identical') throw new Error(`${short(sha)} is not on main. Delete this tag, merge the commit into main, and tag the merge commit.`)
  const answer = await get(`actions/workflows/pod-ci.yml/runs?head_sha=${sha}&event=push&branch=main&per_page=100`)
  if (!Array.isArray(answer?.workflow_runs)) throw new Error(`can't read GitHub: no list of pod-ci runs`)
  checkMainRuns(answer.workflow_runs as CiRun[], sha)
  return `${short(sha)} is on main and its pod-ci run succeeded`
}
