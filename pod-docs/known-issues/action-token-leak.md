# Any program on the PC can read the action token

Severity: high
Status: fixed for the desktop app in PR https://github.com/alvionlabs/openaflow/pull/179 · open for a plain `pnpm start` in a browser · found 2026-11-03 · review of the Windows app

**Who it affects:** desktop app users on a PC with more than one Windows user, or with a limited (for example, sandboxed) program running as them. Web pages are not affected: the Host and Origin checks block them.

**What you see:** nothing. Another program reads the token and uses OpenAFlow's actions without any sign in the app.

**How to reproduce:** not demonstrated. From the code, the steps would be:
1. Start the desktop app.
2. From another program, request `GET http://127.0.0.1:<port>/` and read the `openaflow-token` meta tag in the HTML.
3. Send `POST /api/actions/tool-path` with that token in the header and a new path for `claude`.
4. Start a session in the app: it runs the new path, with your rights.

**Cause:** confirmed in code. `packages/server/src/http/web-app.ts` puts the token in the page (`injectTokenMeta`), and `GET /` serves it to any caller. 127.0.0.1 is shared by every user on the PC. Also, `/api/board`, `/api/events`, and `/api/agents/:repoId/:agentId/timeline` need no token at all (`packages/server/src/http/app.ts`), so the board and agent transcripts are readable without one.

**Workaround:** don't run OpenAFlow on a PC that other people use.

**Fix idea:** in the desktop app, `GET /` serves no token. The server gives the token to Electron main over their private link, and the preload adds it to every request, so the page's JavaScript never holds it. Every read needs the token too. Full write-up with diagrams: [action-token-leak.html](action-token-leak.html).

**Evidence:** traced in code only. Not run against the app.

**Fixed:** PR https://github.com/alvionlabs/openaflow/pull/179. In the desktop app, `GET /` holds no token, the server sends it to Electron main over their private link, and the preload adds it to every request; every read needs it (`/api/health` stays open). A plain `pnpm start` (no parent link) and `pnpm dev` keep the old behavior for the browser test bench.
