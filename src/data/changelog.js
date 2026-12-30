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
    version: "1.9.26",
    date: '2026-12-30',
    items: [
      "⏱️ Session times in Analytics now count only the time the app is actually on screen. The clock stops as soon as you switch away.",
    ],
  },
  {
    version: "1.9.25",
    date: '2026-12-24',
    items: [
      "📈 Analytics > Sessions now shows team-wide figures: average sessions per person, average session length, screen time, a 14-day graph of sessions, and which devices and screens the team uses most.",
    ],
  },
  {
    version: "1.9.24",
    date: '2026-12-23',
    items: [
      "📊 User analytics improvements",
    ],
  },
  {
    version: "1.9.23",
    date: '2026-12-23',
    items: [
      "✅ Tasks can now have sub-tasks: in Edit Task, press Add sub-task to give it a name and a description, and tick it when it's done. Open the task to see the list. The card shows how many are done.",
    ],
  },
  {
    version: "1.9.22",
    date: '2026-12-22',
    items: [
      "📥 Admins can now download the App checks data as a spreadsheet: in Settings › App checks, press Download CSV to get each person's daily checks for up to the last 30 days, ready for Excel or Sheets.",
    ],
  },
  {
    version: "1.9.21",
    date: '2026-12-19',
    items: [
      "🔗 You can now link a photo or document from Office in a message or announcement: press Link from Office, pick it, and teammates tap its name to open it. Only people it's shared with can open it. Web links in messages can now be tapped too.",
    ],
  },
  {
    version: "1.9.20",
    date: '2026-12-19',
    items: [
      "✏️ In Settings, the line under My settings now says \"Your personal settings.\" Your settings themselves haven't changed.",
    ],
  },
  {
    version: "1.9.19",
    date: '2026-12-19',
    items: [
      "🪪 Couldn't find the badge check-in setup guide? Admins and other leads who can change team settings can now open it too, not only attendance takers. With Attendance on, go to Attendance › Meeting sessions › Card Reader Setup.",
    ],
  },
  {
    version: "1.9.18",
    date: '2026-12-19',
    items: [
      "🔢 A suggestion's priority now stays with it after approval: on the Suggestions page, reviewers see it on each card under Plans and releases, and more important ideas are listed first within each step and in On their way.",
    ],
  },
  {
    version: "1.9.17",
    date: '2026-12-19',
    items: [
      "📏 The left menu now shrinks to fit shorter screens: all the icons move closer together so you can see them without scrolling. On very short screens, like a phone held sideways, it still scrolls.",
    ],
  },
  {
    version: "1.9.16",
    date: '2026-12-19',
    items: [
      "📋 Pressing Boards in the left menu now takes you straight to the Main board. To show or hide the list of boards, press the arrow to the right of Boards. On a phone or tablet, widen the menu first with the arrows at the top.",
    ],
  },
  {
    version: "1.9.15",
    date: '2026-12-19',
    items: [
      "✏️ Admins can now suggest new wording by pointing at it: on the Suggestions page press \"Suggest text changes on screen\", tap the words, type what they should say, and send all your changes as one suggestion for approval.",
    ],
  },
  {
    version: "1.9.14",
    date: '2026-12-19',
    items: [
      "🧹 Settings is easier to scan: everything is now grouped under My settings, Team and app, and, for Admins, People and positions. Each setting keeps its name and works the same; tap one to open it.",
    ],
  },
  {
    version: "1.9.13",
    date: '2026-12-19',
    items: [
      "📊 The \"Administrator\" account no longer appears in Settings › App checks or counts in its averages, so Admins see numbers for real teammates only.",
    ],
  },
  {
    version: "1.9.12",
    date: '2026-12-19',
    items: [
      "🪪 Setting up attendance badges? Attendance takers now get a step-by-step guide to connecting a card reader, choosing cards, linking them to people and fixing common problems. Find it in Attendance › Meeting sessions › Card Reader Setup, even before Badge check-in is turned on.",
    ],
  },
  {
    version: "1.9.11",
    date: '2026-12-19',
    items: [
      "🔕 Computer notifications now follow your switch: if push notifications are off in Settings, Limitless Scrum won't pop them up in Chrome or any other browser. Want them? Turn them on in Settings › Push Notifications.",
    ],
  },
  {
    version: "1.9.10",
    date: '2026-12-19',
    items: [
      "🔑 User Management now shows who has never logged in and who hasn't set their own password yet, for Admins and the leads who manage accounts.",
    ],
  },
  {
    version: "1.9.9",
    date: '2026-12-18',
    items: [
      "🖼️ Put photos in your Office documents and board guides: press Insert photo in the toolbar. Only people who can see the document can see its photos.",
    ],
  },
  {
    version: "1.9.8",
    date: '2026-12-18',
    items: [
      "🏆 The \"Administrator\" account no longer appears on the Top app checkers leaderboard, so the spots go to real teammates.",
    ],
  },
  {
    version: "1.9.7",
    date: '2026-12-18',
    items: [
      "🚀 Approved suggestions go to the preview by themselves again, one feature per release, with no release to pick.",
    ],
  },
  {
    version: "1.9.6",
    date: '2026-12-18',
    items: [
      "✋ Tasks can no longer be dragged between columns by accident. Open a task and use Move to, or switch dragging back on in Settings › Moving tasks.",
    ],
  },
  {
    version: "1.9.5",
    date: '2026-12-18',
    items: [
      "🚀 Limitless Scrum starts up more reliably after an update, so new versions (office guides and task work documents) can reach everyone.",
    ],
  },
  {
    version: '1.9.4',
    date: '2026-12-16',
    items: [
      "📝 Tasks can now have a work document for notes and progress. Open a task and press Start a work document: everyone on the task can open and edit it, and people added to the task later get in automatically.",
    ],
  },
  {
    version: '1.9.3',
    date: '2026-12-16',
    items: [
      "📘 Office documents can now be guides. Open your document, pick a board under \"Guide for\", and everyone on the team can read it from the new Guides button on that board. You can also attach guides to a task, so whoever is on it can see how it's done. Guides don't fill up Shared with me.",
    ],
  },
  {
    version: '1.9.2',
    date: '2026-12-15',
    items: [
      "🔎 User Management now has a search box. Type part of a name or email to find someone without scrolling through the whole list.",
    ],
  },
  {
    version: '1.9.1',
    date: '2026-12-15',
    items: [
      "🏆 The home page can now show a leaderboard of who checked Limitless Scrum most in the last 7 days. It starts off: a lead can turn on App check leaderboard in Settings › Features (App check counts must be on too) and choose how many people it lists in Settings › Home screen. When it's on, teammates can see the names and check counts of the people listed.",
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-15',
    items: [
      "💼 There's a new Office tab in the menu, for the team's photos and documents. Upload photos with a title and caption, flip through them full size, and download them.",
      "📝 Office documents work like Google Docs: headings, bold, lists, quotes, links and alignment, saved as you type. When someone else saves, you see their changes straight away. If you were both typing at once, you choose whose version to keep.",
      "🔒 You choose who sees each photo or document: only you, everyone on the team, certain people, or a group (the same groups as Messages). Documents can also let those people edit. Only the people you choose can open it, the photo files included.",
      "📦 Plan approvers now group built suggestions into releases. Approve a plan into a release (pick one, or type a new version like 1.9.1). Move a plan to another release until it goes out. Then press Send to preview, and later Go live, once for the whole release.",
      "🔔 Phone alerts stay with the person who turned them on. Signing out turns them off on that device, and the next person to sign in doesn't get them. Plan approvers who had alerts on: turn them on again once in Settings › Push Notifications.",
      "🛡️ Safer typing in Messages: only the server can now show \"is typing…\", so nobody can fake it, and someone sending a flood of typing signals is slowed down.",
    ],
  },
  {
    version: '1.8.32',
    date: '2026-12-15',
    items: [
      "➕ Admins can now add a new role right in Settings › Role descriptions, and edit the description of roles your team added there too. New roles also show up on the Org Chart and can be given to people right away.",
    ],
  },
  {
    version: '1.8.31',
    date: '2026-12-15',
    items: [
      "📋 Scouting now fills in your name for you. Open the Scouting tab and your Limitless Scrum name is already in the Scouter box. You can still change it, and a name you've already entered stays as it is. Sharing a device? Check the name before you start.",
    ],
  },
  {
    version: '1.8.30',
    date: '2026-12-15',
    items: [
      "💬 Messages now shows when someone is typing. With a conversation open, look just above the message box for \"John Doe is typing…\". It works in groups too, and only people in the conversation can see it.",
    ],
  },
  {
    version: '1.8.29',
    date: '2026-12-15',
    items: [
      "🪪 Badge check-in now has its own switch, and it starts off. With Attendance on, a lead can turn it on in Settings to use the badge kiosk; new sessions then start with everyone absent until they scan, unless they're already excused. Attendance takers will find scanner instructions in Attendance › Meeting sessions › Scanner Setup.",
    ],
  },
  {
    version: '1.8.28',
    date: '2026-12-15',
    items: [
      "📊 App checks now splits its averages in two: during robotics (while a meeting or competition on the calendar is happening) and outside robotics. Admins can find it in Settings › App checks when App check counts is on. Earlier checks can't be split, so the new averages start the day after this update.",
    ],
  },
  {
    version: '1.8.27',
    date: '2026-12-15',
    items: [
      "🔔 Limitless Scrum can now send alerts to your phone or computer, with its own logo. For now they are for plan approvers: when a plan is ready, on the preview, live, or needs attention. Turn them on in Settings › Push Notifications, then press Send a test notification to check. On an iPhone, add Limitless Scrum to your Home Screen first.",
    ],
  },
  {
    version: '1.8.26',
    date: '2026-12-15',
    items: [
      "🔎 You can now search for people when you add, edit or request a task. Type part of a name in Find a teammate, just above the names under Who's on it, and tick who you need. Anyone you already ticked stays ticked.",
    ],
  },
  {
    version: '1.8.25',
    date: '2026-12-15',
    items: [
      "🗂️ Settings is easier to get around: every section now starts closed, so you see a short list of names. Tap one to open it, and tap it again to close it.",
    ],
  },
  {
    version: '1.8.24',
    date: '2026-12-15',
    items: [
      "⏳ Suggestions in progress now say what is happening and how long the current step has been going. Plan approvers also see an estimated percent and finish time for that step, based on how long past ones took.",
    ],
  },
  {
    version: '1.8.23',
    date: '2026-12-15',
    items: [
      "🔎 You can now filter any Scrum board by project with the Project menu above the columns. It goes back to All projects when you leave the board, so you never have to remember to turn it off.",
    ],
  },
  {
    version: '1.8.22',
    date: '2026-12-15',
    items: [
      "📊 App checks is easier to read: Admins now see team averages, how much of the team opened the app each day, bars for each person's week, and how each person compares with their teammates. Find it in Settings › App checks when App check counts is on.",
    ],
  },
  {
    version: '1.8.21',
    date: '2026-12-15',
    items: [
      "🔑 Admins can now see what every position can do, as check-boxes in Settings › Position permissions, and change seven of them: announcements, polls, adding calendar events, attendance, team settings, role descriptions and message groups. The other boxes are locked for now. Nothing changes for anyone until an Admin changes a box.",
    ],
  },
  {
    version: '1.8.20',
    date: '2026-12-15',
    items: [
      "🔒 Admins can now mark a position as protected in Settings › Role descriptions, or in Settings › Org chart for positions your team added. Only Admins, people who hold that position and people above it can then give it or take it away.",
    ],
  },
  {
    version: '1.8.19',
    date: '2026-12-15',
    items: [
      "📊 Admins and Team Leads can now press See who voted on new anonymous polls. Everyone else still sees only the counts, and the poll says so before you vote. Anonymous polls posted before this update stay secret from everyone.",
    ],
  },
  {
    version: '1.8.18',
    date: '2026-12-15',
    items: [
      "👥 Every position now has its own message group, even if nobody holds it yet. Empty ones are listed at the bottom of New message and can be picked as soon as someone else has the position. Admins can set them up early in Settings › Message groups.",
    ],
  },
  {
    version: '1.8.17',
    date: '2026-12-15',
    items: [
      "🧭 Admins can now shape the Org Chart in Settings › Org chart: add positions with descriptions, make groups or sub-departments, move positions between them and change the order. New positions can be given to people right away; they don't change what anyone can do in the app.",
    ],
  },
  {
    version: '1.8.16',
    date: '2026-12-15',
    items: [
      "🗂️ Boards now stays in view in the left menu on shorter screens. Online Now hides when there isn't room for it, and the icons at the bottom move closer together if Boards needs more space.",
    ],
  },
  {
    version: '1.8.15',
    date: '2026-12-15',
    items: [
      "👥 Message groups now update on their own when someone's positions change, so a new message goes to the people who hold the position now. Conversations you've already started keep the same people.",
    ],
  },
  {
    version: '1.8.14',
    date: '2026-12-15',
    items: [
      "🗂️ Adding a board has moved from the left menu to Settings › Boards, so the menu lists only your boards. If you request boards instead of adding them, that's there too.",
    ],
  },
  {
    version: '1.8.13',
    date: '2026-12-15',
    items: [
      "📊 Admins can now see how many times each person checked the app on each of the last 7 days, with weekly and monthly averages, in Settings › App checks. It starts off: a lead can turn on App check counts in Settings › Features, and counting begins then.",
    ],
  },
  {
    version: '1.8.12',
    date: '2026-12-15',
    items: [
      "🧹 Plan approvers can now dismiss each Recently live box on the Suggestions page once they've seen it. It clears only from their own page, and the suggestion stays under Approved.",
    ],
  },
  {
    version: '1.8.11',
    date: '2026-12-15',
    items: [
      "👥 Messages now has groups you can pick when you start a new message. Your positions are already there as groups, and Admins can rename them, choose who is in them, delete them or add new ones in Settings › Message groups.",
    ],
  },
  {
    version: '1.8.10',
    date: '2026-12-15',
    items: [
      "💡 Approved suggestions now say that Claude will write a plan automatically. The \"Ask Claude for a plan\" button appears for plan approvers only if no plan has started after an hour.",
    ],
  },
  {
    version: '1.8.9',
    date: '2026-12-15',
    items: [
      "💡 The Suggestions box now keeps what you've typed if you go to another screen, so you can come back and finish it. It stays on that device until you submit it, clear it or log out.",
    ],
  },
  {
    version: '1.8.8',
    date: '2026-12-15',
    items: [
      "✅ When a finished task is waiting on several departments, the Project Manager can now sign off for the leads still missing, once at least one other lead has signed. The task shows who signed for whom.",
    ],
  },
  {
    version: '1.8.7',
    date: '2026-12-15',
    items: [
      "📖 Settings › Role descriptions now opens with each role's current wording already in the boxes, so leads can change a word or two without retyping it all.",
    ],
  },
  {
    version: '1.8.6',
    date: '2026-12-15',
    items: [
      "📂 When you widen the left menu, your boards are now listed right away if there's room for all of them. On smaller screens, press Boards to see them, as before.",
    ],
  },
  {
    version: '1.8.5',
    date: '2026-12-14',
    items: [
      "📣 Announcements can now use bold, italic and bullet lists, with buttons above the text box, and web links in them can be tapped.",
    ],
  },
  {
    version: '1.8.4',
    date: '2026-12-14',
    items: [
      "🔔 Marking a notification read on the home page now clears it from the bell too, so you only deal with it once.",
    ],
  },
  {
    version: '1.8.3',
    date: '2026-12-14',
    items: [
      "↕️ Settings › Menu order now covers the lower part of the left menu too (Org Chart, User Management, Suggestions, What's New, Profile, Settings). Log out always stays at the bottom.",
    ],
  },
  {
    version: '1.8.2',
    date: '2026-12-14',
    items: [
      "✏️ Account admins can now fix a member's name from that member's profile, and their attendance, tasks and other records move to the new name.",
    ],
  },
  {
    version: '1.8.1',
    date: '2026-12-14',
    items: [
      "📝 A task's description is now optional: add a title, who's on it and a due date, and you can save it.",
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-11',
    items: [
      // ---- Home and navigation (S1–S4) ----
      "📰 On a computer, announcements and polls now sit side by side on the home page; on a phone they stay one above the other.",
      "👋 The home page greeting is simply \"Welcome back, <your name>!\", without the emoji.",
      "🎂 Birthdays are no longer shown in the app: no birthday events on the calendar, no Birthdays This Week box and no birthday pop-up.",
      "✨ What's New has moved out of Settings: it's at the bottom of the icon strip on the left, next to Profile, Settings and Log out.",
      "↕️ Leads can set the order of the menu on the left for the whole team: in Settings › Menu order, move each item up or down, or choose \"Back to the usual order\".",
      // ---- Messages and notifications (S9, S10, S20, fix-chat-sender) ----
      "💬 Group messages: send a message to several people, or to a whole position, and it becomes one group conversation everyone in it sees and answers. Leave a group any time and you stop getting its messages.",
      "🔔 One \"Clear all\" button now empties your notifications, in the bell and on Home.",
      "🔄 Live updates no longer stop after you move between pages: new boards, notifications and other changes keep arriving without a reload.",
      "🔔 Notifications now come from the server: you're told when you're put on a task, when your request or suggestion is decided and when a reminder goes off, and no one can send a notice in someone else's name.",
      "👤 Chat messages show who sent them. Only the sender can edit their own, and leads can still remove any.",
      // ---- Announcements and polls (S11, S12–S13) ----
      "📣 Leads can now edit an announcement after posting it: the text, who it's for and how long it shows. Edited announcements say \"edited\".",
      "📊 Polls can be anonymous: when you make one, choose Tracked (everyone sees who voted for what) or Anonymous (only the counts, for everyone, leads included). Whoever posted a poll, or a lead, can now edit it; if an answer changes or goes, its votes are cleared and the poll says so.",
      // ---- Suggestions (S14–S17) ----
      "💡 Approving a suggestion now asks how important it is, from 1 (most important) to 5. The priority shows on the card, and approved ideas are listed most important first.",
      "✏️ You can edit your suggestion while it's pending or approved. Edited ones say \"edited\".",
      "📋 \"Copy suggestions\" copies every suggestion, one per line with its priority and replies, ready to paste anywhere.",
      "🧹 The ChatGPT helper box is gone from the Suggestions page.",
      // ---- Tasks (S18) ----
      "🗂️ \"Sides of the team\" on a task now lists all of your team's boards by their current names, new boards included. Rename a board and its side follows; delete it and the side goes away.",
      "🔒 Only leads can reopen a completed task, or move a signed-off task back from 100%, so a sign-off can't be undone by accident.",
      // ---- Roles, Org Chart and scouting (S7, S8, S19) ----
      "🎤 New Presentation team: Presentation Lead, Co-Lead and Member roles, with their own section on the Org Chart.",
      "🏭 New Manufacturing role under Mechanical on the Org Chart.",
      "🎵 Pit scouting asks a new, optional question: \"What song best defines your team?\" The answers are included in exports and sync.",
      "📖 Leads can write their own team's description for each role in Settings › Role descriptions.",
      // ---- Team privacy and safety (team-isolation-all, fix-notice-ownership, fix-chat-sender, 37 audit) ----
      "🛡️ Your team's space is now its own: each team has its own settings, Quick Chat's All channel is just your team, other teams see only your name, team and picture, and your Daily Pulse is seen only by you and your team's leads.",
      "📝 Only you, or a lead taking attendance, can change or withdraw your absence notice.",
      "📅 Only leads, Outreach and Finance add, change or remove calendar events (and whoever added an event can still change it); everyone else sends a request.",
      "🧾 The server now keeps a record of who changed or deleted what, and bulk deletes are limited.",
    ],
  },
  {
    version: '1.7.1',
    date: '2026-12-10',
    items: [
      "🗑️ Deleted tasks go to the Trash instead of disappearing. Open Trash under the board's name to see what was deleted, by whom, and how long is left. Restore puts a task back exactly as it was, for 30 days.",
      "✅ Finished tasks now need a sign-off. When a task reaches 100%, the lead or co-lead of each department it involves marks it done, and it moves to Completed once they all have. The card shows who has signed and who's still to sign, and the leads get a notification.",
      "🔔 Notifications about suggestions, task assignments and task leads now reach the right person, even when a name has a symbol in it or someone on another team has the same name.",
      "🤝 Shared team pages (the finance ledger, comms board, robot and software status, role trackers, meeting log, season goals and team settings) now save only what you changed, so two people editing at once no longer wipe out each other's work, and each page can only be changed by the roles that use it.",
      "🛡️ Your team's tasks, suggestions, requests and attendance are now private to your team: other teams using the app can't see or change them.",
      "💡 Only Admins can approve, deny or reply to suggestions; you can still withdraw your own while it's waiting.",
      "📋 Saving the same absence or standing notice again now updates it instead of adding a copy.",
      '💬 Messages: a message can go to up to 50 people at once. Guests and team logins no longer get a Messages tab.',
      '🏷️ Only real roles can be given: made-up role names are refused.',
      '🧭 Team Leads can edit the team pages leads can.',
      '🔐 New accounts can only be made by a lead: the server no longer accepts sign-ups.',
      '👥 Accounts a lead creates from an invitation now get the roles the invitation named.',
      "🔒 Team settings and shared pages can only be changed by the roles allowed to, however the change is sent.",
      "🛡️ Suggestion plans are visible only to your team, and only the approvers the team's mentor sets up can approve them.",
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-10',
    items: [
      '💡 Approved suggestions now get a plan from Claude: the problem, the opportunity and what would change. It shows up under Plans and releases on the Suggestions page.',
      '✅ Plan approvers approve a plan, ask for changes or reject it right in the app. Approved plans are built and put on the preview, and go live when an approver presses Go live.',
      '🏷️ If you made a suggestion, you can see where it is: plan ready, being built, on the preview, or live.',
    ],
  },
  {
    version: '1.6.1',
    date: '2026-12-10',
    items: [
      '🔒 Your notifications are now private: only you can see them, mark them read or clear them.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-10',
    items: [
      '🌗 Dark and light themes for the whole app. Pick Dark, Light or Match device under Appearance in Settings; every page, card and pop-up follows it.',
      '🧭 The menu is now a strip of icons that is always on the left. Point at it to see the names (on a phone, tap the arrows at the top). No more menu button; Profile, Settings and Log out are at the bottom of the strip.',
      '📣 Announcements on the home page. Leads post one for everyone or for chosen positions; the people it is for see it on Home and get a notification.',
      '💬 Messages: send one message to several people or to whole positions at once. Each person gets it as their own direct message.',
      '🗑️ Messages: delete a conversation with the bin at the top of it. It is removed for you; the other person keeps their copy.',
      '💬 The Messages page has the same top bar as every other page.',
      '🔔 New notifications are spelled out at the top of the home page, each with a tick to mark it read, and the bell lights up when something is unread.',
      '🏠 Opening the app always starts on Home. Refreshing the page keeps you where you were.',
      '🕒 Times and dates are US Central time on every device, including ones set to another time zone.',
      "🏷️ 'Co-Founder' now reads 'Admin'. Nobody's access changes.",
      '✏️ Edit home screen moved from the top of Home into Settings (leads).',
      "🚪 'About the Team' is no longer on the sign-in screen.",
      '🧹 The Import and Export buttons are gone from the boards.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-09',
    items: [
      '💬 Messages: send a teammate a direct message from Messages in the sidebar. They arrive instantly, the sidebar shows how many are unread, you can see when yours has been read, and it works on phones too.',
      '🔒 Only account admins can change roles, their own included. Everyone else edits just their own profile.',
      '🧑‍💻 Programming Leads can now manage accounts, roles and badges, like other leads.',
      '👑 Co-Founder, Mentor, Coach and Team Lead can only be given or removed by a Co-Founder, Mentor, Coach or Team Lead.',
      '📨 Only account admins can invite people, and only a Co-Founder, Mentor, Coach or Team Lead can invite someone as one.',
      "📨 Inviting someone as a Member or Guest now gives exactly that: no stray 'teammate' role, and guests get guest access.",
      '📊 Attendance opens as a spreadsheet: everyone down the side, meetings across the top, P, A, L or E in each square, with totals and an attendance % for each person and a count for each meeting. Pick dates or a subteam, and download it for Excel. Leads and mentors see the whole team; everyone else sees their own row.',
      '📋 Only the Project Manager, the Business Lead, the Team Lead and their co-leads take attendance now: they start meetings, mark people and fix mistakes, right in the spreadsheet with the arrow keys and P, A, L or E. Everyone else can look but not change it.',
      "📋 The attendance sheet's subteam filter matches the new roles: Media counts under Business, Pit Crew under Mechanical, and the Drive Team has its own group.",
      '🤖 Roles are FRC roles now. Business gains Media/Photography; Mechanical (with Electrical, CAD and the new Pit Crew) and Software (Programming and Strategy/Scouting) each have their own lead. A new Drive Team (Driver, Operator, Drive Coach, Human Player, Technician) and a Safety Captain have their own boxes on the Org Chart.',
      '🏷️ Nobody loses a role: Building now reads Mechanical, Wiring reads Electrical, Scouting reads Strategy/Scouting, and the Technical and Programming Leads read Mechanical Lead and Software Lead.',
      '🧹 Teams no longer have a league, and the Leagues chat is gone; team and alliance chat are unchanged.',
      "🧭 New Team Lead role for the student team captain. It sits at the top of the Org Chart, above Business, Mechanical and Software. Like Co-Founders, mentors and coaches, a Team Lead can give and take away senior roles and reset anyone's login. They can also take attendance.",
      "✏️ Changing someone's name keeps everything that's theirs with them: attendance, absence notices, tasks they're on or lead, requests, suggestions and poll votes. User Management no longer lists anyone twice.",
      '🏠 Signing in for the first time on a new device now opens Home, not the Main board.',
      '🛡️ Behind the scenes, the server now checks every change against who you are and what your role allows, so the rules above hold no matter how a change is sent.',
    ],
  },
  {
    version: '1.4.2',
    date: '2026-12-08',
    items: [
      '🧰 Gets 1.4.1 running on the team server: no changes you will see beyond 1.4.1.',
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-08',
    items: [
      "💾 Tasks have a Save button at the top too, next to the close button, so you don't have to scroll to the bottom of a long task to save it.",
      '⭐ A task can have a Task lead: the one person who leads it while the assignees do the work. It shows as ★ Lead on the card, and the lead gets a notification.',
      '🗳️ Polls on the Home page: leads ask a question, everyone votes, and everyone can see who voted for what. First up: should Franz buy Caleb a pizza?',
      '📌 A task added while looking at Main now lands on a board, instead of disappearing, and tasks that went missing that way are back on Main.',
      '🎯 My Tasks shows only your tasks again: people on two or more sides were seeing every task.',
      '🔧 In tasks, the Hardware team is now called the Technical team, matching its board.',
      "⚙️ Switching a feature on or off in Settings no longer turns off the team's other features, even right after opening the app, and two leads changing settings at once both keep their change. The switches wait until the team's settings have loaded.",
      "🔐 The sign-in screen no longer has a Create account button. New team members get their account from a lead, in User Management's Add Member.",
      '📊 Attendance is right in the sidebar instead of inside a Data folder.',
      '🔤 The Scouting and AI Manual titles are easy to read on the dark background.',
      "🔎 A mistyped scouting address now says it isn't found, instead of opening Limitless Scrum inside the scouting app.",
      '🛠️ Live updates are sturdier: a bad connection can no longer knock the app offline for everyone.',
    ],
  },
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
