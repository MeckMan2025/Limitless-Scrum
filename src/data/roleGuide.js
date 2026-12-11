// Role reference shown in the User Management "Roles" popup.
// Grouped by side; each role has a short summary, common objectives, and where
// those objectives come from. Edit here to update the in-app role guide.
// name is the role's stored tag; the popup shows it through roleLabel()
// (data/orgRoles.js), so 'Wiring' reads as Electrical and so on.

export const ROLE_GUIDE = [
  {
    category: 'Leadership',
    roles: [
      {
        name: 'Team Lead',
        summary: 'The student team captain: leads the whole team, across Business, Mechanical and Software.',
        objectives: [
          'Set the team\'s student priorities with the leads, mentors and coaches.',
          'Keep the departments working toward the same robot and the same season goals.',
          'Speak for the team at competitions, with judges, and with sponsors and mentors.',
          'Give and remove senior roles, and record attendance when needed.',
          'Back up any lead who is out.',
        ],
        sources: [
          'Mentors and coaches',
          'The department leads and the Project Manager',
          'The game manual and the season plan',
        ],
      },
      {
        name: 'Project Manager',
        summary: 'Keeps the entire team organized and ensures projects move from ideas to completion on time. Coordinates people and deadlines but does not make every technical or business decision.',
        objectives: [
          "Create and maintain the team's season schedule.",
          'Turn large goals into smaller, manageable tasks.',
          'Assign each task an owner, priority, and deadline.',
          'Track progress across the technical and business sides.',
          'Run short planning and progress meetings.',
          'Identify delays, missing resources, and overloaded members.',
          'Coordinate work shared by multiple roles.',
          'Inform team leads when deadlines or goals are at risk.',
          'Help the team prepare for competitions, outreach events, and award deadlines.',
        ],
        sources: [
          "The team's season goals",
          'Technical and Business Leads',
          'Coaches and mentors',
          'Competition and event schedules',
          'FIRST award and submission deadlines',
          'Progress updates and problems reported by team members',
        ],
        example: 'If the team needs a working robot before its first competition, the Project Manager helps establish deadlines for CAD, ordering parts, building, wiring, programming, testing, and driver practice. The Technical Lead decides how the robot should work; the Project Manager makes sure the related work stays coordinated and on schedule.',
      },
    ],
  },
  {
    category: 'Business Side',
    roles: [
      {
        name: 'Business Lead',
        summary: "Oversees the team's nontechnical work and coordinates business, outreach, fundraising, communications, and award preparation.",
        objectives: [
          'Create a season-long business plan and calendar.',
          'Assign and monitor business-side projects.',
          'Coordinate award submissions and judging preparation.',
          'Keep the business and technical teams informed.',
          'Make sure important deadlines are met.',
        ],
        sources: [
          'Team goals and leadership meetings',
          'FIRST award requirements and deadlines',
          'Coaches and mentors',
          'Competition and event calendars',
          'Needs reported by other team roles',
        ],
      },
      {
        name: 'Outreach',
        summary: 'Builds relationships with the community and creates opportunities for the team to promote STEM and FIRST.',
        objectives: [
          'Organize robotics demonstrations and workshops.',
          'Visit schools, libraries, community events, or other teams.',
          'Track participation, attendance, and community impact.',
          'Develop lasting partnerships.',
          'Collect photos and information for awards and judging.',
        ],
        sources: [
          'Community needs and requests',
          'Schools and local organizations',
          'FIRST outreach and award criteria',
          'Team outreach goals',
          'Opportunities found by students, parents, and mentors',
        ],
      },
      {
        name: 'Financial',
        summary: "Manages the team's budget, purchases, fundraising records, and sponsor contributions.",
        objectives: [
          'Create and regularly update the team budget.',
          'Record income and expenses.',
          'Process purchase requests.',
          'Help organize fundraisers and sponsorship campaigns.',
          'Prepare financial information for the business plan.',
        ],
        sources: [
          'Robot parts and equipment requests',
          'Registration and travel costs',
          "The team's available funds",
          'School or nonprofit financial rules',
          'Fundraising goals established by team leadership',
        ],
      },
      {
        name: 'Communications',
        summary: 'Manages written communication, the team website, and social media, keeping the team’s public image professional and current.',
        objectives: [
          'Share schedules, deadlines, and team announcements.',
          'Write professional emails and thank-you messages.',
          'Contact sponsors, event organizers, and community partners.',
          'Maintain consistent team messaging.',
          'Update the team website with member, sponsor, event, and robot info.',
          'Post about meetings, outreach, sponsors, and competitions on social media.',
          'Recognize sponsors and community partners online.',
        ],
        sources: [
          'Team leaders and mentors',
          'Upcoming events and deadlines',
          'Sponsor and partner questions',
          'Parents, schools, and event organizers',
          'Team branding and safety policies',
        ],
      },
      {
        name: 'Media',
        summary: 'Captures the season in photos and video, for social media, sponsors and the Impact award.',
        objectives: [
          'Photograph and film build sessions, outreach and competitions.',
          'Keep an organized library of photos and video for the team.',
          'Supply Communications with images for posts, the website and sponsor updates.',
          'Help make the Impact award video and other award submissions.',
        ],
        sources: [
          'The season calendar and competition schedule',
          'Communications and Outreach plans',
          'Award requirements',
        ],
      },
    ],
  },
  {
    category: 'Mechanical & Software',
    roles: [
      {
        name: 'Technical Lead',
        summary: 'Coordinates the design, construction, programming, testing, and improvement of the robot.',
        objectives: [
          "Turn the team's game strategy into technical requirements.",
          'Divide projects among technical groups.',
          'Lead design reviews and major technical decisions.',
          'Track robot readiness, reliability, and testing.',
          'Coordinate with the drive team and business team.',
        ],
        sources: [
          'The official FRC game manual',
          'Team strategy and scoring priorities',
          'Testing and match results',
          'Technical team members',
          'Coaches, mentors, and inspection requirements',
        ],
      },
      {
        name: 'Assembly/Building',
        summary: "Manufactures, assembles, repairs, and improves the robot's physical mechanisms.",
        objectives: [
          'Build mechanisms according to approved designs.',
          'Measure and assemble parts accurately.',
          'Keep the robot strong, safe, and easy to repair.',
          'Perform maintenance and competition repairs.',
          'Report design or manufacturing problems.',
        ],
        sources: [
          'CAD drawings and design reviews',
          'Technical lead and mechanism owners',
          'Testing results and driver feedback',
          'Robot inspection requirements',
          'Damage or failures found during operation',
        ],
      },
      {
        name: 'CAD',
        summary: 'Creates digital models and drawings so the team can plan, evaluate, and manufacture robot components.',
        objectives: [
          'Model the complete robot and individual mechanisms.',
          'Check clearances, dimensions, and part compatibility.',
          'Produce drawings or files for manufacturing.',
          'Maintain organized and updated design files.',
          'Document important design changes and decisions.',
        ],
        sources: [
          'Game strategy and robot requirements',
          'Ideas developed during design meetings',
          'Measurements of existing components',
          'Feedback from builders and programmers',
          'Testing results and design reviews',
        ],
      },
      {
        name: 'Programming',
        summary: 'Develops and tests the software controlling the robot during autonomous and driver-controlled periods.',
        objectives: [
          'Program motors, servos, and sensors.',
          'Create reliable autonomous routines.',
          'Build clear and responsive driver controls.',
          "Test, debug, and document the robot's software.",
          'Use version control and keep backup copies.',
        ],
        sources: [
          'The official game rules',
          'Drive-team strategy',
          'Robot hardware and mechanism requirements',
          'Testing data and driver feedback',
          'Technical lead and competition performance',
        ],
      },
      {
        name: 'Wiring',
        summary: "Installs and maintains the robot's electrical system so every device receives reliable power and communication.",
        objectives: [
          'Connect motors, sensors, servos, hubs, and batteries correctly.',
          'Route and secure wires safely.',
          'Label important cables and ports.',
          'Diagnose electrical and connection problems.',
          'Maintain batteries and prepare electrical spare parts.',
        ],
        sources: [
          'The robot design and CAD layout',
          'FRC electrical and inspection rules',
          'Requirements from builders and programmers',
          'Problems discovered during testing',
          'Technical lead and hardware documentation',
        ],
      },
      {
        name: 'Manufacturing',
        summary: "Makes the robot's parts from the CAD drawings.",
        objectives: [
          'Cut, drill, machine and 3D print parts to the drawings.',
          'Check parts against the drawings before they go to assembly.',
          'Keep stock, tools and machines ready, and follow the shop safety rules.',
          'Tell CAD when a part is hard to make, so the design can change.',
        ],
        sources: [
          'CAD drawings and the parts list',
          'The Mechanical Lead and assembly',
          'The Safety Captain and shop rules',
        ],
      },
      {
        name: 'Pit Crew',
        summary: 'Keeps the robot ready to play between matches at competitions.',
        objectives: [
          'Repair and adjust the robot between matches.',
          'Swap and charge batteries, and track which are ready.',
          'Run the pre-match checklist and get the robot to the queue on time.',
          'Help the robot through inspection.',
          'Keep the pit organized, safe and ready for judges.',
        ],
        sources: [
          'Match schedule and queueing',
          'The robot inspection checklist',
          'Notes from the drive team after each match',
          'The Safety Captain and pit rules',
        ],
      },
    ],
  },
  {
    category: 'Presentation',
    roles: [
      {
        name: 'Presentation Lead',
        summary: "Leads the presentation team: the team's judged presentations, award interviews and pitch.",
        objectives: [
          'Plan what the team presents for each award and event, and who presents it.',
          'Run practice sessions and give feedback before judging.',
          'Gather the facts, photos and numbers presentations need from every department.',
          'Make sure presenters are ready and on time for judging slots.',
        ],
        sources: ['FIRST award descriptions and judging guidance', 'The Business Lead and the Impact submission', 'Coaches and mentors', 'Every department, for what the team built and did'],
      },
      {
        name: 'Presentation Member',
        summary: "Writes and gives the team's presentations: to judges, at events and to sponsors.",
        objectives: [
          'Learn the team story, the robot and the season well enough to answer questions.',
          'Help write and rehearse presentations and interview answers.',
          'Present at judging, events and sponsor meetings.',
        ],
        sources: ['The Presentation Lead', 'Department leads, about the robot and outreach', 'Past presentations and judges\' feedback'],
      },
    ],
  },
  {
    category: 'Shared Roles',
    roles: [
      {
        name: 'Scouting',
        summary: 'Collects and analyzes information about teams and matches to support strategy and alliance selection.',
        objectives: [
          'Record robot capabilities and match performance.',
          "Identify teams' strengths, weaknesses, and reliability.",
          'Prepare information for upcoming match strategy.',
          'Create alliance-selection rankings and recommendations.',
          'Check collected information for accuracy.',
        ],
        sources: [
          'Competition schedules and match observations',
          'Drive-team and strategy needs',
          'Official match results',
          'Conversations with other teams',
          'Questions established by team leadership',
        ],
      },
      {
        name: 'Scrummers',
        summary: 'Undecided — new role. Details coming soon.',
        objectives: [],
        sources: [],
      },
    ],
  },
  {
    category: 'Drive Team',
    roles: [
      {
        name: 'Driver',
        summary: 'Drives the robot in matches.',
        objectives: ['Practice driving until the robot is quick and safe to control.', 'Run the match plan with the alliance.', 'Report anything wrong with the robot after each match.'],
        sources: ['Practice time and match video', 'The drive coach and match strategy'],
      },
      {
        name: 'Operator',
        summary: "Runs the robot's mechanisms in matches, beside the driver.",
        objectives: ['Learn every mechanism control and its limits.', 'Work in step with the driver through each match.', 'Report mechanism problems after each match.'],
        sources: ['Practice time and match video', 'The drive coach and match strategy'],
      },
      {
        name: 'Drive Coach',
        summary: 'Calls strategy during the match and works with the alliance partners.',
        objectives: ['Plan each match with the alliance before it starts.', 'Watch the whole field and call the plays.', 'Keep the drive team calm and focused.'],
        sources: ['Scouting data and the match schedule', 'The game manual', 'Alliance partners'],
      },
      {
        name: 'Human Player',
        summary: 'Handles game pieces at the field during matches, as the game allows.',
        objectives: ['Learn the human player rules for this game.', 'Practice getting game pieces in quickly and accurately.', 'Stay in step with the driver and operator.'],
        sources: ['The game manual', 'The drive coach'],
      },
      {
        name: 'Technician',
        summary: "Sets up the robot, radio and driver station at the field, and is the robot's troubleshooter there.",
        objectives: ['Connect and check the robot and driver station before each match.', 'Fix connection and robot problems quickly at the field.', 'Pass robot issues to the pit crew.'],
        sources: ['The driver station and radio setup', 'Field staff (FTAs and CSAs)', 'The pit crew'],
      },
    ],
  },
  {
    category: 'Safety',
    roles: [
      {
        name: 'Safety Captain',
        summary: "Leads the team's safety program, in the shop, the pits and at events.",
        objectives: [
          'Make sure everyone wears safety glasses and follows the tool rules.',
          'Run safety training for new members.',
          'Keep the pit safe: batteries, cords, tools and walkways.',
          'Lead the safety program and any safety award entries.',
        ],
        sources: ['FIRST safety rules', 'Shop rules and mentors', 'Event safety staff'],
      },
    ],
  },
]
