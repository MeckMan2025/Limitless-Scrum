import { useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { CHANGELOG, LATEST_VERSION, compareVersions } from '../data/changelog'

// What's New for Limitless Scrum. The entries are in data/changelog.js, one
// per release; this file only shows them.

// The full history, openable from Settings. The popup below only ever shows
// what's new since you last dismissed it, so this is the way to read the rest.
export function ChangelogModal({ onClose }) {
  return <ChangelogCard entries={CHANGELOG} onClose={onClose} showingAll />
}

function ChangelogCard({ entries, onClose, showAll, showingAll }) {
  return (
    <>
      <div className="fixed inset-0 bg-black/50 z-[100]" onClick={onClose} />
      <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm pointer-events-auto animate-bounce-in overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 flex items-center gap-2 bg-brand-silver/30">
            <Sparkles size={20} className="text-brand-silver-dark" />
            <span className="text-sm font-semibold text-gray-700">
              {showingAll ? 'What\'s New — all updates' : "What's New"}
            </span>
            <button onClick={onClose} className="p-1 rounded hover:bg-white/50 transition-colors ml-auto">
              <X size={16} className="text-gray-500" />
            </button>
          </div>

          <div className="p-5 space-y-4 max-h-[60vh] overflow-y-auto">
            {entries.map(entry => (
              <div key={entry.version}>
                <p className="text-xs text-gray-600 font-medium mb-1.5">Version {entry.version} · {entry.date}</p>
                <ul className="space-y-1.5">
                  {entry.items.map((item, i) => (
                    <li key={i} className="text-sm text-gray-700">{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="px-5 pb-5 space-y-2">
            {showAll && (
              <button
                onClick={showAll}
                className="w-full py-2 rounded-xl text-sm font-medium text-gray-500 hover:bg-gray-100 transition-colors"
              >
                See all past updates
              </button>
            )}
            <button
              onClick={onClose}
              className="w-full py-2.5 rounded-xl font-semibold text-gray-700 bg-brand-silver hover:bg-brand-silver-dark transition-colors"
            >
              {showingAll ? 'Close' : 'Got it!'}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

// Shows each person the releases newer than the last one they closed, once.
// Someone who has never closed it sees just the latest release, with the rest
// a tap away. Kept per account on this device (the ETS history used a
// different key, so none of it carries over).
function ChangelogPopup() {
  const { user } = useUser()
  const [dismissed, setDismissed] = useState(false)
  const [seeAll, setSeeAll] = useState(false)

  if (!user?.id || dismissed) return null

  const key = `limitless-whats-new-${user.id}`
  const lastSeen = localStorage.getItem(key)
  if (lastSeen && compareVersions(LATEST_VERSION, lastSeen) <= 0) return null

  const dismiss = () => {
    localStorage.setItem(key, LATEST_VERSION)
    setDismissed(true)
  }

  const unseen = lastSeen
    ? CHANGELOG.filter(e => compareVersions(e.version, lastSeen) > 0)
    : CHANGELOG.slice(0, 1)

  return (
    <ChangelogCard
      entries={seeAll ? CHANGELOG : unseen}
      onClose={dismiss}
      showAll={seeAll || unseen.length === CHANGELOG.length ? null : () => setSeeAll(true)}
      showingAll={seeAll}
    />
  )
}

export default ChangelogPopup
