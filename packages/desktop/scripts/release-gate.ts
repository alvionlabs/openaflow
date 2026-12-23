// `node packages/desktop/scripts/release-gate.ts`: release.yml's first job. It reads GitHub's own env and GH_TOKEN, and
// changes nothing. The rule is in main-gate.ts. To try it by hand on a public repo, set GITHUB_API_URL, GITHUB_REPOSITORY,
// GITHUB_SHA, and GITHUB_EVENT_NAME=push, with no token.

import { checkRelease } from './main-gate.ts'

try {
  console.log(`openaflow: ${await checkRelease(process.env)}`)
} catch (err) {
  console.error(`release stopped: ${err instanceof Error ? err.message : String(err)}`)
  console.error(`If the tag stays on this commit, start this release again once that is done: gh run rerun ${process.env.GITHUB_RUN_ID ?? '<release run id>'}`)
  process.exitCode = 1
}
