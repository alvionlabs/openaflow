import { describe } from 'vitest'
import { tagStepCases } from './tag-step-cases.ts'

// The step runs in pwsh, which Linux CI has too, so this runs on every system.
describe('the Windows tag check', () => tagStepCases('build'))
