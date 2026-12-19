import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'

// One setting in Settings: a row inside a card (SettingsGroup.jsx) that starts
// closed, showing only its name, and opens or closes when its header is tapped.
// Nothing is remembered: leaving Settings closes them all again.
export default function SettingsSection({ icon: Icon, title, iconClass = 'text-brand-blue-ink', children }) {
  const [open, setOpen] = useState(false)
  const id = useId()

  return (
    <div>
      <h4 className="font-semibold text-gray-700">
        {/* The row's padding is on the button, so the whole row can be tapped. */}
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          aria-controls={id}
          className="w-full px-5 py-3.5 flex items-center gap-2 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue-dark"
        >
          <Icon size={16} className={`shrink-0 ${iconClass}`} />
          <span className="flex-1 min-w-0">{title}</span>
          <ChevronDown size={16} className={`shrink-0 text-gray-600 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h4>
      {/* Hidden, not removed, so what was typed but not saved survives closing.
          No display class here (flex, grid...): it would override hidden. */}
      <div id={id} hidden={!open} className="px-5 pb-5">
        {children}
      </div>
    </div>
  )
}
