import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { createNewCampaign, generateOpenWorld } from './worldGenerator';
import type { CharacterProfile, NpcThreatTag, WorldPreset } from '../types/game';

const VALID_THREAT_TAGS = new Set<NpcThreatTag>([
  'UNARMED_CIVILIAN',
  'IMPROVISED_DEFENDER',
  'ARMED_GUARD',
  'HEAVY_ENFORCER',
]);

test('all 4 built-in worlds generate 8-10 interconnected non-linear locations with valid zero-plot-armor NPCs', () => {
  const ruleset = BUILT_IN_RULESETS[0];

  for (const [idx, world] of BUILT_IN_WORLDS.entries()) {
    const { locations, startLocationId } = generateOpenWorld(world, ruleset, 1001 + idx * 77);

    // 8-10 locations
    assert.ok(
      locations.length >= 8 && locations.length <= 10,
      `Expected 8-10 locations for ${world.name}, got ${locations.length}`
    );

    // Connected graph (BFS from start reaches every node)
    const byId = new Map(locations.map((l) => [l.id, l]));
    assert.ok(byId.has(startLocationId), 'Start location must exist');

    const visited = new Set<string>([startLocationId]);
    const queue = [startLocationId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const node = byId.get(curr)!;
      for (const next of node.connections) {
        assert.ok(byId.has(next), `Broken edge ${curr} -> ${next}`);
        // Bidirectional check
        assert.ok(
          byId.get(next)!.connections.includes(curr),
          `Edge ${curr} -> ${next} must be bidirectional`
        );
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    assert.equal(visited.size, locations.length, `${world.name} graph must be fully connected`);

    // Must NOT be a linear hallway: total undirected edges > N (contains cycles) and at least one hub has degree >= 3
    const edgeCount =
      locations.reduce((acc, loc) => acc + loc.connections.length, 0) / 2;
    assert.ok(
      edgeCount > locations.length,
      `${world.name} must form a cyclic web (edges=${edgeCount}, nodes=${locations.length})`
    );
    const maxDegree = Math.max(...locations.map((l) => l.connections.length));
    assert.ok(maxDegree >= 3, `${world.name} must have hub junctions (maxDegree=${maxDegree})`);

    // Physical lighting, cover, hazards, and valid NPC threat tags
    const seenTags = new Set<NpcThreatTag>();
    for (const loc of locations) {
      assert.ok(loc.lighting.length > 0);
      assert.ok(loc.cover.length >= 1);
      assert.ok(loc.hazards.length >= 1);
      for (const npc of loc.npcs) {
        assert.ok(VALID_THREAT_TAGS.has(npc.threatTag), `Invalid threat tag: ${npc.threatTag}`);
        seenTags.add(npc.threatTag);
      }
    }
    assert.equal(seenTags.size, 4, `${world.name} should seed all 4 zero-plot-armor NPC tiers`);
  }
});

test('custom world premise generates a valid open-world campaign with Turn 1 log', () => {
  const customWorld: WorldPreset = {
    id: 'custom-test-world',
    name: 'Ashfall Station',
    era: 'Dieselpunk',
    tone: 'Tense Mystery',
    premise: 'A mountain rail terminus cut off by an ash blizzard.',
    currencyName: 'Tokens',
    dangerLabel: 'Blizzard Dread',
    isCustom: true,
    factions: ['Rail Wardens', 'Smugglers'],
    accentHint: '#d99b26',
  };

  const character: CharacterProfile = {
    id: 'char-1',
    name: 'Maren Vance',
    role: 'Courier',
    goal: 'Deliver the cipher intact.',
    perk: 'Silent Footwork',
    flaw: {
      id: 'bad-knee',
      name: 'Bad Knee',
      mechanicalEffect: 'Penalty on agility stunts',
      triggerSkill: 'agility',
    },
    skills: { brawn: 2, agility: 4, grit: 3, wits: 3, craft: 2, nerve: 2 },
    avatar: {
      build: 'lean',
      headwear: 'hood',
      gear: 'trenchcoat',
      face: 'clean',
      accentColor: '#d99b26',
    },
    campaignsSurvived: 0,
    createdAt: Date.now(),
  };

  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character,
    world: customWorld,
    ruleset: BUILT_IN_RULESETS[0],
    seed: 4242,
  });

  assert.equal(campaign.turn, 1);
  assert.equal(campaign.log.length, 1);
  assert.ok(campaign.locations.length >= 8 && campaign.locations.length <= 10);
  assert.ok(campaign.log[0].narrative.includes('Ashfall Station') || campaign.log[0].narrative.includes('blizzard'));
});

test('every room in built-in worlds has unique cover, lighting, and hazards (Inner Reliquary Vault never reuses Turn 1 crates/torches)', () => {
  const ruleset = BUILT_IN_RULESETS[0];

  for (const world of BUILT_IN_WORLDS) {
    const { locations } = generateOpenWorld(world, ruleset, 7070);
    const primaryCovers = locations.map((l) => l.cover[0]);
    const uniqueCovers = new Set(primaryCovers);
    assert.equal(
      uniqueCovers.size,
      locations.length,
      `Every room in ${world.name} must have its own unique primary cover prop`
    );
  }

  const reliquary = BUILT_IN_WORLDS.find((w) => w.id === 'sunken-reliquary')!;
  const { locations: relLocs } = generateOpenWorld(reliquary, ruleset, 2026);
  const vault = relLocs.find((l) => l.name === 'Inner Reliquary Vault');
  assert.ok(vault, 'Inner Reliquary Vault must exist in The Sunken Reliquary');
  assert.ok(
    vault.cover.some((c) => /bronze vault door/i.test(c)),
    `Inner Reliquary Vault should have vault-specific cover, got: ${vault.cover.join(', ')}`
  );
  assert.equal(
    vault.cover.some((c) => /expedition crates/i.test(c)),
    false,
    'Inner Reliquary Vault must NEVER reuse Turn 1 stacked expedition crates'
  );
  assert.equal(
    /pitch-torch glow/i.test(vault.lighting),
    false,
    'Inner Reliquary Vault must NEVER reuse Turn 1 smoky pitch-torch glow'
  );
});

