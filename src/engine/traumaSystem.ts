import type {
  CampaignState,
  CharacterFlaw,
  DiceSystem,
  ModifierChip,
  ParsedIntentKind,
  SkillKey,
  WoundCode,
  WoundEntry,
} from '../types/game';

export interface WoundDefinition {
  code: WoundCode;
  label: string;
  severity: 'minor' | 'severe';
  description: string;
  affectedSkills: SkillKey[];
  d100Penalty: number;
}

export const WOUND_CATALOG: Record<WoundCode, WoundDefinition> = {
  GRAZED: {
    code: 'GRAZED',
    label: 'Grazed',
    severity: 'minor',
    description: 'Shallow cut stings under strain but does not slow your stride.',
    affectedSkills: [],
    d100Penalty: 0,
  },
  BLEEDING: {
    code: 'BLEEDING',
    label: 'Bleeding',
    severity: 'severe',
    description: 'Drains 8 Vitality per turn and leaves a trackable blood trail until bandaged.',
    affectedSkills: ['grit'],
    d100Penalty: -10,
  },
  CRACKED_RIBS: {
    code: 'CRACKED_RIBS',
    label: 'Cracked Ribs',
    severity: 'severe',
    description: 'Sharp stab on heavy exertion, grappling, or sprinting.',
    affectedSkills: ['brawn', 'agility', 'grit'],
    d100Penalty: -15,
  },
  SHATTERED_ARM: {
    code: 'SHATTERED_ARM',
    label: 'Shattered Arm',
    severity: 'severe',
    description: 'Weakens physical force, weapon handling, and fine tool work.',
    affectedSkills: ['brawn', 'craft'],
    d100Penalty: -20,
  },
  CONCUSSED: {
    code: 'CONCUSSED',
    label: 'Concussed',
    severity: 'severe',
    description: 'Blurred focus hampers observation, reading threats, and holding composure.',
    affectedSkills: ['wits', 'nerve'],
    d100Penalty: -15,
  },
  PINNED: {
    code: 'PINNED',
    label: 'Pinned',
    severity: 'minor',
    description: 'Trapped under suppression or weight—movement and evasion are locked down until broken.',
    affectedSkills: ['agility'],
    d100Penalty: -20,
  },
};

export function createWound(code: WoundCode, turn: number): WoundEntry {
  const def = WOUND_CATALOG[code];
  return {
    code: def.code,
    label: def.label,
    severity: def.severity,
    turnInflicted: turn,
  };
}

export function getSevereWoundCount(wounds: WoundEntry[]): number {
  return wounds.filter((w) => w.severity === 'severe').length;
}

export function hasWound(wounds: WoundEntry[], code: WoundCode): boolean {
  return wounds.some((w) => w.code === code);
}

/**
 * Only apply wound penalties when physically relevant to the chosen skill or intent.
 */
export function getRelevantWoundModifiers(
  wounds: WoundEntry[],
  skill: SkillKey,
  intent: ParsedIntentKind,
  _diceSystem: DiceSystem = 'd100'
): ModifierChip[] {
  const chips: ModifierChip[] = [];

  for (const w of wounds) {
    const def = WOUND_CATALOG[w.code];
    if (!def) continue;

    const relevant =
      def.affectedSkills.includes(skill) ||
      (w.code === 'PINNED' && (intent === 'move' || intent === 'stealth')) ||
      (w.code === 'SHATTERED_ARM' && intent === 'combat');

    if (!relevant) continue;

    if (def.d100Penalty !== 0) {
      chips.push({
        label: def.label,
        value: def.d100Penalty,
        kind: 'negative',
      });
    }
  }

  return chips;
}

/**
 * Only apply character Flaw penalty when physically or socially relevant to the action.
 * e.g., Bad Knee (-15%) applies to sprints, flips, climbing, or agile evasion—not lockpicking or reading a ledger.
 */
export function getRelevantFlawModifier(
  flaw: CharacterFlaw,
  skill: SkillKey,
  intent: ParsedIntentKind,
  rawInput: string,
  _diceSystem: DiceSystem = 'd100'
): ModifierChip | null {
  const lower = rawInput.toLowerCase();
  const id = flaw.id.toLowerCase();

  let triggered = false;
  if (id === 'bad-knee') {
    triggered =
      skill === 'agility' ||
      /(sprint|run|leap|jump|flip|vault|climb|dodge|kick|charge|bolt)/.test(lower);
  } else if (id === 'wanted-face') {
    triggered =
      skill === 'nerve' ||
      intent === 'parley' ||
      intent === 'stealth';
  } else if (id === 'shaky-hands') {
    triggered =
      skill === 'craft' ||
      intent === 'craft' ||
      intent === 'recover' ||
      /(aim|shoot|fire|pick|wire|stitch|disarm)/.test(lower);
  } else if (id === 'tunnel-vision') {
    triggered = skill === 'wits' || intent === 'search' || intent === 'observe';
  } else if (id === 'old-ribs') {
    triggered = skill === 'grit' || intent === 'combat' || /(lift|haul|endure|brace)/.test(lower);
  } else if (id === 'short-fuse') {
    triggered = intent === 'parley' || intent === 'combat';
  } else if (flaw.triggerSkill) {
    triggered = flaw.triggerSkill === skill;
  }

  if (!triggered) return null;

  const d100Val = id === 'tunnel-vision' || id === 'shaky-hands' ? -10 : -15;
  return {
    label: `Flaw: ${flaw.name}`,
    value: d100Val,
    kind: 'negative',
  };
}

/**
 * Character Perks stay strictly on the Character Sheet (NEVER inside inventory)
 * and trigger cleanly as passive/situational bonuses when physically relevant.
 */
export function getRelevantPerkModifier(
  perk: string,
  skill: SkillKey,
  intent: ParsedIntentKind,
  rawInput: string,
  lightingLevel: 'bright' | 'dim' | 'dark' | 'strobe',
  _diceSystem: DiceSystem = 'd100'
): ModifierChip | null {
  const cleanTitle = perk.split('—')[0].trim();
  if (!cleanTitle) return null;
  const lowerPerk = cleanTitle.toLowerCase();
  const lowerInput = rawInput.toLowerCase();

  let triggered = false;
  if (lowerPerk.includes('silent footwork')) {
    triggered =
      (intent === 'stealth' || (skill === 'agility' && /(sneak|slip|creep|shadow|quiet)/.test(lowerInput))) &&
      (lightingLevel === 'dark' || lightingLevel === 'dim');
  } else if (lowerPerk.includes('breaker')) {
    triggered =
      skill === 'brawn' &&
      (/(force|door|barricade|grapple|shove|break|kick|wrench|pry|tackle)/.test(lowerInput) ||
        intent === 'combat');
  } else if (lowerPerk.includes('silver ledger')) {
    triggered = skill === 'nerve' || intent === 'parley';
  } else if (lowerPerk.includes('triage kit')) {
    triggered = intent === 'recover' || /(bandage|heal|stitch|treat|stabilize|tourniquet)/.test(lowerInput);
  } else if (lowerPerk.includes('cold read')) {
    triggered = skill === 'wits' || intent === 'search' || intent === 'parley';
  } else if (lowerPerk.includes('wire & wedge')) {
    triggered = intent === 'craft' || skill === 'craft';
  } else if (lowerPerk.includes('iron grip')) {
    triggered = skill === 'brawn' || intent === 'combat';
  }

  if (!triggered) return null;

  return {
    label: `Perk: ${cleanTitle}`,
    value: 10,
    kind: 'positive',
  };
}

export function pickInflictedWound(
  intent: ParsedIntentKind,
  isCriticalFailure: boolean,
  existing: WoundEntry[],
  turn: number,
  rng: () => number
): WoundEntry {
  const existingCodes = new Set(existing.map((w) => w.code));

  let preferred: WoundCode[];
  if (isCriticalFailure) {
    preferred = ['BLEEDING', 'SHATTERED_ARM', 'CRACKED_RIBS', 'CONCUSSED'];
  } else if (intent === 'combat') {
    preferred = ['BLEEDING', 'CRACKED_RIBS', 'GRAZED', 'PINNED'];
  } else if (intent === 'move' || intent === 'stealth') {
    preferred = ['PINNED', 'GRAZED', 'BLEEDING', 'CRACKED_RIBS'];
  } else {
    preferred = ['GRAZED', 'CONCUSSED', 'BLEEDING', 'CRACKED_RIBS'];
  }

  const fresh = preferred.find((c) => !existingCodes.has(c));
  if (fresh) return createWound(fresh, turn);

  const all: WoundCode[] = ['BLEEDING', 'CRACKED_RIBS', 'SHATTERED_ARM', 'CONCUSSED', 'PINNED', 'GRAZED'];
  const fallback = all[Math.floor(rng() * all.length) % all.length];
  return createWound(fallback, turn);
}

/**
 * Checks whether Death's Door triggers: 0 Vitality OR 3+ severe wounds.
 */
export function checkDeathsDoorCondition(
  vitality: number,
  wounds: WoundEntry[]
): { triggered: boolean; reason?: string } {
  if (vitality <= 0) {
    return { triggered: true, reason: 'Vitality depleted — one Last Stand turn left.' };
  }
  const severeCount = getSevereWoundCount(wounds);
  if (severeCount >= 3) {
    return {
      triggered: true,
      reason: `${severeCount} severe wounds overwhelming your body — one Last Stand turn left.`,
    };
  }
  return { triggered: false };
}

/**
 * Generates a blunt, grounded 3-line Epitaph with zero melodrama or AI clichés.
 */
export function generateBluntEpitaph(
  campaign: CampaignState,
  causeOfDeath: string,
  finalLocation: string
): [string, string, string] {
  const line1 = `${campaign.character.name}, ${campaign.character.role}. Last seen in ${finalLocation} on Turn ${campaign.turn}.`;
  const line2 = `${causeOfDeath}. Carried ${campaign.currency} ${campaign.world.currencyName} and ${campaign.ammo} rounds.`;
  const line3 = `Goal left cold: "${campaign.character.goal}"`;
  return [line1, line2, line3];
}
