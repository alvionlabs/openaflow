// What the app keeps of a run that ended, and what the Archive page shows of it. Plain data, so it can be saved as JSON.
// Types only. Nothing here knows any way of working: test/general-steps.test.ts checks it.

import type { CardFlow } from './steps.ts'

export type RunPr = { number: number; url?: string }

/** What the app keeps of a run that ended. `prs`: all its PRs, when it has more than one. `about`: what kind of work it was. `left`: what was left behind, in plain words. */
export type RunRecord = { name: string; about: string; flow?: CardFlow; pr?: RunPr; prs?: RunPr[]; left: string[] }

/**
 * One row of the Archive. `repo`: the repo's name. `was`: the ids of the runs that were folded into it. `by`: the run
 * finished, or the user archived it by hand. `isNew`: it finished, and the user hasn't seen it in the Archive yet. `canRestore`: the user
 * archived it by hand before it finished, so it can go back to the sidebar. `openSessions`: the markers of its sessions that
 * are still open and in no live run, so the page of the repo has them.
 */
export type ArchivedRun = { id: string; was?: string[]; repo: string; name: string; about: string; endedAt: number; by: 'finish' | 'user'; pr?: RunPr; prs?: RunPr[]; isNew?: true; canRestore?: true; openSessions?: string[] }

/** One archived run. `session`: the marker whose last screen shows. */
export type ArchivedPage = ArchivedRun & Pick<RunRecord, 'flow' | 'left'> & { startedAt: number; session?: string }
