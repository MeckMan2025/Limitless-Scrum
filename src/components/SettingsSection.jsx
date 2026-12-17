import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'

// One section of Settings: a card that starts closed, showing only its name,
// and opens or closes when its header is tapped. Nothing is remembered: leaving
// Settings closes them all again.
export default function SettingsSection({ icon: Icon, title, iconClass = 'text-brand-blue-ink', children }) {
  const [open, setOpen] = useState(false)
  const id = useId()

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100">
      <h3 className="font-semibold text-gray-700">
        {/* The card's padding is on the button, so the whole row can be tapped. */}
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          aria-controls={id}
          className="w-full p-5 flex items-center gap-2 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue-dark"
        >
          <Icon size={16} className={`shrink-0 ${iconClass}`} />
          <span className="flex-1 min-w-0">{title}</span>
          <ChevronDown size={16} className={`shrink-0 text-gray-600 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {/* Hidden, not removed, so what was typed but not saved survives closing.
          No display class here (flex, grid...): it would override hidden. */}
      <div id={id} hidden={!open} className="px-5 pb-5">
        {children}
      </div>
    </section>
  )
}
