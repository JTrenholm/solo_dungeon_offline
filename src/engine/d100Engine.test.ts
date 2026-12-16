import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_RULESETS, createDefaultCustomRuleset } from '../rulesets/builtInRulesets';
import { ARCHETYPE_TEMPLATES, BUILT_IN_FLAWS, BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { createNewCampaign } from './worldGenerator';
import { parseFreeformAction } from './intentParser';
import {
  commitResolvedTurn,
  evaluateD100Roll,
  resolvePhysicalD100Roll,
  splitD100Digits,
} from './codeBrain';
import type { CharacterProfile } from '../types/game';

function makeCharacter(agility = 75): CharacterProfile {
  const tpl = ARCHETYPE_TEMPLATES[0];
  return {
    id: 'char-d100-test',
    name: 'Maren Vance',
    role: tpl.role,
    goal: 'Recover the relay cipher',
    perk: 'Iron Nerves',
    flaw: BUILT_IN_FLAWS[1],
    skills: {
      brawn: 40,
      agility,
      grit: 45,
      wits: 65,
      craft: 55,
      nerve: 50,
    },
    avatar: { ...tpl.suggestedAvatar },
    campaignsSurvived: 0,
    createdAt: 1,
  };
}

test('all 4 built-in rulesets, archetypes, and custom ruleset run natively on pure 0-100 d100 and 100 Vitality', () => {
  assert.equal(BUILT_IN_RULESETS.length, 4);
  for (const rs of BUILT_IN_RULESETS) {
    assert.equal(rs.diceSystem, 'd100', `${rs.name} must run natively on d100`);
    assert.equal(rs.startingVitality, 100, `${rs.name} must use 100 starting Vitality`);
  }
  const custom = createDefaultCustomRuleset();
  assert.equal(custom.diceSystem, 'd100');
  assert.equal(custom.startingVitality, 100);

  // All 4 archetype presets must sum to 330% within 20..80 multiples of 5
  for (const tpl of ARCHETYPE_TEMPLATES) {
    const vals = Object.values(tpl.skills);
    const total = vals.reduce((a, b) => a + b, 0);
    assert.equal(total, 330, `${tpl.name} skills must total 330%`);
    for (const v of vals) {
      assert.ok(v >= 20 && v <= 80 && v % 5 === 0, `${tpl.name} skill ${v} must be 20..80 step 5`);
    }
  }

  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const pulp = BUILT_IN_RULESETS.find((r) => r.id === 'pulp-heroic')!;
  const horror = BUILT_IN_RULESETS.find((r) => r.id === 'survival-horror')!;
  const hustle = BUILT_IN_RULESETS.find((r) => r.id === 'hustle-and-heat')!;

  assert.equal(gritty.baseOddsMod, 0);
  assert.equal(pulp.baseOddsMod, 12);
  assert.equal(horror.baseOddsMod, -8);
  assert.equal(hustle.baseOddsMod, 4);

  // Direct Skill % math: Craft 55% + Ruleset baseOddsMod (NO flat Base 45%)
  const cGritty = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(75),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 1001,
  });
  const cPulp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(75),
    world: BUILT_IN_WORLDS[0],
    ruleset: pulp,
    seed: 1001,
  });
  const cHorror = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(75),
    world: BUILT_IN_WORLDS[0],
    ruleset: horror,
    seed: 1001,
  });

  assert.equal(cGritty.maxVitality, 100);
  assert.equal(cPulp.maxVitality, 100);
  assert.equal(cHorror.maxVitality, 100);

  for (const camp of [cGritty, cPulp, cHorror]) {
    const loc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
    loc.lightingLevel = 'bright';
    loc.npcs = [];
    loc.hazards = [];
  }

  const pGritty = parseFreeformAction('pick the lock on the panel', cGritty);
  const pPulp = parseFreeformAction('pick the lock on the panel', cPulp);
  const pHorror = parseFreeformAction('pick the lock on the panel', cHorror);

  assert.equal(pGritty.targetNumber, 55); // Craft 55% + 0
  assert.equal(pPulp.targetNumber, 67); // Craft 55% + 12%
  assert.equal(pHorror.targetNumber, 47); // Craft 55% - 8%
  assert.doesNotMatch(pGritty.mathBreakdown ?? '', /Base 45%/);
});

test('evaluateD100Roll enforces exact d100 roll-under tier boundaries and 00+0 = 100 digit split', () => {
  // Target 51%
  assert.equal(evaluateD100Roll(1, 51), 'critical-success');
  assert.equal(evaluateD100Roll(10, 51), 'critical-success');
  assert.equal(evaluateD100Roll(11, 51), 'success');
  assert.equal(evaluateD100Roll(51, 51), 'success');
  assert.equal(evaluateD100Roll(52, 51), 'mixed');
  assert.equal(evaluateD100Roll(66, 51), 'mixed'); // Target + 15
  assert.equal(evaluateD100Roll(67, 51), 'failure'); // Target + 16
  assert.equal(evaluateD100Roll(94, 51), 'failure');
  assert.equal(evaluateD100Roll(95, 51), 'critical-failure');
  assert.equal(evaluateD100Roll(100, 51), 'critical-failure');

  // Edge: when Target is clamped at 5%, rolling 08 is NOT a Crit Hit (must also be <= Target)
  assert.equal(evaluateD100Roll(5, 5), 'critical-success');
  assert.equal(evaluateD100Roll(8, 5), 'mixed');

  // Edge: when Target is clamped at 95%, rolling 95..100 is still CRIT FAIL
  assert.equal(evaluateD100Roll(94, 95), 'success');
  assert.equal(evaluateD100Roll(95, 95), 'critical-failure');

  // Percentile digit split (Tens 00–90, Ones 0–9, 00+0 = 100)
  assert.deepEqual(splitD100Digits(100), [0, 0]);
  assert.deepEqual(splitD100Digits(7), [0, 7]);
  assert.deepEqual(splitD100Digits(40), [40, 0]);
  assert.deepEqual(splitD100Digits(89), [80, 9]);
});

test('auto-detected Approach and direct Skill % math breakdown (no Base 45%) clamp cleanly to 5%..95%', async () => {
  const { detectActionApproach } = await import('./intentParser');

  assert.equal(detectActionApproach('carefully pick the lock on the panel'), 'careful');
  assert.equal(detectActionApproach('quietly creep past the guard'), 'careful');
  assert.equal(detectActionApproach('rush and smash through the door'), 'desperate');
  assert.equal(detectActionApproach('sprint all-out across the deck'), 'desperate');
  assert.equal(detectActionApproach('pick the lock on the panel'), 'standard');

  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const char = makeCharacter(65);
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: char,
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 2020,
  });
  const loc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  loc.lightingLevel = 'dark';
  loc.npcs = [];
  loc.hazards = [];
  camp.inventory = [];

  // Wits 65% + Careful +10% - Pitch Black (No Light) -20% = 55%
  const carefulPlan = parseFreeformAction('carefully search the lockers for clues', camp);
  assert.equal(carefulPlan.skill, 'wits');
  assert.equal(carefulPlan.stance, 'careful');
  assert.equal(carefulPlan.targetNumber, 55);
  assert.ok(carefulPlan.mathBreakdown);
  assert.doesNotMatch(carefulPlan.mathBreakdown, /Base 45%/);
  assert.match(carefulPlan.mathBreakdown, /Wits 65%/);
  assert.match(carefulPlan.mathBreakdown, /Careful \+10%/);
  assert.match(carefulPlan.mathBreakdown, /Pitch Black \(No Light\) -20%/);
  assert.match(carefulPlan.mathBreakdown, /= 55%$/);
  assert.equal(carefulPlan.oddsLabel, 'Roll 1–100 ≤ 55% (d100)');

  // Desperate phrasing applies +5% and forces loud noise
  const despPlan = parseFreeformAction('blindly smash the locked crate', camp);
  assert.equal(despPlan.stance, 'desperate');
  assert.equal(despPlan.isLoud, true);
  assert.ok(despPlan.modifiers.some((m) => m.label === 'Desperate' && m.value === 5));

  // Lower clamp at 5% under heavy penalties (stunt + pitch black + wounds)
  camp.wounds = [
    { code: 'CONCUSSED', label: 'Concussed', severity: 'severe', turnInflicted: 1 },
    { code: 'BLEEDING', label: 'Bleeding', severity: 'severe', turnInflicted: 1 },
    { code: 'GRAZED', label: 'Grazed', severity: 'minor', turnInflicted: 1 },
  ];
  const brutalPlan = parseFreeformAction('do a triple backflip across the room', camp);
  assert.ok(brutalPlan.targetNumber >= 5 && brutalPlan.targetNumber <= 95);
});

test('legacy 1-5 skills and <=20 Vitality auto-migrate cleanly without breaking old saves', async () => {
  const { migrateLegacySkills, migrateLegacyVitality } = await import('./scaleMigration');

  const migrated = migrateLegacySkills({
    brawn: 1,
    agility: 2,
    grit: 3,
    wits: 4,
    craft: 5,
    nerve: 3,
  });
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.skills, {
    brawn: 25,
    agility: 40,
    grit: 55,
    wits: 70,
    craft: 85,
    nerve: 55,
  });

  // Already 0-100 skills are preserved untouched
  const modern = migrateLegacySkills({
    brawn: 40,
    agility: 75,
    grit: 45,
    wits: 65,
    craft: 55,
    nerve: 50,
  });
  assert.equal(modern.migrated, false);

  // Legacy 10/10 and 6/12 Vitality scale proportionally to 100
  const fullOld = migrateLegacyVitality(10, 10);
  assert.equal(fullOld.migrated, true);
  assert.equal(fullOld.vitality, 100);
  assert.equal(fullOld.maxVitality, 100);

  const halfOld = migrateLegacyVitality(6, 12);
  assert.equal(halfOld.migrated, true);
  assert.equal(halfOld.vitality, 50);
  assert.equal(halfOld.maxVitality, 100);

  // Already 100-scale Vitality is preserved untouched
  const modernVit = migrateLegacyVitality(72, 100);
  assert.equal(modernVit.migrated, false);
  assert.equal(modernVit.vitality, 72);
});

test('100-Vitality trauma math scales grazes (-12..-18), heavy hits (-25..-40), and healing (+20..+30)', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(65),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 6060,
  });
  const loc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  loc.npcs = [
    {
      id: 'npc-heavy-test',
      name: 'Warden Kael',
      role: 'Heavy Enforcer',
      faction: 'Garrison',
      disposition: 'hostile',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      alive: true,
      vitality: 10,
      maxVitality: 10,
      gear: 'Carbine',
      calmTell: 'watches',
      panicOrCombatTell: 'aims carbine',
      dropEvidence: { title: 'Key', detail: 'Brass key.', itemType: 'key' },
    },
  ];

  // Mixed combat roll -> graze damage in 12..18
  const attackPlan = parseFreeformAction('strike Warden Kael', camp);
  const mixedTarget = Math.min(94, attackPlan.targetNumber + 5);
  const mixedRes = resolvePhysicalD100Roll(attackPlan, camp, mixedTarget, false);
  assert.equal(mixedRes.ok, true);
  if (mixedRes.ok) {
    const out = commitResolvedTurn({
      campaign: camp,
      plan: attackPlan,
      roll: mixedRes.preview.roll,
      rng: () => 0.5,
    });
    const dmg = camp.vitality - out.nextCampaign.vitality;
    assert.ok(dmg >= 12 && dmg <= 18, `Expected graze damage 12..18, got ${dmg}`);
  }

  // Failed combat roll -> heavy hit damage in 25..40
  const failRes = resolvePhysicalD100Roll(attackPlan, camp, 96, false);
  assert.equal(failRes.ok, true);
  if (failRes.ok) {
    const out = commitResolvedTurn({
      campaign: camp,
      plan: attackPlan,
      roll: failRes.preview.roll,
      rng: () => 0.5,
    });
    const dmg = camp.vitality - out.nextCampaign.vitality;
    assert.ok(dmg >= 25 && dmg <= 40, `Expected heavy hit damage 25..40, got ${dmg}`);

    // Bandaging/recovering heals +20..+30 on clean hit
    const safeCamp = { ...out.nextCampaign, combatState: 'EXPLORATION' as const };
    const safeLoc = safeCamp.locations.find((l) => l.id === safeCamp.currentLocationId)!;
    safeLoc.npcs = [];
    const healPlan = parseFreeformAction('bandage my wounds', safeCamp);
    const healRoll = resolvePhysicalD100Roll(healPlan, safeCamp, 12, false);
    if (healRoll.ok) {
      const healed = commitResolvedTurn({
        campaign: safeCamp,
        plan: healPlan,
        roll: healRoll.preview.roll,
        rng: () => 0.5,
      });
      const gained = healed.nextCampaign.vitality - safeCamp.vitality;
      assert.ok(gained >= 20 && gained <= 30, `Expected healing 20..30, got ${gained}`);
    }
  }
});

test('resolvePhysicalD100Roll strictly validates 1–100, gates Devil\'s Bargains to misses, and resolves identically through Code Brain', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(3),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 3030,
  });
  const loc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  loc.lightingLevel = 'bright';
  loc.npcs = [];
  loc.hazards = [];

  const plan = parseFreeformAction('pick the lock on the panel', camp);

  // Strict 1–100 validation
  assert.equal(resolvePhysicalD100Roll(plan, camp, 0).ok, false);
  assert.equal(resolvePhysicalD100Roll(plan, camp, 101).ok, false);
  assert.equal(resolvePhysicalD100Roll(plan, camp, -5).ok, false);
  assert.equal(resolvePhysicalD100Roll(plan, camp, 42.5).ok, false);
  assert.equal(resolvePhysicalD100Roll(plan, camp, Number.NaN).ok, false);

  // Physical CRIT HIT (04) -> NO Devil's Bargain
  const hitRes = resolvePhysicalD100Roll(plan, camp, 4);
  assert.equal(hitRes.ok, true);
  if (hitRes.ok) {
    assert.equal(hitRes.preview.roll.isPhysical, true);
    assert.equal(hitRes.preview.roll.tier, 'critical-success');
    assert.equal(hitRes.preview.offersDevilsBargain, false);
    assert.deepEqual(hitRes.preview.roll.rawRolls, [0, 4]);
  }

  // Physical CRIT FAIL (100 = 00 + 0) -> triggers Devil's Bargain and resolves cleanly via Code Brain
  const failRes = resolvePhysicalD100Roll(plan, camp, 100);
  assert.equal(failRes.ok, true);
  if (failRes.ok) {
    assert.equal(failRes.preview.roll.isPhysical, true);
    assert.equal(failRes.preview.roll.tier, 'critical-failure');
    assert.equal(failRes.preview.offersDevilsBargain, true);
    assert.deepEqual(failRes.preview.roll.rawRolls, [0, 0]);
    assert.match(failRes.preview.roll.summary, /Physical d100/);

    const committed = commitResolvedTurn({
      campaign: camp,
      plan,
      roll: failRes.preview.roll,
      acceptDevilsBargain: true,
    });
    assert.equal(committed.factCard.outcomeTier, 'mixed');
    assert.ok(committed.factCard.devilsBargainCost);
  }
});

test("Devil's Bargains default OFF in Settings & Custom Rulesets and never trigger when OFF", async () => {
  const { DEFAULT_SETTINGS } = await import('../storage/db');
  const { rollForPlan } = await import('./codeBrain');

  assert.equal(DEFAULT_SETTINGS.devilsBargainsEnabled, false);
  assert.equal(createDefaultCustomRuleset().devilsBargains, false);

  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(2),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 4040,
  });
  const plan = parseFreeformAction('pick the lock on the panel', camp);

  // When OFF: even a CRIT FAIL (99) NEVER offers or allows a Devil's Bargain
  const failOff = rollForPlan(plan, camp, () => 0.99, false);
  assert.equal(failOff.roll.tier, 'critical-failure');
  assert.equal(failOff.offersDevilsBargain, false);
  assert.equal(failOff.bargainOfferText, undefined);

  const physFailOff = resolvePhysicalD100Roll(plan, camp, 100, false);
  assert.equal(physFailOff.ok, true);
  if (physFailOff.ok) {
    assert.equal(physFailOff.preview.offersDevilsBargain, false);
  }

  const commitBlocked = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: failOff.roll,
    acceptDevilsBargain: true,
    allowDevilsBargains: false,
  });
  assert.equal(commitBlocked.factCard.outcomeTier, 'critical-failure');
  assert.equal(commitBlocked.factCard.devilsBargainCost, undefined);

  // When ON: failed roll offers bargain, clean hit still NEVER offers bargain
  const failOn = rollForPlan(plan, camp, () => 0.99, true);
  assert.equal(failOn.offersDevilsBargain, true);

  const hitOn = resolvePhysicalD100Roll(plan, camp, 5, true);
  assert.equal(hitOn.ok, true);
  if (hitOn.ok) {
    assert.equal(hitOn.preview.offersDevilsBargain, false);
  }
});

test('sanitizeCampaignInventory auto-cleans legacy saves with Signature Perks stuck in gear and restores 3 starting items if empty', async () => {
  const { sanitizeCampaignInventory } = await import('./worldGenerator');
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism')!;
  const reliquary = BUILT_IN_WORLDS.find((w) => w.id === 'sunken-reliquary') ?? BUILT_IN_WORLDS[2];
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: {
      ...makeCharacter(4),
      perk: 'Silent Footwork — First stealth move in a dark or dim room gains a clean edge.',
    },
    world: reliquary,
    ruleset: gritty,
    seed: 5050,
  });

  // Case 1: Old save with perk mixed alongside real gear -> strips ONLY the perk
  const mixedRes = sanitizeCampaignInventory({
    ...camp,
    inventory: ['Silent Footwork', 'Iron-Shod Dirk', 'Tallow Lantern'],
  });
  assert.equal(mixedRes.changed, true);
  assert.deepEqual(mixedRes.inventory, ['Iron-Shod Dirk', 'Tallow Lantern']);

  // Case 2: Old save where ONLY perks were in inventory -> strips perks and grants 3 real genre-matched physical items
  const onlyPerkRes = sanitizeCampaignInventory({
    ...camp,
    inventory: ['Silent Footwork', 'Triage Kit — Field dressing'],
  });
  assert.equal(onlyPerkRes.changed, true);
  assert.equal(onlyPerkRes.inventory.length, 3);
  assert.ok(
    onlyPerkRes.inventory.every((i) => !/silent footwork|triage kit/i.test(i)),
    `Expected real physical gear, got ${JSON.stringify(onlyPerkRes.inventory)}`
  );
});
