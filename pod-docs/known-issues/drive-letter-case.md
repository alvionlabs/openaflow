# A drive letter's case splits one repo in a case-sensitive folder

Severity: low
Status: fixed · found 2026-12-11 · PR #188 code review · fixed 2026-12-12 in task small-fixes (this branch)

**Who it affects:** only repos in a Windows folder made case-sensitive (`fsutil file setCaseSensitiveInfo <folder> enable`, or a folder made from WSL). There the case probe says the folder doesn't ignore case (`ignoresCase` false). Every other Windows folder ignores case, so it is not affected.

**What you see:**
- A session in the repo shows as unproven: its `cwd` doesn't read as inside the repo, so the run offers no send.
- Add repo takes the same folder a second time when the two paths differ only in the drive letter's case (`e:\x\repo` and `E:\x\repo`), and the board shows two entries with two ids.

**How to reproduce:**
1. Make a folder case-sensitive: `fsutil file setCaseSensitiveInfo E:\x\repo enable`.
2. Add the repo as `E:\x\repo`, then add it again as `e:\x\repo`. The second add answers 201, not `409 already registered`.
3. Without a case-sensitive folder, the same rule shows in the helpers: `sameRepoPath('e:/x/repo', 'E:/x/repo', 'win32', false)` and `isInsideRepo('e:/x/repo/sub', 'E:/x/repo', 'win32', false)` return `false`, and `repoId` gives `e--x-repo` and `E--x-repo`. The three `test.fails` tests in `packages/server/src/repos/repo-paths.test.ts` (`drive letter case on a case-sensitive folder`) pin this.

**Cause:** `normalizeRepoPath` in `packages/server/src/repos/repo-paths.ts` is `path.win32.resolve`, which keeps the drive letter's case. With `ignoresCase` false, `sameRepoPath`, `isInsideRepo`, and `repoId` compare the text exactly, so `e:` and `E:` differ. A drive letter ignores case on every Windows file system, even inside a case-sensitive folder.

**Workaround (before the fix):** type the drive letter in upper case when you add a repo. A `cwd` that a tool writes in lower case can't be worked around.

**Fix:** `normalizeRepoPath` upper-cases the drive letter on win32, whatever the case rule. The three tests are plain tests now.

**Saved toggles:** `repoPathKey` keeps the drive letter in upper case too, and the auto-continue store upper-cases the drive of every saved toggle when it loads; the next save writes it so. A toggle saved as `e:\…` stays on, in a caseless folder and in a case-sensitive one.

**Side effect, once:** a repo in a case-sensitive folder whose stored path has a lower-case drive letter gets a new board id (`E--…` in place of `e--…`), so an open link to the old id opens the first run. Caseless folders, so every default Windows folder, keep their id: it was lower-cased already.

**Evidence:** found in the PR #188 code review. The helper calls above were run on this machine. No case-sensitive folder was made for the full repro in steps 1 and 2.
