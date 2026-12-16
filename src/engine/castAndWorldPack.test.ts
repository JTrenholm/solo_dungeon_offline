import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_WORLDS, ARCHETYPE_TEMPLATES, BUILT_IN_FLAWS } from '../worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { createNewCampaign } from './worldGenerator';
import { parseFreeformAction } from './intentParser';
import { advanceOffscreenWorld, buildD100Preview, commitResolvedTurn } from './codeBrain';
import { parseAndValidateImport } from '../storage/importers';
import type { CharacterProfile } from '../types/game';

function makeHero(): CharacterProfile {
  const tpl = ARCHETYPE_TEMPLATES[0];
  return {
    id: 'hero-cast-test',
    name: 'Maren Vance',
    role: tpl.role,
    goal: 'Survive and recover the sealed dispatch.',
    perk: tpl.perk,
    flaw: BUILT_IN_FLAWS[0],
    skills: { ...tpl.skills },
    avatar: { ...tpl.suggestedAvatar },
    campaignsSurvived: 0,
    createdAt: 1700000000000,
  };
}

describe('Pass 2: Cast Fog-of-War, Monsters & Custom World Pack Importer', () => {
  it('every built-in world spawns 1–2 genre-fitting MONSTER entities and hides unvisited cast behind Fog-of-War', () => {
    for (const world of BUILT_IN_WORLDS) {
      const campaign = createNewCampaign({
        slotId: 1,
        playMode: 'visual',
        character: makeHero(),
        world,
        ruleset: BUILT_IN_RULESETS[0],
        seed: 4242,
      });

      const allEntities = campaign.locations.flatMap((l) => l.npcs);
      const monsters = allEntities.filter((e) => e.entityType === 'MONSTER');
      assert.ok(
        monsters.length >= 1 && monsters.length <= 2,
        `${world.id} should spawn 1-2 monsters, found ${monsters.length}`
      );
      assert.ok(
        monsters.every((m) => Boolean(m.species && m.weakness && m.attackStyle && m.portraitStyle)),
        `${world.id} monsters must have species, weakness, attackStyle, and portraitStyle`
      );

      // Strict Fog-of-War: starting room entities are encountered, unvisited room entities are NOT
      const startLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
      assert.ok(startLoc.npcs.every((n) => n.encountered === true));
      const unvisitedEntities = campaign.locations
        .filter((l) => !l.visited)
        .flatMap((l) => l.npcs);
      assert.ok(unvisitedEntities.length > 0);
      assert.ok(
        unvisitedEntities.every((n) => n.encountered === false && (n.discoveredFacts?.length ?? 0) === 0),
        `${world.id} unvisited room entities must start strictly hidden from Cast`
      );
    }
  });

  it('observing a monster reveals its weakness in Cast discoveredFacts, and monsters reject casual small-talk while rewarding bait/weakness', () => {
    const campaign = createNewCampaign({
      slotId: 1,
      playMode: 'visual',
      character: makeHero(),
      world: BUILT_IN_WORLDS[2], // The Sunken Reliquary
      ruleset: BUILT_IN_RULESETS[0],
      seed: 9001,
    });

    // Move player straight into the monster's habitat for testing
    const monsterLoc = campaign.locations.find((l) =>
      l.npcs.some((n) => n.entityType === 'MONSTER')
    )!;
    assert.ok(monsterLoc, 'Expected a room containing a monster');
    campaign.currentLocationId = monsterLoc.id;
    monsterLoc.visited = true;

    const monster = monsterLoc.npcs.find((n) => n.entityType === 'MONSTER')!;

    // 1. Casual talking to a monster must NOT be a free natural dialogue; it incurs Creature Ignores Talk penalty
    const talkPlan = parseFreeformAction(`Ask ${monster.name} what happened here?`, campaign);
    assert.equal(talkPlan.requiresRoll, true, 'Cannot casually small-talk a monster for free');
    assert.ok(!talkPlan.isNaturalDialogue);
    assert.ok(
      talkPlan.modifiers.some((m) => m.label === 'Creature Ignores Talk' && m.value < 0),
      'Talking to monster without bait/distraction should apply Creature Ignores Talk penalty'
    );

    // 2. Using fire/light/bait/weakness grants a positive bonus
    const baitPlan = parseFreeformAction(
      `Toss a stone and shine fire to distract ${monster.name}`,
      campaign
    );
    assert.ok(
      baitPlan.modifiers.some((m) => (m.label === 'Bait / Lure' || m.label === 'Exploits Weakness') && m.value > 0),
      'Using bait/fire/weakness against a monster should grant a positive modifier'
    );

    // 3. Free observation reveals the monster's weakness into discoveredFacts
    const obsPlan = parseFreeformAction('watch the creature from cover', campaign);
    assert.equal(obsPlan.requiresRoll, false);
    const obsResult = commitResolvedTurn({ campaign, plan: obsPlan });
    const updatedMonster = obsResult.nextCampaign.locations
      .find((l) => l.id === monsterLoc.id)!
      .npcs.find((n) => n.id === monster.id)!;
    assert.equal(updatedMonster.encountered, true);
    assert.ok(
      updatedMonster.discoveredFacts?.some((f) => f.toLowerCase().includes('weakness:')),
      'Observing a monster should append its weakness to Cast discoveredFacts'
    );

    // 4. Killing the monster drops a trophy AND clears a room hazard
    const initialHazardCount = obsResult.nextCampaign.locations.find((l) => l.id === monsterLoc.id)!.hazards.length;
    const attackPlan = parseFreeformAction(`Strike ${monster.name} with my iron-shod dirk`, obsResult.nextCampaign);
    const critPreview = buildD100Preview(attackPlan, obsResult.nextCampaign, 2, false, false);
    const killResult = commitResolvedTurn({
      campaign: obsResult.nextCampaign,
      plan: attackPlan,
      roll: critPreview.roll,
    });
    const postLoc = killResult.nextCampaign.locations.find((l) => l.id === monsterLoc.id)!;
    const deadMonster = postLoc.npcs.find((n) => n.id === monster.id)!;
    assert.equal(deadMonster.status, 'DEAD');
    assert.ok(postLoc.droppedLoot.length > 0, 'Killed monster must drop salvage/trophy');
    assert.ok(
      postLoc.hazards.length < initialHazardCount,
      'Killing a monster must clear a room hazard'
    );
  });

  it('monsters aggressively track blood trails from adjacent rooms into the player room and become encountered', () => {
    const campaign = createNewCampaign({
      slotId: 1,
      playMode: 'visual',
      character: makeHero(),
      world: BUILT_IN_WORLDS[0], // Void-Reaver Hijack
      ruleset: BUILT_IN_RULESETS[0],
      seed: 1337,
    });

    const monsterLoc = campaign.locations.find((l) =>
      l.npcs.some((n) => n.entityType === 'MONSTER')
    )!;
    const adjId = monsterLoc.connections[0];
    const adjLoc = campaign.locations.find((l) => l.id === adjId)!;
    adjLoc.bloodTrail = true;

    const events = advanceOffscreenWorld(campaign.locations, adjLoc.id, 2, () => 0.99);
    const movedMonster = adjLoc.npcs.find((n) => n.entityType === 'MONSTER');
    assert.ok(movedMonster, 'Monster in adjacent room should track bloodTrail into player room');
    assert.equal(movedMonster.encountered, true);
    assert.equal(movedMonster.lastKnownRoomName, adjLoc.name);
    assert.ok(events.length > 0 && events[0].includes(movedMonster.name));
  });

  it('talking to an NPC records motive/intel and can seed a rumor-only Cast entry with Location Unknown', () => {
    const campaign = createNewCampaign({
      slotId: 1,
      playMode: 'visual',
      character: makeHero(),
      world: BUILT_IN_WORLDS[1],
      ruleset: BUILT_IN_RULESETS[0],
      seed: 2025,
    });

    const startLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const civilian = startLoc.npcs.find((n) => n.threatTag === 'UNARMED_CIVILIAN')!;
    const plan = parseFreeformAction(`Ask ${civilian.name} who is watching the docks?`, campaign);
    assert.equal(plan.requiresRoll, false);
    assert.equal(plan.isNaturalDialogue, true);

    const res = commitResolvedTurn({ campaign, plan });
    const updatedCiv = res.nextCampaign.locations
      .find((l) => l.id === startLoc.id)!
      .npcs.find((n) => n.id === civilian.id)!;
    assert.ok(updatedCiv.discoveredFacts?.some((f) => f.startsWith('Motive:')));

    const rumored = res.nextCampaign.locations
      .flatMap((l) => l.npcs)
      .find((n) => n.heardRumor === true);
    assert.ok(rumored, 'Talking to an NPC should reveal a concrete rumor about an unencountered figure');
    assert.equal(rumored.encountered, true);
    assert.equal(rumored.lastKnownRoomName, undefined, 'Rumor-only entity must show Location Unknown');
  });

  it('imports a full Custom World Pack JSON (rooms, npcs, monsters, clocks, startingGear) and launches cleanly', () => {
    const customPackJson = JSON.stringify({
      id: 'ashen-foundry-pack',
      name: 'Ashen Foundry',
      tagline: 'Smog-choked Victorian Ironworks',
      premise: 'Boiler pressures surge across an abandoned steelworks while a rogue brass hound hunts the foundry floor.',
      resourceName: 'Cinders',
      currencyName: 'Cinders',
      defaultGoals: ['Shut down the Furnace Core before the foundry blows.'],
      startingGear: ['Brass Rivet Pistol', 'Coal Miner Lantern', 'Iron Crowbar'],
      factions: ['Boiler Guild', 'Soot Scrappers'],
      clocks: [
        { name: 'Boiler Meltdown', segments: 5, consequence: 'Main steam pipes rupture across every bay.' },
      ],
      rooms: [
        {
          name: 'Smelting Floor',
          description: 'Molten sparks drift across rusted catwalks.',
          lighting: 'Orange Furnace Glow',
          cover: ['Cast-iron ladle', 'Slag cart'],
          hazard: 'Spilled molten slag pool',
          props: ['Stamped Valve Key'],
        },
        {
          name: 'Turbine Vault',
          description: 'Giant flywheels groan behind iron grates.',
          lighting: 'Flickering Steam Lamp',
          cover: ['Turbine casing'],
          hazard: 'Venting scalding steam jet',
          props: ['Pressure Gauge Ledger'],
        },
        {
          name: 'Coal Bunker',
          description: 'Soot piles tower under sagging timber beams.',
          lighting: 'Pitch Black',
          cover: ['Timber chute'],
          hazard: 'Loose coal avalanche',
          props: ['Dropped Tinderbox'],
        },
      ],
      npcs: [
        {
          name: 'Foreman Bram',
          role: 'Chief Stoker',
          combatRole: 'IMPROVISED_DEFENDER',
          weapon: 'Heavy furnace rake',
          calmTell: 'checks the brass pressure dial with soot-black hands',
          combatTell: 'swings the glowing rake across the walkway',
          motive: 'Wants to vent the core without losing his union ledger',
          knownClues: ['The Turbine Vault shunt valve kills the steam line'],
          avatarSeed: 'bram-stoker',
          roomName: 'Smelting Floor',
        },
      ],
      monsters: [
        {
          name: 'Cinder-Hound Mk IV',
          species: 'Clockwork Furnace Beast',
          threat: 'HIGH',
          traits: ['Glowing coal-grate ribs', 'Clanking iron jaw'],
          attackStyle: 'Sprays hot cinders before clamping down with iron jaws',
          weakness: 'Dousing it with steam or water jams its gears',
          habitat: 'Turbine Vault',
          portraitStyle: 'automaton',
        },
      ],
    });

    const parsed = parseAndValidateImport(customPackJson);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.error);
    if (!parsed.ok || parsed.kind !== 'world') return;

    assert.equal(parsed.data.name, 'Ashen Foundry');
    assert.equal(parsed.data.customRooms?.length, 3);
    assert.equal(parsed.data.customNpcs?.length, 1);
    assert.equal(parsed.data.customMonsters?.length, 1);
    assert.equal(parsed.data.customClocks?.length, 1);

    const campaign = createNewCampaign({
      slotId: 2,
      playMode: 'visual',
      character: makeHero(),
      world: parsed.data,
      ruleset: BUILT_IN_RULESETS[0],
      seed: 777,
    });

    assert.equal(campaign.locations.length, 3);
    assert.equal(campaign.locations[0].name, 'Smelting Floor');
    assert.deepEqual(campaign.inventory, ['Brass Rivet Pistol', 'Coal Miner Lantern', 'Iron Crowbar']);
    assert.ok(campaign.ammo > 0, 'Custom startingGear with a pistol should grant ammo');
    assert.equal(campaign.clocks[0].name, 'Boiler Meltdown');

    const bram = campaign.locations[0].npcs.find((n) => n.name === 'Foreman Bram');
    assert.ok(bram, 'Custom NPC should spawn into matching roomName');
    assert.equal(bram.encountered, true);

    const hound = campaign.locations
      .find((l) => l.name === 'Turbine Vault')
      ?.npcs.find((n) => n.name === 'Cinder-Hound Mk IV');
    assert.ok(hound, 'Custom Monster should spawn into matching habitat');
    assert.equal(hound.entityType, 'MONSTER');
    assert.equal(hound.portraitStyle, 'automaton');
    assert.equal(hound.encountered, false, 'Monster in unvisited Turbine Vault must stay hidden in Cast');
  });
});
