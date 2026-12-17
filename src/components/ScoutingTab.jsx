import { useState } from 'react'
import { ExternalLink, ClipboardList, Loader2 } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { fillScouterName } from '../lib/scoutingName'

// The team's FRC Scouting app, shown as it is.
//
// It is its own app (MeckMan2025/frc-scouting): one page that keeps every
// match, pit and pre-event entry on the device and moves them to the lead
// scout by QR code or file, so it works in a stand with no signal. It is
// copied into public/scouting/ by `npm run update:scouting` and served from
// this app's own address, so it is ours rather than someone else's page and
// needs no sandbox. It does need the camera, to read other phones' QR codes.
//
// The scouter's name is filled in from the Scrum sign-in when none is saved yet
// (lib/scoutingName.js). Its entries are still not in this app's database and
// do not follow a sign-in: each phone keeps its own, as it always has.
const SCOUTING_URL = `${import.meta.env.BASE_URL}scouting/FRC-Scouting.html`

export default function ScoutingTab() {
  const { username } = useUser()
  const [loading, setLoading] = useState(true)
  // In an initializer, not an effect: the scouting app reads the name as it
  // starts, so it has to be saved before the frame below exists.
  useState(() => fillScouterName(username))

  return (
    <div className="flex-1 flex flex-col min-h-0 p-2 sm:p-4 gap-2">
      <div className="flex items-center gap-3 px-1">
        <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-brand-blue to-brand-yellow flex items-center justify-center shadow-sm shrink-0">
          <ClipboardList size={18} className="text-gray-700" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-gray-100 leading-tight">Scouting</h2>
          <p className="text-xs text-gray-400 truncate">
            Match, pit and pre-event scouting. Entries stay on this device until you sync them.
          </p>
        </div>
        {/* Full screen is easier on a phone in the stands, and it can be
            added to the home screen from there to open with no internet. */}
        <a
          href={SCOUTING_URL}
          target="_blank"
          rel="noopener"
          title="Open scouting on its own, full screen"
          className="ml-auto shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark transition-colors text-xs font-semibold text-gray-700 shadow-sm"
        >
          <ExternalLink size={13} /> Full screen
        </a>
      </div>

      <div className="relative flex-1 min-h-0 rounded-2xl overflow-hidden border-2 border-gray-100 bg-[#0f1216] shadow-sm">
        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0B0F1A] via-[#101B3A] to-[#0B0F1A]">
            <Loader2 size={26} className="text-brand-blue-dark animate-spin" />
            <p className="text-xs font-semibold text-gray-500">Opening scouting…</p>
          </div>
        )}
        <iframe
          src={SCOUTING_URL}
          title="FRC Scouting"
          onLoad={() => setLoading(false)}
          className="w-full h-full border-0 block"
          allow="camera; clipboard-write"
        />
      </div>
    </div>
  )
}
