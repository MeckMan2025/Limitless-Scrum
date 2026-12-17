import { ArrowLeft } from 'lucide-react'

// How to set up the badge scanner, for someone who has never done it. Only
// words: nothing here reads or changes anything.
const SECTIONS = [
  {
    title: '1. Get the scanner ready',
    points: [
      'Use a USB scanner that works as a keyboard: it types the badge number and then presses Enter.',
      "If it does not press Enter, turn that on using the scanner's own manual.",
    ],
  },
  {
    title: '2. Test it outside the app',
    points: [
      'Open a blank text document and scan a badge. It should type the number and move to a new line.',
      'Test there first: scanning a linked badge in the app records real attendance.',
    ],
  },
  {
    title: '3. Link the badges',
    points: [
      'Link each badge to its person once, in Assign Badges. This also needs a position that can manage accounts.',
      'Zeros at the start of a number do not matter.',
    ],
  },
  {
    title: '4. At the door',
    points: [
      'Sign in as someone who takes attendance, open Badge Kiosk and leave that window in front.',
      'Keep the computer awake and online.',
      "Keep the laptop in sight. Exit kiosk returns to the signed-in person's account.",
    ],
  },
  {
    title: 'What a scan does',
    points: [
      'The first scan of the day starts the session. Everyone else stays absent or excused until they scan.',
      'A second scan changes nothing.',
      'Someone who attends but does not scan is counted absent until it is corrected. If a badge is forgotten or not recognised, an attendance taker can mark the person present in the session.',
    ],
  },
]

export default function BadgeSetup({ onBack }) {
  return (
    <div className="flex-1 p-4 overflow-y-auto">
      <div className="max-w-lg mx-auto space-y-4">
        <button
          onClick={onBack}
          className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 transition-colors"
        >
          <ArrowLeft size={14} /> Back
        </button>

        <div>
          <h2 className="text-lg font-bold text-gray-800">Scanner Setup</h2>
          <p className="text-xs text-gray-400 mt-1">How to check people in with a badge scanner.</p>
        </div>

        {SECTIONS.map(s => (
          <section key={s.title} className="bg-white rounded-xl shadow-sm p-3">
            <h3 className="text-sm font-semibold text-gray-700 mb-1.5">{s.title}</h3>
            <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600">
              {s.points.map(p => <li key={p}>{p}</li>)}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
