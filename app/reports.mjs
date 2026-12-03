import { summarize } from './domain.mjs'
import { isRecordDate, localDate } from './periods.mjs'

export const reportPageSizes = ['A3', 'A4', 'A5', 'Letter', 'Legal']

export function reportDateError({ start, end }) {
  if (!isRecordDate(start) || !isRecordDate(end)) return 'invalidDate'
  return start > end ? 'invalidRange' : ''
}

function intersects(entry, { start, end }) {
  return (!start || entry.end >= start) && (!end || entry.start <= end)
}

export function leaveInRange(entries, range, workerIds) {
  return entries.filter(entry => (!workerIds || workerIds.has(entry.workerId)) && intersects(entry, range))
    .sort((a, b) => b.start.localeCompare(a.start) || b.end.localeCompare(a.end))
}

export function workingYearsInRange(records, range, workerIds) {
  const workers = records.workers.filter(worker => !worker.fired && workerIds.has(worker.id))
  const through = range.end && range.end > localDate() ? range.end : undefined
  return summarize({ ...records, workers }, through).flatMap(balance => {
    const periods = balance.periods.filter(period => intersects(period, range))
    return (periods.length ? periods : [null]).map(period => ({ workerId: balance.id, period, limit: balance.rule.max }))
  })
}
