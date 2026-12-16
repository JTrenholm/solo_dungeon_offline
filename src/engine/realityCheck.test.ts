import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { ARCHETYPE_TEMPLATES, BUILT_IN_FLAWS, BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { createNewCampaign } from './worldGenerator';
import { parseFreeformAction } from './intentParser';
import { commitResolvedTurn, rollForPlan } from './codeBrain';
import { generateInstantNarration } from './instantNarrator';
import { buildRollingStoryPrompt } from '../ai/webLlmNarrator';
import type { CharacterProfile } from '../types/game';

function makeCharacter(overrides?: Partial<CharacterProfile>): CharacterProfile {
  const tpl = ARCHETYPE_TEMPLATES[0];
  return {
    id: 'rc-char-1',
    name: 'Maren Vance',
    role: tpl.role,
    goal: 'Recover the sealed reliquary seal.',
    perk: tpl.perk,
    flaw: BUILT_IN_FLAWS.find((f) => f.id === 'tunnel-vision') ?? BUILT_IN_FLAWS[3],
    skills: { brawn: 2, agility: 4, grit: 2, wits: 3, craft: 3, nerve: 2 },
    avatar: { ...tpl.suggestedAvatar },
    campaignsSurvived: 0,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

test('Starting Gear Fix: every new character gets 3 genre-matched physical items, NEVER perks in inventory, and 0 ammo without an ammo weapon', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];

  for (const world of BUILT_IN_WORLDS) {
    for (const tpl of ARCHETYPE_TEMPLATES) {
      const camp = createNewCampaign({
        slotId: 1,
        playMode: 'visual',
        character: makeCharacter({ role: tpl.role, perk: tpl.perk }),
        world,
        ruleset: gritty,
        seed: 707,
      });

      assert.equal(
        camp.inventory.length,
        3,
        `Expected 3 starting items in ${world.name} for ${tpl.role}, got ${JSON.stringify(camp.inventory)}`
      );

      const perkTitle = tpl.perk.split('—')[0].trim().toLowerCase();
      assert.equal(
        camp.inventory.some((item) => item.toLowerCase().includes(perkTitle)),
        false,
        `Perk "${perkTitle}" must NEVER appear in inventory (${JSON.stringify(camp.inventory)})`
      );
    }
  }

  // Specifically verify The Sunken Reliquary Infiltrator has medieval gear & 0 ammo
  const reliquary = BUILT_IN_WORLDS.find((w) => w.id === 'sunken-reliquary')!;
  const relCamp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({ role: 'Ghost Courier' }),
    world: reliquary,
    ruleset: gritty,
    seed: 1234,
  });
  assert.deepEqual(relCamp.inventory, ['Iron-Shod Dirk', 'Flint & Tallow Stub', 'Grappling Hook']);
  assert.equal(relCamp.ammo, 0, 'Melee-only Sunken Reliquary character should start with 0 ammo');

  // Crossbow Hunter in Sunken Reliquary DOES get ammo
  const hunterCamp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({ role: 'Relic Hunter' }),
    world: reliquary,
    ruleset: gritty,
    seed: 1234,
  });
  assert.ok(hunterCamp.inventory.includes('Hand Crossbow'));
  assert.ok(hunterCamp.ammo > 0, 'Character starting with Hand Crossbow should receive starting ammo');
});

test('Check 1 (Gear & Ammo Gate): blocks unowned weapons (RPG/pistol) and 0-ammo shots pre-roll with 0 turn cost, allows owned gear', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];
  const reliquary = BUILT_IN_WORLDS.find((w) => w.id === 'sunken-reliquary')!;
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({ role: 'Ghost Courier' }),
    world: reliquary,
    ruleset: gritty,
    seed: 4242,
  });

  // 1. Shooting an RPG in a medieval cathedral -> blocked immediately, lists carried gear
  const rpgPlan = parseFreeformAction('shoot an RPG at the guard', camp);
  assert.equal(rpgPlan.rejected, true);
  assert.equal(rpgPlan.requiresRoll, false);
  assert.equal(rpgPlan.directive?.valid, false);
  assert.match(rpgPlan.rejectionReason ?? '', /RPG/i);
  assert.match(rpgPlan.rejectionReason ?? '', /Iron-Shod Dirk/);
  assert.match(rpgPlan.rejectionReason ?? '', /Grappling Hook/);

  // 2. Generic firing without owning a firearm -> blocked cleanly
  const shootPlan = parseFreeformAction('shoot the watchman', camp);
  assert.equal(shootPlan.rejected, true);
  assert.equal(shootPlan.directive?.valid, false);
  assert.match(shootPlan.rejectionReason ?? '', /firearm|ranged weapon/i);

  // 3. Using an OWNED melee weapon passes and stamps verifiedItemUsed on EngineDirective
  const dirkPlan = parseFreeformAction('strike the guard with my dirk', camp);
  assert.equal(dirkPlan.rejected, false);
  assert.equal(dirkPlan.requiresRoll, true);
  assert.equal(dirkPlan.directive?.valid, true);
  assert.equal(dirkPlan.directive?.verifiedItemUsed, 'Iron-Shod Dirk');

  // 4. Owning a firearm with 0 Ammo -> blocked BEFORE rolling!
  const sciFiCamp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({ role: 'Ghost Courier' }),
    world: BUILT_IN_WORLDS[0],
    ruleset: gritty,
    seed: 4242,
  });
  sciFiCamp.ammo = 0;
  const emptyShotPlan = parseFreeformAction('fire my pistol at the guard', sciFiCamp);
  assert.equal(emptyShotPlan.rejected, true);
  assert.equal(emptyShotPlan.directive?.valid, false);
  assert.match(emptyShotPlan.rejectionReason ?? '', /Out of ammo \(0 left\)/i);
});

test('Check 2 (Target & Exit Gate): blocks dead/absent/fled NPCs and non-connected rooms, converts locked exits into breach checks', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter(),
    world: BUILT_IN_WORLDS[2],
    ruleset: gritty,
    seed: 5555,
  });

  const currentLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  const deadNpc = currentLoc.npcs[0];
  deadNpc.status = 'DEAD';
  deadNpc.alive = false;

  // 1. Talking to / attacking a DEAD NPC -> blocked
  const talkDead = parseFreeformAction(`strike ${deadNpc.name}`, camp);
  assert.equal(talkDead.rejected, true);
  assert.match(talkDead.rejectionReason ?? '', /already dead/i);

  // Searching the DEAD NPC's body -> allowed!
  const lootDead = parseFreeformAction(`search ${deadNpc.name}'s body`, camp);
  assert.equal(lootDead.rejected, false);

  // 2. Targeting an NPC who fled to another room -> blocked with destination
  const otherLoc = camp.locations.find((l) => l.id !== currentLoc.id && l.npcs.length > 0)!;
  const fledNpc = otherLoc.npcs[0];
  fledNpc.status = 'FLED';
  const attackAbsent = parseFreeformAction(`attack ${fledNpc.name}`, camp);
  assert.equal(attackAbsent.rejected, true);
  assert.match(attackAbsent.rejectionReason ?? '', new RegExp(otherLoc.name, 'i'));

  // 3. Moving directly to a NON-connected room -> blocked with connected exits list
  const nonConnected = camp.locations.find(
    (l) => l.id !== currentLoc.id && !currentLoc.connections.includes(l.id)
  )!;
  const badMove = parseFreeformAction(`move to ${nonConnected.name}`, camp);
  assert.equal(badMove.rejected, true);
  assert.match(badMove.rejectionReason ?? '', /Connected exits/i);

  // 4. Moving to a LOCKED connected exit -> converted cleanly to a breach/unlock check
  const connectedId = currentLoc.connections[0];
  const connectedLoc = camp.locations.find((l) => l.id === connectedId)!;
  currentLoc.exitStatus[connectedId] = 'LOCKED';
  const lockedMove = parseFreeformAction(`move to ${connectedLoc.name}`, camp);
  assert.equal(lockedMove.rejected, false);
  assert.equal(lockedMove.requiresRoll, true);
  assert.equal(lockedMove.directive?.verifiedExit?.status, 'LOCKED');
  assert.equal(lockedMove.directive?.verifiedExit?.requiresBreach, true);
  assert.match(lockedMove.riskSummary, /Locked exit/i);
});

test('Check 3 & 4 (Scene Physics, Perks & Flaws): Pitch Black applies -20% only without a light source, Tunnel Vision -10% on Wits, Silent Footwork +10% in dim/dark', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({
      perk: 'Silent Footwork — First stealth move in a dark or dim room gains a clean edge.',
      flaw: BUILT_IN_FLAWS.find((f) => f.id === 'tunnel-vision')!,
    }),
    world: BUILT_IN_WORLDS[2],
    ruleset: gritty,
    seed: 8080,
  });

  const currentLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  currentLoc.lightingLevel = 'dark';
  currentLoc.lighting = 'Pitch Black';

  // With light source ('Flint & Tallow Stub') -> NO Pitch Black penalty
  const searchLit = parseFreeformAction('search the altar for clues', camp);
  assert.equal(
    searchLit.modifiers.some((m) => m.label.includes('Pitch Black')),
    false,
    'Carrying Flint & Tallow Stub should negate Pitch Black penalty'
  );
  // Tunnel Vision applies -10% on Wits search
  const tunnelChip = searchLit.modifiers.find((m) => m.label.includes('Tunnel Vision'));
  assert.ok(tunnelChip && tunnelChip.value === -10, `Expected Tunnel Vision -10%, got ${JSON.stringify(tunnelChip)}`);

  // Remove light source -> Pitch Black (-20%) applies!
  camp.inventory = ['Iron-Shod Dirk', 'Grappling Hook'];
  const searchDark = parseFreeformAction('search the altar for clues', camp);
  const darkChip = searchDark.modifiers.find((m) => m.label.includes('Pitch Black'));
  assert.ok(darkChip && darkChip.value === -20, `Expected Pitch Black -20%, got ${JSON.stringify(darkChip)}`);
  assert.equal(searchDark.directive?.scenePhysics.hasLightSource, false);

  // Silent Footwork perk triggers +10% on stealth in dark room (without sitting in inventory!)
  const stealthPlan = parseFreeformAction('sneak past the watchman', camp);
  const perkChip = stealthPlan.modifiers.find((m) => m.label.includes('Silent Footwork'));
  assert.ok(perkChip && perkChip.value === 10, `Expected Silent Footwork +10%, got ${JSON.stringify(perkChip)}`);
});

test('Duplicate NPC Panic Line Fix & EngineDirective flows to instantNarrator and webLlmNarrator prompt', () => {
  const gritty = BUILT_IN_RULESETS.find((r) => r.id === 'gritty-realism') ?? BUILT_IN_RULESETS[0];
  const camp = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: makeCharacter({ role: 'Ghost Courier' }),
    world: BUILT_IN_WORLDS[2],
    ruleset: gritty,
    seed: 9191,
  });

  const loc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  const civ = loc.npcs.find((n) => n.threatTag === 'UNARMED_CIVILIAN')!;
  civ.panicOrCombatTell = 'stumbles backward with hands thrown up, eyes wide';

  const plan = parseFreeformAction(`grab ${civ.name} and strike with my dirk`, camp);
  assert.equal(plan.directive?.verifiedItemUsed, 'Iron-Shod Dirk');

  const failRoll = rollForPlan(plan, camp, () => 0.99);
  const res = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: failRoll.roll,
    rng: () => 0.5,
  });

  assert.ok(res.factCard.directive, 'TurnFactCard must carry EngineDirective');
  assert.equal(res.factCard.directive?.verifiedItemUsed, 'Iron-Shod Dirk');

  // Instant narrator must NOT stack duplicate panic/shouting/guard-summoning sentences!
  const prose = generateInstantNarration(res.factCard, res.nextCampaign);
  const guardAlarmMatches = prose.match(/\b(guard|guards|patrol|patrols|shrieking|screams|shouting)\b/gi) ?? [];
  assert.ok(
    guardAlarmMatches.length <= 2,
    `Expected non-repetitive panic line (<=2 alarm keywords), got ${guardAlarmMatches.length} in: "${prose}"`
  );
  assert.equal(
    prose.includes('panics, tears free, and screams'),
    false,
    `Must not output stacked duplicate panic clause: "${prose}"`
  );

  // WebLLM prompt must include ENGINE DIRECTIVE section with verified item & target
  const prompt = buildRollingStoryPrompt(res.factCard, res.nextCampaign, plan.rawInput);
  assert.match(prompt, /ENGINE DIRECTIVE:/);
  assert.match(prompt, /Verified Item Used: Iron-Shod Dirk/);
  assert.match(prompt, new RegExp(`Verified Target: ${civ.name}`));
});
