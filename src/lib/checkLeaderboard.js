// How many people the home page's app check leaderboard can list. Used by the
// app (homeScreen.js) and the server (server/appVisits.js), so it imports
// nothing from the app.
export const LEADERBOARD_SIZES = [3, 5, 10, 15, 20, 25]
const USUAL_SIZE = 10

// The saved size, or the usual one when nothing (or nothing usable) is saved.
export const leaderboardSize = (saved) => (LEADERBOARD_SIZES.includes(saved) ? saved : USUAL_SIZE)
