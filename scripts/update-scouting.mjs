#!/usr/bin/env node
// Copy the FRC Scouting app into public/scouting/, where the Scouting tab
// shows it (served at /scrum/scouting/).
//
// The scouting app lives in its own repository, MeckMan2025/frc-scouting, and
// is copied here as it is, already built: one HTML file, its service worker
// (so it works with no internet), its manifest and icons. Change it there,
// then run this to bring the change in:
//
//   npm run update:scouting                 latest on GitHub (main)
//   npm run update:scouting -- v1.2         a tag, branch or commit on GitHub
//   npm run update:scouting -- ~/frc-scouting   a local copy, as it is on disk
//
// public/scouting/SOURCE.txt records which commit was copied.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'https://github.com/MeckMan2025/frc-scouting.git'
const FILES = ['FRC-Scouting.html', 'sw.js', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']
const DEST = resolve(fileURLToPath(new URL('../public/scouting', import.meta.url)))

const arg = process.argv[2] || 'main'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

let src = resolve(arg.replace(/^~(?=\/)/, process.env.HOME))
let temp = null
if (!existsSync(src) || !statSync(src).isDirectory()) {
  temp = mkdtempSync(join(tmpdir(), 'frc-scouting-'))
  src = temp
  git(temp, 'init', '-q')
  git(temp, 'fetch', '-q', '--depth', '1', REPO, arg)
  git(temp, 'checkout', '-q', 'FETCH_HEAD')
}

try {
  const missing = FILES.filter(f => !existsSync(join(src, f)))
  if (missing.length) throw new Error(`Not the built scouting app (missing ${missing.join(', ')}): ${src}`)

  const commit = git(src, 'rev-parse', 'HEAD')
  const subject = git(src, 'log', '-1', '--format=%s')
  const dirty = !temp && git(src, 'status', '--porcelain', '--', ...FILES) !== ''

  mkdirSync(DEST, { recursive: true })
  for (const f of FILES) copyFileSync(join(src, f), join(DEST, f))
  writeFileSync(join(DEST, 'SOURCE.txt'),
    `Copied from ${REPO}\n` +
    `commit ${commit}${dirty ? ' plus uncommitted changes' : ''}\n` +
    `${subject}\n` +
    `Update with: npm run update:scouting (see scripts/update-scouting.mjs)\n`)

  console.log(`public/scouting/ now holds frc-scouting ${commit.slice(0, 7)}${dirty ? ' (plus uncommitted changes)' : ''}: ${subject}`)
} finally {
  if (temp) rmSync(temp, { recursive: true, force: true })
}
