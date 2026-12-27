# Develop OpenAFlow

The browser version of the board is for development. You and the agents run it
to see and check the UI. Users run the desktop app; see [Get started](../README.md#get-started).

## Requirements

- Node.js 22.13 or later. Versions 23.0 to 23.3 don't work: they have SQLite,
  which stores the runs, only behind a flag.
- pnpm. The version is pinned in `package.json` (`packageManager`). If you
  don't have pnpm, run `corepack enable pnpm`.

## Install dependencies

```sh
pnpm install
```

## Run the browser version

```sh
pnpm dev
```

This starts both servers on `127.0.0.1` only:

- API server: `http://127.0.0.1:3000` (health check at `/api/health`).
- Web app: `http://127.0.0.1:3001`. It proxies `/api` to the API server.

To use other ports, set `OPENAFLOW_API_PORT` and `OPENAFLOW_WEB_PORT`:

```sh
# macOS, Linux, Git Bash
OPENAFLOW_API_PORT=3010 OPENAFLOW_WEB_PORT=3011 pnpm dev
```

```powershell
# PowerShell
$env:OPENAFLOW_API_PORT = '3010'; $env:OPENAFLOW_WEB_PORT = '3011'; pnpm dev
```

A port must be an integer from 1 to 65535, or the server stops with an error
that names the variable.

### Run the production build

```sh
pnpm build
pnpm start
```

This serves the web app and the API on one port, on `127.0.0.1` only:
`http://127.0.0.1:47802`. If that port is busy, the server takes a free one for
this launch and logs it. The log line `openaflow API listening on
http://127.0.0.1:<port>` shows the port in use. With no build, `pnpm start`
fails with Node's own error.

To use one fixed port, set `OPENAFLOW_API_PORT`. If that port is busy, the server
stops with an error. `OPENAFLOW_WEB_PORT` has no effect in production.

The build is in `packages/server/dist/app`: `server.mjs`, with every dependency
inside, and `web/`. You can move that folder anywhere and run `node server.mjs`.

The server reads its options from `OPENAFLOW_*` environment variables. The list, with defaults, is in [`.openaflow/workflows/claude-pod/state/feature-details/server.md`](../.openaflow/workflows/claude-pod/state/feature-details/server.md). A run from source is OpenAFlow Dev: it has its own config folder, `openaflow-server-dev`, and never opens the data of an installed OpenAFlow. For a test with empty data, set `OPENAFLOW_CONFIG_DIR`, `OPENAFLOW_PORTS_DIR`, and `OPENAFLOW_CLAUDE_DIR` to temp folders.

## Run the desktop app

```sh
pnpm desktop:dev
```

This builds everything and starts OpenAFlow Dev.

To package OpenAFlow Nightly, the version for daily work:

```sh
pnpm package --channel=nightly
```

The file is in `packages/desktop/release/nightly`. Dev, Nightly, and an installed OpenAFlow can run at the same time. Each has its own data.

## Verify

```sh
pnpm verify
```

This runs `pnpm lint`, `pnpm typecheck`, the workflow build, `pnpm test`
(Vitest), and `pnpm build`. CI runs the same command on Windows and Linux;
macOS isn't checked.

## Layout

- `packages/model`: pod docs parsers and the run model. Pure functions, no I/O.
- `packages/server`: Hono API server: finds repos, watches their files, and serves the board.
- `packages/web`: React and Vite web app: the interface the desktop app shows.
- `packages/desktop`: Electron shell: window, tray, toasts, installer, and updates.
- `packages/pty-host`: the terminal host, which runs the Claude Code sessions.
- `packages/hooks-plugin`: the Claude Code plugin that reports a session's events.
- `packages/workflow`: fetches the pinned claude-pod release and builds the workflow plugin the app ships.

## License

[MIT](../LICENSE).
