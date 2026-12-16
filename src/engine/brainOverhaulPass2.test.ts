import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewCampaign } from './worldGenerator';
import { parseFreeformAction } from './intentParser';
import { commitResolvedTurn } from './codeBrain';
import { generateInstantNarration } from './instantNarrator';
import { buildCompactFactCardPrompt, buildRollingStoryPrompt } from '../ai/webLlmNarrator';
import { isBuiltInWorldId, deleteCustomWorld } from '../storage/db';
import {
  ARCHETYPE_TEMPLATES,
  BUILT_IN_FLAWS,
  BUILT_IN_WORLDS,
} from '../worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import type { CampaignState, CharacterProfile, DiceRollOutcome } from '../types/game';

function makeTestCampaign(worldIdx = 0): CampaignState {
  const tpl = ARCHETYPE_TEMPLATES[0];
  const character: CharacterProfile = {
    id: 'char-p2-test',
    name: 'Maren Vance',
    role: tpl.role,
    goal: 'Survive and escape',
    perk: tpl.perk,
    flaw: BUILT_IN_FLAWS[0],
    skills: { ...tpl.skills, brawn: 65, agility: 60, craft: 60, wits: 55, nerve: 55, grit: 55 },
    avatar: { ...tpl.suggestedAvatar },
    campaignsSurvived: 0,
    createdAt: Date.now(),
  };
  return createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character,
    world: BUILT_IN_WORLDS[worldIdx],
    ruleset: BUILT_IN_RULESETS[0],
    seed: 9021,
  });
}

function makeRoll(
  tier: DiceRollOutcome['tier'],
  skill: DiceRollOutcome['skill'] = 'brawn',
  total = 22,
  target = 65
): DiceRollOutcome {
  return {
    diceSystem: 'd100',
    skill,
    skillValue: 65,
    rawRolls: [total],
    total,
    target,
    tier,
    devilsBargainUsed: false,
    modifiers: [],
    summary: `d100: ${total} vs ${target}%`,
  };
}

test('Pass 2 Step 4+5: GRAPPLE_SHOVE slams armed foe PRONE and foe CANNOT shoot on same beat or recovery beat', () => {
  const camp = makeTestCampaign(0);
  const startLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  const armedGuard = startLoc.npcs.find((n) => n.threatTag !== 'UNARMED_CIVILIAN')!;
  assert.ok(armedGuard, 'Starting room should have an armed NPC');
  const armedGuardStartHp = armedGuard.hp ?? armedGuard.maxHp ?? 80;
  const startVit = camp.vitality;

  // Turn 1: Desperate tackle -> Clean Hit slams foe PRONE & deals 20-35 HP
  const plan1 = parseFreeformAction(`desperately tackle ${armedGuard.name} straight down`, camp);
  assert.equal(plan1.rejected, false);
  assert.equal(plan1.intentBucket, 'GRAPPLE_SHOVE');
  assert.equal(plan1.stance, 'desperate');

  const res1 = commitResolvedTurn({
    campaign: camp,
    plan: plan1,
    roll: makeRoll('success', plan1.skill, 20, plan1.targetNumber),
  });

  const locAfter1 = res1.nextCampaign.locations.find((l) => l.id === res1.nextCampaign.currentLocationId)!;
  const foeAfter1 = locAfter1.npcs.find((n) => n.id === armedGuard.id)!;
  const hpDealt = armedGuardStartHp - (foeAfter1.hp ?? 0);

  assert.equal(foeAfter1.posture, 'PRONE', 'Slammed foe should end Turn 1 PRONE');
  assert.equal(foeAfter1.awareness, 'ENGAGED');
  assert.ok(hpDealt >= 20 && hpDealt <= 35, `Tackle should deal 20-35 HP (dealt ${hpDealt})`);
  assert.equal(res1.nextCampaign.vitality, startVit, 'PRONE foe MUST NOT shoot player on the same beat');
  assert.equal(res1.nextCampaign.playerCover, 'EXPOSED');

  // Verify clean TurnEventPacket & BrainTraceSummary
  assert.ok(res1.factCard.eventPacket, 'Fact card must emit TurnEventPacket');
  assert.equal(res1.factCard.eventPacket.intentBucket, 'GRAPPLE_SHOVE');
  assert.equal(res1.factCard.eventPacket.approach, 'desperate');
  assert.match(res1.factCard.eventPacket.enemyCounterSummary ?? '', /scramble|floor|pinned|feet|weapon/i);
  assert.ok(res1.factCard.brainTrace, 'Fact card must emit BrainTraceSummary');
  assert.equal(res1.factCard.brainTrace.intent, 'GRAPPLE_SHOVE');

  // Turn 2: Player misses a follow-up strike while foe starts Step 5 PRONE -> foe spends counter-turn scrambling back up (NO gunshot!)
  const plan2 = parseFreeformAction(`hit ${armedGuard.name} again`, res1.nextCampaign);
  const res2 = commitResolvedTurn({
    campaign: res1.nextCampaign,
    plan: {
      ...plan2,
      requiresRoll: true,
      intent: 'combat',
      intentBucket: 'ATTACK',
      skill: 'brawn',
      targetNpcId: armedGuard.id,
    },
    roll: makeRoll('failure', 'brawn', 88, 50),
  });
  const locAfter2 = res2.nextCampaign.locations.find((l) => l.id === res2.nextCampaign.currentLocationId)!;
  const foeAfter2 = locAfter2.npcs.find((n) => n.id === armedGuard.id)!;

  assert.equal(foeAfter2.posture, 'STANDING', 'Foe spends Turn 2 getting back up to STANDING');
  assert.equal(res2.nextCampaign.vitality, startVit, 'Scrambling back up from PRONE MUST NOT shoot player');
  assert.match(res2.factCard.eventPacket?.enemyCounterSummary ?? '', /scrambles back to their feet|scrambles back onto their feet/i);
});

test('Pass 2 Step 4+5: Critical GRAPPLE_SHOVE DISARMS armed foe and foe dives for weapon without shooting', () => {
  const camp = makeTestCampaign(0);
  const startLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  const armedGuard = startLoc.npcs.find((n) => n.threatTag !== 'UNARMED_CIVILIAN')!;
  const startVit = camp.vitality;

  const plan = parseFreeformAction(`tackle ${armedGuard.name} to the deck`, camp);
  const res = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: makeRoll('critical-success', plan.skill, 5, plan.targetNumber),
  });

  const locAfter = res.nextCampaign.locations.find((l) => l.id === res.nextCampaign.currentLocationId)!;
  const foeAfter = locAfter.npcs.find((n) => n.id === armedGuard.id)!;
  assert.equal(foeAfter.posture, 'DISARMED');
  assert.equal(res.nextCampaign.vitality, startVit, 'DISARMED foe cannot shoot on same beat');
  assert.match(res.factCard.eventPacket?.enemyCounterSummary ?? '', /scrambles|lunges|diving|dropped|weapon/i);
});

test('Pass 2 Step 5: UNARMED_CIVILIAN yells ONCE on danger, then hunkers silently without repeating panic or shooting', () => {
  const camp = makeTestCampaign(0);
  const startLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  // Make room contain only an unarmed civilian
  startLoc.npcs = [
    {
      ...startLoc.npcs[0],
      id: 'civ-test-1',
      name: 'Hana Sato',
      role: 'Deck Clerk',
      entityType: 'NPC',
      threatTag: 'UNARMED_CIVILIAN',
      disposition: 'wary',
      status: 'ACTIVE',
      awareness: 'UNAWARE',
      posture: 'STANDING',
      morale: 'STEADY',
      gear: 'Cargo clipboard',
      vitality: 100,
      maxVitality: 100,
      hp: 100,
      maxHp: 100,
      alive: true,
    },
  ];
  const startVit = camp.vitality;

  // Turn 1: Loud mixed move scares civilian -> yells ONCE, takes cover, NEVER shoots
  const plan1 = parseFreeformAction('shove past the crate loudly', camp);
  const res1 = commitResolvedTurn({
    campaign: camp,
    plan: { ...plan1, requiresRoll: true, intent: 'craft', intentBucket: 'MANIPULATE', isLoud: true },
    roll: makeRoll('mixed', 'brawn', 62, 50),
  });
  assert.equal(res1.nextCampaign.vitality, startVit, 'Unarmed civilian NEVER shoots player');
  assert.ok(res1.factCard.eventPacket?.enemyCounterSpokenLine, 'Civilian yells once when first spooked');

  // Turn 2: Second loud danger beat -> civilian already panicked -> hunkers silently (no repeated panic line)
  const res2 = commitResolvedTurn({
    campaign: res1.nextCampaign,
    plan: { ...plan1, requiresRoll: true, intent: 'craft', intentBucket: 'MANIPULATE', isLoud: true },
    roll: makeRoll('mixed', 'brawn', 64, 50),
  });
  assert.equal(res2.nextCampaign.vitality, startVit, 'Unarmed civilian still never shoots player');
  assert.equal(
    res2.factCard.eventPacket?.enemyCounterSpokenLine,
    undefined,
    'Already-panicked civilian stays quiet behind cover instead of repeating panic lines'
  );
  assert.match(res2.factCard.eventPacket?.enemyCounterSummary ?? '', /hunkered|quiet|cover|low/i);
});

test('Pass 2 Step 5: MONSTER recoils from FIRE/LIGHT weakness instead of lunging for damage', () => {
  const camp = makeTestCampaign(0);
  camp.inventory = ['Signal Flare Pistol', 'Waterproof Flashlight'];
  const startLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  startLoc.npcs = [
    {
      ...startLoc.npcs[0],
      id: 'mon-test-1',
      name: 'Hull Stalker',
      role: 'Void Predator',
      species: 'Chitinous Stalker',
      entityType: 'MONSTER',
      threatTag: 'HEAVY_ENFORCER',
      threatLevel: 'HIGH',
      disposition: 'hostile',
      status: 'ACTIVE',
      awareness: 'ENGAGED',
      posture: 'STANDING',
      morale: 'STEADY',
      weakness: 'Blinding fire and flare light',
      gear: 'Razor Forelimbs',
      vitality: 100,
      maxVitality: 100,
      hp: 100,
      maxHp: 100,
      alive: true,
    },
  ];
  const startVit = camp.vitality;

  const plan = parseFreeformAction('shoot the Hull Stalker with my Signal Flare Pistol', camp);
  assert.equal(plan.rejected, false);
  const res = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: makeRoll('success', plan.skill, 18, plan.targetNumber),
  });

  assert.equal(res.nextCampaign.vitality, startVit, 'Monster hit by fire/light weakness recoils without dealing damage');
  assert.match(res.factCard.eventPacket?.enemyCounterSummary ?? '', /recoils|shrieks|heat|glare/i);
});

test('Pass 2 Step 4: MANIPULATE sabotage_lights cuts power permanently and flips room to Pitch Black', () => {
  const camp = makeTestCampaign(0);
  const plan = parseFreeformAction('smash the overhead lights', camp);
  assert.equal(plan.rejected, false);
  assert.equal(plan.intentBucket, 'MANIPULATE');

  const res = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: makeRoll('success', plan.skill, 15, plan.targetNumber),
  });

  const locAfter = res.nextCampaign.locations.find((l) => l.id === res.nextCampaign.currentLocationId)!;
  assert.equal(locAfter.lightingLevel, 'dark');
  assert.match(locAfter.lighting, /pitch black|blacked out/i);
  const fixture = locAfter.objects?.find((o) => o.kind === 'fixture');
  assert.ok(fixture && (fixture.status === 'CUT' || fixture.status === 'BROKEN'));
});

test('Pass 2 Narrators: instantNarrator deletes boilerplate & deduplicates; webLlmNarrator feeds EventPacket + NPC state', () => {
  const camp = makeTestCampaign(0);
  const startLoc = camp.locations.find((l) => l.id === camp.currentLocationId)!;
  const armedGuard = startLoc.npcs.find((n) => n.threatTag !== 'UNARMED_CIVILIAN')!;

  const plan = parseFreeformAction(`tackle ${armedGuard.name} down`, camp);
  const res = commitResolvedTurn({
    campaign: camp,
    plan,
    roll: makeRoll('success', plan.skill, 24, plan.targetNumber),
  });

  const prose = generateInstantNarration(res.factCard, res.nextCampaign);
  assert.ok(prose.length > 40, 'Narrator should return rich prose');
  assert.doesNotMatch(prose, /commit decisively/i, 'Old boilerplate filler must be deleted');
  assert.doesNotMatch(prose, /seize a cleaner angle/i, 'Old boilerplate filler must be deleted');
  assert.doesNotMatch(prose, /UNARMED_CIVILIAN|ARMED_GUARD|GRAPPLE_SHOVE/i, 'No raw enum tags in prose');

  // Verify no duplicate sentences in output
  const sentences = prose
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  assert.equal(new Set(sentences).size, sentences.length, 'No duplicate sentences in turn prose');

  // Verify WebLLM prompt contains TurnEventPacket + NPC awareness/posture + previous turn narrative
  const compactPrompt = buildCompactFactCardPrompt(res.factCard);
  assert.match(compactPrompt, /Intent:\s*GRAPPLE_SHOVE/);
  assert.match(compactPrompt, /Enemy Counter-Turn/);

  const rollingPrompt = buildRollingStoryPrompt(res.factCard, res.nextCampaign, plan.rawInput);
  assert.match(rollingPrompt, /RECENT STORY:/);
  assert.match(rollingPrompt, /CODE BRAIN TRUTH LOCK:/);
  assert.match(rollingPrompt, /knocked flat on the floor|locked in combat/i);
});

test('Pass 2 Delete Custom Worlds: built-in worlds are strictly protected and cannot be deleted', async () => {
  for (const w of BUILT_IN_WORLDS) {
    assert.equal(isBuiltInWorldId(w.id), true, `Built-in world ${w.id} must be recognized`);
    const deleted = await deleteCustomWorld(w.id);
    assert.equal(deleted, false, `deleteCustomWorld must refuse built-in world ${w.id}`);
  }
  assert.equal(isBuiltInWorldId('custom-world-my-pack-123'), false);
});
