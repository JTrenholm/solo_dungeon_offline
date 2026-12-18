/**
 * Pocket Grimoire v3 Simulation Core — Unified Genre-Agnostic Schema
 * Pure TypeScript deterministic data model supporting both short
 * Pressure-Cooker thrillers and multi-month Chronicle sagas.
 */

export type ScopeMode = 'PRESSURE_COOKER' | 'CHRONICLE';

export type ScaleTier = 'STREET' | 'CREW' | 'EMPIRE';

export type AffordanceTag =
  | 'pressurized'
  | 'flammable'
  | 'conductive'
  | 'ventable'
  | 'sealed'
  | 'dark'
  | 'fortified'
  | 'corruptible'
  | 'high_status'
  | 'public'
  | 'black_market'
  | 'supply_hub'
  | 'lethal'
  | 'leverage';

export interface SimNode {
  id: string;
  name: string;
  zone: string;
  description: string;
  connections: string[];
  controllerFactionId: string | null;
  security: number; // 0-100
  wealth: number; // 0-100
  tags: AffordanceTag[];
  hazard: string | null;
}

export interface SimFaction {
  id: string;
  name: string;
  ideology: string;
  tier: ScaleTier;
  resources: number; // 0-100+
  influence: number; // 0-100
  heat: number; // 0-100
  relations: Record<string, number>; // factionId -> -100..100
  activeAgenda: string;
  leaderId: string | null;
}

export interface ActorDrives {
  greed: number; // 0-100
  ambition: number; // 0-100
  fear: number; // 0-100
  loyalty: number; // 0-100
}

export type ActorStatus = 'FREE' | 'CAPTIVE' | 'HIDING' | 'DEAD';

export type EraPool =
  | 'modern'
  | 'fantasy'
  | 'scifi'
  | 'spy'
  | 'war'
  | 'steampunk'
  | 'arcane'
  | 'universal';

export type WorldTrackerKind =
  | 'VIAL'
  | 'ALIGNMENT_SCALE'
  | 'WANTED_STARS'
  | 'HEAT_LIGHTBAR'
  | 'CELL_BAR'
  | 'DOSSIER_COVER'
  | 'DOOMSDAY_CLOCK'
  | 'PRESSURE_GAUGE'
  | 'CASH_SPLIT';

export interface WorldTrackerDef {
  id: string;
  label: string;
  kind: WorldTrackerKind;
  min: number;
  max: number;
  initial: number;
  unit?: string;
  lowLabel?: string;
  highLabel?: string;
  accent: string;
  secondaryAccent?: string;
}

export interface NpcProfile {
  temperament: string;
  demeanor: string;
  sensoryTell: string;
  vulnerability: string;
  epithet: string | null;
}

export type ArchetypeId =
  | 'phantom'
  | 'enforcer'
  | 'broker'
  | 'specialist'
  | 'wildcard'
  | 'custom';

export interface ArchetypeSkin {
  title: string;
  subtitle: string;
  starterItemId: string;
}

export interface MadLibBackstory {
  originId: string;
  catalystId: string;
  ambitionId: string;
  burdenId: string;
  summary: string;
}

export interface CustomWorldConfig {
  baseBlueprintId: string;
  customTitle: string;
  enabledEraPools: EraPool[];
  scopeMode: ScopeMode;
  clockSpeed: 'SLOW' | 'NORMAL' | 'FAST';
  permadeathLegacy: boolean;
  renamedFactions?: Record<string, string>;
  renamedNodes?: Record<string, string>;
  pinnedNpcs?: Array<{ name: string; role: string; factionIndex: number }>;
}

export interface SimActor {
  id: string;
  name: string;
  role: string;
  factionId: string | null;
  locationId: string;
  alive: boolean;
  status: ActorStatus;
  drives: ActorDrives;
  tags: AffordanceTag[];
  want: string;
  secret: string | null;
  secrets: string[];
  leverage: string | null;
  grudges: Record<string, number>; // actorId -> intensity (1-100)
  activePlan: string[];
  bribedByFactionIds?: string[];
  looted?: boolean;
  profile?: NpcProfile;
}

export type AssetKind =
  | 'WEAPON'
  | 'KEY'
  | 'LEDGER'
  | 'DEED'
  | 'COMMODITY'
  | 'INTEL'
  | 'VEHICLE'
  | 'DISGUISE'
  | 'CONSUMABLE'
  | 'ARCANA';

export interface ItemDef {
  id: string;
  name: string;
  kind: SimAsset['kind'] | 'DISGUISE' | 'CONSUMABLE' | 'ARCANA';
  eraPools: EraPool[];
  worldAffinity: string[];
  legality: 'LEGAL' | 'RESTRICTED' | 'CONTRABAND';
  value: number;
  tags: AffordanceTag[];
  interactionNote: string;
  trackerEffect?: { trackerId: string; delta: number };
}

export interface SimAsset {
  id: string;
  name: string;
  kind: AssetKind;
  value: number;
  ownerActorId: string | null;
  locationId: string;
  tags: AffordanceTag[];
  originEventId: string | null;
  subjectActorId?: string | null;
  lastStolenTick?: number | null;
  itemDefId?: string;
  legality?: ItemDef['legality'];
  interactionNote?: string;
  trackerEffect?: { trackerId: string; delta: number };
}

export interface SimClock {
  id: string;
  name: string;
  current: number;
  max: number;
  consequence: string;
  active: boolean;
}

export type HistoryEventType =
  | 'CLAIM_TURF'
  | 'BETRAYAL'
  | 'ASSASSINATION'
  | 'HEIST'
  | 'BRIBE'
  | 'MUTINY_PLOT'
  | 'SHORTAGE'
  | 'ALLIANCE'
  | 'SEIZURE';

export interface HistoryEvent {
  id: string;
  tick: number;
  type: HistoryEventType;
  summary: string;
  actorIds: string[];
  factionIds: string[];
  locationId: string;
  spawnedArtifactId: string | null;
  witnessIds: string[];
}

export interface RumorPacket {
  id: string;
  eventId: string;
  text: string;
  knownByActorIds: string[];
  trueFact: boolean;
}

export interface NodeTemplate {
  id: string;
  name: string;
  zone: string;
  description: string;
  connections: string[];
  initialFactionId: string | null;
  security: number;
  wealth: number;
  tags: AffordanceTag[];
  hazard: string | null;
}

export interface FactionTemplate {
  id: string;
  name: string;
  ideology: string;
  tier: ScaleTier;
  resources: number;
  influence: number;
  heat: number;
  initialRelations: Record<string, number>;
  agendaPool: string[];
  leaderRole: string;
  memberRoles: string[];
  homeNodeId: string;
}

export interface AssetTemplate {
  id: string;
  name: string;
  kind: AssetKind;
  value: number;
  startingNodeId: string;
  preferredFactionId?: string | null;
  tags: AffordanceTag[];
}

export interface ClockTemplate {
  id: string;
  name: string;
  max: number;
  consequence: string;
}

export interface AffordanceRule {
  tag: AffordanceTag;
  actionBias: HistoryEventType;
  weightBonus: number;
  note: string;
}

export interface WorldCartridge {
  id: string;
  title: string;
  tagline: string;
  scopeMode: ScopeMode;
  startingTier: ScaleTier;
  tickUnitLabel: string;
  detentionNodeId: string;
  actorCountMin: number;
  actorCountMax: number;
  nodeTemplates: NodeTemplate[];
  factionTemplates: FactionTemplate[];
  rolePools: {
    unaffiliated: string[];
    wants: string[];
  };
  firstNames: string[];
  lastNames: string[];
  assetTemplates: AssetTemplate[];
  clockTemplates: ClockTemplate[];
  affordanceRules: AffordanceRule[];
  // V4 Living World Blueprint extensions (optional for legacy compatibility)
  genreTheme?: string;
  currencySymbol?: string;
  eraPools?: EraPool[];
  trackers?: WorldTrackerDef[];
  archetypeSkins?: Record<Exclude<ArchetypeId, 'custom'>, ArchetypeSkin>;
  pinnedNpcs?: Array<{ name: string; role: string; factionIndex: number }>;
  clockSpeed?: 'SLOW' | 'NORMAL' | 'FAST';
  permadeathLegacy?: boolean;
}

export interface AdvanceSimOptions {
  preSimMode?: boolean;
  cartridgeOverride?: WorldCartridge;
  clockSpeed?: 'SLOW' | 'NORMAL' | 'FAST';
}

export interface SimWorld {
  seed: string;
  cartridgeId: string;
  scopeMode: ScopeMode;
  tick: number;
  eraYearsElapsed: number;
  nodes: SimNode[];
  factions: SimFaction[];
  actors: SimActor[];
  assets: SimAsset[];
  clocks: SimClock[];
  history: HistoryEvent[];
  rumors: RumorPacket[];
}

// --- Unified Stimulus Brain & Attempt-Only Firewall Types ---

export type StimulusType =
  | 'STRIKE'
  | 'DELIVER_CLAIM'
  | 'COERCE'
  | 'OFFER_DEAL'
  | 'STEALTH_POSITION'
  | 'INSPECT'
  | 'MANIPULATE_ENV'
  | 'TRANSFER_ITEM'
  | 'TRAVERSE'
  | 'RECOVER_PREP';

export type FeasibilityStatus =
  | 'VALID'
  | 'NO_TARGET_PRESENT'
  | 'SELF_TARGETED'
  | 'MISSING_PROOF'
  | 'UNARMED_WARNING'
  | 'AMBIGUOUS_INTENT';

export interface BoundSlots {
  agent: 'PLAYER';
  targetKind: 'NONE' | 'SELF' | 'ACTOR' | 'EXIT' | 'ENV' | 'ASSET';
  targetActorId: string | null;
  subjectActorId: string | null;
  missingTargetLabel: string | null;
  exitId: string | null;
  assetId: string | null;
  proofAssetId: string | null;
  restraints: {
    holdFire: boolean;
    nonLethal: boolean;
    stealthy: boolean;
    stayInRoom: boolean;
    selfTalk?: boolean;
  };
}

export interface BrainFeedbackSample {
  id: string;
  skeleton: string;
  features: string[];
  predicted: StimulusType;
  confirmed: StimulusType;
  tier: 'GOLD' | 'SILVER';
  timestamp: number;
}

export interface BrainPackExport {
  format: 'pocket-grimoire-brain-pack';
  version: 1;
  exportedAt: string;
  sampleCount: number;
  samples: BrainFeedbackSample[];
  deltas: Record<string, Partial<Record<StimulusType, number>>>;
}

