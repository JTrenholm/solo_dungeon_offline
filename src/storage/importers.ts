import type {
  AvatarConfig,
  CampaignState,
  CharacterProfile,
  CustomWorldClockSpec,
  CustomWorldMonsterSpec,
  CustomWorldNpcSpec,
  CustomWorldRoomSpec,
  MonsterPortraitStyle,
  MonsterThreatLevel,
  NpcThreatTag,
  RulesetConfig,
  SkillKey,
  SkillsMap,
  WorldPreset,
} from '../types/game';
import { BUILT_IN_FLAWS } from '../worlds/builtInWorlds';
import {
  migrateLegacySkills,
  migrateLegacyVitality,
  normalizeStartingVitality,
} from '../engine/scaleMigration';

export type VaultAssetKind = 'character' | 'world' | 'ruleset' | 'save';

export interface VaultEnvelope<T = unknown> {
  format: 'pocket-grimoire';
  version: 1;
  kind: VaultAssetKind;
  exportedAt: string;
  data: T;
}

export type ParsedVaultResult =
  | { ok: true; kind: 'character'; data: CharacterProfile; summary: string }
  | { ok: true; kind: 'world'; data: WorldPreset; summary: string }
  | { ok: true; kind: 'ruleset'; data: RulesetConfig; summary: string }
  | { ok: true; kind: 'save'; data: CampaignState; summary: string }
  | { ok: false; error: string };

const SKILL_KEYS: SkillKey[] = ['brawn', 'agility', 'grit', 'wits', 'craft', 'nerve'];

const DEFAULT_AVATAR: AvatarConfig = {
  build: 'balanced',
  headwear: 'cropped',
  gear: 'trenchcoat',
  face: 'clean',
  accentColor: '#d99b26',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asNonEmptyString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function sanitizeAvatar(raw: unknown): AvatarConfig {
  if (!isRecord(raw)) return { ...DEFAULT_AVATAR };
  const builds: AvatarConfig['build'][] = ['lean', 'balanced', 'broad', 'cloaked'];
  const headwears: AvatarConfig['headwear'][] = [
    'cropped',
    'swept',
    'hood',
    'brim-hat',
    'visor-cap',
    'shaved',
  ];
  const gears: AvatarConfig['gear'][] = [
    'trenchcoat',
    'flight-jacket',
    'armored-rig',
    'field-poncho',
    'tailored-coat',
  ];
  const faces: AvatarConfig['face'][] = [
    'clean',
    'cheek-scar',
    'tactical-visor',
    'half-mask',
    'eyepatch',
    'goggles',
  ];

  return {
    build: builds.includes(raw.build as AvatarConfig['build'])
      ? (raw.build as AvatarConfig['build'])
      : DEFAULT_AVATAR.build,
    headwear: headwears.includes(raw.headwear as AvatarConfig['headwear'])
      ? (raw.headwear as AvatarConfig['headwear'])
      : DEFAULT_AVATAR.headwear,
    gear: gears.includes(raw.gear as AvatarConfig['gear'])
      ? (raw.gear as AvatarConfig['gear'])
      : DEFAULT_AVATAR.gear,
    face: faces.includes(raw.face as AvatarConfig['face'])
      ? (raw.face as AvatarConfig['face'])
      : DEFAULT_AVATAR.face,
    accentColor:
      typeof raw.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.accentColor)
        ? raw.accentColor
        : DEFAULT_AVATAR.accentColor,
  };
}

function validateCharacter(raw: Record<string, unknown>): ParsedVaultResult {
  const name = asNonEmptyString(raw.name);
  const role = asNonEmptyString(raw.role);
  if (!name || !role) {
    return {
      ok: false,
      error: 'Character JSON needs at least "name" and "role" text fields.',
    };
  }

  const rawSkills = isRecord(raw.skills) ? raw.skills : {};
  const { skills } = migrateLegacySkills(rawSkills as Partial<Record<SkillKey, unknown>>);

  const flawObj = isRecord(raw.flaw)
    ? {
        id: asNonEmptyString(raw.flaw.id) ?? `custom-flaw-${Date.now()}`,
        name: asNonEmptyString(raw.flaw.name) ?? 'Custom Flaw',
        mechanicalEffect:
          asNonEmptyString(raw.flaw.mechanicalEffect) ??
          'Situational disadvantage when triggered.',
        triggerSkill: SKILL_KEYS.includes(raw.flaw.triggerSkill as SkillKey)
          ? (raw.flaw.triggerSkill as SkillKey)
          : undefined,
      }
    : BUILT_IN_FLAWS[0];

  const char: CharacterProfile = {
    id: asNonEmptyString(raw.id) ?? `char-import-${Date.now()}`,
    name,
    role,
    goal: asNonEmptyString(raw.goal) ?? 'Survive the night and finish the job.',
    perk: asNonEmptyString(raw.perk) ?? 'Cool Under Pressure',
    flaw: flawObj,
    skills,
    avatar: sanitizeAvatar(raw.avatar),
    campaignsSurvived: Math.max(0, Math.floor(Number(raw.campaignsSurvived) || 0)),
    createdAt: Number(raw.createdAt) || Date.now(),
  };

  return {
    ok: true,
    kind: 'character',
    data: char,
    summary: `Character "${char.name}" (${char.role})`,
  };
}

function inferLightingLevel(
  lightingText?: string,
  explicitLevel?: unknown
): 'bright' | 'dim' | 'dark' | 'strobe' {
  if (
    explicitLevel === 'bright' ||
    explicitLevel === 'dim' ||
    explicitLevel === 'dark' ||
    explicitLevel === 'strobe'
  ) {
    return explicitLevel;
  }
  const s = (lightingText ?? '').toLowerCase();
  if (/(strobe|flicker|spark|flash|arc|emergency)/.test(s)) return 'strobe';
  if (/(pitch|black|dark|unlit|moonless|cavern|abyss|blind)/.test(s)) return 'dark';
  if (/(bright|flood|daylight|sun|spotlight|glare|torchlight|beacon)/.test(s)) return 'bright';
  return 'dim';
}

function normalizeCombatRole(rawRole: unknown): NpcThreatTag {
  const s = String(rawRole ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'UNARMED_CIVILIAN' || /CIVILIAN|UNARMED|INFORMANT|BYSTANDER|CLERK|MEDIC|SCRIBE/.test(s)) {
    return 'UNARMED_CIVILIAN';
  }
  if (s === 'IMPROVISED_DEFENDER' || /IMPROVISED|DEFENDER|WORKER|SCAVENGER|BRAWLER/.test(s)) {
    return 'IMPROVISED_DEFENDER';
  }
  if (s === 'HEAVY_ENFORCER' || /HEAVY|ENFORCER|BOSS|CAPTAIN|BRUTE|WARDEN|CHAMPION|ELITE/.test(s)) {
    return 'HEAVY_ENFORCER';
  }
  if (s === 'ARMED_GUARD' || /ARMED|GUARD|SENTRY|SOLDIER|PATROL|HUNTER|MERC|GUNMAN|RAIDER/.test(s)) {
    return 'ARMED_GUARD';
  }
  return 'IMPROVISED_DEFENDER';
}

function normalizeThreatLevel(rawThreat: unknown): MonsterThreatLevel {
  const s = String(rawThreat ?? '')
    .trim()
    .toUpperCase();
  if (s === 'LOW' || s === 'MINOR') return 'LOW';
  if (s === 'APEX' || s === 'EXTREME' || s === 'BOSS' || s === 'LETHAL') return 'APEX';
  if (s === 'HIGH' || s === 'SEVERE' || s === 'DANGEROUS') return 'HIGH';
  return 'MODERATE';
}

function normalizePortraitStyle(rawStyle: unknown, speciesText = ''): MonsterPortraitStyle {
  const s = String(rawStyle ?? '').trim().toLowerCase();
  if (s === 'stalker' || s === 'abyssal' || s === 'swarm' || s === 'automaton' || s === 'beast') {
    return s;
  }
  const combined = `${s} ${speciesText}`.toLowerCase();
  if (/(drone|turret|mech|bot|automaton|construct|golem|cyber)/.test(combined)) return 'automaton';
  if (/(swarm|rat|leech|insect|bug|hive|flock|vermin)/.test(combined)) return 'swarm';
  if (/(abyss|drown|tide|kraken|deep|squid|barnacle|water|fish)/.test(combined)) return 'abyssal';
  if (/(hound|wolf|boar|bear|mastiff|lion|beast|mutant|dog|drake|wyrm)/.test(combined)) return 'beast';
  return 'stalker';
}

function toStringList(value: unknown, max = 8): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (isRecord(item) && typeof item.name === 'string') return item.name.trim();
        if (isRecord(item) && typeof item.title === 'string') return item.title.trim();
        return '';
      })
      .filter(Boolean)
      .slice(0, max);
  }
  if (typeof value === 'string' && value.trim()) {
    return [value.trim()];
  }
  return [];
}

function normalizeCustomRooms(raw: unknown): CustomWorldRoomSpec[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const rooms: CustomWorldRoomSpec[] = [];
  raw.slice(0, 14).forEach((item, idx) => {
    if (!isRecord(item)) return;
    const name = asNonEmptyString(item.name) ?? `Sector ${idx + 1}`;
    const lighting = asNonEmptyString(item.lighting) ?? 'Dim Ambient Light';
    const coverList = toStringList(item.cover, 4);
    const hazardRaw = item.hazard ?? item.hazards;
    const hazard =
      asNonEmptyString(hazardRaw) ??
      (Array.isArray(hazardRaw) ? asNonEmptyString(hazardRaw[0]) : null) ??
      undefined;
    rooms.push({
      name,
      zoneType: asNonEmptyString(item.zoneType) ?? asNonEmptyString(item.type) ?? 'Sector',
      description:
        asNonEmptyString(item.description) ??
        asNonEmptyString(item.atmosphere) ??
        `Weathered corridors and tight sightlines inside ${name}.`,
      lighting,
      lightingLevel: inferLightingLevel(lighting, item.lightingLevel),
      cover: coverList.length > 0 ? coverList : undefined,
      hazard,
      props: toStringList(item.props ?? item.clues, 6),
    });
  });
  return rooms.length > 0 ? rooms : undefined;
}

function normalizeCustomNpcs(raw: unknown): CustomWorldNpcSpec[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const npcs: CustomWorldNpcSpec[] = [];
  raw.slice(0, 16).forEach((item, idx) => {
    if (!isRecord(item)) return;
    const name = asNonEmptyString(item.name) ?? `Contact ${idx + 1}`;
    const role = asNonEmptyString(item.role) ?? 'Local Operative';
    const dispositionRaw = String(item.disposition ?? '').toLowerCase();
    const disposition: CustomWorldNpcSpec['disposition'] =
      dispositionRaw === 'allied' ||
      dispositionRaw === 'neutral' ||
      dispositionRaw === 'wary' ||
      dispositionRaw === 'hostile'
        ? dispositionRaw
        : undefined;
    npcs.push({
      name,
      role,
      combatRole: normalizeCombatRole(item.combatRole ?? item.threatTag ?? role),
      weapon: asNonEmptyString(item.weapon) ?? asNonEmptyString(item.gear) ?? 'Pocket knife, work light',
      faction: asNonEmptyString(item.faction) ?? undefined,
      disposition,
      calmTell: asNonEmptyString(item.calmTell) ?? undefined,
      combatTell: asNonEmptyString(item.combatTell) ?? asNonEmptyString(item.panicOrCombatTell) ?? undefined,
      motive: asNonEmptyString(item.motive) ?? undefined,
      knownClues: toStringList(item.knownClues ?? item.clues, 5),
      avatarSeed: asNonEmptyString(item.avatarSeed) ?? `${name}-${role}`,
      roomName:
        asNonEmptyString(item.roomName) ??
        asNonEmptyString(item.location) ??
        asNonEmptyString(item.room) ??
        undefined,
    });
  });
  return npcs.length > 0 ? npcs : undefined;
}

function normalizeCustomMonsters(raw: unknown): CustomWorldMonsterSpec[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const monsters: CustomWorldMonsterSpec[] = [];
  raw.slice(0, 10).forEach((item, idx) => {
    if (!isRecord(item)) return;
    const name = asNonEmptyString(item.name) ?? `Unknown Horror ${idx + 1}`;
    const species = asNonEmptyString(item.species) ?? asNonEmptyString(item.role) ?? 'Hostile Creature';
    const traits = toStringList(item.traits, 5);
    monsters.push({
      name,
      species,
      threat: normalizeThreatLevel(item.threat ?? item.threatLevel),
      traits: traits.length > 0 ? traits : ['Predatory stance', 'Drawn to blood and loud echoes'],
      attackStyle:
        asNonEmptyString(item.attackStyle) ??
        'Lunges from cover with sudden ferocious force',
      weakness:
        asNonEmptyString(item.weakness) ??
        'Sudden bright light, fire, or a loud distraction breaks its focus',
      habitat:
        asNonEmptyString(item.habitat) ??
        asNonEmptyString(item.roomName) ??
        asNonEmptyString(item.location) ??
        undefined,
      portraitStyle: normalizePortraitStyle(item.portraitStyle, `${name} ${species}`),
      avatarSeed: asNonEmptyString(item.avatarSeed) ?? `${name}-${species}`,
    });
  });
  return monsters.length > 0 ? monsters : undefined;
}

function normalizeCustomClocks(raw: unknown): CustomWorldClockSpec[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const clocks: CustomWorldClockSpec[] = [];
  raw.slice(0, 4).forEach((item, idx) => {
    if (!isRecord(item)) return;
    const name = asNonEmptyString(item.name) ?? asNonEmptyString(item.title) ?? `Threat Clock ${idx + 1}`;
    const segNum = Number(item.segments ?? item.max ?? 6);
    const segments = Number.isFinite(segNum) ? Math.max(3, Math.min(10, Math.round(segNum))) : 6;
    clocks.push({
      name,
      segments,
      consequence:
        asNonEmptyString(item.consequence) ??
        `${name} reaches critical pressure and forces the entire zone into lockdown.`,
    });
  });
  return clocks.length > 0 ? clocks : undefined;
}

function validateWorld(raw: Record<string, unknown>): ParsedVaultResult {
  const name = asNonEmptyString(raw.name);
  const tagline = asNonEmptyString(raw.tagline) ?? undefined;
  const customRooms = normalizeCustomRooms(raw.rooms ?? raw.customRooms);
  const customNpcs = normalizeCustomNpcs(raw.npcs ?? raw.customNpcs);
  const customMonsters = normalizeCustomMonsters(raw.monsters ?? raw.customMonsters);
  const customClocks = normalizeCustomClocks(raw.clocks ?? raw.customClocks);
  const premise =
    asNonEmptyString(raw.premise) ??
    (tagline ? `${tagline}` : null) ??
    (customRooms && name ? `Explore ${name}, navigating rival factions and lurking threats across ${customRooms.length} sectors.` : null);

  if (!name || !premise) {
    return {
      ok: false,
      error: 'World JSON requires non-empty "name" and "premise" fields.',
    };
  }

  const factions = toStringList(raw.factions, 6);
  const resourceName = asNonEmptyString(raw.resourceName) ?? undefined;
  const currencyName = asNonEmptyString(raw.currencyName) ?? resourceName ?? 'Credits';
  const defaultGoals = toStringList(raw.defaultGoals, 6);
  const startingGear = toStringList(raw.startingGear, 6);

  const world: WorldPreset = {
    id: asNonEmptyString(raw.id) ?? `world-import-${Date.now()}`,
    name,
    tagline,
    era: asNonEmptyString(raw.era) ?? tagline ?? 'Original Setting',
    tone: asNonEmptyString(raw.tone) ?? 'Grounded Survival',
    premise,
    resourceName,
    currencyName,
    dangerLabel: asNonEmptyString(raw.dangerLabel) ?? 'Heat',
    isCustom: true,
    factions: factions.length > 0 ? factions : ['Local Wardens', 'Rival Crew'],
    accentHint:
      typeof raw.accentHint === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.accentHint)
        ? raw.accentHint
        : '#d99b26',
    ...(defaultGoals.length > 0 ? { defaultGoals } : {}),
    ...(startingGear.length > 0 ? { startingGear } : {}),
    ...(customClocks ? { customClocks } : {}),
    ...(customRooms ? { customRooms } : {}),
    ...(customNpcs ? { customNpcs } : {}),
    ...(customMonsters ? { customMonsters } : {}),
  };

  const extraCounts: string[] = [];
  if (customRooms) extraCounts.push(`${customRooms.length} rooms`);
  if (customNpcs) extraCounts.push(`${customNpcs.length} NPCs`);
  if (customMonsters) extraCounts.push(`${customMonsters.length} monsters`);

  return {
    ok: true,
    kind: 'world',
    data: world,
    summary:
      extraCounts.length > 0
        ? `World "${world.name}" (${extraCounts.join(', ')})`
        : `World "${world.name}" (${world.era})`,
  };
}

function validateRuleset(raw: Record<string, unknown>): ParsedVaultResult {
  const name = asNonEmptyString(raw.name);
  if (!name) {
    return { ok: false, error: 'Ruleset JSON requires a "name" field.' };
  }
  const rawDice = String(raw.diceSystem ?? 'd100').trim().toLowerCase();
  if (rawDice !== 'd100' && rawDice !== '2d6' && rawDice !== 'd20') {
    return {
      ok: false,
      error: 'Ruleset JSON "diceSystem" must be "d100".',
    };
  }
  const diceSystem: RulesetConfig['diceSystem'] = 'd100';

  const lethality = ['forgiving', 'standard', 'brutal'].includes(String(raw.lethality))
    ? (raw.lethality as RulesetConfig['lethality'])
    : 'standard';
  const stuntStrictness = ['cinematic', 'grounded', 'strict'].includes(
    String(raw.stuntStrictness)
  )
    ? (raw.stuntStrictness as RulesetConfig['stuntStrictness'])
    : 'grounded';
  const clockPressure = ['low', 'moderate', 'relentless'].includes(String(raw.clockPressure))
    ? (raw.clockPressure as RulesetConfig['clockPressure'])
    : 'moderate';
  const rawBaseOdds = Number(raw.baseOddsMod);
  const baseOddsMod = Number.isFinite(rawBaseOdds)
    ? Math.max(-10, Math.min(15, Math.round(rawBaseOdds)))
    : 0;

  const ruleset: RulesetConfig = {
    id: asNonEmptyString(raw.id) ?? `ruleset-import-${Date.now()}`,
    name,
    tagline:
      asNonEmptyString(raw.tagline) ??
      `d100 roll-under · ${baseOddsMod >= 0 ? `+${baseOddsMod}%` : `${baseOddsMod}%`} odds · ${lethality} lethality`,
    description:
      asNonEmptyString(raw.description) ?? 'Imported decoupled Pocket Grimoire d100 ruleset.',
    isCustom: true,
    diceSystem,
    baseOddsMod,
    lethality,
    stuntStrictness,
    permadeath: Boolean(raw.permadeath),
    devilsBargains: Boolean(raw.devilsBargains),
    clockPressure,
    lingeringWounds: raw.lingeringWounds !== false,
    loudSpikesMeter: Boolean(raw.loudSpikesMeter),
    primaryMeterLabel: asNonEmptyString(raw.primaryMeterLabel) ?? 'Vitality',
    secondaryMeterLabel: asNonEmptyString(raw.secondaryMeterLabel) ?? 'Strain',
    secondaryMeterMax: Math.max(4, Math.min(12, Math.round(Number(raw.secondaryMeterMax) || 6))),
    startingVitality: normalizeStartingVitality(raw.startingVitality),
  };

  return {
    ok: true,
    kind: 'ruleset',
    data: ruleset,
    summary: `Ruleset "${ruleset.name}" (d100)`,
  };
}

function validateSave(raw: Record<string, unknown>): ParsedVaultResult {
  if (
    !isRecord(raw.character) ||
    !isRecord(raw.world) ||
    !isRecord(raw.ruleset) ||
    !Array.isArray(raw.locations) ||
    raw.locations.length === 0
  ) {
    return {
      ok: false,
      error:
        'Full Save JSON must include valid "character", "world", "ruleset", and non-empty "locations" fields.',
    };
  }

  const charCheck = validateCharacter(raw.character);
  if (!charCheck.ok || charCheck.kind !== 'character') {
    return { ok: false, error: `Save character invalid: ${charCheck.ok ? '' : charCheck.error}` };
  }
  const worldCheck = validateWorld(raw.world);
  if (!worldCheck.ok || worldCheck.kind !== 'world') {
    return { ok: false, error: `Save world invalid: ${worldCheck.ok ? '' : worldCheck.error}` };
  }
  const ruleCheck = validateRuleset(raw.ruleset);
  if (!ruleCheck.ok || ruleCheck.kind !== 'ruleset') {
    return { ok: false, error: `Save ruleset invalid: ${ruleCheck.ok ? '' : ruleCheck.error}` };
  }

  const slotCandidate = Number(raw.slotId);
  const slotId: 1 | 2 | 3 =
    slotCandidate === 2 ? 2 : slotCandidate === 3 ? 3 : 1;

  const migratedVit = migrateLegacyVitality(
    raw.vitality ?? ruleCheck.data.startingVitality,
    raw.maxVitality ?? ruleCheck.data.startingVitality
  );

  const save = {
    ...(raw as unknown as CampaignState),
    slotId,
    character: charCheck.data,
    world: { ...worldCheck.data, isCustom: Boolean(raw.world.isCustom) },
    ruleset: { ...ruleCheck.data, isCustom: Boolean(raw.ruleset.isCustom) },
    playMode: raw.playMode === 'text' ? 'text' : 'visual',
    turn: Math.max(1, Math.floor(Number(raw.turn) || 1)),
    vitality: migratedVit.vitality,
    maxVitality: migratedVit.maxVitality,
    updatedAt: Date.now(),
  } satisfies CampaignState;

  return {
    ok: true,
    kind: 'save',
    data: save,
    summary: `Full Save: ${save.character.name} in ${save.world.name} (Turn ${save.turn})`,
  };
}

/**
 * Universal Quick Import auto-detector & strict validator.
 * Accepts either wrapped Pocket Grimoire envelopes or plain JSON objects.
 */
export function parseAndValidateImport(
  rawText: string,
  expectedKind?: VaultAssetKind
): ParsedVaultResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Paste or upload JSON content first.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid syntax';
    return { ok: false, error: `JSON parse failed: ${msg}` };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'Expected a JSON object at top level.' };
  }

  let detectedKind: VaultAssetKind | null = null;
  let payload: Record<string, unknown> = parsed;

  // 1. Check standard Pocket Grimoire envelope
  if (
    parsed.format === 'pocket-grimoire' &&
    typeof parsed.kind === 'string' &&
    isRecord(parsed.data)
  ) {
    if (
      parsed.kind === 'character' ||
      parsed.kind === 'world' ||
      parsed.kind === 'ruleset' ||
      parsed.kind === 'save'
    ) {
      detectedKind = parsed.kind;
      payload = parsed.data;
    }
  }

  // 2. Auto-detect unwrapped JSON shapes cleanly
  if (!detectedKind) {
    if (isRecord(payload.character) && Array.isArray(payload.locations)) {
      detectedKind = 'save';
    } else if ('diceSystem' in payload && 'startingVitality' in payload) {
      detectedKind = 'ruleset';
    } else if (
      ('premise' in payload &&
        ('currencyName' in payload ||
          'resourceName' in payload ||
          'factions' in payload ||
          'rooms' in payload ||
          'monsters' in payload ||
          'npcs' in payload ||
          'tagline' in payload ||
          'startingGear' in payload)) ||
      (Array.isArray(payload.rooms) && typeof payload.name === 'string') ||
      (Array.isArray(payload.monsters) && typeof payload.name === 'string')
    ) {
      detectedKind = 'world';
    } else if ('skills' in payload && 'role' in payload) {
      detectedKind = 'character';
    }
  }

  if (!detectedKind) {
    return {
      ok: false,
      error:
        'Could not recognize asset type. Include a Pocket Grimoire envelope or valid Character, World, Ruleset, or Full Save fields.',
    };
  }

  if (expectedKind && detectedKind !== expectedKind) {
    return {
      ok: false,
      error: `Expected a ${expectedKind} JSON file, but detected a ${detectedKind}. Use Quick Import to import any type automatically.`,
    };
  }

  if (detectedKind === 'character') return validateCharacter(payload);
  if (detectedKind === 'world') return validateWorld(payload);
  if (detectedKind === 'ruleset') return validateRuleset(payload);
  return validateSave(payload);
}

export function serializeVaultAsset<T>(kind: VaultAssetKind, data: T): string {
  const envelope: VaultEnvelope<T> = {
    format: 'pocket-grimoire',
    version: 1,
    kind,
    exportedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(envelope, null, 2);
}

export function getBlankTemplate(kind: VaultAssetKind): string {
  if (kind === 'character') {
    const sample: CharacterProfile = {
      id: 'char-custom-template',
      name: 'Ada Mercer',
      role: 'Courier',
      goal: 'Deliver the cipher ledger before dawn.',
      perk: 'Ghost Step',
      flaw: {
        id: 'bad-knee',
        name: 'Bad Knee',
        mechanicalEffect: 'Penalty on sprints, vaults, and agile stunts.',
        triggerSkill: 'agility',
      },
      skills: { brawn: 40, agility: 75, grit: 45, wits: 65, craft: 55, nerve: 50 },
      avatar: { ...DEFAULT_AVATAR },
      campaignsSurvived: 0,
      createdAt: Date.now(),
    };
    return serializeVaultAsset('character', sample);
  }

  if (kind === 'world') {
    const sample = {
      id: 'world-custom-template',
      name: 'Frostline Relay',
      tagline: 'Cold-War Arctic Listening Post',
      era: 'Cold-War Sci-Fi',
      tone: 'Claustrophobic Thriller',
      premise: 'An arctic listening station goes dark hours before a supply drop while something stalks the sub-ice tunnels.',
      resourceName: 'Rations',
      currencyName: 'Rations',
      dangerLabel: 'Exposure',
      isCustom: true,
      factions: ['Signal Corps', 'Defector Cell'],
      defaultGoals: ['Restore the roof beacon before the whiteout seals the ridge.'],
      startingGear: ['Flare Pistol', 'Thermal Parka Knife', 'Crank Lantern'],
      clocks: [
        {
          name: 'Whiteout Surge',
          segments: 6,
          consequence: 'Sub-zero squalls lock every outer blast hatch until dawn.',
        },
      ],
      rooms: [
        {
          name: 'Radio Receiving Hall',
          description: 'Dead vacuum tubes crackle as spindrift hisses beneath the steel door.',
          lighting: 'Dim Amber Console Glow',
          cover: ['Bolted transceiver desk', 'Reinforced tape cabinet'],
          hazard: 'Rime-frosted steel flooring along the doorway',
          props: ['Encrypted weather tape', 'Spare flare canister'],
        },
        {
          name: 'Sub-Ice Generator Trench',
          description: 'Diesel fumes hang over rattling catwalks and frozen coolant pipes.',
          lighting: 'Flickering Fault Strobe',
          cover: ['Diesel manifold block', 'Iron tool crib'],
          hazard: 'Leaking fuel puddle slicking the lower grate',
          props: ['Breaker shunt schematic', 'Dropped wrench'],
        },
        {
          name: 'Observation Dome',
          description: 'Cracked plexiglass overlooks jagged ice ridges and a buried fuel cache.',
          lighting: 'Pale Polar Twilight',
          cover: ['Concrete radar plinth', 'Stacked ration crates'],
          hazard: 'Loose dome glass creaking in the gale',
          props: ['Station roster clipboard'],
        },
      ],
      npcs: [
        {
          name: 'Corporal Alina Vance',
          role: 'Signal Tech',
          combatRole: 'UNARMED_CIVILIAN',
          weapon: 'Multimeter, pocket flashlight',
          calmTell: 'taps frozen relays while listening to static',
          combatTell: 'ducks behind the transceiver rack with hands raised',
          motive: 'Wants to destroy the defector cipher before the relief chopper lands',
          knownClues: ['The generator trench breaker feeds the roof dish'],
          avatarSeed: 'alina-vance-tech',
          roomName: 'Radio Receiving Hall',
        },
      ],
      monsters: [
        {
          name: 'Glacier Maw Stalker',
          species: 'Sub-Ice Ambush Predator',
          threat: 'HIGH',
          traits: ['Translucent frost-plated hide', 'Drawn to engine vibration and warm blood'],
          attackStyle: 'Surges out of melt-vents with barbed ice-pale forelimbs',
          weakness: 'Open flare fire or intense heat drives it back into the meltwater',
          habitat: 'Sub-Ice Generator Trench',
          portraitStyle: 'stalker',
        },
      ],
      accentHint: '#3ddc84',
    };
    return serializeVaultAsset('world', sample);
  }

  if (kind === 'ruleset') {
    const sample: RulesetConfig = {
      id: 'ruleset-custom-template',
      name: 'Iron Ledger',
      tagline: 'd100 roll-under · Strict physics · Permadeath ON',
      description: 'Lean high-stakes survival ruleset.',
      isCustom: true,
      diceSystem: 'd100',
      baseOddsMod: 0,
      lethality: 'brutal',
      stuntStrictness: 'strict',
      permadeath: true,
      devilsBargains: false,
      clockPressure: 'relentless',
      lingeringWounds: true,
      loudSpikesMeter: true,
      primaryMeterLabel: 'Vitality',
      secondaryMeterLabel: 'Dread',
      secondaryMeterMax: 8,
      startingVitality: 100,
    };
    return serializeVaultAsset('ruleset', sample);
  }

  return JSON.stringify(
    {
      format: 'pocket-grimoire',
      version: 1,
      kind: 'save',
      exportedAt: new Date().toISOString(),
      data: {
        slotId: 1,
        playMode: 'visual',
        turn: 1,
        vitality: 100,
        maxVitality: 100,
        character: JSON.parse(getBlankTemplate('character')).data,
        world: JSON.parse(getBlankTemplate('world')).data,
        ruleset: JSON.parse(getBlankTemplate('ruleset')).data,
        locations: [
          {
            id: 'loc-0',
            name: 'Entry Vestibule',
            zoneType: 'Airlock',
            x: 50,
            y: 50,
            connections: [],
            lighting: 'Dim Amber Lamps',
            lightingLevel: 'dim',
            noise: 'QUIET',
            distance: 'MID',
            exitStatus: {},
            bloodTrail: false,
            cover: ['Steel supply locker'],
            hazards: ['Slick frost grating'],
            clues: [],
            droppedLoot: [],
            npcs: [],
            factionPresence: 'Signal Corps',
            atmosphere: 'Cold air hums through the vent shafts.',
            visited: true,
            discovered: true,
          },
        ],
        currentLocationId: 'loc-0',
        secondaryMeter: 0,
        secondaryMeterMax: 8,
        currency: 10,
        supplies: 2,
        ammo: 4,
        wounds: [],
        clocks: [],
        discoveredClues: [],
        inventory: [],
        combatState: 'EXPLORATION',
        undoStack: [],
        log: [],
        status: 'active',
        seed: 1001,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    },
    null,
    2
  );
}

export function downloadJsonFile(filename: string, jsonContent: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.json') ? filename : `${filename}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
