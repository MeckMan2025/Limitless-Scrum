// Fills in the scouter's name for the scouting app (public/scouting/), which is
// served from this app's address and so shares its local storage. It reads
// these keys when it starts. They are its own (K in FRC-Scouting.html): if it
// ever renames them, scouts are back to typing their name.
const SETTINGS_KEY = 'frcs.settings'
const PIT_DRAFT_KEY = 'frcs.pitDraft'

const isBlank = (value) => !String(value ?? '').trim()

// Only ever fills a gap: a name already saved there is left as it is.
// `storage` is for the tests; it is window.localStorage otherwise.
export function fillScouterName(name, storage) {
  const scouter = String(name ?? '').trim()
  if (!scouter) return

  try {
    // Looked up in here, not as a default argument: where storage is blocked,
    // just reading window.localStorage throws.
    const store = storage ?? window.localStorage

    const settings = JSON.parse(store.getItem(SETTINGS_KEY) ?? '{}')
    if (!isBlank(settings.scouter)) return
    store.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, scouter }))

    // The scouting app gives its match and pre-event drafts the name from its
    // settings, but not its pit draft. A draft with an id is an older entry
    // being edited, so whose it is isn't ours to say.
    const draft = JSON.parse(store.getItem(PIT_DRAFT_KEY) ?? 'null')
    if (draft && !draft.id && isBlank(draft.scouter)) {
      store.setItem(PIT_DRAFT_KEY, JSON.stringify({ ...draft, scouter }))
    }
  } catch {
    // Blocked, full or unreadable storage: Scouting still opens, and the
    // scout types their name.
  }
}
