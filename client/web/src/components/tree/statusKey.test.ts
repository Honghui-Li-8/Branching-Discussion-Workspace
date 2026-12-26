import { describe, expect, test } from '@jest/globals'
import { statusKeyRows } from './statusKey'

describe('status key rows (FA-10)', () => {
  test('always the four chips of the branch loop, in loop order', () => {
    expect(statusKeyRows(new Set()).map((row) => row.status)).toEqual([
      'Exploring',
      'Needs Approval',
      'Approved',
      'Merged',
    ])
  })

  test('Deferred and Closed only when the tree shows them', () => {
    expect(statusKeyRows(new Set(['Deferred', 'Open'])).map((row) => row.status)).toEqual([
      'Exploring',
      'Needs Approval',
      'Approved',
      'Merged',
      'Deferred',
    ])
  })

  test('every row says what the chip means', () => {
    for (const row of statusKeyRows(new Set(['Deferred', 'Closed']))) {
      expect(row.meaning.length).toBeGreaterThan(10)
    }
  })
})
