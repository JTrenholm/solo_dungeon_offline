import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compilePlayerAction,
  executeContract,
  extractRestraints,
  generateWorld,
  scorePrimitivesSync,
  type SimAsset,
} from './index';

test('Step A & Hard Move Lock: negated combat + body-part phrasing compiles strictly to STEALTH_SETUP, NEVER FORCE_COMBAT or MOVE_TRAVERSE', () => {
  const world = generateWorld('iron_meridian', 'meridian-77', 50);
  const actor = world.actors.find((a) => a.alive && a.status === 'FREE')!;
  const firstName = actor.name.split(' ')[0];

  const restraints = extractRestraints(
    `aim at ${firstName}'s head from cover without firing and stay here`
  );
  assert.equal(restraints.holdFire, true);
  assert.equal(restraints.stealthy, true);
  assert.equal(restraints.stayInRoom, true);

  const contract = compilePlayerAction(
    `aim at ${firstName}'s head from cover without firing`,
    world,
    actor.locationId,
    []
  );

  assert.equal(contract.primitive, 'STEALTH_SETUP');
  assert.equal(contract.hostile, false);
  assert.equal(contract.targetActorId, actor.id);
  assert.equal(contract.targetExitId, null);
  assert.equal(contract.engineMode, 'deterministic-vec');
  assert.ok(
    contract.affordanceChain.some((c) => c.includes('Aim Lock')),
    'STEALTH_SETUP must advertise Aim Lock tactical advantage'
  );
});

test('Step B Hard Move Lock: MOVE_TRAVERSE matches connected exits and blocks body parts or unreachable rooms', () => {
  const world = generateWorld('iron_meridian', 'meridian-77', 50);
  const startNode = world.nodes.find((n) => n.id === 'bridge')!;
  const connectedExit = world.nodes.find((n) => n.id === startNode.connections[0])!;

  const moveContract = compilePlayerAction(
    `slip quietly into the ${connectedExit.name}`,
    world,
    startNode.id,
    []
  );
  assert.equal(moveContract.primitive, 'MOVE_TRAVERSE');
  assert.equal(moveContract.targetExitId, connectedExit.id);
  assert.equal(moveContract.hostile, false);

  // Body part ("behind his back") must NEVER trigger MOVE_TRAVERSE
  const localActor = world.actors.find(
    (a) => a.alive && a.status === 'FREE' && a.locationId === startNode.id
  ) ?? world.actors.find((a) => a.alive && a.status === 'FREE')!;
  const backContract = compilePlayerAction(
    `sneak behind ${localActor.name.split(' ')[0]}'s back quietly without alerting anyone`,
    world,
    localActor.locationId,
    []
  );
  assert.notEqual(backContract.primitive, 'MOVE_TRAVERSE');
});

test('Step D Affordance Physics: Clue Leverage grants +25% bonus and Ventable/Flammable sabotage triggers room hazards', () => {
  const world = generateWorld('iron_meridian', 'meridian-77', 50);
  const targetActor = world.actors.find((a) => a.alive && a.status === 'FREE')!;

  // Synthetic clue in player inventory matching targetActor.id
  const clue: SimAsset = {
    id: 'art_test_chit',
    name: `Encrypted Payout Chit (${targetActor.name})`,
    kind: 'INTEL',
    value: 45,
    ownerActorId: null,
    locationId: targetActor.locationId,
    tags: ['leverage', 'corruptible'],
    originEventId: 'evt_1_1',
    subjectActorId: targetActor.id,
  };

  const leverageContract = compilePlayerAction(
    `blackmail ${targetActor.name} with the Encrypted Payout Chit to force surrender`,
    world,
    targetActor.locationId,
    [clue]
  );

  assert.equal(leverageContract.primitive, 'LEVERAGE_BLACKMAIL');
  assert.equal(leverageContract.targetActorId, targetActor.id);
  assert.equal(leverageContract.usedAssetId, clue.id);
  assert.ok(
    leverageContract.modifiers.some((m) => m.label === 'Verified Proof' && m.delta === 25),
    'Holding a matching clue must apply Verified Proof +25%'
  );

  // Airlock Ring has pressurized + ventable tags
  const sabotageContract = compilePlayerAction(
    'blow the manual airlock seal and vent the compartment to vacuum',
    world,
    'airlock_ring',
    []
  );
  assert.equal(sabotageContract.primitive, 'SABOTAGE_ENVIRONMENT');
  assert.ok(
    sabotageContract.modifiers.some((m) => m.delta > 0 && /ventable|pressurized/i.test(m.label)),
    'Ventable/pressurized room must grant sabotage affordance bonus'
  );
  assert.ok(
    sabotageContract.affordanceChain.some((c) => /Decompression|Vent/i.test(c)),
    'Affordance chain must explain pressurized vent hazard'
  );
});

test('Step E executeContract: applies success or fail-forward mutations AND advances 1 off-screen faction tick immutably', () => {
  const world = generateWorld('crown_of_ashes', 'ash-crown-09', 50);
  const snapshotBefore = JSON.stringify(world);
  const startNode = world.nodes[0];
  const exitNode = world.nodes.find((n) => n.id === startNode.connections[0])!;

  // 1. Stealth setup success grants persistent Aim Lock (+15%) + advances tick 50 -> 51
  const setupContract = compilePlayerAction(
    'hide in the shadows and watch quietly without firing',
    world,
    startNode.id,
    []
  );
  const setupRes = executeContract(world, setupContract, 18, startNode.id);
  assert.equal(JSON.stringify(world), snapshotBefore, 'executeContract MUST NOT mutate original world');
  assert.equal(setupRes.succeeded, true);
  assert.equal(setupRes.world.tick, 51, 'executeContract must advance 1 off-screen tick');
  assert.ok(setupRes.tacticalAdvantageGranted && setupRes.tacticalAdvantageGranted.delta === 15);
  assert.ok(setupRes.offscreenEvent !== null, 'Off-screen faction tick must emit a HistoryEvent');

  // 2. Fail-Forward on high miss roll (92): NEVER "nothing happens" — must mutate heat/security/clock/rumor
  const moveContract = compilePlayerAction(
    `slip into ${exitNode.name}`,
    world,
    startNode.id,
    []
  );
  const failRes = executeContract(world, moveContract, 92, startNode.id);
  assert.equal(failRes.succeeded, false);
  assert.equal(failRes.world.tick, 51);
  assert.ok(
    failRes.playerMutations.length >= 2,
    'Fail-Forward must produce real world mutations, never nothing happens'
  );
  assert.equal(
    failRes.nextPlayerNodeId,
    exitNode.id,
    'Fail-forward traverse still pushes through while escalating heat/clock'
  );
});

test('Semantic Embedder: deterministic cosine vectors cleanly rank distinct action intents at 0 ms', () => {
  const s1 = scorePrimitivesSync('vent the airlock and short out the conductive power relays');
  const s2 = scorePrimitivesSync('search the room for hidden clues and eavesdrop on local rumors');
  const s3 = scorePrimitivesSync('bribe the guard and negotiate a quiet truce');

  assert.equal(s1.bestPrimitive, 'SABOTAGE_ENVIRONMENT');
  assert.equal(s2.bestPrimitive, 'INVESTIGATE_INTEL');
  assert.equal(s3.bestPrimitive, 'SOCIAL_PERSUADE');
});

test('Phase 3 Part 1 Edge Cases: Strict Room-Presence Lock + Proof-Gated Blackmail (-20% Empty Bluff vs +25% Verified Proof via Rumor)', () => {
  const world = generateWorld('iron_meridian', 'meridian-77', 50);
  const startNode = world.nodes[0];
  const offRoomActor = world.actors.find(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId !== startNode.id
  )!;

  // 1. Naming an off-room actor in a combat/blackmail/stealth prompt MUST reroute to INVESTIGATE_INTEL with warning
  const offRoomContract = compilePlayerAction(
    `shoot ${offRoomActor.name} right now`,
    world,
    startNode.id,
    []
  );
  assert.equal(offRoomContract.primitive, 'INVESTIGATE_INTEL');
  assert.equal(offRoomContract.targetActorId, null);
  assert.equal(
    offRoomContract.warning,
    `${offRoomActor.name} is not in ${startNode.name}`,
    'Off-room actor must emit explicit room-presence warning'
  );

  // 2. Blackmail without clue or known implicating rumor MUST apply Empty Bluff (-20%)
  const localActor = world.actors.find((a) => a.alive && a.status === 'FREE')!;
  const bluffContract = compilePlayerAction(
    `blackmail ${localActor.name} and threaten to expose their secret`,
    world,
    localActor.locationId,
    [],
    { overridePrimitive: 'LEVERAGE_BLACKMAIL', overrideTargetActorId: localActor.id, knownRumorIds: [] }
  );
  assert.ok(
    bluffContract.modifiers.some((m) => m.label === 'Empty Bluff (no proof)' && m.delta === -20),
    'Blackmail without proof must apply Empty Bluff (no proof) -20%'
  );

  // 3. Blackmail WITH a known RumorPacket implicating targetActor applies Verified Proof (+25%)
  const worldWithRumor = {
    ...world,
    rumors: [
      ...world.rumors,
      {
        id: 'rum_proof_test',
        eventId: world.history[0]?.id ?? 'evt_0',
        text: `${localActor.name} secretly took a syndicate bribe last watch.`,
        knownByActorIds: [localActor.id],
        trueFact: true,
      },
    ],
  };
  const rumorProofContract = compilePlayerAction(
    `blackmail ${localActor.name} with the rumor`,
    worldWithRumor,
    localActor.locationId,
    [],
    {
      overridePrimitive: 'LEVERAGE_BLACKMAIL',
      overrideTargetActorId: localActor.id,
      knownRumorIds: ['rum_proof_test'],
    }
  );
  assert.ok(
    rumorProofContract.modifiers.some((m) => m.label === 'Verified Proof' && m.delta === 25),
    'Known implicating rumor must unlock Verified Proof +25%'
  );
});

