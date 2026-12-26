// Measurement only: what one basic step costs on this machine.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
const WIN = process.platform === 'win32'
const time = (n, f) => { const t = performance.now(); for (let i = 0; i < n; i++) f(i); return +((performance.now() - t) / n).toFixed(2) }
console.log(JSON.stringify({ node: process.version, cpus: cpus().length, model: cpus()[0].model, gb: Math.round(totalmem() / 2 ** 30), tmp: tmpdir(), cwd: process.cwd() }))
for (const base of new Set([tmpdir(), process.cwd()])) {
  const d = mkdtempSync(join(base, 'micro-'))
  console.log('files', base, 'ms each', JSON.stringify({ write: time(500, (i) => writeFileSync(join(d, `${i}`), 'x')), read: time(500, (i) => readFileSync(join(d, `${i}`))), mkdir: time(300, (i) => mkdirSync(join(d, `d${i}`))) }), 'delete all', time(1, () => rmSync(d, { recursive: true })))
}
console.log('node start ms', time(10, () => spawnSync(process.execPath, ['--version'])), 'node empty script', time(10, () => spawnSync(process.execPath, ['-e', '0'])))
if (WIN) {
  const ps = (s) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { encoding: 'utf8' })
  console.log('powershell empty ms', time(8, () => ps('0')), 'one process', time(8, () => ps(`Get-CimInstance Win32_Process -Filter 'ProcessId=${process.pid}' | % { $_.CommandLine }`)), 'all processes', time(8, () => ps('Get-CimInstance Win32_Process | % { $_.CommandLine }')))
  console.log('in one powershell', ps(`1..5 | % { (Measure-Command { Get-CimInstance Win32_Process -Filter 'ProcessId=${process.pid}' }).TotalMilliseconds }`).stdout.trim().split(/\s+/).join(' '))
  console.log('defender', ps('Get-MpComputerStatus | Select RealTimeProtectionEnabled,AntivirusEnabled | ConvertTo-Json -Compress').stdout.trim())
} else console.log('ps ms', time(10, () => spawnSync('ps', ['-axww', '-o', 'pid=', '-o', 'args='])))
