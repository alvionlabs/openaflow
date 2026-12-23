import { describe } from 'vitest'
import { tagStepCases } from './tag-step-cases.ts'

// bash on Windows can be the WSL launcher, so the Linux step runs on Linux only (the ubuntu unit job).
describe.runIf(process.platform === 'linux')('the Linux tag check', () => tagStepCases('build-linux'))
