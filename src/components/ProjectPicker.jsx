import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { PROJECT_MAX } from '../lib/taskProject'

// The task form's Project box: type any name, or open the list of projects
// that still have unfinished tasks and pick one. Typing filters the list.
export default function ProjectPicker({ value, onChange, projects = [] }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const wrap = useRef(null)
  const listId = useId()

  const typed = value.trim().toLowerCase()
  // While the box holds exactly one of the projects, show them all, so the
  // list is still a list after picking; otherwise narrow it to what's typed.
  const exact = projects.some(p => p.toLowerCase() === typed)
  const shown = typed && !exact ? projects.filter(p => p.toLowerCase().includes(typed)) : projects

  useEffect(() => {
    if (!open) return
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const pick = (name) => { onChange(name); setOpen(false); setActive(-1) }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive(i => Math.min(i + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && open && active >= 0 && shown[active]) {
      e.preventDefault() // pick, don't submit the form
      pick(shown[active])
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div ref={wrap} className="relative">
      <div className="flex items-stretch border rounded-lg focus-within:ring-2 focus-within:ring-brand-blue-ink">
        <input
          type="text"
          value={value}
          maxLength={PROJECT_MAX}
          onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1) }}
          onFocus={() => projects.length && setOpen(true)}
          onKeyDown={onKeyDown}
          className="flex-1 min-w-0 px-3 py-2 rounded-l-lg bg-transparent outline-none"
          placeholder={projects.length ? 'Type a name, or pick one' : 'Type a project name'}
          role="combobox"
          aria-expanded={open && shown.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        />
        {value && (
          <button type="button" onClick={() => pick('')} className="px-2 text-gray-500 hover:text-gray-800" aria-label="Clear project">
            <X size={16} />
          </button>
        )}
        {projects.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen(o => !o)}
            className="px-2 border-l text-gray-600 hover:bg-gray-50 rounded-r-lg"
            aria-label="Show active projects"
            tabIndex={-1}
          >
            <ChevronDown size={16} />
          </button>
        )}
      </div>

      {open && shown.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-10 mt-1 w-full max-h-48 overflow-y-auto bg-white border rounded-lg shadow-lg py-1"
        >
          <li className="px-3 pt-1 pb-1 text-xs text-gray-600">Active projects</li>
          {shown.map((p, i) => (
            <li
              key={p}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(p) }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-1.5 text-sm cursor-pointer ${i === active ? 'bg-brand-blue/20' : ''}`}
            >
              {p}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
