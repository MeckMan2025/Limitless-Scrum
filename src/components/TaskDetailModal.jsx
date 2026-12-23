import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assigneeLabel } from '../lib/taskTeams'
import { X, Calendar, User, Pencil, Zap, LifeBuoy, UserPlus, Star, FileText, CheckCircle, Circle } from 'lucide-react'
import { signoffSummary } from '../lib/taskSignoff'
import { taskLabel } from '../lib/taskProject'
import { isOnTask } from '../lib/taskPeople'
import { findTaskDoc, startTaskDoc } from '../lib/office'
import { TaskGuides } from './Guides'

// Read-only task details — anyone can open a task and read everything; the
// Edit button appears only for people who can actually edit.
const UP_FOR_GRABS = '__up_for_grabs__'

const PRIORITY_CHIP = {
  critical: 'bg-red-100 text-red-600',
  high: 'bg-orange-100 text-orange-700',
  medium: 'bg-brand-yellow/40 text-pink-700',
  low: 'bg-gray-100 text-gray-700',
}
const STATUS_LABEL = { todo: 'To Do', 25: '25%', 50: '50%', 75: '75%', 'in-progress': 'In Progress', done: 'Done', completed: 'Done' }

const fmtEdited = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// The task's work document: an Office document everyone on the task can open
// and edit (server/officeRules.js). People on the task, and leads, can start
// it. A lead who isn't on the task can't see whether there is one already: the
// server tells them when they press Start, without letting them in.
function WorkDocument({ task, viewer, onOpen }) {
  const allowed = viewer.lead || isOnTask(task, viewer)
  const [doc, setDoc] = useState(undefined) // undefined until looked up, null for none
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const turn = useRef(0)

  const look = useCallback(async () => {
    const t = ++turn.current
    setError('')
    try {
      const found = await findTaskDoc(task.id)
      if (t === turn.current) setDoc(found)
      return found
    } catch {
      if (t === turn.current) setError("The work document couldn't be loaded.")
      return null
    }
  }, [task.id])
  useEffect(() => {
    if (!allowed) return
    look()
    return () => { turn.current++ } // closed before the answer came
  }, [allowed, look])

  if (!allowed) return null

  const start = async () => {
    const t = ++turn.current
    setError('')
    setStarting(true)
    try {
      const made = await startTaskDoc(task)
      if (t === turn.current) onOpen(made.id)
    } catch (e) {
      if (t !== turn.current) return
      // Someone else on the task started one first: show theirs.
      if (e.conflict && await look()) return
      setError(e.message)
    } finally {
      setStarting(false)
    }
  }

  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1">Work document</p>
      {doc ? (
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
          <FileText size={16} className="text-brand-blue-ink shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-800 truncate">{doc.title || 'Untitled document'}</p>
            <p className="text-[11px] text-gray-600 truncate">Last edited {fmtEdited(doc.updated_at)} by {doc.updated_by}</p>
          </div>
          <button onClick={() => onOpen(doc.id)} className="shrink-0 px-3 py-1.5 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black">
            Open
          </button>
        </div>
      ) : doc === null ? (
        <button onClick={start} disabled={starting}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold bg-brand-blue/40 hover:bg-brand-blue text-brand-black transition-colors disabled:opacity-50">
          <FileText size={14} /> {starting ? 'Starting…' : 'Start a work document'}
        </button>
      ) : !error && <p className="text-sm text-gray-600">Loading…</p>}
      {error && (
        <p className="mt-1 text-xs text-red-700" role="alert">
          {error}
          {doc === undefined && <button onClick={look} className="ml-2 font-semibold hover:underline">Try again</button>}
        </p>
      )}
    </div>
  )
}

// showGuides: Office is on and this person can use it.
// showWorkDoc: the same, for the task's work document. viewer: { name, tags,
// lead }, who is looking; onOpenDoc(id) opens a document in Office.
export default function TaskDetailModal({ task, onClose, onEdit, onMove, boards = [], showGuides, showWorkDoc, viewer, onOpenDoc }) {
  if (!task) return null
  const assignee = assigneeLabel(task.assignee)

  return createPortal(
    <>
      <div className="fixed inset-0 bg-black/40 z-[90]" onClick={onClose} />
      <div className="fixed inset-0 z-[91] flex items-center justify-center pointer-events-none p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md pointer-events-auto overflow-hidden">
          <div className="px-4 py-3 flex items-start gap-2 border-b border-gray-100">
            <h3 className="text-base font-bold text-gray-800 flex-1">{taskLabel(task)}</h3>
            <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 shrink-0">
              <X size={16} className="text-gray-500" />
            </button>
          </div>

          <div className="p-4 space-y-3 max-h-[60vh] overflow-y-auto">
            <div className="flex flex-wrap gap-1.5">
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${PRIORITY_CHIP[task.priority] || PRIORITY_CHIP.medium}`}>
                {task.priority || 'medium'} priority
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-blue/30 text-gray-700">
                {STATUS_LABEL[task.status] || task.status}
              </span>
            </div>
            {task.status === 'done' && (
              <p className="text-xs text-gray-700" data-signoff>
                <span className="font-semibold">Waiting for sign-off:</span> {signoffSummary(task)}
              </p>
            )}
            {task.status === 'completed' && Object.keys(task.doneSignoffs || {}).length > 0 && (
              <p className="text-xs text-gray-700">
                <span className="font-semibold">Signed off:</span> {signoffSummary(task)}
              </p>
            )}

            <div className="text-sm text-gray-600 space-y-1.5">
              {task.lead && (
                <p className="flex items-center gap-2">
                  <Star size={13} className="fill-amber-400 text-amber-500" /> Lead: <span className="font-semibold text-gray-800">{task.lead}</span>
                </p>
              )}
              <p className="flex items-center gap-2"><User size={13} className="text-gray-600" /> {assignee}</p>
              {task.dueDate && <p className="flex items-center gap-2"><Calendar size={13} className="text-gray-600" /> Due {task.dueDate}</p>}
              <p className="flex items-center gap-2">
                <UserPlus size={13} className="text-gray-600" /> Assigned by{' '}
                {task.assignedBy
                  ? <span className="font-medium">{task.assignedBy}</span>
                  : <span className="italic text-gray-500">unknown</span>}
              </p>
              {task.mentor && (
                <p className="flex items-center gap-2">
                  <LifeBuoy size={13} className="text-brand-yellow-dark" /> Stuck? Ask <span className="font-medium">{task.mentor}</span>
                </p>
              )}
            </div>

            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1">Description</p>
              {task.description
                ? <p className="text-sm text-gray-700 whitespace-pre-wrap">{task.description}</p>
                : <p className="text-sm italic text-gray-500">No description</p>}
            </div>

            {/* Read-only here: they are ticked in Edit Task, so only people who
                can edit the task can change them. */}
            {(task.subtasks || []).length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1">
                  Sub-tasks ({task.subtasks.filter(s => s.done).length} of {task.subtasks.length} done)
                </p>
                <ul className="space-y-1.5">
                  {task.subtasks.map(s => (
                    <li key={s.id} className="flex items-start gap-2">
                      {s.done
                        ? <CheckCircle size={14} className="mt-0.5 shrink-0 text-green-600" aria-label="Done" />
                        : <Circle size={14} className="mt-0.5 shrink-0 text-gray-400" aria-label="Not done" />}
                      <div className="min-w-0">
                        <p className={`text-sm break-words ${s.done ? 'line-through text-gray-500' : 'text-gray-800'}`}>{s.name}</p>
                        {s.description && (
                          <p className="text-xs text-gray-500 whitespace-pre-wrap break-words">{s.description}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {showWorkDoc && viewer && <WorkDocument key={task.id} task={task} viewer={viewer} onOpen={onOpenDoc} />}

            {showGuides && (task.guides || []).length > 0 && <TaskGuides ids={task.guides} boards={boards} />}

            {(task.skills || []).length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1 flex items-center gap-1"><Zap size={11} /> Skills</p>
                <div className="flex flex-wrap gap-1">
                  {task.skills.map(sk => (
                    <span key={sk} className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{sk}</span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {onMove && (
            <div className="px-4 pb-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1">Move to</p>
              <div className="flex gap-1.5">
                {[['todo', 'To Do'], ['25', '25%'], ['50', '50%'], ['75', '75%'], ['done', 'Done']].map(([st, label]) => (
                  <button
                    key={st}
                    onClick={() => st !== task.status && onMove(st)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                      task.status === st ? 'bg-brand-blue-dark text-white' : 'bg-gray-100 text-gray-700 hover:bg-brand-blue/40'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {onEdit && (
            <div className="px-4 pb-4">
              <button
                onClick={onEdit}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-sm font-semibold bg-brand-blue/40 hover:bg-brand-blue text-brand-black transition-colors"
              >
                <Pencil size={13} /> Edit Task
              </button>
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  )
}
