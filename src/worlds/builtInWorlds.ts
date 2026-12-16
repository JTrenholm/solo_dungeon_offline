import type {
  AvatarConfig,
  CharacterFlaw,
  CustomWorldMonsterSpec,
  SkillKey,
  SkillsMap,
  WorldPreset,
} from '../types/game';

export const SKILL_META: Array<{ key: SkillKey; label: string; shortDesc: string }> = [
  { key: 'brawn', label: 'Brawn', shortDesc: 'Force, grappling, lifting, heavy blows' },
  { key: 'agility', label: 'Agility', shortDesc: 'Stealth, climbing, evasion, quick hands' },
  { key: 'grit', label: 'Grit', shortDesc: 'Endurance, pain tolerance, steady survival' },
  { key: 'wits', label: 'Wits', shortDesc: 'Observation, deduction, navigation, spotting traps' },
  { key: 'craft', label: 'Craft', shortDesc: 'Locks, wiring, medicine, jury-rigging gear' },
  { key: 'nerve', label: 'Nerve', shortDesc: 'Bluffing, coercion, poise under fire, command' },
];

export {
  SKILL_BASE_VALUE,
  SKILL_BONUS_BUDGET,
  SKILL_MIN_CREATION,
  SKILL_MAX_CREATION,
  SKILL_STEP,
  SKILL_TOTAL_BUDGET,
} from '../engine/scaleMigration';

export interface ArchetypeTemplate {
  id: string;
  name: string;
  role: string;
  perk: string;
  skills: SkillsMap;
  suggestedFlawId: string;
  suggestedAvatar: AvatarConfig;
}

export const BUILT_IN_FLAWS: CharacterFlaw[] = [
  {
    id: 'bad-knee',
    name: 'Bad Knee',
    mechanicalEffect: 'Sprinting, climbing, or sudden evasive leaps risk lockup (-15% Agility under strain).',
    triggerSkill: 'agility',
  },
  {
    id: 'wanted-face',
    name: 'Wanted Face',
    mechanicalEffect: 'Patrols and informers recognize you quickly; failed social checks draw extra attention (-15% Nerve).',
    triggerSkill: 'nerve',
  },
  {
    id: 'shaky-hands',
    name: 'Shaky Hands',
    mechanicalEffect: 'Delicate repairs, surgery, or steady aim under pressure suffer jitter (-10% Craft).',
    triggerSkill: 'craft',
  },
  {
    id: 'tunnel-vision',
    name: 'Tunnel Vision',
    mechanicalEffect: 'When focused on one threat, flanking hazards or hidden watchers slip past (-10% Wits).',
    triggerSkill: 'wits',
  },
  {
    id: 'old-ribs',
    name: 'Cracked Ribs',
    mechanicalEffect: 'Heavy impacts wind you fast; rough physical exertion risks reopening old trauma (-15% Grit).',
    triggerSkill: 'grit',
  },
  {
    id: 'short-fuse',
    name: 'Short Fuse',
    mechanicalEffect: 'Provocation pushes you toward reckless force before checking exits (-15% under confrontation).',
    triggerSkill: 'brawn',
  },
];

export const ARCHETYPE_TEMPLATES: ArchetypeTemplate[] = [
  {
    id: 'infiltrator',
    name: 'Infiltrator',
    role: 'Ghost Courier',
    perk: 'Silent Footwork — First stealth move in a dark or dim room gains a clean edge.',
    skills: { brawn: 40, agility: 75, grit: 45, wits: 65, craft: 55, nerve: 50 },
    suggestedFlawId: 'wanted-face',
    suggestedAvatar: {
      build: 'lean',
      headwear: 'hood',
      gear: 'trenchcoat',
      face: 'half-mask',
      accentColor: '#d99b26',
    },
  },
  {
    id: 'bruiser',
    name: 'Bruiser',
    role: 'Deck Enforcer',
    perk: 'Breaker\'s Leverage — Forcing doors, barricades, or grapples hits twice as hard.',
    skills: { brawn: 75, agility: 50, grit: 70, wits: 45, craft: 40, nerve: 50 },
    suggestedFlawId: 'bad-knee',
    suggestedAvatar: {
      build: 'broad',
      headwear: 'shaved',
      gear: 'armored-rig',
      face: 'cheek-scar',
      accentColor: '#c95b49',
    },
  },
  {
    id: 'fixer',
    name: 'Fixer',
    role: 'Broker & Smuggler',
    perk: 'Silver Ledger — Reading motives and cutting fast deals yields extra leverage.',
    skills: { brawn: 35, agility: 50, grit: 45, wits: 70, craft: 55, nerve: 75 },
    suggestedFlawId: 'wanted-face',
    suggestedAvatar: {
      build: 'balanced',
      headwear: 'brim-hat',
      gear: 'tailored-coat',
      face: 'clean',
      accentColor: '#5ea88d',
    },
  },
  {
    id: 'medic',
    name: 'Medic',
    role: 'Field Surgeon',
    perk: 'Triage Kit — Stabilizing wounds and improvising remedies works even under dim light.',
    skills: { brawn: 45, agility: 45, grit: 60, wits: 70, craft: 75, nerve: 35 },
    suggestedFlawId: 'shaky-hands',
    suggestedAvatar: {
      build: 'balanced',
      headwear: 'cropped',
      gear: 'flight-jacket',
      face: 'goggles',
      accentColor: '#5c8fd6',
    },
  },
];

export const RANDOM_CHARACTER_POOL = {
  names: [
    'Maren Vance',
    'Kaelen Thorne',
    'Sora Lindqvist',
    'Tomasz Kowal',
    'Nadia Okafor',
    'Elias Mercer',
    'Rhea Calder',
    'Dante Holloway',
    'Bram Solis',
    'Inez Marlow',
  ],
  roles: [
    'Hull Mechanic',
    'Disgraced Courier',
    'Harbor Smuggler',
    'Relic Appraiser',
    'Night Watchman',
    'Field Medic',
    'Cipher Runner',
    'Salvage Diver',
  ],
  goals: [
    'Recover the sealed ledger before dawn.',
    'Extract an indebted contact alive without alerting the watch.',
    'Expose the double-cross and escape with enough coin to vanish.',
    'Find the missing manifest and prove who ordered the lockdown.',
    'Secure a quiet route out before the perimeter seals shut.',
  ],
  perks: [
    'Silent Footwork — Moving through dim shadows draws minimal attention.',
    'Triage Kit — Field dressing restores extra stability after an injury.',
    'Cold Read — Spot armed threats and bluff tells before acting.',
    'Wire & Wedge — Bypass mechanical locks and jerry-rigged panels fast.',
    'Iron Grip — Never drops gear under shock or sudden impact.',
  ],
};

export const BUILT_IN_WORLDS: WorldPreset[] = [
  {
    id: 'void-reaver-hijack',
    name: 'Void-Reaver Hijack',
    era: 'Hard Sci-Fi · Orbital Freight',
    tone: 'Claustrophobic Zero-G Thriller',
    premise:
      'Bulk carrier MV Cassini has been boarded mid-burn by void-reaver corsairs. Emergency bulkheads are cycling, comms are jammed, and rival salvage crews are cutting into the cargo spine.',
    currencyName: 'Scrip',
    dangerLabel: 'Hull Alert',
    factions: ['Ironjaw Corsairs', 'Cassini Bridge Crew', 'Black-Box Salvagers'],
    accentHint: '#d99b26',
  },
  {
    id: 'shadows-of-1777',
    name: '1777: Shadows of New York',
    era: 'Historical Espionage · Occupied Port',
    tone: 'Lantern-Lit Spy Noir',
    premise:
      'Winter curfew grips British-occupied Manhattan. Smugglers row past patrol sloops in thick harbor fog while double agents trade coded dispatches in tavern cellars and burned-out warehouses.',
    currencyName: 'Shillings',
    dangerLabel: 'Curfew Watch',
    factions: ['Crown Garrison', 'Culper Cell', 'Dockside Cutthroats'],
    accentHint: '#c97a3a',
  },
  {
    id: 'sunken-reliquary',
    name: 'The Sunken Reliquary',
    era: 'Low Fantasy · Flooded Ruin',
    tone: 'Damp Subterranean Delve',
    premise:
      'A half-drowned cathedral beneath the salt cliffs opens only during neap tide. Rival relic-hunters, blind bell-wardens, and rising brackish water turn every gallery into a race against the flood.',
    currencyName: 'Silver Marks',
    dangerLabel: 'Tide Surge',
    factions: ['Bell-Tower Wardens', 'Gilded Reliquary Guild', 'Tide Scavengers'],
    accentHint: '#5ea88d',
  },
  {
    id: 'rustbelt-salvage',
    name: 'Rustbelt Salvage',
    era: 'Near-Future Industrial · Dead Zone',
    tone: 'Gritty Scrapyard Western',
    premise:
      'Across a shuttered megafactory corridor, scrap syndicates tax every rail spur and copper conduit. Tonight a forgotten automated vault has powered back on—and three crews want what is inside.',
    currencyName: 'Chits',
    dangerLabel: 'Syndicate Heat',
    factions: ['Foundry Syndicate', 'Rail-Yard Freebooters', 'Night-Shift Union'],
    accentHint: '#c95b49',
  },
];

export interface WorldLocationTemplate {
  name: string;
  zoneType: string;
  atmosphere: string;
  lighting?: { label: string; level: 'bright' | 'dim' | 'dark' | 'strobe' };
  cover?: [string, string];
  hazard?: string;
}

export interface WorldGenerationPool {
  locationTemplates: WorldLocationTemplate[];
  lightingPool: Array<{ label: string; level: 'bright' | 'dim' | 'dark' | 'strobe' }>;
  coverPool: string[];
  hazardPool: string[];
  cluePool: Array<{ title: string; detail: string }>;
  npcNames: string[];
  npcRoles: {
    UNARMED_CIVILIAN: Array<{ role: string; gear: string }>;
    IMPROVISED_DEFENDER: Array<{ role: string; gear: string }>;
    ARMED_GUARD: Array<{ role: string; gear: string }>;
    HEAVY_ENFORCER: Array<{ role: string; gear: string }>;
  };
  clockTemplates: Array<{ name: string; segments: number; consequence: string }>;
  defaultGoals: string[];
  monsterTemplates?: CustomWorldMonsterSpec[];
  dropEvidencePool?: Array<{
    title: string;
    detail: string;
    itemType: 'keycard' | 'note' | 'radio' | 'key' | 'gear';
  }>;
}

export const WORLD_DEFAULT_GOALS: Record<string, string[]> = {
  'void-reaver-hijack': [
    'Recover the sealed black-box ledger before the Cassini slips out of orbit.',
    'Reach the docked boarding skiff before the corsairs seal the cargo spine.',
    'Pull the trapped bridge officer out alive before emergency bulkheads lock.',
    'Uncover who jammed the distress beacon and escape with the override code.',
  ],
  'shadows-of-1777': [
    'Smuggle the coded Culper dispatch onto the midnight harbor sloop.',
    'Unmask the Crown informer inside the dockside cell before curfew sweep.',
    'Retrieve the forged harbor passes from the occupied wharf office.',
    'Get your wounded contact past the redcoat bridge post before dawn.',
  ],
  'sunken-reliquary': [
    "Recover the drowned abbot's seal before high tide floods the vaults.",
    'Claim the ossuary relic before the rival guild collapses the causeway.',
    'Find the dry cliffside cistern tunnel and slip past the bell-wardens.',
    'Retrieve the lost expedition ledger before the rising tide seals the nave.',
  ],
  'rustbelt-salvage': [
    'Crack the awakened automated vault before the Syndicate convoy rolls in.',
    'Recover the stamped rail manifest and strip the vault master core.',
    'Clear your syndicate debt in one clean haul and vanish down the freight spur.',
    'Beat the rival freebooter crew to the substation breaker and vault annex.',
  ],
};

export function getGenreMatchedGoalsForWorld(worldId?: string): string[] {
  if (worldId && WORLD_DEFAULT_GOALS[worldId]) {
    return WORLD_DEFAULT_GOALS[worldId];
  }
  return RANDOM_CHARACTER_POOL.goals;
}

export const WORLD_POOLS: Record<string, WorldGenerationPool> = {
  'void-reaver-hijack': {
    locationTemplates: [
      {
        name: 'Cargo Bay 4',
        zoneType: 'Hold',
        atmosphere: 'Mag-clamped shipping pods rattle as thruster pulses shudder through the deck.',
        lighting: { label: 'Harsh Work-Bay Floods', level: 'bright' },
        cover: ['Mag-locked ore containers', 'Hydraulic pallet loader'],
        hazard: 'a slick hydraulic fluid spill across the loading lane',
      },
      {
        name: 'Port Airlock Vestibule',
        zoneType: 'Transit',
        atmosphere: 'Frost coats the inner seal; warning stencils glow dull amber.',
        lighting: { label: 'Amber Emergency Strobe', level: 'strobe' },
        cover: ['Ribbed pressure bulkhead', 'EVA suit locker frame'],
        hazard: 'an intermittent decompression draft tugging at loose gear',
      },
      {
        name: 'Hydroponics Spine',
        zoneType: 'Utility',
        atmosphere: 'Broken mist nozzles rain across overturned steel planters.',
        lighting: { label: 'Dim Deck Strip LEDs', level: 'dim' },
        cover: ['Overturned steel planters', 'Irrigation pump housing'],
        hazard: 'slick algae-coated deck grating',
      },
      {
        name: 'Auxiliary Reactor Pit',
        zoneType: 'Engineering',
        atmosphere: 'Low turbine hum vibrates in your teeth beneath grated catwalks.',
        lighting: { label: 'Sparking Arc-Weld Glare', level: 'strobe' },
        cover: ['Coolant manifold housing', 'Lead-lined shielding baffle'],
        hazard: 'an exposed 400V busbar spitting blue sparks',
      },
      {
        name: 'Crew Mess & Galley',
        zoneType: 'Quarters',
        atmosphere: 'Magnetic trays lie scattered across bolted tables; cold coffee floats in beads.',
        lighting: { label: 'Flickering Galley Fluorescents', level: 'dim' },
        cover: ['Bolted steel mess table', 'Galley ration freezer'],
        hazard: 'broken ceramic shards and drifting scalding steam',
      },
      {
        name: 'Telemetry Relay Alcove',
        zoneType: 'Comms',
        atmosphere: 'Snipped fiber bundles dangle from an open maintenance cabinet.',
        lighting: { label: 'Cold Console Status Glow', level: 'dim' },
        cover: ['Armored server rack', 'Open relay cabinet door'],
        hazard: 'snarled overhead fiber cables ready to snag a boot',
      },
      {
        name: 'Starboard Umbilical Tube',
        zoneType: 'Corridor',
        atmosphere: 'Narrow pressure ribs echo with distant metallic footsteps.',
        lighting: { label: 'Pitch Black — Helmet Lamp Only', level: 'dark' },
        cover: ['Pressure-rib alcove', 'Stowed emergency oxygen rack'],
        hazard: 'a buckled expansion joint jutting up from the floor',
      },
      {
        name: 'Medbay Isolation Wing',
        zoneType: 'Medical',
        atmosphere: 'Shattered ampoules smell sharply of antiseptic under flickering lamps.',
        lighting: { label: 'Sickly Exam-Lamp Flicker', level: 'strobe' },
        cover: ['Heavy autodoc plinth', 'Reinforced triage cabinet'],
        hazard: 'venting cryo-coolant mist clinging to the tile floor',
      },
      {
        name: 'Cargo Crane Gantry',
        zoneType: 'Overlook',
        atmosphere: 'Suspended thirty feet above the main hold with clear sightlines below.',
        lighting: { label: 'Overhead Crane Work-Beams', level: 'bright' },
        cover: ['Steel winch housing', 'Catwalk counterweight'],
        hazard: 'a loose overhead gantry chain swinging across the rail',
      },
      {
        name: 'Bridge Security Airgap',
        zoneType: 'Command',
        atmosphere: 'Reinforced blast doors stand scarred by fresh plasma-cutter slag.',
        lighting: { label: 'Red Lockdown Strip Lighting', level: 'strobe' },
        cover: ['Reinforced security desk', 'Armored blast-door jamb'],
        hazard: 'glowing plasma-cutter slag cooling along the threshold',
      },
    ],
    lightingPool: [
      { label: 'Amber Emergency Strobe', level: 'strobe' },
      { label: 'Pitch Black — Helmet Lamp Only', level: 'dark' },
      { label: 'Dim Deck Strip LEDs', level: 'dim' },
      { label: 'Harsh Work-Bay Floods', level: 'bright' },
      { label: 'Sparking Arc-Weld Glare', level: 'strobe' },
    ],
    coverPool: [
      'Mag-locked ore containers',
      'Hydraulic pallet loader',
      'Ribbed pressure bulkhead',
      'Overturned alloy worktable',
      'Coolant manifold housing',
      'Reinforced locker bank',
    ],
    hazardPool: [
      'Intermittent decompression draft',
      'Exposed 400V busbar spitting sparks',
      'Slick hydraulic fluid pool',
      'Loose overhead gantry chain',
      'Venting cryo-coolant mist',
    ],
    cluePool: [
      { title: 'Cracked Airlock Manifest', detail: 'Lists a secondary boarding skiff docked silently at the opposite spine.' },
      { title: 'Encrypted Comms Slate', detail: 'Shows the corsair leader\'s patrol cadence and override code fragment.' },
      { title: 'Blood-Smudged Tool Tag', detail: 'Points toward a hidden maintenance bypass into the command deck.' },
      { title: 'Bypassed Pressure Gauge', detail: 'Someone sabotaged the ballast valves from inside the crew quarters.' },
    ],
    npcNames: ['Vex Orlov', 'Hana Sato', 'Garrick Cole', 'Mira Chen', 'Boyd Kestrel', 'Talia Voss', 'Jorin Pike', 'Sera Novak'],
    npcRoles: {
      UNARMED_CIVILIAN: [
        { role: 'Trapped Hydro-Tech', gear: 'Diagnostic tablet, flashlight' },
        { role: 'Freight Purser', gear: 'Keycard lanyard, clipboard' },
      ],
      IMPROVISED_DEFENDER: [
        { role: 'Cornered Deckhand', gear: 'Heavy torque wrench, welding visor' },
        { role: 'Ship\'s Cook', gear: 'Steel prybar, pressurized fire extinguisher' },
      ],
      ARMED_GUARD: [
        { role: 'Corsair Boarder', gear: 'Short flechette carbine, mag-boots' },
        { role: 'Ship Security Mate', gear: 'Stun baton, compact sidearm' },
      ],
      HEAVY_ENFORCER: [
        { role: 'Breach-Rig Marauder', gear: 'Welded EVA plate, rotary rivet-gun' },
        { role: 'Corsair Quartermaster', gear: 'Ballistic vest, heavy boarding shotgun' },
      ],
    },
    clockTemplates: [
      { name: 'Orbital Drift Window', segments: 6, consequence: 'The Cassini drops below recovery orbit and emergency thrusters lock down.' },
      { name: 'Corsair Sweep', segments: 4, consequence: 'Armed boarding teams seal every central junction and sweep room by room.' },
    ],
    defaultGoals: WORLD_DEFAULT_GOALS['void-reaver-hijack'],
    monsterTemplates: [
      {
        name: 'Hull-Breach Stalker Drone',
        species: 'Rogue Security Automaton',
        threat: 'HIGH',
        traits: ['Sweeping thermal lens', 'Mag-claw limbs cling to bulkheads', 'Whirring servo hum'],
        attackStyle: 'Lunges silently along deck ribs with twin arc-shears',
        weakness: 'Blinding strobe glare, arcing conduit shock, or wedging its optical sensor',
        habitat: 'Starboard Umbilical Tube',
        portraitStyle: 'automaton',
      },
      {
        name: 'Zero-G Cargo Leech Swarm',
        species: 'Void Parasite Swarm',
        threat: 'MODERATE',
        traits: ['Chitinous hull-clings', 'Drawn to warm blood and metallic vibration'],
        attackStyle: 'Surges out of ceiling vents in a snapping metallic cloud',
        weakness: 'Open flame, flare heat, or pressurized coolant scatters the swarm',
        habitat: 'Hydroponics Spine',
        portraitStyle: 'swarm',
      },
    ],
    dropEvidencePool: [
      { title: 'Bloodied Airlock Keycard', detail: 'Overrides locked bulkhead hatches across the adjacent deck.', itemType: 'keycard' },
      { title: 'Cracked Patrol Slate', detail: 'Lists corsair sweep intervals and the lieutenant holding the bridge airgap.', itemType: 'note' },
      { title: 'Tuned Belt Comm-Link', detail: 'Crackles with live boarding-team chatter along the spine.', itemType: 'radio' },
      { title: 'Taped Trauma Med-Pack & Flechette Rounds', detail: 'Contains hemostatic gauze and salvaged ammunition.', itemType: 'gear' },
    ],
  },
  'shadows-of-1777': {
    locationTemplates: [
      {
        name: 'Fly Market Wharf',
        zoneType: 'Docks',
        atmosphere: 'Tarred pilings creak in icy harbor swells beneath hanging fog.',
        lighting: { label: 'Harbor Fog & Tallow Lantern', level: 'dim' },
        cover: ['Stacked salt-pork barrels', 'Timber loading crane'],
        hazard: 'rotten wharf planking over freezing harbor tide',
      },
      {
        name: 'The King\'s Arms Cellar',
        zoneType: 'Tavern',
        atmosphere: 'Casks of rum hide a damp brick archway smelling of coal smoke.',
        lighting: { label: 'Flickering Hearth Spill', level: 'dim' },
        cover: ['Oak rum puncheons', 'Low brick cellar arch'],
        hazard: 'slick spilled ale pooling across uneven bricks',
      },
      {
        name: 'Burned Trinity Churchyard',
        zoneType: 'Ruins',
        atmosphere: 'Charred timbers and leaning headstones carve jagged blind spots.',
        lighting: { label: 'Moonless Alley Dark', level: 'dark' },
        cover: ['Low fieldstone churchyard wall', 'Leaning slate headstones'],
        hazard: 'charred roof beams shifting underfoot in wet ash',
      },
      {
        name: 'Hanover Square Printshop',
        zoneType: 'Alley',
        atmosphere: 'Ink-stained rags and cold lead type sit abandoned beside bolted shutters.',
        lighting: { label: 'Shuttered Tallow Candlelight', level: 'dim' },
        cover: ['Oak printing press frame', 'Heavy rag-paper crates'],
        hazard: 'spilled lead type scattered like marbles on the floorboards',
      },
      {
        name: 'Old Sugar-House Prison Alley',
        zoneType: 'Restricted',
        atmosphere: 'Iron-barred windows loom above narrow cobblestones slick with sleet.',
        lighting: { label: 'Watch-Post Torchlight', level: 'bright' },
        cover: ['Brick chimney buttress', 'Stone carriage bollard'],
        hazard: 'black ice glazing the worn cobblestones',
      },
      {
        name: 'Pearl Street Apothecary',
        zoneType: 'Shop',
        atmosphere: 'Glass jars clink softly behind heavy velvet blackout drapes.',
        lighting: { label: 'Draped Oil-Lamp Glow', level: 'dim' },
        cover: ['Walnut apothecary counter', 'Iron-bound herb chest'],
        hazard: 'shattered medicine phials glittering along the floorboards',
      },
      {
        name: 'Broad Street Canal Bridge',
        zoneType: 'Crossing',
        atmosphere: 'Brackish sleet sweeps across an exposed stone arch.',
        lighting: { label: 'Wind-Whipped Bridge Lantern', level: 'bright' },
        cover: ['Cut-stone bridge parapet', 'Moored coal barge gunwale'],
        hazard: 'loose frost-heaved coping stones along the edge',
      },
      {
        name: 'Coenties Slip Warehouse',
        zoneType: 'Storage',
        atmosphere: 'Hemp bales and salt barrels tower toward rafters dripping meltwater.',
        lighting: { label: 'Pale Skylight Gloom', level: 'dim' },
        cover: ['Bound hemp bales', 'Iron-strapped tea chests'],
        hazard: 'loose slate tiles and creaking hoist ropes overhead',
      },
      {
        name: 'Battery Watch Wall',
        zoneType: 'Overlook',
        atmosphere: 'Harbor wind carries sentry whistles and distant ship bells.',
        lighting: { label: 'Harbor Beacon Glare', level: 'bright' },
        cover: ['Iron cannon carriage', 'Sandbagged embrasure'],
        hazard: 'a chained watchdog lunging near the side wicket',
      },
      {
        name: 'Bowling Green Carriage Yard',
        zoneType: 'Courtyard',
        atmosphere: 'Lantern oil and wet horsehair mingle inside high timber gates.',
        lighting: { label: 'Stable Yard Storm-Lantern', level: 'dim' },
        cover: ['Hitched supply wagon', 'Stacked stable hay-racks'],
        hazard: 'frozen carriage ruts slick with slush and straw',
      },
    ],
    lightingPool: [
      { label: 'Harbor Fog & Tallow Lantern', level: 'dim' },
      { label: 'Moonless Alley Dark', level: 'dark' },
      { label: 'Watch-Post Torchlight', level: 'bright' },
      { label: 'Flickering Hearth Spill', level: 'dim' },
    ],
    coverPool: [
      'Stacked salt-pork barrels',
      'Low fieldstone churchyard wall',
      'Hitched supply wagon',
      'Timber loading crane',
      'Brick chimney buttress',
    ],
    hazardPool: [
      'Black ice across worn cobbles',
      'Rotten wharf planking over freezing tide',
      'Watchdog chained near the side gate',
      'Loose slate tiles ready to clatter',
    ],
    cluePool: [
      { title: 'Invisible-Ink Bill of Lading', detail: 'Reveals which harbor sloop carries the cipher pouch at midnight.' },
      { title: 'Dropped Brass Coat Button', detail: 'Stamped with an officer\'s regiment—marks a traitor inside the cell.' },
      { title: 'Chalked Smuggler\'s Mark', detail: 'Shows an unguarded cellar grate beneath the waterfront warehouses.' },
      { title: 'Torn Patrol Roster', detail: 'Lists the exact gap between redcoat sentry rotations.' },
    ],
    npcNames: ['Samuel Briggs', 'Clara Penn', 'Corporal Finch', 'Abigail Mercer', 'Gideon Rook', 'Ensign Graves', 'Martha Hale', 'Silas Crane'],
    npcRoles: {
      UNARMED_CIVILIAN: [
        { role: 'Apprentice Printer', gear: 'Sooty apron, tallow candle' },
        { role: 'Harbor Ferryman', gear: 'Wool cloak, coin purse' },
      ],
      IMPROVISED_DEFENDER: [
        { role: 'Dockside Cooper', gear: 'Oak mallet, iron barrel hoop' },
        { role: 'Tavern Keeper', gear: 'Heavy fireplace poker, oil lamp' },
      ],
      ARMED_GUARD: [
        { role: 'Redcoat Patrolman', gear: 'Flintlock musket, fixed bayonet' },
        { role: 'Harbor Excise Officer', gear: 'Brass pistol, hanger cutlass' },
      ],
      HEAVY_ENFORCER: [
        { role: 'Hessian Grenadier', gear: 'Heavy grenadier saber, twin pistols, buff coat' },
        { role: 'Provost Sergeant', gear: 'Blunderbuss, iron-shod cudgel, breastplate' },
      ],
    },
    clockTemplates: [
      { name: 'Midnight Curfew Sweep', segments: 6, consequence: 'Drums sound across lower Manhattan and harbor patrols double every post.' },
      { name: 'Packet Ship Departure', segments: 4, consequence: 'The dispatch vessel weighs anchor with the unrecovered ledger aboard.' },
    ],
    defaultGoals: WORLD_DEFAULT_GOALS['shadows-of-1777'],
    monsterTemplates: [
      {
        name: 'Dockside Sewer Mastiff',
        species: 'Feral War-Hound',
        threat: 'MODERATE',
        traits: ['Iron-spiked leather collar', 'Hunts fresh blood scent through harbor fog'],
        attackStyle: 'Charges low out of the mist to lock jaws onto a leg or weapon arm',
        weakness: 'Tossed salted meat bait or sudden bullseye lantern fire breaks its charge',
        habitat: 'Fly Market Wharf',
        portraitStyle: 'beast',
      },
      {
        name: 'Plague-Barge Wharf Rat Swarm',
        species: 'Harbor Vermin Swarm',
        threat: 'LOW',
        traits: ['Slick brine-matted fur', 'Frenzied by spilled blood and loud scuffles'],
        attackStyle: 'Pours from rotting pilings in a biting, chittering tide',
        weakness: 'Fire, burning lamp oil, or clanging iron scatters the pack',
        habitat: 'Coenties Slip Warehouse',
        portraitStyle: 'swarm',
      },
    ],
    dropEvidencePool: [
      { title: 'Wax-Sealed Watch Pass', detail: 'Signed by a harbor provost; clears guarded street checkpoints.', itemType: 'keycard' },
      { title: 'Folded Cipher Dispatch', detail: 'Names the redcoat sergeant guarding the packet ship wharf.', itemType: 'note' },
      { title: 'Stamped Brass Cellar Key', detail: 'Fits padlocked tavern grates and dockside warehouse doors.', itemType: 'key' },
      { title: 'Linen Field Roll & Dry Powder Horn', detail: 'Contains clean bandage cloth and dry priming charges.', itemType: 'gear' },
    ],
  },
  'sunken-reliquary': {
    locationTemplates: [
      {
        name: 'Drowned Nave',
        zoneType: 'Sanctuary',
        atmosphere: 'Waist-deep tide mirrors vaulted ribs encrusted with pale barnacles.',
        lighting: { label: 'Shaft of Overcast Cliff-Light', level: 'bright' },
        cover: ['Fluted limestone pillar', 'Half-submerged stone altar'],
        hazard: 'a sudden waist-high undertow tugging at your knees',
      },
      {
        name: 'Choir Loft Walkways',
        zoneType: 'Overlook',
        atmosphere: 'Slick marble balustrades overlook the echoing floodwater below.',
        lighting: { label: 'Damp Clerestory Dusk', level: 'dim' },
        cover: ['Carved choir screen', 'Marble balustrade pier'],
        hazard: 'crumbling wet marble slabs along the drop-off',
      },
      {
        name: 'Salt-Caked Ossuary',
        zoneType: 'Crypt',
        atmosphere: 'Alcoves of stacked bone and bronze lamps smell of brine and myrrh.',
        lighting: { label: 'Guttering Bronze Oil-Lamps', level: 'dim' },
        cover: ['Toppled marble sarcophagus', 'Stacked bone-alcove pier'],
        hazard: 'a choking pocket of stagnant marsh gas near the floor',
      },
      {
        name: 'Sluice-Gate Cistern',
        zoneType: 'Machinery',
        atmosphere: 'Rusted iron chains groan as hidden ocean currents pull at the grate.',
        lighting: { label: 'Complete Cavern Darkness', level: 'dark' },
        cover: ['Rusted sluice wheel housing', 'Granite counterweight block'],
        hazard: 'a slick iron spill-ledge above churning black water',
      },
      {
        name: 'Bell-Founder\'s Cloister',
        zoneType: 'Workshop',
        atmosphere: 'Cracked bronze molds lean against damp mossy arcades.',
        lighting: { label: 'Smoky Pitch-Torch Glow', level: 'dim' },
        cover: ['Bronze bell casing', 'Cracked clay casting mold'],
        hazard: 'shattered bronze slag and moss-slick cloister stones',
      },
      {
        name: 'Relic-Keeper\'s Scriptorium',
        zoneType: 'Archive',
        atmosphere: 'Wax-sealed tubes hang from ceiling hooks above the high-water line.',
        lighting: { label: 'Tall Tallow Taper Glow', level: 'dim' },
        cover: ['Oak lectern bench', 'Stacked expedition crates'],
        hazard: 'rotten archive floorboards sagging above a flooded cellar',
      },
      {
        name: 'Submerged Baptistery',
        zoneType: 'Basin',
        atmosphere: 'Cold phosphorescent algae drifts across sunken stone steps.',
        lighting: { label: 'Pale Algae Phosphorescence', level: 'dim' },
        cover: ['Octagonal marble font', 'Barnacle-crusted colonnade'],
        hazard: 'algae-slick sunken steps dropping off into deep brine',
      },
      {
        name: 'North Belfry Stair',
        zoneType: 'Tower',
        atmosphere: 'Spiral steps slick with sea spray climb toward the wind-scoured lantern.',
        lighting: { label: 'Cold Sea-Mist Daylight', level: 'bright' },
        cover: ['Thick spiral newel column', 'Fallen oak belfry beam'],
        hazard: 'kelp-draped spiral treads glazed with salt spray',
      },
      {
        name: 'Pilgrim\'s Tidal Causeway',
        zoneType: 'Passage',
        atmosphere: 'Narrow flagstone spine flanked by swirling undertow channels.',
        lighting: { label: 'Broken Sea-Cave Skylight', level: 'dim' },
        cover: ['Weathered pilgrim obelisk', 'Low tide-break parapet'],
        hazard: 'crumbling wet flagstones over the swirling channel',
      },
      {
        name: 'Inner Reliquary Vault',
        zoneType: 'Vault',
        atmosphere: 'Heavy bronze doors stand half-wedged open by a snapped iron crowbar.',
        lighting: { label: 'Pale Slit-Light Across Bronze Doors', level: 'dim' },
        cover: ['Heavy bronze vault door', 'Carved stone reliquary plinth'],
        hazard: 'a snapped iron crowbar and loose flagstones across the vault lip',
      },
    ],
    lightingPool: [
      { label: 'Pale Algae Phosphorescence', level: 'dim' },
      { label: 'Complete Cavern Darkness', level: 'dark' },
      { label: 'Shaft of Overcast Cliff-Light', level: 'bright' },
      { label: 'Smoky Pitch-Torch Glow', level: 'dim' },
    ],
    coverPool: [
      'Fluted limestone pillar',
      'Toppled marble sarcophagus',
      'Bronze bell casing',
      'Carved choir screen',
      'Stacked expedition crates',
    ],
    hazardPool: [
      'Sudden waist-high undertow surge',
      'Crumbling wet flagstone ledge',
      'Choking pocket of stagnant marsh gas',
      'Slick kelp-draped stair treads',
    ],
    cluePool: [
      { title: 'Wax-Sealed Tide Chart', detail: 'Marks a dry ventilation tunnel leading straight behind the vault.' },
      { title: 'Expedition Journal Page', detail: 'Warns of the warden\'s trip-wire bells strung across the nave.' },
      { title: 'Chiseled Saint\'s Sigil', detail: 'Matches a hidden counterweight lever near the cistern chains.' },
      { title: 'Damp Charcoal Rubbing', detail: 'Maps where the rival relic guild cached their dry gunpowder.' },
    ],
    npcNames: ['Brother Aldous', 'Ysolde Vane', 'Corvus Marsh', 'Tamsin Reed', 'Gareth Ironhand', 'Oswin Bell', 'Lyra Fane', 'Dorian Salt'],
    npcRoles: {
      UNARMED_CIVILIAN: [
        { role: 'Stranded Cartographer', gear: 'Oilskin satchel, brass compass' },
        { role: 'Novice Scribe', gear: 'Tallow lantern, wax seals' },
      ],
      IMPROVISED_DEFENDER: [
        { role: 'Tide Scavenger', gear: 'Rusty boat-hook, hemp coil' },
        { role: 'Stone Mason', gear: 'Heavy chisel, iron hammer' },
      ],
      ARMED_GUARD: [
        { role: 'Guild Crossbowman', gear: 'Steel cranequin crossbow, short dirk' },
        { role: 'Cloister Watchman', gear: 'Halberd, iron buckler' },
      ],
      HEAVY_ENFORCER: [
        { role: 'Bell-Tower Warden', gear: 'Salt-pitted brigandine, flanged bronze mace' },
        { role: 'Reliquary Champion', gear: 'Tower shield, notched broadsword' },
      ],
    },
    clockTemplates: [
      { name: 'Rising King Tide', segments: 6, consequence: 'Seawater seals the lower crypts and floods every ground-level passage.' },
      { name: 'Rival Guild Extraction', segments: 4, consequence: 'The Gilded Guild cracks the inner vault and collapses the causeway behind them.' },
    ],
    defaultGoals: WORLD_DEFAULT_GOALS['sunken-reliquary'],
    monsterTemplates: [
      {
        name: 'Blind Drowned Bell-Hound',
        species: 'Tidal Crypt Beast',
        threat: 'HIGH',
        traits: ['Barnacle-crusted pale hide', 'Eyeless skull — hunts purely by echo and water ripples'],
        attackStyle: 'Explodes out of waist-deep brine with jagged salt-stained fangs',
        weakness: 'Ringing bronze, tossing a stone across the water, or torch-smoke throws off its hunt',
        habitat: 'Submerged Baptistery',
        portraitStyle: 'abyssal',
      },
      {
        name: 'Crypt-Tide Carapace Stalker',
        species: 'Abyssal Ambush Predator',
        threat: 'HIGH',
        traits: ['Limestone-colored chitin', 'Clings upside-down beneath damp vaulted ribs'],
        attackStyle: 'Drops from the ceiling with hooked scythe-limbs aimed for the throat',
        weakness: 'Bright torchlight or open lantern fire drives it recoiling into deep shadow',
        habitat: 'Salt-Caked Ossuary',
        portraitStyle: 'stalker',
      },
    ],
    dropEvidencePool: [
      { title: 'Salt-Pitted Iron Cloister Key', detail: 'Turns the rusted wards on the inner reliquary and cistern gates.', itemType: 'key' },
      { title: 'Damp Vellum Tide Note', detail: 'Sketches the bell-wardens\' blind path and the sluice counterweight.', itemType: 'note' },
      { title: 'Stamped Guild Brass Signet', detail: 'Opens sealed expedition chests and fools rival relic-hunters.', itemType: 'keycard' },
      { title: 'Oilskin Bandage Roll & Steel Quarrels', detail: 'Dry linen wrapping and salvaged crossbow bolts.', itemType: 'gear' },
    ],
  },
  'rustbelt-salvage': {
    locationTemplates: [
      {
        name: 'Blast Furnace Apron',
        zoneType: 'Foundry',
        atmosphere: 'Cooled slag heaps tower like black dunes under sagging tin roofs.',
        lighting: { label: 'Sodium Yard Floodlight', level: 'bright' },
        cover: ['Cast-iron press housing', 'Hardened slag berm'],
        hazard: 'an unstable stack of sheared sheet metal leaning over the lane',
      },
      {
        name: 'Switchyard Signal Tower',
        zoneType: 'Overlook',
        atmosphere: 'Broken lever frames overlook six intersecting freight spurs.',
        lighting: { label: 'Dusk Shadow Under Rafters', level: 'dim' },
        cover: ['Iron signal lever bank', 'Reinforced window sill'],
        hazard: 'shattered signal glass crunching across the stair landing',
      },
      {
        name: 'Copper-Strip Mill',
        zoneType: 'Factory',
        atmosphere: 'Overhead conveyor hooks sway gently in the industrial draft.',
        lighting: { label: 'Low Skylight Haze', level: 'dim' },
        cover: ['Coiled copper spools', 'Steel rolling mill bed'],
        hazard: 'swaying iron conveyor hooks hanging at shoulder height',
      },
      {
        name: 'Substation 9',
        zoneType: 'Power',
        atmosphere: 'One humming transformer still arcs blue behind chain-link cages.',
        lighting: { label: 'Flickering Arc-Lamp', level: 'strobe' },
        cover: ['Concrete transformer plinth', 'Heavy breaker switchgear'],
        hazard: 'a live frayed substation cable hissing in a rain puddle',
      },
      {
        name: 'Drowned Inspection Pit',
        zoneType: 'Underground',
        atmosphere: 'Rainwater fills old locomotive trenches bridged by steel plates.',
        lighting: { label: 'Unlit Tunnel Dark', level: 'dark' },
        cover: ['Steel pit-bridge girder', 'Oil-drum rack'],
        hazard: 'an open oil-slicked inspection trench beneath shifting plates',
      },
      {
        name: 'Foreman\'s Dispatch Office',
        zoneType: 'Admin',
        atmosphere: 'Punch-cards carpet the linoleum beside a pry-marked wall safe.',
        lighting: { label: 'Buzzing Desk Tube-Lamp', level: 'dim' },
        cover: ['Steel filing cabinet bank', 'Heavy oak dispatch desk'],
        hazard: 'a trip-flare wire stretched low across the office threshold',
      },
      {
        name: 'Scrap Compactor Yard',
        zoneType: 'Yard',
        atmosphere: 'Crushed chassis cubes form a tight, rust-red labyrinth.',
        lighting: { label: 'High Mast Yard Lamp', level: 'bright' },
        cover: ['Baled steel scrap cube', 'Crushed van chassis'],
        hazard: 'jagged rusted rebar protruding between tight scrap alleys',
      },
      {
        name: 'Freight Tunnel East',
        zoneType: 'Tunnel',
        atmosphere: 'Damp concrete echoes with diesel rumble from somewhere deeper.',
        lighting: { label: 'Amber Tunnel Clearance Bulbs', level: 'dim' },
        cover: ['Derailer flatbed car', 'Concrete tunnel pilaster'],
        hazard: 'grease-slick rail ties and loose ballast gravel',
      },
      {
        name: 'Water Tower Catwalk',
        zoneType: 'Highground',
        atmosphere: 'Rusted rungs lead to a breezy iron platform above the yard.',
        lighting: { label: 'Open Night Sky Over Yard', level: 'dim' },
        cover: ['Riveted iron tank riser', 'Corrugated wind-screen'],
        hazard: 'rusted catwalk bolts groaning in the crosswind',
      },
      {
        name: 'Automated Vault Annex',
        zoneType: 'Vault',
        atmosphere: 'Freshly lit green indicator lamps hum on an armored roll-door.',
        lighting: { label: 'Emerald Vault Indicator Glow', level: 'dim' },
        cover: ['Armored roll-door bulkhead', 'Concrete loading dock'],
        hazard: 'a pressure-mat sensor strip wired across the vault apron',
      },
    ],
    lightingPool: [
      { label: 'Sodium Yard Floodlight', level: 'bright' },
      { label: 'Flickering Arc-Lamp', level: 'strobe' },
      { label: 'Dusk Shadow Under Rafters', level: 'dim' },
      { label: 'Unlit Tunnel Dark', level: 'dark' },
    ],
    coverPool: [
      'Baled steel scrap cube',
      'Derailer flatbed car',
      'Cast-iron press housing',
      'Concrete loading dock',
      'Corrugated tool crib',
    ],
    hazardPool: [
      'Live frayed substation cable',
      'Unstable stack of sheared sheet metal',
      'Open oil-slicked inspection trench',
      'Trip-flare strung across rail ties',
    ],
    cluePool: [
      { title: 'Stamped Rail Manifest', detail: 'Reveals an unlocked service hatch behind the dispatch office.' },
      { title: 'Burned Radio Freq Card', detail: 'Lets you listen in on Foundry Syndicate lookout chatter.' },
      { title: 'Fresh Bootprints in Slag', detail: 'Track a heavy syndicate team heading toward the vault annex.' },
      { title: 'Schematic Blueprint Roll', detail: 'Shows the manual shunt breaker that kills the vault alarm.' },
    ],
    npcNames: ['Jax Kowalski', 'Rina Delgado', 'Boone Mercer', 'Vicky Cho', 'Dale Ironwood', 'Tessa Quinn', 'Milo Vance', 'Rory Briggs'],
    npcRoles: {
      UNARMED_CIVILIAN: [
        { role: 'Copper Scavenger', gear: 'Wire snips, canvas sack' },
        { role: 'Union Archivist', gear: 'Headlamp, steel thermos' },
      ],
      IMPROVISED_DEFENDER: [
        { role: 'Yard Welder', gear: 'Slag hammer, heavy leather gloves' },
        { role: 'Freebooter Spotter', gear: 'Crowbar, flare gun' },
      ],
      ARMED_GUARD: [
        { role: 'Syndicate Lookout', gear: 'Pump shotgun, belt radio' },
        { role: 'Rail Security Gun', gear: '9mm carbine, Kevlar vest' },
      ],
      HEAVY_ENFORCER: [
        { role: 'Foundry Breacher', gear: 'Welded riot plate, pneumatic bolt-driver' },
        { role: 'Syndicate Captain', gear: 'Heavy ballistic rig, drum-fed rifle' },
      ],
    },
    clockTemplates: [
      { name: 'Vault Lockdown Cycle', segments: 6, consequence: 'Backup capacitors drain and the automated vault seals permanently.' },
      { name: 'Syndicate Convoy Arrival', segments: 4, consequence: 'Two armored flatbed trucks roll into the yard with fresh gunmen.' },
    ],
    defaultGoals: WORLD_DEFAULT_GOALS['rustbelt-salvage'],
    monsterTemplates: [
      {
        name: 'Rad-Boar Burrower',
        species: 'Mutated Scrapyard Beast',
        threat: 'HIGH',
        traits: ['Slag-armored hide', 'Jagged tusks tangled with rusted rebar wire'],
        attackStyle: 'Lowers its plated skull and barrels straight through flimsy cover',
        weakness: 'Flare bangs, fire, or baiting it onto slick oil exposes its soft flank',
        habitat: 'Scrap Compactor Yard',
        portraitStyle: 'beast',
      },
      {
        name: 'Scrap-Yard Sentinel Turret',
        species: 'Rogue Security Automaton',
        threat: 'HIGH',
        traits: ['Sweeping red laser reticle', 'Bolted tripod chassis humming on frayed power'],
        attackStyle: 'Locks onto movement in open light and fires short nail-rivet bursts',
        weakness: 'Flanking from dark cover, smoke, or severing its trailing power cable disables it',
        habitat: 'Substation 9',
        portraitStyle: 'automaton',
      },
    ],
    dropEvidencePool: [
      { title: 'Magnetic Yard Gate Card', detail: 'Trips the roll-up security gates around the vault annex.', itemType: 'keycard' },
      { title: 'Grease-Stained Shift Sheet', detail: 'Marks lookout gaps and names the syndicate captain holding the vault.', itemType: 'note' },
      { title: 'Taped Belt Walkie-Talkie', detail: 'Hums with live yard-lookout channel traffic.', itemType: 'radio' },
      { title: 'Shop Trauma Pouch & Loose Shells', detail: 'Clean gauze strips and salvaged shotgun rounds.', itemType: 'gear' },
    ],
  },
};

export function createGenericPoolForCustomWorld(world: WorldPreset): WorldGenerationPool {
  return {
    locationTemplates: [
      { name: 'Outer Gatehouse', zoneType: 'Entry', atmosphere: `Weathered entry point into ${world.name}, watched from broken sightlines.` },
      { name: 'Central Courtyard', zoneType: 'Hub', atmosphere: 'Open ground with multiple arched exits and scattered debris.' },
      { name: 'Service Underpass', zoneType: 'Passage', atmosphere: 'Low ceiling damp with condensation and muffled echoes above.' },
      { name: 'Supply Depot', zoneType: 'Storage', atmosphere: 'Crates and tarps divide the floor into tight blind corners.' },
      { name: 'Upper Watch Gallery', zoneType: 'Overlook', atmosphere: 'Elevated walkway giving a partial view over neighboring zones.' },
      { name: 'Old Workshop', zoneType: 'Utility', atmosphere: 'Tools, spare parts, and half-finished repairs clutter sturdy benches.' },
      { name: 'Back-Alley Cistern', zoneType: 'Hidden', atmosphere: 'Quiet, shadowed basin used by locals who want to stay unseen.' },
      { name: 'Dispatch Office', zoneType: 'Admin', atmosphere: 'Ledgers, locks, and half-burned notes litter a scarred desk.' },
      { name: 'Inner Crossing', zoneType: 'Junction', atmosphere: 'Four routes converge here under uneasy stillness.' },
      { name: 'Sealed Inner Chamber', zoneType: 'Objective', atmosphere: 'Reinforced doorway marking the heart of the current standoff.' },
    ],
    lightingPool: [
      { label: 'Dim Overhead Glow', level: 'dim' },
      { label: 'Deep Shadow', level: 'dark' },
      { label: 'Harsh Spotlight', level: 'bright' },
      { label: 'Flickering Fault Lamp', level: 'strobe' },
    ],
    coverPool: [
      'Stacked heavy crates',
      'Thick masonry pillar',
      'Overturned steel workbench',
      'Low barrier wall',
      'Bulkhead doorway frame',
    ],
    hazardPool: [
      'Slick uneven footing',
      'Loose overhead debris',
      'Sparking power cable',
      'Taut wire snare',
      'Blind corner with echo distortion',
    ],
    cluePool: [
      { title: 'Annotated Sector Sketch', detail: 'Highlights a quieter flanking passage avoiding the main chokepoint.' },
      { title: 'Dropped Shift Ledger', detail: 'Names the local faction lieutenant and their next rotation.' },
      { title: 'Tampered Lock Seal', detail: 'Proves another party entered the area minutes before you.' },
      { title: 'Coded Note', detail: 'Links a key asset to the sealed inner chamber.' },
    ],
    npcNames: ['Rowan Hale', 'Sable Vance', 'Kieran Ward', 'Mina Brooks', 'Gideon Frost', 'Vera Shaw', 'Orson Bell', 'Talia Reid'],
    npcRoles: {
      UNARMED_CIVILIAN: [
        { role: 'Local Bystander', gear: 'Satchel, pocket light' },
        { role: 'Records Clerk', gear: 'Ledger, brass keys' },
      ],
      IMPROVISED_DEFENDER: [
        { role: 'Cornered Worker', gear: 'Heavy prybar, work gloves' },
        { role: 'Desperate Scavenger', gear: 'Iron pipe, makeshift shield' },
      ],
      ARMED_GUARD: [
        { role: 'Faction Patrol', gear: 'Standard sidearm, short blade' },
        { role: 'Perimeter Sentry', gear: 'Rifle, signaling whistle' },
      ],
      HEAVY_ENFORCER: [
        { role: 'Armored Bruiser', gear: 'Reinforced vest, heavy breaker weapon' },
        { role: 'Faction Enforcer', gear: 'Heavy armor plates, high-impact firearm' },
      ],
    },
    clockTemplates: [
      { name: `${world.dangerLabel} Escalation`, segments: 6, consequence: 'Local forces lock down every exit and sweep the entire district.' },
      { name: 'Rival Faction Move', segments: 4, consequence: 'A rival crew seizes the primary objective before you reach it.' },
    ],
    defaultGoals: world.defaultGoals && world.defaultGoals.length > 0 ? world.defaultGoals : RANDOM_CHARACTER_POOL.goals,
    monsterTemplates: [
      {
        name: 'Tunnel Stalker',
        species: 'Subterranean Predator',
        threat: 'MODERATE',
        traits: ['Pale reflective eyes', 'Tracks fresh blood and loud echoes'],
        attackStyle: 'Strikes from deep shadow with hooked foreclaws',
        weakness: 'Bright sudden light, open fire, or tossed bait throws off its ambush',
        habitat: 'Back-Alley Cistern',
        portraitStyle: 'stalker',
      },
    ],
  };
}
