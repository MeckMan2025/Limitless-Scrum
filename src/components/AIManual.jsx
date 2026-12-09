import { useState } from 'react'
import { ExternalLink, RefreshCw, Bot, Loader2, BookOpen, CalendarClock } from 'lucide-react'
import { currentGame, nextGame } from '../data/season'

// FIRST's own chatbot for the FRC Competition Manual. It answers rules
// questions out of the current manual, which is the thing people were opening a second
// tab for — so it lives in a tab here instead.
//
// It is embedded rather than rebuilt: the answers have to come from FIRST to be
// worth trusting in a match, and their page sets no frame restrictions. If that
// ever changes the iframe goes blank, so the "Open" link is always there rather
// than only appearing on an error we cannot reliably detect.
//
// FIRST keeps one address and loads each year's manual into it at kickoff, so
// the address does not change between games; only what we say about it does.
// The game names and kickoff times live in data/season.js.
const CHATBOT_URL = 'https://frc-cmchatbot.firstinspires.org/'

// Where FIRST posts each season's manual, team updates and Q&A.
const MANUAL_URL = 'https://www.firstinspires.org/resources/library/frc/season-materials'

// FIRST can take a while after kickoff to load the new manual into the
// chatbot. For this long after a kickoff we remind people to check.
const NEW_MANUAL_DAYS = 14
const DAY = 24 * 60 * 60 * 1000

// Rules questions that make sense in any FRC game, so they survive the switch.
const EXAMPLES = [
  'What counts as a minor foul?',
  'What is the maximum robot weight?',
  'What are the frame perimeter and height limits?',
]

const kickoffLabel = (g) =>
  new Date(g.kickoff).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })

// What to tell people about which manual the chatbot is answering from.
function SeasonNote({ now }) {
  const game = currentGame(now)
  const next = nextGame(now)
  const sinceKickoff = now - new Date(game.kickoff)

  if (next) {
    const days = Math.ceil((new Date(next.kickoff) - now) / DAY)
    return (
      <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-brand-yellow/15 border border-brand-yellow/40 text-xs text-gray-600">
        <CalendarClock size={14} className="shrink-0 mt-0.5 text-brand-yellow-dark" />
        <p>
          The <b>{next.year} {next.name}</b> manual comes out at kickoff, {kickoffLabel(next)}
          {days > 0 && <> ({days === 1 ? 'tomorrow' : `in ${days} days`})</>}. Until then the
          chatbot answers from the {game.year} {game.name} manual.
        </p>
      </div>
    )
  }

  if (sinceKickoff < NEW_MANUAL_DAYS * DAY) {
    return (
      <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-brand-blue/15 border border-brand-blue/40 text-xs text-gray-600">
        <BookOpen size={14} className="shrink-0 mt-0.5 text-brand-blue-dark" />
        <p>
          The <b>{game.year} {game.name}</b> manual is out. If an answer talks about last year&apos;s
          game, FIRST hasn&apos;t loaded the new manual into the chatbot yet. Check the manual itself.
        </p>
      </div>
    )
  }

  return null
}

export default function AIManual() {
  // Remounting the iframe is the only way to reset a conversation from out
  // here — the page keeps its own state and we cannot reach into it.
  const [reloadKey, setReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)

  const reload = () => { setLoading(true); setReloadKey(k => k + 1) }

  // Read once per visit to the tab: the switch at kickoff only has to show up
  // the next time someone opens it.
  const [now] = useState(() => new Date())
  const game = currentGame(now)

  return (
    <div className="flex-1 flex flex-col min-h-0 p-3 sm:p-5 gap-3">

      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-brand-blue to-brand-yellow flex items-center justify-center shadow-sm shrink-0">
          <Bot size={20} className="text-gray-700" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-gray-700 leading-tight">AI Manual</h2>
          <p className="text-xs text-gray-400 truncate">
            Ask FIRST&apos;s chatbot about the {game.year} {game.name} Competition Manual
          </p>
        </div>
        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            onClick={reload}
            title="Start the conversation over"
            className="p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-white/80 border border-transparent hover:border-gray-100 transition-colors"
          >
            <RefreshCw size={15} />
          </button>
          <a
            href={MANUAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="The manual, team updates and Q&A on FIRST's site"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/80 hover:bg-white border border-gray-100 transition-colors text-xs font-semibold text-gray-600 shadow-sm"
          >
            <BookOpen size={13} /> Manual
          </a>
          <a
            href={CHATBOT_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Open it in its own tab"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark transition-colors text-xs font-semibold text-gray-700 shadow-sm"
          >
            <ExternalLink size={13} /> Open
          </a>
        </div>
      </div>

      <SeasonNote now={now} />

      {/* Something to ask, for anyone who opens this not knowing what it does.
          They are not clickable — the chatbot owns its own input and we cannot
          reach into someone else's page to fill it in. */}
      <div className="flex gap-2 overflow-x-auto pb-0.5 -mx-1 px-1">
        {EXAMPLES.map(q => (
          <span
            key={q}
            className="shrink-0 px-3 py-1.5 rounded-full bg-white/70 border border-gray-100 text-[11px] text-gray-500 shadow-sm"
          >
            {q}
          </span>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 rounded-2xl overflow-hidden border-2 border-gray-100 bg-white shadow-sm">
        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0B0F1A] via-[#101B3A] to-[#0B0F1A]">
            <Loader2 size={26} className="text-brand-blue-dark animate-spin" />
            <p className="text-xs font-semibold text-gray-500">Waking up the manual…</p>
          </div>
        )}
        <iframe
          key={reloadKey}
          src={CHATBOT_URL}
          title="FRC Competition Manual chatbot"
          onLoad={() => setLoading(false)}
          className="w-full h-full border-0 block"
          // It is someone else's page: let it run and talk to its own servers,
          // and nothing else.
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          referrerPolicy="no-referrer"
        />
      </div>

      <p className="text-[11px] text-gray-400 text-center px-2">
        Answers come from FIRST, not from us — check the rule it quotes before you take it to a ref.
      </p>
    </div>
  )
}
