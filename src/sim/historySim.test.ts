import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSimTicks,
  createSeededRng,
  generateWorld,
  getWorldCartridge,
  WORLD_CARTRIDGE_LIST,
} from './index';

test('v3 RNG: identical string seeds produce identical sequences across all helpers', () => {
  const a = createSeededRng('meridian-seed-42');
  const b = createSeededRng('meridian-seed-42');
  const c = createSeededRng('meridian-seed-43');

  const seqA = Array.from({ length: 12 }, () => a.next());
  const seqB = Array.from({ length: 12 }, () => b.next());
  const seqC = Array.from({ length: 12 }, () => c.next());

  assert.deepEqual(seqA, seqB, 'Identical seeds must produce identical floats');
  assert.notDeepEqual(seqA, seqC, 'Different seeds must diverge');
  assert.deepEqual(a.shuffle([1, 2, 3, 4, 5]), b.shuffle([1, 2, 3, 4, 5]));
  assert.equal(a.int(10, 99), b.int(10, 99));
  assert.equal(
    a.weightedPick([
      { item: 'x', weight: 10 },
      { item: 'y', weight: 40 },
    ]),
    b.weightedPick([
      { item: 'x', weight: 10 },
      { item: 'y', weight: 40 },
    ])
  );
});

test('v3 SimWorld: identical seed + cartridge generates byte-for-byte identical 50-tick worlds', () => {
  for (const cart of WORLD_CARTRIDGE_LIST) {
    const w1 = generateWorld(cart.id, 'determinism-check-7', 50);
    const w2 = generateWorld(cart.id, 'determinism-check-7', 50);
    assert.equal(
      JSON.stringify(w1),
      JSON.stringify(w2),
      `Cartridge ${cart.id} must be byte-for-byte deterministic`
    );

    // Split-step equivalence in preSimMode: 40 + 10 === 50 byte-for-byte
    const w40 = generateWorld(cart.id, 'determinism-check-7', 40);
    const w40Plus10 = advanceSimTicks(w40, 10, 0, { preSimMode: true });
    assert.equal(
      JSON.stringify(w40Plus10),
      JSON.stringify(w1),
      `40 + 10 preSim ticks must equal 50 ticks byte-for-byte for ${cart.id}`
    );
  }
});

test('v3 Graph & Cast invariants: 100% reachable loop graphs, >=24 name pools, and ZERO duplicate first names', () => {
  for (const cart of WORLD_CARTRIDGE_LIST) {
    assert.ok(cart.firstNames.length >= 24, `${cart.id} firstNames must have >= 24 entries`);
    assert.ok(cart.lastNames.length >= 24, `${cart.id} lastNames must have >= 24 entries`);

    const world = generateWorld(cart.id, 'topology-test-19', 50);
    assert.ok(world.nodes.length >= 10, `${cart.id} must have >= 10 nodes`);
    assert.ok(
      world.actors.length >= 14 && world.actors.length <= 20,
      `${cart.id} must spawn 14-20 actors (got ${world.actors.length})`
    );

    // Bugfix #4: Zero duplicate first names across the entire cast
    const firstNames = world.actors.map((a) => a.name.split(' ')[0]);
    assert.equal(
      new Set(firstNames).size,
      firstNames.length,
      `${cart.id} must draw firstNames without replacement (duplicates found: ${firstNames.join(', ')})`
    );

    // Verify 100% BFS reachability and undirected symmetry + loops
    const byId = new Map(world.nodes.map((n) => [n.id, n]));
    const visited = new Set<string>([world.nodes[0].id]);
    const queue = [world.nodes[0].id];
    let edgeDoubleCount = 0;

    for (const node of world.nodes) {
      edgeDoubleCount += node.connections.length;
      for (const cid of node.connections) {
        const peer = byId.get(cid);
        assert.ok(peer, `Edge target ${cid} must exist`);
        assert.ok(
          peer.connections.includes(node.id),
          `Graph edges must be symmetric (${node.id} <-> ${cid})`
        );
      }
    }

    while (queue.length > 0) {
      const curr = byId.get(queue.shift()!)!;
      for (const nxt of curr.connections) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }

    assert.equal(visited.size, world.nodes.length, `${cart.id} graph must be 100% reachable`);
    const uniqueEdges = edgeDoubleCount / 2;
    assert.ok(
      uniqueEdges >= world.nodes.length + 1,
      `${cart.id} graph must contain loops (edges=${uniqueEdges}, nodes=${world.nodes.length})`
    );
  }
});

test('Phase 1.5 Bugfixes: Captive/Dead lock, Pre-Game Clock Cap, 4-tick Shortage cooldown, Clean Clue Budget, and Logical Mutiny/Bribes', () => {
  const seeds = ['meridian-77', 'ash-crown-09', 'void-mutiny-63', 'iron-vow-55'];

  for (const cart of WORLD_CARTRIDGE_LIST) {
    for (const seed of seeds) {
      const world = generateWorld(cart.id, seed, 50);

      // Bugfix #1: Captives locked to detention node, Dead/Captive clear activePlan
      for (const actor of world.actors) {
        if (actor.status === 'CAPTIVE') {
          assert.equal(
            actor.locationId,
            cart.detentionNodeId,
            `Captive ${actor.name} must be locked in ${cart.detentionNodeId}`
          );
          assert.equal(actor.activePlan.length, 0, 'Captive actors must have no activePlan');
        }
        if (actor.status === 'DEAD' || !actor.alive) {
          assert.equal(actor.activePlan.length, 0, 'Dead actors must have no activePlan');
        }
      }

      // Bugfix #2: Pre-Game Clock Cap (never exceeds Math.max(1, clock.max - 2))
      for (const clk of world.clocks) {
        const preCap = Math.max(1, clk.max - 2);
        assert.ok(
          clk.current <= preCap,
          `${cart.id}/${seed} clock ${clk.name} exceeded pre-game cap (${clk.current} > ${preCap})`
        );
      }

      // Bugfix #3: 4-tick SHORTAGE cooldown per faction
      const lastShortageByFaction = new Map<string, number>();
      for (const ev of world.history) {
        if (ev.type === 'SHORTAGE') {
          for (const fid of ev.factionIds) {
            const prevTick = lastShortageByFaction.get(fid);
            if (prevTick !== undefined) {
              assert.ok(
                ev.tick - prevTick >= 4,
                `Faction ${fid} violated 4-tick SHORTAGE cooldown (${prevTick} -> ${ev.tick})`
              );
            }
            lastShortageByFaction.set(fid, ev.tick);
          }
        }
      }

      // Bugfix #5: No repeat BRIBE on same actor from same sponsor faction
      const bribeKeySet = new Set<string>();
      for (const ev of world.history) {
        if (ev.type === 'BRIBE' && ev.actorIds.length >= 2 && ev.factionIds.length >= 1) {
          const key = `${ev.factionIds[0]}::${ev.actorIds[1]}`;
          assert.ok(
            !bribeKeySet.has(key),
            `Repeat bribe detected for ${key} in ${cart.id}/${seed}`
          );
          bribeKeySet.add(key);
        }
        // Bugfix #5: MUTINY_PLOT must not list the plot target as a witness in the same room
        if (ev.type === 'MUTINY_PLOT' && ev.actorIds.length >= 2) {
          const targetLeaderId = ev.actorIds[1];
          assert.ok(
            !ev.witnessIds.includes(targetLeaderId),
            `MUTINY_PLOT target ${targetLeaderId} must never witness their own secret plot`
          );
        }
      }

      // Bugfix #6: Clean Clue Budget (<= 14 spawned clues total, <= 2 spawned clues per node)
      const spawnedClues = world.assets.filter((a) => a.originEventId !== null);
      assert.ok(
        spawnedClues.length <= 14,
        `${cart.id}/${seed} spawned ${spawnedClues.length} clues (must be <= 14)`
      );
      const cluesPerNode = new Map<string, number>();
      for (const clue of spawnedClues) {
        const nextCount = (cluesPerNode.get(clue.locationId) ?? 0) + 1;
        cluesPerNode.set(clue.locationId, nextCount);
        assert.ok(
          nextCount <= 2,
          `Node ${clue.locationId} has ${nextCount} spawned clues (max 2)`
        );
      }

      // Verify originEventId provenance integrity
      const eventById = new Map(world.history.map((e) => [e.id, e]));
      for (const clue of spawnedClues) {
        const origin = eventById.get(clue.originEventId!);
        assert.ok(origin, `Clue ${clue.id} must reference valid originEventId`);
        assert.equal(origin.spawnedArtifactId, clue.id);
      }
    }
  }
});

test('v3 Immutability & Legacy Time-Skip: advanceSimTicks never mutates original world and increments eraYearsElapsed', () => {
  const before = generateWorld('crown_of_ashes', 'legacy-skip-5', 50);
  const snapshotBefore = JSON.stringify(before);

  const after = advanceSimTicks(before, 10, 0.25);

  assert.equal(JSON.stringify(before), snapshotBefore, 'advanceSimTicks MUST NOT mutate input world');
  assert.equal(after.tick, 60);
  assert.equal(after.eraYearsElapsed, 0.25);
  assert.equal(after.history.length, 60);
  assert.equal(getWorldCartridge('crown_of_ashes').scopeMode, 'CHRONICLE');
  assert.equal(getWorldCartridge('iron_meridian').scopeMode, 'PRESSURE_COOKER');

  // Phase 3 Part 1 #3: PRESSURE_COOKER must NEVER increment eraYearsElapsed even if yearsElapsed > 0
  const pcBefore = generateWorld('iron_meridian', 'pc-time-check-1', 50);
  const pcAfter = advanceSimTicks(pcBefore, 15, 5);
  assert.equal(pcAfter.eraYearsElapsed, 0, 'PRESSURE_COOKER must keep eraYearsElapsed at 0');

  // Captive Want & Multi-Secret Array invariants
  for (const actor of after.actors) {
    assert.ok(Array.isArray(actor.secrets), 'Every SimActor must carry a secrets[] array');
    if (actor.secret) {
      assert.ok(
        actor.secrets.includes(actor.secret),
        'Primary actor.secret must be preserved inside actor.secrets[]'
      );
    }
    if (actor.status === 'CAPTIVE') {
      assert.equal(
        actor.want,
        'escape detention and settle scores with their captors',
        'Captive actors must update want to escaping detention'
      );
    }
  }
});

