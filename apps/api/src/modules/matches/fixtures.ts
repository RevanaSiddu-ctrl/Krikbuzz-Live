export interface CricketFixture {
  title: string;
  format: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversLimit: number;
}

export interface TeamSquad {
  batters: string[];
  bowlers: string[];
}

export const DEMO_OVERS_LIMIT = 5;

export const DEMO_FIXTURES: CricketFixture[] = [
  {
    title: 'India vs Australia — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'India',
    teamB: 'Australia',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    oversLimit: DEMO_OVERS_LIMIT,
  },
  {
    title: 'India vs England — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'India',
    teamB: 'England',
    teamAShort: 'IND',
    teamBShort: 'ENG',
    venue: 'Wankhede Stadium, Mumbai',
    oversLimit: DEMO_OVERS_LIMIT,
  },
  {
    title: 'Australia vs South Africa — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'Australia',
    teamB: 'South Africa',
    teamAShort: 'AUS',
    teamBShort: 'SA',
    venue: 'Melbourne Cricket Ground, Melbourne',
    oversLimit: DEMO_OVERS_LIMIT,
  },
  {
    title: 'India vs New Zealand — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'India',
    teamB: 'New Zealand',
    teamAShort: 'IND',
    teamBShort: 'NZ',
    venue: 'Eden Gardens, Kolkata',
    oversLimit: DEMO_OVERS_LIMIT,
  },
  {
    title: 'England vs Pakistan — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'England',
    teamB: 'Pakistan',
    teamAShort: 'ENG',
    teamBShort: 'PAK',
    venue: "Lord's Cricket Ground, London",
    oversLimit: DEMO_OVERS_LIMIT,
  },
  {
    title: 'South Africa vs India — Krikbuzz Live T5',
    format: 'T5',
    teamA: 'South Africa',
    teamB: 'India',
    teamAShort: 'SA',
    teamBShort: 'IND',
    venue: 'Newlands Cricket Ground, Cape Town',
    oversLimit: DEMO_OVERS_LIMIT,
  },
];

const SQUADS: Record<string, TeamSquad> = {
  India: {
    batters: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Kuldeep Yadav',
    ],
  },
  Australia: {
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Josh Inglis',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Josh Hazlewood',
      'Pat Cummins',
      'Adam Zampa',
      'Marcus Stoinis',
    ],
  },
  England: {
    batters: [
      'Phil Salt',
      'Jos Buttler',
      'Will Jacks',
      'Harry Brook',
      'Liam Livingstone',
      'Sam Curran',
      'Jacob Bethell',
      'Adil Rashid',
      'Jofra Archer',
      'Mark Wood',
      'Reece Topley',
    ],
    bowlers: [
      'Jofra Archer',
      'Mark Wood',
      'Reece Topley',
      'Adil Rashid',
      'Sam Curran',
    ],
  },
  'South Africa': {
    batters: [
      'Quinton de Kock',
      'Ryan Rickelton',
      'Aiden Markram',
      'Heinrich Klaasen',
      'David Miller',
      'Tristan Stubbs',
      'Marco Jansen',
      'Keshav Maharaj',
      'Kagiso Rabada',
      'Anrich Nortje',
      'Tabraiz Shamsi',
    ],
    bowlers: [
      'Kagiso Rabada',
      'Anrich Nortje',
      'Marco Jansen',
      'Keshav Maharaj',
      'Tabraiz Shamsi',
    ],
  },
  'New Zealand': {
    batters: [
      'Devon Conway',
      'Finn Allen',
      'Kane Williamson',
      'Rachin Ravindra',
      'Daryl Mitchell',
      'Glenn Phillips',
      'Mitchell Santner',
      'Michael Bracewell',
      'Tim Southee',
      'Trent Boult',
      'Lockie Ferguson',
    ],
    bowlers: [
      'Trent Boult',
      'Lockie Ferguson',
      'Tim Southee',
      'Mitchell Santner',
      'Rachin Ravindra',
    ],
  },
  Pakistan: {
    batters: [
      'Saim Ayub',
      'Mohammad Rizwan',
      'Babar Azam',
      'Fakhar Zaman',
      'Salman Agha',
      'Iftikhar Ahmed',
      'Shadab Khan',
      'Shaheen Afridi',
      'Naseem Shah',
      'Haris Rauf',
      'Abrar Ahmed',
    ],
    bowlers: [
      'Shaheen Afridi',
      'Naseem Shah',
      'Haris Rauf',
      'Shadab Khan',
      'Abrar Ahmed',
    ],
  },
};

export function getFixtureForCycle(cycle: number): CricketFixture {
  const safeIndex = Math.max(0, cycle - 1) % DEMO_FIXTURES.length;
  return DEMO_FIXTURES[safeIndex]!;
}

export function getTeamSquad(teamName: string): TeamSquad {
  return SQUADS[teamName] ?? SQUADS.India!;
}
