// Manufacturing is a Mechanical job: on the Org Chart and in the role pickers.
// (Task teams and attendance groups are built from DEPARTMENTS, so they follow.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS, PICKER_ROLES, ROLE_DESC, CATALOG_ROLES, roleLabel } from './orgRoles.js'

test('Manufacturing sits under Mechanical, and only there', () => {
  const homes = DEPARTMENTS.filter(d => d.roles.some(r => r.tag === 'Manufacturing')).map(d => d.label)
  assert.deepEqual(homes, ['Mechanical'])
  assert.equal(CATALOG_ROLES.filter(r => r.tag === 'Manufacturing').length, 1)
  assert.ok(PICKER_ROLES.includes('Manufacturing'))
  assert.match(ROLE_DESC.Manufacturing, /parts/)
  assert.equal(roleLabel('Manufacturing'), 'Manufacturing')
})
