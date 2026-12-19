// One card of Settings: a title and a line saying who it is for, which always
// show, over its rows (SettingsSection.jsx). A row that renders nothing leaves
// no line behind, so a row may decide for itself whether to show.
export default function SettingsGroup({ title, description, children }) {
  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100">
      <div className="px-5 pt-5 pb-3">
        <h3 className="font-semibold text-gray-800">{title}</h3>
        <p className="text-xs text-gray-600">{description}</p>
      </div>
      <div className="border-t border-gray-100 divide-y divide-gray-100">
        {children}
      </div>
    </section>
  )
}
