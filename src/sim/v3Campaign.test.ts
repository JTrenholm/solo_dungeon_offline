import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileV3Action,
  createV3Campaign,
  evaluateZoomTier,
  pickupFloorAsset,
  resolveV3Turn,
  runCrewDispatch,
  runEmpireDecree,
  spawnLegacySuccessor,
  type V3CampaignState,
} from './v3Campaign';

test('v3Campaign: creates deterministic 50-tick campaign, applies player 0-100% skills, and resolves turns', () => {
  const camp = createV3Campaign({
    slotId: 1,
    cartridgeId: 'iron_meridian',
    playerName: 'Vex Calder',
    archetype: 'Infiltrator',
    seed: 'v3-unit-1',
  });

  assert.equal(camp.version, 3);
  assert.equal(camp.slotId, 1);
  assert.equal(camp.status, 'ALIVE');
  assert.equal(camp.world.tick, 50);
  assert.equal(camp.player.tier, 'STREET');
  assert.equal(camp.player.vitality, 100);
  assert.equal(camp.player.skills.stealth, 74);

  const contract = compileV3Action(camp, 'hide in shadows and watch quietly without firing');
  assert.equal(contract.primitive, 'STEALTH_SETUP');
  assert.equal(contract.baseChance, 74, 'Infiltrator stealth skill (74%) must drive Agility baseChance');

  const after = resolveV3Turn(camp, contract, 12, 'hide in shadows and watch quietly without firing');
  assert.equal(after.turn, 2);
  assert.equal(after.world.tick, 51);
  assert.ok(after.player.activeSetup !== null, 'STEALTH_SETUP success must grant activeSetup');
  assert.equal(after.log.length, 2);
});

test('v3Campaign: Zoom Tier auto-promotes STREET -> CREW -> EMPIRE and unlocks Crew Dispatch + Empire Decrees', () => {
  const base = createV3Campaign({
    slotId: 2,
    cartridgeId: 'crown_of_ashes',
    playerName: 'Seren Vale',
    archetype: 'Fixer',
    seed: 'v3-zoom-2',
  });

  const leaderIds = new Set(base.world.factions.map((f) => f.leaderId));
  const recruitable = base.world.actors.find(
    (a) => a.alive && a.status === 'FREE' && !leaderIds.has(a.id)
  )!;
  const withCrew: V3CampaignState = {
    ...base,
    player: {
      ...base.player,
      crewActorIds: [recruitable.id],
    },
  };
  assert.equal(evaluateZoomTier(withCrew), 'CREW');

  const crewCamp: V3CampaignState = {
    ...withCrew,
    player: { ...withCrew.player, tier: 'CREW' },
  };
  const afterScout = runCrewDispatch(crewCamp, 'SCOUT_ADJACENT', recruitable.id);
  assert.equal(afterScout.world.tick, crewCamp.world.tick + 1);
  assert.equal(afterScout.player.lastCrewDispatchTurn, crewCamp.turn);

  // Second dispatch in the same turn must be blocked (once-per-turn rule)
  const blockedSecond = runCrewDispatch(afterScout, 'STEAL_ASSET', recruitable.id);
  assert.equal(blockedSecond.world.tick, afterScout.world.tick, 'Crew Dispatch is strictly once per turn');

  // Promote to EMPIRE via 3 owned nodes
  const owned3 = afterScout.world.nodes.slice(0, 3).map((n) => n.id);
  const empireReady: V3CampaignState = {
    ...afterScout,
    player: {
      ...afterScout.player,
      ownedNodeIds: owned3,
      credits: 400,
    },
  };
  assert.equal(evaluateZoomTier(empireReady), 'EMPIRE');

  const empireCamp: V3CampaignState = {
    ...empireReady,
    player: { ...empireReady.player, tier: 'EMPIRE' },
  };
  const targetFac = empireCamp.world.factions[0];
  const prevRes = targetFac.resources;
  const afterDecree = runEmpireDecree(empireCamp, 'BLOCKADE_HUB', targetFac.id);
  const mutatedFac = afterDecree.world.factions.find((f) => f.id === targetFac.id)!;
  assert.ok(mutatedFac.resources < prevRes, 'BLOCKADE_HUB decree must reduce target faction resources');
  assert.equal(afterDecree.player.credits, 340, 'BLOCKADE_HUB decree must deduct 60 credits');
});

test('v3Campaign: Combat damage + True Permadeath Legacy drops Stash, transfers turf, runs 15-tick skip, and spawns Successor', () => {
  const base = createV3Campaign({
    slotId: 3,
    cartridgeId: 'crown_of_ashes',
    playerName: 'Dorian Ash',
    archetype: 'Bruiser',
    seed: 'v3-legacy-3',
  });

  const localActor = base.world.actors.find((a) => a.alive && a.status === 'FREE')!;
  const ownedNodeId = base.world.nodes.find((n) => n.id !== localActor.locationId)!.id;

  const woundedState: V3CampaignState = {
    ...base,
    player: {
      ...base.player,
      vitality: 20, // Low VIT so a CRITICAL_FAIL combat roll (-35 VIT) is fatal
      credits: 120,
      currentNodeId: localActor.locationId,
      ownedNodeIds: [ownedNodeId],
      tier: 'CREW',
    },
  };

  const combatContract = compileV3Action(woundedState, `attack ${localActor.name}`, {
    overridePrimitive: 'FORCE_COMBAT',
    overrideTargetActorId: localActor.id,
  });

  // Roll 98 -> CRITICAL_FAIL -> -35 VIT -> vitality drops to 0 -> True Permadeath Legacy!
  const deadState = resolveV3Turn(woundedState, combatContract, 98, `attack ${localActor.name}`);
  assert.equal(deadState.status, 'DEAD');
  assert.equal(deadState.player.vitality, 0);
  assert.equal(deadState.deadLineage.length, 1);

  const record = deadState.deadLineage[0];
  assert.equal(record.name, 'Dorian Ash');
  assert.equal(record.stashAssetName, "Dorian Ash's Stash");
  // 1 tick from executeContract + 15 ticks from Legacy Time-Skip = +16 ticks total
  assert.equal(deadState.world.tick, base.world.tick + 16);
  // CHRONICLE cartridge increments eraYearsElapsed by 5 during Legacy Time-Skip
  assert.equal(deadState.world.eraYearsElapsed, 5);

  // Stash must exist as a real SimAsset on the death node
  const stash = deadState.world.assets.find((a) => a.id === record.stashAssetId);
  assert.ok(stash, 'Predecessor stash must exist as a real SimAsset in the mutated world');
  assert.equal(stash.locationId, localActor.locationId);

  // Owned node must have been seized by an opposing faction
  const transferredNode = deadState.world.nodes.find((n) => n.id === ownedNodeId)!;
  assert.ok(
    transferredNode.controllerFactionId !== null,
    'Owned node must transfer to an opposing faction on death'
  );

  // Spawn Successor into the exact mutated world
  const successor = spawnLegacySuccessor(deadState, 'Lyra Ash', 'Infiltrator');
  assert.equal(successor.status, 'ALIVE');
  assert.equal(successor.player.name, 'Lyra Ash');
  assert.equal(successor.player.tier, 'STREET');
  assert.equal(successor.player.vitality, 100);
  assert.equal(successor.world.tick, deadState.world.tick);
  assert.equal(successor.deadLineage.length, 1);

  // Successor moves to death node and claims predecessor's stash
  const atDeathNode: V3CampaignState = {
    ...successor,
    player: { ...successor.player, currentNodeId: stash.locationId },
  };
  const afterPickup = pickupFloorAsset(atDeathNode, stash.id);
  assert.ok(
    afterPickup.player.inventory.some((a) => a.id === stash.id),
    'Successor must be able to claim dead predecessor stash'
  );
  assert.ok(
    afterPickup.player.credits > atDeathNode.player.credits,
    'Claiming a legacy stash must recover bonus credits'
  );
});
