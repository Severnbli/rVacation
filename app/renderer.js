import { annualVacationCharge, annualVacationPeriods } from './domain.mjs'
import { parseHolidayDates } from './holiday-import.mjs'
import { interruptsVacation, leaveKinds, movesWorkingYear } from './leave-types.mjs'
import { isRecordDate, localDate as today, periodOn, periodsFor } from './periods.mjs'
import { leaveInRange, reportDateError, reportPageSizes, workingYearsInRange } from './reports.mjs'

const main = document.querySelector('#main')
const dialog = document.querySelector('#editor')
const reportDialog = document.querySelector('#report')
const holidayCatalog = document.querySelector('#holiday-catalog')
const updatePrompt = document.querySelector('#update-prompt')
const nav = document.querySelector('#nav')
const footer = document.querySelector('#footer')
const notice = document.querySelector('#notice')
const pages = ['overview', 'workers', 'groups', 'periods', 'vacations', 'settings']
const localeNames = { en: 'English', be: 'Беларуская', ru: 'Русский' }
let language = localStorage.getItem('language') || navigator.language.split('-')[0]
if (!localeNames[language]) language = 'en'

let snapshot
let recordsError
let importingDatabase = false
let page = 'overview'
let balanceDate = ''
let periodWorkerId = ''
const dateDefaults = () => {
  const day = today()
  return { day, from: day.slice(0, 4) + '-01-01', to: day }
}
let leaveFilter = { workerId: '', mode: 'all', ...dateDefaults() }
let groupId = ''
let holidayYear
let sortBy = 'name'
let search = ''
let version = ''
let updateState = 'idle'
let updatePromptShown = false
let noticeTimer

const t = key => messages[key]?.[Object.keys(localeNames).indexOf(language)] ?? messages[key]?.[0] ?? key
const number = value => new Intl.NumberFormat(language).format(value)
const displayDate = value => dateFormatter(language, 'medium')(new Date(value))
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])
const totalDays = value => value === null ? t('unlimited') : number(value)
const periodName = period => period.name || t('workingYear').replace('{number}', number(period.year))

function findBalance(workerId) {
  return snapshot.balances.find(balance => balance.id === workerId)
}

function periodDates(period) {
  return `${displayDate(period.start)} – ${displayDate(period.end)}`
}

function toast(key) {
  notice.textContent = t(key)
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.textContent = '' }, 5200)
}

function button(action, key, id = '', style = '') {
  return `<button type="button" class="${style}" data-action="${action}" data-id="${escape(id)}">${escape(t(key))}</button>`
}

function heading(key, actions = '') {
  return `<header class="page"><div><h1 tabindex="-1">${t(key)}</h1><p>${t(key + 'Intro')}</p></div><div class="actions">${actions}</div></header>`
}

function options(items, selected, placeholder) {
  return (placeholder ? `<option value="">${t(placeholder)}</option>` : '') +
    items.map(item => `<option value="${escape(item.id)}" ${item.id === selected ? 'selected' : ''}>${escape(item.name)}</option>`).join('')
}

function field(name, key, value = '', type = 'text', attributes = '') {
  return `<label>${t(key)}<input name="${name}" type="${type}" value="${escape(value)}" ${attributes}></label>`
}

function textarea(name, key, value, hint) {
  return `<label>${t(key)}<textarea name="${name}">${escape(value)}</textarea><small>${t(hint)}</small></label>`
}

function table(columns, rows, empty, compact = false) {
  if (!rows.length) return `<p class="empty">${t(empty)}</p>`
  return `<div class="table-wrap"><table${compact ? ' role="table"' : ''}>
    <thead><tr>${columns.map(key => `<th scope="col">${t(key)}</th>`).join('')}</tr></thead>
    <tbody${compact ? ' role="rowgroup"' : ''}>${rows.join('')}</tbody></table></div>`
}

function groupBadges(worker, groups) {
  const names = groupNames(worker, groups)
  return names.length ? `<div class="badges">${names.map(name => `<span class="badge">${escape(name)}</span>`).join('')}</div>` : t('none')
}

function groupNames(worker, groups) {
  return groups.filter(group => worker.groups.includes(group.id)).map(group => group.name)
    .sort((left, right) => left.localeCompare(right, language))
}

function sortWorkers(records) {
  return records.workers.filter(worker => (!groupId || worker.groups.includes(groupId)) &&
    worker.name.toLocaleLowerCase(language).includes(search.toLocaleLowerCase(language))).sort((left, right) => {
    const groupOrder = sortBy === 'group'
      ? groupNames(left, records.groups).join(', ').localeCompare(groupNames(right, records.groups).join(', '), language)
      : 0
    return groupOrder || left.name.localeCompare(right.name, language)
  })
}

function filters(records, showDate) {
  return `<div class="filters">
    ${showDate ? `<label>${t('balanceDate')}<input type="date" data-filter="date" min="1000-01-01" max="${today()}" value="${balanceDate || today()}"></label>` : ''}
    <label>${t('group')}<select data-filter="group">${options(records.groups, groupId, 'allGroups')}</select></label>
    <label>${t('sort')}<select data-filter="sort">${options([{ id: 'name', name: t('name') }, { id: 'group', name: t('group') }], sortBy)}</select></label>
    <label>${t('search')}<input type="search" data-filter="search" value="${escape(search)}"></label>
    </div>`
}

function workerRows(records, overview) {
  const balances = new Map(snapshot.balances.map(balance => [balance.id, balance]))
  const names = new Map(workerChoices(records).map(worker => [worker.id, worker.name]))
  return sortWorkers(records).map(worker => {
    const balance = balances.get(worker.id)
    const { max, personal, groupNames: limitingGroups } = balance.rule
    const period = periodOn(balance.periods, balanceDate || today())
    const rule = personal ? t('personal') : limitingGroups.join(', ')
    const periodCell = period ? `${escape(periodName(period))}<br><small>${periodDates(period)}</small>` :
      t(balance.periods.length ? 'none' : 'noWorkerPeriod')
    return `<tr><td><strong>${escape(names.get(worker.id))}</strong></td><td>${groupBadges(worker, records.groups)}</td>
      ${overview ? `<td>${periodCell}</td><td class="number">${period ? number(period.used) : t('none')}</td>` : ''}
      <td class="number">${totalDays(max)}${rule ? `<br><small>${escape(rule)}</small>` : ''}</td>
      ${overview ? `<td class="number ${period?.remaining < 0 ? 'over' : ''}">${period ? totalDays(period.remaining) : t('none')}</td>` : ''}
      <td><div class="actions">${button(overview ? 'vacation-for' : 'edit-worker', overview ? 'recordShort' : 'edit', worker.id, 'small')}
        ${button('worker-periods', 'periods', worker.id, 'small')}
        ${button('worker-leave', 'leaveHistory', worker.id, 'small')}
        ${overview ? '' : button('fire-worker', 'markFired', worker.id, 'small danger')}</div></td></tr>`
  })
}

function overview(records) {
  const metrics = [
    ['workers', records.workers.length],
    ['groups', records.groups.length],
    ['vacations', records.vacations.length],
  ]
  return heading('overview', (records.workers.length ? button('open-report', 'exportPdf') : '') +
    button('new-vacation', 'recordVacation', '', 'primary')) +
    (snapshot.showLegacyImport ? `<section class="panel setup"><div class="panel-body"><h2>${t('legacyRecords')}</h2>
    <p>${t('legacyRecordsHelp')}</p><div class="actions">${button('page', 'settings', 'settings')}</div></div></section>` : '') +
    (!records.workers.length ? `<section class="panel setup"><div class="panel-body"><h2>${t('getStarted')}</h2>
    <p>${t('vacationNeedsRecords')}</p><div class="actions">${button('new-worker', 'addWorker')}</div></div></section>` : '') +
    `<div class="cards">${metrics.map(([key, value]) => `<div class="card"><strong>${number(value)}</strong><span>${t(key)}</span></div>`).join('')}</div>
    <section class="panel"><div class="panel-top"><h2>${t('balances')}</h2>${filters(records, true)}</div>
    <div id="worker-results">${workerResults(records, true)}</div></section>`
}

function workerResults(records, overviewMode) {
  return table(overviewMode ? ['worker', 'groups', 'period', 'used', 'limit', 'remaining', 'actions'] : ['worker', 'groups', 'limit', 'actions'],
    workerRows(records, overviewMode), records.workers.length ? 'noMatches' : 'noWorkers')
}

function workers(records) {
  const recover = snapshot.firedWorkers.length ? button('recover-workers', 'recoverWorkers') : ''
  return heading('workers', recover + button('import', 'bulkAdd') + button('new-worker', 'addWorker', '', 'primary')) +
    `<section class="panel"><div class="panel-top">${filters(records, false)}</div>
      <div id="worker-results">${workerResults(records, false)}</div></section>`
}

function renderGroups(records) {
  const rows = records.groups.slice().sort((a, b) => a.name.localeCompare(b.name, language)).map(item =>
    `<tr><td><strong>${escape(item.name)}</strong></td><td>${number(records.workers.filter(worker => worker.groups.includes(item.id)).length)}</td>
    <td>${item.limit === null ? t('unlimited') : number(item.limit)}</td><td>${button('edit-group', 'edit', item.id, 'small')}</td></tr>`)
  return heading('groups', button('new-group', 'addGroup', '', 'primary')) +
    `<section class="panel">${table(['name', 'workers', 'limit', 'actions'], rows, 'noGroups')}</section>`
}

function historyDescription(event) {
  const direction = (from, to) => `${from} → ${to}`
  const leave = entry => `${t(entry.kind)} · ${periodDates(entry)}`
  switch (event.type) {
    case 'startSet': return displayDate(event.to)
    case 'startImported': return event.recurringStart
      ? t('importedStartDetail').replace('{date}', displayDate(event.to)).replace('{next}', displayDate(event.recurringStart))
      : displayDate(event.to)
    case 'startChanged': return direction(displayDate(event.from), displayDate(event.to))
    case 'socialTakenChanged': return `${periodName({ name: event.periodName, year: event.year })} · ${direction(number(event.from), number(event.to))}`
    case 'thresholdChanged': return direction(number(event.from), number(event.to))
    case 'maternityRuleUpdated': return t('maternityRuleDetail')
    case 'leaveAdded': return leave(event.to)
    case 'leaveDeleted': return leave(event.from)
    case 'leaveEdited': return direction(leave(event.from), leave(event.to))
  }
}

function periodHistory(worker) {
  if (!worker) return ''
  const history = worker.periodHistory ?? []
  const original = history.find(event => event.type === 'startSet' || event.type === 'startImported')?.to ??
    worker.legacyPeriods?.[0]?.start ?? worker.periodStart
  if (!original) return ''
  const rows = history.slice().reverse().map(event => {
    const label = `<strong>${escape(event.name || t(event.type))}</strong>${event.name ? ` · ${t(event.type)}` : ''}
      ${event.recordedAt ? `<small>${displayDate(event.recordedAt)}</small>` : ''}
      <span>${escape(historyDescription(event))}</span>`
    const changes = event.changes.map(change => `<tr><td>${escape(periodName(change))}</td>
      <td>${periodDates(change.before)}</td><td>${periodDates(change.after)}</td></tr>`)
    return changes.length ? `<details class="history-entry"><summary>${label}</summary>
      ${table(['period', 'beforeChange', 'afterChange'], changes)}</details>` :
      `<div class="history-entry">${label}</div>`
  })
  return `<section class="panel"><div class="panel-top"><h2>${t('periodHistory')}</h2>
    <span>${t('originalStart')} <strong>${displayDate(original)}</strong></span></div>
    <div>${rows.join('')}</div></section>`
}

function renderPeriods(records) {
  const workers = records.workers.slice().sort((a, b) => a.name.localeCompare(b.name, language))
  const worker = workers.find(item => item.id === periodWorkerId) ?? workers[0]
  const periods = worker ? findBalance(worker.id).periods : []
  const rows = periods.slice().reverse().map(period => `<tr>
    <td><strong>${escape(periodName(period))}</strong><br><small>${periodDates(period)}</small></td>
    <td class="number">${number(period.offset)}</td><td class="number">${number(period.socialDays)}</td>
    <td class="number">${number(period.used)}</td><td class="number ${period.remaining < 0 ? 'over' : ''}">${totalDays(period.remaining)}</td>
    <td>${button('period-balance', 'adjustBalance', period.id, 'small')}</td></tr>`)
  const templates = records.periodTemplates.slice().sort((a, b) => a.name.localeCompare(b.name, language))
    .map(item => `<tr><td><strong>${escape(item.name)}</strong></td><td>${displayDate(item.start)}</td>
      <td>${button('edit-template', 'edit', item.id, 'small')}</td></tr>`)
  return heading('periods', (worker ? button('open-report', 'exportPdf', worker.id) : '') + button('new-template', 'addTemplate')) +
    `<section class="panel"><div class="panel-top">
      ${worker ? `<label>${t('worker')}<select data-filter="period-worker">${options(workers, worker.id)}</select></label>
        ${button('edit-worker-period', worker.periodStart ? 'editPeriodStart' : 'setPeriodStart', worker.id, 'primary')}`
        : `<h2>${t('workers')}</h2>${button('new-worker', 'addWorker', '', 'primary')}`}
      </div>${table(['period', 'offsetDays', 'socialDays', 'used', 'remaining', 'actions'], rows,
        worker ? 'noWorkerPeriodsHelp' : 'noWorkers')}</section>
    ${periodHistory(worker)}
    <section class="panel"><div class="panel-top"><h2>${t('periodTemplates')}</h2></div>
      ${table(['name', 'start', 'actions'], templates, 'noTemplates')}</section>`
}

function scopedDates({ mode, day, from, to }) {
  if (mode === 'day') return { start: day, end: day }
  if (mode === 'range') return { start: from, end: to }
  return {}
}

function dateScope({ mode, day, from, to }) {
  const modes = [{ id: 'all', name: t('allDates') }, { id: 'day', name: t('singleDay') }, { id: 'range', name: t('dateRange') }]
  const limits = 'min="1000-01-01" max="9999-12-31" required'
  return `<label>${t('dateFilter')}<select name="mode">${options(modes, mode)}</select></label>
    <div data-date-mode="day" ${mode === 'day' ? '' : 'hidden'}>
      ${field('day', 'date', day, 'date', limits + (mode === 'day' ? '' : ' disabled'))}</div>
    <div class="date-fields" data-date-mode="range" ${mode === 'range' ? '' : 'hidden'}>
      ${field('from', 'start', from, 'date', limits + (mode === 'range' ? '' : ' disabled'))}
      ${field('to', 'end', to, 'date', limits + (mode === 'range' ? '' : ' disabled'))}</div>`
}

function updateDateScope(container, mode) {
  for (const section of container.querySelectorAll('[data-date-mode]')) {
    section.hidden = section.dataset.dateMode !== mode
    for (const input of section.querySelectorAll('input')) input.disabled = section.hidden
  }
}

function workerChoices(records) {
  const totals = new Map()
  for (const worker of records.workers) totals.set(worker.name, (totals.get(worker.name) ?? 0) + 1)
  const occurrences = new Map()
  return records.workers.map(worker => {
    if (totals.get(worker.name) === 1) return worker
    const occurrence = (occurrences.get(worker.name) ?? 0) + 1
    occurrences.set(worker.name, occurrence)
    const name = `${worker.name} · #${number(occurrence)}`
    return { ...worker, name, label: [name, ...groupNames(worker, records.groups)].join(' · ') }
  }).sort((a, b) => a.name.localeCompare(b.name, language, { numeric: true }))
}

function compactLabel(key) {
  return `<small class="compact-label" aria-hidden="true">${t(key)}</small>`
}

function leaveResults(records) {
  const dates = scopedDates(leaveFilter)
  const error = leaveFilter.mode === 'all' ? '' : reportDateError(dates)
  if (error) return `<p class="empty error" role="alert">${t(error)}</p>`
  const workers = new Map(workerChoices(records).map(worker => [worker.id, worker]))
  const balances = new Map(snapshot.balances.map(balance => [balance.id, balance]))
  const selected = leaveFilter.workerId ? new Set([leaveFilter.workerId]) : undefined
  const rows = leaveInRange(records.vacations, dates, selected).map(item => {
    const worker = workers.get(item.workerId)
    const period = balances.get(item.workerId).periods.find(period => period.id === item.periodId)
    const credit = item.interruptedDays ? `<br><small>${t('interruptedDays').replace('{days}', number(item.interruptedDays))}</small>` : ''
    return `<tr role="row"><td role="cell"><strong>${escape(worker.name)}</strong></td><td role="cell">${t(item.kind)}</td>
      <td role="cell">${compactLabel('period')}${period ? escape(periodName(period)) : t('none')}</td>
      <td role="cell" class="leave-dates">${compactLabel('dateRange')}${displayDate(item.start)}${item.end === item.start ? '' : ` <small>– ${displayDate(item.end)}</small>`}</td>
      <td role="cell" class="number">${compactLabel('days')}${number(item.days)}${credit}</td><td role="cell"><div class="actions">
      ${button('edit-vacation', 'edit', item.id, 'small')}${button('delete-vacation', 'delete', item.id, 'small danger')}</div></td></tr>`
  })
  return `<p class="leave-count" role="status">${t('recordCount').replace('{count}', number(rows.length))}</p>` +
    table(['worker', 'leaveKind', 'period', 'dateRange', 'days', 'actions'], rows,
      records.vacations.length ? 'noLeaveMatches' : 'noVacations', true)
}

function renderVacations(records) {
  const hasWorkers = records.workers.length > 0
  const choices = workerChoices(records).map(worker => ({ id: worker.id, name: worker.label ?? worker.name }))
  return heading('vacations', (hasWorkers ? button('open-report', 'exportPdf') : '') +
    button(hasWorkers && leaveFilter.workerId ? 'vacation-for' : 'new-vacation', 'recordVacation', leaveFilter.workerId, 'primary')) +
    `<section class="panel leave-panel">
      ${hasWorkers ? `<div class="panel-top leave-filters" id="leave-filters">
        <label>${t('worker')}<select name="workerId">${options(choices, leaveFilter.workerId, 'allWorkers')}</select></label>
        ${dateScope(leaveFilter)}
        ${button('clear-leave-filters', 'clearFilters')}
      </div>` : ''}
      <div id="leave-results">${leaveResults(records)}</div>
    </section>`
}

function updateLeaveFilters() {
  const filters = document.querySelector('#leave-filters')
  const record = main.querySelector('header .primary')
  leaveFilter = Object.fromEntries([...filters.querySelectorAll('input, select')].map(input => [input.name, input.value]))
  updateDateScope(filters, leaveFilter.mode)
  record.dataset.action = leaveFilter.workerId ? 'vacation-for' : 'new-vacation'
  record.dataset.id = leaveFilter.workerId
  document.querySelector('#leave-results').innerHTML = leaveResults(snapshot.records)
}

const reportColumns = {
  brief: ['worker', 'period', 'start', 'end', 'used', 'remaining', 'limit', 'groups', 'offsetDays', 'socialDays'],
  detailed: ['worker', 'leaveKind', 'period', 'start', 'end', 'days', 'returnedDays', 'groups'],
}

function openReport(workerId) {
  const fromLeave = page === 'vacations'
  const reportType = fromLeave ? 'detailed' : 'brief'
  const dateSelection = fromLeave ? leaveFilter : { ...dateDefaults(), mode: 'day' }
  if (page === 'overview' && balanceDate) dateSelection.day = balanceDate
  const selected = workerId || (fromLeave ? leaveFilter.workerId : '')
  const types = Object.keys(reportColumns).map(id => ({ id, name: t(id + 'Report') }))
  const paperSizes = reportPageSizes.map(id => ({ id, name: id }))
  const orientations = ['automatic', 'portrait', 'landscape'].map(id => ({ id, name: t(id) }))
  const workers = workerChoices(snapshot.records)
  reportDialog.innerHTML = `<form class="dialog-content">
    <h2 id="report-title">${t('exportPdf')}</h2>
    <label>${t('reportType')}<select name="reportType" autofocus>${options(types, reportType)}</select></label>
    <div class="report-dates">${dateScope(dateSelection)}</div>
    <details class="report-layout"><summary>${t('pdfLayout')}</summary>
      <div>
        <label>${t('paperSize')}<select name="paperSize">${options(paperSizes, 'A4')}</select></label>
        <label>${t('orientation')}<select name="orientation">${options(orientations, 'automatic')}</select></label>
        <label class="check"><input type="checkbox" name="monochrome">${t('monochrome')}</label>
      </div>
    </details>
    <div class="report-options"><fieldset class="report-workers"><legend>${t('workers')}</legend>
      <div class="report-worker-toolbar">
        <label class="check"><input type="checkbox" name="allWorkers">${t('allWorkers')}</label>
        <span data-worker-count role="status"></span>
      </div>
      ${workers.length > 6 ? field('workerSearch', 'search', '', 'search') : ''}
      <div class="report-worker-list">${workers.map(worker => `<label class="check"><input type="checkbox"
        name="workerIds" value="${escape(worker.id)}" ${!selected || selected === worker.id ? 'checked' : ''}>
        <span>${escape(worker.label ?? worker.name)}</span></label>`).join('')}
        <p data-worker-empty hidden>${t('noMatches')}</p>
      </div>
    </fieldset>
    ${Object.entries(reportColumns).map(([type, columns]) => `<fieldset class="report-columns" data-report-type="${type}">
      <legend>${t('reportColumns')}</legend>
      ${columns.map((key, index) => `<label class="check"><input type="checkbox" name="columns" value="${key}"
        ${index < 6 ? 'checked' : ''}>${t(key)}</label>`).join('')}
    </fieldset>`).join('')}</div>
    <div class="report-footer">
      <p class="error" role="alert"></p>
      <div class="actions dialog-actions">${button('close-report', 'cancel')}<button class="primary" type="submit">${t('savePdf')}</button></div>
    </div>
  </form>`
  updateReportForm(reportDialog.querySelector('form'))
  reportDialog.showModal()
  reportDialog.scrollTop = 0
}

function updateReportForm(form) {
  updateDateScope(form, form.elements.mode.value)
  for (const fieldset of form.querySelectorAll('[data-report-type]')) {
    fieldset.hidden = fieldset.dataset.reportType !== form.elements.reportType.value
    fieldset.disabled = fieldset.hidden
  }
  const workers = [...form.querySelectorAll('[name="workerIds"]')]
  const selected = workers.filter(input => input.checked).length
  form.elements.allWorkers.checked = selected === workers.length
  form.elements.allWorkers.indeterminate = selected > 0 && selected < workers.length
  form.querySelector('[data-worker-count]').textContent = t('selectedWorkers')
    .replace('{selected}', number(selected)).replace('{total}', number(workers.length))
}

function reportRows(type, records, range, workerIds) {
  const workers = new Map(workerChoices(records).map(worker => [worker.id, worker]))
  const groups = workerId => groupNames(workers.get(workerId), records.groups).join(', ') || t('none')
  if (type === 'brief') {
    return workingYearsInRange(records, range, workerIds)
      .sort((a, b) => workers.get(a.workerId).name.localeCompare(workers.get(b.workerId).name, language, { numeric: true }))
      .map(({ workerId, period, limit }) => ({
        worker: workers.get(workerId).name, groups: groups(workerId), limit: totalDays(limit),
        period: period ? periodName(period) : t('none'),
        start: period ? displayDate(period.start) : t('none'),
        end: period ? displayDate(period.end) : t('none'),
        used: period ? number(period.used) : t('none'),
        remaining: period ? totalDays(period.remaining) : t('none'),
        offsetDays: period ? number(period.offset) : t('none'),
        socialDays: period ? number(period.socialDays) : t('none'),
      }))
  }
  const periods = new Map(snapshot.balances.map(balance => [balance.id, new Map(balance.periods.map(period => [period.id, period]))]))
  return leaveInRange(records.vacations, range, workerIds).map(entry => {
    const period = periods.get(entry.workerId).get(entry.periodId)
    return {
      worker: workers.get(entry.workerId).name, groups: groups(entry.workerId), leaveKind: t(entry.kind),
      period: period ? periodName(period) : t('none'),
      start: displayDate(entry.start), end: displayDate(entry.end), days: number(entry.days),
      returnedDays: number(entry.interruptedDays ?? 0),
    }
  })
}

async function saveReport(event) {
  event.preventDefault()
  const form = event.target
  if (form.dataset.saving) return
  const data = new FormData(form)
  const values = Object.fromEntries(data)
  const { reportType, mode } = values
  const dates = scopedDates(values)
  const columns = data.getAll('columns')
  const workerIds = new Set(data.getAll('workerIds'))
  const dateError = mode === 'all' ? '' : reportDateError(dates)
  if (dateError || !workerIds.size || !columns.length) {
    setFormError(form, dateError || (!workerIds.size ? 'chooseReportWorkers' : 'chooseReportColumns'))
    form.querySelector(dateError ? '[name="to"]:enabled, [name="day"]:enabled' :
      !workerIds.size ? '[name="allWorkers"]' : '[name="columns"]:enabled').focus()
    return
  }
  const submit = form.querySelector('[type="submit"]')
  form.dataset.saving = 'yes'
  submit.disabled = true
  submit.textContent = t('savingPdf')
  setFormError(form, '')
  try {
    const records = snapshot.records
    const rows = reportRows(reportType, records, dates, workerIds)
    const dateLabel = mode === 'all' ? t('allDates') :
      dates.start === dates.end ? displayDate(dates.start) : periodDates(dates)
    const scope = workerIds.size === records.workers.length ? t('allWorkers') :
      workerIds.size === 1 ? workerChoices(records).find(worker => workerIds.has(worker.id)).name :
        t('selectedWorkers').replace('{selected}', number(workerIds.size)).replace('{total}', number(records.workers.length))
    const notes = reportType === 'brief' && columns.some(column => ['used', 'remaining'].includes(column)) ? t('periodTotalsNote') :
      reportType === 'detailed' && columns.includes('days') ? t('leaveTotalsNote') : ''
    const result = await desktop.saveReport({
      language, title: t(reportType + 'Report'), dates, details: [dateLabel, scope, notes].filter(Boolean),
      columns: columns.map(key => ({ key, label: t(key) })), rows: rows.map(row => columns.map(key => row[key])),
      empty: t('noLeaveMatches'), paperSize: values.paperSize, orientation: values.orientation,
      monochrome: data.has('monochrome'),
    })
    if (result.error) setFormError(form, result.error)
    else if (!result.canceled) {
      reportDialog.close()
      toast('pdfSaved')
    }
  } catch {
    setFormError(form, 'pdfFailed')
  } finally {
    delete form.dataset.saving
    submit.disabled = false
    submit.textContent = t('savePdf')
    if (reportDialog.open) submit.focus()
  }
}

function recordsStatus() {
  if (!recordsError) return `<p role="status">${t('loadingRecords')}</p>`
  return `<p class="error" role="alert">${t(recordsError)}</p>
    <div class="actions">${button('retry-records', 'retry')}</div>`
}

function mostRelevantDate(dates, current) {
  const sorted = [...dates].sort()
  return sorted.find(date => date >= current) ?? sorted.at(-1) ?? current
}

function holidayFileDates(name, text) {
  if (typeof text !== 'string') {
    return { error: t('unreadableHolidayFile').replace('{file}', () => name) }
  }
  const result = parseHolidayDates(text)
  if (result.invalidLine) {
    return { error: t('invalidHolidayDate').replace('{line}', number(result.invalidLine)).replace('{file}', () => name) }
  }
  if (!result.dates.length) {
    return { error: t('emptyHolidayFile').replace('{file}', () => name) }
  }
  return result
}

function openHolidayCatalog(addDates) {
  holidayCatalog.innerHTML = `<form class="dialog-content" method="dialog">
    <h2 id="holiday-catalog-title" tabindex="-1" autofocus>${t('holidayCatalog')}</h2>
    <p class="holiday-import-status" role="status"></p>
    <div data-holiday-choice hidden><label>${t('holidayCalendar')}<select required></select></label></div>
    <div class="actions dialog-actions">
    <button type="button" value="cancel">${t('cancel')}</button>
    <button type="button" value="retry" hidden>${t('retry')}</button>
    <button type="submit" class="primary" hidden>${t('addHolidays')}</button>
    </div></form>`
  const form = holidayCatalog.querySelector('form')
  const title = form.querySelector('h2')
  const status = form.querySelector('[role="status"]')
  const choice = form.querySelector('[data-holiday-choice]')
  const selection = choice.querySelector('select')
  const retry = form.querySelector('[value="retry"]')
  const add = form.querySelector('[type="submit"]')
  const isOpen = () => holidayCatalog.open && form.isConnected
  const showStatus = (message, failed = false) => {
    status.classList.toggle('error', failed)
    status.textContent = message
  }

  async function load() {
    if (!retry.hidden) title.focus()
    retry.hidden = true
    showStatus(t('holidayCatalogLoading'))
    const { files, error } = await desktop.listHolidayFiles()
    if (!isOpen()) return
    if (error) {
      showStatus(t(error), true)
      retry.hidden = false
      if (document.activeElement === title) retry.focus()
    } else if (!files.length) {
      showStatus(t('holidayCatalogEmpty'))
    } else {
      selection.innerHTML = options(files.map(id => {
        const year = /^belarus-(\d{4})\.txt$/i.exec(id)?.[1]
        return { id, name: year ? t('belarusHolidayCalendar').replace('{year}', year) : id }
      }))
      showStatus('')
      choice.hidden = false
      add.hidden = false
      if (document.activeElement === title) selection.focus()
    }
  }

  form.querySelector('[value="cancel"]').addEventListener('click', () => holidayCatalog.close())
  retry.addEventListener('click', load)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (add.disabled || !selection.value) return
    const name = selection.value
    title.focus()
    add.disabled = selection.disabled = true
    showStatus(t('holidayDatesLoading'))
    const { text } = await desktop.readHolidayFile(name)
    if (!isOpen()) return
    const { dates, error } = holidayFileDates(name, text)
    if (error) {
      showStatus(error, true)
      add.disabled = selection.disabled = false
      if (document.activeElement === title) add.focus()
      return
    }
    holidayCatalog.close()
    addDates(dates)
  })

  holidayCatalog.showModal()
  void load()
}

function mountHolidaySettings(form, settings) {
  const holidays = new Set(settings.holidays)
  const current = today()
  const initial = holidayYear ? `${holidayYear}-01-01` : mostRelevantDate(holidays, current)
  const calendar = mountYearCalendar(form.querySelector('[data-calendar-host]'), {
    initial, today: current, language, t, dates: holidays,
    onYearChange(year) { holidayYear = year },
    choose(date) {
      if (form.dataset.saving) return
      if (!holidays.delete(date)) holidays.add(date)
    },
  })
  form.addEventListener('formdata', ({ formData }) => {
    for (const date of holidays) formData.append('holidays', date)
  })

  const input = form.querySelector('[data-holiday-file]')
  const importButton = form.querySelector('[data-action="import-holidays"]')
  const status = form.querySelector('[data-holiday-import-status]')
  const save = form.querySelector('[type="submit"]')
  const busy = () => form.dataset.saving || form.dataset.importingDates
  function addDates(dates) {
    const added = [...dates].filter(date => !holidays.has(date))
    status.classList.remove('error')
    if (!added.length) {
      status.textContent = t('noNewHolidayDates')
      return
    }
    for (const date of added) holidays.add(date)
    calendar.showDate(mostRelevantDate(added, today()))
    status.textContent = t('holidayDatesImported').replace('{count}', number(added.length))
  }

  form.querySelector('[data-action="browse-holidays"]').addEventListener('click', () => {
    if (!busy()) openHolidayCatalog(addDates)
  })
  importButton.addEventListener('click', () => {
    if (!busy()) input.click()
  })
  input.addEventListener('change', async () => {
    const files = [...input.files]
    input.value = ''
    if (!files.length || busy()) return
    form.dataset.importingDates = 'yes'
    save.disabled = true
    status.textContent = ''
    status.classList.remove('error')
    try {
      const imported = new Set()
      for (const file of files) {
        const { dates, error } = holidayFileDates(file.name, await file.text().catch(() => undefined))
        if (!form.isConnected) return
        if (error) {
          status.classList.add('error')
          status.textContent = error
          return
        }
        for (const date of dates) imported.add(date)
      }
      addDates(imported)
    } finally {
      delete form.dataset.importingDates
      save.disabled = false
    }
  })
}

function holidaySettings() {
  return `<section class="settings-calendar" aria-labelledby="holidays-label">
    <div class="calendar-title">
    <h3 id="holidays-label">${t('holidays')}</h3>
    <div class="actions">
    ${button('browse-holidays', 'browseHolidayCatalog', '', 'small')}
    <button type="button" class="small" data-action="import-holidays" aria-describedby="holiday-file-format">${t('importHolidayDates')}</button>
    </div>
    </div>
    <input type="file" accept=".txt,text/plain" multiple data-holiday-file hidden>
    <small id="holiday-file-format">${t('holidayFileFormat')}</small>
    <p class="holiday-import-status" data-holiday-import-status role="status"></p>
    <div class="calendar-year" data-calendar-host></div>
    <small>${t('holidayHelp')}</small>
    </section>`
}

function settings() {
  const current = snapshot?.records.settings
  return heading('settings') + `
    <section class="panel"><div class="panel-body">
    <h2>${t('localRecords')}</h2><p>${t('localRecordsHelp')}</p>
    ${snapshot ? '' : recordsStatus()}
    <div class="actions">${button('data-folder', 'openDataFolder')}
    ${snapshot?.revision === 0 ? button('database-import', 'importDatabase') : ''}</div>
    <p id="database-import-error" class="error" role="alert" hidden></p>
    </div></section>
    ${current ? `<section class="panel"><form class="panel-body" data-form="settings">
    <h2>${t('dayCounting')}</h2><p>${t('countingHelp')}</p>
    <label>${t('countRule')}<select name="counting">${options(['calendar', 'weekdays'].map(id => ({ id, name: t(id) })), current.counting === 'working' ? 'weekdays' : current.counting)}</select></label>
    ${holidaySettings()}
    <h2>${t('periodRules')}</h2>
    ${field('socialThreshold', 'socialThreshold', current.socialThreshold, 'number', 'required min="0" step="1"')}
    <small>${t('socialThresholdHelp')}</small>
    <div class="actions settings-actions"><button type="submit" class="primary">${t('save')}</button>
    <p class="error" role="alert"></p></div></form></section>` : ''}
    <section class="panel"><div class="panel-body">
    <div id="update-panel"></div>
    <div><a class="repository-link" data-action="open-repository" href="https://github.com/Severnbli/rVacation">${t('githubRepository')}</a></div>
    </div></section>`
}

function renderUpdate() {
  const panel = document.querySelector('#update-panel')
  if (!panel) return
  panel.innerHTML = `<h2>${t('updates')}</h2><p>${t('version')} ${escape(version)}</p>
    <p role="status">${updateState === 'idle' ? '' : t(updateState)}</p><div class="actions">
    ${updateState === 'ready' ? button('update-install', 'installUpdate', '', 'primary') : button('update-check', 'checkUpdate')}
    </div>`
  const action = panel.querySelector('button')
  if (['checking', 'downloading'].includes(updateState)) action.disabled = true
}

function showUpdatePrompt() {
  if (updateState !== 'ready' || updatePromptShown || document.querySelector('dialog[open]')) return
  updatePrompt.innerHTML = `<form class="dialog-content" method="dialog">
    <h2 id="update-prompt-title">${t('updates')}</h2>
    <p id="update-prompt-message">${t('ready')}</p>
    <div class="actions dialog-actions">
    <button autofocus>${t('updateLater')}</button>
    ${button('update-install', 'installUpdate', '', 'primary')}
    </div></form>`
  updatePrompt.showModal()
  updatePromptShown = true
}

function render() {
  if (holidayCatalog.open) holidayCatalog.close()
  document.documentElement.lang = language
  nav.setAttribute('aria-label', t('navigation'))
  nav.innerHTML = pages.map(id => `<button type="button" data-action="page" data-id="${id}" ${id === page ? 'aria-current="page"' : ''}>${t(id)}</button>`).join('')
  footer.innerHTML = `<label>${t('language')}<select id="language">${options(Object.entries(localeNames).map(([id, name]) => ({ id, name })), language)}</select></label>`
  if (page === 'settings') {
    main.innerHTML = settings()
    if (snapshot) mountHolidaySettings(main.querySelector('[data-form="settings"]'), snapshot.records.settings)
    renderUpdate()
  } else if (!snapshot) {
    main.innerHTML = heading(page) + `<section class="panel"><div class="panel-body">${recordsStatus()}</div></section>`
  } else {
    const renderPage = { overview, workers, groups: renderGroups, periods: renderPeriods, vacations: renderVacations }
    main.innerHTML = renderPage[page](snapshot.records)
  }
}

function setSnapshot(result) {
  const workers = result.records.workers.filter(worker => worker.fired !== true)
  const activeIds = new Set(workers.map(worker => worker.id))
  snapshot = {
    ...result,
    firedWorkers: result.records.workers.filter(worker => worker.fired === true),
    records: { ...result.records, workers, vacations: result.records.vacations.filter(item => activeIds.has(item.workerId)) },
    balances: result.balances.filter(balance => activeIds.has(balance.id)),
  }
  if (!workers.some(worker => worker.id === periodWorkerId)) periodWorkerId = ''
  if (!activeIds.has(leaveFilter.workerId)) leaveFilter.workerId = ''
  if (!result.records.groups.some(group => group.id === groupId)) groupId = ''
}

async function loadRecords() {
  const result = await desktop.getRecords()
  recordsError = result.error
  if (!result.error) setSnapshot(result)
  render()
}

async function importDatabase(target) {
  if (importingDatabase) return
  importingDatabase = true
  target.disabled = true
  const previousError = document.querySelector('#database-import-error')
  previousError.hidden = true
  try {
    const result = await desktop.importDatabase()
    if (result.error) {
      const error = document.querySelector('#database-import-error')
      if (error) {
        error.hidden = false
        error.textContent = t(result.error)
      }
    } else if (!result.canceled) {
      setSnapshot(result)
      render()
      toast('databaseImported')
      if (page === 'settings') main.querySelector('h1').focus()
    }
  } finally {
    importingDatabase = false
    target.disabled = false
    if (target.isConnected) target.focus()
  }
}

function groupPicker(selected = []) {
  return `<fieldset><legend>${t('groups')}</legend>${snapshot.records.groups.map(item =>
    `<label class="check"><input type="checkbox" name="groups" value="${escape(item.id)}" ${selected.includes(item.id) ? 'checked' : ''}>${escape(item.name)}</label>`).join('') || `<small>${t('noGroups')}</small>`}</fieldset>`
}

function editor(type, title, content, id = '', submit = 'save') {
  dialog.innerHTML = `<form class="dialog-content" data-form="${type}" data-id="${escape(id)}">
    <h2 id="editor-title">${t(title)}</h2>${content}<p class="error" role="alert"></p>
    <div class="actions dialog-actions">${button('close', 'cancel')}<button class="${['delete', 'markFired'].includes(submit) ? 'danger' : 'primary'}">${t(submit)}</button></div></form>`
  dialog.setAttribute('aria-labelledby', 'editor-title')
  if (!dialog.open) dialog.showModal()
}

const limitInput = value => field('limit', 'limit', value ?? '', 'number', 'min="0" step="1"')
const changeNameField = () => field('changeName', 'changeName', '', 'text', 'maxlength="160"')
const nameInput = value => field('name', 'name', value, 'text', 'required maxlength="160" autofocus')

function dateRange({ start = '', end = '' }) {
  const startText = start ? displayDate(start) : t('none')
  const endText = end ? displayDate(end) : t('none')
  const label = `${t('dateRange')}. ${t('start')} ${startText}. ${t('end')} ${endText}`
  return `<div class="range-field">
    <input type="hidden" name="start" value="${escape(start)}">
    <input type="hidden" name="end" value="${escape(end)}">
    <button type="button" class="range-trigger" data-action="record-dates" aria-haspopup="dialog" aria-label="${escape(label)}">
      <span class="range-icon" aria-hidden="true"></span>
      <span><small>${t('start')}</small><strong>${escape(startText)}</strong></span>
      <span><small>${t('end')}</small><strong>${escape(endText)}</strong></span>
    </button>
    </div>`
}

function describeVacationRange(form, start, end) {
  const records = snapshot.records
  const worker = records.workers.find(item => item.id === form.elements.workerId.value)
  if (!worker) return { message: 'chooseWorker' }

  const previous = records.vacations.find(item => item.id === form.dataset.id)
  const { period, periods } = vacationPeriodChoice(form, worker, previous, start, end)
  const { vacation, remaining, exceedsAllowance } = annualVacationCharge(records, { worker, previous, period, start, end })
  const message = !periods.length ? 'workerNeedsPeriod' : !period ? 'noPeriodForStart' :
    exceedsAllowance ? 'allowanceExceeded' : ''
  return {
    days: vacation.days,
    remaining,
    period: period ? `${periodName(period)} · ${periodDates(period)}` : '',
    message, exceedsAllowance,
  }
}

function chooseRecordDates(target) {
  const form = target.form
  if (form.dataset.saving) return
  const dates = [form.elements.start.value, form.elements.end.value]
  openDatePicker({
    title: t('dateRange'), dates, language, t, today: today(),
    holidays: new Set(snapshot.records.settings.holidays),
    describeRange: form.elements.kind.value === 'annual' ? (start, end) => describeVacationRange(form, start, end) : undefined,
    onApply: ([start, end]) => {
      target.closest('.range-field').outerHTML = dateRange({ start, end })
      updateLeaveFields(form)
      form.querySelector('[data-action="record-dates"]').focus()
    },
  })
}

function workerPeriodFields(worker, required = false) {
  const templates = snapshot.records.periodTemplates.slice().sort((a, b) => a.name.localeCompare(b.name, language))
  const last = worker.legacyPeriods?.at(-1)
  return `<div class="period-fields">
    ${templates.length ? `<label>${t('periodTemplate')}<select name="templateId">${options(templates, '', 'chooseTemplate')}</select></label>` : ''}
    ${field('periodStart', 'periodStart', worker.periodStart, 'date', `min="1000-01-01" max="9999-12-31" ${required ? 'required' : ''}`)}
    ${field('periodName', 'periodName', worker.periodName, 'text', 'maxlength="160"')}
    <small>${last ? t('legacyPeriodHelp').replace('{date}', displayDate(last.end)) : t('periodStartHelp')}</small>
    ${worker.periodStart ? `<div data-change-name hidden>${changeNameField()}</div>` : ''}
  </div>`
}

function workerEdit(id) {
  const item = snapshot.records.workers.find(item => item.id === id) ?? {}
  editor('worker', id ? 'editWorker' : 'addWorker', nameInput(item.name) + limitInput(item.limit) +
    `<small>${t('personalHelp')}</small>` + groupPicker(item.groups) + workerPeriodFields(item, !id || Boolean(item.periodStart)), id)
}

function fireWorker(id) {
  const worker = snapshot.records.workers.find(item => item.id === id)
  if (!worker) return toast('recordMissing')
  editor('fireWorker', 'markFired', `<strong>${escape(worker.name)}</strong><p>${t('fireWorkerHelp')}</p>`, id, 'markFired')
}

function recoverWorkers() {
  const workers = snapshot.firedWorkers.slice().sort((a, b) => a.name.localeCompare(b.name, language)).map(worker => {
    const groups = groupNames(worker, snapshot.records.groups).join(', ')
    return { ...worker, name: groups ? `${worker.name} (${groups})` : worker.name }
  })
  editor('recoverWorker', 'recoverWorkers',
    `<label>${t('worker')}<select name="workerId" required>${options(workers, '', 'chooseWorker')}</select></label>`, '', 'recoverWorker')
}

function groupEdit(id) {
  const item = snapshot.records.groups.find(item => item.id === id) ?? {}
  editor('group', id ? 'editGroup' : 'addGroup', nameInput(item.name) + limitInput(item.limit), id)
}

function templateEdit(id) {
  const item = snapshot.records.periodTemplates.find(item => item.id === id) ?? {}
  editor('periodTemplate', id ? 'editTemplate' : 'addTemplate', nameInput(item.name) +
    field('start', 'start', item.start, 'date', 'required min="1000-01-01" max="9999-12-31"'), id)
}

function workerPeriodEdit(id) {
  const worker = snapshot.records.workers.find(item => item.id === id)
  if (!worker) return toast('recordMissing')
  editor('workerPeriod', worker.periodStart ? 'editPeriodStart' : 'setPeriodStart',
    `<strong>${escape(worker.name)}</strong>` + workerPeriodFields(worker, true), id)
}

function balanceEdit(id) {
  const workerId = main.querySelector('[data-filter="period-worker"]').value
  const period = findBalance(workerId).periods.find(period => period.id === id)
  const reset = period.vacationCeiling === null ? '' :
    `<label class="check"><input type="checkbox" name="resetRemaining">${t('resetRemaining')}</label>`
  editor('periodBalance', 'adjustBalance', `
    <p><strong>${escape(periodName(period))}</strong> · ${periodDates(period)}</p>
    <input type="hidden" name="periodId" value="${escape(id)}">
    ${field('remaining', 'setRemaining', '', 'number', 'min="0" step="1"')}
    <small>${t('remainingNow').replace('{days}', totalDays(period.remaining))}</small>
    ${reset}
    ${field('socialTaken', 'socialTaken', period.socialTaken, 'number', 'required min="0" step="1"')}
    <small>${t('socialTakenHelp')}</small>
    <div data-change-name hidden>${changeNameField()}</div>`, workerId)
  dialog.querySelector('[name="socialTaken"]').dataset.original = period.socialTaken
}

function vacationPeriodChoice(form, worker, previous, start, end) {
  const periods = annualVacationPeriods(snapshot.records, worker, previous, start > end ? start : end)
  const manual = periods.find(period => period.id === form.dataset.manualPeriod)
  return { periods, period: manual ?? periodOn(periods, start) }
}

function updateLeaveFields(form) {
  const worker = snapshot.records.workers.find(item => item.id === form.elements.workerId.value)
  const { start, end, kind, periodId } = form.elements
  const annual = kind.value === 'annual'
  const pickerVisible = Boolean(annual && worker)
  periodId.closest('.period-choice').hidden = !pickerVisible
  periodId.disabled = !pickerVisible
  periodId.required = pickerVisible
  setFormError(form, '')
  const entries = worker ? snapshot.records.vacations.filter(item =>
    item.workerId === worker.id && item.id !== form.dataset.id) : []
  const interrupted = annual && entries.some(item => interruptsVacation(item.kind) &&
    item.start <= end.value && item.end >= start.value)
  const help = form.querySelector('[data-leave-help]')
  help.textContent = annual ? interrupted ? t('interruptedHelp') : '' : t(kind.value + 'Help')
  help.hidden = !help.textContent
  if (!worker) return

  if (pickerVisible) {
    const previous = snapshot.records.vacations.find(item => item.id === form.dataset.id)
    const { periods, period } = vacationPeriodChoice(form, worker, previous, start.value, end.value)
    const selected = period?.id ?? ''
    const choices = periods.slice().reverse().map(period => ({ id: period.id, name: `${periodName(period)} · ${periodDates(period)}` }))
    periodId.innerHTML = options(choices, selected, 'choosePeriod')
    periodId.value = selected
    if (!periods.length) setFormError(form, 'workerNeedsPeriod')
    else if (!selected) setFormError(form, 'noPeriodForStart')
  } else if (movesWorkingYear(kind.value)) {
    const through = [today(), start.value, end.value].sort().at(-1)
    const periods = periodsFor(worker, entries, snapshot.records.settings.socialThreshold, through)
    if (!periodOn(periods, start.value)) setFormError(form, 'leaveOutsidePeriod')
  }
}

function vacationEdit(id, workerId) {
  const records = snapshot.records
  if (!records.workers.length) return toast('vacationNeedsRecords')
  const item = records.vacations.find(item => item.id === id)
  editor('vacation', item ? 'editVacation' : 'recordVacation',
    `<label>${t('worker')}<select name="workerId" required>${options(records.workers.slice().sort((a, b) => a.name.localeCompare(b.name, language)), item?.workerId ?? workerId, 'chooseWorker')}</select></label>
    <label>${t('leaveKind')}<select name="kind">${options(leaveKinds.map(id => ({ id, name: t(id) })), item?.kind ?? 'annual')}</select></label>
    ${dateRange(item ?? { start: today(), end: today() })}
    <small data-leave-help hidden></small>
    <div class="period-choice"><label>${t('period')}<select name="periodId"></select></label>
    <small>${t('periodHelp')}</small></div>`, id)
  const form = dialog.querySelector('form')
  if (item?.periodId) form.dataset.manualPeriod = item.periodId
  updateLeaveFields(form)
}

function importEditor() {
  editor('import', 'bulkAdd', `<div class="actions">${button('open-file', 'pickFile')}</div>
    ${textarea('names', 'workerRows', '', 'importHelp')}
    <label class="check"><input type="checkbox" name="header">${t('skipHeader')}</label>
    ${groupPicker()}${workerPeriodFields({})}`, '', 'import')
}

function setFormError(form, error) {
  form.querySelector('[role="alert"]').textContent = t(error)
}

async function submitForm(event) {
  const form = event.target
  const type = form.dataset.form
  if (!type) return
  event.preventDefault()
  if (form.dataset.saving || form.dataset.importingDates) return
  form.dataset.saving = 'yes'
  const submit = form.querySelector('button:not([type="button"])')
  submit.disabled = true
  setFormError(form, '')
  try {
    const data = new FormData(form)
    const value = Object.fromEntries(data)
    if (type === 'vacation' && (!value.start || !value.end)) {
      setFormError(form, value.start ? 'selectRangeEnd' : 'selectRangeStart')
      form.querySelector('[data-action="record-dates"]').focus()
      return
    }
    if (type === 'worker' || type === 'import') value.groups = data.getAll('groups')
    if (type === 'worker' || type === 'group') value.limit = value.limit === '' ? null : Number(value.limit)
    if (type === 'periodBalance') {
      value.socialTaken = Number(value.socialTaken)
      if (value.resetRemaining) value.remaining = null
      else if (value.remaining) value.remaining = Number(value.remaining)
      else delete value.remaining
    }
    if (type === 'settings') {
      value.socialThreshold = Number(value.socialThreshold)
      value.holidays = data.getAll('holidays')
    }
    if (type === 'import') {
      value.limit = null
      value.names = value.names.split(/\r?\n/).map(line => line.split('\t', 1)[0].trim()).filter(Boolean)
      if (value.header) value.names.shift()
    }
    const id = type === 'recoverWorker' ? value.workerId : form.dataset.id || undefined
    const result = await desktop.change({ revision: snapshot.revision, change: { type, id, value } })
    if (result.error === 'conflict') {
      const latest = await desktop.getRecords()
      if (!latest.error) setSnapshot(latest)
    }
    if (result.error) return setFormError(form, result.error)
    setSnapshot(result)
    if (dialog.open) dialog.close()
    render()
    toast('saved')
    main.querySelector('h1')?.focus()
  } finally {
    delete form.dataset.saving
    submit.disabled = false
  }
}

function applyFilter(input) {
  const filter = input.dataset.filter
  if (filter === 'date' && (!input.value || isRecordDate(input.value) && input.value <= today())) balanceDate = input.value
  if (filter === 'group') groupId = input.value
  if (filter === 'sort') sortBy = input.value
  if (filter === 'search') search = input.value
  if (filter === 'period-worker') {
    periodWorkerId = input.value
    render()
    main.querySelector('[data-filter="period-worker"]').focus()
  } else {
    document.querySelector('#worker-results').innerHTML = workerResults(snapshot.records, page === 'overview')
  }
}

document.addEventListener('submit', submitForm)
document.addEventListener('close', showUpdatePrompt, true)
document.addEventListener('change', event => {
  const source = event.target
  if (source.closest('#leave-filters')) {
    updateLeaveFilters()
    return
  }
  if (reportDialog.contains(source)) {
    if (source.name === 'allWorkers') {
      for (const input of source.form.querySelectorAll('[name="workerIds"]')) input.checked = source.checked
    }
    updateReportForm(source.form)
    setFormError(source.form, '')
    return
  }
  if (source.id === 'language') {
    language = source.value
    localStorage.setItem('language', language)
    notice.textContent = ''
    render()
    document.querySelector('#language').focus()
  }
  if (source.dataset.filter && source.dataset.filter !== 'search') applyFilter(source)
  const form = source.form
  if (source.name === 'templateId') {
    const template = snapshot.records.periodTemplates.find(item => item.id === source.value)
    if (template) {
      form.elements.periodName.value = template.name
      form.elements.periodStart.value = template.start
      setFormError(form, '')
    }
  }
  if (source.name === 'templateId' || source.name === 'periodStart') showChangeName(form?.elements.periodStart)
  if (source.name === 'resetRemaining') form.elements.remaining.disabled = source.checked
  if (form?.dataset.form === 'vacation') {
    if (source.name === 'workerId') {
      delete form.dataset.manualPeriod
      updateLeaveFields(form)
    }
    if (source.name === 'kind') updateLeaveFields(form)
    if (source.name === 'periodId') {
      form.dataset.manualPeriod = source.value
      setFormError(form, source.value ? '' : 'noPeriodForStart')
    }
  }
})
function showChangeName(input) {
  const field = input?.form?.querySelector('[data-change-name]')
  if (!field) return
  field.hidden = input.value === (input.dataset.original ?? input.defaultValue)
  field.querySelector('input').disabled = field.hidden
}

document.addEventListener('input', event => {
  if (event.target.dataset.filter === 'search') applyFilter(event.target)
  if (['periodStart', 'socialTaken'].includes(event.target.name)) showChangeName(event.target)
})
reportDialog.addEventListener('input', event => {
  const search = event.target
  if (search.name !== 'workerSearch') return
  const query = search.value.trim().toLocaleLowerCase(language)
  let visible = false
  for (const label of search.form.querySelectorAll('.report-worker-list label')) {
    label.hidden = !label.textContent.toLocaleLowerCase(language).includes(query)
    if (!label.hidden) visible = true
  }
  search.form.querySelector('[data-worker-empty]').hidden = visible
})
reportDialog.addEventListener('submit', saveReport)
reportDialog.addEventListener('cancel', event => {
  if (reportDialog.querySelector('form')?.dataset.saving) event.preventDefault()
})
dialog.addEventListener('cancel', event => {
  if (dialog.querySelector('form')?.dataset.saving) event.preventDefault()
})
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]')
  if (!target) return
  const { action, id } = target.dataset
  switch (action) {
    case 'page': {
      const fromNavigation = nav.contains(target)
      page = id
      render()
      if (fromNavigation) nav.querySelector('[aria-current]').focus()
      else main.querySelector('h1').focus()
      break
    }
    case 'retry-records': {
      target.disabled = true
      await loadRecords()
      const focusTarget = main.querySelector('[data-action="retry-records"]') ?? main.querySelector('h1')
      focusTarget.focus()
      break
    }
    case 'database-import': await importDatabase(target); break
    case 'data-folder': {
      const result = await desktop.openDataFolder()
      if (result?.error) toast(result.error)
      break
    }
    case 'new-worker': case 'edit-worker': workerEdit(id); break
    case 'fire-worker': fireWorker(id); break
    case 'recover-workers': recoverWorkers(); break
    case 'new-group': case 'edit-group': groupEdit(id); break
    case 'worker-periods':
      periodWorkerId = id
      page = 'periods'
      render()
      main.querySelector('h1').focus()
      break
    case 'worker-leave':
      leaveFilter = { workerId: id, mode: 'all', ...dateDefaults() }
      page = 'vacations'
      render()
      main.querySelector('#leave-filters [name="mode"]').focus()
      break
    case 'clear-leave-filters': {
      const filters = target.closest('#leave-filters')
      const defaults = { workerId: '', mode: 'all', ...dateDefaults() }
      for (const input of filters.querySelectorAll('input, select')) input.value = defaults[input.name]
      updateLeaveFilters()
      break
    }
    case 'open-report': openReport(id); break
    case 'close-report': if (!target.form.dataset.saving) reportDialog.close(); break
    case 'edit-worker-period': workerPeriodEdit(id); break
    case 'period-balance': balanceEdit(id); break
    case 'new-template': case 'edit-template': templateEdit(id); break
    case 'new-vacation': case 'edit-vacation': vacationEdit(id); break
    case 'vacation-for': vacationEdit('', id); break
    case 'delete-vacation': editor('deleteVacation', 'deleteVacation', `<p>${t('deleteHelp')}</p>`, id, 'delete'); break
    case 'import': importEditor(); break
    case 'open-file': {
      const form = target.form
      const result = await desktop.openWorkers()
      if (result.error) setFormError(form, result.error)
      else if (!result.canceled) form.elements.names.value = result.names.join('\n')
      break
    }
    case 'close': if (!target.form.dataset.saving) dialog.close(); break
    case 'record-dates': chooseRecordDates(target); break
    case 'open-repository': {
      event.preventDefault()
      const result = await desktop.openRepository()
      if (result?.error) toast(result.error)
      break
    }
    case 'update-check': await desktop.checkUpdate(); break
    case 'update-install': {
      if (updatePrompt.open) updatePrompt.close()
      const result = await desktop.installUpdate()
      if (result?.error) toast(result.error)
      break
    }
  }
})

async function initialize() {
  desktop.onUpdate(state => {
    updateState = state
    renderUpdate()
    showUpdatePrompt()
  })
  const [update] = await Promise.all([desktop.getUpdate(), loadRecords()])
  version = update.version
  if (updateState === 'idle') updateState = update.state
  renderUpdate()
  showUpdatePrompt()
}

render()
void initialize()
