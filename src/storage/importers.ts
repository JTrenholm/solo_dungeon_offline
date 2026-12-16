import type {
  AvatarConfig,
  CampaignState,
  CharacterProfile,
  RulesetConfig,
  SkillKey,
  SkillsMap,
  WorldPreset,
} from '../types/game';
import { BUILT_IN_FLAWS } from '../worlds/builtInWorlds';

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

function clampSkill(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(5, Math.round(n)));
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
  const skills: SkillsMap = {
    brawn: clampSkill(rawSkills.brawn),
    agility: clampSkill(rawSkills.agility),
    grit: clampSkill(rawSkills.grit),
    wits: clampSkill(rawSkills.wits),
    craft: clampSkill(rawSkills.craft),
    nerve: clampSkill(rawSkills.nerve),
  };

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

function validateWorld(raw: Record<string, unknown>): ParsedVaultResult {
  const name = asNonEmptyString(raw.name);
  const premise = asNonEmptyString(raw.premise);
  if (!name || !premise) {
    return {
      ok: false,
      error: 'World JSON requires non-empty "name" and "premise" fields.',
    };
  }

  const factions = Array.isArray(raw.factions)
    ? raw.factions.map((f) => String(f).trim()).filter(Boolean).slice(0, 5)
    : [];

  const world: WorldPreset = {
    id: asNonEmptyString(raw.id) ?? `world-import-${Date.now()}`,
    name,
    era: asNonEmptyString(raw.era) ?? 'Original Setting',
    tone: asNonEmptyString(raw.tone) ?? 'Grounded Survival',
    premise,
    currencyName: asNonEmptyString(raw.currencyName) ?? 'Credits',
    dangerLabel: asNonEmptyString(raw.dangerLabel) ?? 'Heat',
    isCustom: true,
    factions: factions.length > 0 ? factions : ['Local Wardens', 'Rival Crew'],
    accentHint:
      typeof raw.accentHint === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.accentHint)
        ? raw.accentHint
        : '#d99b26',
  };

  return {
    ok: true,
    kind: 'world',
    data: world,
    summary: `World "${world.name}" (${world.era})`,
  };
}

function validateRuleset(raw: Record<string, unknown>): ParsedVaultResult {
  const name = asNonEmptyString(raw.name);
  if (!name) {
    return { ok: false, error: 'Ruleset JSON requires a "name" field.' };
  }
  const diceValid = ['d100', '2d6', 'd20'];
  const diceSystem = diceValid.includes(String(raw.diceSystem))
    ? (raw.diceSystem as RulesetConfig['diceSystem'])
    : null;
  if (!diceSystem) {
    return {
      ok: false,
      error: 'Ruleset JSON "diceSystem" must be "d100", "2d6", or "d20".',
    };
  }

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

  const ruleset: RulesetConfig = {
    id: asNonEmptyString(raw.id) ?? `ruleset-import-${Date.now()}`,
    name,
    tagline:
      asNonEmptyString(raw.tagline) ?? `${diceSystem} · ${lethality} · custom ruleset`,
    description:
      asNonEmptyString(raw.description) ?? 'Imported decoupled Pocket Grimoire ruleset.',
    isCustom: true,
    diceSystem,
    lethality,
    stuntStrictness,
    permadeath: Boolean(raw.permadeath),
    devilsBargains: raw.devilsBargains !== false,
    clockPressure,
    lingeringWounds: raw.lingeringWounds !== false,
    loudSpikesMeter: Boolean(raw.loudSpikesMeter),
    primaryMeterLabel: asNonEmptyString(raw.primaryMeterLabel) ?? 'Vitality',
    secondaryMeterLabel: asNonEmptyString(raw.secondaryMeterLabel) ?? 'Strain',
    secondaryMeterMax: Math.max(4, Math.min(12, Math.round(Number(raw.secondaryMeterMax) || 6))),
    startingVitality: Math.max(4, Math.min(20, Math.round(Number(raw.startingVitality) || 10))),
  };

  return {
    ok: true,
    kind: 'ruleset',
    data: ruleset,
    summary: `Ruleset "${ruleset.name}" (${ruleset.diceSystem})`,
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

  const save = {
    ...(raw as unknown as CampaignState),
    slotId,
    character: charCheck.data,
    world: { ...worldCheck.data, isCustom: Boolean(raw.world.isCustom) },
    ruleset: { ...ruleCheck.data, isCustom: Boolean(raw.ruleset.isCustom) },
    playMode: raw.playMode === 'text' ? 'text' : 'visual',
    turn: Math.max(1, Math.floor(Number(raw.turn) || 1)),
    vitality: Math.max(0, Math.floor(Number(raw.vitality) ?? ruleCheck.data.startingVitality)),
    maxVitality: Math.max(1, Math.floor(Number(raw.maxVitality) || ruleCheck.data.startingVitality)),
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
    } else if ('premise' in payload && ('currencyName' in payload || 'factions' in payload)) {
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
      skills: { brawn: 2, agility: 4, grit: 3, wits: 3, craft: 2, nerve: 2 },
      avatar: { ...DEFAULT_AVATAR },
      campaignsSurvived: 0,
      createdAt: Date.now(),
    };
    return serializeVaultAsset('character', sample);
  }

  if (kind === 'world') {
    const sample: WorldPreset = {
      id: 'world-custom-template',
      name: 'Frostline Relay',
      era: 'Cold-War Sci-Fi',
      tone: 'Claustrophobic Thriller',
      premise: 'An arctic listening station goes dark hours before a supply drop.',
      currencyName: 'Rations',
      dangerLabel: 'Exposure',
      isCustom: true,
      factions: ['Signal Corps', 'Defector Cell'],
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
      lethality: 'brutal',
      stuntStrictness: 'strict',
      permadeath: true,
      devilsBargains: true,
      clockPressure: 'relentless',
      lingeringWounds: true,
      loudSpikesMeter: true,
      primaryMeterLabel: 'Vitality',
      secondaryMeterLabel: 'Dread',
      secondaryMeterMax: 8,
      startingVitality: 9,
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
        vitality: 10,
        maxVitality: 10,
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
