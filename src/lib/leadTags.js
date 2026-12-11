// The lead roles: who leads (usePermissions' isLead) and who may edit the
// documents only leads edit (server/teamDocs.js). One list for both, so the
// Team Lead, added in 1.5.0, can't again be missing from one of them.
export const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead', 'Presentation Lead']
// Not the Co-Presentation Lead: Presentation is part of Business, and its
// co-lead has no lead powers (no sign-off, no reopening, no sides at 100%).
