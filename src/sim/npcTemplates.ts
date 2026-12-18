import {
  generateUniqueName,
  resolveNameEraStyle,
  type NameEraStyle,
} from './nameMaker';
import type { SeededRng } from './rng';
import type {
  ActorDrives,
  AffordanceTag,
  NpcProfile,
  SimActor,
  WorldCartridge,
} from './types';

interface TemperamentSpec {
  label: string;
  driveBias: Partial<ActorDrives>;
}

/**
 * 16 distinct psychological temperaments that mathematically shape ActorDrives.
 */
export const NPC_TEMPERAMENTS: readonly TemperamentSpec[] = [
  { label: 'Paranoid Schemer', driveBias: { ambition: 18, fear: 16, loyalty: -18 } },
  { label: 'True Believer', driveBias: { loyalty: 26, greed: -18, fear: -10 } },
  { label: 'Smooth Opportunist', driveBias: { greed: 22, ambition: 14, loyalty: -20 } },
  { label: 'Burned-Out Cynic', driveBias: { loyalty: -16, fear: -8, ambition: -10, greed: 10 } },
  { label: 'Cold Enforcer', driveBias: { fear: -22, loyalty: 12, ambition: 8 } },
  { label: 'Desperate Debtor', driveBias: { greed: 24, fear: 20, loyalty: -15 } },
  { label: 'Vainglorious Climber', driveBias: { ambition: 28, greed: 12, loyalty: -14 } },
  { label: 'Quiet Professional', driveBias: { fear: -12, loyalty: 10, greed: 6 } },
  { label: 'Vindictive Grudge-Keeper', driveBias: { ambition: 14, fear: -10, loyalty: -8 } },
  { label: 'Jovial Fixer', driveBias: { greed: 18, fear: 6, loyalty: -6 } },
  { label: 'By-the-Book Zealot', driveBias: { loyalty: 22, greed: -22, ambition: 6 } },
  { label: 'Skittish Informant', driveBias: { fear: 28, loyalty: -22, greed: 14 } },
  { label: 'Stoic Veteran', driveBias: { fear: -20, loyalty: 16, greed: -8 } },
  { label: 'Hedonistic Gambler', driveBias: { greed: 26, fear: -6, loyalty: -12 } },
  { label: 'Calculating Idealist', driveBias: { ambition: 18, loyalty: 14, greed: -16 } },
  { label: 'Ruthless Pragmatist', driveBias: { ambition: 16, greed: 14, fear: -12, loyalty: -12 } },
];

/**
 * 12 distinct voice & demeanor cadences for encounters.
 */
export const NPC_DEMEANORS: readonly string[] = [
  'Clipped and impatient',
  'Oily and overly polite',
  'Dry gallows humor',
  'Icily composed',
  'Low, conspiratorial murmur',
  'Barks orders like a drill chief',
  'Weary, half-whispered sighs',
  'Fast-talking street cadence',
  'Formal, archaic phrasing',
  'Flat, unreadable deadpan',
  'Nervous staccato bursts',
  'Warm smile that never reaches the eyes',
];

/**
 * 32 era-appropriate sensory tells (appearance & physical habit hooks).
 */
const SENSORY_TELLS_BY_STYLE: Record<NameEraStyle, readonly string[]> = {
  modern_crime: [
    'constantly clicks a heavy brass Zippo lighter',
    'wears tinted aviators indoors with a hairline scar above one brow',
    'chews an unlit toothpick while scanning every doorway',
    'keeps a stainless burner phone taped inside their coat cuff',
    'smells faintly of diesel, espresso, and rain-soaked wool',
    'taps a gold pinky ring against the table whenever lying',
  ],
  fantasy: [
    'carries soot-blackened knuckles and a wax-sealed iron scroll tube',
    'wears a tarnished silver talisman tucked under a threadbare cloak',
    'smells of tallow smoke, iron oil, and damp limestone',
    'keeps one hand resting on a chipped bone pommel',
    'has pale lantern-burn scars tracing the left forearm',
    'rolls a notched copper obol across scarred fingers',
  ],
  scifi: [
    'blinks with a faint amber optical implant ticking on half-second intervals',
    'wears a patched EVA collar smelling of ozone and recycled scrubber air',
    'flexes grease-stained magnetic grip gloves while sizing up exits',
    'has a cracked telemetry slate clipped to a frayed utility harness',
    'chews bitter radiation-suppression gum between sentences',
    'bears faded orbital shipyard tattoos along the jawline',
  ],
  global_spy: [
    'adjusts a platinum cufflink concealing a micro-lens',
    'never sits with their back to a mirror or glass terrace',
    'checks a brushed-steel mechanical watch exactly every twenty seconds',
    'wears faint cedarwood cologne over immaculate charcoal tailoring',
    'holds a half-full crystal glass without ever actually drinking from it',
    'tracks reflections in silverware while keeping an effortless smile',
  ],
  wartime: [
    'coughs dry mortar dust into a frayed wool scarf',
    'wears mismatched boots laced with salvaged signal wire',
    'twists a brass dog-tag stamped with a scratched-out regiment number',
    'flinches half a beat before distant artillery echoes arrive',
    'keeps a stubby carpenter pencil tucked behind one ear for ration tallies',
    'smells of cordite, wet canvas, and boiled chicory',
  ],
  steampunk_arcane: [
    'wears brass loupe spectacles fogged with faint blue aether-rime',
    'carries a ticking pocket chronometer chained to a soot-dusted waistcoat',
    'leaves faint sparks of static whenever touching iron railings',
    'stains their fingertips violet from volatile alchemical ink',
    'leans on a leaded cane hiding a spring-loaded brass catch',
    'smells of coal smoke, bergamot oil, and ozone-charged copper',
  ],
};

/**
 * 24 concrete leverage vulnerabilities players can uncover or exploit.
 */
export const NPC_VULNERABILITIES: readonly string[] = [
  'owes a ruinous gambling debt to a rival broker',
  'forged their own credentials and fears a formal audit',
  'is secretly feeding patrol schedules to an outside buyer',
  'stashed a missing faction shipment for a private retirement fund',
  'covers up a botched operation that got an ally killed',
  'siphons quiet kickbacks from every supply invoice',
  'hides a blacklisted relative in a safe room across the district',
  'signed a compromising payout chit they failed to burn',
  'trades contraband medicine on the side to pay off blackmailers',
  'botched a security override and framed a junior subordinate',
  'maintains an undeclared escape dossier in a dead-drop locker',
  'is quietly negotiating a defection with the strongest rival faction',
  'hoards illicit stimulants to stay awake through double shifts',
  'falsified casualty or cargo logs to hide a catastrophic shortage',
  'owes their rank to a rigged promotion bought with dirty money',
  'lost a master key or cipher seal and is desperate to hide the breach',
  'accepted hush money to overlook a recent assassination',
  'runs an unauthorized side-hustle out of faction storage',
  'keeps a blackmail ledger on their own boss that could get them killed',
  'has a severe phobia of enclosed traps and panic-folds when cornered',
  'destroyed official evidence to protect an old debt of honor',
  'tipped off raiders during a recent heist for a twenty-percent cut',
  'holds an illegal weapon or relic banned by their own leadership',
  'secretly sabotaged a rival lieutenant to seize their post',
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function deriveCombinatorialActorTags(
  role: string,
  drives: ActorDrives,
  isLeader: boolean
): AffordanceTag[] {
  const tags = new Set<AffordanceTag>();
  if (
    isLeader ||
    /captain|regent|lord|treasurer|arch-factor|commander|minister|ambassador|boss|director|archon|general|magistrate/i.test(
      role
    )
  ) {
    tags.add('high_status');
  }
  if (
    drives.greed >= 58 ||
    drives.loyalty <= 46 ||
    /broker|purser|clerk|auditor|forger|smuggler|fence|banker|profiteer|attaché|accountant|dealer/i.test(
      role
    )
  ) {
    tags.add('corruptible');
  }
  if (
    /enforcer|gunner|warden|cutthroat|sergeant|inquisitor|knight|captain|sniper|hitman|corsair|marshal|mercenary|bodyguard/i.test(
      role
    )
  ) {
    tags.add('lethal');
  }
  if (
    /auditor|spymaster|broker|scribe|officer|forger|splicer|analyst|handler|alchemist|quartermaster/i.test(
      role
    ) ||
    isLeader
  ) {
    tags.add('leverage');
  }
  if (/smuggler|fence|runner|forger|salvager|chop|profiteer|corsair|fixer/i.test(role)) {
    tags.add('black_market');
  }
  return Array.from(tags);
}

export interface GenerateNpcOptions {
  actorId: string;
  isLeader?: boolean;
  forcedName?: string;
  usedFirstNames?: Set<string>;
}

/**
 * Generates a rich combinatorial NPC combining 6 orthogonal layers:
 * Role, 16 Temperaments (biasing ActorDrives), 32+ Era Sensory Tells,
 * 24 Leverage Vulnerabilities, 12 Demeanors, and Dynamic Unique Name + Epithet.
 */
export function generateCombinatorialNpc(
  rng: SeededRng,
  blueprint: WorldCartridge,
  factionId: string | null,
  locationId: string,
  role: string,
  usedNames: Set<string>,
  options?: GenerateNpcOptions
): SimActor {
  const isLeader = Boolean(options?.isLeader);
  const eraStyle = resolveNameEraStyle(blueprint.id, blueprint.eraPools);
  const usedFirstNames =
    options?.usedFirstNames ??
    new Set(
      Array.from(usedNames).map((full) => full.split(/\s+/)[0]?.toLowerCase() ?? full.toLowerCase())
    );

  let fullName: string;
  let epithet: string | null = null;
  if (options?.forcedName && options.forcedName.trim().length > 0) {
    fullName = options.forcedName.trim();
    const first = fullName.split(/\s+/)[0]?.toLowerCase() ?? fullName.toLowerCase();
    usedFirstNames.add(first);
    usedNames.add(fullName.toLowerCase());
  } else {
    const generated = generateUniqueName(
      rng,
      eraStyle,
      usedFirstNames,
      usedNames,
      isLeader ? 0.35 : 0.2,
      blueprint.firstNames,
      blueprint.lastNames
    );
    fullName = generated.fullName;
    epithet = generated.epithet;
  }

  const temperament = rng.pick(NPC_TEMPERAMENTS);
  const demeanor = rng.pick(NPC_DEMEANORS);
  const eraTells = SENSORY_TELLS_BY_STYLE[eraStyle] ?? SENSORY_TELLS_BY_STYLE.modern_crime;
  const sensoryTell = rng.pick(eraTells);
  const vulnerability = rng.pick(NPC_VULNERABILITIES);

  const baseGreed = rng.int(isLeader ? 38 : 20, 88);
  const baseAmbition = rng.int(isLeader ? 60 : 22, 90);
  const baseFear = rng.int(14, isLeader ? 54 : 80);
  const baseLoyalty = rng.int(isLeader ? 54 : 20, 88);

  const drives: ActorDrives = {
    greed: clamp(baseGreed + (temperament.driveBias.greed ?? 0), 8, 98),
    ambition: clamp(baseAmbition + (temperament.driveBias.ambition ?? 0), 8, 98),
    fear: clamp(baseFear + (temperament.driveBias.fear ?? 0), 5, 95),
    loyalty: clamp(baseLoyalty + (temperament.driveBias.loyalty ?? 0), 8, 98),
  };

  const profile: NpcProfile = {
    temperament: temperament.label,
    demeanor,
    sensoryTell,
    vulnerability,
    epithet,
  };

  return {
    id: options?.actorId ?? `act_${usedNames.size}`,
    name: fullName,
    role,
    factionId,
    locationId,
    alive: true,
    status: 'FREE',
    drives,
    tags: deriveCombinatorialActorTags(role, drives, isLeader),
    want: rng.pick(blueprint.rolePools.wants),
    secret: null,
    secrets: [],
    leverage: null,
    grudges: {},
    activePlan: [],
    bribedByFactionIds: [],
    profile,
  };
}
