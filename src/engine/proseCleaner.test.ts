import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanProse, containsAiSlop, containsRawCodeLeak } from './proseCleaner';
import { generateInstantNarration } from './instantNarrator';
import {
  buildCompactFactCardPrompt,
  buildRollingStoryPrompt,
  WEBLLM_INFERENCE_CONFIG,
} from '../ai/webLlmNarrator';
import { createNewCampaign } from './worldGenerator';
import { parseFreeformAction } from './intentParser';
import { commitResolvedTurn } from './codeBrain';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import type { CharacterProfile, TurnFactCard } from '../types/game';

const TEST_CHAR: CharacterProfile = {
  id: 'char-prose',
  name: 'Caleb',
  role: 'Fixer',
  goal: 'Recover the sealed black-box ledger before dawn.',
  perk: 'Steady Nerves',
  flaw: {
    id: 'wanted',
    name: 'Wanted Face',
    mechanicalEffect: 'Penalty on social bluffs',
    triggerSkill: 'nerve',
  },
  skills: { brawn: 2, agility: 3, grit: 3, wits: 3, craft: 3, nerve: 3 },
  avatar: {
    build: 'lean',
    headwear: 'cropped',
    gear: 'flight-jacket',
    face: 'clean',
    accentColor: '#d99b26',
  },
  campaignsSurvived: 0,
  createdAt: 1_700_000_000_000,
};

test('cleanProse strips banned AI clichés, <think> reasoning blocks, raw enum tags, quote echoes, and What do you do prompts', () => {
  const dirty = `<think>Let me think about the scene.</think>
Narrator: "watch them" pays off without tipping your hand. You move to i kick the lantern near Brother Aldous (Cloister Watchman, ARMED GUARD). A sense of dread sends shivers down your spine as the air crackles with tension. You drop behind the steel crate while sparks shower the floor. What do you do? And then suddenly the`;

  const cleaned = cleanProse(dirty, 'watch them');
  assert.equal(containsAiSlop(cleaned.text), false, 'All banned AI clichés must be stripped');
  assert.equal(containsRawCodeLeak(cleaned.text), false, 'Raw enum tags and What do you do prompts must be stripped');
  assert.equal(cleaned.text.includes('<think>'), false, 'Reasoning tags must be stripped');
  assert.equal(cleaned.text.includes('pays off'), false, 'Quoted player echo must be stripped');
  assert.equal(cleaned.text.includes('ARMED GUARD'), false, 'Raw threat enum must be stripped');
  assert.equal(cleaned.text.includes('move to i'), false, 'Awkward raw player input echo must be cleaned');
  assert.ok(cleaned.text.endsWith('.'), 'Incomplete trailing fragment must be trimmed cleanly');
  assert.equal(cleaned.valid, true);
  assert.ok(cleaned.strippedClichéCount >= 3);
});

test('instantNarrator produces grounded second-person present prose with zero AI slop and zero raw enum tags', () => {
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'text',
    character: TEST_CHAR,
    world: BUILT_IN_WORLDS[1],
    ruleset: BUILT_IN_RULESETS[0],
    seed: 777,
  });

  const fact: TurnFactCard = {
    turn: 2,
    worldName: campaign.world.name,
    worldId: campaign.world.id,
    locationName: 'Lower Wharf Pier',
    lighting: 'Salt Fog & Oil Lanterns',
    noise: 'LOUD',
    distance: 'CLOSE',
    cover: 'Stacked rum casks',
    hazard: 'Slick timber planks',
    combatState: 'COMBAT',
    intentKind: 'sabotage_lights',
    actionSummary: 'kick the lantern to plunge the pier into darkness',
    skillUsed: 'agility',
    outcomeTier: 'success',
    physicalRoomShift: 'The lantern glass bursts and darkness swallows the pilings.',
    npcBeat: {
      name: 'Corporal Finch',
      role: 'Redcoat Patrolman',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      gear: 'Flintlock musket, fixed bayonet',
      tell: 'levels his flintlock bayonet across the planks',
      reaction: 'swears and fires blind into the rum casks',
    },
    vitalityNow: 10,
    maxVitality: 10,
    secondaryLabel: 'Heat',
    secondaryNow: 2,
    secondaryMax: 10,
    bloodTrailActive: false,
  };

  const prose = generateInstantNarration(fact, campaign);
  assert.equal(containsAiSlop(prose), false);
  assert.equal(containsRawCodeLeak(prose), false);
  assert.ok(/\bYou\b/.test(prose), 'Narration must use second-person present tense');
  assert.ok(prose.length >= 40);
});

test('compact Fact Card prompt stays under 120 tokens and rolling continuity prompt includes recent prose + physical armed status without raw enums', () => {
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: TEST_CHAR,
    world: BUILT_IN_WORLDS[2], // The Sunken Reliquary
    ruleset: BUILT_IN_RULESETS[0],
    seed: 1234,
  });

  // Genre-matched goal check: gothic world must NEVER inherit sci-fi "black-box ledger"
  assert.equal(/black-box ledger/i.test(campaign.character.goal), false, 'Gothic world must replace sci-fi stock goal');
  assert.equal(containsRawCodeLeak(campaign.log[0].narrative), false, 'Turn 1 must contain zero raw enum tags or What do you do');

  const fact: TurnFactCard = {
    turn: 4,
    worldName: 'Void-Reaver Hijack',
    locationName: 'Cargo Bay 4',
    lighting: 'Amber Emergency Strobes',
    noise: 'ALERT',
    distance: 'MID',
    cover: 'Titanium ore crate',
    hazard: 'Spilled hydraulic oil',
    combatState: 'EXPLORATION',
    actionSummary: 'kick the lantern to kill the lights',
    skillUsed: 'agility',
    outcomeTier: 'success',
    physicalRoomShift: 'The work lamp sparks out into pitch black.',
    npcBeat: {
      name: 'Kael',
      role: 'Boarder',
      threatTag: 'ARMED_GUARD',
      status: 'ACTIVE',
      gear: 'Short flechette carbine',
      tell: 'checks his carbine bolt',
      reaction: 'drops behind cover',
    },
    vitalityNow: 8,
    maxVitality: 10,
    secondaryLabel: 'Alert',
    secondaryNow: 3,
    secondaryMax: 10,
    bloodTrailActive: false,
  };

  const prompt = buildCompactFactCardPrompt(fact);
  const approxTokens = Math.ceil(prompt.split(/\s+/).length * 1.3);
  assert.ok(approxTokens < 120, `Fact Card prompt should stay < 120 tokens, got ~${approxTokens}`);
  assert.equal(containsRawCodeLeak(prompt), false, 'Fact Card prompt must describe armed status physically, not via raw enums');

  const rollingPrompt = buildRollingStoryPrompt(fact, campaign, 'watch them from behind the pillar');
  assert.ok(rollingPrompt.includes('RECENT STORY:'), 'Rolling prompt must include recent story prose');
  assert.ok(rollingPrompt.includes('PLAYER MOVE'), 'Rolling prompt must include player exact move');
  assert.ok(rollingPrompt.includes('CODE BRAIN TRUTH LOCK:'), 'Rolling prompt must include Code Brain Truth Lock');
  assert.equal(WEBLLM_INFERENCE_CONFIG.max_tokens, 190);
  assert.equal(WEBLLM_INFERENCE_CONFIG.temperature, 0.68);
  assert.equal(WEBLLM_INFERENCE_CONFIG.repetition_penalty, 1.12);
  assert.equal(WEBLLM_INFERENCE_CONFIG.timeoutMs, 12_000);
});

test('free observation from cover and natural questions to non-hostile NPCs resolve with zero roll, zero penalty, active behavior, and spoken dialogue', () => {
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: TEST_CHAR,
    world: BUILT_IN_WORLDS[2], // The Sunken Reliquary
    ruleset: BUILT_IN_RULESETS[0],
    seed: 2026,
  });

  // 1. Passive observation from cover ("watch them") -> NO roll, NO clock/meter penalty, unseen!
  const watchPlan = parseFreeformAction('watch them', campaign);
  assert.equal(watchPlan.requiresRoll, false, 'Watching from cover must not force a roll');
  assert.equal(watchPlan.intent, 'observe');

  const watchRes = commitResolvedTurn({ campaign, plan: watchPlan });
  assert.equal(watchRes.nextCampaign.secondaryMeter, campaign.secondaryMeter);
  assert.equal(watchRes.nextCampaign.clocks[0].filled, campaign.clocks[0].filled);
  assert.ok(watchRes.factCard.actionableDetail && watchRes.factCard.actionableDetail.length > 15);
  assert.ok((watchRes.factCard.roomNpcs?.length ?? 0) >= 1);

  const watchProse = generateInstantNarration(watchRes.factCard, watchRes.nextCampaign);
  assert.equal(watchProse.includes('"watch them"'), false, 'Must never quote player raw input');
  assert.equal(containsRawCodeLeak(watchProse), false, 'Must never leak raw enum tags');
  assert.ok(watchProse.toLowerCase().includes('unseen') || watchProse.toLowerCase().includes('unaware'));

  // 2. Direct question to non-hostile civilian NPC -> NO roll, natural spoken reply!
  const startLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
  const civilian = startLoc.npcs.find((n) => n.disposition !== 'hostile')!;
  assert.ok(civilian, 'Starting room should have a non-hostile NPC');

  const askPlan = parseFreeformAction(`ask ${civilian.name} which exit is safe?`, campaign);
  assert.equal(askPlan.requiresRoll, false, 'Direct question to non-hostile NPC must not force a roll');
  assert.equal(askPlan.isNaturalDialogue, true);

  const askRes = commitResolvedTurn({ campaign, plan: askPlan });
  assert.ok(askRes.factCard.npcBeat?.spokenLine && askRes.factCard.npcBeat.spokenLine.includes('"'));
  const askProse = generateInstantNarration(askRes.factCard, askRes.nextCampaign);
  assert.ok(askProse.includes('"'), 'Natural dialogue must render spoken quotes');
  assert.equal(containsRawCodeLeak(askProse), false);

  // 3. Coercive bluff / intimidation STILL triggers a mandatory Roll Check!
  const bluffPlan = parseFreeformAction(`bluff ${civilian.name} and threaten them for the key`, campaign);
  assert.equal(bluffPlan.requiresRoll, true, 'Bluffing or threatening must still trigger a Roll Check');
});

test('instantNarrator varies consecutive move prose, formats hazards grammatically, and never frames flashy stunts as stealthy', () => {
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: TEST_CHAR,
    world: BUILT_IN_WORLDS[2],
    ruleset: BUILT_IN_RULESETS[0],
    seed: 3131,
  });

  const baseFact: TurnFactCard = {
    turn: 2,
    worldName: campaign.world.name,
    worldId: campaign.world.id,
    locationName: 'Flooded Cloister',
    roomAtmosphere: 'Knee-deep black water laps between moss-slick pillars.',
    lighting: 'Guttering Wall Sconces',
    noise: 'QUIET',
    distance: 'MID',
    cover: 'Cracked limestone pillar',
    hazard: 'a sudden waist-high undertow tugging at your knees',
    combatState: 'EXPLORATION',
    actionSummary: 'move toward Flooded Cloister',
    intentKind: 'move',
    outcomeTier: 'free-action',
    vitalityNow: 10,
    maxVitality: 10,
    secondaryLabel: 'Dread',
    secondaryNow: 0,
    secondaryMax: 6,
    bloodTrailActive: false,
  };

  const move1 = generateInstantNarration(baseFact, campaign);
  const move2 = generateInstantNarration(
    {
      ...baseFact,
      turn: 3,
      locationName: 'Inner Reliquary Vault',
      lighting: 'Pale Slit-Light Across Bronze Doors',
      cover: 'Heavy bronze vault door',
      hazard: 'a snapped iron crowbar and loose flagstones across the vault lip',
      actionSummary: 'move toward Inner Reliquary Vault',
    },
    campaign
  );

  assert.notEqual(move1.split('.')[0], move2.split('.')[0], 'Consecutive room moves must not repeat identical opening prose');
  assert.equal(/the a /i.test(move1), false, 'Must never produce double articles like "the a"');
  assert.equal(/the a /i.test(move2), false, 'Must never produce double articles like "the a"');

  const stuntProse = generateInstantNarration(
    {
      ...baseFact,
      turn: 4,
      intentKind: 'general',
      isStunt: true,
      actionSummary: 'attempt a flashy acrobatic stunt across the open floor',
      outcomeTier: 'success',
      noise: 'LOUD',
    },
    campaign
  );
  assert.equal(/without tipping your hand/i.test(stuntProse), false, 'Stunt prose must never claim stealth');
  assert.equal(containsRawCodeLeak(stuntProse), false);
});

test('Turn 1, observation prose, and proseCleaner eliminate dry telemetry checklists and deliver punchy spoken beats', () => {
  for (const world of BUILT_IN_WORLDS) {
    const camp = createNewCampaign({
      slotId: 1,
      playMode: 'visual',
      character: TEST_CHAR,
      world,
      ruleset: BUILT_IN_RULESETS[0],
      seed: 5511,
    });
    const turn1 = camp.log[0].narrative;
    assert.equal(/clutches only/i.test(turn1), false, `${world.id} Turn 1 must not print "clutches only" checklist`);
    assert.equal(/routes branch toward/i.test(turn1), false, `${world.id} Turn 1 must not print "Routes branch toward"`);
    assert.equal(/\((?:clear|guarded|locked)\)/i.test(turn1), false, `${world.id} Turn 1 must not print parenthetical exit status lists`);

    const watchPlan = parseFreeformAction('watch them', camp);
    const watchRes = commitResolvedTurn({ campaign: camp, plan: watchPlan });
    const watchProse = generateInstantNarration(watchRes.factCard, watchRes.nextCampaign);
    assert.equal(/exits lead toward/i.test(watchProse), false, `${world.id} observation must not print "Exits lead toward"`);
    assert.equal(/\((?:clear|guarded|locked)\)/i.test(watchProse), false, `${world.id} observation must not print parenthetical exit lists`);
    assert.ok(watchProse.includes('"'), `${world.id} watching human NPCs should weave an overheard spoken beat`);
  }

  const telemetryDirty =
    'You succeed at your move cleanly. You duck beneath the steel arch as oil drips onto your sleeve. Routes branch toward Cargo Hold (clear), Airlock (guarded).';
  const cleaned = cleanProse(telemetryDirty);
  assert.equal(/you succeed at your move/i.test(cleaned.text), false);
  assert.equal(/routes branch toward/i.test(cleaned.text), false);
  assert.equal(cleaned.valid, true);
});



