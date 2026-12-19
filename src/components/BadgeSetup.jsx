import { ArrowLeft } from 'lucide-react'

// How to connect a card reader, link cards to people and check them in, for
// someone who has never done it. Readable before Badge check-in is turned on,
// so it can all be planned first. Only words: nothing here reads or changes
// anything.
const SECTIONS = [
  {
    title: '1. What you need',
    points: [
      'A computer with a USB port, signed in to Limitless Scrum in a web browser.',
      'A USB card reader or badge scanner that works as a keyboard (often sold as "keyboard wedge" or "HID keyboard"). It types the card\'s number and then presses Enter.',
      "One card or badge per person, each with a different number. Cards must be a type the reader supports: check the reader's box or manual before buying.",
    ],
  },
  {
    title: '2. Connect the reader',
    points: [
      'Plug the reader into the computer and wait a few seconds. Nothing needs connecting inside the app, because the reader acts like a keyboard.',
      'Open a blank text document and scan a card. The number should appear and the cursor should move to a new line.',
      'Scan the same card again: the number should be the same. Scan a second card: the number should be different.',
      "If the cursor stays on the same line, turn on Enter (sometimes called a suffix or carriage return) using the reader's manual.",
      'Test there first: scanning a linked card in the app records real attendance.',
    ],
  },
  {
    title: '3. Turn on Badge check-in',
    points: [
      'A lead turns on Badge check-in in Settings. Attendance must be on too.',
      'From then on, new sessions for today start with everyone absent until they scan, unless they are already excused. Turn it on when you are ready to link cards and use them.',
    ],
  },
  {
    title: '4. Link each card to a person',
    points: [
      'Only people who take attendance see Assign Badges and Badge Kiosk.',
      'Go to Attendance › Meeting sessions › Assign Badges. Saving a card also needs a position that can manage accounts.',
      "Press Assign next to the person's name, then scan their card. It saves by itself when the reader presses Enter.",
      "No reader nearby? Type the card's number and press Enter. Use the number the reader types, which may not match the one printed on the card. Zeros at the start do not matter.",
      'A card can belong to only one person. For a lost card, press Change and scan the new one. The old card stops working.',
    ],
  },
  {
    title: '5. At the door',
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
  {
    title: 'If something goes wrong',
    points: [
      'Nothing appears when you scan: unplug the reader and plug it back in, then try the blank document again. If that does not work either, check that the card is a type the reader supports.',
      'The number appears in the app but nothing happens: the reader is not pressing Enter. Press Enter yourself for now, then see step 2.',
      '"Not recognised": the card is not linked yet, or the reader types a different number from the one saved. Scan it again in Assign Badges.',
      'The number goes somewhere else: click the Scan badge box first, or use Badge Kiosk, which keeps the cursor in the box.',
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
          <h2 className="text-lg font-bold text-gray-800">Card Reader Setup</h2>
          <p className="text-xs text-gray-400 mt-1">How to connect a card reader, link cards to people and check them in.</p>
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
