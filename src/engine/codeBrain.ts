import type {
  CampaignState,
  CampaignUndoSnapshot,
  CoverPosture,
  DiceRollOutcome,
  DroppedEvidence,
  GraveyardRecord,
  LocationNode,
  LocationNpc,
  ParsedActionPlan,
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
  if (tier === 'critical-success') return 'CLEAN HIT · CRIT';
  if (tier === 'success') return 'CLEAN HIT';
  if (tier === 'mixed') return 'MIXED';
  if (tier === 'critical-failure') return 'MISS · CRIT FAIL';
  return 'MISS';
}

function deepCloneLocations(locations: LocationNode[]): LocationNode[] {
  return locations.map((loc) => ({
    ...loc,
    connections: [...loc.connections],
    exitStatus: { ...loc.exitStatus },
    cover: [...loc.cover],
    hazards: [...loc.hazards],
    clues: loc.clues.map((c) => ({ ...c })),
    droppedLoot: loc.droppedLoot.map((d) => ({ ...d })),
    npcs: loc.npcs.map((n) => ({ ...n, dropEvidence: { ...n.dropEvidence } })),
  }));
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
 * Executes the actual polyhedral roll (2d10 for d100, 2d6, or 1d20) based on the finalized plan.
 * Returns a preview BEFORE committing state so tense failures can offer a Devil's Bargain inside the tray!
 */
export function rollForPlan(
  plan: ParsedActionPlan,
  campaign: CampaignState,
  rng: () => number = Math.random
): RolledDicePreview {
  const { ruleset, character } = campaign;
  const skillVal = character.skills[plan.skill];
  let roll: DiceRollOutcome;

  if (ruleset.diceSystem === 'd100') {
    const tens = Math.floor(rng() * 10); // 0..9
    const ones = Math.floor(rng() * 10); // 0..9
    const total = tens === 0 && ones === 0 ? 100 : tens * 10 + ones;
    const target = plan.targetNumber;

    let tier: DiceRollOutcome['tier'];
    if (total <= Math.max(5, Math.floor(target * 0.2))) {
      tier = 'critical-success';
    } else if (total <= target) {
      tier = 'success';
    } else if (total <= target + 12) {
      tier = 'mixed';
    } else if (total >= 96) {
      tier = 'critical-failure';
    } else {
      tier = 'failure';
    }

    roll = {
      diceSystem: 'd100',
      skill: plan.skill,
      skillValue: skillVal,
      rawRolls: [tens * 10, ones],
      total,
      target,
      tier,
      devilsBargainUsed: false,
      flawTriggered: plan.flawTriggered,
      modifiers: plan.modifiers,
      summary: `2d10 rolled ${total} vs ${target}% · ${formatRollOutcomeTag(tier)}`,
    };
  } else if (ruleset.diceSystem === '2d6') {
    const d1 = Math.floor(rng() * 6) + 1;
    const d2 = Math.floor(rng() * 6) + 1;
    const mod = plan.modifiers.reduce((sum, m) => sum + m.value, 0);
    const total = d1 + d2 + mod;

    let tier: DiceRollOutcome['tier'];
    if (total >= 12) tier = 'critical-success';
    else if (total >= 10) tier = 'success';
    else if (total >= 7) tier = 'mixed';
    else if (total <= 4) tier = 'critical-failure';
    else tier = 'failure';

    roll = {
      diceSystem: '2d6',
      skill: plan.skill,
      skillValue: skillVal,
      rawRolls: [d1, d2],
      total,
      target: 10,
      tier,
      devilsBargainUsed: false,
      flawTriggered: plan.flawTriggered,
      modifiers: plan.modifiers,
      summary: `2d6 (${d1}+${d2}) ${mod >= 0 ? `+${mod}` : mod} = ${total} · ${formatRollOutcomeTag(tier)}`,
    };
  } else {
    const d20 = Math.floor(rng() * 20) + 1;
    const mod = plan.modifiers.reduce((sum, m) => sum + m.value, 0);
    const total = d20 + mod;
    const dc = plan.targetNumber;

    let tier: DiceRollOutcome['tier'];
    if (d20 === 20 || total >= dc + 6) tier = 'critical-success';
    else if (total >= dc) tier = 'success';
    else if (total >= dc - 3) tier = 'mixed';
    else if (d20 === 1) tier = 'critical-failure';
    else tier = 'failure';

    roll = {
      diceSystem: 'd20',
      skill: plan.skill,
      skillValue: skillVal,
      rawRolls: [d20],
      total,
      target: dc,
      tier,
      devilsBargainUsed: false,
      flawTriggered: plan.flawTriggered,
      modifiers: plan.modifiers,
      summary: `1d20 (${d20}) ${mod >= 0 ? `+${mod}` : mod} = ${total} vs DC ${dc} · ${formatRollOutcomeTag(tier)}`,
    };
  }

  const isFail = roll.tier === 'failure' || roll.tier === 'critical-failure';
  const offersDevilsBargain =
    isFail && ruleset.devilsBargains && campaign.status === 'active';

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

  // 1. Patrols in adjacent rooms respond to LOUD noise or track a live blood trail
  for (const adjId of playerLoc.connections) {
    const adj = byId.get(adjId);
    if (!adj) continue;
    const mobilePatrol = adj.npcs.find(
      (n) =>
        n.status === 'ACTIVE' &&
        (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    if (!mobilePatrol) continue;

    if (playerLoc.noise === 'LOUD' || (playerLoc.bloodTrail && rng() > 0.35)) {
      adj.npcs = adj.npcs.filter((n) => n.id !== mobilePatrol.id);
      mobilePatrol.disposition = 'hostile';
      playerLoc.npcs.push(mobilePatrol);
      playerLoc.distance = 'MID';
      events.push(
        playerLoc.noise === 'LOUD'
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
      patrol.disposition = 'hostile';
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
  vitality = Math.max(0, vitality - 1);
  activeLoc.noise = 'LOUD';
  playerCover = 'EXPOSED';
  return {
    vitality,
    combatState,
    playerCover,
    deltaText: `${sourceLabel} — ${hazardName} surges (-1 ${primaryMeterLabel})`,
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

  // Power Vacuum / Faction Reaction across an adjacent room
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
 * SINGLE-SOURCE-OF-TRUTH CODE BRAIN REDUCER
 * Calculates Vitality, Wounds, Supplies, Ammo, Currency, Room Conditions, NPC states,
 * Offscreen World, Clocks, and Death's Door ONCE with zero drift.
 */
export function commitResolvedTurn(params: {
  campaign: CampaignState;
  plan: ParsedActionPlan;
  roll?: DiceRollOutcome;
  acceptDevilsBargain?: boolean;
  rng?: () => number;
}): CommittedTurnResult {
  const rng = params.rng ?? Math.random;
  const { campaign, plan } = params;
  const baseIsFailure =
    params.roll?.tier === 'failure' || params.roll?.tier === 'critical-failure';
  const acceptBargain = Boolean(
    params.acceptDevilsBargain === true &&
      params.roll &&
      baseIsFailure &&
      campaign.ruleset.devilsBargains &&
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

  // --- ZERO-RISK FREE ACTION PATH ---
  if (!plan.requiresRoll) {
    let moveGuardAlertBeat: TurnFactCard['npcBeat'];
    if (plan.intent === 'move' && plan.targetLocationId) {
      const dest = locations.find((l) => l.id === plan.targetLocationId);
      if (dest && currentLoc.connections.includes(dest.id)) {
        const wasAlreadyVisited = dest.visited;
        currentLocationId = dest.id;
        dest.visited = true;
        dest.discovered = true;
        dest.connections.forEach((cid) => {
          const n = locations.find((l) => l.id === cid);
          if (n) n.discovered = true;
        });
        deltas.push(`Moved cleanly to ${dest.name}`);
        soundCue = 'chime';

        // Living NPCs: armed guards do NOT stand like statues when you pass back through their room
        const roomGuard = dest.npcs.find(
          (n) =>
            n.status === 'ACTIVE' &&
            (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
        );
        if (roomGuard && (wasAlreadyVisited || dest.noise !== 'QUIET')) {
          dest.noise = 'ALERT';
          if (wasAlreadyVisited && roomGuard.disposition === 'wary') {
            roomGuard.disposition = 'hostile';
            deltas.push(`${roomGuard.name} spots you (hostile)`);
            soundCue = 'danger';
          } else {
            deltas.push(`${roomGuard.name} challenges the doorway`);
          }
          const primaryWeapon = roomGuard.gear.split(',')[0].trim().toLowerCase();
          physicalRoomShift = `${roomGuard.name} steps across the open lane of ${dest.name} with ${withArticle(primaryWeapon, true)} leveled toward the threshold.`;
          moveGuardAlertBeat = {
            name: roomGuard.name,
            role: roomGuard.role,
            threatTag: roomGuard.threatTag,
            disposition: roomGuard.disposition,
            status: roomGuard.status,
            gear: roomGuard.gear,
            tell: roomGuard.panicOrCombatTell,
            reaction: `pivots toward the doorway and brings ${withArticle(primaryWeapon, true)} up`,
            spokenLine: wasAlreadyVisited
              ? `"Back again? Halt—step out into the light where I can see your hands."`
              : `"Who's moving at the arch? Stand clear before I put you down."`,
          };
        }
      }
    } else if (plan.intent === 'rob') {
      // Collect uncollected dropped loot cleanly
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
      soundCue = 'chime';
    } else {
      // Pure observation: reveal connected exit statuses & present NPCs without advancing danger
      currentLoc.connections.forEach((cid) => {
        const n = locations.find((l) => l.id === cid);
        if (n) n.discovered = true;
      });
      deltas.push('Free observation (no roll)');
    }

    const activeLoc = locations.find((l) => l.id === currentLocationId) ?? currentLoc;
    const isDialogue = plan.intent === 'parley' && Boolean(plan.isNaturalDialogue);
    const spokenTarget =
      (plan.targetNpcId
        ? activeLoc.npcs.find((n) => n.id === plan.targetNpcId)
        : undefined) ??
      activeLoc.npcs.find((n) => n.status === 'ACTIVE' && n.disposition !== 'hostile') ??
      activeLoc.npcs.find((n) => n.status === 'ACTIVE');

    if (isDialogue && spokenTarget) {
      deltas.push(`Spoke with ${spokenTarget.name} (no roll)`);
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
      isStunt: false,
      isNaturalDialogue: isDialogue,
      outcomeTier: 'free-action',
      roomNpcs: activeRoomNpcs,
      actionableDetail,
      physicalRoomShift,
      npcBeat:
        moveGuardAlertBeat ??
        (spokenTarget
          ? {
              name: spokenTarget.name,
              role: spokenTarget.role,
              threatTag: spokenTarget.threatTag,
              disposition: spokenTarget.disposition,
              status: spokenTarget.status,
              gear: spokenTarget.gear,
              tell: buildActiveNpcBehavior(spokenTarget, campaign.world.id, activeLoc.name),
              reaction: isDialogue
                ? 'keeps eyes flicking to the doorway and answers in a low voice'
                : 'stays focused on the room, unaware of you behind cover',
              spokenLine,
            }
          : undefined),
      vitalityNow: vitality,
      maxVitality: campaign.maxVitality,
      secondaryLabel: campaign.ruleset.secondaryMeterLabel,
      secondaryNow: secondaryMeter,
      secondaryMax: campaign.secondaryMeterMax,
      bloodTrailActive: activeLoc.bloodTrail,
    };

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

  // --- RISKY TURN RESOLUTION (SINGLE CALCULATION PASS) ---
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

  // Noise escalation if action is loud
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

  // --- INTENT HANDLERS ---
  if (plan.intent === 'sabotage_lights') {
    if (isSuccess || isMixed) {
      currentLoc.lightingLevel = 'dark';
      currentLoc.lighting = 'Blacked Out — Shattered Fixtures';
      physicalRoomShift = 'The lighting dies in a burst of sparks, plunging the room into pitch darkness.';
      deltas.push('Lights killed (Dark)');
      soundCue = 'chime';
      if (isMixed) {
        currentLoc.noise = 'LOUD';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      }
    } else {
      currentLoc.noise = 'LOUD';
      physicalRoomShift = 'The fixture stays lit and the clatter draws every eye straight to your cover.';
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`, 'Room LOUD');
      soundCue = 'danger';
    }
  } else if (plan.intent === 'move' && plan.targetLocationId) {
    const dest = locations.find((l) => l.id === plan.targetLocationId);
    if (dest && currentLoc.connections.includes(dest.id)) {
      if (isSuccess || isMixed) {
        // Clear PINNED on successful breakaway
        wounds = wounds.filter((w) => w.code !== 'PINNED');
        currentLocationId = dest.id;
        dest.visited = true;
        dest.discovered = true;
        dest.connections.forEach((cid) => {
          const n = locations.find((l) => l.id === cid);
          if (n) n.discovered = true;
        });
        combatState = dest.npcs.some(
          (n) =>
            n.status === 'ACTIVE' &&
            n.disposition === 'hostile' &&
            (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
        )
          ? 'COMBAT'
          : 'EXPLORATION';
        deltas.push(`Moved to ${dest.name}`);
        soundCue = 'chime';
        if (isMixed) {
          secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
          deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
          physicalRoomShift = `You force through into ${dest.name}, leaving the doorway swinging loud behind you.`;
        }
      } else {
        const dmg = campaign.ruleset.lethality === 'brutal' ? 2 : 1;
        vitality = Math.max(0, vitality - dmg);
        currentLoc.distance = 'CLOSE';
        if (!hasWound(wounds, 'PINNED')) {
          const w = createWound('PINNED', campaign.turn + 1);
          wounds.push(w);
          woundDelta = 'PINNED';
          deltas.push('Wound: Pinned');
        }
        physicalRoomShift = `The exit toward ${dest.name} snaps shut under pressure, pinning you short of the threshold.`;
        deltas.push(`-${dmg} ${campaign.ruleset.primaryMeterLabel}`);
        soundCue = 'danger';
      }
    }
  } else if (plan.intent === 'combat' || plan.intent === 'betray' || plan.intent === 'kidnap') {
    if (targetNpc && targetNpc.status === 'ACTIVE') {
      // ZERO PLOT ARMOR + REALISTIC UNARMED CIVILIAN BEHAVIOR
      if (targetNpc.threatTag === 'UNARMED_CIVILIAN') {
        if (isSuccess || isMixed) {
          if (plan.intent === 'kidnap') {
            targetNpc.status = 'CAPTIVE';
            targetNpc.disposition = 'wary';
            deltas.push(`Restrained ${targetNpc.name}`);
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: targetNpc.status,
              tell: targetNpc.panicOrCombatTell,
              reaction: 'yields fast with trembling hands as you bind their wrists',
            };
          } else {
            targetNpc.vitality = 0;
            targetNpc.alive = false;
            targetNpc.status = 'DEAD';
            deltas.push(`Killed ${targetNpc.name}`);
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
            npcBeat = {
              name: targetNpc.name,
              role: targetNpc.role,
              threatTag: targetNpc.threatTag,
              status: 'DEAD',
              tell: targetNpc.panicOrCombatTell,
              reaction: 'collapses without a weapon to answer back',
            };
          }
          soundCue = 'chime';
        } else {
          // Unarmed civilian PANICS, bolts to an adjacent room, and screams for guards — NEVER pulls a rifle!
          currentLoc.noise = 'LOUD';
          const escapeId = currentLoc.connections[0];
          const escapeLoc = locations.find((l) => l.id === escapeId);
          targetNpc.disposition = 'hostile';
          if (escapeLoc) {
            currentLoc.npcs = currentLoc.npcs.filter((n) => n.id !== targetNpc.id);
            targetNpc.status = 'FLED';
            escapeLoc.npcs.push(targetNpc);
            escapeLoc.noise = 'LOUD';
            deltas.push(`${targetNpc.name} fled to ${escapeLoc.name}`, 'Room LOUD');
            physicalRoomShift = `${targetNpc.name} bolts shrieking toward ${escapeLoc.name} to summon armed guards.`;
          } else {
            deltas.push(`${targetNpc.name} screamed for guards`, 'Room LOUD');
            physicalRoomShift = `${targetNpc.name} scrambles behind cover screaming for help.`;
          }
          secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
          deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
          soundCue = 'danger';
          npcBeat = {
            name: targetNpc.name,
            role: targetNpc.role,
            threatTag: targetNpc.threatTag,
            status: targetNpc.status,
            tell: targetNpc.panicOrCombatTell,
            reaction: 'panics, tears free, and screams for armed patrols',
          };
        }
      } else {
        // ARMED / IMPROVISED / HEAVY ENFORCER COMBAT
        combatState = 'COMBAT';
        currentLoc.distance = plan.usesAmmo ? 'MID' : 'CLOSE';
        const npcThreatDmg =
          targetNpc.threatTag === 'HEAVY_ENFORCER'
            ? 4
            : targetNpc.threatTag === 'ARMED_GUARD'
              ? 3
              : 2;

        if (isSuccess) {
          const dmgDealt =
            effectiveRoll.tier === 'critical-success'
              ? 12
              : plan.usesAmmo
                ? 7
                : 5;
          targetNpc.vitality = Math.max(0, targetNpc.vitality - dmgDealt);
          if (plan.intent === 'kidnap' && targetNpc.vitality <= 4) {
            targetNpc.status = 'CAPTIVE';
            targetNpc.disposition = 'wary';
            deltas.push(`Subdued ${targetNpc.name} (Captive)`);
            soundCue = 'chime';
          } else if (targetNpc.vitality === 0) {
            targetNpc.alive = false;
            targetNpc.status = 'DEAD';
            deltas.push(`Neutralized ${targetNpc.name}`);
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
            soundCue = 'chime';
          } else {
            deltas.push(`Hit ${targetNpc.name} (-${dmgDealt})`);
            physicalRoomShift = `${targetNpc.name} staggers back into ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}, bleeding.`;
            soundCue = 'chime';
          }
          npcBeat = {
            name: targetNpc.name,
            role: targetNpc.role,
            threatTag: targetNpc.threatTag,
            status: targetNpc.status,
            tell: targetNpc.panicOrCombatTell,
            reaction:
              targetNpc.status === 'DEAD'
                ? 'drops hard to the floor, weapon clattering aside'
                : 'recoils hard from the impact',
          };
        } else if (isMixed) {
          const dmgDealt = 4;
          targetNpc.vitality = Math.max(0, targetNpc.vitality - dmgDealt);
          const taken = Math.max(
            1,
            npcThreatDmg - (campaign.ruleset.lethality === 'forgiving' ? 1 : 0)
          );
          vitality = Math.max(0, vitality - taken);
          deltas.push(`-${taken} ${campaign.ruleset.primaryMeterLabel}`);
          if (targetNpc.vitality === 0) {
            targetNpc.alive = false;
            targetNpc.status = 'DEAD';
            deltas.push(`Neutralized ${targetNpc.name}`);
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
          } else {
            deltas.push(`Hit ${targetNpc.name} (-${dmgDealt})`);
            physicalRoomShift = 'Cover splinters as you both trade sharp blows at close range.';
          }
          soundCue = 'danger';
          npcBeat = {
            name: targetNpc.name,
            role: targetNpc.role,
            threatTag: targetNpc.threatTag,
            status: targetNpc.status,
            tell: targetNpc.panicOrCombatTell,
            reaction: `answers immediately with ${targetNpc.gear.split(',')[0].toLowerCase()}`,
          };
        } else {
          const taken = npcThreatDmg + (campaign.ruleset.lethality === 'brutal' ? 1 : 0);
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
          physicalRoomShift = `${targetNpc.name} pins your flank and closes distance across ${currentLoc.name}.`;
          currentLoc.distance = 'CLOSE';
          soundCue = 'danger';
          npcBeat = {
            name: targetNpc.name,
            role: targetNpc.role,
            threatTag: targetNpc.threatTag,
            status: targetNpc.status,
            tell: targetNpc.panicOrCombatTell,
            reaction: `punishes the opening with ${targetNpc.gear.toLowerCase()}`,
          };
        }
      }
    } else {
      physicalRoomShift = `You sweep ${currentLoc.name} with weapon ready; no active target remains standing.`;
    }
  } else if (plan.intent === 'search' || plan.intent === 'rob') {
    const looseDrop = currentLoc.droppedLoot.find((d) => !d.collected);
    const hiddenClue = currentLoc.clues.find((c) => !c.discovered);

    if (isSuccess || isMixed) {
      if (looseDrop) {
        looseDrop.collected = true;
        inventory.push(looseDrop.title);
        discoveredClues.push(`${looseDrop.title}: ${looseDrop.detail}`);
        deltas.push(`Looted ${looseDrop.title}`);
        evidenceDropped = `${looseDrop.title}: ${looseDrop.detail}`;
        if (looseDrop.itemType === 'gear' || looseDrop.itemType === 'legacy') {
          supplies += 1;
          ammo += 2;
          deltas.push('+1 Supply', '+2 Ammo');
        }
      } else if (hiddenClue) {
        hiddenClue.discovered = true;
        discoveredClues.push(`${hiddenClue.title}: ${hiddenClue.detail}`);
        deltas.push(`Clue: ${hiddenClue.title}`);
        evidenceDropped = `${hiddenClue.title}: ${hiddenClue.detail}`;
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
      }
      soundCue = 'chime';
      if (isMixed) {
        currentLoc.noise = 'ALERT';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
        physicalRoomShift = 'Metal clinks against stone as you pocket the find, alerting nearby ears.';
      }
    } else {
      currentLoc.noise = 'LOUD';
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`, 'Room LOUD');
      physicalRoomShift = `You knock over ${currentLoc.hazards[0]?.toLowerCase() ?? 'loose debris'}, spoiling the search and broadcasting your position.`;
      soundCue = 'danger';
    }
  } else if (plan.intent === 'recover') {
    if (isSuccess || isMixed) {
      const heal = isSuccess ? 3 : 2;
      vitality = Math.min(campaign.maxVitality, vitality + heal);
      deltas.push(`+${heal} ${campaign.ruleset.primaryMeterLabel}`);
      // Prioritize stopping BLEEDING first
      const bleedIdx = wounds.findIndex((w) => w.code === 'BLEEDING');
      if (bleedIdx >= 0) {
        wounds.splice(bleedIdx, 1);
        deltas.push('Stopped Bleeding');
      } else if (wounds.length > 0 && isSuccess) {
        const removed = wounds.pop()!;
        deltas.push(`Treated ${removed.label}`);
      }
      physicalRoomShift = 'Tightly bound gauze holds under pressure behind cover.';
      soundCue = 'chime';
      if (isMixed) {
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      }
    } else {
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      physicalRoomShift = 'The bandage slips loose as boots close in outside the doorway.';
      soundCue = 'danger';
    }
  } else if (plan.intent === 'parley') {
    if (targetNpc && targetNpc.status === 'ACTIVE') {
      if (isSuccess) {
        targetNpc.disposition = 'allied';
        combatState = 'EXPLORATION';
        // Unlock a guarded exit if this NPC controlled it
        Object.keys(currentLoc.exitStatus).forEach((eid) => {
          if (currentLoc.exitStatus[eid] === 'GUARDED') currentLoc.exitStatus[eid] = 'CLEAR';
        });
        deltas.push(`${targetNpc.name} convinced`);
        soundCue = 'chime';
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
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
        deltas.push(`${targetNpc.name} demands leverage`);
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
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
        currentLoc.noise = 'LOUD';
        secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
        deltas.push(`${targetNpc.name} hostile`, `+1 ${campaign.ruleset.secondaryMeterLabel}`);
        soundCue = 'danger';
        if (targetNpc.threatTag === 'ARMED_GUARD' || targetNpc.threatTag === 'HEAVY_ENFORCER') {
          combatState = 'COMBAT';
        }
        physicalRoomShift = 'Talk breaks down; the room shifts immediately to hostile footing.';
        npcBeat = {
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          disposition: targetNpc.disposition,
          status: targetNpc.status,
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
      physicalRoomShift = 'Your voice carries through the empty space with no answer.';
    }
  } else {
    // Stealth, Craft, or General tactical move
    if (isSuccess) {
      if (plan.intent === 'craft') {
        Object.keys(currentLoc.exitStatus).forEach((eid) => {
          if (currentLoc.exitStatus[eid] === 'LOCKED' || currentLoc.exitStatus[eid] === 'BLOCKED') {
            currentLoc.exitStatus[eid] = 'CLEAR';
          }
        });
        deltas.push('Bypassed lock / mechanism');
        physicalRoomShift = 'The latch clicks free cleanly, clearing the blocked route.';
      } else if (plan.intent === 'stealth') {
        wounds = wounds.filter((w) => w.code !== 'PINNED');
        combatState = 'EXPLORATION';
        currentLoc.distance = 'FAR';
        deltas.push('Broke line of sight');
        physicalRoomShift = `You melt behind ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}, resetting distance.`;
      } else {
        deltas.push('Gained leverage');
        physicalRoomShift = `You seize a cleaner angle from ${currentLoc.cover[0]?.toLowerCase() ?? 'cover'}.`;
      }
      soundCue = 'chime';
    } else if (isMixed) {
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`+1 ${campaign.ruleset.secondaryMeterLabel}`);
      physicalRoomShift = `The move lands, though ${currentLoc.hazards[0]?.toLowerCase() ?? 'loose footing'} forces a noisy recovery.`;
    } else {
      const dmg = campaign.ruleset.lethality === 'brutal' ? 2 : 1;
      vitality = Math.max(0, vitality - dmg);
      currentLoc.noise = 'ALERT';
      secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
      deltas.push(`-${dmg} ${campaign.ruleset.primaryMeterLabel}`, `+1 ${campaign.ruleset.secondaryMeterLabel}`);
      if (campaign.ruleset.lingeringWounds && effectiveRoll.tier === 'critical-failure') {
        const inflicted = pickInflictedWound(plan.intent, true, wounds, campaign.turn + 1, rng);
        wounds.push(inflicted);
        woundDelta = inflicted.label;
        deltas.push(`Wound: ${inflicted.label}`);
      }
      physicalRoomShift = plan.isStunt
        ? 'Every eye in earshot locks onto your exposed footing.'
        : `You lose traction across ${currentLoc.hazards[0]?.toLowerCase() ?? 'the rough ground'} and expose your position.`;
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
  }

  // --- BLEEDING DRAIN & BLOOD TRAIL (APPLIED ONCE PER RISKY TURN) ---
  const activeLocNow = locations.find((l) => l.id === currentLocationId) ?? currentLoc;
  if (hasWound(wounds, 'BLEEDING')) {
    vitality = Math.max(0, vitality - 1);
    activeLocNow.bloodTrail = true;
    deltas.push(`Bleeding (-1 ${campaign.ruleset.primaryMeterLabel}, blood trail)`);
    soundCue = 'danger';
  }

  // --- STUNT REALISM & LIVING NPC REACTIONS (NPCS ARE NEVER SILENT STATUES) ---
  const pickReactiveNpc = (loc: LocationNode): LocationNpc | undefined => {
    const active = loc.npcs.filter((n) => n.status === 'ACTIVE');
    return (
      active.find((n) => n.threatTag === 'HEAVY_ENFORCER') ??
      active.find((n) => n.threatTag === 'ARMED_GUARD') ??
      active.find((n) => n.threatTag === 'IMPROVISED_DEFENDER') ??
      active[0]
    );
  };

  if (plan.isStunt) {
    // Flashy stunts ALWAYS break stealth, make noise, and expose you
    activeLocNow.noise = 'LOUD';
    deltas.push('Cover blown (loud stunt)');
    const stuntWitness = pickReactiveNpc(activeLocNow);
    if (stuntWitness && !npcBeat) {
      const weapon = stuntWitness.gear.split(',')[0].trim().toLowerCase();
      if (
        stuntWitness.threatTag === 'ARMED_GUARD' ||
        stuntWitness.threatTag === 'HEAVY_ENFORCER'
      ) {
        stuntWitness.disposition = 'hostile';
        combatState = 'COMBAT';
        deltas.push(`${stuntWitness.name} alerted (hostile)`);
        npcBeat = {
          name: stuntWitness.name,
          role: stuntWitness.role,
          threatTag: stuntWitness.threatTag,
          disposition: stuntWitness.disposition,
          status: stuntWitness.status,
          gear: stuntWitness.gear,
          tell: stuntWitness.panicOrCombatTell,
          reaction: `snaps around at the crash and swings ${withArticle(weapon, true)} straight at your chest`,
          spokenLine: `"What in hell—hands up, right now!"`,
        };
      } else if (stuntWitness.threatTag === 'IMPROVISED_DEFENDER') {
        stuntWitness.disposition = 'hostile';
        npcBeat = {
          name: stuntWitness.name,
          role: stuntWitness.role,
          threatTag: stuntWitness.threatTag,
          disposition: stuntWitness.disposition,
          status: stuntWitness.status,
          gear: stuntWitness.gear,
          tell: stuntWitness.panicOrCombatTell,
          reaction: `whips around at the clatter, raising ${withArticle(weapon, true)} two-handed`,
          spokenLine: `"Hold it! Who's tearing through here?"`,
        };
      } else {
        npcBeat = {
          name: stuntWitness.name,
          role: stuntWitness.role,
          threatTag: stuntWitness.threatTag,
          disposition: stuntWitness.disposition,
          status: stuntWitness.status,
          gear: stuntWitness.gear,
          tell: stuntWitness.panicOrCombatTell,
          reaction: `stumbles back from the impact and shouts toward the nearest corridor`,
          spokenLine: `"Watch! Someone's loose in ${activeLocNow.name}!"`,
        };
      }
      soundCue = 'danger';
    }
    if (isSuccess) {
      physicalRoomShift = `Your boots slam down across the open floor of ${activeLocNow.name}—every eye in earshot snaps straight onto you, cover completely blown.`;
    }
  } else if (!npcBeat && (isFail || isMixed || plan.isLoud)) {
    // Non-stunt noisy, mixed, or failed actions STILL provoke active NPCs in the room
    const reactiveNpc = pickReactiveNpc(activeLocNow);
    if (reactiveNpc) {
      const weapon = reactiveNpc.gear.split(',')[0].trim().toLowerCase();
      const isArmed =
        reactiveNpc.threatTag === 'ARMED_GUARD' ||
        reactiveNpc.threatTag === 'HEAVY_ENFORCER';

      if (isFail) {
        if (isArmed) {
          reactiveNpc.disposition = 'hostile';
          activeLocNow.noise = 'LOUD';
          combatState = 'COMBAT';
          const clearExit = activeLocNow.connections.find(
            (cid) => (activeLocNow.exitStatus[cid] ?? 'CLEAR') === 'CLEAR'
          );
          if (clearExit) {
            activeLocNow.exitStatus[clearExit] = 'GUARDED';
          }
          deltas.push(`${reactiveNpc.name} turns hostile`);
          npcBeat = {
            name: reactiveNpc.name,
            role: reactiveNpc.role,
            threatTag: reactiveNpc.threatTag,
            disposition: reactiveNpc.disposition,
            status: reactiveNpc.status,
            gear: reactiveNpc.gear,
            tell: reactiveNpc.panicOrCombatTell,
            reaction: `steps into the lane with ${withArticle(weapon, true)} leveled and blocks the sightline`,
            spokenLine: `"Hold it right there—step into the light before I drop you!"`,
          };
        } else if (reactiveNpc.threatTag === 'IMPROVISED_DEFENDER') {
          reactiveNpc.disposition = 'hostile';
          activeLocNow.noise = 'ALERT';
          npcBeat = {
            name: reactiveNpc.name,
            role: reactiveNpc.role,
            threatTag: reactiveNpc.threatTag,
            disposition: reactiveNpc.disposition,
            status: reactiveNpc.status,
            gear: reactiveNpc.gear,
            tell: reactiveNpc.panicOrCombatTell,
            reaction: `hefts ${withArticle(weapon, true)} toward the sound and backs toward the arch`,
            spokenLine: `"Stay back—I heard that! Show yourself!"`,
          };
        } else {
          activeLocNow.noise = 'ALERT';
          npcBeat = {
            name: reactiveNpc.name,
            role: reactiveNpc.role,
            threatTag: reactiveNpc.threatTag,
            disposition: reactiveNpc.disposition,
            status: reactiveNpc.status,
            gear: reactiveNpc.gear,
            tell: reactiveNpc.panicOrCombatTell,
            reaction: `freezes and backs away from the clatter toward the side doorway`,
            spokenLine: `"Who's over there? Don't come closer—the watch is right outside!"`,
          };
        }
      } else if (isArmed) {
        activeLocNow.noise = plan.isLoud ? 'LOUD' : 'ALERT';
        if (plan.isLoud && reactiveNpc.disposition !== 'allied') {
          reactiveNpc.disposition = 'hostile';
        } else if (reactiveNpc.disposition === 'neutral') {
          reactiveNpc.disposition = 'wary';
        }
        npcBeat = {
          name: reactiveNpc.name,
          role: reactiveNpc.role,
          threatTag: reactiveNpc.threatTag,
          disposition: reactiveNpc.disposition,
          status: reactiveNpc.status,
          gear: reactiveNpc.gear,
          tell: reactiveNpc.panicOrCombatTell,
          reaction: `turns sharp toward the noise, shifting ${withArticle(weapon, true)} into a ready grip`,
          spokenLine: `"I heard boots over there—keep clear of the arch or answer for it."`,
        };
      }
    }
  }

  // --- DESPERATE STANCE EXTRA STAKES & COVER POSTURE TRANSITION ---
  const stance = plan.stance ?? 'standard';
  if (stance === 'desperate' && !isSuccess) {
    secondaryMeter = Math.min(campaign.secondaryMeterMax, secondaryMeter + 1);
    deltas.push(`Desperate fallout (+1 ${campaign.ruleset.secondaryMeterLabel})`);
  }

  if (plan.isStunt || stance === 'desperate' || isFail) {
    playerCover = 'EXPOSED';
  } else if (plan.intent === 'stealth' || plan.intent === 'recover' || (stance === 'careful' && isSuccess)) {
    playerCover = 'SOLID_COVER';
  } else if (isMixed || plan.intent === 'combat' || plan.intent === 'move') {
    playerCover = 'FRAGILE_COVER';
  } else {
    playerCover = 'SOLID_COVER';
  }

  // --- ADVANCE CLOCKS ON FAILURE / RELENTLESS PRESSURE ---
  const escalationDeltas: string[] = [];
  if (
    !acceptBargain &&
    clocks.length > 0 &&
    (isFail || (campaign.ruleset.clockPressure === 'relentless' && !isSuccess))
  ) {
    const clk = clocks[0];
    if (clk.filled < clk.segments) {
      clk.filled += 1;
      deltas.push(`Clock "${clk.name}" ${clk.filled}/${clk.segments}`);
    }
  }

  // --- MAXED THREAT CLOCKS FIRE IMMEDIATELY (NEVER SIT INERT AT 6/6) ---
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

  // --- MAXED PRESSURE / RESOLVE METER FIRES IMMEDIATELY & RESETS CLEANLY ---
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

  // --- LIVING OPEN SANDBOX: ADVANCE OFFSCREEN WORLD ---
  const offscreenNotes = advanceOffscreenWorld(locations, currentLocationId, campaign.turn + 1, rng);
  if (offscreenNotes.length > 0) {
    deltas.push(offscreenNotes[0]);
  }

  // Update COMBAT status honestly based on living hostile armed figures in room
  const remainingHostiles = activeLocNow.npcs.some(
    (n) =>
      n.status === 'ACTIVE' &&
      n.disposition === 'hostile' &&
      (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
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
      // Survived Last Stand!
      combatState = remainingHostiles ? 'COMBAT' : 'EXPLORATION';
      deathsDoorReason = undefined;
      deltas.push('Survived Last Stand');
      soundCue = 'chime';
    } else if (isFail || vitality <= 0) {
      // Failed Last Stand -> Real Death & Legacy Record!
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
      // Mixed on Last Stand: cling on at 1 vitality for one more turn
      vitality = Math.max(1, vitality);
    }
  } else if (ddCheck.triggered) {
    if (campaign.ruleset.permadeath && effectiveRoll.tier === 'critical-failure' && vitality <= 0) {
      // Instant Permadeath on critical fatal failure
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
      // Enter harrowing Death's Door final turn!
      combatState = 'DEATHS_DOOR';
      deathsDoorReason = ddCheck.reason;
      vitality = Math.max(0, vitality);
      deltas.push("DEATH'S DOOR — Final Last Stand turn");
      soundCue = 'danger';
    }
  }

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
    isStunt: plan.isStunt,
    skillUsed: plan.skill,
    outcomeTier: effectiveRoll.tier,
    devilsBargainCost,
    npcBeat: npcBeat
      ? {
          ...npcBeat,
          gear: npcBeat.gear ?? targetNpc?.gear,
          disposition: npcBeat.disposition ?? targetNpc?.disposition,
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
    offscreenEvent: escalationDeltas[0] ?? offscreenNotes[0],
    woundDelta,
    vitalityNow: vitality,
    maxVitality: campaign.maxVitality,
    secondaryLabel: campaign.ruleset.secondaryMeterLabel,
    secondaryNow: secondaryMeter,
    secondaryMax: campaign.secondaryMeterMax,
    bloodTrailActive: activeLocNow.bloodTrail,
  };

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
