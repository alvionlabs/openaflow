import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
export default class {
  rows = []
  onTestModuleEnd(m) {
    const { importDurations: _i, ...d } = m.diagnostic()
    this.rows.push({ file: m.moduleId.replaceAll('\\', '/').replace(/^.*?\/(packages|test)\//, '$1/'), end: Date.now(), ...d, tests: [...m.children.allTests()].map((t) => [t.fullName, Math.round(t.diagnostic()?.duration ?? 0), t.result().state]) })
  }
  onTestRunEnd() { writeFileSync(join(process.env.PROFILE_DIR, 'files.json'), JSON.stringify(this.rows)) }
}
