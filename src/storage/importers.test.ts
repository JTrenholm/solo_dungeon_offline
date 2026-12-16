import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getBlankTemplate,
  parseAndValidateImport,
  serializeVaultAsset,
  type VaultAssetKind,
} from './importers';
import { BUILT_IN_RULESETS } from '../rulesets/builtInRulesets';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import { createNewCampaign } from '../engine/worldGenerator';
import { injectWorldEvent, commitResolvedTurn, rollForPlan } from '../engine/codeBrain';
import { parseFreeformAction } from '../engine/intentParser';

test('all 4 blank vault templates round-trip cleanly via Quick Import auto-detector', () => {
  const kinds: VaultAssetKind[] = ['character', 'world', 'ruleset', 'save'];
  for (const kind of kinds) {
    const raw = getBlankTemplate(kind);
    const parsed = parseAndValidateImport(raw);
    assert.equal(parsed.ok, true, `Blank ${kind} template should validate cleanly`);
    if (parsed.ok) {
      assert.equal(parsed.kind, kind);
      assert.ok(parsed.summary.length > 5);
    }
  }
});

test('Quick Import auto-detects raw unwrapped JSON and rejects malformed or mismatched schemas cleanly', () => {
  // Raw unwrapped world JSON
  const rawWorld = JSON.stringify({
    name: 'Red Dock 9',
    premise: 'A quarantined drydock hanging over a methane sea.',
    currencyName: 'Chits',
    factions: ['Dock Union', 'Inspectorate'],
  });
  const okWorld = parseAndValidateImport(rawWorld);
  assert.equal(okWorld.ok, true);
  if (okWorld.ok) {
    assert.equal(okWorld.kind, 'world');
    assert.equal(okWorld.data.name, 'Red Dock 9');
  }

  // Mismatched expected kind returns friendly error
  const mismatch = parseAndValidateImport(rawWorld, 'character');
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.ok(mismatch.error.includes('Expected a character'));
  }

  // Invalid JSON syntax returns friendly error
  const badSyntax = parseAndValidateImport('{ broken json');
  assert.equal(badSyntax.ok, false);

  // Ruleset with bad diceSystem returns friendly error
  const badRule = parseAndValidateImport(
    serializeVaultAsset('ruleset', { name: 'Broken', diceSystem: 'd999' })
  );
  assert.equal(badRule.ok, false);
});

test('Auto-detected Approach (Careful/Desperate), playerCover transitions, legacy import migration, and Inject World Event work cleanly', () => {
  const tplChar = parseAndValidateImport(getBlankTemplate('character'));
  assert.equal(tplChar.ok, true);
  if (!tplChar.ok || tplChar.kind !== 'character') return;
  assert.ok(tplChar.data.skills.agility >= 20, 'Blank character template should use 0-100 skills');

  // Legacy 1-5 character JSON auto-migrates on import
  const legacyCharImport = parseAndValidateImport(
    JSON.stringify({
      name: 'Old Runner',
      role: 'Scout',
      skills: { brawn: 1, agility: 5, grit: 2, wits: 3, craft: 4, nerve: 2 },
    })
  );
  assert.equal(legacyCharImport.ok, true);
  if (legacyCharImport.ok && legacyCharImport.kind === 'character') {
    assert.deepEqual(legacyCharImport.data.skills, {
      brawn: 25,
      agility: 85,
      grit: 40,
      wits: 55,
      craft: 70,
      nerve: 40,
    });
  }

  const campaign = createNewCampaign({
    slotId: 1,
    playMode: 'visual',
    character: tplChar.data,
    world: BUILT_IN_WORLDS[0],
    ruleset: BUILT_IN_RULESETS[0],
    seed: 5150,
  });
  assert.equal(campaign.vitality, 100);
  assert.equal(campaign.maxVitality, 100);

  // Auto-detected Desperate phrasing adds +5% on d100 and leaves player EXPOSED on failure
  const stdPlan = parseFreeformAction('search the lockers', campaign);
  const despPlan = parseFreeformAction('frantically search the lockers', campaign);
  assert.equal(stdPlan.stance, 'standard');
  assert.equal(despPlan.stance, 'desperate');
  assert.equal(despPlan.skill, stdPlan.skill);
  assert.equal(despPlan.targetNumber, stdPlan.targetNumber + 5);

  const failRoll = rollForPlan(despPlan, campaign, () => 0.95);
  const res = commitResolvedTurn({
    campaign,
    plan: despPlan,
    roll: failRoll.roll,
    rng: () => 0.5,
  });
  assert.equal(res.nextCampaign.playerCover, 'EXPOSED');

  // Inject World Event logs twist, ticks clock, records loose end, and pushes undo snapshot
  const twisted = injectWorldEvent(res.nextCampaign, 'Airlock sirens trigger lockdown on Deck 2.');
  assert.equal(twisted.turn, res.nextCampaign.turn + 1);
  assert.ok(twisted.looseEnds?.includes('Airlock sirens trigger lockdown on Deck 2.'));
  assert.ok(twisted.log[twisted.log.length - 1].narrative.includes('Airlock sirens'));
});
