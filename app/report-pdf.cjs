const { app, BrowserWindow, dialog } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const { isRecordDate } = require('./periods.mjs')
const { reportPageSizes } = require('./reports.mjs')

const page = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>rVacation</title>
<style>
  body { margin: 0; font: 10.5pt/1.4 "Segoe UI", system-ui, sans-serif; color: #172620; }
  h1 { margin: 0 0 7pt; font-size: 19pt; line-height: 1.15; break-after: avoid; }
  p { margin: 0 0 4pt; overflow-wrap: anywhere; }
  .details { margin-bottom: 12pt; break-inside: avoid; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { padding: 5pt 6pt; border: 0.75pt solid #798b81; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #dce8e1; font-size: 9pt; }
  tbody tr:nth-child(even) { background: #f0f4f2; }
  .number { text-align: right; font-variant-numeric: tabular-nums; }
  .compact { font-size: 9pt; }
  .compact h1 { font-size: 16pt; }
  .compact th, .compact td { padding: 4pt; }
  .compact th { font-size: 7.5pt; padding-inline: 3pt; }
  .monochrome { color: #000; }
  .monochrome th, .monochrome td { border-color: #000; }
  .monochrome th, .monochrome tbody tr:nth-child(even) { background: white; }
</style>
<body></body>`

const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])

function reportMarkup({ title, details, columns, rows, empty }) {
  const weights = {
    worker: 1.65, leaveKind: 1.4, period: 1.08, start: 1.12, end: 1.12, groups: 1.3,
    used: 1.18, remaining: 0.98, limit: 0.76, days: 0.65, offsetDays: 0.98, socialDays: 1.2,
  }
  const numeric = new Set(['used', 'remaining', 'limit', 'days', 'offsetDays', 'socialDays', 'returnedDays'])
  const total = columns.reduce((sum, { key }) => sum + (weights[key] ?? 0.85), 0)
  const widths = columns.map(({ key }) => `<col style="width: ${(weights[key] ?? 0.85) / total * 100}%">`).join('')
  const cell = (tag, text, attributes = '') => `<${tag}${attributes}>${escape(text)}</${tag}>`
  const headers = columns.map(({ key, label }) => cell('th', label, ` scope="col"${numeric.has(key) ? ' class="number"' : ''}`))
  const body = rows.map(row => `<tr>${row.map((text, index) =>
    cell('td', text, numeric.has(columns[index].key) ? ' class="number"' : '')).join('')}</tr>`).join('')
  return `<h1>${escape(title)}</h1><div class="details">${details.map(text => cell('p', text)).join('')}</div>
    ${rows.length ? `<table><colgroup>${widths}</colgroup><thead><tr>${headers.join('')}</tr></thead>
      <tbody>${body}</tbody></table>` :
      cell('p', empty)}`
}

async function saveReport(parent, report) {
  const { start, end } = report.dates
  const pageSize = reportPageSizes.includes(report.paperSize) ? report.paperSize : 'A4'
  const landscape = report.orientation === 'landscape' ||
    (report.orientation !== 'portrait' && report.columns.length > (pageSize === 'A5' ? 4 : 5))
  const compact = pageSize === 'A5' || (!landscape && report.columns.length > 7)
  const monochrome = report.monochrome === true
  const suffix = isRecordDate(start) && isRecordDate(end) ? (start === end ? `-${start}` : `-${start}_${end}`) : ''
  const result = await dialog.showSaveDialog(parent, {
    defaultPath: path.join(app.getPath('documents'), `rVacation${suffix}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (result.canceled) return { canceled: true }

  const printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  printWindow.webContents.on('will-navigate', event => event.preventDefault())
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
    const markup = reportMarkup(report)
    await printWindow.webContents.executeJavaScript(`
      document.documentElement.lang = ${JSON.stringify(report.language)};
      document.title = ${JSON.stringify(report.title)};
      document.body.classList.toggle('compact', ${compact});
      document.body.classList.toggle('monochrome', ${monochrome});
      document.body.innerHTML = ${JSON.stringify(markup)};
      document.fonts.ready;
    `)
    const pdf = await printWindow.webContents.printToPDF({
      pageSize,
      landscape,
      printBackground: !monochrome,
      margins: pageSize === 'A5' ? { top: 0.38, bottom: 0.45, left: 0.35, right: 0.35 } :
        { top: 0.5, bottom: 0.55, left: 0.5, right: 0.5 },
      displayHeaderFooter: true,
      generateTaggedPDF: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="width: 100%; text-align: center; font: 9pt sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    })
    const staging = await fs.mkdtemp(path.join(path.dirname(result.filePath), '.rvacation-'))
    try {
      const file = path.join(staging, 'report.pdf')
      await fs.writeFile(file, pdf)
      await fs.rename(file, result.filePath)
    } finally {
      await fs.rm(staging, { recursive: true, force: true })
    }
    return { canceled: false }
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy()
  }
}

module.exports = { saveReport }
