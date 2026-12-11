// Manufacturing is a Technical job: on the Org Chart and in the role pickers.
// (Task teams and attendance groups are built from DEPARTMENTS, so they follow.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS, PICKER_ROLES, ROLE_DESC, CATALOG_ROLES, roleLabel } from './orgRoles.js'

test('Manufacturing sits under Technical, and only there', () => {
  const homes = DEPARTMENTS.filter(d => d.roles.some(r => r.tag === 'Manufacturing')).map(d => d.label)
  assert.deepEqual(homes, ['Technical'])
  assert.equal(CATALOG_ROLES.filter(r => r.tag === 'Manufacturing').length, 1)
  assert.ok(PICKER_ROLES.includes('Manufacturing'))
  assert.match(ROLE_DESC.Manufacturing, /parts/)
  assert.equal(roleLabel('Manufacturing'), 'Manufacturing')
})

test('"Technical", not "Mechanical", for the department and its leads (1.8.0)', () => {
  assert.equal(DEPARTMENTS.find(d => d.key === 'hardware').label, 'Technical')
  assert.equal(roleLabel('Technical Lead'), 'Technical Lead')
  assert.equal(roleLabel('Co-Technical Lead'), 'Co-Technical Lead')
  assert.equal(roleLabel('Assembly/Building'), 'Building/Assembly')
  assert.match(ROLE_DESC['Co-Technical Lead'], /Technical Lead/)
})
