import assert from 'node:assert/strict'
import test from 'node:test'
import { initialRecords } from '../app/domain.mjs'
import { leaveInRange, reportDateError, workingYearsInRange } from '../app/reports.mjs'

test('leave reports include both boundaries and retain each full record', () => {
  const leave = [
    { workerId: 'a', start: '2026-03-01', end: '2026-03-10', days: 10 },
    { workerId: 'a', start: '2026-03-20', end: '2026-03-31', days: 12 },
    { workerId: 'b', start: '2026-03-10', end: '2026-03-20', days: 11 },
  ]
  const range = { start: '2026-03-10', end: '2026-03-20' }
  assert.equal(reportDateError(range), '')
  assert.deepEqual(leaveInRange(leave, range, new Set(['a'])), [leave[1], leave[0]])
  assert.deepEqual(leaveInRange(leave, { start: range.start, end: range.start }), [leave[2], leave[0]])
  assert.deepEqual(leaveInRange(leave, {}, new Set(['a', 'b'])), [leave[1], leave[2], leave[0]])
  assert.equal(reportDateError({ start: range.end, end: range.start }), 'invalidRange')
  assert.equal(reportDateError({ start: '2026-02-29', end: range.end }), 'invalidDate')
})

test('brief reports include intersecting working years, applying personal limits and manual balances', () => {
  const records = initialRecords()
  records.groups = [{ id: 'group', name: 'Group', limit: 20 }]
  records.workers = [
    { id: 'a', name: 'First', groups: ['group'], limit: 28, periodStart: '2026-03-10',
      periodAdjustments: { 'year-1': { vacationCeiling: 18 } } },
    { id: 'b', name: 'Second', groups: ['group'], limit: null },
    { id: 'c', name: 'Former worker', groups: [], limit: null, fired: true },
  ]
  records.vacations = [{
    workerId: 'a', kind: 'annual', start: '2026-04-02', end: '2026-04-04', periodId: 'year-1', days: 3,
  }]
  const rows = workingYearsInRange(records, { start: '2027-03-09', end: '2027-03-10' }, new Set(['a', 'b', 'c']))
  assert.deepEqual(rows.map(row => [row.workerId, row.period?.id, row.period?.remaining, row.limit]), [
    ['a', 'year-1', 15, 28],
    ['a', 'year-2', 28, 28],
    ['b', undefined, undefined, 20],
  ])
})
