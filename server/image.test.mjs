// The Docker image has every file the server imports. Run: npm run test:server
//
// v1.4.1 crash-looped on the preview: the server imported src/lib files the
// Dockerfile never copied, and nothing noticed until the container started.
// This builds the runtime stage's file tree from the Dockerfile's own COPY
// lines (server/node_modules stands in for its `npm ci`) and loads every
// server module in it. ESM links all static imports before any code runs, so
// a missing file or package fails with ERR_MODULE_NOT_FOUND straight away;
// past that point, index.js and cli.js stop at the database, which this points
// nowhere.

import { test } from 'node:test'
import assert from 'node:assert'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// The COPY lines of the last stage (the one that runs), with WORKDIR.
// --from=<stage> copies come from an earlier build stage (dist/), not from
// this repository, and the server does not import them.
export function runtimeCopies(dockerfile) {
  const lines = dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/).map((l) => l.trim())
  const last = lines.map((l, i) => (/^FROM\s/i.test(l) ? i : -1)).filter((i) => i >= 0).pop()
  let workdir = '/'
  const copies = []
  for (const line of lines.slice(last + 1)) {
    const m = /^(\w+)\s+(.*)$/.exec(line)
    if (!m) continue
    const [, cmd, rest] = m
    if (/^WORKDIR$/i.test(cmd)) workdir = rest.trim()
    if (!/^(COPY|ADD)$/i.test(cmd)) continue
    const words = rest.trim().startsWith('[') ? JSON.parse(rest) : rest.trim().split(/\s+/)
    if (words.some((w) => w.startsWith('--from='))) continue
    const args = words.filter((w) => !w.startsWith('--'))
    const dest = args.pop()
    copies.push({ srcs: args, dest, workdir })
  }
  return copies
}

// .dockerignore, roughly: the patterns this repository uses are plain paths.
const ignored = (rel) => {
  const pats = existsSync(join(ROOT, '.dockerignore'))
    ? readFileSync(join(ROOT, '.dockerignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    : []
  return pats.some((p) => rel === p || rel.startsWith(p + '/') || basename(rel) === p)
}

// The image's /app, as a folder: only what the COPY lines put there.
export function buildTree(dockerfile, into) {
  for (const { srcs, dest, workdir } of runtimeCopies(dockerfile)) {
    const absDest = dest.startsWith('/') ? dest : join(workdir, dest)
    const app = workdir === '/' ? '/' : workdir
    if (!absDest.startsWith(app)) continue // outside the app folder
    const target = join(into, absDest.slice(app.length))
    for (const src of srcs) {
      const from = join(ROOT, src)
      if (!existsSync(from)) throw new Error(`Dockerfile copies ${src}, which does not exist`)
      const isDir = statSync(from).isDirectory()
      const to = isDir || !dest.endsWith('/') ? target : join(target, basename(src))
      mkdirSync(isDir ? to : dirname(to), { recursive: true })
      cpSync(from, to, {
        recursive: true,
        filter: (f) => { const rel = f.slice(ROOT.length + 1); return !rel || !ignored(rel) },
      })
    }
  }
  // RUN cd server && npm ci --omit=dev: the installed packages.
  if (existsSync(join(into, 'server')) && existsSync(join(ROOT, 'server/node_modules'))) {
    symlinkSync(join(ROOT, 'server/node_modules'), join(into, 'server/node_modules'), 'dir')
  }
}

// Load one module inside the tree; resolves with the error code, or 'ok'.
function load(tree, rel) {
  const code = `import(${JSON.stringify('./' + rel)}).then(
    () => console.log('RESULT ok'),
    (e) => console.log('RESULT ' + (e.code || e.name) + ' ' + String(e.message).split('\\n')[0]))`
  return new Promise((resolve) => {
    execFile(process.execPath, ['-e', code], {
      cwd: tree, timeout: 20000,
      // A database that can't be there, and a port nobody else wants.
      env: { PATH: process.env.PATH, NODE_ENV: 'production', PGHOST: join(tree, 'no-database'), PGPORT: '1', PGCONNECT_TIMEOUT: '2', PORT: '0', UPLOAD_DIR: join(tree, 'uploads') },
    }, (err, stdout, stderr) => {
      const line = String(stdout).split('\n').find((l) => l.startsWith('RESULT ')) || ''
      const text = line.slice(7) || `no result (${err?.killed ? 'timed out' : 'exited'}): ${String(stderr).split('\n').find((l) => /Error/.test(l)) || ''}`
      resolve(text)
    })
  })
}

const serverModules = (tree) => readdirSync(join(tree, 'server'))
  .filter((f) => /\.(m?js)$/.test(f) && !/\.test\.mjs$/.test(f) && !/^test-/.test(f))
  .map((f) => `server/${f}`)

async function missingImports(dockerfile) {
  const tree = mkdtempSync(join(tmpdir(), 'scrum-image-'))
  try {
    buildTree(dockerfile, tree)
    const results = await Promise.all(serverModules(tree).map(async (m) => [m, await load(tree, m)]))
    return results.filter(([, r]) => /ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT|no result/.test(r) || /does not provide an export/.test(r))
  } finally {
    rmSync(tree, { recursive: true, force: true })
  }
}

test('the image has every file and package each server module imports', { timeout: 120000 }, async () => {
  const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8')
  const copies = runtimeCopies(dockerfile)
  assert.ok(copies.some((c) => c.srcs.includes('server/')), 'the runtime stage copies server/')
  const missing = await missingImports(dockerfile)
  assert.deepStrictEqual(missing, [], 'missing from the image:\n' + missing.map(([m, r]) => `  ${m}: ${r}`).join('\n'))
})

test('it notices: an image without src/ fails', { timeout: 120000 }, async () => {
  // The server imports shared modules from src/lib and src/data; drop their COPY lines.
  const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8')
    .split('\n').filter((l) => !/^COPY\s+src\//.test(l)).join('\n')
  const missing = await missingImports(dockerfile)
  assert.ok(missing.length > 0, 'an image missing src/ must be caught')
  assert.ok(missing.some(([m]) => m === 'server/index.js'), 'index.js is among them: ' + missing.map(([m]) => m).join(', '))
  assert.ok(missing.every(([, r]) => /ERR_MODULE_NOT_FOUND/.test(r)), missing.map(([, r]) => r).join('\n'))
})
