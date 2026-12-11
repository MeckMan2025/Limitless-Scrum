// The team's roles: one catalog for the Org Chart, the role pickers in User
// Management and on profiles, and the hover descriptions.
//
// Business, Mechanical and Software are equal departments, each with its own
// lead. Presentation is part of Business: its lead acts as a Business co-lead. The Drive Team and the Safety Captain sit beside them: the drive
// team is its own group at competitions, and safety is everyone's.
//
// TAGS ARE STORED, LABELS ARE SHOWN. A person's roles are kept as tag strings
// in profiles.function_tags, and several of those strings are checked by
// usePermissions and server/functions.js, so they never change. What changed
// for FRC is only what people see, through ROLE_LABELS below:
//   'Co-Founder' shows as Admin, 'Assembly/Building' as Mechanical, 'Wiring' as Electrical,
//   'Scouting' as Strategy/Scouting, 'Technical Lead' as Mechanical Lead and
//   'Programming Lead' as Software Lead (and their Co- versions).
// New roles get new tags, written to be readable as they are.

export const ROLE_LABELS = {
  // Shown as Admin; the stored tag (and every permission check) stays 'Co-Founder'.
  'Co-Founder': 'Admin',
  'Assembly/Building': 'Mechanical',
  'Wiring': 'Electrical',
  'Scouting': 'Strategy/Scouting',
  'Technical Lead': 'Mechanical Lead',
  'Co-Technical Lead': 'Co-Mechanical Lead',
  'Programming Lead': 'Software Lead',
  'Co-Programming Lead': 'Co-Software Lead',
  'Media': 'Media/Photography',
}

// What to show for a stored tag.
export const roleLabel = (tag) => ROLE_LABELS[tag] || tag

export const BUSINESS_ROLES = [
  { tag: 'Communications', desc: 'Emails, the team website, social media and the team\'s voice with sponsors and the community.' },
  { tag: 'Finance', desc: 'The season budget, fundraising, sponsorship money, registration fees and reimbursements.' },
  { tag: 'Outreach', desc: 'Community events, demos and STEM outreach, and the record of them for awards.' },
  { tag: 'Media', desc: 'Photos and video of the build season and competitions, for social media, sponsors and the Impact award.' },
]

// Mechanical (blue) and Software (green) stand beside Business, not under a
// shared "Technical" umbrella: there is no lead above the two of them.
// Mechanical's key is still 'hardware': task sides and boards are keyed by it.
export const TECHNICAL_GROUPS = [
  {
    key: 'hardware', label: 'Mechanical', color: 'blue',
    leadTag: 'Technical Lead',
    coLeadTag: 'Co-Technical Lead',
    roles: [
      { tag: 'Assembly/Building', desc: 'Builds, machines and assembles the robot\'s drivetrain and mechanisms, and keeps them working.' },
      { tag: 'Wiring', desc: 'Wires the robot: battery, power distribution, motor controllers, the roboRIO, CAN and sensors.' },
      { tag: 'CAD', desc: 'Designs the robot in CAD: mechanisms, the full robot model and drawings to build from.' },
      { tag: 'Manufacturing', desc: 'Makes the robot\'s parts from the CAD drawings: cutting, drilling, machining and 3D printing, and keeps the tools and stock ready.' },
      { tag: 'Pit Crew', desc: 'Keeps the robot ready between matches at competitions: repairs, battery swaps, checklists and inspection.' },
    ],
  },
  {
    key: 'software', label: 'Software', color: 'green',
    leadTag: 'Programming Lead',
    coLeadTag: 'Co-Programming Lead',
    roles: [
      { tag: 'Programming', desc: 'Writes the robot code: autonomous routines, teleop controls, vision and sensors.' },
      { tag: 'Scouting', desc: 'Scouts other teams\' robots and matches, and turns the data into match strategy and the pick list.' },
    ],
  },
]

// The presentation team: judged presentations and award interviews (Impact,
// Engineering Inspiration) and the team's pitch at events.
export const PRESENTATION_ROLES = [
  { tag: 'Presentation Member', desc: 'Writes and gives the team\'s judged presentations and award interviews, and the pitch at events and to sponsors.' },
]

// Flattened technical roles (used for catalog/extra-tag detection).
export const TECHNICAL_ROLES = TECHNICAL_GROUPS.flatMap(g => g.roles)

// The departments, side by side and equal. Each owns its own lead.
export const DEPARTMENTS = [
  { key: 'business', label: 'Business', color: 'orange', leadTag: 'Business Lead', coLeadTag: 'Co-Business Lead', roles: BUSINESS_ROLES },
  ...TECHNICAL_GROUPS.map(g => ({ key: g.key, label: g.label, color: g.color, leadTag: g.leadTag, coLeadTag: g.coLeadTag, roles: g.roles })),
  // Part of Business (parent): its lead is a Business co-lead, and the Org
  // Chart draws it inside the Business box.
  { key: 'presentation', label: 'Presentation', color: 'teal', parent: 'business', leadTag: 'Presentation Lead', coLeadTag: 'Co-Presentation Lead', roles: PRESENTATION_ROLES },
]

// The people behind the glass at a match, and at the field's edge.
export const DRIVE_TEAM_ROLES = [
  { tag: 'Driver', desc: 'Drives the robot in matches.' },
  { tag: 'Operator', desc: 'Runs the robot\'s mechanisms in matches, beside the driver.' },
  { tag: 'Drive Coach', desc: 'Calls strategy during the match and works with the alliance partners. Can be a student or an adult.' },
  { tag: 'Human Player', desc: 'Handles game pieces at the field during matches, as the game allows.' },
  { tag: 'Technician', desc: 'Sets up and checks the robot, radio and driver station at the field, and is the robot\'s troubleshooter there.' },
]

// For the whole team, not one department.
// The student team captain, over all of it: Business, Mechanical, Software,
// the Drive Team and Safety. A senior lead, like the Co-Founders, mentors and
// coaches (SENIOR_TAGS in usePermissions.js and server/functions.js).
export const TEAM_LEAD_ROLE = {
  tag: 'Team Lead',
  desc: 'The student team captain. Leads the whole team across Business, Mechanical and Software, speaks for the team at events and with mentors, and has the final student say on priorities.',
}

export const SAFETY_ROLES = [
  { tag: 'Safety Captain', desc: 'Leads the team\'s safety: safety glasses and tool rules in the shop and pits, battery handling, and the safety program.' },
]

// Leadership / support role descriptions (tooltips for those sections)
export const LEAD_DESC = {
  'Business Lead': 'Leads the business department: communications, finance, outreach and media.',
  'Technical Lead': 'Leads the mechanical department: building, electrical, CAD, manufacturing and the pit crew.',
  'Programming Lead': 'Leads the software department: programming and strategy/scouting.',
  'Presentation Lead': 'Leads the presentation team (part of Business): judged presentations, award interviews and the team\'s pitch. Acts as a Business co-lead and signs off Business tasks.',
  'Team Lead': TEAM_LEAD_ROLE.desc,
  'Project Manager': 'Keeps the build season on schedule: tasks, deadlines and the whole team.',
  'Co-Business Lead': 'Shares the Business Lead job.',
  'Co-Technical Lead': 'Shares the Mechanical Lead job.',
  'Co-Programming Lead': 'Shares the Software Lead job.',
  'Co-Presentation Lead': 'Helps the Presentation Lead. A title: a Presentation member, with no lead powers.',
  'Co-Project Manager': 'Shares the Project Manager job.',
  'Co-Founder': 'Runs the app for the team: accounts, roles, settings and suggestions.',
  'Mentor': 'Adult mentor guiding the team.',
  'Coach': 'Team coach and adult supervisor.',
}

// Tags that describe leadership/standing, NOT a functional role box.
export const LEADERSHIP_TAGS = new Set([
  'Co-Founder', 'Coach', 'Mentor', 'Team Lead', 'Project Manager',
  'Business Lead', 'Technical Lead', 'Programming Lead', 'Team', 'Business', 'Technical',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead',
  'Presentation Lead', 'Co-Presentation Lead',
])

// Every role box the Org Chart knows, so anything else is a custom role.
export const CATALOG_ROLES = [...BUSINESS_ROLES, ...TECHNICAL_ROLES, ...PRESENTATION_ROLES, ...DRIVE_TEAM_ROLES, ...SAFETY_ROLES]

// Build a { tag -> description } lookup from everything above.
export const ROLE_DESC = (() => {
  const m = {}
  for (const r of CATALOG_ROLES) m[r.tag] = r.desc
  for (const [k, v] of Object.entries(LEAD_DESC)) m[k] = v
  m['Guest'] = 'Limited access: can view boards, tasks and the calendar only.'
  return m
})()

// The role pickers (User Management, profiles), grouped the way the Org
// Chart is. Values are tags; show them with roleLabel().
export const ROLE_PICKER_GROUPS = [
  { label: 'Leadership', roles: ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead', 'Presentation Lead'] },
  { label: 'Co-Leads', roles: ['Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead'] },
  // Co-Presentation Lead is a title, picked with the Presentation roles.
  ...DEPARTMENTS.map(d => ({ label: d.label, roles: [...(d.key === 'presentation' ? ['Co-Presentation Lead'] : []), ...d.roles.map(r => r.tag)] })),
  { label: 'Drive Team', roles: DRIVE_TEAM_ROLES.map(r => r.tag) },
  { label: 'Safety', roles: SAFETY_ROLES.map(r => r.tag) },
  { label: 'Access', roles: ['Guest'] },
]
export const PICKER_ROLES = ROLE_PICKER_GROUPS.flatMap(g => g.roles)
