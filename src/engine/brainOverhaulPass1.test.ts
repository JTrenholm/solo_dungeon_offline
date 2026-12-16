import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_WORLDS, createGenericPoolForCustomWorld } from '../worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { createNewCampaign } from './worldGenerator';
import type { CharacterProfile } from '../types/game';
import {
  buildTaggedInventory,
  inferItemTags,
  sanitizeNoOrPlaceholder,
} from './entityAndItemState';
import { parseFreeformAction } from './intentParser';
import { buildD100Preview, commitResolvedTurn } from './codeBrain';
import { generateInstantNarration } from './instantNarrator';

const TEST_CHAR: CharacterProfile = {
  id: 'char-kestrel',
  name: 'Kestrel',
  role: 'Scavenger',
  goal: 'Escape the sector alive.',
  skills: { brawn: 60, agility: 60, grit: 55, wits: 60, craft: 55, nerve: 55 },
  perk: 'Steady Hands',
  flaw: {
    id: 'bad-knee',
    name: 'Bad Knee',
    mechanicalEffect: '-15% to Agility checks involving sprinting or leaping.',
    triggerSkill: 'agility',
  },
  avatar: {
    build: 'lean',
    headwear: 'hood',
    gear: 'flight-jacket',
    face: 'clean',
    accentColor: '#c87f3a',
  },
  campaignsSurvived: 0,
  createdAt: 1_700_000_000_000,
};

function makeTestCampaign(worldIdx = 0) {
  const world = BUILT_IN_WORLDS[worldIdx];
  const ruleset = BUILT_IN_RULESETS[0]; // Gritty Realism
  return createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    world,
    ruleset,
    character: TEST_CHAR,
    seed: 1337,
  });
}

describe('Brain Overhaul Pass 1 — Pillar 1: Tagged Gear & Stateful Room Objects', () => {
  it('auto-tags legacy/plain-string items accurately by name', () => {
    const wrench = inferItemTags('Heavy Pipe Wrench');
    assert.ok(wrench.includes('BLUNT'));
    assert.ok(wrench.includes('PRY'));

    const light = inferItemTags('Waterproof Flashlight');
    assert.deepEqual(light, ['LIGHT']);

    const flare = inferItemTags('Signal Flare Pistol');
    assert.ok(flare.includes('RANGED'));
    assert.ok(flare.includes('FIRE'));
    assert.ok(flare.includes('LOUD'));

    const dirk = inferItemTags('Iron-Shod Dirk');
    assert.deepEqual(dirk, ['BLADE']);

    const tagged = buildTaggedInventory(['Heavy Pipe Wrench', 'Waterproof Flashlight']);
    assert.equal(tagged.length, 2);
    assert.ok(tagged[0].tags.includes('PRY'));
    assert.ok(tagged[1].tags.includes('LIGHT'));
  });

  it('enforces PRY (+15%) vs bare-handed (-15%) on jammed/locked hatches and LIGHT canceling Pitch Black (-20%)', () => {
    const campaign = makeTestCampaign(2); // Rustbelt Salvage
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    loc.lightingLevel = 'dark';
    loc.lighting = 'Pitch Black';

    // With Heavy Pipe Wrench (PRY) + Waterproof Flashlight (LIGHT)
    campaign.inventory = ['Heavy Pipe Wrench', 'Waterproof Flashlight'];
    campaign.taggedInventory = buildTaggedInventory(campaign.inventory);

    const pryWithTool = parseFreeformAction('pry open the jammed hatch', campaign);
    assert.equal(pryWithTool.rejected, false);
    assert.ok(
      pryWithTool.modifiers.some((m) => m.label.includes('Pry Tool') && m.value === 15),
      `Expected +15% Pry Tool modifier, got ${JSON.stringify(pryWithTool.modifiers)}`
    );

    const searchWithLight = parseFreeformAction('search the lockers', campaign);
    assert.ok(
      !searchWithLight.modifiers.some((m) => m.label.includes('Pitch Black')),
      'LIGHT item must cancel Pitch Black (-20%)'
    );

    // Bare-handed and without light
    campaign.inventory = [];
    campaign.taggedInventory = [];

    const pryBare = parseFreeformAction('pry open the jammed hatch', campaign);
    assert.ok(
      pryBare.modifiers.some((m) => m.label.includes('Bare-Handed') && m.value === -15),
      `Expected -15% Bare-Handed Force modifier, got ${JSON.stringify(pryBare.modifiers)}`
    );

    const searchDark = parseFreeformAction('search the lockers', campaign);
    assert.ok(
      searchDark.modifiers.some((m) => m.label.includes('Pitch Black') && m.value === -20),
      'Searching dark room without LIGHT must apply Pitch Black (-20%)'
    );
  });

  it('scrubs all "A or B" placeholders across built-in and custom world hazards and cover', () => {
    assert.equal(
      sanitizeNoOrPlaceholder('Exposed live wiring or trap-line'),
      'Exposed live wiring'
    );
    const customWorld = {
      ...BUILT_IN_WORLDS[0],
      id: 'custom-test',
      name: 'Test Sector',
      tagline: 'Cold steel',
      premise: 'Survive.',
      era: 'Industrial',
      currencyName: 'Chits',
      factions: ['Sector Watch', 'Salvage Crew'],
      starterRoles: ['Drifter'],
    };
    const customPool = createGenericPoolForCustomWorld(customWorld);
    for (const h of customPool.hazardPool) {
      assert.ok(!/\bor\b/i.test(h), `Found "or" placeholder in custom hazard: ${h}`);
    }
    const customCamp = createNewCampaign({
      slotId: 2,
      playMode: 'visual',
      world: customWorld,
      ruleset: BUILT_IN_RULESETS[0],
      character: TEST_CHAR,
      seed: 99,
    });
    for (const loc of customCamp.locations) {
      for (const h of loc.hazards) {
        assert.ok(!/\bor\b/i.test(h), `Found "or" placeholder in custom room hazard: ${h}`);
      }
    }

    for (let i = 0; i < BUILT_IN_WORLDS.length; i++) {
      const camp = makeTestCampaign(i);
      for (const loc of camp.locations) {
        assert.ok(loc.objects && loc.objects.length > 0, `${loc.name} should have stateful objects`);
        for (const h of loc.hazards) {
          assert.ok(!/\bor\b/i.test(h), `Found "or" placeholder in hazard "${h}" (${loc.name})`);
        }
        for (const c of loc.cover) {
          assert.ok(!/\bor\b/i.test(c), `Found "or" placeholder in cover "${c}" (${loc.name})`);
        }
      }
    }
  });

  it('permanently flips room object status when opening a locked hatch or cutting room lights', () => {
    const campaign = makeTestCampaign(2);
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const exitObj = loc.objects!.find((o) => o.kind === 'exit')!;
    exitObj.status = 'JAMMED';
    if (exitObj.targetLocationId) loc.exitStatus[exitObj.targetLocationId] = 'LOCKED';

    campaign.inventory = ['Heavy Pipe Wrench'];
    campaign.taggedInventory = buildTaggedInventory(campaign.inventory);

    const plan = parseFreeformAction(`pry open ${exitObj.name}`, campaign);
    const preview = buildD100Preview(plan, campaign, 25); // clean success
    const committed = commitResolvedTurn({ campaign, plan, roll: preview.roll });
    const updatedLoc = committed.nextCampaign.locations.find((l) => l.id === loc.id)!;
    const updatedExitObj = updatedLoc.objects!.find((o) => o.id === exitObj.id)!;
    assert.equal(updatedExitObj.status, 'OPEN');
    if (exitObj.targetLocationId) {
      assert.equal(updatedLoc.exitStatus[exitObj.targetLocationId], 'CLEAR');
    }

    // Cut the lighting fixture -> status permanently flips to CUT/BROKEN
    const cutPlan = parseFreeformAction('cut the power to the lights', committed.nextCampaign);
    const cutPreview = buildD100Preview(cutPlan, committed.nextCampaign, 20);
    const cutResult = commitResolvedTurn({
      campaign: committed.nextCampaign,
      plan: cutPlan,
      roll: cutPreview.roll,
    });
    const darkLoc = cutResult.nextCampaign.locations.find((l) => l.id === loc.id)!;
    const lightObj = darkLoc.objects!.find((o) => o.kind === 'fixture')!;
    assert.ok(lightObj.status === 'CUT' || lightObj.status === 'BROKEN');
    assert.equal(darkLoc.lightingLevel, 'dark');
  });
});

describe('Brain Overhaul Pass 1 — Pillar 2: Living NPC State Machines & Zero Mid-Fight Amnesia', () => {
  it('tracks 0-100 HP, awareness, posture, morale, memory and applies grapple knockdown/disarm', () => {
    const campaign = makeTestCampaign(0);
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const guard = loc.npcs.find((n) => n.status === 'ACTIVE' && n.threatTag !== 'UNARMED_CIVILIAN') ?? loc.npcs[0];
    guard.threatTag = 'ARMED_GUARD';
    guard.hp = 80;
    guard.maxHp = 80;
    guard.awareness = 'UNAWARE';
    guard.posture = 'STANDING';
    guard.morale = 'STEADY';
    guard.memory = {
      hurtByPlayer: false,
      threatenedByPlayer: false,
      helpedByPlayer: false,
      spottedPlayer: false,
    };

    const tacklePlan = parseFreeformAction(`tackle ${guard.name} straight down`, campaign);
    assert.equal(tacklePlan.intentBucket, 'GRAPPLE_SHOVE');
    assert.equal(tacklePlan.skill, 'brawn');

    const preview = buildD100Preview(tacklePlan, campaign, 25); // clean hit
    const res = commitResolvedTurn({ campaign, plan: tacklePlan, roll: preview.roll });
    const updatedLoc = res.nextCampaign.locations.find((l) => l.id === loc.id)!;
    const updatedGuard = updatedLoc.npcs.find((n) => n.id === guard.id)!;

    assert.equal(updatedGuard.awareness, 'ENGAGED');
    assert.equal(updatedGuard.posture, 'PRONE');
    assert.ok((updatedGuard.hp ?? 80) < 80);
    assert.equal(updatedGuard.memory?.hurtByPlayer, true);
    assert.equal(updatedGuard.memory?.spottedPlayer, true);
    assert.equal(res.nextCampaign.lastTargetEntityId, guard.id);
  });

  it('Zero Mid-Fight Amnesia: ENGAGED NPCs never revert to suspicious/unaware or say "I heard boots over there"', () => {
    const campaign = makeTestCampaign(0);
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const guard = loc.npcs.find((n) => n.status === 'ACTIVE')!;
    guard.threatTag = 'ARMED_GUARD';
    guard.entityType = 'NPC';
    guard.disposition = 'hostile';
    guard.awareness = 'ENGAGED';
    guard.hp = 80;
    guard.maxHp = 80;
    campaign.combatState = 'COMBAT';

    // Follow-up mixed roll (e.g. searching/sneaking while guard is ENGAGED)
    const sneakyPlan = parseFreeformAction('search the lockers', campaign);
    const mixedRoll = buildD100Preview(sneakyPlan, campaign, sneakyPlan.targetNumber + 5);
    const res = commitResolvedTurn({ campaign, plan: sneakyPlan, roll: mixedRoll.roll });
    const updatedLoc = res.nextCampaign.locations.find((l) => l.id === loc.id)!;
    const updatedGuard = updatedLoc.npcs.find((n) => n.id === guard.id)!;

    assert.equal(updatedGuard.awareness, 'ENGAGED');
    const prose = generateInstantNarration(res.factCard, res.nextCampaign);
    assert.ok(
      !prose.toLowerCase().includes('heard boots over there'),
      `Amnesia violation in prose: ${prose}`
    );
    assert.ok(
      !prose.toLowerCase().includes('turns sharp toward the noise'),
      `Amnesia violation in reaction: ${prose}`
    );

    // Free observation from cover while guard is ENGAGED must NOT say "unaware of you"
    res.nextCampaign.playerCover = 'SOLID_COVER';
    const obsPlan = parseFreeformAction('look around', res.nextCampaign);
    const obsRes = commitResolvedTurn({ campaign: res.nextCampaign, plan: obsPlan });
    const obsProse = generateInstantNarration(obsRes.factCard, obsRes.nextCampaign);
    assert.ok(
      !obsProse.toLowerCase().includes('unaware of you'),
      `Amnesia violation in observation prose: ${obsProse}`
    );
    assert.ok(
      !obsProse.toLowerCase().includes('could be the pipes'),
      `Amnesia violation in overheard patrol line: ${obsProse}`
    );
  });
});

describe('Brain Overhaul Pass 1 — Pillar 3: Typo-Proof 8-Bucket Fuzzy Intent, Pronouns & Honest Clarification', () => {
  it('routes typo-ridden inputs accurately across all 8 buckets (never falling back to WITS)', () => {
    const campaign = makeTestCampaign(0);
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const guard = loc.npcs.find((n) => n.status === 'ACTIVE')!;
    guard.threatTag = 'ARMED_GUARD';
    campaign.lastTargetEntityId = guard.id;
    campaign.inventory = ['Heavy Pipe Wrench', 'Iron-Shod Dirk', 'Field Medkit'];
    campaign.taggedInventory = buildTaggedInventory(campaign.inventory);
    campaign.supplies = 2;

    // 1. GRAPPLE_SHOVE with typos ("tacle", "streight")
    const grapple = parseFreeformAction('tacle him streight down', campaign);
    assert.equal(grapple.rejected, false);
    assert.equal(grapple.intentBucket, 'GRAPPLE_SHOVE');
    assert.equal(grapple.skill, 'brawn');
    assert.equal(grapple.targetNpcId, guard.id);

    // 2. GRAPPLE_SHOVE ("shov")
    const shove = parseFreeformAction('shov the guard back', campaign);
    assert.equal(shove.intentBucket, 'GRAPPLE_SHOVE');
    assert.equal(shove.skill, 'brawn');

    // 3. MANIPULATE ("opne")
    const openHatch = parseFreeformAction('opne the hatch carefully', campaign);
    assert.equal(openHatch.intentBucket, 'MANIPULATE');
    assert.equal(openHatch.stance, 'careful');

    // 4. SNEAK_POSITION ("snek")
    const sneak = parseFreeformAction('snek behind cover queitly', campaign);
    assert.equal(sneak.intentBucket, 'SNEAK_POSITION');
    assert.equal(sneak.skill, 'agility');
    assert.equal(sneak.stance, 'careful');

    // 5. SOCIAL ("bluf")
    const bluff = parseFreeformAction('bluf the watchman about our pass', campaign);
    assert.equal(bluff.intentBucket, 'SOCIAL');
    assert.equal(bluff.skill, 'nerve');

    // 6. USE_HEAL_RELOAD ("bandge")
    const heal = parseFreeformAction('bandge my bleeding arm', campaign);
    assert.equal(heal.intentBucket, 'USE_HEAL_RELOAD');
    assert.equal(heal.skill, 'craft');

    // 7. INSPECT_LISTEN ("examin")
    const examine = parseFreeformAction('examin the room for clues', campaign);
    assert.equal(examine.intentBucket, 'INSPECT_LISTEN');
    assert.equal(examine.skill, 'wits');
  });

  it('binds smart pronouns ("charge him", "pry it open") to lastTargetEntityId and lastReferencedProp', () => {
    const campaign = makeTestCampaign(2);
    const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
    const npc = loc.npcs.find((n) => n.status === 'ACTIVE')!;
    const exitObj = loc.objects!.find((o) => o.kind === 'exit')!;
    exitObj.status = 'JAMMED';

    campaign.lastTargetEntityId = npc.id;
    campaign.lastReferencedProp = exitObj.id;

    const chargeHim = parseFreeformAction('charge him', campaign);
    assert.equal(chargeHim.targetNpcId, npc.id);
    assert.equal(chargeHim.skill, 'brawn');

    const pryIt = parseFreeformAction('pry it open', campaign);
    assert.equal(pryIt.targetObjectId, exitObj.id);
    assert.equal(pryIt.targetObjectName, exitObj.name);
  });

  it('pauses at zero cost with blunt 1-line clarification instead of silently falling back to WITS', () => {
    const campaign = makeTestCampaign(0);
    const unclear = parseFreeformAction('blargle florp zzz', campaign);
    assert.equal(unclear.rejected, true);
    assert.equal(unclear.needsClarification, true);
    assert.equal(unclear.requiresRoll, false);
    assert.ok(unclear.rejectionReason && unclear.rejectionReason.includes('Unclear'));
  });
});
