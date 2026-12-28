// All the server's wiring, for both modes. Dev keeps its two ports and its token file. Production
// serves the web app on one port and keeps the token in memory. The table is in
// .openaflow/workflows/claude-pod/state/feature-details/server.md.

import { mkdir } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { podWork, repoPathKey } from '@openaflow/model'
import { createActionLog } from './board/action-log.ts'
import { createArchiveActions, createArchiveRead } from './http/routes/archive-routes.ts'
import { createActionRoutes } from './http/routes/action-routes.ts'
import { createAnswerRoutes } from './http/routes/answer-routes.ts'
import { createTimelineSource } from './board/agent-timeline.ts'
import { createApp } from './http/app.ts'
import { createAutoContinue } from './auto-continue/auto-continue.ts'
import { createAutoContinueStore } from './auto-continue/auto-continue-store.ts'
import { createBoardService } from './board/board-service.ts'
import { portsDir } from './board/claims.ts'
import { resolveBin } from './tools/bin-path.ts'
import { claudeBin } from './sessions/claude-runner.ts'
import { CHANNELS, readServerArgs, type Channel } from './settings/channel.ts'
import { configPath, envValue, listenConfig, liveConfigDir, oldConfigDir, portFromEnv, type Env } from './settings/config.ts'
import { moveOldConfig } from './settings/config-move.ts'
import { createFoundGhExec, createGhReader, defaultGhExec } from './github/gh.ts'
import { openWithFallback, wantedPort } from './http/listen.ts'
import { blocksSideload, managedSettingsPath } from './settings/managed-settings.ts'
import { createRemoveRepoRoutes } from './http/routes/remove-repo-routes.ts'
import { createRenameRunRoutes } from './http/routes/rename-run-routes.ts'
import { createForgetRunRoutes } from './http/routes/forget-run-routes.ts'
import { addRepo, removeRepo } from './repos/repos-config.ts'
import { createResumeRoutes } from './http/routes/resume-routes.ts'
import { scopeProbe, type ScopeProbe } from './sessions/run-wrapper.ts'
import { createIdleCheck } from './sessions/session-activity.ts'
import { createRestCheck } from './sessions/session-rest.ts'
import { createOwnerFile } from './auto-continue/owner-file.ts'
import { folderUser, markFolder } from './auto-continue/folder-mark.ts'
import { createStopPath, guardOutput, linkParent, type ParentChannel } from './lifecycle/parent-link.ts'
import { createRunArchive } from './runs/run-archive.ts'
import { createRunKeeper } from './runs/run-keeper.ts'
import { openRunStore } from './runs/run-store.ts'
import { createScreenRoutes } from './http/routes/screen-routes.ts'
import { createSendRoutes } from './http/routes/send-routes.ts'
import { createSendPath } from './sessions/send-path.ts'
import { createQuitStates, createSessionCheck } from './sessions/session-check.ts'
import { createSessionRoutes } from './http/routes/session-routes.ts'
import { createSettingsActions, createSettingsRead, type SettingsRouteDeps } from './http/routes/settings-routes.ts'
import { createSettingsStore } from './settings/settings-store.ts'
import { createSetupRoutes } from './http/routes/setup-routes.ts'
import { createHookReader, createSessionStore, followChannel, reconcileSessions, type StoredSession } from './sessions/session-store.ts'
import { createTitleReader } from './sessions/session-title.ts'
import { createSessionToken, writeSessionToken } from './http/session-token.ts'
import { createResponseTracker, createShutdown, createWorkTracker } from './lifecycle/shutdown.ts'
import { createTerminalChannel } from './sessions/terminal-channel.ts'
import { createToolFinder } from './tools/tool-finder.ts'
import { claudeDir, transcriptDays } from './board/transcript-files.ts'
import { createBoardWatcher } from './board/watcher.ts'
import { createViewLinks } from './http/view-links.ts'
import { createWebApp } from './http/web-app.ts'
import { createWorkflowResolver } from './repos/workflow-resolver.ts'

const HOSTNAME = '127.0.0.1'

/**
 * preferredPort defaults to the version's own port; tests pass their own. `tokenToParent`: a parent holds the private link (the
 * desktop's main process), so the token goes to it in the ready message, never into the page, and every read needs it.
 */
export type Production = { webDir: string; preferredPort?: number; tokenToParent?: boolean }
/** `token` only with `tokenToParent`: for the ready message, and never for a log. */
export type Started = { port: number; stop(): void; token?: string }

/** Dev: the API port, no fallback, and the web port is also let in. Production: the port plan, and only the bound port is let in. */
function portPlan(env: Env, channel: Channel, production: Production | undefined) {
  if (production) return { want: wantedPort(env, channel, production.preferredPort), extraPorts: [] as number[] }
  const want = { port: listenConfig(env).port, fallback: false }
  return { want, extraPorts: [portFromEnv(env, 'OPENAFLOW_WEB_PORT', 3001)] }
}

/**
 * The config folder for this start. First the one-time copy of the old folder, before anything writes there. If the
 * copy fails, the new folder stays uncreated, so `liveConfigDir` picks the old folder: this start keeps the human's
 * real data, and the next start tries the copy again.
 */
async function pickConfigDir(env: Env, platform: NodeJS.Platform, channel: Channel): Promise<string> {
  const home = homedir()
  await moveOldConfig({ from: oldConfigDir(env, platform, home, channel), to: dirname(configPath(env, platform, home, channel)), inUseBy: folderUser })
  return liveConfigDir(env, platform, home, channel)
}

/**
 * `terminals`: the parent channel to the desktop's main process (`linkParent`'s), which relays to the terminal host.
 * With none, the session routes answer `409 no terminal host` and `sessions.json` is only read.
 * `channel`: which version of the app this server belongs to. It picks the folders and the default port.
 * `build`: a Nightly's build line, for the settings page.
 * `managedSettings`: Claude Code's managed settings file. Left out: the platform's own (`managedSettingsPath`).
 */
export async function startServer(
  env: Env,
  o: { channel: Channel; build?: string | undefined; production?: Production; exit?: (code: number) => void; terminals?: ParentChannel | undefined; managedSettings?: string },
): Promise<Started> {
  const platform = process.platform
  const { channel, production } = o
  const { want, extraPorts } = portPlan(env, channel, production)
  const others = {
    portsDir: portsDir(env, tmpdir(), channel),
    claudeDir: claudeDir(env, homedir()),
    transcriptDays: transcriptDays(env),
    claudeBin: claudeBin(env),
  }
  const configDir = await pickConfigDir(env, platform, channel)
  const configFile = join(configDir, 'config.json')
  const settings = { configFile, ...others }

  // A fresh token each launch. Dev writes it before anything listens: no token file, no API.
  // Production keeps it in memory, so a dev page on the same config folder keeps working. With a parent link, the
  // page never holds it: the desktop's preload adds it to each request.
  const token = createSessionToken()
  const tokenToParent = production?.tokenToParent === true
  let web: Hono | undefined
  if (production) {
    web = await createWebApp({ dir: production.webDir, token: tokenToParent ? undefined : token })
    try {
      await mkdir(configDir, { recursive: true })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      throw new Error(`could not create the config folder ${configDir}${code ? ` (${code})` : ''}`)
    }
  } else {
    await writeSessionToken(configDir, token)
  }

  // The folder is there now. Marked before the slow steps, so another start never copies it under this server.
  const unmark = markFolder(configDir)

  // The action log sits next to the token: `<config dir>/actions.jsonl`, read once here.
  const log = createActionLog({ file: join(configDir, 'actions.jsonl'), now: Date.now })
  // The auto-continue toggles sit there too.
  const store = createAutoContinueStore({ file: join(configDir, 'auto-continue.json') })
  // Production finds its tools with no terminal, and reads them at each call, so a Recheck needs no restart.
  // Dev stays on its PATH lookups.
  const tools = production ? createToolFinder({ env, platform, settingsFile: join(configDir, 'tool-paths.json') }) : undefined
  const ghExec = tools ? createFoundGhExec(tools) : defaultGhExec
  const gh = createGhReader({ exec: ghExec, ...(tools ? { ghFound: () => tools.path('gh') !== undefined } : {}) })
  // The hosted sessions: written only with a terminal channel, and every change of theirs rebuilds the Board.
  const terminals = o.terminals ? createTerminalChannel({ link: o.terminals, log: (line) => console.log(line) }) : undefined
  const writable = terminals !== undefined
  // The saved runs: like the sessions, written only with a terminal channel. The store opens in any case, or says it can't.
  const runStore = await openRunStore({ configDir, writable, log: (line) => console.log(line) })
  const runs = createRunKeeper({ store: runStore, writable, platform, claudeDir: settings.claudeDir, titles: createTitleReader(), work: podWork, autoOff: (repo, ref) => store.set(repoPathKey(repo), ref, false) })
  const sessions = createSessionStore({ file: join(configDir, 'sessions.json'), writable, now: Date.now, log: (line) => console.log(line), follower: runs })
  if (terminals) followChannel(sessions, terminals)
  // Main keeps the newest labels for its quit dialog: sent at the first build, then when they change.
  const hosted = { list: sessions.list, hooks: createHookReader(join(configDir, 'hooks')), ...(terminals ? { labels: terminals.labels } : {}) }
  // The env a session starts from: the tool finder's in production, read at each start.
  const sessionEnv = () => (tools ? tools.env() : env)
  // The scope probe runs once per start, and only with a terminal channel; set once the tools are checked.
  let probe: (() => Promise<ScopeProbe>) | undefined
  // The settings file, read at each use by every mode; the session routes read it at each start.
  const settingsStore = createSettingsStore({ file: join(configDir, 'settings.json'), log: (line) => console.log(line) })
  const pluginDir = envValue(env, 'OPENAFLOW_HOOKS_PLUGIN')
  // The bundled workflow plugin: one resolver for the Board, the session routes, the settings preview, and setup.
  const workflows = createWorkflowResolver({ root: envValue(env, 'OPENAFLOW_WORKFLOWS_DIR') })
  const managedSettings = o.managedSettings ?? managedSettingsPath(platform)
  const settingsDeps = (): SettingsRouteDeps => ({
    app: { name: CHANNELS[channel].name, build: o.build },
    store: settingsStore,
    platform,
    ...(probe ? { probe } : {}),
    // The claude a new session would start: the tool finder's in production, else the PATH lookup's.
    claude: () => (tools ? tools.path('claude') : resolveBin(settings.claudeBin, env, platform)),
    pluginDir,
    workflowDir: () => workflows.bundled()?.dir,
  })
  const service = createBoardService({
    ...settings,
    platform,
    gh,
    actions: log.recent,
    autoContinue: () => (sendPath ?? { toggles: store.list }).toggles(),
    blockedOf: (path, run) => auto.blockedOf(path, run),
    sendTroubles: async () => (await sendPath?.troubles()) ?? [],
    hosted,
    workflow: () => workflows.bundled(),
    sideload: () => blocksSideload(managedSettings),
    runs,
  })
  const watcher = createBoardWatcher({ service, ...settings, poll: env.OPENAFLOW_POLL === '1' })

  const activity = { claudeDir: settings.claudeDir, now: Date.now }
  const boardNow = { board: () => watcher.board(), rebuild: () => watcher.rebuild() }
  sessions.onChange(() => void watcher.rebuild())
  // The send route and the automatic check share the one send path. Only a terminal channel can type.
  const sessionFacts = { sessions: sessions.list, hooks: hosted.hooks, idle: createIdleCheck(activity), rested: createRestCheck(activity), now: Date.now }
  const sendPath = terminals ? createSendPath({ ...boardNow, ...sessionFacts, terminals, log, store }) : undefined
  // The quit and the Archive ask the same: can this session end with nothing lost?
  const sessionEnds = terminals && sendPath ? { ...createSessionCheck({ ...sessionFacts, terminals, send: sendPath }), end: terminals.end } : undefined
  const archive = createRunArchive({ runs, board: boardNow.board, sessions: sessions.list, hooks: hosted.hooks, now: Date.now, ...(sessionEnds ? { terminals: sessionEnds } : {}) })
  const owner = createOwnerFile({ dir: configDir })
  const auto = createAutoContinue({ ...boardNow, subscribe: (fn) => watcher.subscribe(fn), send: sendPath, owner: owner.check })

  // Every action is counted while it runs, so Ctrl+C can wait for it.
  const work = createWorkTracker()
  const responses = createResponseTracker()
  // One map of view ids per start, outside the app: a restart ends every id.
  const views = createViewLinks()

  const buildApp = (port: number) =>
    createApp({
      ports: [port, ...extraPorts],
      token,
      guardReads: tokenToParent,
      source: watcher,
      web,
      tools,
      screens: createScreenRoutes({ store: sessions, configDir }),
      settings: createSettingsRead(settingsDeps()),
      archive: createArchiveRead({ archive }),
      views,
      addRepo: (p) => addRepo(configFile, p, platform),
      timeline: createTimelineSource({ board: () => watcher.board(), ...settings, now: Date.now }).timeline,
      actions: new Hono()
        .use('*', work.track)
        .route(
          '/',
          createActionRoutes({
            board: () => watcher.board(),
            gh,
            exec: ghExec,
            refreshGh: (board) => service.refreshGh(board),
            rebuild: () => watcher.rebuild(),
            log,
          }),
        )
        .route('/', createAnswerRoutes({ board: () => watcher.board(), rebuild: () => watcher.rebuild(), log }))
        .route('/', createSettingsActions(settingsDeps()))
        .route('/', createResumeRoutes({ ...boardNow, store }))
        .route('/', createRenameRunRoutes({ ...boardNow, runs, writable }))
        .route('/', createArchiveActions({ archive, runs, writable, rebuild: boardNow.rebuild, log }))
        .route('/', createSendRoutes({ board: () => watcher.board(), send: sendPath, now: Date.now }))
        .route(
          '/',
          createRemoveRepoRoutes({
            board: () => watcher.board(),
            removeRepo: (p) => removeRepo(configFile, p, platform),
            rebuild: () => watcher.rebuild(),
            forgetToggles: store.forgetPath,
            log,
          }),
        )
        .route(
          '/',
          createSessionRoutes({
            board: () => watcher.board(),
            rebuild: () => watcher.rebuild(),
            log,
            store: sessions,
            runs,
            terminals,
            claude: () => tools?.path('claude'),
            pluginDir,
            workflows,
            configDir,
            hooks: hosted.hooks,
            claudeDir: settings.claudeDir,
            ...(probe ? { probe } : {}),
            settings: settingsStore,
            env: sessionEnv,
            platform,
            now: Date.now,
          }),
        )
        .route(
          '/',
          createSetupRoutes({ board: () => watcher.board(), configFile, rebuild: () => watcher.rebuild(), log, workflows, platform }),
        )
        .route(
          '/',
          createForgetRunRoutes({
            board: () => watcher.board(),
            portsDir: settings.portsDir,
            platform,
            now: Date.now,
            rebuild: () => watcher.rebuild(),
            log,
          }),
        ),
    })

  /**
   * Binds a port. The app is built in the listening callback, before any connection can arrive,
   * because its guards need the port that was really bound: port 0 has no number until then.
   */
  const open = (port: number) =>
    new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve, reject) => {
      let app: Hono | undefined
      const server = serve(
        { fetch: (req, e) => (app ? app.fetch(req, e) : new Response(null, { status: 503 })), hostname: HOSTNAME, port },
        (info) => {
          server.off('error', reject)
          app = buildApp(info.port)
          resolve({ server, port: info.port })
        },
      )
      server.on('request', responses.track)
      server.once('error', reject)
    })

  let bound: Awaited<ReturnType<typeof open>>
  try {
    // Before the watcher: its first Board already asks gh.
    await tools?.check()
    if (terminals) {
      // Started now: it can take seconds, and the first New session or Resume waits for its answer.
      probe = scopeProbe({ env: sessionEnv(), platform, log: (line) => console.log(line) })
      void probe()
    }
    await watcher.start()
    // After the first Board: until then main gets no answer, and asks the user about every session.
    if (terminals && sessionEnds) terminals.onQuitAsk(createQuitStates({ ...boardNow, ...sessionFacts, check: sessionEnds.check }))
    bound = await openWithFallback(want, open)
  } catch (err) {
    await watcher.close().catch(() => {})
    await runs.close().catch(() => {})
    unmark()
    throw err
  }

  if (bound.port !== want.port) console.log(`openaflow: port ${want.port} is busy; using ${bound.port} for this launch`)
  console.log(`openaflow API listening on http://${HOSTNAME}:${bound.port}`)
  console.log(`openaflow config: ${configFile}`)

  // After the bind: a server that can't start holds no file and sends no `continue` to anyone's run.
  // Only a server that can type takes the file: one with no terminal host would keep the desktop's from sending.
  // A second one that can type stays off until it restarts, also after the first exits.
  if (sendPath && owner.take()) auto.start()
  else auto.standDown()
  // After the bind, never awaited: main forks the terminal host only after this server's first ready.
  // Then main ends whatever the sessions it set to `stopped · app closed` left, with each one's scope stop.
  if (terminals) void reconcileSessions(sessions, { list: () => terminals.list() }).then((closed) => sweep(terminals, closed, sessions.list()))

  if (writable) archive.start()

  const release = () => {
    owner.release()
    unmark()
  }
  // The run store closes last, after the drain and the watcher: a running action or a Board can still use it.
  const reading = { close: () => watcher.close().finally(() => runs.close()) }
  // A quit ends the sessions itself. Nothing here starts another end, or reads the store once it closes.
  const sending = {
    stop() {
      sendPath?.stop()
      archive.stop()
    },
  }
  // The terminal channel stays open through the drain: a start in flight still gets its answer, or its 30 s limit.
  const stop = createShutdown({ auto, send: sending, server: bound.server, work, responses, watcher: reading, release, exit: o.exit ?? ((code) => process.exit(code)) })
  return { port: bound.port, stop, ...(tokenToParent ? { token } : {}) }
}

/**
 * One `sweep` naming each closed session with the stop its start used, as its record keeps it; none for a record
 * without one, whatever the settings are now. No closed session: no message.
 */
function sweep(terminals: { sweep(s: { id: string; stop?: string[] }[]): void }, closed: string[], records: readonly StoredSession[]): void {
  if (closed.length === 0) return
  terminals.sweep(
    closed.map((id) => {
      const stop = records.find((r) => r.marker === id)?.stop
      return stop ? { id, stop } : { id }
    }),
  )
}

/**
 * Calls startServer. On a rejection, prints `openaflow: <message>` and exits 1. Connects SIGINT and
 * SIGTERM to `stop`. Production also takes a parent's stop message and watches for the parent to go,
 * from before the start. Dev does neither, so it reads no channel and no parent's process ID.
 * `argv`: the process's own arguments, which say the app's version. None: a run from the project folder.
 */
export async function runMain(o: { production?: Production; argv?: readonly string[] } = {}): Promise<void> {
  try {
    const { channel, build } = readServerArgs(o.argv ?? [])
    const stops = createStopPath()
    let link: ReturnType<typeof linkParent> | undefined
    if (o.production) {
      guardOutput(process.stdout)
      guardOutput(process.stderr)
      link = linkParent({ env: process.env, stops })
    }
    // A parent on the link takes the token, so the page never holds it (the desktop app). A plain `pnpm start` has none.
    const production = o.production && link?.linked ? { ...o.production, tokenToParent: true } : o.production
    const { port, stop, token } = await startServer(process.env, { channel, build, ...(production ? { production } : {}), terminals: link?.terminals })
    // Ready first: a stop that waited for the start then exits after it.
    link?.ready(port, token)
    stops.attach(stop)
    process.on('SIGINT', stops.signal)
    process.on('SIGTERM', stops.signal)
  } catch (err) {
    console.error(`openaflow: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
