// No async callbacks on supabase.auth.onAuthStateChange.
//
// supabase-js calls these while holding its auth lock and waits for them. One
// that awaits anything going through supabase (a query, getSession) waits on
// the lock it is running inside, and the app's start-up never finishes: on a
// reload the signed-in name never arrived, and Suggestions showed Pending (0).
// Do the work in a setTimeout from a plain callback instead (UserContext.jsx).
//
//   node scripts/check-auth-listeners.mjs   (also: npm run test:auth-listeners)

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (/\.(jsx?|mjs|tsx?)$/.test(name)) files.push(path)
  }
}
walk(join(ROOT, 'src'))

const bad = []
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(/onAuthStateChange\(\s*async\b/g)) {
    const line = text.slice(0, m.index).split('\n').length
    bad.push(`${relative(ROOT, file)}:${line}`)
  }
}

if (bad.length) {
  console.error('An onAuthStateChange callback is async; it can deadlock supabase-js start-up:')
  for (const b of bad) console.error(`  ${b}`)
  console.error('Make the callback synchronous and run the async work in a setTimeout.')
  process.exit(1)
}
console.log(`onAuthStateChange callbacks: none async (${files.length} files checked)`)
