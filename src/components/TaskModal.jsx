import { useMemberNames, useMentorNames } from '../hooks/useMemberNames'
import { SIDES, boardsForSides, boardSides, boardForSide, sideKeyForBoard, UP_FOR_GRABS, EVERYONE } from '../lib/taskTeams'
import { useState, useRef } from 'react'
import { X, ArrowLeft, Search } from 'lucide-react'
import ProjectPicker from './ProjectPicker'
import { cleanProject, taskLabel } from '../lib/taskProject'
import { GuidePicker } from './Guides'

// These two answer "who's on it" by themselves, so picking one clears the names.
const SPECIALS = [
  { value: UP_FOR_GRABS, label: '🙋 Up for Grabs' },
  { value: EVERYONE, label: '👥 Everyone (whole team)' },
]
const isSpecial = (v) => SPECIALS.some(sp => sp.value === v)

// Enough to break a big task into steps; past this it should be its own tasks.
const MAX_SUBTASKS = 30

const SKILL_OPTIONS = [
  'Programming', 'CAD', 'Mechanical', 'Electronics', 'Design',
  'Presentation', 'Testing', 'Documentation', 'Business', 'Strategy'
]


// showGuides: Office is on and this person can use it. Without it a task keeps
// the guides it has. currentBoard: where a new task lands with no side picked.
function TaskModal({ task, onSave, onClose, requestMode, isLead, isTeam, backToPerson, onBackToPerson, projects = [], boards, showGuides, currentBoard }) {
  // The sides to pick from: this team's boards, by their current names
  // (taskTeams.js). Without a board list (no-account previews), the three first ones.
  const sideOptions = boards ? boardSides(boards) : SIDES
  // A task's stored sides, as the options' keys: an older 'technical' is the
  // hardware side; a deleted board's side is dropped.
  const knownSides = (keys) => [...new Set((keys || []).map(k => sideKeyForBoard(boardForSide(k))))]
    .filter(k => sideOptions.some(o => o.key === k))
  const memberNames = useMemberNames()
  const mentorNames = useMentorNames()
  const [formData, setFormData] = useState({
    title: task?.title || '',
    project: task?.project || '',
    description: task?.description || '',
    status: task?.status || 'todo',
    // One list for everyone on the task. Older tasks carry a single name.
    assignees: task?.assignees?.length
      ? task.assignees
      : [task?.assignee].filter(Boolean),
    sides: knownSides(task?.sides),
    dueDate: task?.dueDate || '',
    mentor: task?.mentor || '',
    // Optional: the one person responsible for the task, by name like the
    // assignees. They need not be one of the assignees.
    lead: task?.lead || '',
    skills: task?.skills || [],
    // Office documents that explain the task, by id (lib/guides.js).
    guides: task?.guides || [],
    // Smaller steps inside the task, ticked off here: [{ id, name, description, done }].
    subtasks: task?.subtasks || [],
    priority: task?.priority || 'medium',
  })
  // What's typed in "Find a teammate". Not in formData, so it is never saved
  // with the task.
  const [personSearch, setPersonSearch] = useState('')
  const [showErrors, setShowErrors] = useState(false)
  // Set once a valid form is handed to onSave, so a double click (or the top
  // and bottom buttons both) can't make the task twice.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)

  // Everything but the mentor and the description is required to make a task.
  // A description is optional: for quick tasks the title says it all, and
  // requiring one meant typing filler just to get past the form.
  const titleMissing = !formData.title.trim()
  // A task needs someone to own it: a person, or at least one side of the
  // team. Picking sides is the way to give it to more than one at once.
  const assigneeMissing = formData.assignees.length === 0 && formData.sides.length === 0
  const dueDateMissing = !formData.dueDate
  // A mentor is optional: plenty of tasks are ordinary enough that there is
  // nobody in particular to go to, and requiring one meant picking someone
  // arbitrary just to get past the form.
  const hasErrors = titleMissing || assigneeMissing || dueDateMissing

  const handleSubmit = (e) => {
    e.preventDefault()
    if (savingRef.current) return
    if (hasErrors) {
      setShowErrors(true)
      return
    }
    savingRef.current = true
    setSaving(true)

    // Optional. A name that matches an active project in all but capitals
    // takes that project's spelling, so the list doesn't split in two.
    const project = cleanProject(formData.project)
    const known = projects.find(p => p.toLowerCase() === project.toLowerCase())

    // A sub-task is kept only with a name: a row left blank is a step that was
    // never filled in, not one to save.
    const subtasks = formData.subtasks
      .map(s => ({ ...s, name: s.name.trim(), description: (s.description || '').trim() }))
      .filter(s => s.name)

    const done = onSave({
      ...task,
      ...formData,
      subtasks,
      project: known || project,
      // assignee stays the first name on the list, so everything that still
      // reads a single assignee keeps working.
      assignee: formData.assignees[0] || '',
      // Recomputed here because the sides may have just changed, and the
      // boards a task shows on follow straight from them.
      boardIds: formData.sides.length
        ? boardsForSides(formData.sides, boards)
        : [task?.boardId].filter(Boolean),
      id: task?.id,
    })
    // The dialog normally closes on save. If it stays open because the save
    // failed, the buttons work again.
    Promise.resolve(done).catch(() => { savingRef.current = false; setSaving(false) })
  }

  const saveLabel = task ? 'Save Changes' : requestMode ? 'Send Request' : 'Add Task'
  // Only while saving: the missing fields are checked, and shown, when Save is pressed.
  const saveDisabled = saving
  // Spoken name for the top button; it starts with the word it shows.
  const topLabel = task ? 'Save changes' : requestMode ? 'Send request' : 'Save task'

  // Names that were on the task before they left the roster stay listed, so
  // editing something else doesn't quietly drop them off it.
  const chosenPeople = formData.assignees.filter(a => !isSpecial(a))
  const people = [...memberNames, ...chosenPeople.filter(n => !memberNames.includes(n))]
  // The search only hides names from the list; anyone ticked stays ticked.
  const search = personSearch.trim().toLowerCase()
  const shownPeople = people.filter(n => n.toLowerCase().includes(search))

  const togglePerson = (name) => {
    setFormData(prev => {
      const withoutSpecials = prev.assignees.filter(a => !isSpecial(a))
      return {
        ...prev,
        assignees: withoutSpecials.includes(name)
          ? withoutSpecials.filter(a => a !== name)
          : [...withoutSpecials, name],
      }
    })
  }

  const setSpecial = (value) => {
    setFormData(prev => ({
      ...prev,
      assignees: prev.assignees[0] === value ? [] : [value],
    }))
  }

  const toggleSide = (key) => {
    setFormData(prev => ({
      ...prev,
      sides: prev.sides.includes(key)
        ? prev.sides.filter(s => s !== key)
        : [...prev.sides, key],
    }))
  }

  const toggleSkill = (skill) => {
    setFormData(prev => ({
      ...prev,
      skills: prev.skills.includes(skill)
        ? prev.skills.filter(s => s !== skill)
        : [...prev.skills, skill],
    }))
  }

  const addSubtask = () => {
    setFormData(prev => prev.subtasks.length >= MAX_SUBTASKS ? prev : ({
      ...prev,
      // Made the same way task ids are.
      subtasks: [...prev.subtasks, {
        id: String(Date.now()) + Math.random().toString(36).slice(2),
        name: '',
        description: '',
        done: false,
      }],
    }))
  }

  const updateSubtask = (id, patch) => {
    setFormData(prev => ({
      ...prev,
      subtasks: prev.subtasks.map(s => (s.id === id ? { ...s, ...patch } : s)),
    }))
  }

  const removeSubtask = (id) => {
    setFormData(prev => ({ ...prev, subtasks: prev.subtasks.filter(s => s.id !== id) }))
  }

  const toggleGuide = (id) => {
    setFormData(prev => ({
      ...prev,
      guides: prev.guides.includes(id)
        ? prev.guides.filter(g => g !== id)
        : [...prev.guides, id],
    }))
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        {/* Stays at the top while the form scrolls under it, so Save and close are
            always in reach. Solid white, so the fields don't show through. */}
        <div className="sticky top-0 z-10 bg-white rounded-t-xl flex items-center justify-between gap-2 p-4 border-b">
          <div className="min-w-0">
            {/* Only when this was opened from someone's task page. */}
            {backToPerson && (
              <button
                type="button"
                onClick={onBackToPerson}
                className="flex items-center gap-1 text-xs font-semibold text-brand-blue-ink hover:underline mb-0.5"
              >
                <ArrowLeft size={12} /> Back to {backToPerson}'s tasks
              </button>
            )}
            <h2 className="text-lg font-semibold truncate">
              {task ? 'Edit Task' : requestMode ? 'Request Task' : 'Add New Task'}
            </h2>
          </div>
          {/* The same submit as the button at the bottom (form="task-form"), so
              it checks the same fields and can't save twice. */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="submit"
              form="task-form"
              disabled={saveDisabled}
              aria-label={topLabel}
              title={topLabel}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                saveDisabled
                  ? 'bg-gray-200 text-gray-600 cursor-not-allowed'
                  : 'bg-brand-yellow hover:bg-brand-yellow-dark'
              }`}
            >
              {saving ? 'Saving…' : requestMode && !task ? 'Send' : 'Save'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1 hover:bg-gray-100 rounded"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <form id="task-form" onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Title *
            </label>
            <input
              type="text"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              placeholder="Enter task title"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Project <span className="text-xs font-normal text-gray-600">(optional — shown in [brackets] before the title)</span>
            </label>
            <ProjectPicker
              value={formData.project}
              onChange={(project) => setFormData(prev => ({ ...prev, project }))}
              projects={projects}
            />
            {cleanProject(formData.project) && formData.title.trim() && (
              <p className="text-xs text-gray-600 mt-1">
                Shows as <span className="font-medium text-gray-800">{taskLabel({ ...formData, title: formData.title.trim() })}</span>
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Description <span className="text-xs font-normal text-gray-600">(optional)</span>
            </label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              placeholder="Describe the task"
              rows={3}
            />
          </div>

          {/* Not on a request: a lead approves the task first, and steps can be
              added once it is on the board. */}
          {!requestMode && (
            <div role="group" aria-labelledby="task-subtasks">
              <p id="task-subtasks" className="block text-sm font-medium text-gray-700 mb-1">
                Sub-tasks <span className="text-xs font-normal text-gray-600">(optional)</span>
              </p>
              {formData.subtasks.length > 0 && (
                <div className="space-y-2 mb-2">
                  {formData.subtasks.map((s, i) => (
                    <div key={s.id} className="flex items-start gap-2 p-2 rounded-lg border border-gray-200">
                      <input
                        type="checkbox"
                        checked={!!s.done}
                        onChange={(e) => updateSubtask(s.id, { done: e.target.checked })}
                        aria-label={`Sub-task ${i + 1} done`}
                        className="mt-2.5 accent-brand-blue-dark"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        {/* Enter does nothing here: it would submit the task form. */}
                        <input
                          type="text"
                          value={s.name}
                          onChange={(e) => updateSubtask(s.id, { name: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                          maxLength={120}
                          placeholder="Name"
                          aria-label={`Sub-task ${i + 1} name`}
                          className={`w-full px-2 py-1.5 border rounded-lg text-sm focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent ${
                            s.done ? 'line-through text-gray-500' : ''
                          }`}
                        />
                        <textarea
                          value={s.description || ''}
                          onChange={(e) => updateSubtask(s.id, { description: e.target.value })}
                          maxLength={1000}
                          rows={2}
                          placeholder="Description (optional)"
                          aria-label={`Sub-task ${i + 1} description`}
                          className="w-full px-2 py-1.5 border rounded-lg text-sm focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeSubtask(s.id)}
                        aria-label={`Remove sub-task ${i + 1}`}
                        title="Remove"
                        className="mt-1.5 p-1 text-gray-500 hover:text-red-600 hover:bg-gray-100 rounded"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={addSubtask}
                disabled={formData.subtasks.length >= MAX_SUBTASKS}
                className={`px-3 py-1 rounded-full text-sm transition-colors ${
                  formData.subtasks.length >= MAX_SUBTASKS
                    ? 'bg-gray-100 text-gray-500 cursor-not-allowed'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                + Add sub-task
              </button>
              {formData.subtasks.length >= MAX_SUBTASKS && (
                <p className="text-xs text-gray-600 mt-1">That's the most a task can have ({MAX_SUBTASKS}).</p>
              )}
              {formData.subtasks.length > 0 && (
                <p className="text-xs text-gray-600 mt-1">Sub-tasks without a name aren't saved.</p>
              )}
            </div>
          )}

          <div>
            {/* Picking sides is how a task goes to more than one part of the
                team: it becomes one task sitting on each of their boards. */}
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Sides of the team{' '}
              <span className="text-xs font-normal text-gray-600">(it shows on each one's board)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {sideOptions.map(side => (
                <button
                  key={side.key}
                  type="button"
                  onClick={() => toggleSide(side.key)}
                  className={`px-3 py-1 rounded-full text-sm transition-colors ${
                    formData.sides.includes(side.key)
                      ? 'bg-brand-blue text-brand-black'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {side.emoji} {side.label}
                </button>
              ))}
            </div>
            {formData.sides.length > 1 && (
              <p className="text-xs text-gray-600 mt-1">
                One task on {formData.sides.length} boards — moving it along on any of them moves it on all of them.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Who's on it {formData.sides.length === 0 && '*'}{' '}
                <span className="text-xs font-normal text-gray-600">(tick as many as you need)</span>
              </label>

              {/* Up for Grabs and Everyone are the whole answer on their own, so
                  they clear the names rather than sit alongside them. */}
              <div className="flex flex-wrap gap-2 mb-2">
                {SPECIALS.map(sp => (
                  <button
                    key={sp.value}
                    type="button"
                    onClick={() => setSpecial(sp.value)}
                    className={`px-3 py-1 rounded-full text-sm transition-colors ${
                      formData.assignees[0] === sp.value
                        ? 'bg-brand-blue text-brand-black'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {sp.label}
                  </button>
                ))}
              </div>

              {/* Enter does nothing here: it would submit the task form. No
                  autofocus, so a phone's keyboard doesn't open with the dialog. */}
              <div className="flex items-center gap-2 px-3 py-2 mb-1 rounded-lg border border-gray-300">
                <Search size={14} className="text-gray-500 shrink-0" />
                <input
                  type="text"
                  value={personSearch}
                  onChange={(e) => setPersonSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                  placeholder="Find a teammate"
                  aria-label="Find a teammate"
                  className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-700"
                />
              </div>

              {/* A fixed height, so the list scrolls inside itself instead of
                  growing the dialog as you go down it. */}
              <div className={`h-44 overflow-y-auto rounded-lg border divide-y ${
                showErrors && assigneeMissing ? 'border-red-400' : 'border-gray-200'
              }`}>
                {shownPeople.map(n => (
                  <label
                    key={n}
                    className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      checked={formData.assignees.includes(n)}
                      onChange={() => togglePerson(n)}
                      className="accent-brand-blue-dark"
                    />
                    <span className={memberNames.includes(n) ? '' : 'text-gray-600 italic'}>
                      {n}{memberNames.includes(n) ? '' : ' (former)'}
                    </span>
                  </label>
                ))}
                {people.length === 0 && (
                  <p className="px-3 py-2 text-sm text-gray-600">No members on the roster yet.</p>
                )}
                {people.length > 0 && shownPeople.length === 0 && (
                  <p className="px-3 py-2 text-sm text-gray-600">Nobody by that name.</p>
                )}
              </div>

              {chosenPeople.length > 1 && (
                <p className="text-xs text-gray-600 mt-1">
                  {chosenPeople.length} people share this task — it lands in all of their lists.
                </p>
              )}
              {showErrors && assigneeMissing && <p className="text-red-600 text-sm mt-1">Pick someone, or a side of the team</p>}
            </div>
            <div className="col-span-2">
              <label htmlFor="task-lead" className="block text-sm font-medium text-gray-700 mb-1">
                Task lead <span className="text-xs font-normal text-gray-600">(optional)</span>
              </label>
              <select
                id="task-lead"
                value={formData.lead}
                onChange={(e) => setFormData({ ...formData, lead: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg bg-white focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              >
                <option value="">No lead</option>
                {memberNames.map(n => <option key={n} value={n}>{n}</option>)}
                {formData.lead && !memberNames.includes(formData.lead) && (
                  <option value={formData.lead}>{formData.lead} (former)</option>
                )}
              </select>
              <p className="text-xs text-gray-600 mt-1">Leads the task; assignees do the work.</p>
            </div>
            {task && (
              <div className="col-span-2 -mb-2">
                <p className="text-xs text-gray-600">
                  Assigned by{' '}
                  {task.assignedBy
                    ? <span className="font-medium text-gray-600">{task.assignedBy}</span>
                    : <span className="italic">unknown — recorded automatically on new tasks</span>}
                </p>
              </div>
            )}
            <div>
              {/* Who to go to when you're stuck on this task — mentors/coaches only. */}
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Mentor <span className="text-xs font-normal text-gray-600">(who to ask for help — optional)</span>
              </label>
              <select
                value={formData.mentor}
                onChange={(e) => setFormData({ ...formData, mentor: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg bg-white focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              >
                <option value="">Nobody in particular</option>
                {mentorNames.map(n => <option key={n} value={n}>{n}</option>)}
                {formData.mentor && !mentorNames.includes(formData.mentor) && (
                  <option value={formData.mentor}>{formData.mentor} (former)</option>
                )}
              </select>
              {mentorNames.length === 0 && (
                <p className="text-xs text-gray-600 mt-1">No mentors yet — add the Mentor or Coach role in User Management.</p>
              )}

            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Due Date *
              </label>
              <input
                type="date"
                value={formData.dueDate}
                onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent ${
                  showErrors && dueDateMissing ? 'border-red-400' : ''
                }`}
              />
              {showErrors && dueDateMissing && <p className="text-red-600 text-sm mt-1">Set a due date</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Status
              </label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              >
                <option value="todo">To Do</option>
                <option value="25">25%</option>
                <option value="50">50%</option>
                <option value="75">75%</option>
                <option value="done">Done</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Priority
              </label>
              <select
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Required Skills
            </label>
            <div className="flex flex-wrap gap-2">
              {SKILL_OPTIONS.map(skill => (
                <button
                  key={skill}
                  type="button"
                  onClick={() => toggleSkill(skill)}
                  className={`px-3 py-1 rounded-full text-sm transition-colors ${
                    formData.skills.includes(skill)
                      ? 'bg-brand-yellow text-brand-black'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {skill}
                </button>
              ))}
            </div>
          </div>

          {showGuides && (
            <div role="group" aria-labelledby="task-guides">
              <p id="task-guides" className="block text-sm font-medium text-gray-700 mb-1">
                Guides <span className="text-xs font-normal text-gray-600">(optional — how it's done, from Office)</span>
              </p>
              <GuidePicker
                value={formData.guides}
                onToggle={toggleGuide}
                boards={boards || []}
                taskBoards={formData.sides.length ? boardsForSides(formData.sides, boards) : [task?.boardId || task?.board_id || currentBoard]}
              />
            </div>
          )}

          <div className="flex gap-2 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 border rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveDisabled}
              className={`flex-1 px-4 py-2 rounded-lg transition-colors font-medium ${
                saveDisabled
                  ? 'bg-gray-200 text-gray-600 cursor-not-allowed'
                  : 'bg-brand-yellow hover:bg-brand-yellow-dark'
              }`}
            >
              {saving ? 'Saving…' : saveLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default TaskModal
