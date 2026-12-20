import { VIEW_EXTENSIONS } from '@openaflow/model'
import { describe, expect, test } from 'vitest'
import { VIEW_TYPES } from '../src/repos/view-files.ts'

describe('view types agree', () => {
  test('one list', () => {
    expect([...VIEW_EXTENSIONS].sort()).toEqual(Object.keys(VIEW_TYPES).sort())
  })
})
