import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { createNewCampaign } from './worldGenerator';
import { overridePlanSkill, parseFreeformAction } from './intentParser';
import { commitResolvedTurn, rollForPlan, undoLastTurn } from './codeBrain';
import { createWound } from './traumaSystem';
import type { CampaignState, CharacterProfile, GraveyardRecord } from '../types/game';

function makeTestCharacter(): CharacterProfile {
  return {
    id: 'test-char-1',
    name: 'Maren Vance',
    role: 'Infiltrator',
    goal: 'Extract the black-box ledger.',
    perk: 'Silent Footwork',
    flaw: {
      id: 'bad-knee',
      name: 'Bad Knee',
      mechanicalEffect: 'Penalty on sprints, vaults, flips, and rapid agility stunts.',
      triggerSkill: 'agility',
    },
    skills: { brawn: 2, agility: 4, grit: 3, wits: 3, craft: 3, nerve: 2 },
    avatar: {
      build: 'lean',
      headwear: 'hood',
      gear: 'trenchcoat',
      face: 'cheek-scar',
      accentColor: '#d99b26',
    },
    campaignsSurvived: 0,
    createdAt: 1_700_000_000_000,
  };
}

function makeGrittyCampaign(seed = 2026): CampaignState {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];
  return createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeTestCharacter(),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed,
  });
}

test('zero-risk free actions (look around & CLEAR exit move) resolve without forcing a dice roll', () => {
  const campaign = makeGrittyCampaign();
  const currentLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;

  // 1. Look around -> free observation
  const obsPlan = parseFreeformAction('look around', campaign);
  assert.equal(obsPlan.rejected, false);
  assert.equal(obsPlan.requiresRoll, false);
  assert.equal(obsPlan.intent, 'observe');

  const obsRes = commitResolvedTurn({ campaign, plan: obsPlan });
  assert.equal(obsRes.nextCampaign.vitality, campaign.vitality);
  assert.equal(obsRes.factCard.outcomeTier, 'free-action');

  // 2. Move through a genuinely CLEAR exit with no hostile armed blockers -> free move
  currentLoc.npcs = [];
  const clearNeighborId = currentLoc.connections[0];
  currentLoc.exitStatus[clearNeighborId] = 'CLEAR';
  const clearNeighbor = campaign.locations.find((l) => l.id === clearNeighborId)!;

  const movePlan = parseFreeformAction(`move to ${clearNeighbor.name}`, campaign);
  assert.equal(movePlan.rejected, false);
  assert.equal(movePlan.requiresRoll, false);
  assert.equal(movePlan.targetLocationId, clearNeighborId);

  const moveRes = commitResolvedTurn({ campaign, plan: movePlan });
  assert.equal(moveRes.nextCampaign.currentLocationId, clearNeighborId);
  assert.equal(moveRes.factCard.outcomeTier, 'free-action');
});

test('2-step intent catcher rejects impossible moves and blocks casual rest/looting during active COMBAT', () => {
  const campaign = makeGrittyCampaign();

  // Impossible genre-breaking move
  const fireball = parseFreeformAction('cast fireball at the door', campaign);
  assert.equal(fireball.rejected, true);
  assert.ok(fireball.rejectionReason && fireball.rejectionReason.length > 10);

  // Active combat blocks casual resting & relaxed looting
  campaign.combatState = 'COMBAT';
  const restBlocked = parseFreeformAction('take a nap behind the crates', campaign);
  assert.equal(restBlocked.rejected, true);
  assert.ok(restBlocked.tacticalBlock?.includes('ACTIVE COMBAT'));

  const lootBlocked = parseFreeformAction('casually loot the room', campaign);
  assert.equal(lootBlocked.rejected, true);
  assert.ok(lootBlocked.tacticalBlock?.includes('ACTIVE COMBAT'));
});

test('honest reckless stunt penalties (-30% to -40% in Gritty Realism) and physically relevant Bad Knee flaw + 1-tap Skill Override', () => {
  const campaign = makeGrittyCampaign();

  // Reckless stunt + Bad Knee triggered on backflip sprint
  const stuntPlan = parseFreeformAction('backflip over the railing and tackle the guard', campaign);
  assert.equal(stuntPlan.requiresRoll, true);
  const stuntChip = stuntPlan.modifiers.find((m) => m.label.includes('Stunt'));
  assert.ok(stuntChip, 'Expected a stunt penalty chip');
  assert.ok(stuntChip.value <= -30 && stuntChip.value >= -45, `Expected -30% to -45%, got ${stuntChip.value}`);

  // Bad Knee triggers on sprint/flip agility action, NOT on quiet lockpicking craft action
  const sprintPlan = parseFreeformAction('sprint past the sentry', campaign);
  const kneeOnSprint = sprintPlan.modifiers.find((m) => m.label.includes('Bad Knee'));
  assert.ok(kneeOnSprint && kneeOnSprint.value === -15, 'Bad Knee should apply -15% on sprinting');

  const craftPlan = parseFreeformAction('pick the lock on the panel', campaign);
  const kneeOnCraft = craftPlan.modifiers.find((m) => m.label.includes('Bad Knee'));
  assert.equal(kneeOnCraft, undefined, 'Bad Knee must NOT apply to fine lockpicking');

  // 1-tap Skill Override recalculates odds cleanly
  const overridden = overridePlanSkill(craftPlan, 'brawn', campaign);
  assert.equal(overridden.skill, 'brawn');
  assert.notEqual(overridden.targetNumber, craftPlan.targetNumber);
});

test('zero plot armor: killing any NPC drops physical evidence & triggers power vacuum; unarmed civilians panic/flee instead of pulling rifles', () => {
  const campaign = makeGrittyCampaign();
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;

  // Put an unarmed civilian in the room and force a failed attack -> civilian MUST flee/scream, NOT shoot back
  const civ = {
    id: 'npc-civ-test',
    name: 'Talia Reed',
    role: 'Deck Clerk',
    faction: 'Crew',
    disposition: 'wary' as const,
    threatTag: 'UNARMED_CIVILIAN' as const,
    status: 'ACTIVE' as const,
    alive: true,
    vitality: 6,
    maxVitality: 6,
    gear: 'Clipboard and brass key',
    calmTell: 'checks the manifest',
    panicOrCombatTell: 'clutches her collar, wide-eyed',
    isKeyFigure: true,
    dropEvidence: {
      title: 'Captain Override Card',
      detail: 'Magnetic card stamped for Reactor Bay.',
      itemType: 'keycard' as const,
    },
  };
  loc.npcs = [civ];

  const attackCivPlan = parseFreeformAction('grab Talia Reed and strike her', campaign);
  const failRoll = rollForPlan(attackCivPlan, campaign, () => 0.99); // roll 99 -> critical fail
  const failRes = commitResolvedTurn({
    campaign,
    plan: attackCivPlan,
    roll: failRoll.roll,
    rng: () => 0.5,
  });

  // Player took ZERO gunshot vitality damage from an unarmed civilian!
  assert.equal(failRes.nextCampaign.vitality, campaign.vitality);
  assert.equal(failRes.factCard.npcBeat?.threatTag, 'UNARMED_CIVILIAN');
  assert.ok(failRes.factCard.physicalRoomShift?.includes('bolts') || failRes.factCard.physicalRoomShift?.includes('scream'));

  // Now succeed (0.12 -> tens=1, ones=1 -> d100 roll 11 <= target) -> unarmed key figure dies with ZERO plot armor, drops physical evidence, and triggers power vacuum
  const killRoll = rollForPlan(attackCivPlan, campaign, () => 0.12);
  const killRes = commitResolvedTurn({
    campaign,
    plan: attackCivPlan,
    roll: killRoll.roll,
    rng: () => 0.5,
  });

  const locAfter = killRes.nextCampaign.locations.find((l) => l.id === loc.id)!;
  const deadCiv = locAfter.npcs.find((n) => n.id === 'npc-civ-test')!;
  assert.equal(deadCiv.status, 'DEAD');
  assert.equal(deadCiv.alive, false);
  assert.ok(locAfter.droppedLoot.some((d) => d.title === 'Captain Override Card'));
  assert.ok(killRes.nextCampaign.secondaryMeter > campaign.secondaryMeter, 'Key figure death should trigger power vacuum spike');
});

test('BLEEDING drains vitality once per risky turn, leaves a blood trail, and attracts adjacent armed patrols', () => {
  const campaign = makeGrittyCampaign();
  campaign.wounds.push(createWound('BLEEDING', 1));
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
  loc.npcs = [];
  const adj = campaign.locations.find((l) => l.id === loc.connections[0])!;
  adj.npcs = [
    {
      id: 'patrol-tracker',
      name: 'Vex Marauder',
      role: 'Boarder',
      faction: 'Void-Reavers',
      disposition: 'hostile',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 9,
      maxVitality: 9,
      gear: 'Carbine',
      calmTell: 'checks ammo',
      panicOrCombatTell: 'sweeps carbine muzzle across the doorway',
      dropEvidence: { title: 'Comms Rig', detail: 'Tuned to patrol channel.', itemType: 'radio' },
    },
  ];

  const searchPlan = parseFreeformAction('search the lockers', campaign);
  const okRoll = rollForPlan(searchPlan, campaign, () => 0.1);
  // rng 0.9 ensures blood trail check (> 0.35) triggers tracking patrol
  const res = commitResolvedTurn({
    campaign,
    plan: searchPlan,
    roll: okRoll.roll,
    rng: () => 0.9,
  });

  // Zero-drift: bleeding drained exactly 1 vitality once
  assert.equal(res.nextCampaign.vitality, campaign.vitality - 1);
  const locAfter = res.nextCampaign.locations.find((l) => l.id === loc.id)!;
  assert.equal(locAfter.bloodTrail, true);
  assert.ok(
    locAfter.npcs.some((n) => n.id === 'patrol-tracker'),
    'Adjacent armed patrol should track the blood trail into the room'
  );
});

test("Devil's Bargain turns failure into Mixed and applies its cost exactly once (zero drift)", () => {
  const campaign = makeGrittyCampaign();
  const plan = parseFreeformAction('kick the lantern to kill the lights', campaign);
  const preview = rollForPlan(plan, campaign, () => 0.85);
  assert.equal(preview.offersDevilsBargain, true);

  const beforeMeter = campaign.secondaryMeter;
  const beforeClock = campaign.clocks[0].filled;

  const res = commitResolvedTurn({
    campaign,
    plan,
    roll: preview.roll,
    acceptDevilsBargain: true,
    rng: () => 0.2,
  });

  // Lights killed (Mixed), +1 from mixed sabotage + +2 from bargain = +3 secondary meter max capped, Grazed wound added once, clock ticked once
  assert.equal(res.factCard.outcomeTier, 'mixed');
  assert.ok(res.nextCampaign.wounds.some((w) => w.code === 'GRAZED'));
  assert.equal(res.nextCampaign.clocks[0].filled, beforeClock + 1);
  assert.equal(
    res.nextCampaign.secondaryMeter,
    Math.min(campaign.secondaryMeterMax, beforeMeter + 3)
  );
});

test("Phantom Devil's Bargain is impossible on clean hits or mixed rolls", () => {
  const campaign = makeGrittyCampaign();
  const plan = parseFreeformAction('kick the lantern to kill the lights', campaign);

  // Clean success roll (roll 11 <= target)
  const cleanPreview = rollForPlan(plan, campaign, () => 0.12);
  assert.ok(
    cleanPreview.roll.tier === 'success' || cleanPreview.roll.tier === 'critical-success',
    `Expected clean hit, got ${cleanPreview.roll.tier}`
  );
  assert.equal(cleanPreview.offersDevilsBargain, false);

  const beforeClock = campaign.clocks[0].filled;
  const beforeMeter = campaign.secondaryMeter;

  // Even if acceptDevilsBargain: true is erroneously passed, codeBrain MUST ignore it on a clean hit
  const cleanRes = commitResolvedTurn({
    campaign,
    plan,
    roll: cleanPreview.roll,
    acceptDevilsBargain: true,
    rng: () => 0.2,
  });

  assert.equal(cleanRes.factCard.devilsBargainCost, undefined);
  assert.equal(cleanRes.nextCampaign.wounds.length, 0);
  assert.equal(cleanRes.nextCampaign.clocks[0].filled, beforeClock);
  assert.equal(cleanRes.nextCampaign.secondaryMeter, beforeMeter);
});

test("Death's Door -> Failed Permadeath Last Stand locks Undo, generates 3-line Epitaph, and seeds Legacy corpse into future campaigns", () => {
  const survivalHorror =
    BUILT_IN_RULESETS.find((r) => r.id === 'survival-horror') ?? BUILT_IN_RULESETS[2];
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeTestCharacter(),
    world: BUILT_IN_WORLDS[0],
    ruleset: survivalHorror,
    seed: 2026,
  });
  campaign.vitality = 1;
  campaign.combatState = 'DEATHS_DOOR';
  campaign.deathsDoorReason = 'Vitality depleted';

  const plan = parseFreeformAction('shoot the armed guard', campaign);
  const failRoll = rollForPlan(plan, campaign, () => 0.9);
  const res = commitResolvedTurn({
    campaign,
    plan,
    roll: failRoll.roll,
    rng: () => 0.5,
  });

  assert.equal(res.nextCampaign.status, 'dead');
  assert.equal(res.nextCampaign.undoLocked, true);
  assert.equal(undoLastTurn(res.nextCampaign), null, 'Undo MUST be locked on fatal Permadeath');
  assert.ok(res.nextCampaign.epitaph && res.nextCampaign.epitaph.length === 3);
  assert.ok(res.graveyardRecord);
  assert.equal(res.graveyardRecord.epitaphLines.length, 3);

  // Seed this Legacy Record into a brand-new run in the same world!
  const legacyRecords: GraveyardRecord[] = [res.graveyardRecord];
  const nextRun = createNewCampaign({
    slotId: 2,
    playMode: 'visual',
    character: { ...makeTestCharacter(), id: 'char-successor', name: 'Rowan Hale' },
    world: BUILT_IN_WORLDS[0],
    ruleset: campaign.ruleset,
    seed: 9999,
    legacyRecords,
  });

  const hasLegacyLoot = nextRun.locations.some((loc) =>
    loc.droppedLoot.some((d) => d.itemType === 'legacy' && d.sourceNpcName === 'Maren Vance')
  );
  assert.equal(hasLegacyLoot, true, 'New run in same world must inherit fallen character corpse/gear');
});

test('Confirmed Undo restores exact prior state cleanly on non-fatal turns', () => {
  const campaign = makeGrittyCampaign();
  const plan = parseFreeformAction('search the lockers', campaign);
  const roll = rollForPlan(plan, campaign, () => 0.92);
  const after = commitResolvedTurn({ campaign, plan, roll: roll.roll, rng: () => 0.5 }).nextCampaign;

  assert.equal(after.turn, campaign.turn + 1);
  assert.equal(after.undoStack.length, 1);

  const restored = undoLastTurn(after);
  assert.ok(restored);
  assert.equal(restored.turn, campaign.turn);
  assert.equal(restored.vitality, campaign.vitality);
  assert.equal(restored.secondaryMeter, campaign.secondaryMeter);
  assert.equal(restored.ammo, campaign.ammo);
  assert.equal(restored.supplies, campaign.supplies);
  assert.equal(restored.undoStack.length, 0);
});
