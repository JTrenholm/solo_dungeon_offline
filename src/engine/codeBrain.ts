import type {
  ActionStance,
  BrainTraceSummary,
  CampaignState,
  CampaignUndoSnapshot,
  CoverPosture,
  DiceRollOutcome,
  DroppedEvidence,
  GraveyardRecord,
  IntentBucket,
  LocationNode,
  LocationNpc,
  ParsedActionPlan,
  TurnEventPacket,
  TurnFactCard,
  TurnLogEntry,
} from '../types/game';
import {
  checkDeathsDoorCondition,
  createWound,
  generateBluntEpitaph,
  hasWound,
  pickInflictedWound,
} from './traumaSystem';
import {
  applyNpcDamageAndMorale,
  buildTaggedInventory,
  ensureNpcStateMachine,
  escalateNpcAwareness,
  findItemWithTag,
  setRoomObjectStatus,
} from './entityAndItemState';

function resolveIntentBucketFromPlan(plan: ParsedActionPlan): IntentBucket {
  if (plan.intentBucket) return plan.intentBucket;
  switch (plan.intent) {
    case 'observe':
    case 'search':
      return 'INSPECT_LISTEN';
    case 'move':
      return 'MOVE';
    case 'stealth':
      return 'SNEAK_POSITION';
    case 'parley':
      return 'SOCIAL';
    case 'recover':
      return 'USE_HEAL_RELOAD';
    case 'craft':
    case 'sabotage_lights':
    case 'rob':
      return 'MANIPULATE';
    case 'combat':
    case 'betray':
    case 'kidnap':
      return 'ATTACK';
    default:
      return 'MANIPULATE';
  }
}

function dedupeStateStrings(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function formatTraceApproach(stance?: ActionStance): ActionStance {
  if (stance === 'careful' || stance === 'desperate') return stance;
  return 'standard';
}

export interface RolledDicePreview {
  plan: ParsedActionPlan;
  roll: DiceRollOutcome;
  offersDevilsBargain: boolean;
  bargainOfferText?: string;
}

export interface CommittedTurnResult {
  nextCampaign: CampaignState;
  factCard: TurnFactCard;
  graveyardRecord?: GraveyardRecord;
  soundCue: 'chime' | 'danger' | 'dice';
  escalationDeltas: string[];
}

export function formatRollOutcomeTag(tier: DiceRollOutcome['tier']): string {
  if (tier === 'critical-success') return 'CRIT HIT';
  if (tier === 'success') return 'CLEAN HIT';
  if (tier === 'mixed') return 'MIXED';
  if (tier === 'critical-failure') return 'CRIT FAIL';
  return 'MISS';
}

/**
 * Universal d100 Roll-Under tier evaluator:
 * - 95–100: CRIT FAIL
 * - 01–10 (and <= Target): CRIT HIT
 * - <= Target: CLEAN HIT
 * - Target+1 to Target+15 (and < 95): MIXED
 * - > Target+15: MISS
 */
export function evaluateD100Roll(
  total: number,
  target: number
): DiceRollOutcome['tier'] {
  if (total >= 95) return 'critical-failure';
  if (total <= 10 && total <= target) return 'critical-success';
  if (total <= target) return 'success';
  if (total <= target + 15) return 'mixed';
  return 'failure';
}

/**
 * Splits a 1–100 percentile value into physical percentile die faces:
 * [tensFace (0, 10, ..., 90), onesFace (0..9)]. 100 displays as [0, 0] ("00" + "0").
 */
export function splitD100Digits(total: number): [number, number] {
  const clamped = Math.max(1, Math.min(100, Math.round(total)));
  if (clamped === 100) return [0, 0];
  return [Math.floor(clamped / 10) * 10, clamped % 10];
}

function deepCloneLocations(locations: LocationNode[]): LocationNode[] {
  return locations.map((loc) => ({
    ...loc,
    connections: [...loc.connections],
    exitStatus: { ...loc.exitStatus },
    cover: [...loc.cover],
    hazards: [...loc.hazards],
    objects: loc.objects
      ? loc.objects.map((o) => ({ ...o }))
      : undefined,
    clues: loc.clues.map((c) => ({ ...c })),
    droppedLoot: loc.droppedLoot.map((d) => ({ ...d })),
    npcs: loc.npcs.map((n) => ({
      ...n,
      dropEvidence: { ...n.dropEvidence },
      knownClues: n.knownClues ? [...n.knownClues] : undefined,
      traits: n.traits ? [...n.traits] : undefined,
      discoveredFacts: n.discoveredFacts ? [...n.discoveredFacts] : [],
      memory: n.memory ? { ...n.memory } : undefined,
    })),
  }));
}

export function appendDiscoveredFact(npc: LocationNpc, fact: string): boolean {
  const clean = fact.trim();
  if (!clean) return false;
  if (!npc.discoveredFacts) {
    npc.discoveredFacts = [];
  }
  const lower = clean.toLowerCase();
  if (npc.discoveredFacts.some((existing) => existing.toLowerCase() === lower)) {
    return false;
  }
  npc.discoveredFacts = [...npc.discoveredFacts, clean].slice(-8);
  return true;
}

export function revealRoomEntitiesForCast(
  loc: LocationNode,
  detailLevel: 'spotted' | 'observed' | 'combat'
): string[] {
  const newlyLearnedWeaknesses: string[] = [];
  for (const entity of loc.npcs) {
    if (entity.status === 'FLED') continue;
    entity.encountered = true;
    entity.heardRumor = false;
    entity.lastKnownRoomName = loc.name;
    if (entity.entityType === 'MONSTER') {
      if (entity.traits?.[0]) {
        appendDiscoveredFact(entity, `Observed trait: ${entity.traits[0]}`);
      }
      if (detailLevel === 'observed') {
        if (entity.traits?.[1]) {
          appendDiscoveredFact(entity, `Trait: ${entity.traits[1]}`);
        }
        if (entity.weakness && appendDiscoveredFact(entity, `Weakness: ${entity.weakness}`)) {
          newlyLearnedWeaknesses.push(`${entity.name} weakness spotted`);
        }
      } else if (detailLevel === 'combat') {
        if (entity.attackStyle) {
          appendDiscoveredFact(entity, `Attack pattern: ${entity.attackStyle}`);
        }
      }
    } else {
      appendDiscoveredFact(entity, `Spotted carrying: ${entity.gear}`);
      if (detailLevel === 'observed') {
        appendDiscoveredFact(entity, `Faction: ${entity.faction}`);
      }
    }
  }
  return newlyLearnedWeaknesses;
}

export function createUndoSnapshot(campaign: CampaignState): CampaignUndoSnapshot {
  return {
    turn: campaign.turn,
    currentLocationId: campaign.currentLocationId,
    locations: deepCloneLocations(campaign.locations),
    vitality: campaign.vitality,
    secondaryMeter: campaign.secondaryMeter,
    currency: campaign.currency,
    supplies: campaign.supplies,
    ammo: campaign.ammo,
    wounds: campaign.wounds.map((w) => ({ ...w })),
    clocks: campaign.clocks.map((c) => ({ ...c })),
    discoveredClues: [...campaign.discoveredClues],
    inventory: [...campaign.inventory],
    taggedInventory: campaign.taggedInventory
      ? campaign.taggedInventory.map((i) => ({ ...i, tags: [...i.tags] }))
      : undefined,
    lastTargetEntityId: campaign.lastTargetEntityId,
    lastReferencedProp: campaign.lastReferencedProp,
    combatState: campaign.combatState,
    playerCover: campaign.playerCover ?? 'SOLID_COVER',
    deathsDoorReason: campaign.deathsDoorReason,
    logLength: campaign.log.length,
    status: campaign.status,
  };
}

/**
 * Confirmed Undo reducer — restores previous snapshot cleanly.
 * Locked on fatal rolls in Permadeath.
 */
export function undoLastTurn(campaign: CampaignState): CampaignState | null {
  if (campaign.undoLocked) return null;
  if (campaign.status === 'dead' && campaign.ruleset.permadeath) return null;
  if (!campaign.undoStack || campaign.undoStack.length === 0) return null;

  const stack = [...campaign.undoStack];
  const snap = stack.pop()!;

  return {
    ...campaign,
    turn: snap.turn,
    currentLocationId: snap.currentLocationId,
    locations: deepCloneLocations(snap.locations),
    vitality: snap.vitality,
    secondaryMeter: snap.secondaryMeter,
    currency: snap.currency,
    supplies: snap.supplies,
    ammo: snap.ammo,
    wounds: snap.wounds.map((w) => ({ ...w })),
    clocks: snap.clocks.map((c) => ({ ...c })),
    discoveredClues: [...snap.discoveredClues],
    inventory: [...snap.inventory],
    taggedInventory: snap.taggedInventory
      ? snap.taggedInventory.map((i) => ({ ...i, tags: [...i.tags] }))
      : buildTaggedInventory(snap.inventory),
    lastTargetEntityId: snap.lastTargetEntityId,
    lastReferencedProp: snap.lastReferencedProp,
    combatState: snap.combatState,
    playerCover: snap.playerCover ?? 'SOLID_COVER',
    deathsDoorReason: snap.deathsDoorReason,
    status: snap.status,
    epitaph: undefined,
    log: campaign.log.slice(0, snap.logLength),
    undoStack: stack,
    updatedAt: Date.now(),
  };
}

/**
 * Builds a universal d100 Roll-Under preview from a rolled or physically entered 1–100 value.
 * Devil's Bargains are strictly gated to actual MISS / CRIT FAIL outcomes.
 */
export function buildD100Preview(
  plan: ParsedActionPlan,
  campaign: CampaignState,
  total: number,
  isPhysical = false,
  allowDevilsBargains?: boolean
): RolledDicePreview {
  const { ruleset, character } = campaign;
  const skillVal = character.skills[plan.skill];
  const target = Math.max(5, Math.min(95, plan.targetNumber));
  const clampedTotal = Math.max(1, Math.min(100, Math.round(total)));
  const [tensVal, onesVal] = splitD100Digits(clampedTotal);
  const tier = evaluateD100Roll(clampedTotal, target);

  const prefix = isPhysical ? 'Physical d100' : 'd100';
  const roll: DiceRollOutcome = {
    diceSystem: 'd100',
    skill: plan.skill,
    skillValue: skillVal,
    rawRolls: [tensVal, onesVal],
    total: clampedTotal,
    target,
    tier,
    devilsBargainUsed: false,
    isPhysical,
    flawTriggered: plan.flawTriggered,
    modifiers: plan.modifiers,
    summary: `${prefix} rolled ${clampedTotal} vs ${target}% · ${formatRollOutcomeTag(tier)}`,
  };

  const isFail = roll.tier === 'failure' || roll.tier === 'critical-failure';
  const bargainsAllowed =
    allowDevilsBargains !== undefined ? allowDevilsBargains : ruleset.devilsBargains;
  const offersDevilsBargain =
    isFail && bargainsAllowed && campaign.status === 'active';

  const bargainOfferText = offersDevilsBargain
    ? `Turn failure into a scraping-by Mixed outcome, but pay +2 ${ruleset.secondaryMeterLabel}, take a Grazed wound, and tick a threat clock.`
    : undefined;

  return {
    plan,
    roll,
    offersDevilsBargain,
    bargainOfferText,
  };
}

/**
 * Executes the universal d100 Roll-Under percentile roll (Tens 00–90 + Ones 0–9; 00+0 = 100).
 * Returns a preview BEFORE committing state so actual MISS/CRIT FAIL rolls can offer a Devil's Bargain when enabled.
 */
export function rollForPlan(
  plan: ParsedActionPlan,
  campaign: CampaignState,
  rng: () => number = Math.random,
  allowDevilsBargains?: boolean
): RolledDicePreview {
  const tens = Math.floor(rng() * 10); // 0..9
  const ones = Math.floor(rng() * 10); // 0..9
  const total = tens === 0 && ones === 0 ? 100 : tens * 10 + ones;
  return buildD100Preview(plan, campaign, total, false, allowDevilsBargains);
}

/**
 * Validates and resolves a player's own physical percentile dice roll (strictly integer 1–100).
 */
export function resolvePhysicalD100Roll(
  plan: ParsedActionPlan,
  campaign: CampaignState,
  rawValue: number | string,
  allowDevilsBargains?: boolean
): { ok: true; preview: RolledDicePreview } | { ok: false; error: string } {
  const str = String(rawValue).trim();
  if (!/^\d{1,3}$/.test(str)) {
    return { ok: false, error: 'Enter a whole number from 1 to 100.' };
  }
  const num = Number(str);
  if (!Number.isInteger(num) || num < 1 || num > 100) {
    return { ok: false, error: 'Physical d100 roll must be between 1 and 100.' };
  }
  return {
    ok: true,
    preview: buildD100Preview(plan, campaign, num, true, allowDevilsBargains),
  };
}

/**
 * Living Open Sandbox:
 * Runs every risky turn. Enemy patrols shift between connected rooms, investigate LOUD rooms,
 * track blood trails left by BLEEDING wounds, and advance faction clocks organically.
 */
export function advanceOffscreenWorld(
  locations: LocationNode[],
  currentLocationId: string,
  turn: number,
  rng: () => number
): string[] {
  const events: string[] = [];
  const byId = new Map(locations.map((l) => [l.id, l]));
  const playerLoc = byId.get(currentLocationId);
  if (!playerLoc) return events;

  // 1. Monsters and patrols in adjacent rooms respond to LOUD noise or track a live blood trail
  for (const adjId of playerLoc.connections) {
    const adj = byId.get(adjId);
    if (!adj) continue;
    const stalkingMonster = adj.npcs.find(
      (n) => n.status === 'ACTIVE' && n.entityType === 'MONSTER'
    );
    const mobilePatrol =
      stalkingMonster ??
      adj.npcs.find(
        (n) =>
          n.status === 'ACTIVE' &&
          (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
      );
    if (!mobilePatrol) continue;

    const isMonster = mobilePatrol.entityType === 'MONSTER';
    const shouldConverge =
      playerLoc.noise === 'LOUD' ||
      (playerLoc.bloodTrail && (isMonster || rng() > 0.35));

    if (shouldConverge) {
      adj.npcs = adj.npcs.filter((n) => n.id !== mobilePatrol.id);
      ensureNpcStateMachine(mobilePatrol);
      mobilePatrol.disposition = 'hostile';
      escalateNpcAwareness(mobilePatrol, 'ENGAGED');
      if (mobilePatrol.memory) mobilePatrol.memory.spottedPlayer = true;
      mobilePatrol.encountered = true;
      mobilePatrol.heardRumor = false;
      mobilePatrol.lastKnownRoomName = playerLoc.name;
      if (isMonster) {
        appendDiscoveredFact(
          mobilePatrol,
          playerLoc.bloodTrail
            ? 'Tracks fresh blood scent across adjacent rooms'
            : 'Hunts straight toward loud commotion'
        );
      } else {
        appendDiscoveredFact(mobilePatrol, `Spotted carrying: ${mobilePatrol.gear}`);
      }
      playerLoc.npcs.push(mobilePatrol);
      playerLoc.distance = 'MID';
      events.push(
        isMonster
          ? playerLoc.bloodTrail
            ? `${mobilePatrol.name} (${mobilePatrol.species ?? mobilePatrol.role}) stalks in from ${adj.name}, drawn straight along your blood trail.`
            : `${mobilePatrol.name} (${mobilePatrol.species ?? mobilePatrol.role}) lunges out of ${adj.name}, pulled in by the loud echoes.`
          : playerLoc.noise === 'LOUD'
            ? `${mobilePatrol.name} (${mobilePatrol.role}) rushes in from ${adj.name}, drawn by the loud commotion.`
            : `${mobilePatrol.name} (${mobilePatrol.role}) tracks your blood trail from ${adj.name} into ${playerLoc.name}.`
      );
      break; // At most 1 reinforcement per turn for tactical fairness
    }
  }

  // 2. Ambient offscreen patrol shift between non-player rooms every 2nd turn
  if (events.length === 0 && turn % 2 === 0) {
    const candidates = locations.filter(
      (l) =>
        l.id !== currentLocationId &&
        l.npcs.some((n) => n.status === 'ACTIVE' && n.threatTag !== 'UNARMED_CIVILIAN')
    );
    if (candidates.length > 0) {
      const origin = candidates[Math.floor(rng() * candidates.length) % candidates.length];
      const mover = origin.npcs.find(
        (n) => n.status === 'ACTIVE' && n.threatTag !== 'UNARMED_CIVILIAN'
      );
      const validDests = origin.connections.filter((cid) => cid !== currentLocationId);
      if (mover && validDests.length > 0) {
        const destId = validDests[Math.floor(rng() * validDests.length) % validDests.length];
        const dest = byId.get(destId);
        if (dest) {
          origin.npcs = origin.npcs.filter((n) => n.id !== mover.id);
          dest.npcs.push(mover);
          events.push(`Patrol boots shift across ${dest.name}.`);
        }
      }
    }
  }

  // 3. Noise naturally settles from LOUD -> ALERT -> QUIET if nothing kept it loud
  for (const loc of locations) {
    if (loc.id !== currentLocationId && loc.noise === 'LOUD') {
      loc.noise = 'ALERT';
    }
  }

  return events;
}

/**
 * Triggers a concrete, immediate world escalation whenever a Threat Clock or
 * Pressure/Resolve meter hits maximum (e.g. 6/6) so maxed meters NEVER sit inert.
 */
function triggerMaxedMeterEscalation(params: {
  sourceLabel: string;
  locations: LocationNode[];
  activeLoc: LocationNode;
  vitality: number;
  combatState: CampaignState['combatState'];
  playerCover: CoverPosture;
  primaryMeterLabel: string;
}): {
  vitality: number;
  combatState: CampaignState['combatState'];
  playerCover: CoverPosture;
  deltaText: string;
  narrativeShift: string;
} {
  const { sourceLabel, locations, activeLoc, primaryMeterLabel } = params;
  let { vitality, combatState, playerCover } = params;
  const byId = new Map(locations.map((l) => [l.id, l]));

  // 1. Converge an active armed patrol from a connected (or nearby) room straight into the player's room
  const candidateRooms = [
    ...activeLoc.connections.map((cid) => byId.get(cid)).filter((l): l is LocationNode => Boolean(l)),
    ...locations.filter((l) => l.id !== activeLoc.id && !activeLoc.connections.includes(l.id)),
  ];
  for (const room of candidateRooms) {
    const patrol = room.npcs.find(
      (n) =>
        n.status === 'ACTIVE' &&
        (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    if (patrol) {
      room.npcs = room.npcs.filter((n) => n.id !== patrol.id);
      ensureNpcStateMachine(patrol);
      patrol.disposition = 'hostile';
      escalateNpcAwareness(patrol, 'ENGAGED');
      if (patrol.memory) patrol.memory.spottedPlayer = true;
      activeLoc.npcs.push(patrol);
      activeLoc.distance = 'MID';
      activeLoc.noise = 'LOUD';
      combatState = 'COMBAT';
      return {
        vitality,
        combatState,
        playerCover,
        deltaText: `${sourceLabel} — ${patrol.name} converges from ${room.name}`,
        narrativeShift: `${sourceLabel}: ${patrol.name} (${patrol.role}) bursts in from ${room.name} with weapons raised, locking the room into hostile footing.`,
      };
    }
  }

  // 2. Otherwise seal a CLEAR exit shut (leaving at least one other route if multiple exist)
  const clearExits = activeLoc.connections.filter(
    (cid) => (activeLoc.exitStatus[cid] ?? 'CLEAR') === 'CLEAR'
  );
  if (clearExits.length > 0) {
    const sealedId = clearExits[0];
    const sealedTarget = byId.get(sealedId);
    activeLoc.exitStatus[sealedId] = 'LOCKED';
    const exitObj = activeLoc.objects?.find((o) => o.kind === 'exit' && o.targetLocationId === sealedId);
    if (exitObj) setRoomObjectStatus(activeLoc, exitObj.id, 'LOCKED');
    activeLoc.noise = 'LOUD';
    const targetName = sealedTarget?.name ?? 'the nearest exit';
    return {
      vitality,
      combatState,
      playerCover,
      deltaText: `${sourceLabel} — Exit to ${targetName} sealed`,
      narrativeShift: `${sourceLabel}: Heavy bolts slam shut across the passage to ${targetName}, sealing the lane behind you.`,
    };
  }

  // 3. Otherwise surge the room's active hazard/flooding, flushing the player from cover
  const hazardName = activeLoc.hazards[0] ?? 'rising hazard pressure';
  const hazardDmg = 15;
  vitality = Math.max(0, vitality - hazardDmg);
  activeLoc.noise = 'LOUD';
  playerCover = 'EXPOSED';
  return {
    vitality,
    combatState,
    playerCover,
    deltaText: `${sourceLabel} — ${hazardName} surges (-${hazardDmg} ${primaryMeterLabel})`,
    narrativeShift: `${sourceLabel}: ${hazardName} surges across ${activeLoc.name}, forcing you out of cover.`,
  };
}

/**
 * Helper: Dead Men Drop Clues & Power Vacuums.
 * Whenever ANY NPC dies or is knocked out (zero plot armor), drop physical evidence/gear
 * and trigger an immediate open-world faction reaction so nothing ever soft-locks.
 */
function handleNpcNeutralized(params: {
  npc: LocationNpc;
  loc: LocationNode;
  locations: LocationNode[];
  deltas: string[];
  secondaryMeter: number;
  secondaryMax: number;
  secondaryLabel: string;
}): { secondaryMeter: number; evidenceText: string; reactionText: string } {
  const { npc, loc, locations, deltas, secondaryMax, secondaryLabel } = params;
  let secondaryMeter = params.secondaryMeter;

  const dropped: DroppedEvidence = {
    id: `drop-${npc.id}-${Date.now()}`,
    title: npc.dropEvidence.title,
    detail: npc.dropEvidence.detail,
    itemType: npc.dropEvidence.itemType,
    sourceNpcName: npc.name,
    collected: false,
  };
  loc.droppedLoot.push(dropped);
  deltas.push(`Dropped: ${dropped.title}`);

  // Monster kill drops trophy/salvage AND clears a room hazard; NPC kill triggers faction vacuum
  if (npc.entityType === 'MONSTER') {
    let reactionText = `${npc.name} crashes down, leaving ${dropped.title.toLowerCase()} behind.`;
    if (loc.hazards.length > 0) {
      const cleared = loc.hazards.shift()!;
      deltas.push(`Cleared hazard: ${cleared}`);
      reactionText += ` With the creature dead, the room's immediate hazard (${cleared.toLowerCase()}) eases.`;
    }
    return {
      secondaryMeter,
      evidenceText: `${dropped.title} (${dropped.detail})`,
      reactionText,
    };
  }

  let reactionText = `${npc.name} drops ${dropped.title.toLowerCase()} onto the floor.`;
  const adjId = loc.connections[0];
  const adj = locations.find((l) => l.id === adjId);

  if (npc.isKeyFigure || npc.threatTag === 'HEAVY_ENFORCER') {
    secondaryMeter = Math.min(secondaryMax, secondaryMeter + 1);
    deltas.push(`Power Vacuum (+1 ${secondaryLabel})`);
    if (adj) {
      loc.exitStatus[adj.id] = 'GUARDED';
      reactionText += ` Word ripples fast—${npc.faction} tightens the lane toward ${adj.name}.`;
    }
  } else if (npc.threatTag === 'ARMED_GUARD' && adj) {
    adj.noise = 'ALERT';
    reactionText += ` A crackling radio on their belt warns ${adj.name} of a missed check-in.`;
  }

  return {
    secondaryMeter,
    evidenceText: `${dropped.title} (${dropped.detail})`,
    reactionText,
  };
}

/**
 * Generates an active, present-tense physical behavior for what an NPC is doing RIGHT NOW
 * when watched or entered upon — grounded in their role, gear, and world genre.
 */
function withArticle(phrase: string, definite = false): string {
  const clean = phrase.trim().toLowerCase();
  if (/^(the|a|an|this|that|your|its|their|his|her)\b/.test(clean)) return clean;
  if (definite) return `the ${clean}`;
  return /^[aeiou]/.test(clean) ? `an ${clean}` : `a ${clean}`;
}

export function buildActiveNpcBehavior(npc: LocationNpc, worldId: string, locName: string): string {
  if (npc.entityType === 'MONSTER') {
    const primaryTrait = (npc.traits?.[0] ?? npc.gear ?? 'predatory poise').toLowerCase();
    return `prowls low across ${locName}, ${primaryTrait}, testing the air for movement`;
  }
  const firstGear = npc.gear.split(',')[0].trim().toLowerCase();
  const gearWithA = withArticle(firstGear, false);
  const gearWithThe = withArticle(firstGear, true);
  if (npc.status === 'CAPTIVE') {
    return 'tugs against bound wrists while watching the doorway in silence';
  }
  if (npc.threatTag === 'UNARMED_CIVILIAN') {
    if (worldId === 'sunken-reliquary') {
      return `holds a flickering taper over a waxed case while clutching ${gearWithA} against one hip`;
    }
    if (worldId === 'shadows-of-1777') {
      return `tilts ${gearWithA} toward a folded paper, glancing nervously toward the street shutters`;
    }
    if (worldId === 'rustbelt-salvage') {
      return `sorts loose fittings beside a crate, keeping ${gearWithA} tucked tight under one arm`;
    }
    return `works over ${gearWithA} in the half-light, glancing back toward the threshold of ${locName}`;
  }
  if (npc.threatTag === 'IMPROVISED_DEFENDER') {
    return `tests the balance of ${gearWithA} against one palm while listening for movement near the corner`;
  }
  if (npc.threatTag === 'HEAVY_ENFORCER') {
    return `plants wide boots across the lane with ${gearWithA} ready across the chest, scanning the far end`;
  }
  // ARMED_GUARD
  if (worldId === 'sunken-reliquary') {
    return `sweeps a guttering lantern across the dark water with one gloved hand resting on ${gearWithThe}`;
  }
  if (worldId === 'shadows-of-1777') {
    return `checks the priming pan of ${gearWithThe} while pacing a slow semicircle by the threshold`;
  }
  return `oils and checks ${gearWithThe} without looking up, eyes flicking across the opposite doorway`;
}

/**
 * Generates one concrete, actionable physical detail revealed by careful observation.
 */
function buildActionableRoomDetail(
  loc: LocationNode,
  locations: LocationNode[],
  worldId: string
): string {
  const coverWithThe = withArticle(loc.cover[0] ?? 'wall', true);
  const uncollected = loc.droppedLoot.find((d) => !d.collected);
  if (uncollected) {
    return `Within reach on the floor lies ${withArticle(uncollected.title, false)}—clear to grab if you keep low.`;
  }
  const hiddenClue = loc.clues.find((c) => !c.discovered);
  if (hiddenClue) {
    return `Tucked half-hidden beside ${coverWithThe} is ${withArticle(hiddenClue.title, false)}.`;
  }
  const lockedExitId = loc.connections.find((cid) => loc.exitStatus[cid] === 'LOCKED');
  if (lockedExitId) {
    const target = locations.find((l) => l.id === lockedExitId);
    const guardWithKey = loc.npcs.find((n) => n.status === 'ACTIVE');
    if (guardWithKey) {
      return `A tarnished key ring hangs loose from ${guardWithKey.name}'s belt—likely the catch for ${target?.name ?? 'the locked hatch'}.`;
    }
    return `The hinge pin on the exit to ${target?.name ?? 'the next room'} sits loose enough to pry.`;
  }
  const armedNpc = loc.npcs.find(
    (n) => n.status === 'ACTIVE' && (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
  );
  if (armedNpc) {
    const clearExitId = loc.connections.find((cid) => loc.exitStatus[cid] === 'CLEAR');
    const clearExit = clearExitId ? locations.find((l) => l.id === clearExitId) : undefined;
    if (clearExit) {
      return `${armedNpc.name}'s sweep leaves a three-second blind spot along ${coverWithThe} straight toward ${clearExit.name}.`;
    }
    return `${armedNpc.name} favors the left sightline, leaving a blind pocket behind ${coverWithThe}.`;
  }
  if (worldId === 'sunken-reliquary') {
    return `An unlatched bronze drainage grate sits flush beneath ${coverWithThe}, wide enough to slip gear or sightlines through.`;
  }
  if (worldId === 'shadows-of-1777') {
    return `A shutter latch beside the side wall hangs unhooked, offering a clean blind angle on the approach.`;
  }
  return `An unlatched service grate behind ${coverWithThe} opens a low blind angle across the room.`;
}

/**
 * Generates an in-character, motive-driven spoken reply for natural conversation or parley.
 */
function buildNpcSpokenReply(params: {
  npc: LocationNpc;
  loc: LocationNode;
  locations: LocationNode[];
  rawInput: string;
  mode: 'natural' | 'convinced' | 'mixed' | 'hostile';
}): string {
  const { npc, loc, locations, rawInput, mode } = params;
  const lower = rawInput.toLowerCase();
  const clearExitId = loc.connections.find((cid) => loc.exitStatus[cid] === 'CLEAR');
  const clearExit = clearExitId ? locations.find((l) => l.id === clearExitId) : undefined;
  const guardedExitId = loc.connections.find(
    (cid) => loc.exitStatus[cid] === 'GUARDED' || loc.exitStatus[cid] === 'LOCKED'
  );
  const guardedExit = guardedExitId ? locations.find((l) => l.id === guardedExitId) : undefined;
  const localClue = loc.clues.find((c) => !c.discovered) ?? loc.clues[0];

  if (mode === 'hostile') {
    if (npc.threatTag === 'UNARMED_CIVILIAN') {
      return `"Keep back! Watch! Someone's in ${loc.name}!"`;
    }
    return `"Enough talk—step out where I can see your hands, now."`;
  }
  if (mode === 'convinced') {
    return guardedExit
      ? `"Fine. I didn't see you—take the lane toward ${guardedExit.name} before the next sweep comes through."`
      : `"Alright, keep your voice down. You have two minutes before ${npc.faction} checks this sector."`;
  }
  if (mode === 'mixed') {
    return `"Slow down. Nothing moves past ${npc.faction} for free—give me something worth risking my neck."`;
  }

  // Natural conversation (direct question to a non-hostile NPC)
  if (/(exit|way out|door|route|leave|escape|where|go)/.test(lower) && clearExit) {
    return `"Keep low and take ${clearExit.name}—it's still clear.${guardedExit ? ` Stay off ${guardedExit.name} unless you want trouble.` : ''}"`;
  }
  if (/(guard|armed|threat|who|patrol|faction|enemy|danger|safe)/.test(lower)) {
    const armed = loc.npcs.find(
      (n) => n.id !== npc.id && n.status === 'ACTIVE' && (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    if (armed) {
      return `"Keep your voice down—${armed.name} works for ${armed.faction} and watches every breath in here. Wait until they turn toward the far wall."`;
    }
    return `"${npc.faction} has people rotating through the next corridor. Don't make noise in ${loc.name} if you want to stay breathing."`;
  }
  if (/(key|clue|note|ledger|vault|seal|secret|find|what happened|looking for)/.test(lower) && localClue) {
    return `"I only caught pieces—check near the far corner for ${localClue.title.toLowerCase()}. ${localClue.detail}"`;
  }
  if (npc.status === 'CAPTIVE') {
    return `"Easy—I'm not fighting you. ${clearExit ? `The way through ${clearExit.name} was clear five minutes ago.` : 'My crew is already pulling back.'}"`;
  }
  return clearExit
    ? `"Keep your voice low. ${npc.faction} locked half these lanes down—${clearExit.name} is still open if you move quiet."`
    : `"Keep out of the light. Everyone in ${loc.name} is on edge since the lockdown started."`;
}

/**
 * STRICT 6-STEP CODE BRAIN TURN PIPELINE
 * Steps 1–3 run in parseFreeformAction (Parse & Bind -> Reality Gate -> Risk Check / Dice Tray).
 * Steps 4–6 run here ONCE with zero drift or duplicate clauses:
 *   Step 4: Apply player's physical world mutation ONCE
 *   Step 5: Run real Enemy Counter-Turn from CURRENT post-Step-4 NPC states + World Tick
 *   Step 6: Compile clean, deduplicated TurnEventPacket & BrainTraceSummary for both narrators
 */
export function commitResolvedTurn(params: {
  campaign: CampaignState;
  plan: ParsedActionPlan;
  roll?: DiceRollOutcome;
  acceptDevilsBargain?: boolean;
  allowDevilsBargains?: boolean;
  rng?: () => number;
}): CommittedTurnResult {
  const rng = params.rng ?? Math.random;
  const { campaign, plan } = params;
  const intentBucket = resolveIntentBucketFromPlan(plan);
  const approach = formatTraceApproach(plan.stance);

  const baseIsFailure =
    params.roll?.tier === 'failure' || params.roll?.tier === 'critical-failure';
  const bargainsAllowed =
    params.allowDevilsBargains !== undefined
      ? params.allowDevilsBargains
      : campaign.ruleset.devilsBargains;
  const acceptBargain = Boolean(
    params.acceptDevilsBargain === true &&
      params.roll &&
      baseIsFailure &&
      bargainsAllowed &&
      campaign.status === 'active'
  );

  // Snapshot BEFORE mutation for Confirmed Undo
  const undoStack = [...(campaign.undoStack ?? []), createUndoSnapshot(campaign)].slice(-12);

  const locations = deepCloneLocations(campaign.locations);
  const currentLoc =
    locations.find((l) => l.id === campaign.currentLocationId) ?? locations[0];

  let vitality = campaign.vitality;
  let secondaryMeter = campaign.secondaryMeter;
  let currency = campaign.currency;
  let supplies = campaign.supplies;
  let ammo = campaign.ammo;
  let wounds = campaign.wounds.map((w) => ({ ...w }));
  const clocks = campaign.clocks.map((c) => ({ ...c }));
  const discoveredClues = [...campaign.discoveredClues];
  const inventory = [...campaign.inventory];
  let currentLocationId = campaign.currentLocationId;
  let combatState = campaign.combatState;
  let playerCover: CoverPosture = campaign.playerCover ?? 'SOLID_COVER';
  let deathsDoorReason = campaign.deathsDoorReason;

  const deltas: string[] = [];
  let soundCue: 'chime' | 'danger' | 'dice' = 'dice';
  let physicalRoomShift: string | undefined;
  let evidenceDropped: string | undefined;
  let woundDelta: string | undefined;
  let npcBeat: TurnFactCard['npcBeat'];
  let devilsBargainCost: string | undefined;

  // --- ZERO-RISK FREE ACTION PATH (Steps 4–6 for Free Observation / Free Move / Natural Dialogue / Free Loot) ---
  if (!plan.requiresRoll) {
    let moveGuardAlertBeat: TurnFactCard['npcBeat'];
    let freeCounterSummary: string | undefined;
    let freeCounterShort = 'None';
    let freeEffectShort = 'No roll required';
    let freeTargetLabel = currentLoc.name;

    if (plan.intent === 'move' && plan.targetLocationId) {
      const dest = locations.find((l) => l.id === plan.targetLocationId);
      if (dest && currentLoc.connections.includes(dest.id)) {
        const wasAlreadyVisited = dest.visited;
        currentLocationId = dest.id;
        freeTargetLabel = dest.name;
        dest.visited = true;
        dest.discovered = true;
        dest.connections.forEach((cid) => {
          const n = locations.find((l) => l.id === cid);
          if (n) n.discovered = true;
        });
        deltas.push(`Moved cleanly to ${dest.name}`);
        freeEffectShort = `Entered ${dest.name}`;
        revealRoomEntitiesForCast(dest, 'spotted');
        soundCue = 'chime';

        // Step 5 (Free Move): Living NPCs react when you re-enter or pass through noisy guarded rooms
        const roomGuard = dest.npcs.find(
          (n) =>
            n.status === 'ACTIVE' &&
            (n.entityType === 'MONSTER' ||
              n.threatTag === 'ARMED_GUARD' ||
              n.threatTag === 'HEAVY_ENFORCER')
        );
        if (roomGuard && (wasAlreadyVisited || dest.noise !== 'QUIET')) {
          ensureNpcStateMachine(roomGuard);
          dest.noise = 'ALERT';
          if (wasAlreadyVisited && roomGuard.disposition === 'wary') {
            roomGuard.disposition = 'hostile';
            escalateNpcAwareness(roomGuard, 'ENGAGED');
            if (roomGuard.memory) roomGuard.memory.spottedPlayer = true;
            deltas.push(`${roomGuard.name} spots you (hostile)`);
            soundCue = 'danger';
          } else {
            escalateNpcAwareness(roomGuard, 'SUSPICIOUS');
            deltas.push(`${roomGuard.name} challenges the doorway`);
          }
          if (roomGuard.entityType === 'MONSTER') {
            physicalRoomShift = `${roomGuard.name} snaps its head toward the doorway of ${dest.name}, coiled to strike.`;
            freeCounterSummary = `${roomGuard.name} snarls low and coils toward the doorway threshold.`;
            freeCounterShort = `${roomGuard.name} coils at doorway`;
            moveGuardAlertBeat = {
              name: roomGuard.name,
              role: roomGuard.species ?? roomGuard.role,
              threatTag: roomGuard.threatTag,
              disposition: roomGuard.disposition,
              status: roomGuard.status,
              awareness: roomGuard.awareness,
              posture: roomGuard.posture,
              morale: roomGuard.morale,
              gear: roomGuard.gear,
              tell: roomGuard.panicOrCombatTell,
              reaction: 'snarls low and surges toward the doorway threshold',
            };
          } else {
            const primaryWeapon = roomGuard.gear.split(',')[0].trim().toLowerCase();
            physicalRoomShift = `${roomGuard.name} steps across the open lane of ${dest.name} with ${withArticle(primaryWeapon, true)} leveled toward the threshold.`;
            freeCounterSummary = `${roomGuard.name} pivots toward the doorway and brings ${withArticle(primaryWeapon, true)} up.`;
            freeCounterShort = `${roomGuard.name} challenges doorway`;
            moveGuardAlertBeat = {
              name: roomGuard.name,
              role: roomGuard.role,
              threatTag: roomGuard.threatTag,
              disposition: roomGuard.disposition,
              status: roomGuard.status,
              awareness: roomGuard.awareness,
              posture: roomGuard.posture,
              morale: roomGuard.morale,
              gear: roomGuard.gear,
              tell: roomGuard.panicOrCombatTell,
              reaction: `pivots toward the doorway and brings ${withArticle(primaryWeapon, true)} up`,
              spokenLine: wasAlreadyVisited
                ? `"Back again? Halt—step out into the light where I can see your hands."`
                : `"Who's moving at the arch? Stand clear before I put you down."`,
            };
          }
        }
      }
    } else if (plan.intent === 'rob') {
      const loose = currentLoc.droppedLoot.filter((d) => !d.collected);
      loose.forEach((item) => {
        item.collected = true;
        inventory.push(item.title);
        discoveredClues.push(`${item.title}: ${item.detail}`);
        deltas.push(`Collected ${item.title}`);
        if (item.itemType === 'gear' || item.itemType === 'legacy') {
          supplies += 1;
          ammo += 2;
          deltas.push('+1 Supply', '+2 Ammo');
        }
      });
      freeTargetLabel = loose[0]?.title ?? 'Dropped gear';
      freeEffectShort = loose.length > 0 ? `Collected ${loose.map((l) => l.title).join(', ')}` : 'Checked floor';
      soundCue = 'chime';
    } else {
      currentLoc.connections.forEach((cid) => {
        const n = locations.find((l) => l.id === cid);
        if (n) n.discovered = true;
      });
      const weaknessNotes = revealRoomEntitiesForCast(currentLoc, 'observed');
      deltas.push('Free observation (no roll)', ...weaknessNotes);
      freeEffectShort =
        weaknessNotes.length > 0 ? weaknessNotes[0] : 'Observed room & exits';
    }

    const activeLoc = locations.find((l) => l.id === currentLocationId) ?? currentLoc;
    const isDialogue = plan.intent === 'parley' && Boolean(plan.isNaturalDialogue);
    const spokenTarget =
      (plan.targetNpcId
        ? activeLoc.npcs.find((n) => n.id === plan.targetNpcId)
        : undefined) ??
      activeLoc.npcs.find(
        (n) => n.status === 'ACTIVE' && n.entityType !== 'MONSTER' && n.disposition !== 'hostile'
      ) ??
      activeLoc.npcs.find((n) => n.status === 'ACTIVE');

    if (isDialogue && spokenTarget && spokenTarget.entityType !== 'MONSTER') {
      freeTargetLabel = spokenTarget.name;
      freeEffectShort = `Spoke with ${spokenTarget.name}`;
      spokenTarget.encountered = true;
      spokenTarget.heardRumor = false;
      spokenTarget.lastKnownRoomName = activeLoc.name;
      if (spokenTarget.motive) {
        appendDiscoveredFact(spokenTarget, `Motive: ${spokenTarget.motive}`);
      }
      if (spokenTarget.knownClues?.[0]) {
        appendDiscoveredFact(spokenTarget, `Intel shared: ${spokenTarget.knownClues[0]}`);
      }
      const unencounteredTarget = locations
        .filter((l) => l.id !== activeLoc.id && !l.visited)
        .flatMap((l) => l.npcs)
        .find((n) => !n.encountered && n.status === 'ACTIVE');
      if (unencounteredTarget) {
        unencounteredTarget.encountered = true;
        unencounteredTarget.heardRumor = true;
        unencounteredTarget.lastKnownRoomName = undefined;
        appendDiscoveredFact(
          unencounteredTarget,
          unencounteredTarget.entityType === 'MONSTER'
            ? `Rumor from ${spokenTarget.name}: a dangerous ${unencounteredTarget.species ?? unencounteredTarget.role} stalks nearby corridors.`
            : `Rumor from ${spokenTarget.name}: ${unencounteredTarget.role} operating for ${unencounteredTarget.faction} somewhere deeper inside.`
        );
        deltas.push(`Cast rumor: ${unencounteredTarget.name}`);
      }
      deltas.push(`Spoke with ${spokenTarget.name} (no roll)`);
      freeCounterShort = `${spokenTarget.name} answers quietly`;
      soundCue = 'chime';
    }

    const activeRoomNpcs = activeLoc.npcs
      .filter((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE')
      .map((n) => ({
        name: n.name,
        role: n.role,
        threatTag: n.threatTag,
        disposition: n.disposition,
        status: n.status,
        gear: n.gear,
        activeBehavior: buildActiveNpcBehavior(n, campaign.world.id, activeLoc.name),
      }));

    const actionableDetail =
      plan.intent === 'observe' || plan.intent === 'move'
        ? buildActionableRoomDetail(activeLoc, locations, campaign.world.id)
        : undefined;

    const spokenLine =
      isDialogue && spokenTarget
        ? buildNpcSpokenReply({
            npc: spokenTarget,
            loc: activeLoc,
            locations,
            rawInput: plan.rawInput,
            mode: 'natural',
          })
        : undefined;

    const spokenIsEngaged = spokenTarget?.awareness === 'ENGAGED';
    const resolvedNpcBeat =
      moveGuardAlertBeat ??
      (spokenTarget
        ? {
            name: spokenTarget.name,
            role: spokenTarget.role,
            threatTag: spokenTarget.threatTag,
            disposition: spokenTarget.disposition,
            status: spokenTarget.status,
            awareness: spokenTarget.awareness,
            posture: spokenTarget.posture,
            morale: spokenTarget.morale,
            gear: spokenTarget.gear,
            tell: buildActiveNpcBehavior(spokenTarget, campaign.world.id, activeLoc.name),
            reaction: isDialogue
              ? 'keeps eyes flicking to the doorway and answers in a low voice'
              : spokenIsEngaged
                ? 'keeps a weapon tracked directly onto your last cover angle'
                : 'stays focused on the room, unaware of you behind cover',
            spokenLine,
          }
        : undefined);

    const cleanChanges = dedupeStateStrings(deltas);
    const freeEventPacket: TurnEventPacket = {
      intentBucket,
      approach,
      targetName: spokenTarget?.name ?? moveGuardAlertBeat?.name,
      targetObjectName: plan.targetObjectName,
      playerActionSummary: plan.normalizedAction,
      physicalOutcome:
        physicalRoomShift ??
        actionableDetail ??
        (isDialogue && spokenTarget
          ? `You trade quiet words with ${spokenTarget.name} from cover.`
          : `You read ${activeLoc.name} cleanly without spending a roll.`),
      stateChanges: cleanChanges,
      enemyCounterSummary: freeCounterSummary,
      enemyCounterSpokenLine: moveGuardAlertBeat?.spokenLine ?? spokenLine,
      enemyCounterActor: resolvedNpcBeat
        ? {
            name: resolvedNpcBeat.name,
            role: resolvedNpcBeat.role,
            threatTag: resolvedNpcBeat.threatTag,
            status: resolvedNpcBeat.status,
            awareness: resolvedNpcBeat.awareness,
            posture: resolvedNpcBeat.posture,
            morale: resolvedNpcBeat.morale,
            gear: resolvedNpcBeat.gear,
          }
        : undefined,
    };

    const freeBrainTrace: BrainTraceSummary = {
      intent: intentBucket,
      target: freeTargetLabel,
      approach,
      effect: freeEffectShort,
      counter: freeCounterShort,
      details: cleanChanges,
    };

    const factCard: TurnFactCard = {
      turn: campaign.turn + 1,
      worldName: campaign.world.name,
      worldId: campaign.world.id,
      locationName: activeLoc.name,
      roomAtmosphere: activeLoc.atmosphere,
      lighting: activeLoc.lighting,
      noise: activeLoc.noise,
      distance: activeLoc.distance,
      cover: activeLoc.cover[0] ?? 'hard framing',
      hazard: activeLoc.hazards[0] ?? 'uneven footing',
      combatState,
      actionSummary: plan.normalizedAction,
      intentKind: plan.intent,
      intentBucket,
      approach,
      isStunt: false,
      isNaturalDialogue: isDialogue,
      outcomeTier: 'free-action',
      roomNpcs: activeRoomNpcs,
      actionableDetail,
      physicalRoomShift,
      npcBeat: resolvedNpcBeat,
      vitalityNow: vitality,
      maxVitality: campaign.maxVitality,
      secondaryLabel: campaign.ruleset.secondaryMeterLabel,
      secondaryNow: secondaryMeter,
      secondaryMax: campaign.secondaryMeterMax,
      bloodTrailActive: activeLoc.bloodTrail,
      directive: plan.directive,
      eventPacket: freeEventPacket,
      brainTrace: freeBrainTrace,
    };

    const movedRoom = currentLocationId !== campaign.currentLocationId;
    const nextLastTargetEntityId = movedRoom
      ? activeLoc.npcs.find((n) => n.status === 'ACTIVE')?.id
      : (spokenTarget?.id ?? plan.targetNpcId ?? campaign.lastTargetEntityId);
    const nextLastReferencedProp = movedRoom
      ? undefined
      : (plan.targetObjectId ?? campaign.lastReferencedProp);

    const nextCampaign: CampaignState = {
      ...campaign,
      locations,
      currentLocationId,
      turn: campaign.turn + 1,
      vitality,
      secondaryMeter,
      currency,
      supplies,
      ammo,
      wounds,
      clocks,
      discoveredClues,
      inventory,
      taggedInventory: buildTaggedInventory(inventory, campaign.taggedInventory),
      lastTargetEntityId: nextLastTargetEntityId,
      lastReferencedProp: nextLastReferencedProp,
      combatState,
      playerCover:
        plan.intent === 'move'
          ? 'FRAGILE_COVER'
          : (campaign.playerCover ?? 'SOLID_COVER'),
      deathsDoorReason,
      undoStack,
      updatedAt: Date.now(),
    };

    return { nextCampaign, factCard, soundCue, escalationDeltas: [] };
  }

  // ============================================================================
  // STEP 4 — WORLD MUTATION (PLAYER'S PHYSICAL ACTION APPLIED ONCE)
  // ============================================================================
  const baseRoll = params.roll!;
  const effectiveRoll: DiceRollOutcome = acceptBargain
    ? {
        ...baseRoll,
        tier: 'mixed',
        devilsBargainUsed: true,
        summary: `${baseRoll.summary.replace(/\s*·\s*MISS(?:\s*·\s*CRIT FAIL)?$/, '')} · MIXED (Devil's Bargain)`,
      }
    : baseRoll;

  const isSuccess =
    effectiveRoll.tier === 'critical-success' || effectiveRoll.tier === 'success';
  const isMixed = effectiveRoll.tier === 'mixed';
  const isFail =
    effectiveRoll.tier === 'failure' || effectiveRoll.tier === 'critical-failure';

  // Scarcity: consume ammo or supplies honestly ONCE
  if (plan.usesAmmo && ammo > 0) {
    ammo = Math.max(0, ammo - 1);
    deltas.push('-1 Ammo');
  }
  if (plan.usesSupplies && supplies > 0) {
    supplies = Math.max(0, supplies - 1);
    deltas.push('-1 Supply');
  }

  // Noise escalation if player's move itself is loud
  if (plan.isLoud) {
    currentLoc.noise = 'LOUD';
    if (campaign.ruleset.loudSpikesMeter) {
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 2);
      deltas.push(`+2 ${campaign.ruleset.secondaryMeterLabel} (loud)`);
    }
  }

  const targetNpc = plan.targetNpcId
    ? currentLoc.npcs.find((n) => n.id === plan.targetNpcId)
    : currentLoc.npcs.find((n) => n.status === 'ACTIVE');
  if (targetNpc) ensureNpcStateMachine(targetNpc);

  const targetObj = plan.targetObjectId
    ? currentLoc.objects?.find((o) => o.id === plan.targetObjectId)
    : undefined;

  // Track exact Step 4 facts to hand cleanly to Step 5 (Counter-Turn) & Step 6 (Event Packet)
  const step4Effects: string[] = [];
  const newlyImpairedNpcIds = new Set<string>();
  const alreadyPanickedBeforeStep4 = new Set<string>(
    currentLoc.npcs
      .filter((n) => n.memory?.threatenedByPlayer)
      .map((n) => n.id)
  );
  let playerAlreadyTookStep4Damage = false;
  let step4PhysicalOutcome = '';
  let step4TargetLabel =
    targetNpc?.name ?? targetObj?.name ?? currentLoc.name;
  let step4SkipEnemyCounter = false;

  const hasFireOrLightItem = Boolean(
    findItemWithTag('FIRE', inventory, campaign.taggedInventory) ||
      findItemWithTag('LIGHT', inventory, campaign.taggedInventory)
  );
  const playerUsedFireOrLight =
    hasFireOrLightItem &&
    /\b(flare|fire|flame|torch|burn|scorch|ignite|flashlight|lantern|light|beam|flash|blind)\b/i.test(
      plan.rawInput
    );

  const flipManipulatedObject = (): { shift: string; label: string } | undefined => {
    const objToFlip =
      targetObj ??
      currentLoc.objects?.find(
        (o) =>
          (o.kind === 'exit' && (o.status === 'LOCKED' || o.status === 'JAMMED')) ||
          (o.kind === 'hazard' && o.status === 'INTACT') ||
          (o.kind === 'prop' && o.status === 'INTACT')
      );
    if (!objToFlip) return undefined;

    step4TargetLabel = objToFlip.name;
    if (objToFlip.kind === 'exit') {
      setRoomObjectStatus(currentLoc, objToFlip.id, 'OPEN');
      if (objToFlip.targetLocationId) {
        currentLoc.exitStatus[objToFlip.targetLocationId] = 'CLEAR';
      }
      deltas.push(`Opened ${objToFlip.name}`);
      step4Effects.push(`${objToFlip.name} OPEN`);
      return {
        shift: `${objToFlip.name} gives way cleanly and stays open.`,
        label: `${objToFlip.name} OPEN`,
      };
    }
    if (objToFlip.kind === 'hazard') {
      const nextStatus = /(cut|sever|wire|cable|snare|tripwire)/i.test(plan.rawInput)
        ? 'CUT'
        : 'DISABLED';
      setRoomObjectStatus(currentLoc, objToFlip.id, nextStatus);
      currentLoc.hazards = currentLoc.hazards.filter(
        (h) => h.toLowerCase() !== objToFlip.name.toLowerCase()
      );
      deltas.push(`${nextStatus === 'CUT' ? 'Cut' : 'Disabled'} ${objToFlip.name}`);
      step4Effects.push(`${objToFlip.name} ${nextStatus}`);
      return {
        shift: `${objToFlip.name} goes dead—the hazard is permanently neutralized.`,
        label: `${objToFlip.name} ${nextStatus}`,
      };
    }
    if (objToFlip.kind === 'fixture') {
      setRoomObjectStatus(currentLoc, objToFlip.id, 'CUT');
      currentLoc.lightingLevel = 'dark';
      currentLoc.lighting = 'Pitch Black — Cut Power';
      deltas.push(`Cut ${objToFlip.name} (Pitch Black)`);
      step4Effects.push('Lights CUT (Pitch Black)');
      return {
        shift: `${objToFlip.name} drops dark, plunging the room into pitch blackness.`,
        label: 'Lights CUT',
      };
    }
    setRoomObjectStatus(currentLoc, objToFlip.id, 'OPEN');
    deltas.push(`Opened ${objToFlip.name}`);
    step4Effects.push(`${objToFlip.name} OPEN`);
    return {
      shift: `${objToFlip.name} pops open cleanly.`,
      label: `${objToFlip.name} OPEN`,
    };
  };

  if (plan.intent === 'sabotage_lights') {
    const lightObj =
      (targetObj?.kind === 'fixture' ? targetObj : undefined) ??
      currentLoc.objects?.find((o) => o.kind === 'fixture');
    step4TargetLabel = lightObj?.name ?? 'Room Lighting';
    if (isSuccess || isMixed) {
      currentLoc.lightingLevel = 'dark';
      currentLoc.lighting = 'Pitch Black — Cut Power';
      if (lightObj) {
        const nextLightStatus = /(cut|wire|fuse|sever|breaker|power)/i.test(plan.rawInput)
          ? 'CUT'
          : 'BROKEN';
        setRoomObjectStatus(currentLoc, lightObj.id, nextLightStatus);
        step4Effects.push(`Lights ${nextLightStatus} (Pitch Black)`);
      } else {
        step4Effects.push('Pitch Black');
      }
      step4PhysicalOutcome = 'The lighting dies in a burst of sparks, plunging the room into pitch blackness.';
      physicalRoomShift = step4PhysicalOutcome;
      deltas.push('Lights killed (Pitch Black)');
      soundCue = 'chime';
      if (isMixed) {
        currentLoc.noise = 'LOUD';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      }
    } else {
      currentLoc.noise = 'LOUD';
      step4Effects.push('Lights intact', 'Room LOUD');
      step4PhysicalOutcome = 'The fixture stays lit and the clatter gives away your angle.';
      physicalRoomShift = step4PhysicalOutcome;
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`, 'Room LOUD');
      soundCue = 'danger';
    }
  } else if (plan.intent === 'move' && plan.targetLocationId) {
    const dest = locations.find((l) => l.id === plan.targetLocationId);
    if (dest && currentLoc.connections.includes(dest.id)) {
      step4TargetLabel = dest.name;
      if (isSuccess || isMixed) {
        if (currentLoc.exitStatus[dest.id] === 'LOCKED' || currentLoc.exitStatus[dest.id] === 'BLOCKED') {
          currentLoc.exitStatus[dest.id] = 'CLEAR';
          const exitObj = currentLoc.objects?.find((o) => o.kind === 'exit' && o.targetLocationId === dest.id);
          if (exitObj) setRoomObjectStatus(currentLoc, exitObj.id, 'OPEN');
          step4Effects.push(`${dest.name} Exit OPEN`);
        }
        wounds = wounds.filter((w) => w.code !== 'PINNED');
        currentLocationId = dest.id;
        dest.visited = true;
        dest.discovered = true;
        dest.connections.forEach((cid) => {
          const n = locations.find((l) => l.id === cid);
          if (n) n.discovered = true;
        });
        revealRoomEntitiesForCast(dest, 'spotted');
        combatState = dest.npcs.some(
          (n) =>
            n.status === 'ACTIVE' &&
            (n.entityType === 'MONSTER' ||
              (n.disposition === 'hostile' &&
                (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')))
        )
          ? 'COMBAT'
          : 'EXPLORATION';
        deltas.push(`Moved to ${dest.name}`);
        step4Effects.push(`Moved to ${dest.name}`);
        soundCue = 'chime';
        if (isMixed) {
          secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
          deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
          step4PhysicalOutcome = `You force through into ${dest.name}, leaving the doorway swinging loud behind you.`;
          physicalRoomShift = step4PhysicalOutcome;
        } else {
          step4PhysicalOutcome = `You clear the lane into ${dest.name} and drop behind ${dest.cover[0]?.toLowerCase() ?? 'cover'}.`;
        }
      } else {
        const stanceExtra = approach === 'desperate' ? 6 : 0;
        const dmg =
          (campaign.ruleset.lethality === 'brutal'
            ? 24
            : campaign.ruleset.lethality === 'forgiving'
              ? 12
              : 16) + stanceExtra;
        vitality = Math.max(0, vitality - dmg);
        playerAlreadyTookStep4Damage = true;
        currentLoc.distance = 'CLOSE';
        if (!hasWound(wounds, 'PINNED')) {
          const w = createWound('PINNED', campaign.turn + 1);
          wounds.push(w);
          woundDelta = 'PINNED';
          deltas.push('Wound: Pinned');
          step4Effects.push('PINNED');
        }
        step4PhysicalOutcome = `The exit toward ${dest.name} snaps shut under pressure, pinning you short of the threshold.`;
        physicalRoomShift = step4PhysicalOutcome;
        deltas.push(`-${dmg} ${campaign.ruleset.primaryMeterLabel}`);
        step4Effects.push(`-${dmg} VIT`);
        soundCue = 'danger';
      }
    }
  } else if (plan.intent === 'combat' || plan.intent === 'betray' || plan.intent === 'kidnap') {
    if (targetNpc && targetNpc.status === 'ACTIVE') {
      step4TargetLabel = targetNpc.name;
      ensureNpcStateMachine(targetNpc);
      escalateNpcAwareness(targetNpc, 'ENGAGED');
      if (targetNpc.memory) {
        targetNpc.memory.spottedPlayer = true;
        targetNpc.memory.threatenedByPlayer = true;
      }

      if (targetNpc.threatTag === 'UNARMED_CIVILIAN') {
        if (isSuccess || isMixed) {
          if (plan.intent === 'kidnap') {
            targetNpc.status = 'CAPTIVE';
            targetNpc.disposition = 'wary';
            targetNpc.posture = 'GRAPPLED';
            targetNpc.morale = 'PANICKED';
            newlyImpairedNpcIds.add(targetNpc.id);
            deltas.push(`Restrained ${targetNpc.name}`);
            step4Effects.push('CAPTIVE', 'GRAPPLED');
            step4PhysicalOutcome = `You lock ${targetNpc.name}'s wrists before they can bolt, forcing them down behind cover.`;
            step4SkipEnemyCounter = true;
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: targetNpc.status,
              awareness: targetNpc.awareness,
              posture: targetNpc.posture,
              morale: targetNpc.morale,
              gear: targetNpc.gear,
              tell: targetNpc.panicOrCombatTell,
              reaction: 'yields fast with trembling hands as you bind their wrists',
            };
          } else {
            applyNpcDamageAndMorale(targetNpc, 100);
            deltas.push(`Killed ${targetNpc.name}`);
            step4Effects.push('DEAD', 'Dropped evidence');
            const vac = handleNpcNeutralized({
              npc: targetNpc,
              loc: currentLoc,
              locations,
              deltas,
              secondaryMeter,
              secondaryMax: campaign.secondaryMeterMax,
              secondaryLabel: campaign.ruleset.secondaryMeterLabel,
            });
            secondaryMeter = vac.secondaryMeter;
            evidenceDropped = vac.evidenceText;
            physicalRoomShift = vac.reactionText;
            step4PhysicalOutcome = `You drop ${targetNpc.name} cleanly; ${vac.reactionText}`;
            step4SkipEnemyCounter = true;
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: 'DEAD',
              awareness: targetNpc.awareness,
              posture: targetNpc.posture,
              morale: targetNpc.morale,
              gear: targetNpc.gear,
              tell: targetNpc.panicOrCombatTell,
              reaction: 'collapses without a weapon to answer back',
            };
          }
          soundCue = 'chime';
        } else {
          // Missed unarmed civilian -> Step 5 handles their panic/flee cleanly ONCE (zero gunshot damage!)
          step4Effects.push('Missed');
          step4PhysicalOutcome = `Your grab slips past ${targetNpc.name}'s shoulder as they wrench clear.`;
          soundCue = 'danger';
        }
      } else {
        // ARMED / IMPROVISED / HEAVY ENFORCER / MONSTER
        revealRoomEntitiesForCast(currentLoc, 'combat');
        targetNpc.disposition = 'hostile';
        combatState = 'COMBAT';
        currentLoc.distance = plan.usesAmmo ? 'MID' : 'CLOSE';
        const isGrappleShove = intentBucket === 'GRAPPLE_SHOVE';
        const isDisarm = /\b(disarm|knock.*weapon|wrench.*gun|strip.*weapon)\b/i.test(plan.rawInput);
        const isPin = /\b(pin|wrestle|grapple|bind|restrain|chokehold)\b/i.test(plan.rawInput);
        const hasBlade =
          Boolean(findItemWithTag('BLADE', inventory, campaign.taggedInventory)) &&
          /(dirk|knife|dagger|blade|sword|stab|slash|cut|strike)/i.test(plan.rawInput);
        const hasBlunt =
          Boolean(findItemWithTag('BLUNT', inventory, campaign.taggedInventory)) &&
          /(wrench|baton|club|crowbar|smash|bash|hit|strike)/i.test(plan.rawInput);

        if (isSuccess) {
          const isCrit = effectiveRoll.tier === 'critical-success';
          const dmgDealt = isGrappleShove
            ? isCrit
              ? 35
              : 26
            : isCrit
              ? targetNpc.threatLevel === 'APEX' && !plan.usesAmmo && !hasBlade
                ? 85
                : 100
              : plan.usesAmmo
                ? 55
                : hasBlade
                  ? 50
                  : hasBlunt
                    ? 45
                    : 35;

          const { neutralized } = applyNpcDamageAndMorale(targetNpc, dmgDealt);

          if (plan.intent === 'kidnap' && !neutralized && (targetNpc.hp ?? 0) <= 50) {
            targetNpc.status = 'CAPTIVE';
            targetNpc.disposition = 'wary';
            targetNpc.posture = 'GRAPPLED';
            targetNpc.morale = 'PANICKED';
            newlyImpairedNpcIds.add(targetNpc.id);
            deltas.push(`Subdued ${targetNpc.name} (Captive)`);
            step4Effects.push('CAPTIVE', `-${dmgDealt} HP`);
            step4PhysicalOutcome = `You wrench ${targetNpc.name} down and lock their arms behind their back.`;
            step4SkipEnemyCounter = true;
            soundCue = 'chime';
          } else if (neutralized) {
            deltas.push(`Neutralized ${targetNpc.name}`);
            step4Effects.push('DEAD', `-${dmgDealt} HP`);
            const vac = handleNpcNeutralized({
              npc: targetNpc,
              loc: currentLoc,
              locations,
              deltas,
              secondaryMeter,
              secondaryMax: campaign.secondaryMeterMax,
              secondaryLabel: campaign.ruleset.secondaryMeterLabel,
            });
            secondaryMeter = vac.secondaryMeter;
            evidenceDropped = vac.evidenceText;
            physicalRoomShift = vac.reactionText;
            step4PhysicalOutcome = `${targetNpc.name} goes down hard and stays down. ${vac.reactionText}`;
            step4SkipEnemyCounter = true;
            soundCue = 'chime';
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.species ?? targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: 'DEAD',
              awareness: targetNpc.awareness,
              posture: targetNpc.posture,
              morale: targetNpc.morale,
              gear: targetNpc.gear,
              tell: targetNpc.panicOrCombatTell,
              reaction: 'drops hard to the floor, weapon clattering aside',
            };
          } else if (isGrappleShove) {
            const nextPosture =
              isDisarm || (isCrit && targetNpc.entityType !== 'MONSTER')
                ? 'DISARMED'
                : isPin
                  ? 'GRAPPLED'
                  : 'PRONE';
            targetNpc.posture = nextPosture;
            targetNpc.morale = targetNpc.morale === 'STEADY' ? 'SHAKEN' : targetNpc.morale;
            newlyImpairedNpcIds.add(targetNpc.id);
            currentLoc.distance = 'CLOSE';
            playerCover = 'EXPOSED';
            deltas.push(`${targetNpc.name} ${nextPosture.toLowerCase()} (-${dmgDealt} HP)`);
            step4Effects.push(nextPosture, `-${dmgDealt} HP`);
            step4PhysicalOutcome =
              nextPosture === 'DISARMED'
                ? `You wrench ${targetNpc.name}'s weapon loose—it skids across ${currentLoc.name} as they stagger off balance.`
                : nextPosture === 'GRAPPLED'
                  ? `You drive ${targetNpc.name} hard against ${currentLoc.cover[0]?.toLowerCase() ?? 'the bulkhead'}, locking their arms tight.`
                  : `You slam straight through ${targetNpc.name}, driving them flat onto the deck of ${currentLoc.name}.`;
            physicalRoomShift = step4PhysicalOutcome;
            soundCue = 'chime';
          } else {
            deltas.push(`Hit ${targetNpc.name} (-${dmgDealt} HP)`);
            step4Effects.push(`-${dmgDealt} HP`);
            step4PhysicalOutcome = `Your strike catches ${targetNpc.name} squarely, driving them back off their firing line.`;
            physicalRoomShift = `${targetNpc.name} staggers back bleeding toward ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}.`;
            soundCue = 'chime';
          }
        } else if (isMixed) {
          const dmgDealt = isGrappleShove ? 22 : 30;
          const { neutralized } = applyNpcDamageAndMorale(targetNpc, dmgDealt);
          if (neutralized) {
            deltas.push(`Neutralized ${targetNpc.name}`);
            step4Effects.push('DEAD', `-${dmgDealt} HP`);
            const vac = handleNpcNeutralized({
              npc: targetNpc,
              loc: currentLoc,
              locations,
              deltas,
              secondaryMeter,
              secondaryMax: campaign.secondaryMeterMax,
              secondaryLabel: campaign.ruleset.secondaryMeterLabel,
            });
            secondaryMeter = vac.secondaryMeter;
            evidenceDropped = vac.evidenceText;
            physicalRoomShift = vac.reactionText;
            step4PhysicalOutcome = `You finish ${targetNpc.name} in a messy exchange. ${vac.reactionText}`;
            // On mixed kill, player still takes a parting graze
            const graze = 12;
            vitality = Math.max(0, vitality - graze);
            playerAlreadyTookStep4Damage = true;
            deltas.push(`-${graze} ${campaign.ruleset.primaryMeterLabel}`);
            step4Effects.push(`-${graze} VIT`);
            step4SkipEnemyCounter = true;
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.species ?? targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: 'DEAD',
              awareness: targetNpc.awareness,
              posture: targetNpc.posture,
              morale: targetNpc.morale,
              gear: targetNpc.gear,
              tell: targetNpc.panicOrCombatTell,
              reaction: 'drops hard after a wild parting swing',
            };
          } else if (isGrappleShove) {
            const nextPosture = isDisarm ? 'DISARMED' : 'PRONE';
            targetNpc.posture = nextPosture;
            newlyImpairedNpcIds.add(targetNpc.id);
            currentLoc.distance = 'CLOSE';
            playerCover = 'EXPOSED';
            // Rough collision bruise on mixed tackle (NOT a gunshot!)
            const collisionScrape = 12;
            vitality = Math.max(0, vitality - collisionScrape);
            playerAlreadyTookStep4Damage = true;
            deltas.push(
              `${targetNpc.name} ${nextPosture.toLowerCase()} (-${dmgDealt} HP)`,
              `-${collisionScrape} ${campaign.ruleset.primaryMeterLabel}`
            );
            step4Effects.push(nextPosture, `-${dmgDealt} HP`, `-${collisionScrape} VIT`);
            step4PhysicalOutcome = `You drag ${targetNpc.name} hard onto the floor at close quarters, bruising your shoulder against the steel.`;
            physicalRoomShift = step4PhysicalOutcome;
          } else {
            deltas.push(`Hit ${targetNpc.name} (-${dmgDealt} HP)`);
            step4Effects.push(`-${dmgDealt} HP`);
            step4PhysicalOutcome = `Your blow connects with ${targetNpc.name}, leaving your flank open for an instant.`;
          }
          soundCue = 'danger';
        } else {
          // Missed combat strike -> Step 5 executes the enemy's real counter-turn!
          currentLoc.distance = 'CLOSE';
          playerCover = 'EXPOSED';
          step4Effects.push('Missed', 'EXPOSED');
          step4PhysicalOutcome = isGrappleShove
            ? `Your lunge shears past ${targetNpc.name}, throwing your weight wide open in the lane.`
            : `Your strike misses ${targetNpc.name}, leaving you exposed at close range.`;
          soundCue = 'danger';
        }
      }
    } else {
      step4Effects.push('No active target');
      step4PhysicalOutcome = `You sweep ${currentLoc.name} with weapon ready; no active target remains standing.`;
      physicalRoomShift = step4PhysicalOutcome;
    }
  } else if (plan.intent === 'search' || plan.intent === 'rob') {
    const weaknessNotes = revealRoomEntitiesForCast(currentLoc, 'observed');
    if (weaknessNotes.length > 0) deltas.push(...weaknessNotes);
    const looseDrop = currentLoc.droppedLoot.find((d) => !d.collected);
    const hiddenClue = currentLoc.clues.find((c) => !c.discovered);

    if (isSuccess || isMixed) {
      const searchedObj =
        (targetObj?.kind === 'prop' ? targetObj : undefined) ??
        currentLoc.objects?.find((o) => o.kind === 'prop' && o.status === 'INTACT');
      if (searchedObj) {
        setRoomObjectStatus(currentLoc, searchedObj.id, 'SEARCHED');
        step4TargetLabel = searchedObj.name;
        step4Effects.push(`${searchedObj.name} SEARCHED`);
      }
      if (looseDrop) {
        looseDrop.collected = true;
        inventory.push(looseDrop.title);
        discoveredClues.push(`${looseDrop.title}: ${looseDrop.detail}`);
        deltas.push(`Looted ${looseDrop.title}`);
        step4Effects.push(`Looted ${looseDrop.title}`);
        evidenceDropped = `${looseDrop.title}: ${looseDrop.detail}`;
        step4PhysicalOutcome = `You scoop up ${looseDrop.title.toLowerCase()} cleanly from the floor.`;
        if (looseDrop.itemType === 'gear' || looseDrop.itemType === 'legacy') {
          supplies += 1;
          ammo += 2;
          deltas.push('+1 Supply', '+2 Ammo');
        }
      } else if (hiddenClue) {
        hiddenClue.discovered = true;
        discoveredClues.push(`${hiddenClue.title}: ${hiddenClue.detail}`);
        deltas.push(`Clue: ${hiddenClue.title}`);
        step4Effects.push(`Found ${hiddenClue.title}`);
        evidenceDropped = `${hiddenClue.title}: ${hiddenClue.detail}`;
        step4PhysicalOutcome = `You uncover ${hiddenClue.title.toLowerCase()} tucked behind ${currentLoc.cover[0]?.toLowerCase() ?? 'the frame'}.`;
        if (hiddenClue.linkedLocationId) {
          const linked = locations.find((l) => l.id === hiddenClue.linkedLocationId);
          if (linked) {
            linked.discovered = true;
            deltas.push(`Charted ${linked.name}`);
          }
        }
      } else {
        const gain = 6 + Math.floor(rng() * 8);
        currency += gain;
        supplies += 1;
        deltas.push(`+${gain} ${campaign.world.currencyName}`, '+1 Supply');
        step4Effects.push(`+${gain} ${campaign.world.currencyName}`, '+1 Supply');
        step4PhysicalOutcome = `You turn up usable stock and spare ${campaign.world.currencyName.toLowerCase()} tucked inside the compartment.`;
      }
      soundCue = 'chime';
      if (isMixed) {
        currentLoc.noise = 'ALERT';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
        physicalRoomShift = 'Metal clinks sharp as you pocket the find, carrying across the room.';
      }
    } else {
      currentLoc.noise = 'LOUD';
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`, 'Room LOUD');
      step4Effects.push('Search blown', 'Room LOUD');
      step4PhysicalOutcome = `You knock over ${currentLoc.hazards[0]?.toLowerCase() ?? 'loose debris'}, spoiling the search and broadcasting your position.`;
      physicalRoomShift = step4PhysicalOutcome;
      soundCue = 'danger';
    }
  } else if (plan.intent === 'recover') {
    step4TargetLabel = 'Self';
    if (isSuccess || isMixed) {
      const heal = isSuccess ? 28 : 20;
      vitality = Math.min(campaign.maxVitality, vitality + heal);
      deltas.push(`+${heal} ${campaign.ruleset.primaryMeterLabel}`);
      step4Effects.push(`+${heal} VIT`);
      const bleedIdx = wounds.findIndex((w) => w.code === 'BLEEDING');
      if (bleedIdx >= 0) {
        wounds.splice(bleedIdx, 1);
        deltas.push('Stopped Bleeding');
        step4Effects.push('Stopped Bleeding');
      } else if (wounds.length > 0 && isSuccess) {
        const removed = wounds.pop()!;
        deltas.push(`Treated ${removed.label}`);
        step4Effects.push(`Treated ${removed.label}`);
      }
      step4PhysicalOutcome = 'Tightly bound gauze holds steady under pressure behind cover.';
      physicalRoomShift = step4PhysicalOutcome;
      soundCue = 'chime';
      if (isMixed) {
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      }
    } else {
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      step4Effects.push('Field aid failed');
      step4PhysicalOutcome = 'The dressing slips loose in your slick hands as pressure tightens across the room.';
      physicalRoomShift = step4PhysicalOutcome;
      soundCue = 'danger';
    }
  } else if (plan.intent === 'parley') {
    if (targetNpc && targetNpc.status === 'ACTIVE' && targetNpc.entityType === 'MONSTER') {
      step4TargetLabel = targetNpc.name;
      targetNpc.encountered = true;
      targetNpc.heardRumor = false;
      targetNpc.lastKnownRoomName = currentLoc.name;
      if (isSuccess) {
        combatState = 'EXPLORATION';
        Object.keys(currentLoc.exitStatus).forEach((eid) => {
          if (currentLoc.exitStatus[eid] === 'GUARDED') currentLoc.exitStatus[eid] = 'CLEAR';
        });
        if (targetNpc.weakness) {
          appendDiscoveredFact(targetNpc, `Weakness confirmed: ${targetNpc.weakness}`);
        }
        targetNpc.posture = 'IN_COVER';
        deltas.push(`${targetNpc.name} lured off-line`);
        step4Effects.push('Lured off-line');
        step4PhysicalOutcome = `${targetNpc.name} recoils from the lure and slinks clear of the exit lane.`;
        physicalRoomShift = step4PhysicalOutcome;
        step4SkipEnemyCounter = true;
        soundCue = 'chime';
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.species ?? targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
          awareness: targetNpc.awareness,
          posture: targetNpc.posture,
          morale: targetNpc.morale,
          gear: targetNpc.gear,
          tell: targetNpc.calmTell,
          reaction: 'fixes on the distraction and backs off from your angle',
        };
      } else if (isMixed) {
        deltas.push(`${targetNpc.name} hesitates briefly`);
        step4Effects.push('Monster hesitates');
        step4PhysicalOutcome = `${targetNpc.name} snaps toward the distraction for a heartbeat before circling back.`;
        physicalRoomShift = step4PhysicalOutcome;
        step4SkipEnemyCounter = true;
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.species ?? targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
          awareness: targetNpc.awareness,
          posture: targetNpc.posture,
          morale: targetNpc.morale,
          gear: targetNpc.gear,
          tell: targetNpc.panicOrCombatTell,
          reaction: 'pauses mid-stalk, jaws working as it narrows the gap',
        };
      } else {
        targetNpc.disposition = 'hostile';
        escalateNpcAwareness(targetNpc, 'ENGAGED');
        if (targetNpc.memory) {
          targetNpc.memory.spottedPlayer = true;
          targetNpc.memory.threatenedByPlayer = true;
        }
        currentLoc.noise = 'LOUD';
        combatState = 'COMBAT';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`${targetNpc.name} lunges`, `+1 ${campaign.ruleset.secondaryMeterLabel}`);
        step4Effects.push('Lure failed');
        step4PhysicalOutcome = `${targetNpc.name} ignores the distraction and locks straight onto your cover.`;
        physicalRoomShift = step4PhysicalOutcome;
        soundCue = 'danger';
      }
    } else if (targetNpc && targetNpc.status === 'ACTIVE') {
      step4TargetLabel = targetNpc.name;
      ensureNpcStateMachine(targetNpc);
      targetNpc.encountered = true;
      targetNpc.heardRumor = false;
      targetNpc.lastKnownRoomName = currentLoc.name;
      if (targetNpc.motive) {
        appendDiscoveredFact(targetNpc, `Motive: ${targetNpc.motive}`);
      }
      if (isSuccess) {
        targetNpc.disposition = 'allied';
        if (targetNpc.memory) targetNpc.memory.helpedByPlayer = true;
        targetNpc.morale = 'STEADY';
        combatState = 'EXPLORATION';
        if (targetNpc.knownClues?.[0]) {
          appendDiscoveredFact(targetNpc, `Intel shared: ${targetNpc.knownClues[0]}`);
        }
        Object.keys(currentLoc.exitStatus).forEach((eid) => {
          if (currentLoc.exitStatus[eid] === 'GUARDED') currentLoc.exitStatus[eid] = 'CLEAR';
        });
        deltas.push(`${targetNpc.name} convinced`);
        step4Effects.push('Convinced (Allied)');
        step4PhysicalOutcome = `Your leverage holds; ${targetNpc.name} eases off the doorway and clears the lane.`;
        step4SkipEnemyCounter = true;
        soundCue = 'chime';
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
          awareness: targetNpc.awareness,
          posture: targetNpc.posture,
          morale: targetNpc.morale,
          gear: targetNpc.gear,
          tell: targetNpc.calmTell,
          reaction: 'lowers their stance and steps off the exit line',
          spokenLine: buildNpcSpokenReply({
            npc: targetNpc,
            loc: currentLoc,
            locations,
            rawInput: plan.rawInput,
            mode: 'convinced',
          }),
        };
      } else if (isMixed) {
        targetNpc.disposition = 'neutral';
        escalateNpcAwareness(targetNpc, 'SUSPICIOUS');
        deltas.push(`${targetNpc.name} demands leverage`);
        step4Effects.push('Demands leverage');
        step4PhysicalOutcome = `${targetNpc.name} hears you out but keeps one hand near their belt until you offer concrete leverage.`;
        step4SkipEnemyCounter = true;
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
          awareness: targetNpc.awareness,
          posture: targetNpc.posture,
          morale: targetNpc.morale,
          gear: targetNpc.gear,
          tell: targetNpc.calmTell,
          reaction: 'hesitates, keeping one hand close to their gear until you sweeten the deal',
          spokenLine: buildNpcSpokenReply({
            npc: targetNpc,
            loc: currentLoc,
            locations,
            rawInput: plan.rawInput,
            mode: 'mixed',
          }),
        };
      } else {
        targetNpc.disposition = 'hostile';
        escalateNpcAwareness(targetNpc, 'ENGAGED');
        if (targetNpc.memory) {
          targetNpc.memory.spottedPlayer = true;
          targetNpc.memory.threatenedByPlayer = true;
        }
        currentLoc.noise = 'LOUD';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`${targetNpc.name} hostile`, `+1 ${campaign.ruleset.secondaryMeterLabel}`);
        step4Effects.push('Talk collapsed (Hostile)');
        soundCue = 'danger';
        if (targetNpc.threatTag === 'ARMED_GUARD' || targetNpc.threatTag === 'HEAVY_ENFORCER') {
          combatState = 'COMBAT';
        }
        step4PhysicalOutcome = 'Talk breaks down; the room shifts immediately to hostile footing.';
        physicalRoomShift = step4PhysicalOutcome;
        step4SkipEnemyCounter = true;
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
          awareness: targetNpc.awareness,
          posture: targetNpc.posture,
          morale: targetNpc.morale,
          gear: targetNpc.gear,
          tell: targetNpc.panicOrCombatTell,
          reaction: 'snaps back in anger and raises the alarm',
          spokenLine: buildNpcSpokenReply({
            npc: targetNpc,
            loc: currentLoc,
            locations,
            rawInput: plan.rawInput,
            mode: 'hostile',
          }),
        };
      }
    } else {
      step4Effects.push('Empty room');
      step4PhysicalOutcome = 'Your voice carries through the empty space with no answer.';
      physicalRoomShift = step4PhysicalOutcome;
    }
  } else {
    // Stealth / Position, Craft / Manipulate, or General stunt/tactical move
    if (isSuccess) {
      if (plan.intent === 'craft' || intentBucket === 'MANIPULATE') {
        const flipped = flipManipulatedObject();
        Object.keys(currentLoc.exitStatus).forEach((eid) => {
          if (currentLoc.exitStatus[eid] === 'LOCKED' || currentLoc.exitStatus[eid] === 'BLOCKED') {
            currentLoc.exitStatus[eid] = 'CLEAR';
            const eObj = currentLoc.objects?.find((o) => o.kind === 'exit' && o.targetLocationId === eid);
            if (eObj && eObj.status !== 'OPEN') setRoomObjectStatus(currentLoc, eObj.id, 'OPEN');
          }
        });
        if (!flipped) {
          deltas.push('Bypassed lock / mechanism');
          step4Effects.push('Mechanism bypassed');
        }
        step4PhysicalOutcome = flipped?.shift ?? 'The latch clicks free cleanly, clearing the blocked route.';
        physicalRoomShift = step4PhysicalOutcome;
      } else if (plan.intent === 'stealth') {
        wounds = wounds.filter((w) => w.code !== 'PINNED');
        combatState = 'EXPLORATION';
        currentLoc.distance = 'FAR';
        deltas.push('Broke line of sight');
        step4Effects.push('Hidden (FAR)', 'SOLID_COVER');
        step4PhysicalOutcome = `You slip behind ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}, breaking every direct sightline.`;
        physicalRoomShift = step4PhysicalOutcome;
      } else {
        deltas.push('Secured stronger position');
        step4Effects.push('Position gained');
        step4PhysicalOutcome = `You shift fast along ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}, taking the cleaner angle across ${currentLoc.name}.`;
        physicalRoomShift = step4PhysicalOutcome;
      }
      soundCue = 'chime';
    } else if (isMixed) {
      let flipped: { shift: string; label: string } | undefined;
      if (plan.intent === 'craft' || intentBucket === 'MANIPULATE') {
        flipped = flipManipulatedObject();
      }
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      if (!flipped) step4Effects.push('Noisy recovery');
      step4PhysicalOutcome = flipped
        ? `${flipped.shift} The strain rings loud across ${currentLoc.name}.`
        : `You scrape through the move, though ${currentLoc.hazards[0]?.toLowerCase() ?? 'loose footing'} forces a noisy recovery.`;
      physicalRoomShift = step4PhysicalOutcome;
    } else {
      const dmg =
        (campaign.ruleset.lethality === 'brutal'
          ? 18
          : campaign.ruleset.lethality === 'forgiving'
            ? 12
            : 15) + (approach === 'desperate' ? 6 : 0);
      vitality = Math.max(0, vitality - dmg);
      playerAlreadyTookStep4Damage = true;
      currentLoc.noise = approach === 'careful' ? 'QUIET' : 'ALERT';
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`-${dmg} ${campaign.ruleset.primaryMeterLabel}`, `+1 ${campaign.ruleset.secondaryMeterLabel}`);
      step4Effects.push(`-${dmg} VIT`, 'EXPOSED');
      if (campaign.ruleset.lingeringWounds && effectiveRoll.tier === 'critical-failure') {
        const inflicted = pickInflictedWound(plan.intent, true, wounds, campaign.turn + 1, rng);
        wounds.push(inflicted);
        woundDelta = inflicted.label;
        deltas.push(`Wound: ${inflicted.label}`);
        step4Effects.push(`Wound: ${inflicted.label}`);
      }
      step4PhysicalOutcome = plan.isStunt
        ? 'Your footing shears out mid-stunt, leaving you sprawled in plain sight.'
        : `You lose traction across ${currentLoc.hazards[0]?.toLowerCase() ?? 'the rough ground'} and expose your flank.`;
      physicalRoomShift = step4PhysicalOutcome;
      soundCue = 'danger';
    }
  }

  // --- DEVIL'S BARGAIN PAINFUL COST (APPLIED ONCE) ---
  if (acceptBargain) {
    secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 2);
    if (!hasWound(wounds, 'GRAZED')) {
      wounds.push(createWound('GRAZED', campaign.turn + 1));
    }
    if (clocks.length > 0 && clocks[0].filled < clocks[0].segments) {
      clocks[0].filled += 1;
    }
    devilsBargainCost = `+2 ${campaign.ruleset.secondaryMeterLabel}, Grazed wound, +1 Clock`;
    deltas.push(`Devil's Bargain (${devilsBargainCost})`);
    step4Effects.push("Devil's Bargain");
  }

  // --- BLEEDING DRAIN & BLOOD TRAIL (APPLIED ONCE PER RISKY TURN) ---
  const activeLocNow = locations.find((l) => l.id === currentLocationId) ?? currentLoc;
  if (hasWound(wounds, 'BLEEDING')) {
    vitality = Math.max(0, vitality - 8);
    activeLocNow.bloodTrail = true;
    deltas.push(`Bleeding (-8 ${campaign.ruleset.primaryMeterLabel}, blood trail)`);
    soundCue = 'danger';
  }

  // ============================================================================
  // STEP 5 — REAL ENEMY COUNTER-TURN & WORLD TICK (BASED ON POST-STEP-4 STATE)
  // ============================================================================
  let enemyCounterSummary: string | undefined;
  let enemyCounterSpokenLine: string | undefined;
  let enemyCounterActor: TurnEventPacket['enemyCounterActor'];
  let counterShort = 'None';

  const pickCounterActor = (loc: LocationNode): LocationNpc | undefined => {
    // Prefer the player's target if they are still ACTIVE in this room
    if (
      targetNpc &&
      targetNpc.status === 'ACTIVE' &&
      loc.npcs.some((n) => n.id === targetNpc.id)
    ) {
      return targetNpc;
    }
    const active = loc.npcs.filter((n) => n.status === 'ACTIVE');
    return (
      active.find((n) => n.entityType === 'MONSTER') ??
      active.find((n) => n.threatTag === 'HEAVY_ENFORCER') ??
      active.find((n) => n.threatTag === 'ARMED_GUARD') ??
      active.find((n) => n.threatTag === 'IMPROVISED_DEFENDER') ??
      active[0]
    );
  };

  if (plan.isStunt) {
    activeLocNow.noise = 'LOUD';
    deltas.push('Cover blown (loud stunt)');
    if (isSuccess) {
      physicalRoomShift = `Your boots slam down across the open floor of ${activeLocNow.name}—cover completely blown.`;
    }
  }

  const counterActor = !step4SkipEnemyCounter ? pickCounterActor(activeLocNow) : undefined;
  const isCombatIntent =
    plan.intent === 'combat' || plan.intent === 'betray' || plan.intent === 'kidnap';

  if (counterActor) {
    ensureNpcStateMachine(counterActor);
    const wasAlreadyEngaged = counterActor.awareness === 'ENGAGED';
    const weapon = counterActor.gear.split(',')[0].trim().toLowerCase();
    const isArmedHuman =
      counterActor.entityType !== 'MONSTER' &&
      (counterActor.threatTag === 'ARMED_GUARD' ||
        counterActor.threatTag === 'HEAVY_ENFORCER' ||
        counterActor.threatTag === 'IMPROVISED_DEFENDER');

    const npcThreatDmg =
      counterActor.entityType === 'MONSTER'
        ? counterActor.threatLevel === 'APEX'
          ? 36
          : counterActor.threatLevel === 'HIGH'
            ? 30
            : counterActor.threatLevel === 'MODERATE'
              ? 25
              : 18
        : counterActor.threatTag === 'HEAVY_ENFORCER'
          ? 32
          : counterActor.threatTag === 'ARMED_GUARD'
            ? 26
            : 18;

    const recordCounterActor = (
      reaction: string,
      summary: string,
      shortLabel: string,
      spokenLine?: string
    ) => {
      enemyCounterSummary = summary;
      enemyCounterSpokenLine = spokenLine;
      counterShort = shortLabel;
      enemyCounterActor = {
        name: counterActor.name,
        role: counterActor.species ?? counterActor.role,
        entityType: counterActor.entityType,
        threatTag: counterActor.threatTag,
        status: counterActor.status,
        awareness: counterActor.awareness,
        posture: counterActor.posture,
        morale: counterActor.morale,
        gear: counterActor.gear,
      };
      npcBeat = {
        name: counterActor.name,
        role: counterActor.species ?? counterActor.role,
        threatTag: counterActor.threatTag,
        disposition: counterActor.disposition,
        status: counterActor.status,
        awareness: counterActor.awareness,
        posture: counterActor.posture,
        morale: counterActor.morale,
        gear: counterActor.gear,
        tell: counterActor.panicOrCombatTell,
        reaction,
        spokenLine,
      };
    };

    // CASE 5A: PRONE / DISARMED / GRAPPLED — MUST spend counter-turn scrambling/recovering (CANNOT shoot!)
    if (
      counterActor.posture === 'PRONE' ||
      counterActor.posture === 'DISARMED' ||
      counterActor.posture === 'GRAPPLED'
    ) {
      const impairedThisTurn = newlyImpairedNpcIds.has(counterActor.id);
      if (counterActor.posture === 'PRONE') {
        if (impairedThisTurn) {
          recordCounterActor(
            `scrambles hard across the floor, fighting to haul ${withArticle(weapon, true)} back in line`,
            `${counterActor.name} hits the deck hard and scrambles for footing—unable to return fire on this beat.`,
            `Scrambles for ${weapon}`
          );
        } else {
          counterActor.posture = 'STANDING';
          recordCounterActor(
            `hauls upright onto shaking boots, chest heaving without a clean shot`,
            `${counterActor.name} scrambles back onto their feet, burning the beat just to regain balance.`,
            'Scrambles back upright'
          );
        }
      } else if (counterActor.posture === 'DISARMED') {
        if (impairedThisTurn) {
          recordCounterActor(
            `dives across the floor after their skidding ${weapon}, completely empty-handed`,
            `${counterActor.name} lunges after their dropped ${weapon}, completely unable to shoot back.`,
            `Dives for ${weapon}`
          );
        } else {
          counterActor.posture = 'IN_COVER';
          recordCounterActor(
            `snatches ${withArticle(weapon, true)} back behind cover without a firing angle`,
            `${counterActor.name} scoops up ${withArticle(weapon, true)} and ducks behind cover without getting a shot off.`,
            `Recovers ${weapon}`
          );
        }
      } else {
        // GRAPPLED
        if (isFail) {
          counterActor.posture = 'STANDING';
          recordCounterActor(
            'wrenches free of your hold and staggers a pace back',
            `${counterActor.name} twists clear of your grip, stumbling back out of reach.`,
            'Breaks grapple'
          );
        } else {
          recordCounterActor(
            `strains hard against your hold with breath knocked thin`,
            `${counterActor.name} thrashes against your lock, unable to bring ${withArticle(weapon, true)} to bear.`,
            'Struggles in grapple'
          );
        }
      }
    }
    // CASE 5B: UNARMED CIVILIAN — Ducks behind cover, bolts for an exit, or yells ONCE (never repeats panic lines or pulls a rifle!)
    else if (counterActor.threatTag === 'UNARMED_CIVILIAN') {
      const inDanger =
        isCombatIntent ||
        isFail ||
        plan.isLoud ||
        plan.isStunt ||
        counterActor.memory?.threatenedByPlayer;
      if (inDanger) {
        const alreadyYelled = alreadyPanickedBeforeStep4.has(counterActor.id);
        if (counterActor.memory) {
          counterActor.memory.spottedPlayer = true;
          counterActor.memory.threatenedByPlayer = true;
        }
        escalateNpcAwareness(counterActor, 'ENGAGED');

        if (isCombatIntent && isFail) {
          activeLocNow.noise = 'LOUD';
          const escapeId = activeLocNow.connections[0];
          const escapeLoc = locations.find((l) => l.id === escapeId);
          counterActor.disposition = 'hostile';
          counterActor.morale = 'FLEEING';
          secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
          deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
          soundCue = 'danger';
          if (escapeLoc) {
            activeLocNow.npcs = activeLocNow.npcs.filter((n) => n.id !== counterActor.id);
            counterActor.status = 'FLED';
            counterActor.encountered = true;
            counterActor.fledToRoomName = escapeLoc.name;
            counterActor.lastKnownRoomName = escapeLoc.name;
            appendDiscoveredFact(counterActor, `Fled toward ${escapeLoc.name} raising the alarm`);
            escapeLoc.npcs.push(counterActor);
            escapeLoc.noise = 'LOUD';
            deltas.push(`${counterActor.name} fled to ${escapeLoc.name}`, 'Room LOUD');
            physicalRoomShift = `${counterActor.name} bolts toward ${escapeLoc.name}, shouting for armed guards.`;
            recordCounterActor(
              `bolts toward ${escapeLoc.name}, shouting for armed guards`,
              `${counterActor.name} tears clear and sprints into ${escapeLoc.name}, yelling for the watch.`,
              `Bolts to ${escapeLoc.name}`,
              alreadyYelled ? undefined : `"Watch! Someone's loose in ${activeLocNow.name}!"`
            );
          } else {
            counterActor.posture = 'IN_COVER';
            deltas.push(`${counterActor.name} screamed for guards`, 'Room LOUD');
            physicalRoomShift = `${counterActor.name} scrambles behind cover shouting for nearby guards.`;
            recordCounterActor(
              'ducks behind cover and yells for nearby guards',
              `${counterActor.name} throws themselves behind cover, shouting for help.`,
              'Ducks & yells for help',
              alreadyYelled ? undefined : `"Help! Watch—over here!"`
            );
          }
        } else if (!alreadyYelled) {
          counterActor.posture = 'IN_COVER';
          counterActor.morale = 'PANICKED';
          activeLocNow.noise = plan.isStunt || plan.isLoud ? 'LOUD' : 'ALERT';
          recordCounterActor(
            'flinches behind cover and cries out toward the corridor',
            `${counterActor.name} drops behind cover and shouts a warning toward the nearest corridor.`,
            'Ducks behind cover & yells',
            `"Watch! Someone's in ${activeLocNow.name}!"`
          );
          soundCue = 'danger';
        } else {
          // Already yelled once earlier — ducks silently behind cover instead of repeating panic lines!
          counterActor.posture = 'IN_COVER';
          counterActor.morale = 'PANICKED';
          recordCounterActor(
            'stays pressed flat behind cover with hands over their head',
            `${counterActor.name} stays hunkered flat behind cover, trying to stay out of the crossfire.`,
            'Hunkers behind cover'
          );
        }
      }
    }
    // CASE 5C: MONSTER — Recoils from FIRE/LIGHT weakness, or tracks blood/noise & lunges aggressively
    else if (counterActor.entityType === 'MONSTER') {
      const hitWeakness =
        playerUsedFireOrLight &&
        Boolean(
          counterActor.weakness &&
            /(fire|light|flare|flame|torch|bright|heat|flash|glare)/i.test(counterActor.weakness)
        );

      if (hitWeakness) {
        counterActor.morale = 'SHAKEN';
        counterActor.posture = 'IN_COVER';
        if (counterActor.weakness) {
          appendDiscoveredFact(counterActor, `Recoils from weakness: ${counterActor.weakness}`);
        }
        deltas.push(`${counterActor.name} recoils from fire/light`);
        recordCounterActor(
          'shrieks and recoils back into shadow from the glare',
          `${counterActor.name} shrieks and backs away from the fire and bright glare, losing its lunge.`,
          'Recoils from fire/light'
        );
      } else if (plan.intent === 'stealth' && isSuccess) {
        recordCounterActor(
          'sniffs past your old angle and prowls toward the far wall',
          `${counterActor.name} sweeps past your cover without catching your scent.`,
          'Loses your scent'
        );
      } else if (
        wasAlreadyEngaged ||
        isCombatIntent ||
        isFail ||
        isMixed ||
        plan.isStunt ||
        plan.isLoud ||
        activeLocNow.bloodTrail
      ) {
        counterActor.disposition = 'hostile';
        escalateNpcAwareness(counterActor, 'ENGAGED');
        if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        combatState = 'COMBAT';

        if (isFail && !playerAlreadyTookStep4Damage) {
          const lethalityOffset =
            campaign.ruleset.lethality === 'brutal'
              ? 6
              : campaign.ruleset.lethality === 'forgiving'
                ? -5
                : 0;
          const desperateOffset = approach === 'desperate' ? 5 : 0;
          const taken = Math.max(18, Math.min(40, npcThreatDmg + lethalityOffset + desperateOffset));
          vitality = Math.max(0, vitality - taken);
          activeLocNow.distance = 'CLOSE';
          activeLocNow.noise = 'LOUD';
          deltas.push(`-${taken} ${campaign.ruleset.primaryMeterLabel}`);
          if (campaign.ruleset.lingeringWounds) {
            const inflicted = pickInflictedWound(
              plan.intent,
              effectiveRoll.tier === 'critical-failure',
              wounds,
              campaign.turn + 1,
              rng
            );
            wounds.push(inflicted);
            woundDelta = inflicted.label;
            deltas.push(`Wound: ${inflicted.label}`);
          }
          soundCue = 'danger';
          const atkDesc = counterActor.attackStyle?.toLowerCase() ?? 'lunges savagely from cover';
          recordCounterActor(
            atkDesc,
            `${counterActor.name} lunges out of cover and tears into your exposed flank (-${taken} ${campaign.ruleset.primaryMeterLabel}).`,
            `Lunges (-${taken} VIT)`
          );
        } else if (isMixed && !playerAlreadyTookStep4Damage && (isCombatIntent || plan.isStunt)) {
          const grazeBase = Math.round(npcThreatDmg * 0.55);
          const taken = Math.max(
            12,
            Math.min(18, grazeBase - (campaign.ruleset.lethality === 'forgiving' ? 3 : 0))
          );
          vitality = Math.max(0, vitality - taken);
          deltas.push(`-${taken} ${campaign.ruleset.primaryMeterLabel}`);
          soundCue = 'danger';
          recordCounterActor(
            `rakes across your guard while closing distance`,
            `${counterActor.name} slashes back across your guard before darting low into shadow.`,
            `Grazing lunge (-${taken} VIT)`
          );
        } else {
          activeLocNow.distance = 'CLOSE';
          const trackReason = activeLocNow.bloodTrail
            ? 'locks onto your fresh blood trail and closes the gap'
            : 'coils low along the flank, tracking every shift of your boots';
          recordCounterActor(
            trackReason,
            `${counterActor.name} ${trackReason}.`,
            activeLocNow.bloodTrail ? 'Tracks blood trail' : 'Stalks closer'
          );
        }
      }
    }
    // CASE 5D: ARMED HUMAN (GUARD / ENFORCER / IMPROVISED DEFENDER) — Standing or In Cover
    else if (isArmedHuman) {
      if (plan.intent === 'stealth' && isSuccess) {
        recordCounterActor(
          `sweeps ${withArticle(weapon, true)} across the empty lane, losing your angle`,
          `${counterActor.name} sweeps ${withArticle(weapon, true)} past your old spot without spotting you.`,
          'Sweeps empty angle'
        );
      } else if (plan.isStunt) {
        escalateNpcAwareness(counterActor, 'ENGAGED');
        if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        counterActor.disposition = 'hostile';
        combatState = 'COMBAT';
        deltas.push(`${counterActor.name} alerted (hostile)`);
        soundCue = 'danger';
        recordCounterActor(
          `snaps around at the crash and swings ${withArticle(weapon, true)} straight at your chest`,
          `${counterActor.name} whips around at the crash and snaps ${withArticle(weapon, true)} dead onto your exposed landing.`,
          `Aims ${weapon}`,
          `"What in hell—hands up, right now!"`
        );
      } else if (
        isFail &&
        !playerAlreadyTookStep4Damage &&
        (isCombatIntent || wasAlreadyEngaged)
      ) {
        escalateNpcAwareness(counterActor, 'ENGAGED');
        if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        counterActor.disposition = 'hostile';
        combatState = 'COMBAT';
        activeLocNow.distance = 'CLOSE';
        activeLocNow.noise = 'LOUD';

        const lethalityOffset =
          campaign.ruleset.lethality === 'brutal'
            ? 6
            : campaign.ruleset.lethality === 'forgiving'
              ? -5
              : 0;
        const desperateOffset = approach === 'desperate' ? 5 : 0;
        const taken = Math.max(18, Math.min(40, npcThreatDmg + lethalityOffset + desperateOffset));
        vitality = Math.max(0, vitality - taken);
        deltas.push(`-${taken} ${campaign.ruleset.primaryMeterLabel}`);
        if (campaign.ruleset.lingeringWounds) {
          const inflicted = pickInflictedWound(
            plan.intent,
            effectiveRoll.tier === 'critical-failure',
            wounds,
            campaign.turn + 1,
            rng
          );
          wounds.push(inflicted);
          woundDelta = inflicted.label;
          deltas.push(`Wound: ${inflicted.label}`);
        }
        soundCue = 'danger';
        recordCounterActor(
          `punishes the opening with ${withArticle(weapon, true)} and closes the lane`,
          `${counterActor.name} answers fast with ${withArticle(weapon, true)}, driving a punishing hit home.`,
          `Counter-attacks (-${taken} VIT)`,
          wasAlreadyEngaged
            ? `"Still got eyes on you—stay down!"`
            : `"Caught you dead in the open!"`
        );
      } else if (isMixed && !playerAlreadyTookStep4Damage && isCombatIntent) {
        escalateNpcAwareness(counterActor, 'ENGAGED');
        if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        counterActor.disposition = 'hostile';
        counterActor.posture = 'IN_COVER';
        combatState = 'COMBAT';

        const grazeBase = Math.round(npcThreatDmg * 0.55);
        const taken = Math.max(
          12,
          Math.min(18, grazeBase - (campaign.ruleset.lethality === 'forgiving' ? 3 : 0))
        );
        vitality = Math.max(0, vitality - taken);
        deltas.push(`-${taken} ${campaign.ruleset.primaryMeterLabel}`);
        soundCue = 'danger';
        recordCounterActor(
          `drops behind cover and fires back with ${withArticle(weapon, true)}`,
          `${counterActor.name} dives into cover and clips you with a sharp counter-shot from ${withArticle(weapon, true)}.`,
          `Fires from cover (-${taken} VIT)`
        );
      } else if (isFail) {
        // Non-combat noisy failure (e.g. failed search / lockpick / sabotage)
        escalateNpcAwareness(counterActor, 'ENGAGED');
        if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        counterActor.disposition = 'hostile';
        activeLocNow.noise =
          counterActor.threatTag === 'IMPROVISED_DEFENDER' ? 'ALERT' : 'LOUD';
        if (
          counterActor.threatTag === 'ARMED_GUARD' ||
          counterActor.threatTag === 'HEAVY_ENFORCER'
        ) {
          combatState = 'COMBAT';
          const clearExit = activeLocNow.connections.find(
            (cid) => (activeLocNow.exitStatus[cid] ?? 'CLEAR') === 'CLEAR'
          );
          if (clearExit) activeLocNow.exitStatus[clearExit] = 'GUARDED';
          deltas.push(`${counterActor.name} turns hostile`);
        }
        soundCue = 'danger';
        recordCounterActor(
          wasAlreadyEngaged
            ? `keeps ${withArticle(weapon, true)} locked on your cover and advances across the lane`
            : `steps into the lane with ${withArticle(weapon, true)} leveled and blocks the exit`,
          wasAlreadyEngaged
            ? `${counterActor.name} advances across the lane with ${withArticle(weapon, true)} trained onto your cover.`
            : `${counterActor.name} steps into the lane with ${withArticle(weapon, true)} leveled, sealing the sightline.`,
          wasAlreadyEngaged ? 'Advances & suppresses' : 'Blocks lane & challenges',
          wasAlreadyEngaged
            ? `"Still got eyes on you—drop it or eat lead!"`
            : `"Hold it right there—step into the light before I drop you!"`
        );
      } else if (wasAlreadyEngaged || isCombatIntent) {
        // ZERO MID-FIGHT AMNESIA: Engaged armed foe stays locked on you & takes cover/suppresses!
        counterActor.posture = 'IN_COVER';
        recordCounterActor(
          `ducks behind cover and keeps ${withArticle(weapon, true)} trained straight onto your angle`,
          `${counterActor.name} drops behind cover, keeping ${withArticle(weapon, true)} locked onto your flank.`,
          'Takes cover & suppresses',
          `"Still pinned in here—don't let them slip the lane!"`
        );
      } else if (isMixed || plan.isLoud) {
        activeLocNow.noise = plan.isLoud ? 'LOUD' : 'ALERT';
        if (plan.isLoud && counterActor.disposition !== 'allied') {
          counterActor.disposition = 'hostile';
          escalateNpcAwareness(counterActor, 'ENGAGED');
          if (counterActor.memory) counterActor.memory.spottedPlayer = true;
        } else {
          if (counterActor.disposition === 'neutral') counterActor.disposition = 'wary';
          escalateNpcAwareness(counterActor, 'SUSPICIOUS');
        }
        recordCounterActor(
          `turns sharp toward the noise, shifting ${withArticle(weapon, true)} into a ready grip`,
          `${counterActor.name} pivots toward the noise, bringing ${withArticle(weapon, true)} up into a ready grip.`,
          plan.isLoud ? 'Alerts & arms weapon' : 'Checks noise',
          `"I heard boots over there—keep clear of the arch or answer for it."`
        );
      }
    }
  }

  // --- AUTO-DETECTED APPROACH TRADEOFFS & COVER POSTURE TRANSITION ---
  if (approach === 'desperate') {
    activeLocNow.noise = 'LOUD';
    if (!isSuccess) {
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`Desperate fallout (+1 ${campaign.ruleset.secondaryMeterLabel})`);
    }
  } else if (approach === 'careful' && isSuccess && !plan.isLoud) {
    if (activeLocNow.noise === 'ALERT') {
      activeLocNow.noise = 'QUIET';
    }
  }

  if (plan.isStunt || approach === 'desperate' || isFail || intentBucket === 'GRAPPLE_SHOVE') {
    playerCover = 'EXPOSED';
  } else if (plan.intent === 'stealth' || plan.intent === 'recover' || (approach === 'careful' && isSuccess)) {
    playerCover = 'SOLID_COVER';
  } else if (isMixed || plan.intent === 'combat' || plan.intent === 'move') {
    playerCover = 'FRAGILE_COVER';
  } else {
    playerCover = 'SOLID_COVER';
  }

  // --- STEP 5B: WORLD TICK — THREAT CLOCKS, MAXED METERS & OFFSCREEN PATROLS ---
  const escalationDeltas: string[] = [];
  if (
    !acceptBargain &&
    clocks.length > 0 &&
    (isFail ||
      (approach === 'careful' && isMixed) ||
      (campaign.ruleset.clockPressure === 'relentless' && !isSuccess))
  ) {
    const clk = clocks[0];
    if (clk.filled < clk.segments) {
      clk.filled += 1;
      deltas.push(
        approach === 'careful' && isMixed
          ? `Careful pace ("${clk.name}" ${clk.filled}/${clk.segments})`
          : `Clock "${clk.name}" ${clk.filled}/${clk.segments}`
      );
    }
  }

  for (let i = 0; i < clocks.length; i++) {
    const clk = clocks[i];
    if (clk.segments > 0 && clk.filled >= clk.segments) {
      const esc = triggerMaxedMeterEscalation({
        sourceLabel: `Clock "${clk.name}" (${clk.segments}/${clk.segments})`,
        locations,
        activeLoc: activeLocNow,
        vitality,
        combatState,
        playerCover,
        primaryMeterLabel: campaign.ruleset.primaryMeterLabel,
      });
      vitality = esc.vitality;
      combatState = esc.combatState;
      playerCover = esc.playerCover;
      clk.filled = 0;
      if (clocks[i + 1] && clocks[i + 1].filled < clocks[i + 1].segments) {
        clocks[i + 1].filled += 1;
      }
      escalationDeltas.push(esc.deltaText);
      deltas.push(esc.deltaText);
      physicalRoomShift = physicalRoomShift
        ? `${physicalRoomShift} ${esc.narrativeShift}`
        : esc.narrativeShift;
      soundCue = 'danger';
      break;
    }
  }

  if (campaign.secondaryMeterMax > 0 && secondaryMeter >= campaign.secondaryMeterMax) {
    const esc = triggerMaxedMeterEscalation({
      sourceLabel: `${campaign.ruleset.secondaryMeterLabel} Maxed (${campaign.secondaryMeterMax}/${campaign.secondaryMeterMax})`,
      locations,
      activeLoc: activeLocNow,
      vitality,
      combatState,
      playerCover,
      primaryMeterLabel: campaign.ruleset.primaryMeterLabel,
    });
    vitality = esc.vitality;
    combatState = esc.combatState;
    playerCover = esc.playerCover;
    secondaryMeter = 0;
    escalationDeltas.push(esc.deltaText);
    deltas.push(esc.deltaText);
    physicalRoomShift = physicalRoomShift
      ? `${physicalRoomShift} ${esc.narrativeShift}`
      : esc.narrativeShift;
    soundCue = 'danger';
  }

  const offscreenNotes = advanceOffscreenWorld(locations, currentLocationId, campaign.turn + 1, rng);
  if (offscreenNotes.length > 0) {
    deltas.push(offscreenNotes[0]);
  }

  const remainingHostiles = activeLocNow.npcs.some(
    (n) =>
      n.status === 'ACTIVE' &&
      (n.entityType === 'MONSTER' ||
        (n.disposition === 'hostile' &&
          (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')))
  );
  if (combatState === 'COMBAT' && !remainingHostiles) {
    combatState = 'EXPLORATION';
  } else if (remainingHostiles && activeLocNow.noise === 'LOUD') {
    combatState = 'COMBAT';
  }

  // --- REAL DEATH & DEATH'S DOOR ---
  let status: CampaignState['status'] = campaign.status;
  let graveyardRecord: GraveyardRecord | undefined;
  let epitaph: [string, string, string] | undefined;
  let undoLocked = campaign.undoLocked ?? false;

  const ddCheck = checkDeathsDoorCondition(vitality, wounds);

  if (campaign.combatState === 'DEATHS_DOOR') {
    if (isSuccess && vitality > 0) {
      combatState = remainingHostiles ? 'COMBAT' : 'EXPLORATION';
      deathsDoorReason = undefined;
      deltas.push('Survived Last Stand');
      soundCue = 'chime';
    } else if (isFail || vitality <= 0) {
      status = 'dead';
      vitality = 0;
      combatState = 'DEATHS_DOOR';
      soundCue = 'danger';
      if (campaign.ruleset.permadeath) {
        undoLocked = true;
      }
      const cause = targetNpc
        ? `Cut down by ${targetNpc.name} (${targetNpc.role})`
        : `Bled out in ${activeLocNow.name}`;
      epitaph = generateBluntEpitaph(campaign, cause, activeLocNow.name);
      graveyardRecord = {
        id: `grave-${Date.now()}-${campaign.character.id}`,
        characterName: campaign.character.name,
        role: campaign.character.role,
        worldId: campaign.world.id,
        worldName: campaign.world.name,
        rulesetName: campaign.ruleset.name,
        turnsSurvived: campaign.turn + 1,
        causeOfDeath: cause,
        finalLocation: activeLocNow.name,
        legacyNote: epitaph.join(' '),
        droppedGear: `${campaign.character.role}'s kit, ${campaign.ammo} rounds, ${campaign.currency} ${campaign.world.currencyName}`,
        unfinishedMess: `Unfinished goal: "${campaign.character.goal}"`,
        epitaphLines: epitaph,
        avatar: campaign.character.avatar,
        diedAt: Date.now(),
      };
    } else {
      vitality = Math.max(1, vitality);
    }
  } else if (ddCheck.triggered) {
    if (campaign.ruleset.permadeath && effectiveRoll.tier === 'critical-failure' && vitality <= 0) {
      status = 'dead';
      vitality = 0;
      undoLocked = true;
      soundCue = 'danger';
      const cause = targetNpc
        ? `Killed outright by ${targetNpc.name} (${targetNpc.role})`
        : `Fatal trauma in ${activeLocNow.name}`;
      epitaph = generateBluntEpitaph(campaign, cause, activeLocNow.name);
      graveyardRecord = {
        id: `grave-${Date.now()}-${campaign.character.id}`,
        characterName: campaign.character.name,
        role: campaign.character.role,
        worldId: campaign.world.id,
        worldName: campaign.world.name,
        rulesetName: campaign.ruleset.name,
        turnsSurvived: campaign.turn + 1,
        causeOfDeath: cause,
        finalLocation: activeLocNow.name,
        legacyNote: epitaph.join(' '),
        droppedGear: `${campaign.character.role}'s kit, ${campaign.ammo} rounds, ${campaign.currency} ${campaign.world.currencyName}`,
        unfinishedMess: `Unfinished goal: "${campaign.character.goal}"`,
        epitaphLines: epitaph,
        avatar: campaign.character.avatar,
        diedAt: Date.now(),
      };
    } else {
      combatState = 'DEATHS_DOOR';
      deathsDoorReason = ddCheck.reason;
      vitality = Math.max(0, vitality);
      deltas.push("DEATH'S DOOR — Final Last Stand turn");
      soundCue = 'danger';
    }
  }

  // ============================================================================
  // STEP 6 — ORDERED, DEDUPLICATED TURN EVENT PACKET & BRAIN TRACE
  // ============================================================================
  const cleanStateChanges = dedupeStateStrings(deltas);
  const offscreenCue = escalationDeltas[0] ?? offscreenNotes[0];

  const eventPacket: TurnEventPacket = {
    intentBucket,
    approach,
    targetName: targetNpc?.name ?? enemyCounterActor?.name,
    targetObjectName: targetObj?.name ?? plan.targetObjectName,
    playerActionSummary: plan.normalizedAction,
    physicalOutcome:
      step4PhysicalOutcome ||
      physicalRoomShift ||
      `Your move plays out inside ${activeLocNow.name}.`,
    stateChanges: cleanStateChanges,
    enemyCounterSummary,
    enemyCounterSpokenLine,
    enemyCounterActor,
    offscreenCue,
    woundInflicted: woundDelta,
    evidenceFound: evidenceDropped,
  };

  const effectSummary =
    dedupeStateStrings(step4Effects).slice(0, 3).join(', ') ||
    formatRollOutcomeTag(effectiveRoll.tier);

  const brainTrace: BrainTraceSummary = {
    intent: intentBucket,
    target: step4TargetLabel,
    approach,
    effect: effectSummary,
    counter: counterShort,
    details: cleanStateChanges,
  };

  const factCard: TurnFactCard = {
    turn: campaign.turn + 1,
    worldName: campaign.world.name,
    worldId: campaign.world.id,
    locationName: activeLocNow.name,
    roomAtmosphere: activeLocNow.atmosphere,
    lighting: activeLocNow.lighting,
    noise: activeLocNow.noise,
    distance: activeLocNow.distance,
    cover: activeLocNow.cover[0] ?? 'cover',
    hazard: activeLocNow.hazards[0] ?? 'rough ground',
    combatState,
    actionSummary: plan.normalizedAction,
    intentKind: plan.intent,
    intentBucket,
    approach,
    isStunt: plan.isStunt,
    skillUsed: plan.skill,
    outcomeTier: effectiveRoll.tier,
    devilsBargainCost,
    npcBeat: npcBeat
      ? {
          ...npcBeat,
          gear: npcBeat.gear ?? targetNpc?.gear,
          disposition: npcBeat.disposition ?? targetNpc?.disposition,
          awareness: npcBeat.awareness ?? targetNpc?.awareness,
          posture: npcBeat.posture ?? targetNpc?.posture,
          morale: npcBeat.morale ?? targetNpc?.morale,
        }
      : undefined,
    roomNpcs: activeLocNow.npcs
      .filter((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE')
      .map((n) => ({
        name: n.name,
        role: n.role,
        threatTag: n.threatTag,
        disposition: n.disposition,
        status: n.status,
        gear: n.gear,
        activeBehavior: buildActiveNpcBehavior(n, campaign.world.id, activeLocNow.name),
      })),
    physicalRoomShift,
    evidenceDropped,
    offscreenEvent: offscreenCue,
    woundDelta,
    vitalityNow: vitality,
    maxVitality: campaign.maxVitality,
    secondaryLabel: campaign.ruleset.secondaryMeterLabel,
    secondaryNow: secondaryMeter,
    secondaryMax: campaign.secondaryMeterMax,
    bloodTrailActive: activeLocNow.bloodTrail,
    directive: plan.directive,
    eventPacket,
    brainTrace,
  };

  const movedRoomNow = currentLocationId !== campaign.currentLocationId;
  const nextLastTargetEntityId = movedRoomNow
    ? activeLocNow.npcs.find((n) => n.status === 'ACTIVE')?.id
    : (targetNpc?.id ?? plan.targetNpcId ?? campaign.lastTargetEntityId);
  const nextLastReferencedProp = movedRoomNow
    ? undefined
    : (plan.targetObjectId ?? campaign.lastReferencedProp);

  const nextCampaign: CampaignState = {
    ...campaign,
    locations,
    currentLocationId,
    turn: campaign.turn + 1,
    vitality,
    secondaryMeter,
    currency,
    supplies,
    ammo,
    wounds,
    clocks,
    discoveredClues,
    inventory,
    taggedInventory: buildTaggedInventory(inventory, campaign.taggedInventory),
    lastTargetEntityId: nextLastTargetEntityId,
    lastReferencedProp: nextLastReferencedProp,
    combatState,
    playerCover,
    deathsDoorReason,
    epitaph,
    undoStack: undoLocked ? [] : undoStack,
    undoLocked,
    status,
    updatedAt: Date.now(),
  };

  return {
    nextCampaign,
    factCard,
    graveyardRecord,
    soundCue,
    escalationDeltas,
  };
}

export function appendLogEntry(
  campaign: CampaignState,
  entry: TurnLogEntry
): CampaignState {
  return {
    ...campaign,
    log: [...campaign.log, entry],
    updatedAt: Date.now(),
  };
}

/**
 * Inject a player-authored custom world twist directly into the living sandbox.
 */
export function injectWorldEvent(
  campaign: CampaignState,
  eventText: string
): CampaignState {
  const trimmed = eventText.trim();
  if (!trimmed) return campaign;

  const undoStack = [...(campaign.undoStack ?? []), createUndoSnapshot(campaign)].slice(-12);
  const locations = deepCloneLocations(campaign.locations);
  const currentLoc =
    locations.find((l) => l.id === campaign.currentLocationId) ?? locations[0];
  currentLoc.noise = currentLoc.noise === 'QUIET' ? 'ALERT' : currentLoc.noise;

  let vitality = campaign.vitality;
  let combatState = campaign.combatState;
  let playerCover: CoverPosture = campaign.playerCover ?? 'SOLID_COVER';
  const clocks = campaign.clocks.map((c) => ({ ...c }));
  const eventDeltas: string[] = ['World Event Injected'];
  let escalationText = '';

  if (clocks.length > 0) {
    if (clocks[0].filled < clocks[0].segments) {
      clocks[0].filled += 1;
    }
    if (clocks[0].segments > 0 && clocks[0].filled >= clocks[0].segments) {
      const esc = triggerMaxedMeterEscalation({
        sourceLabel: `Clock "${clocks[0].name}" (${clocks[0].segments}/${clocks[0].segments})`,
        locations,
        activeLoc: currentLoc,
        vitality,
        combatState,
        playerCover,
        primaryMeterLabel: campaign.ruleset.primaryMeterLabel,
      });
      vitality = esc.vitality;
      combatState = esc.combatState;
      playerCover = esc.playerCover;
      clocks[0].filled = 0;
      if (clocks[1] && clocks[1].filled < clocks[1].segments) {
        clocks[1].filled += 1;
      }
      eventDeltas.push(esc.deltaText);
      escalationText = ` ${esc.narrativeShift}`;
    } else {
      eventDeltas.push(`Clock "${clocks[0].name}" ${clocks[0].filled}/${clocks[0].segments}`);
    }
  }

  const nextTurn = campaign.turn + 1;
  const entry: TurnLogEntry = {
    id: `event-${nextTurn}-${Date.now()}`,
    turn: nextTurn,
    locationId: currentLoc.id,
    locationName: currentLoc.name,
    playerInput: `[World Event] ${trimmed}`,
    narrative: `The world shifts across ${campaign.world.name}: ${trimmed} Every faction in earshot adjusts its footing around ${currentLoc.name}.${escalationText}`,
    narratorSource: 'instant',
    deltas: eventDeltas,
    timestamp: Date.now(),
  };

  return {
    ...campaign,
    turn: nextTurn,
    vitality,
    combatState,
    playerCover,
    locations,
    clocks,
    looseEnds: [...(campaign.looseEnds ?? []), trimmed],
    customEvents: [...(campaign.customEvents ?? []), trimmed],
    undoStack,
    log: [...campaign.log, entry],
    updatedAt: Date.now(),
  };
}
