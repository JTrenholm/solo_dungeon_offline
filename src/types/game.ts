export type PaletteId =
  | 'noir-slate'
  | 'phosphor-green'
  | 'amber-crt'
  | 'bone-ink'
  | 'bloodline';

export type PlayMode = 'visual' | 'text';

export type PacingMode = 'cinematic' | 'snappy' | 'instant';

export type ActionStance = 'careful' | 'standard' | 'desperate';

export type CoverPosture = 'SOLID_COVER' | 'FRAGILE_COVER' | 'EXPOSED';

export type MenuTabId = 'gear' | 'map' | 'character' | 'world' | 'settings';

export type SkillKey = 'brawn' | 'agility' | 'grit' | 'wits' | 'craft' | 'nerve';

export type SkillsMap = Record<SkillKey, number>;

export type DiceSystem = 'd100' | '2d6' | 'd20';

export type LethalityLevel = 'forgiving' | 'standard' | 'brutal';

export type StuntStrictness = 'cinematic' | 'grounded' | 'strict';

export type ClockPressure = 'low' | 'moderate' | 'relentless';

export type NpcThreatTag =
  | 'UNARMED_CIVILIAN'
  | 'IMPROVISED_DEFENDER'
  | 'ARMED_GUARD'
  | 'HEAVY_ENFORCER';

export type WoundCode =
  | 'GRAZED'
  | 'BLEEDING'
  | 'CRACKED_RIBS'
  | 'SHATTERED_ARM'
  | 'CONCUSSED'
  | 'PINNED';

export interface WoundEntry {
  code: WoundCode;
  label: string;
  severity: 'minor' | 'severe';
  turnInflicted: number;
}

export type NoiseLevel = 'QUIET' | 'ALERT' | 'LOUD';
export type EngagementDistance = 'CLOSE' | 'MID' | 'FAR';
export type ExitStatus = 'CLEAR' | 'GUARDED' | 'LOCKED' | 'BLOCKED';
export type CombatState = 'EXPLORATION' | 'COMBAT' | 'DEATHS_DOOR';

export interface DroppedEvidence {
  id: string;
  title: string;
  detail: string;
  itemType: 'keycard' | 'note' | 'radio' | 'key' | 'gear' | 'legacy';
  sourceNpcName?: string;
  collected: boolean;
}

export interface AvatarConfig {
  build: 'lean' | 'balanced' | 'broad' | 'cloaked';
  headwear: 'cropped' | 'swept' | 'hood' | 'brim-hat' | 'visor-cap' | 'shaved';
  gear: 'trenchcoat' | 'flight-jacket' | 'armored-rig' | 'field-poncho' | 'tailored-coat';
  face: 'clean' | 'cheek-scar' | 'tactical-visor' | 'half-mask' | 'eyepatch' | 'goggles';
  accentColor: string;
}

export interface CharacterFlaw {
  id: string;
  name: string;
  mechanicalEffect: string;
  triggerSkill?: SkillKey;
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  goal: string;
  perk: string;
  flaw: CharacterFlaw;
  skills: SkillsMap;
  avatar: AvatarConfig;
  campaignsSurvived: number;
  createdAt: number;
}

export interface RulesetConfig {
  id: string;
  name: string;
  tagline: string;
  description: string;
  isCustom?: boolean;
  diceSystem: DiceSystem;
  lethality: LethalityLevel;
  stuntStrictness: StuntStrictness;
  permadeath: boolean;
  devilsBargains: boolean;
  clockPressure: ClockPressure;
  lingeringWounds: boolean;
  loudSpikesMeter: boolean;
  primaryMeterLabel: string;
  secondaryMeterLabel: string;
  secondaryMeterMax: number;
  startingVitality: number;
}

export interface WorldPreset {
  id: string;
  name: string;
  era: string;
  tone: string;
  premise: string;
  currencyName: string;
  dangerLabel: string;
  isCustom?: boolean;
  factions: string[];
  accentHint: string;
}

export interface LocationClue {
  id: string;
  title: string;
  detail: string;
  discovered: boolean;
  linkedLocationId?: string;
}

export interface LocationNpc {
  id: string;
  name: string;
  role: string;
  threatTag: NpcThreatTag;
  faction: string;
  disposition: 'hostile' | 'wary' | 'neutral' | 'allied';
  status: 'ACTIVE' | 'UNCONSCIOUS' | 'DEAD' | 'FLED' | 'CAPTIVE';
  vitality: number;
  maxVitality: number;
  gear: string;
  alive: boolean;
  calmTell: string;
  panicOrCombatTell: string;
  isKeyFigure?: boolean;
  dropEvidence: {
    title: string;
    detail: string;
    itemType: 'keycard' | 'note' | 'radio' | 'key' | 'gear';
  };
}

export interface LocationNode {
  id: string;
  name: string;
  zoneType: string;
  x: number;
  y: number;
  connections: string[];
  lighting: string;
  lightingLevel: 'bright' | 'dim' | 'dark' | 'strobe';
  noise: NoiseLevel;
  distance: EngagementDistance;
  exitStatus: Record<string, ExitStatus>;
  bloodTrail: boolean;
  cover: string[];
  hazards: string[];
  clues: LocationClue[];
  droppedLoot: DroppedEvidence[];
  npcs: LocationNpc[];
  factionPresence: string;
  atmosphere: string;
  visited: boolean;
  discovered: boolean;
}

export interface WorldClock {
  id: string;
  name: string;
  filled: number;
  segments: number;
  consequence: string;
}

export interface ModifierChip {
  label: string;
  value: number; // percentage for d100, flat modifier for 2d6/d20
  kind: 'positive' | 'negative' | 'neutral';
}

export interface DiceRollOutcome {
  diceSystem: DiceSystem;
  skill: SkillKey;
  skillValue: number;
  rawRolls: number[];
  total: number;
  target: number;
  tier: 'critical-success' | 'success' | 'mixed' | 'failure' | 'critical-failure';
  devilsBargainUsed: boolean;
  flawTriggered?: string;
  modifiers: ModifierChip[];
  summary: string;
}

export type ParsedIntentKind =
  | 'observe'
  | 'move'
  | 'stealth'
  | 'search'
  | 'combat'
  | 'sabotage_lights'
  | 'parley'
  | 'rob'
  | 'kidnap'
  | 'betray'
  | 'craft'
  | 'recover'
  | 'general';

export interface ParsedActionPlan {
  rawInput: string;
  normalizedAction: string;
  intent: ParsedIntentKind;
  skill: SkillKey;
  defaultSkill: SkillKey;
  requiresRoll: boolean;
  rejected: boolean;
  rejectionReason?: string;
  tacticalBlock?: string;
  targetNpcId?: string;
  targetLocationId?: string;
  isLoud: boolean;
  isStunt: boolean;
  usesAmmo: boolean;
  usesSupplies: boolean;
  flawTriggered?: string;
  modifiers: ModifierChip[];
  targetNumber: number; // d100 threshold (%), 2d6 target (10), or d20 DC
  oddsLabel: string;
  riskSummary: string;
  stance?: ActionStance;
  isNaturalDialogue?: boolean;
}

export interface TurnFactCard {
  turn: number;
  worldName: string;
  worldId?: string;
  locationName: string;
  roomAtmosphere?: string;
  lighting: string;
  noise: NoiseLevel;
  distance: EngagementDistance;
  cover: string;
  hazard: string;
  combatState: CombatState;
  actionSummary: string;
  intentKind?: ParsedIntentKind;
  isStunt?: boolean;
  isNaturalDialogue?: boolean;
  skillUsed?: SkillKey;
  outcomeTier?: DiceRollOutcome['tier'] | 'free-action';
  devilsBargainCost?: string;
  npcBeat?: {
    name: string;
    role: string;
    threatTag: NpcThreatTag;
    disposition?: LocationNpc['disposition'];
    status: LocationNpc['status'];
    gear?: string;
    tell: string;
    reaction: string;
    spokenLine?: string;
  };
  roomNpcs?: Array<{
    name: string;
    role: string;
    threatTag: NpcThreatTag;
    disposition: LocationNpc['disposition'];
    status: LocationNpc['status'];
    gear: string;
    activeBehavior: string;
  }>;
  actionableDetail?: string;
  physicalRoomShift?: string;
  evidenceDropped?: string;
  offscreenEvent?: string;
  woundDelta?: string;
  vitalityNow: number;
  maxVitality: number;
  secondaryLabel: string;
  secondaryNow: number;
  secondaryMax: number;
  bloodTrailActive: boolean;
}

export interface TurnLogEntry {
  id: string;
  turn: number;
  locationId: string;
  locationName: string;
  playerInput: string;
  narrative: string;
  narratorSource?: 'instant' | 'webllm';
  roll?: DiceRollOutcome;
  deltas: string[];
  offscreenNotes?: string[];
  timestamp: number;
}

export interface CampaignUndoSnapshot {
  turn: number;
  currentLocationId: string;
  locations: LocationNode[];
  vitality: number;
  secondaryMeter: number;
  currency: number;
  supplies: number;
  ammo: number;
  wounds: WoundEntry[];
  clocks: WorldClock[];
  discoveredClues: string[];
  inventory: string[];
  combatState: CombatState;
  playerCover?: CoverPosture;
  deathsDoorReason?: string;
  logLength: number;
  status: CampaignState['status'];
}

export interface CampaignState {
  slotId: 1 | 2 | 3;
  playMode: PlayMode;
  character: CharacterProfile;
  world: WorldPreset;
  ruleset: RulesetConfig;
  seed: number;
  locations: LocationNode[];
  currentLocationId: string;
  turn: number;
  vitality: number;
  maxVitality: number;
  secondaryMeter: number;
  secondaryMeterMax: number;
  currency: number;
  supplies: number;
  ammo: number;
  wounds: WoundEntry[];
  clocks: WorldClock[];
  discoveredClues: string[];
  inventory: string[];
  combatState: CombatState;
  playerCover?: CoverPosture;
  looseEnds?: string[];
  customEvents?: string[];
  deathsDoorReason?: string;
  epitaph?: [string, string, string];
  undoStack: CampaignUndoSnapshot[];
  undoLocked?: boolean;
  log: TurnLogEntry[];
  status: 'active' | 'dead' | 'completed';
  updatedAt: number;
  createdAt: number;
}

export interface GraveyardRecord {
  id: string;
  characterName: string;
  role: string;
  worldId: string;
  worldName: string;
  rulesetName: string;
  turnsSurvived: number;
  causeOfDeath: string;
  finalLocation: string;
  legacyNote: string;
  droppedGear: string;
  unfinishedMess: string;
  epitaphLines: [string, string, string];
  avatar: AvatarConfig;
  diedAt: number;
}

export type LocalAiModelId =
  | 'none'
  | 'Llama-3.2-1B-Instruct-q4f16_1-MLC'
  | 'Qwen3-1.7B-q4f16_1-MLC';

export interface AppSettings {
  id: 'singleton';
  palette: PaletteId;
  sfxEnabled: boolean;
  sfxVolume: number;
  pacing: PacingMode;
  instantRoll: boolean;
  localAiEnabled: boolean;
  localAiModel: LocalAiModelId;
  localAiStatus: 'not-downloaded' | 'downloading' | 'ready' | 'unsupported';
}
