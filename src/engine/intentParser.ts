import type {
  ActionStance,
  CampaignState,
  IntentBucket,
  LocationNode,
  LocationNpc,
  ModifierChip,
  ParsedActionPlan,
  ParsedIntentKind,
  RoomStatefulObject,
  SkillKey,
} from '../types/game';
import {
  getRelevantFlawModifier,
  getRelevantPerkModifier,
  getRelevantWoundModifiers,
  hasWound,
} from './traumaSystem';
import {
  compileEngineDirective,
  hasCarriedLightSource,
  runPreActionRealityCheck,
} from './realityCheck';
import { migrateSingleLegacySkill } from './scaleMigration';
import { findItemWithTag } from './entityAndItemState';
import {
  bestFuzzyKeywordMatch,
  buildClarificationPrompt,
  detectActionApproachFuzzy,
  resolveFuzzyIntent,
  resolveTargetEntityWithPronouns,
  resolveTargetRoomObject,
  tokenizeInput,
} from './fuzzyIntentResolver';

/**
 * Automatically detects the player's Approach (CAREFUL / DESPERATE / STANDARD)
 * strictly from how they phrase their action (typo-tolerant).
 */
export function detectActionApproach(rawInput: string): ActionStance {
  return detectActionApproachFuzzy(rawInput);
}

function findTargetLocation(
  lower: string,
  currentLoc: LocationNode,
  allLocations: LocationNode[]
): LocationNode | undefined {
  const neighbors = currentLoc.connections
    .map((id) => allLocations.find((l) => l.id === id))
    .filter((l): l is LocationNode => Boolean(l));

  // Exact or substring name match first
  const direct = neighbors.find((n) => lower.includes(n.name.toLowerCase()));
  if (direct) return direct;

  // Match distinctive words (>= 4 chars) with typo tolerance
  const tokens = tokenizeInput(lower);
  return neighbors.find((n) =>
    n.name
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.length >= 4 && (lower.includes(w) || bestFuzzyKeywordMatch(tokens, [w]).score >= 0.84))
  );
}

export function isMonsterWeaknessOrLureAttempt(rawInput: string, monster?: LocationNpc): boolean {
  if (!monster || monster.entityType !== 'MONSTER') return false;
  // Strip the monster's own name so words like "Bell" in "Bell-Hound" don't falsely count as exploiting a bell weakness
  const escapedName = monster.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lower = rawInput.toLowerCase().replace(new RegExp(escapedName, 'g'), ' ');
  if (
    /\b(bait|meat|food|distract|throw|toss|flare|torch|fire|flame|lantern|light|strobe|bell|chime|smoke|lure|decoy|shock|emp|oil|coolant|cable|wire|blind)\b/.test(
      lower
    )
  ) {
    return true;
  }
  if (!monster.weakness) return false;
  const stopWords = new Set(['with', 'from', 'into', 'onto', 'that', 'this', 'them', 'their', 'back', 'breaks', 'drives', 'throws', 'scatters', 'exposes', 'kills']);
  const weaknessTerms = monster.weakness
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return weaknessTerms.some((term) => lower.includes(term));
}

function buildNormalizedAction(
  intent: ParsedIntentKind,
  targetNpc?: LocationNpc,
  targetLoc?: LocationNode,
  usesAmmo?: boolean,
  isStunt?: boolean,
  isNaturalDialogue?: boolean,
  intentBucket?: IntentBucket,
  targetObj?: RoomStatefulObject
): string {
  if (intentBucket === 'GRAPPLE_SHOVE' && targetNpc) {
    return `drive straight into ${targetNpc.name} to shove, grapple, or knock them down`;
  }
  switch (intent) {
    case 'observe':
      return targetNpc
        ? `study ${targetNpc.name} and read the room from cover`
        : 'survey the room, sightlines, and exits from cover';
    case 'move':
      return targetLoc ? `move toward ${targetLoc.name}` : 'shift toward the nearest exit';
    case 'sabotage_lights':
      return targetObj
        ? `kill ${targetObj.name} to plunge the space into darkness`
        : 'kill the room lighting to plunge the space into darkness';
    case 'stealth':
      return targetNpc
        ? `slip past ${targetNpc.name} using cover and shadow`
        : 'move low behind cover out of sight';
    case 'search':
      return targetObj
        ? `search ${targetObj.name} and the room for physical leads`
        : 'search the room and dropped gear for physical leads';
    case 'combat':
      if (targetNpc) {
        return usesAmmo
          ? `fire on ${targetNpc.name}`
          : isStunt
            ? `launch a risky close-quarters strike against ${targetNpc.name}`
            : `engage ${targetNpc.name} at close quarters`;
      }
      return 'brace for close combat';
    case 'parley':
      if (isNaturalDialogue && targetNpc) {
        return `speak with ${targetNpc.name}`;
      }
      return targetNpc ? `press ${targetNpc.name} with bluff or leverage` : 'call out into the room';
    case 'rob':
      return targetNpc ? `strip gear and valuables from ${targetNpc.name}` : 'loot nearby dropped gear';
    case 'kidnap':
      return targetNpc ? `subdue and restrain ${targetNpc.name} as a captive` : 'restrain a target';
    case 'betray':
      return targetNpc ? `turn on ${targetNpc.name} without warning` : 'break truce';
    case 'craft':
      return targetObj
        ? `work on ${targetObj.name}`
        : 'bypass locks, wiring, or mechanical rigging';
    case 'recover':
      return 'bandage wounds and stabilize breathing behind cover';
    default:
      return isStunt
        ? 'attempt a flashy acrobatic stunt across the open floor'
        : targetObj
          ? `force or manipulate ${targetObj.name}`
          : 'improvise a tactical move in the room';
  }
}

function formatSkillTitle(skill: SkillKey): string {
  return skill.charAt(0).toUpperCase() + skill.slice(1);
}

function getRulesetBaseOddsMod(ruleset: CampaignState['ruleset']): number {
  if (typeof ruleset.baseOddsMod === 'number') return ruleset.baseOddsMod;
  if (ruleset.id === 'pulp-heroic') return 12;
  if (ruleset.id === 'survival-horror') return -8;
  if (ruleset.id === 'hustle-and-heat') return 4;
  if (ruleset.lethality === 'forgiving') return 12;
  return 0;
}

export function formatD100MathBreakdown(
  modifiers: ModifierChip[],
  rawTarget: number,
  clampedTarget: number
): string {
  if (modifiers.length === 0) return `Target ${clampedTarget}%`;
  const parts = modifiers.map((m, idx) => {
    if (idx === 0) return `${m.label} ${m.value}%`;
    return m.value >= 0 ? `+ ${m.label} +${m.value}%` : `- ${m.label} ${m.value}%`;
  });
  const clampNote = rawTarget !== clampedTarget ? ' (clamped)' : '';
  return `${parts.join(' ')} = ${clampedTarget}%${clampNote}`;
}

function isPryOrForceObstacleCheck(params: {
  rawInput: string;
  intent: ParsedIntentKind;
  targetObj?: RoomStatefulObject;
  targetLoc?: LocationNode;
  currentLoc: LocationNode;
}): boolean {
  const { rawInput, intent, targetObj, targetLoc, currentLoc } = params;
  const tokens = tokenizeInput(rawInput);
  const lower = rawInput.toLowerCase();

  // Never apply pry/bare-handed force to delicate lockpicking or key usage
  const isDelicatePickOrKey =
    bestFuzzyKeywordMatch(tokens, ['pick', 'lockpick', 'bypass', 'hack', 'key', 'keycard']).score >= 0.82 &&
    bestFuzzyKeywordMatch(tokens, ['pry', 'force', 'lever', 'wrench', 'smash', 'break', 'rip', 'kick']).score < 0.82;
  if (isDelicatePickOrKey) return false;

  const hasPryForceVerb =
    bestFuzzyKeywordMatch(tokens, ['pry', 'force', 'lever', 'wrench', 'wedge', 'heave', 'rip', 'break']).score >= 0.82 ||
    /\b(pry open|force open|break open|kick open|wrench open|jam open)\b/.test(lower);

  const mentionsObstacle =
    bestFuzzyKeywordMatch(tokens, ['hatch', 'door', 'gate', 'grate', 'bulkhead', 'airlock', 'crate', 'locker', 'jammed', 'locked', 'blocked', 'panel', 'latch']).score >= 0.82;

  const targetObjLockedOrJammed =
    Boolean(targetObj) &&
    (targetObj!.status === 'LOCKED' || targetObj!.status === 'JAMMED' || targetObj!.kind === 'exit');

  const targetExitBlockedOrLocked =
    intent === 'move' &&
    Boolean(targetLoc) &&
    (currentLoc.exitStatus[targetLoc!.id] === 'LOCKED' || currentLoc.exitStatus[targetLoc!.id] === 'BLOCKED');

  if (hasPryForceVerb && (mentionsObstacle || targetObjLockedOrJammed || targetExitBlockedOrLocked || /\b(it|that)\b/.test(lower))) {
    return true;
  }
  if (targetExitBlockedOrLocked && (intent === 'move' || intent === 'craft') && !isDelicatePickOrKey) {
    return hasPryForceVerb || currentLoc.exitStatus[targetLoc!.id] === 'BLOCKED';
  }
  return false;
}

export function computeOddsAndModifiers(params: {
  campaign: CampaignState;
  skill: SkillKey;
  intent: ParsedIntentKind;
  rawInput: string;
  isStunt: boolean;
  usesAmmo: boolean;
  targetNpc?: LocationNpc;
  targetObj?: RoomStatefulObject;
  targetLoc?: LocationNode;
  currentLoc: LocationNode;
  stance?: ActionStance;
  hasLightSource?: boolean;
}): {
  modifiers: ModifierChip[];
  targetNumber: number;
  d100TargetChance: number;
  oddsLabel: string;
  mathBreakdown: string;
  flawTriggered?: string;
} {
  const {
    campaign,
    skill,
    intent,
    rawInput,
    isStunt,
    usesAmmo,
    targetNpc,
    targetObj,
    targetLoc,
    currentLoc,
    stance = 'standard',
  } = params;
  const hasLightSource =
    params.hasLightSource ?? hasCarriedLightSource(campaign.inventory, campaign.taggedInventory);
  const { ruleset, character, wounds, ammo } = campaign;
  const rawSkillVal = character.skills[skill];
  const skillVal = rawSkillVal <= 10 ? migrateSingleLegacySkill(rawSkillVal) : Math.max(1, Math.min(100, Math.round(rawSkillVal)));
  const modifiers: ModifierChip[] = [];

  // True Direct d100 Roll-Under math: Skill % IS your base chance (no flat Base 45% offset)
  modifiers.push({
    label: formatSkillTitle(skill),
    value: skillVal,
    kind: 'neutral',
  });

  // 2. Ruleset base odds tuning (+12% Pulp & Heroic, +4% Hustle & Heat, 0% Gritty, -8% Survival Horror)
  const rulesetOdds = getRulesetBaseOddsMod(ruleset);
  if (rulesetOdds !== 0) {
    modifiers.push({
      label: ruleset.name,
      value: rulesetOdds,
      kind: rulesetOdds > 0 ? 'positive' : 'negative',
    });
  }

  // 3. Reckless stunt penalty: strict under Gritty/Horror, moderate under Hustle & Pulp/Heroic
  if (isStunt) {
    const harsh =
      /\b(triple backflip|double backflip|backflip|frontflip|somersault|cartwheel|handspring|mid-air|blindfold|two guns|through glass|off the roof|acrobatic|jump over)\b/.test(
        rawInput.toLowerCase()
      );
    if (ruleset.stuntStrictness === 'strict') {
      modifiers.push({
        label: harsh ? 'Reckless Stunt (Strict)' : 'High-Risk Stunt',
        value: harsh ? -40 : -30,
        kind: 'negative',
      });
    } else if (ruleset.stuntStrictness === 'grounded') {
      modifiers.push({
        label: harsh ? 'Reckless Stunt' : 'Risky Stunt',
        value: harsh ? -25 : -15,
        kind: 'negative',
      });
    } else {
      modifiers.push({
        label: harsh ? 'Flashy Stunt Penalty' : 'Risky Stunt',
        value: harsh ? -15 : -10,
        kind: 'negative',
      });
    }
  }

  // 4. Character Perk (passive/situational edge — stays on Character sheet, NEVER in inventory)
  const perkChip = getRelevantPerkModifier(
    character.perk,
    skill,
    intent,
    rawInput,
    currentLoc.lightingLevel,
    'd100'
  );
  if (perkChip) modifiers.push(perkChip);

  // 4b. Active Flaw (ONLY when physically relevant!)
  const flawChip = getRelevantFlawModifier(
    character.flaw,
    skill,
    intent,
    rawInput,
    'd100'
  );
  if (flawChip) modifiers.push(flawChip);

  // 5. Concrete Wounds (ONLY when physically relevant!)
  const woundChips = getRelevantWoundModifiers(wounds, skill, intent, 'd100');
  modifiers.push(...woundChips);

  // 5b. Functional Gear Tag Enforcement: PRY (+15%) vs Bare-Handed Force (-15%) on jammed/locked obstacles
  if (
    isPryOrForceObstacleCheck({
      rawInput,
      intent,
      targetObj,
      targetLoc,
      currentLoc,
    })
  ) {
    const pryTool = findItemWithTag('PRY', campaign.inventory, campaign.taggedInventory);
    if (pryTool) {
      modifiers.push({
        label: `Pry Tool (${pryTool.name})`,
        value: 15,
        kind: 'positive',
      });
    } else {
      modifiers.push({
        label: 'Bare-Handed Force',
        value: -15,
        kind: 'negative',
      });
    }
  }

  // 6. Room lighting & cover physics (active LIGHT tag item cancels Pitch Black -20%)
  if (intent === 'stealth' && (currentLoc.lightingLevel === 'dark' || currentLoc.lightingLevel === 'dim')) {
    modifiers.push({
      label: 'Low Light Cover',
      value: 10,
      kind: 'positive',
    });
  }
  if (
    (intent === 'search' || intent === 'combat' || intent === 'observe' || usesAmmo) &&
    currentLoc.lightingLevel === 'dark' &&
    !hasLightSource
  ) {
    modifiers.push({
      label: 'Pitch Black (No Light)',
      value: -20,
      kind: 'negative',
    });
  }

  // 7. Out-of-ammo safety fallback (normally blocked pre-roll by Check 1)
  if (usesAmmo && ammo <= 0) {
    modifiers.push({
      label: 'Empty Magazine',
      value: -25,
      kind: 'negative',
    });
  }

  // 8. Opponent threat & posture realism
  if (targetNpc && targetNpc.entityType === 'MONSTER') {
    const exploitsWeakness = isMonsterWeaknessOrLureAttempt(rawInput, targetNpc);
    if (intent === 'parley') {
      if (exploitsWeakness) {
        modifiers.push({
          label: 'Bait / Lure',
          value: 15,
          kind: 'positive',
        });
      } else {
        modifiers.push({
          label: 'Creature Ignores Talk',
          value: -20,
          kind: 'negative',
        });
      }
    } else if (exploitsWeakness) {
      modifiers.push({
        label: 'Exploits Weakness',
        value: 15,
        kind: 'positive',
      });
    } else if (
      (intent === 'combat' || intent === 'kidnap' || intent === 'rob') &&
      (targetNpc.threatLevel === 'HIGH' || targetNpc.threatLevel === 'APEX')
    ) {
      modifiers.push({
        label: targetNpc.threatLevel === 'APEX' ? 'Apex Predator' : 'Armored / Ferocious',
        value: targetNpc.threatLevel === 'APEX' ? -20 : -12,
        kind: 'negative',
      });
    }
  } else if (targetNpc && (intent === 'combat' || intent === 'kidnap' || intent === 'rob' || intent === 'betray')) {
    if (targetNpc.threatTag === 'HEAVY_ENFORCER') {
      modifiers.push({
        label: 'Heavy Armor',
        value: -15,
        kind: 'negative',
      });
    } else if (targetNpc.threatTag === 'UNARMED_CIVILIAN') {
      modifiers.push({
        label: 'Unarmed Target',
        value: 15,
        kind: 'positive',
      });
    }
    if (targetNpc.posture === 'PRONE' || targetNpc.posture === 'DISARMED' || targetNpc.posture === 'GRAPPLED') {
      modifiers.push({
        label: `Target ${targetNpc.posture.toLowerCase()}`,
        value: 15,
        kind: 'positive',
      });
    } else if (targetNpc.posture === 'IN_COVER' && usesAmmo) {
      modifiers.push({
        label: 'Target in Cover',
        value: -10,
        kind: 'negative',
      });
    }
  }

  // 9. Auto-Detected Action Approach (Careful +10% · Standard 0% · Desperate +5%)
  if (stance === 'careful') {
    modifiers.push({
      label: 'Careful',
      value: 10,
      kind: 'positive',
    });
  } else if (stance === 'desperate') {
    modifiers.push({
      label: 'Desperate',
      value: 5,
      kind: 'positive',
    });
  }

  // 10. Death's Door Last Stand pressure
  if (campaign.combatState === 'DEATHS_DOOR') {
    modifiers.push({
      label: "Death's Door",
      value: -10,
      kind: 'negative',
    });
  }

  const rawTarget = modifiers.reduce((sum, m) => sum + m.value, 0);
  const targetNumber = Math.max(5, Math.min(95, rawTarget));
  const mathBreakdown = formatD100MathBreakdown(modifiers, rawTarget, targetNumber);

  return {
    modifiers,
    targetNumber,
    d100TargetChance: targetNumber,
    oddsLabel: `Roll 1–100 ≤ ${targetNumber}% (d100)`,
    mathBreakdown,
    flawTriggered: flawChip ? character.flaw.name : undefined,
  };
}

/**
 * Step 1 of the 2-Step Intent Catcher:
 * Runs 4-Stage Pre-Action Reality Check Gate, resolves smart pronouns & stateful objects,
 * routes via the Typo-Proof 8-Bucket Fuzzy Intent Resolver, pauses with zero-cost honest
 * clarification on unrecognizable input, or compiles a transparent d100 Roll Tray plan.
 */
export function parseFreeformAction(
  rawInput: string,
  campaign: CampaignState,
  explicitTargetLocationId?: string,
  stanceOverride?: ActionStance
): ParsedActionPlan {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const stance: ActionStance = stanceOverride ?? detectActionApproach(trimmed);
  const currentLoc =
    campaign.locations.find((l) => l.id === campaign.currentLocationId) ?? campaign.locations[0];

  // 1. Run 4-Stage Pre-Action Reality Check Gate (Gear/Ammo, NPC Presence, Connected Exits, Physics)
  const reality = runPreActionRealityCheck({
    rawInput: trimmed,
    campaign,
    currentLoc,
    explicitTargetLocationId,
  });

  if (!reality.valid) {
    const blockedDirective = compileEngineDirective({
      valid: false,
      blockReason: reality.blockReason,
      actionType: 'general',
      skill: 'wits',
      d100TargetChance: 0,
      modifiers: [],
      currentLoc,
      playerCover: campaign.playerCover ?? 'SOLID_COVER',
      hasLightSource: reality.hasLightSource,
      usesAmmo: reality.usesAmmo,
      usesSupplies: false,
      requiresRoll: false,
      isStunt: false,
      inventory: campaign.inventory,
    });
    return {
      rawInput: trimmed,
      normalizedAction: 'blocked by reality gate',
      intent: 'general',
      skill: 'wits',
      defaultSkill: 'wits',
      requiresRoll: false,
      rejected: true,
      rejectionReason: reality.blockReason,
      isLoud: false,
      isStunt: false,
      usesAmmo: false,
      usesSupplies: false,
      modifiers: [],
      targetNumber: 0,
      oddsLabel: '',
      riskSummary: '',
      directive: blockedDirective,
    };
  }

  const targetLoc =
    reality.verifiedExit?.loc ??
    (explicitTargetLocationId
      ? campaign.locations.find((l) => l.id === explicitTargetLocationId)
      : undefined) ??
    findTargetLocation(lower, currentLoc, campaign.locations);

  const isCorpseContext = /\b(body|corpse|pockets|remains|loot|search|check)\b/i.test(lower);
  const entityResolution = resolveTargetEntityWithPronouns({
    rawInput: trimmed,
    currentLoc,
    lastTargetEntityId: campaign.lastTargetEntityId,
    verifiedNpc: reality.verifiedNpc,
    allowDead: isCorpseContext,
  });
  const targetNpc = entityResolution.npc;

  const objectResolution = resolveTargetRoomObject({
    rawInput: trimmed,
    currentLoc,
    allLocations: campaign.locations,
    lastReferencedProp: campaign.lastReferencedProp,
  });
  const targetObj = objectResolution.obj;

  const usesAmmo = reality.usesAmmo;
  const fuzzy = resolveFuzzyIntent({
    rawInput: trimmed,
    usesAmmo,
    hasExplicitExit: Boolean(explicitTargetLocationId || targetLoc),
    hasExplicitNpc: entityResolution.explicitOrPronoun,
    hasExplicitObject: objectResolution.explicitOrPronoun,
    targetNpc,
    targetObj,
  });

  const isStunt = fuzzy.isStunt;
  const tokens = tokenizeInput(trimmed);
  const inherentlyLoudVerb =
    bestFuzzyKeywordMatch(tokens, [
      'smash', 'kick', 'break', 'shout', 'yell', 'scream', 'charge', 'brawl', 'shatter', 'ram', 'slam', 'tackle',
    ]).score >= 0.82;
  const isLoud =
    usesAmmo ||
    isStunt ||
    stance === 'desperate' ||
    (inherentlyLoudVerb && stance !== 'careful');

  const inActiveCombat = campaign.combatState === 'COMBAT';

  // 2. Block casual resting or relaxed looting during active COMBAT with crisp tactical alert
  const isCasualRest = /\b(sleep|nap|take a nap|camp|relax|rest calmly|catch a full breath|sit down and rest)\b/.test(
    lower
  );
  const isRelaxedLoot =
    /\b(casually loot|ransack|thoroughly loot|pillage the room|sort through bags)\b/.test(lower);

  if (inActiveCombat && (isCasualRest || isRelaxedLoot)) {
    return {
      rawInput: trimmed,
      normalizedAction: 'blocked during combat',
      intent: isCasualRest ? 'recover' : 'rob',
      skill: 'grit',
      defaultSkill: 'grit',
      requiresRoll: false,
      rejected: true,
      tacticalBlock: isCasualRest
        ? 'ACTIVE COMBAT — You cannot stop to rest casually while hostiles have sightlines on you. Break contact, drop them, or apply a hasty combat bandage.'
        : 'ACTIVE COMBAT — No time for relaxed looting under fire. Neutralize the threat or grab cover first.',
      isLoud: false,
      isStunt: false,
      usesAmmo: false,
      usesSupplies: false,
      modifiers: [],
      targetNumber: 0,
      oddsLabel: '',
      riskSummary: '',
    };
  }

  // 2b. Honest Clarification Rule: ZERO silent WITS fallback on unrecognizable moves (0 turns, 0 Heat)
  if (fuzzy.needsClarification) {
    const clarification = buildClarificationPrompt(currentLoc, campaign);
    const clarifyDirective = compileEngineDirective({
      valid: false,
      blockReason: clarification,
      actionType: 'general',
      skill: 'wits',
      d100TargetChance: 0,
      modifiers: [],
      currentLoc,
      playerCover: campaign.playerCover ?? 'SOLID_COVER',
      hasLightSource: reality.hasLightSource,
      usesAmmo: false,
      usesSupplies: false,
      requiresRoll: false,
      isStunt: false,
      inventory: campaign.inventory,
    });
    return {
      rawInput: trimmed,
      normalizedAction: 'needs clarification',
      intent: 'general',
      intentBucket: undefined,
      skill: 'wits',
      defaultSkill: 'wits',
      requiresRoll: false,
      rejected: true,
      needsClarification: true,
      rejectionReason: clarification,
      isLoud: false,
      isStunt: false,
      usesAmmo: false,
      usesSupplies: false,
      modifiers: [],
      targetNumber: 0,
      oddsLabel: '',
      riskSummary: '',
      directive: clarifyDirective,
    };
  }

  // 3. Map winning Fuzzy 8-Bucket Intent to ParsedIntentKind & honest Skill
  let intent: ParsedIntentKind = 'general';
  let skill: SkillKey = fuzzy.suggestedSkill;
  let requiresRoll = true;
  let usesSupplies = false;
  let isNaturalDialogue = false;
  const intentBucket: IntentBucket = fuzzy.topBucket ?? 'INSPECT_LISTEN';

  const exposedInCombat = inActiveCombat && (campaign.playerCover ?? 'SOLID_COVER') === 'EXPOSED';
  const canSpeakFreely =
    fuzzy.isNaturalConversation &&
    !fuzzy.isCoerciveParley &&
    !inActiveCombat &&
    Boolean(targetNpc) &&
    targetNpc!.entityType !== 'MONSTER' &&
    (targetNpc!.status === 'ACTIVE' || targetNpc!.status === 'CAPTIVE') &&
    targetNpc!.disposition !== 'hostile' &&
    targetNpc!.awareness !== 'ENGAGED';

  if (fuzzy.isPureObservation) {
    intent = 'observe';
    skill = 'wits';
    requiresRoll = exposedInCombat;
  } else if (fuzzy.isLightSabotage) {
    intent = 'sabotage_lights';
    skill = usesAmmo ? 'agility' : /(cut|wire|fuse)/.test(lower) ? 'craft' : 'agility';
    requiresRoll = true;
  } else if (fuzzy.isBetray) {
    intent = 'betray';
    skill = 'nerve';
    requiresRoll = true;
  } else if (fuzzy.isKidnap) {
    intent = 'kidnap';
    skill = 'brawn';
    requiresRoll = true;
  } else if (intentBucket === 'GRAPPLE_SHOVE') {
    intent = 'combat';
    skill = isStunt ? 'agility' : 'brawn';
    requiresRoll = true;
  } else if (intentBucket === 'ATTACK') {
    intent = 'combat';
    const isRangedThrow =
      usesAmmo ||
      bestFuzzyKeywordMatch(tokens, ['throw', 'toss', 'snipe', 'shoot', 'fire']).score >= 0.82;
    skill = isRangedThrow || isStunt ? 'agility' : 'brawn';
    requiresRoll = true;
  } else if (canSpeakFreely) {
    intent = 'parley';
    skill = 'nerve';
    isNaturalDialogue = true;
    requiresRoll = false;
  } else if (fuzzy.isRob) {
    intent = 'rob';
    skill = bestFuzzyKeywordMatch(tokens, ['mug', 'rip', 'wrestle', 'force']).score >= 0.82 ? 'brawn' : 'agility';
    const hasUncollectedDrop = currentLoc.droppedLoot.some((d) => !d.collected);
    const activeThreat = currentLoc.npcs.some(
      (n) => n.status === 'ACTIVE' && (n.disposition === 'hostile' || n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    requiresRoll = !(hasUncollectedDrop && !inActiveCombat && !activeThreat && !entityResolution.explicitOrPronoun);
  } else if (intentBucket === 'USE_HEAL_RELOAD') {
    if (fuzzy.isEndureGrit) {
      intent = 'general';
      skill = 'grit';
      usesSupplies = false;
      requiresRoll = true;
    } else if (fuzzy.isReloadOrLight && !/\b(bandage|patch|heal|stitch|tend|treat|tourniquet|medkit|splint|stabilize|bleeding)\b/.test(lower)) {
      intent = 'craft';
      skill = /\b(throw|toss|flare)\b/.test(lower) ? 'agility' : 'craft';
      usesSupplies = false;
      // Switching on an owned light source out of combat is a clean zero-risk utility move
      const isSimpleLightToggle =
        /\b(switch on|turn on|click on|light my|shine)\b/.test(lower) &&
        reality.hasLightSource &&
        !inActiveCombat;
      requiresRoll = !isSimpleLightToggle;
    } else {
      intent = 'recover';
      skill = bestFuzzyKeywordMatch(tokens, ['bandage', 'stitch', 'medkit', 'splint', 'tourniquet', 'patch', 'treat']).score >= 0.8
        ? 'craft'
        : 'grit';
      usesSupplies = true;
      requiresRoll = true;
    }
  } else if (intentBucket === 'MOVE' || Boolean(explicitTargetLocationId)) {
    // Distinguish pure acrobatic stunts (e.g. "do a triple backflip across the room") from room traversal
    if (isStunt && !targetLoc && !explicitTargetLocationId) {
      intent = 'general';
      skill = 'agility';
      requiresRoll = true;
    } else {
      intent = 'move';
      const destId = targetLoc?.id ?? currentLoc.connections[0];
      const exitState = destId ? currentLoc.exitStatus[destId] ?? 'CLEAR' : 'CLEAR';
      if (exitState === 'LOCKED') {
        const hasPickOrKey = campaign.inventory.some((it) =>
          /(lockpick|wire|bypass|multitool|key|keycard|override)/i.test(it)
        );
        skill = (hasPickOrKey || fuzzy.isDelicateLockpick) && !fuzzy.isPryOrForce ? 'craft' : 'brawn';
      } else if (exitState === 'BLOCKED') {
        skill = 'brawn';
      } else {
        skill = 'agility';
      }
      const pinned = hasWound(campaign.wounds, 'PINNED');
      const hostileBlocking =
        inActiveCombat ||
        pinned ||
        isStunt ||
        exitState !== 'CLEAR' ||
        currentLoc.npcs.some(
          (n) =>
            n.status === 'ACTIVE' &&
            (n.entityType === 'MONSTER' ||
              (n.disposition === 'hostile' &&
                (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')))
        );
      requiresRoll = hostileBlocking;
    }
  } else if (intentBucket === 'MANIPULATE') {
    intent = 'craft';
    if (fuzzy.isDelicateLockpick) {
      skill = 'craft';
    } else if (
      fuzzy.isPryOrForce &&
      bestFuzzyKeywordMatch(tokens, ['wire', 'hack', 'rig', 'repair', 'weld', 'tinker', 'pick', 'lockpick', 'bypass']).score < 0.82
    ) {
      skill = 'brawn';
    } else {
      skill = 'craft';
    }
    requiresRoll = true;
  } else if (intentBucket === 'SNEAK_POSITION') {
    intent = 'stealth';
    skill = 'agility';
    requiresRoll = true;
  } else if (intentBucket === 'SOCIAL') {
    intent = 'parley';
    skill =
      targetNpc?.entityType === 'MONSTER' && isMonsterWeaknessOrLureAttempt(trimmed, targetNpc)
        ? 'wits'
        : 'nerve';
    requiresRoll = true;
  } else if (intentBucket === 'INSPECT_LISTEN') {
    intent = 'search';
    skill = 'wits';
    requiresRoll = true;
  }

  // Reject bandage/recover with 0 supplies
  if (intent === 'recover' && campaign.supplies <= 0) {
    return {
      rawInput: trimmed,
      normalizedAction: 'out of supplies',
      intent: 'recover',
      intentBucket,
      skill,
      defaultSkill: skill,
      requiresRoll: false,
      rejected: true,
      tacticalBlock:
        'OUT OF SUPPLIES (0 left) — You have no clean gauze or medkit charges left. Scavenge a room or loot fallen gear first.',
      isLoud: false,
      isStunt: false,
      usesAmmo: false,
      usesSupplies: true,
      modifiers: [],
      targetNumber: 0,
      oddsLabel: '',
      riskSummary: '',
    };
  }

  const resolvedTargetLoc =
    targetLoc ??
    (targetObj?.kind === 'exit' && targetObj.targetLocationId
      ? campaign.locations.find((l) => l.id === targetObj.targetLocationId)
      : undefined) ??
    (intent === 'move' && currentLoc.connections[0]
      ? campaign.locations.find((l) => l.id === currentLoc.connections[0])
      : undefined);

  const normalizedAction = buildNormalizedAction(
    intent,
    targetNpc,
    resolvedTargetLoc,
    usesAmmo,
    isStunt,
    isNaturalDialogue,
    intentBucket,
    targetObj
  );

  const verifiedExitForDirective =
    reality.verifiedExit ??
    (intent === 'move' && resolvedTargetLoc && currentLoc.connections.includes(resolvedTargetLoc.id)
      ? {
          loc: resolvedTargetLoc,
          status: currentLoc.exitStatus[resolvedTargetLoc.id] ?? 'CLEAR',
          requiresBreach: (currentLoc.exitStatus[resolvedTargetLoc.id] ?? 'CLEAR') !== 'CLEAR',
        }
      : undefined);

  if (!requiresRoll) {
    const freeDirective = compileEngineDirective({
      valid: true,
      actionType: intent,
      verifiedItemUsed: reality.verifiedItemUsed,
      targetNpc,
      verifiedExit: verifiedExitForDirective,
      skill,
      d100TargetChance: 100,
      modifiers: [],
      currentLoc,
      playerCover: campaign.playerCover ?? 'SOLID_COVER',
      hasLightSource: reality.hasLightSource,
      usesAmmo: false,
      usesSupplies: false,
      requiresRoll: false,
      isStunt: false,
      inventory: campaign.inventory,
    });

    return {
      rawInput: trimmed,
      normalizedAction,
      intent,
      intentBucket,
      skill,
      defaultSkill: skill,
      requiresRoll: false,
      rejected: false,
      targetNpcId: targetNpc?.id,
      targetLocationId: resolvedTargetLoc?.id,
      targetObjectId: targetObj?.id,
      targetObjectName: targetObj?.name,
      isLoud: false,
      isStunt: false,
      usesAmmo: false,
      usesSupplies: false,
      modifiers: [],
      targetNumber: 100,
      oddsLabel: isNaturalDialogue ? 'Natural Conversation (No Roll)' : 'Zero-Risk Action (No Roll)',
      riskSummary: isNaturalDialogue
        ? 'Direct question to a non-hostile figure — resolves with an in-character reply.'
        : 'Safe action from cover — resolves cleanly without dice or penalties.',
      isNaturalDialogue,
      stance,
      directive: freeDirective,
    };
  }

  const { modifiers, targetNumber, d100TargetChance, oddsLabel, mathBreakdown, flawTriggered } =
    computeOddsAndModifiers({
      campaign,
      skill,
      intent,
      rawInput: trimmed,
      isStunt,
      usesAmmo,
      targetNpc,
      targetObj,
      targetLoc: resolvedTargetLoc,
      currentLoc,
      stance,
      hasLightSource: reality.hasLightSource,
    });

  const exitBreachSummary =
    intent === 'move' && verifiedExitForDirective?.requiresBreach
      ? verifiedExitForDirective.status === 'LOCKED'
        ? `Locked exit to ${verifiedExitForDirective.loc.name} — unlock or force the latch to cross.`
        : verifiedExitForDirective.status === 'BLOCKED'
          ? `Blocked exit to ${verifiedExitForDirective.loc.name} — clear or breach the obstruction to pass.`
          : `Guarded exit to ${verifiedExitForDirective.loc.name} — slip past or push through the watch line.`
      : undefined;

  const riskSummary =
    campaign.combatState === 'DEATHS_DOOR'
      ? "DEATH'S DOOR — Failure here is fatal."
      : exitBreachSummary
        ? exitBreachSummary
        : stance === 'desperate'
          ? 'Desperate approach (+5%): loud, exposes cover, and carries harsher failure stakes.'
          : stance === 'careful'
            ? 'Careful approach (+10%): lower noise and steadier cover, at the cost of extra time pressure.'
            : intent === 'combat'
              ? 'High risk: hostiles will answer immediately and loud shots attract offscreen patrols.'
              : isStunt
                ? 'Reckless stunt: failure shifts the room and risks severe physical trauma.'
                : 'Failure shifts room conditions, advances clocks, or provokes nearby figures.';

  const directive = compileEngineDirective({
    valid: true,
    actionType: intent,
    verifiedItemUsed: reality.verifiedItemUsed,
    targetNpc,
    verifiedExit: verifiedExitForDirective,
    skill,
    d100TargetChance,
    modifiers,
    currentLoc,
    playerCover: campaign.playerCover ?? 'SOLID_COVER',
    hasLightSource: reality.hasLightSource,
    usesAmmo,
    usesSupplies,
    requiresRoll: true,
    isStunt,
    inventory: campaign.inventory,
  });

  return {
    rawInput: trimmed,
    normalizedAction:
      intent === 'move' && verifiedExitForDirective?.requiresBreach
        ? verifiedExitForDirective.status === 'LOCKED'
          ? `breach or unlock the locked exit toward ${verifiedExitForDirective.loc.name}`
          : verifiedExitForDirective.status === 'BLOCKED'
            ? `clear the blocked passage toward ${verifiedExitForDirective.loc.name}`
            : `slip past the guarded exit toward ${verifiedExitForDirective.loc.name}`
        : normalizedAction,
    intent,
    intentBucket,
    skill,
    defaultSkill: skill,
    requiresRoll: true,
    rejected: false,
    targetNpcId: targetNpc?.id,
    targetLocationId: resolvedTargetLoc?.id,
    targetObjectId: targetObj?.id,
    targetObjectName: targetObj?.name,
    isLoud,
    isStunt,
    usesAmmo,
    usesSupplies,
    flawTriggered,
    modifiers,
    targetNumber,
    oddsLabel,
    mathBreakdown,
    riskSummary,
    stance,
    directive,
  };
}

/**
 * 1-tap Skill Override inside the Interactive Dice Tray (kept for compatibility/tests).
 */
export function overridePlanSkill(
  plan: ParsedActionPlan,
  newSkill: SkillKey,
  campaign: CampaignState
): ParsedActionPlan {
  const currentLoc =
    campaign.locations.find((l) => l.id === campaign.currentLocationId) ?? campaign.locations[0];
  const targetNpc = plan.targetNpcId
    ? currentLoc.npcs.find((n) => n.id === plan.targetNpcId)
    : undefined;
  const targetObj = plan.targetObjectId
    ? (currentLoc.objects ?? []).find((o) => o.id === plan.targetObjectId)
    : undefined;
  const targetLoc = plan.targetLocationId
    ? campaign.locations.find((l) => l.id === plan.targetLocationId)
    : undefined;

  const { modifiers, targetNumber, d100TargetChance, oddsLabel, mathBreakdown, flawTriggered } =
    computeOddsAndModifiers({
      campaign,
      skill: newSkill,
      intent: plan.intent,
      rawInput: plan.rawInput,
      isStunt: plan.isStunt,
      usesAmmo: plan.usesAmmo,
      targetNpc,
      targetObj,
      targetLoc,
      currentLoc,
      stance: plan.stance ?? 'standard',
    });

  return {
    ...plan,
    skill: newSkill,
    modifiers,
    targetNumber,
    oddsLabel,
    mathBreakdown,
    flawTriggered,
    directive: plan.directive
      ? {
          ...plan.directive,
          skill: newSkill,
          modifiers,
          d100TargetChance,
        }
      : undefined,
  };
}
