import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractRoomAnchors,
  getChoreographyTimings,
  segmentProseWithAnchors,
} from './roomAnchors';
import { createNewCampaign } from './worldGenerator';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import type { CharacterProfile } from '../types/game';

const TEST_CHAR: CharacterProfile = {
  id: 'char-anchors',
  name: 'Maren',
  role: 'Scout',
  goal: "Recover the drowned abbot's seal before high tide floods the vaults.",
  perk: 'Silent Footwork',
  flaw: {
    id: 'bad-knee',
    name: 'Bad Knee',
    mechanicalEffect: 'Penalty on sprints',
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
  createdAt: 1_700_000_000_000,
};

test('extractRoomAnchors and segmentProseWithAnchors highlight 2-3 concrete physical objects without touching spoken dialogue', () => {
  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: TEST_CHAR,
    world: BUILT_IN_WORLDS[2], // The Sunken Reliquary
    ruleset: BUILT_IN_RULESETS[0],
    seed: 2026,
  });
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId)!;
  const anchors = extractRoomAnchors(loc);
  assert.ok(anchors.length >= 4, 'Should extract concrete cover, hazards, clues, and gear');

  const sampleProse = `You stay low behind the ${loc.cover[0].toLowerCase()}. Beside the pillar lies a waxed scroll-case and an unlatched iron grate. She whispers, "Don't touch the ${loc.cover[0].toLowerCase()} yet."`;
  const segments = segmentProseWithAnchors(sampleProse, anchors, 3);
  const highlighted = segments.filter((s) => s.isAnchor);

  assert.ok(highlighted.length >= 2 && highlighted.length <= 3, `Expected 2-3 anchors, got ${highlighted.length}`);
  assert.equal(
    segments.map((s) => s.text).join(''),
    sampleProse,
    'Segmented prose must reconstruct exact original text losslessly'
  );
  // Ensure dialogue text inside quotes was NOT turned into an anchor
  const quotedSegment = segments.find((s) => s.text.includes("Don't touch"));
  assert.ok(quotedSegment && !quotedSegment.isAnchor, 'Dialogue inside quotes must not be highlighted');
});

test('getChoreographyTimings sets board-first lead-in for Cinematic/Snappy visual mode and zero delay for Instant', () => {
  const cinematicVisual = getChoreographyTimings('cinematic', true);
  assert.ok(cinematicVisual.boardLeadInMs >= 300, 'Cinematic visual mode must shift board before typing');
  assert.ok(cinematicVisual.baseCharDelayMs > 0);
  assert.ok(cinematicVisual.sentencePauseMs > cinematicVisual.baseCharDelayMs);

  const cinematicText = getChoreographyTimings('cinematic', false);
  assert.equal(cinematicText.boardLeadInMs, 0, 'Text-only mode skips board lead-in');

  const instant = getChoreographyTimings('instant', true);
  assert.equal(instant.boardLeadInMs, 0);
  assert.equal(instant.baseCharDelayMs, 0);
});
