// Where the server bundle is, and the env it starts with.

import { join } from 'node:path'
import { hooksPluginDir, workflowsRoot, type Place } from '../terminal/pty-host-launch.ts'

const PARENT_PID = 'OPENAFLOW_PARENT_PID'
/** `1` tells the server it has the terminal channel on its parent port (.openaflow/workflows/claude-pod/state/sprints/archive/terminal-tab.md §2). */
const TERMINALS = 'OPENAFLOW_TERMINALS'
/** The hooks plugin's absolute folder, for each session's `--plugin-dir`. */
const HOOKS_PLUGIN = 'OPENAFLOW_HOOKS_PLUGIN'
/** The folder that holds the bundled `claude-pod/` workflow plugin. */
const WORKFLOWS_DIR = 'OPENAFLOW_WORKFLOWS_DIR'
/** Set here only: an inherited value, in any case, is dropped. */
const SET_HERE = new Set([PARENT_PID, TERMINALS, HOOKS_PLUGIN, WORKFLOWS_DIR])
/** With this set, Electron's exe runs as plain Node, which a utilityProcess must not. */
const RUN_AS_NODE = 'ELECTRON_RUN_AS_NODE'

/** Unpackaged: <appPath>/../server/dist/app/server.mjs. Packaged: <resourcesPath>/server/server.mjs. Never resources/app, which Electron loads as an app. */
export function serverEntry(o: { packaged: boolean; appPath: string; resourcesPath: string }): string {
  if (o.packaged) return join(o.resourcesPath, 'server', 'server.mjs')
  return join(o.appPath, '..', 'server', 'dist', 'app', 'server.mjs')
}

/**
 * A copy of env with OPENAFLOW_PARENT_PID = mainPid. With `place` (the app's server, which gets the terminal
 * channel), also OPENAFLOW_TERMINALS = 1, OPENAFLOW_HOOKS_PLUGIN = the plugin folder for that place, and
 * OPENAFLOW_WORKFLOWS_DIR = the workflows folder for that place. Old values of those four, and ELECTRON_RUN_AS_NODE, are removed in any case.
 */
export function serverEnv(env: NodeJS.ProcessEnv, mainPid: number, place?: Place): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    const upper = key.toUpperCase()
    if (upper !== RUN_AS_NODE && !SET_HERE.has(upper)) out[key] = value
  }
  out[PARENT_PID] = String(mainPid)
  if (place === undefined) return out
  out[TERMINALS] = '1'
  out[HOOKS_PLUGIN] = hooksPluginDir(place)
  out[WORKFLOWS_DIR] = workflowsRoot(place)
  return out
}
