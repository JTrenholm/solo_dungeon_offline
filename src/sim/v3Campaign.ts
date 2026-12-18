import { getWorldCartridge } from './cartridges';
import { advanceSimTicks, generateWorld } from './historySim';
import {
  compilePlayerAction,
  compilePlayerActionAsync,
  executeContract,
  type CompileActionOptions,
  type PreRollContract,
  type RollOutcomeTier,
  type SimSkill,
} from './actionCompiler';
import { extractBrainFeatures, recordBrainFeedback } from './stimulusBrain';
import type {
  HistoryEvent,
  ScaleTier,
  SimActor,
  SimAsset,
  SimNode,
  SimWorld,
  StimulusType,
} from './types';

export type V3Archetype = 'Infiltrator' | 'Bruiser' | 'Fixer' | 'Saboteur';

export interface V3Skills {
  force: number;
  stealth: number;
  tech: number;
  social: number;
  wits: number;
}

export interface V3ActiveSetup {
  label: string;
  bonus: number;
  targetActorId?: string | null;
}

export interface V3PlayerState {
  name: string;
  archetype: V3Archetype;
  vitality: number;
  maxVitality: number;
  credits: number;
  tier: ScaleTier;
  skills: V3Skills;
  currentNodeId: string;
  inventory: SimAsset[];
  knownRumorIds: string[];
  activeSetup: V3ActiveSetup | null;
  crewActorIds: string[];
  ownedNodeIds: string[];
  reputation: Record<string, number>;
  flippedLeaderIds: string[];
  lastCrewDispatchTurn: number;
}

export interface V3TurnEntry {
  id: string;
  turn: number;
  tick: number;
  nodeId: string;
  nodeName: string;
  kind: 'SCENE' | 'ACTION' | 'CREW_OP' | 'DECREE' | 'LEGACY' | 'SYSTEM';
  playerInput: string;
  primitive?: string;
  skill?: SimSkill;
  roll?: number;
  finalChance?: number;
  tier?: RollOutcomeTier;
  vitalityDelta?: number;
  creditsDelta?: number;
  mutations: string[];
  offscreenSummary?: string | null;
  timestamp: number;
}

export interface DeadLineageRecord {
  id: string;
  name: string;
  archetype: V3Archetype;
  diedAtTick: number;
  diedAtNodeId: string;
  diedAtNodeName: string;
  causeOfDeath: string;
  tierReached: ScaleTier;
  turnsSurvived: number;
  stashAssetId: string;
  stashAssetName: string;
  timeSkipHighlights: string[];
}

export interface V3CampaignState {
  version: 3;
  slotId: 1 | 2 | 3;
  world: SimWorld;
  status: 'ALIVE' | 'DEAD' | 'VICTORY';
  player: V3PlayerState;
  turn: number;
  log: V3TurnEntry[];
  deadLineage: DeadLineageRecord[];
  updatedAt: number;
}

export type CrewDispatchAction = 'SCOUT_ADJACENT' | 'STEAL_ASSET' | 'FORTIFY_NODE';

export type EmpireDecreeAction =
  | 'BLOCKADE_HUB'
  | 'SPONSOR_COUP'
  | 'BUY_OFF_SECURITY'
  | 'CLAIM_TERRITORY';

export interface CreateV3CampaignParams {
  slotId: 1 | 2 | 3;
  cartridgeId: string;
  playerName: string;
  archetype: V3Archetype;
  seed?: string;
  preSimTicks?: number;
}

export const V3_ARCHETYPES: Record<
  V3Archetype,
  {
    label: V3Archetype;
    tagline: string;
    startingCredits: number;
    skills: V3Skills;
  }
> = {
  Infiltrator: {
    label: 'Infiltrator',
    tagline: 'Silent approaches, lockpicks, unseen sightlines.',
    startingCredits: 90,
    skills: { force: 48, stealth: 74, tech: 58, social: 52, wits: 66 },
  },
  Bruiser: {
    label: 'Bruiser',
    tagline: 'Direct violence, intimidation, hard breach.',
    startingCredits: 80,
    skills: { force: 76, stealth: 46, tech: 50, social: 48, wits: 56 },
  },
  Fixer: {
    label: 'Fixer',
    tagline: 'Leverage, blackmail, faction brokering, dirty money.',
    startingCredits: 140,
    skills: { force: 44, stealth: 56, tech: 52, social: 76, wits: 70 },
  },
  Saboteur: {
    label: 'Saboteur',
    tagline: 'Environmental hazards, vents, blackouts, explosives.',
    startingCredits: 100,
    skills: { force: 54, stealth: 64, tech: 76, social: 46, wits: 62 },
  },
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function mapSimSkillToPlayerKey(skill: SimSkill): keyof V3Skills {
  switch (skill) {
    case 'Brawn':
    case 'Grit':
      return 'force';
    case 'Agility':
      return 'stealth';
    case 'Craft':
      return 'tech';
    case 'Nerve':
      return 'social';
    case 'Wits':
      return 'wits';
  }
}

function chooseStartingNode(world: SimWorld): SimNode {
  const cartridge = getWorldCartridge(world.cartridgeId);
  const preferred =
    world.nodes.find(
      (n) =>
        n.id !== cartridge.detentionNodeId &&
        (n.tags.includes('public') || n.tags.includes('black_market'))
    ) ??
    world.nodes.find((n) => n.id !== cartridge.detentionNodeId) ??
    world.nodes[0];
  return preferred;
}

function createInitialReputation(world: SimWorld): Record<string, number> {
  const rep: Record<string, number> = {};
  for (const fac of world.factions) {
    rep[fac.id] = 0;
  }
  return rep;
}

function pickInitialKnownRumors(world: SimWorld, startNodeId: string): string[] {
  const localIds = new Set(
    world.actors
      .filter((a) => a.alive && a.locationId === startNodeId)
      .map((a) => a.id)
  );
  const matching = world.rumors
    .filter((r) => r.knownByActorIds.some((id) => localIds.has(id)))
    .slice(-2)
    .map((r) => r.id);
  if (matching.length > 0) return matching;
  return world.rumors.slice(-1).map((r) => r.id);
}

function createStartingInventory(
  archetype: V3Archetype,
  startNodeId: string,
  suffix: string
): SimAsset[] {
  switch (archetype) {
    case 'Bruiser':
      return [
        {
          id: `starter_wpn_bruiser_${suffix}`,
          name: 'Heavy Boarding Carbine',
          kind: 'WEAPON',
          value: 45,
          ownerActorId: 'player',
          locationId: startNodeId,
          tags: ['lethal'],
          originEventId: null,
        },
      ];
    case 'Infiltrator':
      return [
        {
          id: `starter_wpn_infiltrator_${suffix}`,
          name: 'Suppressed Holdout Pistol',
          kind: 'WEAPON',
          value: 40,
          ownerActorId: 'player',
          locationId: startNodeId,
          tags: ['lethal'],
          originEventId: null,
        },
      ];
    case 'Fixer':
      return [
        {
          id: `starter_tool_fixer_${suffix}`,
          name: 'Encrypted Commlink Slate',
          kind: 'INTEL',
          value: 35,
          ownerActorId: 'player',
          locationId: startNodeId,
          tags: ['corruptible'],
          originEventId: null,
        },
      ];
    case 'Saboteur':
      return [
        {
          id: `starter_tool_saboteur_${suffix}`,
          name: 'Thermal Bypass Torch',
          kind: 'KEY',
          value: 40,
          ownerActorId: 'player',
          locationId: startNodeId,
          tags: ['flammable', 'conductive'],
          originEventId: null,
        },
      ];
  }
}

/**
 * Generates a fresh playable v3 campaign backed by a 50-tick pre-simulated SimWorld.
 */
export function createV3Campaign(params: CreateV3CampaignParams): V3CampaignState {
  const seed =
    params.seed && params.seed.trim().length > 0
      ? params.seed.trim()
      : `${params.cartridgeId.slice(0, 6)}-${Math.floor(1000 + Math.random() * 9000)}`;
  const preSimTicks = params.preSimTicks ?? 50;
  const world = generateWorld(params.cartridgeId, seed, preSimTicks);
  const cartridge = getWorldCartridge(world.cartridgeId);
  const startNode = chooseStartingNode(world);
  const preset = V3_ARCHETYPES[params.archetype];
  const cleanName = params.playerName.trim() || 'Vex Calder';
  const knownRumorIds = pickInitialKnownRumors(world, startNode.id);

  const localActors = world.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === startNode.id
  );
  const tickUnitPlural =
    world.tick === 1 || cartridge.tickUnitLabel.endsWith('s')
      ? cartridge.tickUnitLabel
      : `${cartridge.tickUnitLabel}s`;
  const openingMutations: string[] = [
    `${world.tick} ${tickUnitPlural} of faction maneuvering have reshaped ${cartridge.title}.`,
    `You step into ${startNode.name} (${startNode.zone}). ${startNode.description}`,
  ];
  if (localActors.length > 0) {
    openingMutations.push(
      `Present here: ${localActors.map((a) => `${a.name} (${a.role})`).join(', ')}.`
    );
  }
  if (knownRumorIds.length > 0) {
    const rum = world.rumors.find((r) => r.id === knownRumorIds[0]);
    if (rum) openingMutations.push(`Word on the floor: "${rum.text}"`);
  }

  const now = Date.now();
  return {
    version: 3,
    slotId: params.slotId,
    world,
    status: 'ALIVE',
    player: {
      name: cleanName,
      archetype: params.archetype,
      vitality: 100,
      maxVitality: 100,
      credits: preset.startingCredits,
      tier: 'STREET',
      skills: { ...preset.skills },
      currentNodeId: startNode.id,
      inventory: createStartingInventory(params.archetype, startNode.id, `${now}`),
      knownRumorIds,
      activeSetup: null,
      crewActorIds: [],
      ownedNodeIds: [],
      reputation: createInitialReputation(world),
      flippedLeaderIds: [],
      lastCrewDispatchTurn: -1,
    },
    turn: 1,
    log: [
      {
        id: `v3-open-${now}`,
        turn: 1,
        tick: world.tick,
        nodeId: startNode.id,
        nodeName: startNode.name,
        kind: 'SCENE',
        playerInput: 'Arrival',
        mutations: openingMutations,
        offscreenSummary: world.history[world.history.length - 1]?.summary ?? null,
        timestamp: now,
      },
    ],
    deadLineage: [],
    updatedAt: now,
  };
}

/**
 * Evaluates Zoom Tier progression:
 * STREET -> CREW (1+ crew OR 1+ owned node)
 * CREW -> EMPIRE (3+ owned nodes OR flipped/controlled Faction Leader OR 500+ credits with 2+ leverage clues)
 */
export function evaluateZoomTier(campaign: V3CampaignState): ScaleTier {
  const { player, world } = campaign;
  const activeCrew = player.crewActorIds.filter((id) => {
    const actor = world.actors.find((a) => a.id === id);
    return actor && actor.alive && actor.status !== 'DEAD';
  });

  const factionLeaderIds = new Set(
    world.factions.map((f) => f.leaderId).filter((id): id is string => Boolean(id))
  );
  const controlsFactionLeader =
    player.flippedLeaderIds.length > 0 ||
    activeCrew.some((id) => factionLeaderIds.has(id));

  const leverageClueCount =
    player.inventory.filter(
      (as) =>
        as.tags.includes('leverage') ||
        as.kind === 'LEDGER' ||
        as.kind === 'INTEL' ||
        as.originEventId !== null
    ).length;

  const empireQualified =
    player.ownedNodeIds.length >= 3 ||
    controlsFactionLeader ||
    (player.credits >= 500 && leverageClueCount >= 2);

  if (empireQualified || player.tier === 'EMPIRE') {
    return 'EMPIRE';
  }

  const crewQualified = activeCrew.length >= 1 || player.ownedNodeIds.length >= 1;
  if (crewQualified || player.tier === 'CREW') {
    return 'CREW';
  }

  return 'STREET';
}

function applyPlayerSkillToContract(
  contract: PreRollContract,
  player: V3PlayerState
): PreRollContract {
  if (
    contract.feasibility === 'SELF_TARGETED' ||
    contract.feasibility === 'AMBIGUOUS_INTENT'
  ) {
    return contract;
  }
  const skillKey = mapSimSkillToPlayerKey(contract.skill);
  const skillValue = clamp(player.skills[skillKey], 15, 90);
  const totalDelta = contract.modifiers.reduce((sum, m) => sum + m.delta, 0);
  const finalChance = clamp(skillValue + totalDelta, 10, 95);
  return {
    ...contract,
    baseChance: skillValue,
    finalChance,
  };
}

function buildCompileOptions(
  campaign: V3CampaignState,
  extra?: CompileActionOptions
): CompileActionOptions {
  return {
    ...extra,
    knownRumorIds: campaign.player.knownRumorIds,
    crewActorIds: campaign.player.crewActorIds,
    playerVitality: campaign.player.vitality,
    playerMaxVitality: campaign.player.maxVitality,
    tacticalAdvantage: campaign.player.activeSetup
      ? {
          label: campaign.player.activeSetup.label,
          delta: campaign.player.activeSetup.bonus,
          targetActorId: campaign.player.activeSetup.targetActorId ?? null,
        }
      : null,
  };
}

export function compileV3Action(
  campaign: V3CampaignState,
  input: string,
  extra?: CompileActionOptions
): PreRollContract {
  const raw = compilePlayerAction(
    input,
    campaign.world,
    campaign.player.currentNodeId,
    campaign.player.inventory,
    buildCompileOptions(campaign, extra)
  );
  return applyPlayerSkillToContract(raw, campaign.player);
}

export async function compileV3ActionAsync(
  campaign: V3CampaignState,
  input: string,
  extra?: CompileActionOptions
): Promise<PreRollContract> {
  const raw = await compilePlayerActionAsync(
    input,
    campaign.world,
    campaign.player.currentNodeId,
    campaign.player.inventory,
    buildCompileOptions(campaign, extra)
  );
  return applyPlayerSkillToContract(raw, campaign.player);
}

function discoverRumorsAtNode(
  world: SimWorld,
  nodeId: string,
  existingKnownIds: string[],
  maxNew: number
): { nextKnownIds: string[]; discoveredTexts: string[] } {
  const known = new Set(existingKnownIds);
  const localActors = new Set(
    world.actors
      .filter((a) => a.alive && a.locationId === nodeId)
      .map((a) => a.id)
  );

  const candidates = [
    ...world.rumors.filter(
      (r) => !known.has(r.id) && r.knownByActorIds.some((id) => localActors.has(id))
    ),
    ...world.rumors.filter((r) => !known.has(r.id)),
  ];

  const discoveredTexts: string[] = [];
  for (const rum of candidates) {
    if (discoveredTexts.length >= maxNew) break;
    if (known.has(rum.id)) continue;
    known.add(rum.id);
    discoveredTexts.push(rum.text);
  }

  return {
    nextKnownIds: Array.from(known),
    discoveredTexts,
  };
}

function triggerPermadeathLegacy(
  campaign: V3CampaignState,
  world: SimWorld,
  player: V3PlayerState,
  causeOfDeath: string,
  currentTurn: number,
  extraMutations: string[]
): {
  world: SimWorld;
  player: V3PlayerState;
  lineageRecord: DeadLineageRecord;
  deathMutations: string[];
} {
  const deathNode =
    world.nodes.find((n) => n.id === player.currentNodeId) ?? world.nodes[0];
  const stashId = `asset_stash_${world.tick}_${campaign.deadLineage.length + 1}`;
  const stashName = `${player.name}'s Stash`;
  const carriedValue = player.inventory.reduce((s, a) => s + a.value, 0);
  const stashValue = Math.max(85, carriedValue + Math.round(player.credits * 0.75));
  const inheritedTags = Array.from(
    new Set(player.inventory.flatMap((a) => a.tags))
  );
  if (!inheritedTags.includes('leverage')) {
    inheritedTags.push('leverage');
  }

  // 1. Drop player inventory as a real SimAsset in currentNodeId
  const stashAsset: SimAsset = {
    id: stashId,
    name: stashName,
    kind: 'COMMODITY',
    value: stashValue,
    ownerActorId: null,
    locationId: deathNode.id,
    tags: inheritedTags.slice(0, 4),
    originEventId: `ev_death_${world.tick}`,
    subjectActorId: null,
    lastStolenTick: null,
  };
  world.assets.push(stashAsset);

  // 2. Transfer ownedNodeIds to strongest opposing faction
  const deathMutations: string[] = [...extraMutations];
  deathMutations.push(`FATAL: ${player.name} fell in ${deathNode.name} (${causeOfDeath}).`);
  deathMutations.push(`Dropped ${stashName} (value ${stashValue}) in ${deathNode.name}.`);

  const opposingFaction =
    [...world.factions].sort((a, b) => {
      const repA = player.reputation[a.id] ?? 0;
      const repB = player.reputation[b.id] ?? 0;
      if (repA !== repB) return repA - repB;
      return b.influence - a.influence;
    })[0] ?? null;

  if (player.ownedNodeIds.length > 0 && opposingFaction) {
    const lostNames: string[] = [];
    for (const nodeId of player.ownedNodeIds) {
      const node = world.nodes.find((n) => n.id === nodeId);
      if (node) {
        node.controllerFactionId = opposingFaction.id;
        node.security = clamp(node.security + 15, 30, 92);
        lostNames.push(node.name);
      }
    }
    if (lostNames.length > 0) {
      deathMutations.push(
        `${opposingFaction.name} seized ${player.name}'s territory: ${lostNames.join(', ')}.`
      );
    }
  }

  // 3. Log a real HistoryEvent + localized RumorPacket
  const witnesses = world.actors
    .filter((a) => a.alive && a.locationId === deathNode.id)
    .map((a) => a.id);
  const adjacentSet = new Set(deathNode.connections);
  const rumorRecipients = world.actors
    .filter(
      (a) =>
        a.alive &&
        (a.locationId === deathNode.id || adjacentSet.has(a.locationId))
    )
    .map((a) => a.id);

  const deathEvent: HistoryEvent = {
    id: `ev_death_${world.tick}_${world.history.length + 1}`,
    tick: world.tick,
    type: 'ASSASSINATION',
    summary: `${player.name} (${player.archetype}) was killed in ${deathNode.name} — ${stashName} lies waiting in the wreckage.`,
    actorIds: witnesses.slice(0, 2),
    factionIds: opposingFaction ? [opposingFaction.id] : [],
    locationId: deathNode.id,
    spawnedArtifactId: stashAsset.id,
    witnessIds: witnesses,
  };
  world.history.push(deathEvent);

  world.rumors.push({
    id: `rum_death_${world.tick}_${world.rumors.length + 1}`,
    eventId: deathEvent.id,
    text: `${player.name} died in ${deathNode.name}; their stash is still sitting there if anyone dares claim it.`,
    knownByActorIds: rumorRecipients,
    trueFact: true,
  });

  // 4. Run 15-tick Legacy Time-Skip!
  const beforeLen = world.history.length;
  const yearsSkip = world.scopeMode === 'CHRONICLE' ? 5 : 0;
  const postSkipWorld = advanceSimTicks(world, 15, yearsSkip, { preSimMode: false });
  const skipEvents = postSkipWorld.history.slice(beforeLen);
  const timeSkipHighlights = skipEvents.slice(-5).map((e) => e.summary);

  deathMutations.push(
    `15-tick Legacy Time-Skip elapsed${yearsSkip > 0 ? ` (+${yearsSkip} years)` : ''}: ${skipEvents.length} faction events reshaped the board.`
  );

  const lineageRecord: DeadLineageRecord = {
    id: `dead_${world.tick}_${campaign.deadLineage.length + 1}`,
    name: player.name,
    archetype: player.archetype,
    diedAtTick: world.tick,
    diedAtNodeId: deathNode.id,
    diedAtNodeName: deathNode.name,
    causeOfDeath,
    tierReached: player.tier,
    turnsSurvived: currentTurn,
    stashAssetId: stashAsset.id,
    stashAssetName: stashName,
    timeSkipHighlights,
  };

  return {
    world: postSkipWorld,
    player: {
      ...player,
      vitality: 0,
      inventory: [],
      ownedNodeIds: [],
      activeSetup: null,
    },
    lineageRecord,
    deathMutations,
  };
}

/**
 * Resolves a compiled PreRollContract with a d100 roll inside a live v3 Campaign:
 * - Applies contract world mutations + 1 autonomous tick
 * - Updates inventory, credits, known rumors, crew recruits, territory ownership, Zoom Tier
 * - Applies combat/fail-forward Vitality damage and triggers True Permadeath Legacy if VIT <= 0
 */
export function resolveV3Turn(
  campaign: V3CampaignState,
  contract: PreRollContract,
  roll: number,
  rawPlayerInput: string
): V3CampaignState {
  if (campaign.status === 'DEAD') return campaign;

  const targetWasCaptive = Boolean(
    contract.targetActorId &&
      campaign.world.actors.find((a) => a.id === contract.targetActorId)?.status === 'CAPTIVE'
  );

  const exec = executeContract(
    campaign.world,
    contract,
    roll,
    campaign.player.currentNodeId
  );

  let nextWorld = exec.world;
  const nextTurn = campaign.turn + 1;
  const nextPlayer: V3PlayerState = {
    ...campaign.player,
    skills: { ...campaign.player.skills },
    inventory: campaign.player.inventory.map((a) => ({ ...a, tags: [...a.tags] })),
    knownRumorIds: [...campaign.player.knownRumorIds],
    crewActorIds: [...campaign.player.crewActorIds],
    ownedNodeIds: [...campaign.player.ownedNodeIds],
    reputation: { ...campaign.player.reputation },
    flippedLeaderIds: [...campaign.player.flippedLeaderIds],
    currentNodeId: exec.nextPlayerNodeId,
  };

  const mutations: string[] = [...exec.playerMutations];
  let vitalityDelta = 0;
  let creditsDelta = 0;

  // Consume prior activeSetup unless this turn was a new STEALTH_SETUP
  if (contract.primitive === 'STEALTH_SETUP' && contract.feasibility !== 'NO_TARGET_PRESENT') {
    if (exec.tacticalAdvantageGranted) {
      nextPlayer.activeSetup = {
        label: exec.tacticalAdvantageGranted.label,
        bonus: exec.tacticalAdvantageGranted.delta,
        targetActorId: exec.tacticalAdvantageGranted.targetActorId,
      };
    } else {
      nextPlayer.activeSetup = null;
    }
  } else {
    nextPlayer.activeSetup = null;
  }

  // Acquire looted/surrendered asset into player inventory (remove from world floor to avoid duplication)
  if (exec.acquiredAsset) {
    const alreadyOwned = nextPlayer.inventory.some((a) => a.id === exec.acquiredAsset!.id);
    if (!alreadyOwned) {
      nextPlayer.inventory.push({
        ...exec.acquiredAsset,
        ownerActorId: 'player',
        locationId: nextPlayer.currentNodeId,
      });
      nextWorld.assets = nextWorld.assets.filter((a) => a.id !== exec.acquiredAsset!.id);
    }
  }

  // Remove fenced asset from player inventory if sold in black_market / supply_hub
  if (exec.fencedAssetId) {
    nextPlayer.inventory = nextPlayer.inventory.filter((a) => a.id !== exec.fencedAssetId);
  }

  // Conservation of Economy: ONLY real looted/skimmed/fenced/verified-extorted credits enter circulation!
  if (exec.lootedCredits && exec.lootedCredits > 0) {
    creditsDelta += exec.lootedCredits;
  }

  // Apply concrete campaign progression rewards on success
  const targetActor = contract.targetActorId
    ? nextWorld.actors.find((a) => a.id === contract.targetActorId) ?? null
    : null;
  const activeNode =
    nextWorld.nodes.find((n) => n.id === nextPlayer.currentNodeId) ?? nextWorld.nodes[0];

  // Independent NPC Reaction backfire reputation penalty
  if (exec.npcReaction === 'BACKFIRE' && targetActor?.factionId) {
    nextPlayer.reputation[targetActor.factionId] = clamp(
      (nextPlayer.reputation[targetActor.factionId] ?? 0) - 12,
      -100,
      100
    );
  }

  if (
    exec.succeeded &&
    contract.feasibility !== 'SELF_TARGETED' &&
    contract.feasibility !== 'AMBIGUOUS_INTENT'
  ) {
    if (contract.stimulus === 'RECOVER_PREP') {
      const missingVit = Math.max(0, nextPlayer.maxVitality - nextPlayer.vitality);
      const actualHeal = Math.min(missingVit, exec.tier === 'CRITICAL_HIT' ? 25 : 16);
      if (actualHeal > 0) {
        vitalityDelta += actualHeal;
        mutations.push(`Recovered +${actualHeal} VIT.`);
      } else {
        mutations.push('Already at full Vitality — braced and steadied gear instead of healing.');
      }
    } else {
      switch (contract.primitive) {
        case 'INVESTIGATE_INTEL': {
          const { nextKnownIds, discoveredTexts } = discoverRumorsAtNode(
            nextWorld,
            activeNode.id,
            nextPlayer.knownRumorIds,
            exec.tier === 'CRITICAL_HIT' ? 2 : 1
          );
          nextPlayer.knownRumorIds = nextKnownIds;
          if (discoveredTexts.length > 0) {
            mutations.push(`Intel logged: "${discoveredTexts[0]}"`);
          }
          break;
        }

        case 'SOCIAL_PERSUADE': {
          if (contract.stimulus === 'DELIVER_CLAIM') {
            // DELIVER_CLAIM handled by Independent NPC Reaction Engine — never auto-recruits or awards magic cash
            break;
          }
          if (targetActor) {
            if (targetActor.factionId) {
              nextPlayer.reputation[targetActor.factionId] = clamp(
                (nextPlayer.reputation[targetActor.factionId] ?? 0) + 12,
                -100,
                100
              );
            }
            const { nextKnownIds, discoveredTexts } = discoverRumorsAtNode(
              nextWorld,
              activeNode.id,
              nextPlayer.knownRumorIds,
              1
            );
            nextPlayer.knownRumorIds = nextKnownIds;
            if (discoveredTexts.length > 0) {
              mutations.push(`Shared rumor: "${discoveredTexts[0]}"`);
            }
            const rep = targetActor.factionId
              ? nextPlayer.reputation[targetActor.factionId] ?? 0
              : 0;
            if (
              targetActor.alive &&
              !nextPlayer.crewActorIds.includes(targetActor.id) &&
              (exec.tier === 'CRITICAL_HIT' ||
                targetActor.drives.loyalty <= 55 ||
                rep >= 12)
            ) {
              nextPlayer.crewActorIds.push(targetActor.id);
              mutations.push(`${targetActor.name} agreed to run with your Crew!`);
              const fac = targetActor.factionId
                ? nextWorld.factions.find((f) => f.id === targetActor.factionId)
                : null;
              if (
                fac?.leaderId === targetActor.id &&
                !nextPlayer.flippedLeaderIds.includes(targetActor.id)
              ) {
                nextPlayer.flippedLeaderIds.push(targetActor.id);
                mutations.push(
                  `Major Coup: Faction leader ${targetActor.name} is now aligned with you!`
                );
              }
            }
          }
          break;
        }

        case 'LEVERAGE_BLACKMAIL': {
          if (
            targetActor &&
            targetActor.alive &&
            contract.feasibility !== 'MISSING_PROOF'
          ) {
            if (!nextPlayer.crewActorIds.includes(targetActor.id)) {
              nextPlayer.crewActorIds.push(targetActor.id);
              mutations.push(
                `${targetActor.name} is compromised and forced to serve as an asset in your Crew.`
              );
            }
            const fac = targetActor.factionId
              ? nextWorld.factions.find((f) => f.id === targetActor.factionId)
              : null;
            if (
              fac?.leaderId === targetActor.id &&
              !nextPlayer.flippedLeaderIds.includes(targetActor.id)
            ) {
              nextPlayer.flippedLeaderIds.push(targetActor.id);
              mutations.push(`Faction Leader ${targetActor.name} flipped under blackmail!`);
            }
          }
          break;
        }

        case 'SABOTAGE_ENVIRONMENT': {
          // Sabotage disrupts security and hazards only — never grants free territory ownership
          break;
        }

        case 'FORCE_COMBAT': {
          if (targetActor?.factionId) {
            nextPlayer.reputation[targetActor.factionId] = clamp(
              (nextPlayer.reputation[targetActor.factionId] ?? 0) - 20,
              -100,
              100
            );
          }
          break;
        }

        case 'MOVE_TRAVERSE': {
          if (activeNode.tags.includes('public') || activeNode.tags.includes('black_market')) {
            const { nextKnownIds } = discoverRumorsAtNode(
              nextWorld,
              activeNode.id,
              nextPlayer.knownRumorIds,
              1
            );
            nextPlayer.knownRumorIds = nextKnownIds;
          }
          break;
        }

        default:
          break;
      }
    }
  }

  // Combat, Self-Harm, Wounds & Severe Fail-Forward Vitality Damage
  let causeOfDeath = 'Fatal trauma in the field';
  const hadLiveOpposition =
    (exec.presentActorsCount ?? 0) > 0 &&
    contract.feasibility !== 'NO_TARGET_PRESENT' &&
    contract.feasibility !== 'SELF_TARGETED' &&
    contract.feasibility !== 'AMBIGUOUS_INTENT';

  if (contract.feasibility === 'AMBIGUOUS_INTENT') {
    // Pure flavor / ambiguous beat deals zero vitality damage
  } else if (contract.feasibility === 'SELF_TARGETED') {
    const selfDmg = exec.roll <= 15 ? 60 : exec.roll <= 50 ? 45 : 35;
    vitalityDelta = -selfDmg;
    causeOfDeath = `Self-inflicted fatal trauma in ${activeNode.name}`;
    mutations.push(`Self-Inflicted Trauma (-${selfDmg} VIT): no enemy harmed, no progress gained.`);
  } else if (contract.primitive === 'FORCE_COMBAT' && hadLiveOpposition && !targetWasCaptive) {
    if (exec.tier === 'CRITICAL_FAIL') {
      vitalityDelta = -35;
      causeOfDeath = `Cut down in ${activeNode.name} during a botched firefight`;
      mutations.push(`Severe Wound (-35 VIT): counter-fire tore through your guard.`);
    } else if (exec.tier === 'MISS') {
      vitalityDelta = -22;
      causeOfDeath = `Overwhelmed in combat inside ${activeNode.name}`;
      mutations.push(`Combat Wound (-22 VIT): hostile return fire hit hard.`);
    } else if (exec.tier === 'MIXED') {
      vitalityDelta = -15;
      causeOfDeath = `Bled out from a brutal exchange in ${activeNode.name}`;
      mutations.push(`Graze Wound (-15 VIT): you traded blows getting the job done.`);
    }
  } else if (contract.hostile && contract.feasibility !== 'NO_TARGET_PRESENT') {
    if (exec.tier === 'CRITICAL_FAIL') {
      vitalityDelta = -28;
      causeOfDeath = `Caught in a sabotage backfire inside ${activeNode.name}`;
      mutations.push(`Hazard Backfire (-28 VIT): debris and shock tore across ${activeNode.name}.`);
    } else if (exec.tier === 'MISS') {
      vitalityDelta = -16;
      causeOfDeath = `Injured during failed sabotage in ${activeNode.name}`;
      mutations.push(`Backlash Wound (-16 VIT): containment surge clipped you.`);
    }
  } else if (exec.tier === 'CRITICAL_FAIL' && hadLiveOpposition) {
    vitalityDelta = -18;
    causeOfDeath = `Ambushed by security forces in ${activeNode.name}`;
    mutations.push(`Patrol Ambush (-18 VIT): security response caught you exposed.`);
  } else if (exec.tier === 'MISS' && activeNode.hazard) {
    vitalityDelta = -15;
    causeOfDeath = `Succumbed to live hazard in ${activeNode.name}`;
    mutations.push(`Hazard Injury (-15 VIT): ${activeNode.hazard}.`);
  }

  // Silent SILVER feedback for accepted medium-confidence predictions (0.45..0.75)
  if (
    contract.anonymizedSkeleton &&
    contract.stimulus &&
    contract.confidence >= 0.45 &&
    contract.confidence <= 0.75
  ) {
    void recordBrainFeedback({
      id: `silver_${nextTurn}_${Date.now()}`,
      skeleton: contract.anonymizedSkeleton,
      features: extractBrainFeatures(contract.anonymizedSkeleton, []),
      predicted: contract.stimulus,
      confirmed: contract.stimulus,
      tier: 'SILVER',
      timestamp: Date.now(),
    });
  }

  nextPlayer.credits = Math.max(0, nextPlayer.credits + creditsDelta);
  nextPlayer.vitality = clamp(nextPlayer.vitality + vitalityDelta, 0, nextPlayer.maxVitality);

  // Check Zoom Tier promotion before death check so epitaph records highest tier reached
  const preDeathState: V3CampaignState = {
    ...campaign,
    world: nextWorld,
    player: nextPlayer,
    turn: nextTurn,
  };
  const promotedTier = evaluateZoomTier(preDeathState);
  if (promotedTier !== nextPlayer.tier) {
    nextPlayer.tier = promotedTier;
    mutations.push(
      promotedTier === 'EMPIRE'
        ? `ZOOM TIER UNLOCKED -> EMPIRE! Faction Decrees are now available in Gear & Ops.`
        : `ZOOM TIER UNLOCKED -> CREW! Once-per-turn Crew Dispatches are now available.`
    );
  }

  const now = Date.now();
  let nextStatus: 'ALIVE' | 'DEAD' | 'VICTORY' = campaign.status;
  let nextDeadLineage = [...campaign.deadLineage];
  let finalMutations = mutations;

  // TRUE PERMADEATH LEGACY
  if (nextPlayer.vitality <= 0) {
    nextStatus = 'DEAD';
    const legacy = triggerPermadeathLegacy(
      campaign,
      nextWorld,
      nextPlayer,
      causeOfDeath,
      nextTurn,
      mutations
    );
    nextWorld = legacy.world;
    Object.assign(nextPlayer, legacy.player);
    nextDeadLineage = [...nextDeadLineage, legacy.lineageRecord];
    finalMutations = legacy.deathMutations;
  }

  const entry: V3TurnEntry = {
    id: `v3-t-${nextTurn}-${now}`,
    turn: nextTurn,
    tick: nextWorld.tick,
    nodeId: activeNode.id,
    nodeName: activeNode.name,
    kind: nextStatus === 'DEAD' ? 'LEGACY' : 'ACTION',
    playerInput: rawPlayerInput,
    primitive: contract.primitive,
    skill: contract.skill,
    roll: exec.roll,
    finalChance: exec.finalChance,
    tier: exec.tier,
    vitalityDelta: vitalityDelta !== 0 ? vitalityDelta : undefined,
    creditsDelta: creditsDelta !== 0 ? creditsDelta : undefined,
    mutations: finalMutations,
    offscreenSummary: exec.offscreenEvent?.summary ?? null,
    timestamp: now,
  };

  return {
    ...campaign,
    world: nextWorld,
    status: nextStatus,
    player: nextPlayer,
    turn: nextTurn,
    log: [...campaign.log, entry].slice(-80),
    deadLineage: nextDeadLineage,
    updatedAt: now,
  };
}

/**
 * 1-tap pickup of an unowned floor asset (including a dead predecessor's Legacy Stash).
 */
export function pickupFloorAsset(
  campaign: V3CampaignState,
  assetId: string
): V3CampaignState {
  if (campaign.status === 'DEAD') return campaign;
  const asset = campaign.world.assets.find(
    (a) =>
      a.id === assetId &&
      a.locationId === campaign.player.currentNodeId &&
      a.ownerActorId === null
  );
  if (!asset) return campaign;

  const nextWorld: SimWorld = {
    ...campaign.world,
    assets: campaign.world.assets.filter((a) => a.id !== assetId),
  };

  const isLegacyStash = asset.name.endsWith("'s Stash");
  const bonusCredits = isLegacyStash ? Math.round(asset.value * 0.5) : 0;

  const nextPlayer: V3PlayerState = {
    ...campaign.player,
    credits: campaign.player.credits + bonusCredits,
    inventory: [
      ...campaign.player.inventory,
      { ...asset, ownerActorId: 'player', locationId: campaign.player.currentNodeId },
    ],
  };

  const nodeName =
    nextWorld.nodes.find((n) => n.id === nextPlayer.currentNodeId)?.name ??
    nextPlayer.currentNodeId;
  const now = Date.now();
  const nextCamp: V3CampaignState = {
    ...campaign,
    world: nextWorld,
    player: nextPlayer,
    log: [
      ...campaign.log,
      {
        id: `v3-pick-${now}`,
        turn: campaign.turn,
        tick: nextWorld.tick,
        nodeId: nextPlayer.currentNodeId,
        nodeName,
        kind: 'SYSTEM' as const,
        playerInput: `Claim ${asset.name}`,
        creditsDelta: bonusCredits > 0 ? bonusCredits : undefined,
        mutations: [
          `Secured ${asset.name} from ${nodeName}.${
            bonusCredits > 0 ? ` Recovered +${bonusCredits} credits from the legacy cache.` : ''
          }`,
        ],
        timestamp: now,
      },
    ].slice(-80),
    updatedAt: now,
  };

  const promoted = evaluateZoomTier(nextCamp);
  if (promoted !== nextCamp.player.tier) {
    nextCamp.player = { ...nextCamp.player, tier: promoted };
  }
  return nextCamp;
}

/**
 * CREW TIER+: Once-per-turn Crew Dispatch (Scout Adjacent Node, Steal/Acquire Asset, Fortify Owned Node).
 */
export function runCrewDispatch(
  campaign: V3CampaignState,
  action: CrewDispatchAction,
  crewActorId: string,
  targetNodeId?: string
): V3CampaignState {
  if (campaign.status !== 'ALIVE') return campaign;
  if (campaign.player.tier === 'STREET') return campaign;
  if (campaign.player.lastCrewDispatchTurn === campaign.turn) return campaign;

  const currentNode =
    campaign.world.nodes.find((n) => n.id === campaign.player.currentNodeId) ??
    campaign.world.nodes[0];
  const crewActor = campaign.world.actors.find(
    (a) =>
      a.id === crewActorId &&
      campaign.player.crewActorIds.includes(a.id) &&
      a.alive &&
      a.status !== 'DEAD'
  );
  const operativeLabel = crewActor ? crewActor.name : 'Field Operative';

  const clonedWorld: SimWorld = {
    ...campaign.world,
    nodes: campaign.world.nodes.map((n) => ({
      ...n,
      connections: [...n.connections],
      tags: [...n.tags],
    })),
    factions: campaign.world.factions.map((f) => ({ ...f, relations: { ...f.relations } })),
    actors: campaign.world.actors.map((a) => ({
      ...a,
      drives: { ...a.drives },
      tags: [...a.tags],
      secrets: [...(a.secrets ?? [])],
      grudges: { ...a.grudges },
      activePlan: [...a.activePlan],
    })),
    assets: campaign.world.assets.map((as) => ({ ...as, tags: [...as.tags] })),
    clocks: campaign.world.clocks.map((c) => ({ ...c })),
    history: [...campaign.world.history],
    rumors: [...campaign.world.rumors],
  };

  const nextPlayer: V3PlayerState = {
    ...campaign.player,
    inventory: [...campaign.player.inventory],
    knownRumorIds: [...campaign.player.knownRumorIds],
    ownedNodeIds: [...campaign.player.ownedNodeIds],
    lastCrewDispatchTurn: campaign.turn,
  };

  const mutations: string[] = [];
  let creditsDelta = 0;

  if (action === 'SCOUT_ADJACENT') {
    const destId = targetNodeId ?? currentNode.connections[0] ?? currentNode.id;
    const destNode = clonedWorld.nodes.find((n) => n.id === destId) ?? currentNode;
    destNode.security = clamp(destNode.security - 8, 10, 95);
    if (crewActor) {
      const mutableCrew = clonedWorld.actors.find((a) => a.id === crewActor.id);
      if (mutableCrew) mutableCrew.locationId = destNode.id;
    }
    const { nextKnownIds, discoveredTexts } = discoverRumorsAtNode(
      clonedWorld,
      destNode.id,
      nextPlayer.knownRumorIds,
      2
    );
    nextPlayer.knownRumorIds = nextKnownIds;
    mutations.push(
      `Crew Dispatch (${operativeLabel}): Scouted ${destNode.name}, mapped blind spots (-8 security).`
    );
    if (discoveredTexts.length > 0) {
      mutations.push(`Intel recovered: "${discoveredTexts[0]}"`);
    }
  } else if (action === 'STEAL_ASSET') {
    const searchNodes = new Set([currentNode.id, ...currentNode.connections]);
    const targetId = targetNodeId && searchNodes.has(targetNodeId) ? targetNodeId : null;
    const stealable =
      clonedWorld.assets.find(
        (as) => (targetId ? as.locationId === targetId : searchNodes.has(as.locationId))
      ) ?? null;

    if (stealable) {
      clonedWorld.assets = clonedWorld.assets.filter((a) => a.id !== stealable.id);
      nextPlayer.inventory.push({
        ...stealable,
        ownerActorId: 'player',
        locationId: nextPlayer.currentNodeId,
      });
      mutations.push(
        `Crew Dispatch (${operativeLabel}): Lifted ${stealable.name} and delivered it to your stash.`
      );
    } else {
      const skimNode =
        clonedWorld.nodes.find((n) => n.id === (targetId ?? currentNode.id)) ?? currentNode;
      const skimmed = Math.min(40, skimNode.wealth);
      if (skimmed > 0) {
        skimNode.wealth = clamp(skimNode.wealth - skimmed, 0, 100);
        creditsDelta = skimmed;
        nextPlayer.credits += creditsDelta;
        mutations.push(
          `Crew Dispatch (${operativeLabel}): Skimmed ¢${skimmed} from ${skimNode.name} (wealth -> ${skimNode.wealth}).`
        );
      } else {
        mutations.push(
          `Crew Dispatch (${operativeLabel}): ${skimNode.name} was picked dry—no assets or wealth left to skim.`
        );
      }
    }
    if (currentNode.controllerFactionId) {
      const fac = clonedWorld.factions.find((f) => f.id === currentNode.controllerFactionId);
      if (fac) fac.heat = clamp(fac.heat + 6, 0, 100);
    }
  } else if (action === 'FORTIFY_NODE') {
    const fortId = targetNodeId ?? nextPlayer.ownedNodeIds[0] ?? currentNode.id;
    const fortNode = clonedWorld.nodes.find((n) => n.id === fortId) ?? currentNode;
    fortNode.security = clamp(fortNode.security + 14, 15, 95);
    fortNode.hazard = null;
    if (!fortNode.tags.includes('fortified')) {
      fortNode.tags.push('fortified');
    }
    if (!nextPlayer.ownedNodeIds.includes(fortNode.id) && fortNode.controllerFactionId === null) {
      nextPlayer.ownedNodeIds.push(fortNode.id);
    }
    mutations.push(
      `Crew Dispatch (${operativeLabel}): Fortified ${fortNode.name} (+14 security, hazards cleared).`
    );
  }

  const worldAfter = advanceSimTicks(clonedWorld, 1, 0, { preSimMode: false });
  const now = Date.now();
  const nextCamp: V3CampaignState = {
    ...campaign,
    world: worldAfter,
    player: nextPlayer,
    log: [
      ...campaign.log,
      {
        id: `v3-crew-${now}`,
        turn: campaign.turn,
        tick: worldAfter.tick,
        nodeId: currentNode.id,
        nodeName: currentNode.name,
        kind: 'CREW_OP' as const,
        playerInput: `Crew Dispatch: ${action.replace(/_/g, ' ')}`,
        creditsDelta: creditsDelta !== 0 ? creditsDelta : undefined,
        mutations,
        timestamp: now,
      },
    ].slice(-80),
    updatedAt: now,
  };
  nextCamp.player.tier = evaluateZoomTier(nextCamp);
  return nextCamp;
}

export const EMPIRE_DECREE_COSTS: Record<EmpireDecreeAction, number> = {
  BLOCKADE_HUB: 60,
  SPONSOR_COUP: 120,
  BUY_OFF_SECURITY: 90,
  CLAIM_TERRITORY: 110,
};

/**
 * EMPIRE TIER: High-level Faction Decrees that reshape factions & districts directly.
 */
export function runEmpireDecree(
  campaign: V3CampaignState,
  decree: EmpireDecreeAction,
  targetId: string
): V3CampaignState {
  if (campaign.status !== 'ALIVE') return campaign;
  if (campaign.player.tier !== 'EMPIRE') return campaign;

  const cost = EMPIRE_DECREE_COSTS[decree];
  if (campaign.player.credits < cost) return campaign;

  const clonedWorld: SimWorld = {
    ...campaign.world,
    nodes: campaign.world.nodes.map((n) => ({
      ...n,
      connections: [...n.connections],
      tags: [...n.tags],
    })),
    factions: campaign.world.factions.map((f) => ({ ...f, relations: { ...f.relations } })),
    actors: campaign.world.actors.map((a) => ({
      ...a,
      drives: { ...a.drives },
      tags: [...a.tags],
      secrets: [...(a.secrets ?? [])],
      grudges: { ...a.grudges },
      activePlan: [...a.activePlan],
    })),
    assets: campaign.world.assets.map((as) => ({ ...as, tags: [...as.tags] })),
    clocks: campaign.world.clocks.map((c) => ({ ...c })),
    history: [...campaign.world.history],
    rumors: [...campaign.world.rumors],
  };

  const nextPlayer: V3PlayerState = {
    ...campaign.player,
    credits: campaign.player.credits - cost,
    ownedNodeIds: [...campaign.player.ownedNodeIds],
    reputation: { ...campaign.player.reputation },
  };

  const currentNode =
    clonedWorld.nodes.find((n) => n.id === nextPlayer.currentNodeId) ?? clonedWorld.nodes[0];
  const mutations: string[] = [];

  if (decree === 'BLOCKADE_HUB') {
    const fac = clonedWorld.factions.find((f) => f.id === targetId) ?? clonedWorld.factions[0];
    if (fac) {
      fac.resources = Math.max(0, fac.resources - 22);
      fac.heat = clamp(fac.heat + 12, 0, 100);
      nextPlayer.reputation[fac.id] = clamp((nextPlayer.reputation[fac.id] ?? 0) - 15, -100, 100);
      mutations.push(
        `Empire Decree: Blockaded ${fac.name}'s supply lines (-22 resources, +12 heat).`
      );
    }
  } else if (decree === 'SPONSOR_COUP') {
    const fac = clonedWorld.factions.find((f) => f.id === targetId) ?? clonedWorld.factions[0];
    if (fac) {
      fac.influence = clamp(fac.influence - 18, 0, 100);
      const plotter = clonedWorld.actors.find(
        (a) => a.alive && a.factionId === fac.id && a.id !== fac.leaderId
      );
      if (plotter) {
        plotter.drives.loyalty = clamp(plotter.drives.loyalty - 35, 0, 100);
        plotter.drives.ambition = clamp(plotter.drives.ambition + 20, 0, 100);
      }
      clonedWorld.history.push({
        id: `ev_decree_coup_${clonedWorld.tick}_${clonedWorld.history.length + 1}`,
        tick: clonedWorld.tick,
        type: 'MUTINY_PLOT',
        summary: `${nextPlayer.name} bankrolled an internal coup against ${fac.name}${
          plotter ? ` through ${plotter.name}` : ''
        }.`,
        actorIds: plotter ? [plotter.id] : [],
        factionIds: [fac.id],
        locationId: currentNode.id,
        spawnedArtifactId: null,
        witnessIds: [],
      });
      mutations.push(
        `Empire Decree: Sponsored a rival coup inside ${fac.name} (-18 influence).`
      );
    }
  } else if (decree === 'BUY_OFF_SECURITY') {
    const node = clonedWorld.nodes.find((n) => n.id === targetId) ?? currentNode;
    node.security = clamp(node.security - 25, 10, 95);
    if (node.controllerFactionId) {
      const fac = clonedWorld.factions.find((f) => f.id === node.controllerFactionId);
      if (fac) fac.heat = clamp(fac.heat - 18, 0, 100);
    }
    mutations.push(
      `Empire Decree: Bought off patrols in ${node.name} (-25 security, lowered heat).`
    );
  } else if (decree === 'CLAIM_TERRITORY') {
    const node = clonedWorld.nodes.find((n) => n.id === targetId) ?? currentNode;
    const oldFac = node.controllerFactionId
      ? clonedWorld.factions.find((f) => f.id === node.controllerFactionId)
      : null;
    node.controllerFactionId = null;
    if (!nextPlayer.ownedNodeIds.includes(node.id)) {
      nextPlayer.ownedNodeIds.push(node.id);
    }
    mutations.push(
      `Empire Decree: Claimed ${node.name}${
        oldFac ? ` from ${oldFac.name}` : ''
      } under your direct banner!`
    );
  }

  const worldAfter = advanceSimTicks(clonedWorld, 1, 0, { preSimMode: false });
  const now = Date.now();
  return {
    ...campaign,
    world: worldAfter,
    player: nextPlayer,
    log: [
      ...campaign.log,
      {
        id: `v3-decree-${now}`,
        turn: campaign.turn,
        tick: worldAfter.tick,
        nodeId: currentNode.id,
        nodeName: currentNode.name,
        kind: 'DECREE' as const,
        playerInput: `Faction Decree: ${decree.replace(/_/g, ' ')}`,
        creditsDelta: -cost,
        mutations,
        timestamp: now,
      },
    ].slice(-80),
    updatedAt: now,
  };
}

/**
 * Spawns a fresh STREET-tier successor into the exact post-time-skip mutated SimWorld,
 * preserving deadLineage and leaving the predecessor's Stash on the map to recover!
 */
export function spawnLegacySuccessor(
  deadCampaign: V3CampaignState,
  successorName: string,
  archetype: V3Archetype
): V3CampaignState {
  const world = deadCampaign.world;
  const startNode = chooseStartingNode(world);
  const preset = V3_ARCHETYPES[archetype];
  const cleanName = successorName.trim() || 'Kaelen Rook';
  const lastDead = deadCampaign.deadLineage[deadCampaign.deadLineage.length - 1];
  const knownRumorIds = pickInitialKnownRumors(world, startNode.id);
  const now = Date.now();

  const introMutations: string[] = [
    `${cleanName} (${archetype}) enters ${startNode.name} at tick ${world.tick}.`,
  ];
  if (lastDead) {
    introMutations.push(
      `Legacy Trail: ${lastDead.name} fell in ${lastDead.diedAtNodeName}. Rumor says "${lastDead.stashAssetName}" is still waiting there.`
    );
  }

  return {
    ...deadCampaign,
    status: 'ALIVE',
    player: {
      name: cleanName,
      archetype,
      vitality: 100,
      maxVitality: 100,
      credits: preset.startingCredits,
      tier: 'STREET',
      skills: { ...preset.skills },
      currentNodeId: startNode.id,
      inventory: createStartingInventory(archetype, startNode.id, `${now}`),
      knownRumorIds,
      activeSetup: null,
      crewActorIds: [],
      ownedNodeIds: [],
      reputation: createInitialReputation(world),
      flippedLeaderIds: [],
      lastCrewDispatchTurn: -1,
    },
    turn: deadCampaign.turn + 1,
    log: [
      ...deadCampaign.log,
      {
        id: `v3-succ-${now}`,
        turn: deadCampaign.turn + 1,
        tick: world.tick,
        nodeId: startNode.id,
        nodeName: startNode.name,
        kind: 'LEGACY' as const,
        playerInput: `Successor Arrives: ${cleanName}`,
        mutations: introMutations,
        timestamp: now,
      },
    ].slice(-80),
    updatedAt: now,
  };
}

/**
 * Records a verified GOLD feedback sample when a player overrides the Brain's predicted stimulus and rolls.
 */
export async function submitV3BrainOverrideFeedback(
  contract: PreRollContract,
  confirmedStimulus: StimulusType
): Promise<{ accepted: boolean; reason?: string }> {
  if (!contract.anonymizedSkeleton || !contract.stimulus) {
    return { accepted: false, reason: 'Missing anonymized skeleton or predicted stimulus' };
  }
  return recordBrainFeedback({
    id: `gold_${Date.now()}`,
    skeleton: contract.anonymizedSkeleton,
    features: extractBrainFeatures(contract.anonymizedSkeleton, []),
    predicted: contract.stimulus,
    confirmed: confirmedStimulus,
    tier: 'GOLD',
    timestamp: Date.now(),
  });
}

/**
 * Generates 3 crisp, contextual room leads for the Bottom Action Dock.
 */
export function getDynamicRoomLeads(campaign: V3CampaignState): string[] {
  const { world, player } = campaign;
  const node =
    world.nodes.find((n) => n.id === player.currentNodeId) ?? world.nodes[0];
  const localActors: SimActor[] = world.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === node.id
  );
  const floorAssets = world.assets.filter(
    (a) => a.locationId === node.id && a.ownerActorId === null
  );
  const exits = node.connections
    .map((id) => world.nodes.find((n) => n.id === id))
    .filter((n): n is SimNode => Boolean(n));

  const leads: string[] = [];

  // Lead 1: Local actor interaction (proof blackmail / stealth aim / persuade)
  if (localActors.length > 0) {
    const first = localActors[0];
    const hasClue = player.inventory.some(
      (as) => as.subjectActorId === first.id || as.tags.includes('leverage')
    );
    if (hasClue) {
      leads.push(`Confront ${first.name} with proof and force them to flip`);
    } else if (node.tags.includes('dark')) {
      leads.push(`Track ${first.name} silently from dark cover without firing`);
    } else {
      leads.push(`Negotiate with ${first.name} to learn their agenda and recruit them`);
    }
  } else if (floorAssets.length > 0) {
    leads.push(`Inspect and secure ${floorAssets[0].name}`);
  } else {
    leads.push(`Search ${node.name} for hidden clues and patrol blind spots`);
  }

  // Lead 2: Environmental affordance or intel sweep
  if (node.tags.includes('ventable') || node.tags.includes('pressurized')) {
    leads.push(`Vent the pressurized seals in ${node.name} to break security`);
  } else if (node.tags.includes('flammable') || node.tags.includes('conductive')) {
    leads.push(`Short the conductive relays in ${node.name} to trigger a blackout`);
  } else {
    leads.push(`Gather local rumors and intel around ${node.name}`);
  }

  // Lead 3: Connected exit traversal
  if (exits.length > 0) {
    leads.push(`Slip quietly toward ${exits[0].name}`);
  } else {
    leads.push(`Set up a tactical diversion inside ${node.name}`);
  }

  return leads.slice(0, 3);
}
