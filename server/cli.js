// Account chores from the robotics server's shell, for when nobody can do them
// in the app: the very first account, and getting a lead back in.
//
//   node server/cli.js create-user <email> "<name>" [roles]
//                                                an account with a temporary password, printed
//                                                once, that must be changed at the first sign-in
//                                                (roles comma-separated, e.g. "Co-Founder")
//   node server/cli.js reset <email>             a temporary password, printed once, that must
//                                                be changed at the next sign-in
//   node server/cli.js approve <email> [roles]   invite an address; only of use while sign-up is
//                                                switched on (ALLOW_SIGNUP=1, see auth.js)
//   node server/cli.js list                      accounts and invitations
//   node server/cli.js agent-key                 a new key for the suggestion agent, printed once
//                                                (the old one stops working); `agent-key off` removes it
//   node server/cli.js plan-approver [list | add <email> | remove <email>]
//                                                who approves plans and presses Go live (planRules.js)
//   node server/cli.js audit [--table suggestions] [--since 2d] [--caller <id or name>]
//                              [--method DELETE] [--limit 200] [--rows] [--json]
//                                                who wrote what, newest first (audit.js; kept 90
//                                                days); --rows also shows what deleted rows held
//
// On the robotics server, inside the running container:
//   sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js create-user someone@example.org "Pat Lead" Co-Founder

import { randomBytes, randomUUID } from 'node:crypto'
import { accountRoles } from '../src/lib/inviteRoles.js'
import { pool, migrate, readTable, lockTable, putRow, transaction } from './db.js'
import { createUser, findUserByEmail, hashPassword, signupAllowed } from './auth.js'
import { makeAgentKey, removeAgentKey } from './agent.js'
import { KNOWN_TAGS as KNOWN_ROLES, newUnknownRoles, unknownMessage } from '../src/lib/roleCatalog.js'
import { readAudit } from './audit.js'
import { BUILT_IN_APPROVERS, approverEntries, addApprover, removeApprover, bindBuiltInApprovers, allApprovers } from './planRules.js'

const [cmd, emailArg, ...rest] = process.argv.slice(2)
const email = String(emailArg || '').trim().toLowerCase()
const roles = rest[0]
// A temporary password: 12 characters, never stored, printed once.
const temporaryPassword = () => randomBytes(9).toString('base64url')

async function main() {
  await migrate()
  if (cmd === 'create-user') {
    const name = String(rest[0] || '').trim()
    // Roles read the way an invitation's are, and as admin-create-user reads
    // them (accountRoles in src/lib/inviteRoles.js): "member"/"teammate" are
    // access levels, not tags, "Guest" alone is guest, and 'lead' is the
    // profile's role, never a tag.
    const { role: given, tags, tier } = accountRoles(rest[1])
    if (!email.includes('@') || !name) {
      console.error('Usage: node server/cli.js create-user <email> "<name>" [roles, comma-separated]')
      process.exitCode = 1
      return
    }
    // Only roles from the team's list, as `approve` and admin-create-user check.
    const unknown = newUnknownRoles('', rest[1] || '')
    if (unknown.length) { console.error(`${unknownMessage(unknown)}. Roles: ${[...KNOWN_ROLES].join(', ')}`); process.exitCode = 1; return }
    if (await findUserByEmail(email)) {
      console.error(`${email} already has an account. To get them back in: node server/cli.js reset ${email}`)
      process.exitCode = 1
      return
    }
    // The same account and profile User Management's Add Member makes
    // (admin-create-user in functions.js), with the roles set at once.
    const temp = temporaryPassword()
    const user = await createUser(email, temp)
    await transaction(async (db) => {
      await lockTable(db, 'profiles')
      await putRow(db, 'profiles', {
        id: user.id,
        display_name: name,
        email,
        role: given,
        authority_tier: tier,
        function_tags: tags,
        must_change_password: true,
        created_at: new Date().toISOString(),
      })
    })
    console.log(`${name} <${email}> can sign in${tags.length ? ` as ${tags.join(', ')}` : ''}.`)
    console.log(`Temporary password (shown once; they choose their own at the first sign-in): ${temp}`)
    return
  }
  if (cmd === 'approve' && email.includes('@')) {
    const unknown = newUnknownRoles('', roles)
    if (unknown.length) { console.error(`${unknownMessage(unknown)}. Roles: ${[...KNOWN_ROLES].join(', ')}`); process.exitCode = 1; return }
    await transaction(async (db) => {
      await lockTable(db, 'approved_emails')
      const existing = (await readTable(db, 'approved_emails')).find((r) => String(r.email).toLowerCase() === email)
      const row = { ...(existing || { id: randomUUID(), created_at: new Date().toISOString() }), email, role: roles || existing?.role || 'member' }
      await putRow(db, 'approved_emails', row)
    })
    console.log(`${email} is invited${roles ? ` as ${roles}` : ''}.`)
    if (!signupAllowed()) console.log('Sign-up is switched off, so an invitation lets nobody in: use create-user instead.')
    console.log('(Open browsers see this after a reload.)')
    return
  }
  if (cmd === 'reset' && email.includes('@')) {
    const user = await findUserByEmail(email)
    if (!user) { console.error(`No account for ${email}.`); process.exitCode = 1; return }
    const temp = temporaryPassword()
    await pool.query('update auth_users set password_hash = $2, updated_at = now() where id = $1', [user.id, await hashPassword(temp)])
    await pool.query('update auth_refresh_tokens set revoked_at = now() - interval \'1 minute\' where user_id = $1', [user.id])
    await transaction(async (db) => {
      await lockTable(db, 'profiles')
      const p = (await readTable(db, 'profiles')).find((r) => String(r.id) === user.id)
      if (p) await putRow(db, 'profiles', { ...p, must_change_password: true })
    })
    console.log(`Temporary password for ${email} (shown once): ${temp}`)
    return
  }
  if (cmd === 'list') {
    const { rows } = await pool.query('select email, created_at, last_sign_in_at from auth_users order by email')
    console.log('Accounts:')
    for (const u of rows) console.log(`  ${u.email}  created ${u.created_at.toISOString().slice(0, 10)}  last sign-in ${u.last_sign_in_at?.toISOString().slice(0, 10) || 'never'}`)
    console.log('Invited:')
    for (const a of await readTable(pool, 'approved_emails')) console.log(`  ${a.email}  ${a.role || 'member'}`)
    return
  }
  if (cmd === 'plan-approver') {
    // emailArg is the verb here: plan-approver [list | add <email> | remove <email>]
    // Approvers are accounts (planRules.js): add binds the address to its account's id.
    const verb = email || 'list'
    const addr = String(roles || '').trim().toLowerCase()
    if ((verb === 'add' || verb === 'remove') && !addr.includes('@')) {
      console.error(`Usage: node server/cli.js plan-approver ${verb} <email>`); process.exitCode = 1; return
    }
    if (!['add', 'remove', 'list'].includes(verb)) {
      console.error('Usage: node server/cli.js plan-approver [list | add <email> | remove <email>]'); process.exitCode = 1; return
    }
    await bindBuiltInApprovers()
    if (verb === 'add') {
      const entry = await addApprover(addr)
      if (entry.id) {
        // Binding trusts whoever holds the address now: show who that is.
        const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${entry.id}` }))).find((r) => String(r.id) === entry.id)
        console.log(`${addr} is bound to account ${entry.id} (${p?.display_name || 'no profile yet'}). Check that this is them.`)
      } else {
        console.log(`${addr} has no account yet, so it approves nothing for now. Once they have signed up, run\n`
          + `  node server/cli.js plan-approver add ${addr}\nagain to bind it to their account.`)
      }
    } else if (verb === 'remove') {
      if (BUILT_IN_APPROVERS.includes(addr)) console.log(`${addr} is built in (server/planRules.js); it stays.`)
      await removeApprover(addr)
    }
    console.log('Plan approvers (they approve plans and put releases live on the Suggestions page):')
    const entries = await approverEntries()
    for (const e of await allApprovers()) {
      const bound = entries.find((x) => x.email === e)?.id
      console.log(`  ${e}${BUILT_IN_APPROVERS.includes(e) ? '  (built in)' : ''}${bound ? '' : '  (PENDING: no account bound yet; approves nothing)'}`)
    }
    return
  }
  if (cmd === 'audit') {
    const args = process.argv.slice(3)
    const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
    const known = new Set(['--table', '--since', '--caller', '--method', '--limit', '--rows', '--json'])
    const bad = args.find((a, i) => a.startsWith('--') && !known.has(a))
    if (bad) { console.error(`Unknown option ${bad}. Usage: node server/cli.js audit [--table t] [--since 2d] [--caller who] [--method DELETE] [--limit n] [--rows] [--json]`); process.exitCode = 1; return }
    const entries = await readAudit({ table: opt('table'), since: opt('since') || '2d', caller: opt('caller'), method: opt('method'), limit: opt('limit') })
    if (args.includes('--json')) { console.log(JSON.stringify(entries, null, 2)); return }
    if (!entries.length) { console.log('No entries.'); return }
    for (const e of entries) {
      const who = e.caller ? `${e.name || '?'}${e.team ? ` [${e.team}]` : ''} ${e.caller}` : 'signed out'
      const ids = (e.row_ids || []).slice(0, 10).join(', ') + (e.row_count > 10 ? `, ... (${e.row_count})` : '')
      console.log(`${e.ts.toISOString()}  ${e.method.padEnd(6)} ${e.target}  ${e.status}  ${who}  rows=${e.row_count}${ids ? `  ${ids}` : ''}`)
      if (args.includes('--rows') && e.deleted) for (const r of e.deleted) console.log(`    deleted: ${JSON.stringify(r)}`)
    }
    console.log(`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}, newest first.`)
    return
  }
  if (cmd === 'agent-key') {
    if (emailArg === 'off') {
      await removeAgentKey()
      console.log('The suggestion agent key is removed; the agent can no longer read suggestions.')
      return
    }
    console.log(`Suggestion agent key (shown once; any older key stops working): ${await makeAgentKey()}`)
    console.log('Put it in the Keychain of the Mac that runs the agent (tools/suggestion-agent/README.txt).')
    return
  }
  console.log('Usage: node server/cli.js create-user <email> "<name>" [roles] | reset <email> | list | approve <email> [roles] | agent-key [off] | plan-approver [list | add <email> | remove <email>] | audit [--table t] [--since 2d] [--caller who] [--method m] [--rows] [--json]')
  process.exitCode = 1
}

main().catch((e) => { console.error(e.message); process.exitCode = 1 }).finally(() => pool.end())
