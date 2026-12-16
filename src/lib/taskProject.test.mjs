// Not in package.json's list of tests: node --test src/lib/taskProject.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeProjects, boardProjects, inProject } from './taskProject.js'

test('boardProjects: A-Z, one entry however it is capitalised or spaced', () => {
  assert.deepEqual(boardProjects([
    { project: 'Intake', status: 'todo' },
    { project: 'drive  train', status: 'doing' },
    { project: ' Drive Train ', status: 'todo' },
    { project: 'arm', status: 'todo' },
  ]), ['arm', 'drive train', 'Intake'])
})

test('boardProjects: tasks with no project add nothing', () => {
  assert.deepEqual(boardProjects([{ status: 'todo' }, { project: '', status: 'todo' }, { project: '  ', status: 'todo' }]), [])
  assert.deepEqual(boardProjects([]), [])
  assert.deepEqual(boardProjects(), [])
})

test('boardProjects counts the Done column but not completed tasks; activeProjects counts neither', () => {
  const tasks = [
    { project: 'Arm', status: 'done' },
    { project: 'Bumpers', status: 'completed' },
    { project: 'Climber', status: 'todo' },
  ]
  assert.deepEqual(boardProjects(tasks), ['Arm', 'Climber'])
  assert.deepEqual(activeProjects(tasks), ['Climber'])
})

test('inProject: every task when no project is chosen', () => {
  assert.equal(inProject({ project: 'Arm' }, ''), true)
  assert.equal(inProject({ project: '' }, ''), true)
  assert.equal(inProject({}, undefined), true)
})

test('inProject: ignores capitals and extra spaces', () => {
  assert.equal(inProject({ project: ' drive  TRAIN ' }, 'Drive Train'), true)
  assert.equal(inProject({ project: 'Drive' }, 'Drive Train'), false)
})

test('inProject: a task with no project is in none', () => {
  assert.equal(inProject({ project: '' }, 'Arm'), false)
  assert.equal(inProject({}, 'Arm'), false)
})
