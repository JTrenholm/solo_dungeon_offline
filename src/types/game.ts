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

export type MenuTabId = 'gear' | 'map' | 'cast' | 'character' | 'world' | 'settings';

export type EntityType = 'NPC' | 'MONSTER';

export type MonsterPortraitStyle = 'stalker' | 'abyssal' | 'swarm' | 'automaton' | 'beast';

export type MonsterThreatLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'APEX';

export type SkillKey = 'brawn' | 'agility' | 'grit' | 'wits' | 'craft' | 'nerve';

export type SkillsMap = Record<SkillKey, number>;

export type DiceSystem = 'd100';

export type DiceMode = 'virtual-3d' | 'physical';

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

export type ItemTag =
  | 'BLUNT'
  | 'BLADE'
  | 'RANGED'
  | 'PRY'
  | 'LIGHT'
  | 'MEDICAL'
  | 'LOUD'
  | 'KEY'
  | 'FIRE'
  | 'RESTRAINT';

export interface InventoryItem {
  id: string;
  name: string;
  tags: ItemTag[];
  active?: boolean;
}

export type RoomObjectStatus =
  | 'INTACT'
  | 'OPEN'
  | 'LOCKED'
  | 'JAMMED'
  | 'BROKEN'
  | 'CUT'
  | 'SEARCHED'
  | 'DISABLED';

export type RoomObjectKind = 'prop' | 'hazard' | 'exit' | 'fixture';

export interface RoomStatefulObject {
  id: string;
  name: string;
  kind: RoomObjectKind;
  status: RoomObjectStatus;
  targetLocationId?: string;
  detail?: string;
}

export type NpcAwareness = 'UNAWARE' | 'SUSPICIOUS' | 'ENGAGED';
export type NpcPosture = 'STANDING' | 'IN_COVER' | 'PRONE' | 'DISARMED' | 'GRAPPLED';
export type NpcMorale = 'STEADY' | 'SHAKEN' | 'PANICKED' | 'FLEEING';

export interface NpcMemoryFlags {
  hurtByPlayer: boolean;
  threatenedByPlayer: boolean;
  helpedByPlayer: boolean;
  spottedPlayer: boolean;
}

export type IntentBucket =
  | 'GRAPPLE_SHOVE'
  | 'ATTACK'
  | 'MANIPULATE'
  | 'MOVE'
  | 'SNEAK_POSITION'
  | 'SOCIAL'
  | 'USE_HEAL_RELOAD'
  | 'INSPECT_LISTEN';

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
  baseOddsMod?: number;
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

export interface CustomWorldRoomSpec {
  name: string;
  zoneType?: string;
  description: string;
  lighting: string;
  lightingLevel?: 'bright' | 'dim' | 'dark' | 'strobe';
  cover?: string[];
  hazard?: string;
  props?: string[];
}

export interface CustomWorldNpcSpec {
  name: string;
  role: string;
  combatRole?: NpcThreatTag;
  weapon: string;
  faction?: string;
  disposition?: 'allied' | 'neutral' | 'wary' | 'hostile';
  calmTell?: string;
  combatTell?: string;
  motive?: string;
  knownClues?: string[];
  avatarSeed?: string;
  roomName?: string;
}

export interface CustomWorldMonsterSpec {
  name: string;
  species: string;
  threat?: MonsterThreatLevel;
  traits: string[];
  attackStyle: string;
  weakness: string;
  habitat?: string;
  portraitStyle?: MonsterPortraitStyle;
  avatarSeed?: string;
}

export interface CustomWorldClockSpec {
  name: string;
  segments: number;
  consequence: string;
}

export interface WorldPreset {
  id: string;
  name: string;
  tagline?: string;
  era: string;
  tone: string;
  premise: string;
  resourceName?: string;
  currencyName: string;
  dangerLabel: string;
  isCustom?: boolean;
  factions: string[];
  accentHint: string;
  defaultGoals?: string[];
  startingGear?: string[];
  customClocks?: CustomWorldClockSpec[];
  customRooms?: CustomWorldRoomSpec[];
  customNpcs?: CustomWorldNpcSpec[];
  customMonsters?: CustomWorldMonsterSpec[];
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
  entityType?: EntityType;
  species?: string;
  threatTag: NpcThreatTag;
  threatLevel?: MonsterThreatLevel;
  faction: string;
  disposition: 'hostile' | 'wary' | 'neutral' | 'allied';
  status: 'ACTIVE' | 'UNCONSCIOUS' | 'DEAD' | 'FLED' | 'CAPTIVE';
  vitality: number;
  maxVitality: number;
  hp?: number; // 0-100 scale synced with 100 Vitality system
  maxHp?: number;
  awareness?: NpcAwareness;
  posture?: NpcPosture;
  morale?: NpcMorale;
  memory?: NpcMemoryFlags;
  gear: string;
  alive: boolean;
  calmTell: string;
  panicOrCombatTell: string;
  isKeyFigure?: boolean;
  motive?: string;
  knownClues?: string[];
  traits?: string[];
  attackStyle?: string;
  weakness?: string;
  avatarSeed?: string;
  portraitStyle?: MonsterPortraitStyle;
  encountered?: boolean;
  heardRumor?: boolean;
  lastKnownRoomName?: string;
  fledToRoomName?: string;
  discoveredFacts?: string[];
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
  objects?: RoomStatefulObject[];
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
  value: number; // percentage modifier on the d100 scale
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
  isPhysical?: boolean;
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

export interface EngineDirective {
  valid: boolean;
  blockReason?: string;
  actionType: ParsedIntentKind;
  verifiedItemUsed?: string;
  verifiedTarget?: {
    id: string;
    name: string;
    role: string;
    threatTag: NpcThreatTag;
    status: LocationNpc['status'];
    disposition: LocationNpc['disposition'];
  };
  verifiedExit?: {
    id: string;
    name: string;
    status: ExitStatus;
    requiresBreach: boolean;
  };
  skill: SkillKey;
  d100TargetChance: number;
  modifiers: ModifierChip[];
  scenePhysics: {
    lighting: string;
    lightingLevel: LocationNode['lightingLevel'];
    hasLightSource: boolean;
    cover: CoverPosture;
    noise: NoiseLevel;
    distance: EngagementDistance;
    hazard: string;
  };
  allowedStateDeltas: string[];
  narratorInstructions: string[];
}

export interface ParsedActionPlan {
  rawInput: string;
  normalizedAction: string;
  intent: ParsedIntentKind;
  intentBucket?: IntentBucket;
  skill: SkillKey;
  defaultSkill: SkillKey;
  requiresRoll: boolean;
  rejected: boolean;
  needsClarification?: boolean;
  rejectionReason?: string;
  tacticalBlock?: string;
  targetNpcId?: string;
  targetLocationId?: string;
  targetObjectId?: string;
  targetObjectName?: string;
  isLoud: boolean;
  isStunt: boolean;
  usesAmmo: boolean;
  usesSupplies: boolean;
  flawTriggered?: string;
  modifiers: ModifierChip[];
  targetNumber: number; // Universal d100 Roll-Under target % (5..95)
  oddsLabel: string;
  mathBreakdown?: string;
  riskSummary: string;
  stance?: ActionStance;
  isNaturalDialogue?: boolean;
  directive?: EngineDirective;
}

export interface TurnEventPacket {
  intentBucket: IntentBucket;
  approach: ActionStance;
  targetName?: string;
  targetObjectName?: string;
  playerActionSummary: string;
  physicalOutcome: string;
  stateChanges: string[];
  enemyCounterSummary?: string;
  enemyCounterSpokenLine?: string;
  enemyCounterActor?: {
    name: string;
    role: string;
    entityType?: EntityType;
    threatTag: NpcThreatTag;
    status: LocationNpc['status'];
    awareness?: NpcAwareness;
    posture?: NpcPosture;
    morale?: NpcMorale;
    gear?: string;
  };
  offscreenCue?: string;
  woundInflicted?: string;
  evidenceFound?: string;
}

export interface BrainTraceSummary {
  intent: IntentBucket;
  target: string;
  approach: ActionStance;
  effect: string;
  counter: string;
  details?: string[];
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
  intentBucket?: IntentBucket;
  approach?: ActionStance;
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
    awareness?: NpcAwareness;
    posture?: NpcPosture;
    morale?: NpcMorale;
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
  directive?: EngineDirective;
  eventPacket?: TurnEventPacket;
  brainTrace?: BrainTraceSummary;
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
  brainTrace?: BrainTraceSummary;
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
  taggedInventory?: InventoryItem[];
  lastTargetEntityId?: string;
  lastReferencedProp?: string;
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
  taggedInventory?: InventoryItem[];
  lastTargetEntityId?: string;
  lastReferencedProp?: string;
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
  | 'Qwen3-1.7B-q4f16_1-MLC'
  | 'onnx-community/Qwen2.5-0.5B-Instruct';

export interface AppSettings {
  id: 'singleton';
  palette: PaletteId;
  sfxEnabled: boolean;
  sfxVolume: number;
  pacing: PacingMode;
  diceMode: DiceMode;
  devilsBargainsEnabled: boolean;
  showBrainTrace?: boolean;
  instantRoll: boolean;
  localAiEnabled: boolean;
  localAiModel: LocalAiModelId;
  localAiStatus: 'not-downloaded' | 'downloading' | 'ready' | 'unsupported';
}
