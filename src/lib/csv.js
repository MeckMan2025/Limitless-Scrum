// CSV files that Excel and Sheets open as a sheet: the attendance sheet's
// download (attendanceGrid.js) and the App checks one (appCheckStats.js).
// Nothing is imported, so it can be tested on its own.

// A cell that starts with = + - @ is a formula to Excel; a leading ' keeps it
// text. Quotes are doubled, and every cell is quoted.
export function csvCell(v) {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

// lines: rows of cells. The byte-order mark tells Excel the file is UTF-8, so
// names with accents survive.
export function csvText(lines) {
  return '\uFEFF' + lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
