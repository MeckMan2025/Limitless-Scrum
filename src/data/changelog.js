// What's New: one entry per release, newest first.
//
// Every release needs an entry here, at the TOP, before it is tagged. The
// version must be newer than the one below it, and package.json's "version"
// must match the top entry: `npm run build` refuses otherwise
// (scripts/check-changelog.mjs). `npm run release` does the rest: it sets
// package.json, tags v<version> and makes the GitHub release from these items.
//
// Write the items for the team, not for programmers: what they will notice.
// The popup shows each person the entries newer than the last one they closed.

export const CHANGELOG = [
  {
    version: '1.4.0',
    date: '2026-12-08',
    items: [
      "📋 Scouting is back, as a tab: it's the team's FRC Scouting app (match, pit and pre-event scouting, schedule, rankings and the drive team page) inside Limitless Scrum. A lead switches it on in Settings, under Scouting.",
      '📱 It works with no signal, the same as before: entries stay on your phone until you sync them to the lead scout by QR code or file. Full screen opens it on its own, and you can add it to your home screen from there.',
      '📦 Scouts, move your data over once on each phone: open the old scouting address (meckman2025.github.io/frc-scouting), go to Sync & Settings and export a file, then open Scouting here and import it. Your Blue Alliance key needs typing in again too.',
      '🔄 Reloading the page keeps you signed in properly: your name, Suggestions and everything else load straight away.',
    ],
  },
  {
    version: '1.3.2',
    date: '2026-12-08',
    items: [
      "🛡️ Attendance is only ever changed by people. The old rule that marked anyone without an engineering notebook entry absent is gone, along with its button.",
      '🧹 The Mentor log under Logs is gone: it was filled from the engineering notebook, which was removed in 1.3.0. The last places still saying "ETS" now say Limitless Scrum.',
      '📅 On kickoff morning, the AI Manual says the new manual comes out today, not tomorrow.',
      "🔒 A reply to a suggestion always shows the name of the person who wrote it.",
    ],
  },
  {
    version: '1.3.1',
    date: '2026-12-08',
    items: [
      '🟢 Online Now works again. It had usually been empty; it now shows everyone who has the app open.',
      "🤖 AI Manual asks FIRST's FRC rules chatbot (it was the FTC one). It says which game's manual it is answering from, counts down to BIOCORE's kickoff on January 9, and has a Manual button for FIRST's season materials.",
      '♾️ The Limitless Scrum logo is centered: the infinity symbol no longer sits to the left in its ring.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-08',
    items: [
      '🏷️ Tasks can have a Project. Type any name or pick one that still has unfinished tasks, and it shows in [brackets] before the task title everywhere.',
      "✨ What's New is back, and shows what changed in each new version of Limitless Scrum.",
      '🧹 Removed the engineering notebook, scouting, competition day, workshops, Team Growth, music and sound effects.',
      '💡 Co-Founders review suggestions and can reply to them, and the person who suggested it sees the reply. Approved ideas go to the app maintainer as a proposal to build.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-10-31',
    items: [
      '🌗 Easier to read on the dark theme: buttons, column headings, task cards, the sidebar, forms and sign-in all have stronger contrast.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-10-29',
    items: [
      '🏠 Leads can choose which widgets show on the Home screen, and its background, for the whole team.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-10-29',
    items: [
      '🚀 Limitless Scrum is live for team 9082, with its own sign-in.',
      '🔄 Boards, the calendar and settings are the same on every computer and update as people change them.',
      '🎛️ The Scrum boards are always on. Leads switch every other feature on in Settings.',
    ],
  },
]

export const LATEST_VERSION = CHANGELOG[0].version

// -1, 0 or 1, comparing "1.10.0" with "1.9.2" by number, not by letter.
export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(Number)
  const pb = String(b || '0').split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}
