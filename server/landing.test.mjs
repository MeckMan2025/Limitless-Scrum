// A fresh browser's landing tab (src/lib/teamDoc.js, src/lib/features.js).
//
// QA saw one fresh sign-in in four land on the Main board with Home switched
// on. The team's switches arrived between a render and its effects:
//   - teamDoc's use() took its value at the first render and started
//     listening only in its effect, so an answer in between was never seen;
//   - App decided the landing tab from that render's copy of the switches
//     (Home off, the default) while featuresKnown() already said true.
// Here the real teamDoc.js and features.js run with React's hooks replaced by
// a stand-in whose effects run only when the test says, so that moment can be
// made to happen every time. Bundled with esbuild (Vite's own), with the
// Supabase client and the auth headers stubbed.
//
//   npm run test:server   (or: node --test server/landing.test.mjs)

import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// The stand-ins, shared through globalThis so each test can drive them.
const STUBS = {
  react: `
    const S = globalThis.__react
    export function useState(init) {
      const cell = { value: typeof init === 'function' ? init() : init }
      S.states.push(cell)
      return [cell.value, (n) => { cell.value = typeof n === 'function' ? n(cell.value) : n }]
    }
    export function useEffect(fn) { S.effects.push(fn) }
    export function useMemo(fn) { return fn() }
  `,
  supabase: `
    export const supabase = {
      auth: { onAuthStateChange(cb) { globalThis.__auth.push(cb); return { data: { subscription: { unsubscribe() {} } } } } },
      channel() { const c = { on() { return c }, subscribe() { return c } }; return c },
    }
  `,
  restHeaders: `export const restHeaders = (extra) => ({ ...(extra || {}) })`,
}

let lib
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scrum-landing-'))
  const out = join(dir, 'lib.mjs')
  await build({
    stdin: {
      contents: `export * from './src/lib/features.js'; export { teamDoc } from './src/lib/teamDoc.js'`,
      resolveDir: ROOT, loader: 'js',
    },
    bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent',
    define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://test.invalid/api"' },
    plugins: [{
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }))
        b.onResolve({ filter: /\/supabase$/ }, () => ({ path: 'supabase', namespace: 'stub' }))
        b.onResolve({ filter: /\/restHeaders$/ }, () => ({ path: 'restHeaders', namespace: 'stub' }))
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }))
      },
    }],
  })
  lib = out
})

// A fresh browser: nothing stored, nobody listening, the server's answer
// held until the test lets it go.
async function freshBrowser(answer) {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear(),
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.__react = { states: [], effects: [] }
  globalThis.__auth = []
  let release
  const held = new Promise((r) => { release = r })
  globalThis.fetch = async () => { await held; return { ok: true, status: 200, json: async () => answer } }
  // A new copy of the modules each time: they keep their state at the top.
  const m = await import(`${pathToFileURL(lib).href}?${Math.random()}`)
  const tick = () => new Promise((r) => setTimeout(r, 0))
  return {
    m,
    signIn: () => globalThis.__auth.forEach((cb) => cb('SIGNED_IN')),
    answer: async () => { release(); await tick(); await tick() },
    runEffects: () => { const e = globalThis.__react.effects.splice(0); e.forEach((f) => f()) },
    states: globalThis.__react.states,
  }
}

test("teamDoc's use(): an answer between the first render and its effect is still seen", async () => {
  const b = await freshBrowser([{ data: { home: true } }])
  b.signIn()
  const doc = b.m.teamDoc('feature_switches', 'scrum-features')
  assert.deepEqual(doc.use(), {}, 'first render: nothing known yet')
  await b.answer() // the team's switches land before the effect has run
  b.runEffects()
  assert.deepEqual(b.states.at(-1).value, { home: true }, 'the component takes the answer once it listens')
})

test('the landing tab: Home on, the answer landing mid-render, stays on Home', async () => {
  const b = await freshBrowser([{ data: { home: true } }])
  b.signIn()
  const stale = b.m.getFeatures() // what a render holds before the answer
  assert.equal(stale.home, false, 'the defaults have Home off')
  assert.equal(b.m.tabToOpen('home'), null, 'nothing moves before the switches are known')
  await b.answer()
  assert.equal(b.m.featuresKnown(), true)
  assert.equal(b.m.tabToOpen('home'), null, 'Home is on: stay')
  // The old check, on the render's copy, with the switches now known:
  assert.equal(b.m.tabOn(stale, 'home'), false, 'would have moved this fresh browser to Main')
})

test('the landing tab: Home off goes to Main, and no row at all is Home off', async () => {
  for (const answer of [[{ data: { home: false } }], []]) {
    const b = await freshBrowser(answer)
    b.signIn()
    await b.answer()
    assert.equal(b.m.tabToOpen('home'), 'main', JSON.stringify(answer))
  }
})

test('a page whose feature is off goes to Home when Home is on', async () => {
  const b = await freshBrowser([{ data: { home: true, calendar: false } }])
  b.signIn()
  await b.answer()
  assert.equal(b.m.tabToOpen('calendar'), 'home')
  assert.equal(b.m.tabToOpen('settings'), null, 'always-on pages stay')
})
