import { useState } from 'react'
import { FolderKanban } from 'lucide-react'
import { restHeaders } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'
import { notifyRequestReviewers } from '../utils/requestRouting'

// Settings › Boards: add a board or, for members who are not leads, ask for
// one. It used to be a button under the boards in the left menu (Sidebar.jsx),
// where it took room from the list. Guests can do neither, so they don't see it.
export default function BoardsSettings({ onAddBoard }) {
  const { username, user } = useUser()
  const { canEditContent, canRequestContent } = usePermissions()
  const { addToast } = useToast()
  const [name, setName] = useState('')

  if (!canEditContent && !canRequestContent) return null

  const handleAddBoard = (e) => {
    e.preventDefault()
    if (!name.trim()) return
    onAddBoard(name.trim())
    setName('')
  }

  const handleRequestBoard = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    const request = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      type: 'board',
      data: { name: name.trim() },
      requested_by: username,
      requested_by_user_id: user?.id,
      status: 'pending',
    }
    setName('')
    addToast('Board request submitted for approval', 'success')
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
    fetch(`${supabaseUrl}/rest/v1/requests`, {
      method: 'POST',
      headers: {
        ...restHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    }).catch(err => console.error('Failed to request board:', err))
    notifyRequestReviewers(request)
  }

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <FolderKanban size={16} className="text-brand-blue-ink" />
        Boards
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        {canEditContent
          ? 'Add a board for your team. It appears under Boards in the left menu.'
          : 'Ask for a new board. A lead has to approve it first.'}
      </p>
      <form onSubmit={canEditContent ? handleAddBoard : handleRequestBoard} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Board name"
          aria-label="Board name"
          className="flex-1 min-w-[10rem] px-3 py-2 border border-gray-300 bg-white text-gray-800 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-dark"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="px-4 py-2 rounded-lg text-sm font-semibold text-brand-black bg-brand-yellow hover:bg-brand-yellow-dark transition-colors disabled:opacity-40"
        >
          {canEditContent ? 'Add board' : 'Request board'}
        </button>
      </form>
    </section>
  )
}
