// Measurement only: times each program that a test worker starts.
const cp = require('node:child_process')
const { appendFileSync } = require('node:fs')
const { basename, join } = require('node:path')
const { performance } = require('node:perf_hooks')
const real = { spawn: cp.spawn, spawnSync: cp.spawnSync, execFile: cp.execFile, execFileSync: cp.execFileSync }
const out = join(process.env.PROFILE_DIR, `spawn-${process.pid}.jsonl`)
const where = () => {
  const old = Error.stackTraceLimit
  Error.stackTraceLimit = 60
  const s = new Error().stack.replaceAll('\\', '/')
  Error.stackTraceLimit = old
  return { test: /([\w./-]+\.test\.tsx?)/.exec(s)?.[1].split('/').pop(), helper: /(owned-pids|windows-jobs|known-process|owner-file|life-processes)\.ts/.exec(s)?.[1] }
}
const add = (o) => { try { appendFileSync(out, JSON.stringify(o) + '\n') } catch {} }
const program = (f) => basename(String(f).replaceAll('\\', '/')).toLowerCase()
let depth = 0
for (const kind of ['spawnSync', 'execFileSync'])
  cp[kind] = function (file, ...rest) {
    const t = performance.now(); depth++
    try { return real[kind].call(this, file, ...rest) } finally {
      if (--depth === 0) add({ kind: 'sync', file: program(file), ms: performance.now() - t, ...where() })
    }
  }
cp.spawn = function (file, ...rest) {
  const w = where(); const t = performance.now()
  const c = real.spawn.call(this, file, ...rest)
  const call = performance.now() - t
  add({ kind: 'spawn', file: program(file), call, ...w })
  c.once('exit', () => add({ kind: 'exit', file: program(file), ms: performance.now() - t, ...w }))
  return c
}
require('node:module').syncBuiltinESMExports()
