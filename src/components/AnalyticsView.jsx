import { Activity } from 'lucide-react'
import AppVisits from './AppVisits'
import AppSessions from './AppSessions'

// Analytics, in the lower part of the left menu: how the team uses the app, for
// our Admins while the App check counts switch is on (App.jsx decides who sees
// it, the server what they get: server/appVisits.js, server/appSessions.js).
export default function AnalyticsView() {
  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <h2 className="text-xl font-bold text-gray-100 flex items-center gap-2">
        <Activity size={22} className="text-brand-silver" />
        Analytics
      </h2>
      <AppVisits />
      <AppSessions />
    </div>
  )
}
