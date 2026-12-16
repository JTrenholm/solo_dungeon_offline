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
    skills: { brawn: 40, agility: 75, grit: 55, wits: 55, craft: 55, nerve: 50 },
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

  // Zero-drift: bleeding drained exactly 8 vitality once on the 100-Vitality scale
  assert.equal(res.nextCampaign.vitality, campaign.vitality - 8);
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

test('roll summaries always stamp the actual d100 outcome tier (CRIT HIT/CLEAN HIT/MIXED/MISS/CRIT FAIL) and never print (10+ clean)', () => {
  const pulpRuleset = BUILT_IN_RULESETS.find((r) => r.id === 'pulp-heroic')!;
  const campaignD100 = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeTestCharacter(),
    world: BUILT_IN_WORLDS[0],
    ruleset: pulpRuleset,
    seed: 101,
  });

  const plan = parseFreeformAction('pick the lock on the panel', campaignD100);

  // Crit fail (99) -> CRIT FAIL
  const critFail = rollForPlan(plan, campaignD100, () => 0.99);
  assert.equal(critFail.roll.tier, 'critical-failure');
  assert.match(critFail.roll.summary, /· CRIT FAIL$/);
  assert.doesNotMatch(critFail.roll.summary, /10\+ clean/i);

  // Regular miss (88 > Target + 15 and < 95) -> MISS
  const miss = rollForPlan(plan, campaignD100, () => 0.88);
  assert.equal(miss.roll.tier, 'failure');
  assert.match(miss.roll.summary, /· MISS$/);
  assert.doesNotMatch(miss.roll.summary, /10\+ clean/i);

  // Clean hit (22 <= Target) -> CLEAN HIT
  const hit = rollForPlan(plan, campaignD100, () => 0.22);
  assert.equal(hit.roll.tier, 'success');
  assert.match(hit.roll.summary, /· CLEAN HIT$/);
  assert.doesNotMatch(hit.roll.summary, /10\+ clean/i);

  // Crit hit (05: tens=00, ones=5 -> <= 10 and <= Target) -> CRIT HIT
  let critStep = 0;
  const critHit = rollForPlan(plan, campaignD100, () => (critStep++ === 0 ? 0.01 : 0.55));
  assert.equal(critHit.roll.total, 5);
  assert.equal(critHit.roll.tier, 'critical-success');
  assert.match(critHit.roll.summary, /· CRIT HIT$/);
  assert.doesNotMatch(critHit.roll.summary, /10\+ clean/i);
});

test('maxed threat clock (6/6) and maxed pressure/resolve meter trigger immediate world escalations and reset cleanly', () => {
  const campaign = makeGrittyCampaign();
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
  const adj = campaign.locations.find((l) => l.id === loc.connections[0])!;

  // Ensure adjacent room has an armed patrol ready to converge
  adj.npcs = [
    {
      id: 'npc-clock-patrol',
      name: 'Warden Kael',
      role: 'Shock Guard',
      faction: 'Corsairs',
      disposition: 'wary',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 10,
      maxVitality: 10,
      gear: 'Flechette Carbine',
      calmTell: 'watches the lane',
      panicOrCombatTell: 'brings carbine up fast',
      dropEvidence: { title: 'Patrol Cipher', detail: 'Shift codes.', itemType: 'note' },
    },
  ];

  // Set clock to 5/6 so a failed roll pushes it to 6/6 and MUST fire immediately
  campaign.clocks[0].filled = campaign.clocks[0].segments - 1;
  const secondClockBefore = campaign.clocks[1]?.filled ?? 0;

  const plan = parseFreeformAction('search the lockers', campaign);
  const fail = rollForPlan(plan, campaign, () => 0.95);
  const clockRes = commitResolvedTurn({
    campaign,
    plan,
    roll: fail.roll,
    rng: () => 0.2,
  });

  // Clock fired -> reset to 0, second clock advanced, patrol converged into room, escalation recorded!
  assert.equal(clockRes.nextCampaign.clocks[0].filled, 0);
  if (clockRes.nextCampaign.clocks[1]) {
    assert.equal(clockRes.nextCampaign.clocks[1].filled, secondClockBefore + 1);
  }
  assert.ok(clockRes.escalationDeltas.length >= 1, 'Expected maxed clock escalation delta');
  const locAfterClock = clockRes.nextCampaign.locations.find((l) => l.id === loc.id)!;
  assert.ok(
    locAfterClock.npcs.some((n) => n.id === 'npc-clock-patrol'),
    'Maxed clock should converge armed patrol into player room'
  );

  // Now test maxed secondary pressure/resolve meter (6/6) -> fires escalation (exit seals when no other armed patrols exist) and resets to 0
  const meterCamp = makeGrittyCampaign(3030);
  meterCamp.locations.forEach((l) => {
    l.npcs = [];
  });
  const mLoc = meterCamp.locations.find((l) => l.id === meterCamp.currentLocationId)!;
  mLoc.connections.forEach((cid) => {
    mLoc.exitStatus[cid] = 'CLEAR';
  });
  meterCamp.secondaryMeter = meterCamp.secondaryMeterMax - 1;

  const mPlan = parseFreeformAction('kick the lantern to kill the lights', meterCamp);
  const mFail = rollForPlan(mPlan, meterCamp, () => 0.92);
  const meterRes = commitResolvedTurn({
    campaign: meterCamp,
    plan: mPlan,
    roll: mFail.roll,
    rng: () => 0.2,
  });

  assert.equal(meterRes.nextCampaign.secondaryMeter, 0, 'Maxed pressure/resolve meter must reset cleanly to 0 after firing');
  assert.ok(
    meterRes.escalationDeltas.some((d) => d.includes('Maxed')),
    'Expected maxed pressure/resolve escalation delta'
  );
  const mLocAfter = meterRes.nextCampaign.locations.find((l) => l.id === mLoc.id)!;
  assert.ok(
    Object.values(mLocAfter.exitStatus).includes('LOCKED'),
    'When no adjacent armed patrol exists, maxed pressure/resolve meter should seal an exit'
  );
});

test('honest universal skill mapping routes physical/acrobatic verbs to AGILITY (never WITS), forcing to BRAWN, enduring to GRIT', () => {
  const campaign = makeGrittyCampaign(4141);

  const agilityMoves = [
    'do a triple backflip across the room',
    'backflip past the bench',
    'somersault over the table',
    'leap across the trench',
    'vault the counter',
    'climb the drainpipe',
    'dodge behind the crate',
    'sprint across the floor',
    'sneak past the archway',
  ];
  for (const move of agilityMoves) {
    const plan = parseFreeformAction(move, campaign);
    assert.equal(plan.skill, 'agility', `Expected AGILITY for "${move}", got ${plan.skill}`);
  }

  assert.equal(parseFreeformAction('force open the heavy bronze door', campaign).skill, 'brawn');
  assert.equal(parseFreeformAction('endure the choking fumes', campaign).skill, 'grit');
  assert.equal(parseFreeformAction('pick the lock on the grate', campaign).skill, 'craft');
  assert.equal(parseFreeformAction('bluff the watchman', campaign).skill, 'nerve');
  assert.equal(parseFreeformAction('spot the hidden mechanism', campaign).skill, 'wits');
});

test('flashy stunts apply penalties in BOTH Gritty Realism and Pulp & Heroic, break stealth, and provoke armed NPCs', () => {
  const pulpRuleset =
    BUILT_IN_RULESETS.find((r) => r.stuntStrictness === 'cinematic') ?? BUILT_IN_RULESETS[1];
  const reliquary = BUILT_IN_WORLDS.find((w) => w.id === 'sunken-reliquary') ?? BUILT_IN_WORLDS[2];
  const pulpCamp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeTestCharacter(),
    world: reliquary,
    ruleset: pulpRuleset,
    seed: 5151,
  });

  const loc = pulpCamp.locations.find((l) => l.id === pulpCamp.currentLocationId)!;
  loc.npcs = [
    {
      id: 'npc-aldous-test',
      name: 'Brother Aldous',
      role: 'Cloister Watchman',
      faction: 'Order of the Tide',
      disposition: 'wary',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 9,
      maxVitality: 9,
      gear: 'Halberd, iron lantern',
      calmTell: 'sweeps lantern light across the water',
      panicOrCombatTell: 'levels his halberd across the aisle',
      dropEvidence: { title: 'Vault Key', detail: 'Opens the reliquary.', itemType: 'key' },
    },
  ];

  const stuntPlan = parseFreeformAction('do a triple backflip across the room', pulpCamp);
  assert.equal(stuntPlan.skill, 'agility');
  assert.equal(stuntPlan.isStunt, true);
  assert.equal(stuntPlan.isLoud, true);
  const stuntChip = stuntPlan.modifiers.find((m) => m.label.includes('Stunt'));
  assert.ok(stuntChip && stuntChip.value < 0, `Expected negative stunt penalty even in Pulp & Heroic, got ${JSON.stringify(stuntChip)}`);

  // Even on a clean hit (d100 roll-under 05), a flashy stunt breaks stealth, exposes you, and provokes the armed watchman
  const hitRoll = rollForPlan(stuntPlan, pulpCamp, () => 0.05);
  const res = commitResolvedTurn({
    campaign: pulpCamp,
    plan: stuntPlan,
    roll: hitRoll.roll,
    rng: () => 0.2,
  });
  const locAfter = res.nextCampaign.locations.find((l) => l.id === loc.id)!;
  assert.equal(locAfter.noise, 'LOUD');
  assert.equal(res.nextCampaign.playerCover, 'EXPOSED');
  assert.equal(locAfter.npcs[0].disposition, 'hostile');
  assert.ok(res.factCard.npcBeat?.spokenLine, 'Armed watchman must verbally react to a loud stunt');
});

test('living NPCs react visibly to noisy failures and repeated passes past armed guards instead of standing like statues', () => {
  const campaign = makeGrittyCampaign(6262);
  const startLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
  const neighborId = startLoc.connections[0];
  const neighbor = campaign.locations.find((l) => l.id === neighborId)!;

  // 1. Failed search in a room with a wary armed guard shifts them hostile & triggers spoken challenge
  startLoc.npcs = [
    {
      id: 'npc-living-guard',
      name: 'Sergeant Vane',
      role: 'Watchman',
      faction: 'Garrison',
      disposition: 'wary',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 10,
      maxVitality: 10,
      gear: 'Carbine, baton',
      calmTell: 'scans the hall',
      panicOrCombatTell: 'raises his carbine fast',
      dropEvidence: { title: 'Keyring', detail: 'Opens side doors.', itemType: 'key' },
    },
  ];
  const failSearchPlan = parseFreeformAction('search the wall safe', campaign);
  const failRoll = rollForPlan(failSearchPlan, campaign, () => 0.95);
  const failRes = commitResolvedTurn({
    campaign,
    plan: failSearchPlan,
    roll: failRoll.roll,
    rng: () => 0.2,
  });
  const startAfterFail = failRes.nextCampaign.locations.find((l) => l.id === startLoc.id)!;
  assert.equal(startAfterFail.npcs[0].disposition, 'hostile');
  assert.equal(failRes.nextCampaign.combatState, 'COMBAT');
  assert.ok(failRes.factCard.npcBeat?.spokenLine?.includes('"'), 'Guard must bark a spoken challenge on noisy failure');

  // 2. Passing back through an already-visited room with a wary armed guard provokes a challenge
  startLoc.npcs = [];
  startLoc.exitStatus[neighborId] = 'CLEAR';
  neighbor.visited = true;
  neighbor.npcs = [
    {
      id: 'npc-repeat-guard',
      name: 'Lyra Fane',
      role: 'Vault Sentry',
      faction: 'Order',
      disposition: 'wary',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 10,
      maxVitality: 10,
      gear: 'Short lance',
      calmTell: 'watches the arch',
      panicOrCombatTell: 'levels her lance across the door',
      dropEvidence: { title: 'Seal', detail: 'Wax seal.', itemType: 'key' },
    },
  ];
  const moveBackPlan = parseFreeformAction(`move to ${neighbor.name}`, campaign);
  const moveBackRes = commitResolvedTurn({ campaign, plan: moveBackPlan });
  const neighborAfter = moveBackRes.nextCampaign.locations.find((l) => l.id === neighborId)!;
  assert.equal(neighborAfter.noise, 'ALERT');
  assert.equal(neighborAfter.npcs[0].disposition, 'hostile');
  assert.ok(moveBackRes.factCard.npcBeat?.spokenLine?.includes('Back again'));
});

