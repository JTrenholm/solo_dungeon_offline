import type {
  ActionStance,
  CampaignState,
  LocationNode,
  LocationNpc,
  ModifierChip,
  ParsedActionPlan,
  ParsedIntentKind,
  SkillKey,
} from '../types/game';
import { getRelevantFlawModifier, getRelevantWoundModifiers, hasWound } from './traumaSystem';

const IMPOSSIBLE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(cast fireball|fireball|teleport|levitate|fly away|summon dragon|laser eyes|stop time|turn invisible|nuke the planet|respawn)\b/i,
    reason: 'That move breaks physical reality in this setting. Describe a grounded action using your gear, cover, or skills.',
  },
  {
    re: /\b(cheat code|god mode|give myself 999|infinite ammo|instantly win)\b/i,
    reason: 'No shortcuts or meta-commands—earn every inch inside the scene.',
  },
];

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

  // Match distinctive words (>= 4 chars)
  return neighbors.find((n) =>
    n.name
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.length >= 4 && lower.includes(w))
  );
}

function findTargetNpc(lower: string, currentLoc: LocationNode): LocationNpc | undefined {
  const present = currentLoc.npcs.filter((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE');
  if (present.length === 0) return undefined;

  const byName = present.find((n) =>
    n.name
      .toLowerCase()
      .split(/\s+/)
      .some((part) => part.length >= 3 && lower.includes(part))
  );
  if (byName) return byName;

  const byRole = present.find((n) =>
    n.role
      .toLowerCase()
      .split(/\s+/)
      .some((part) => part.length >= 4 && lower.includes(part))
  );
  if (byRole) return byRole;

  if (/(guard|sentry|patrol|soldier|redcoat|corsair|enforcer|gunman|warden)/.test(lower)) {
    return (
      present.find((n) => n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER') ??
      present[0]
    );
  }
  if (/(civilian|clerk|purser|scribe|printer|tech|bystander|surgeon|medic|informant|ally)/.test(lower)) {
    return present.find((n) => n.threatTag === 'UNARMED_CIVILIAN') ?? present[0];
  }
  return present[0];
}

function buildNormalizedAction(
  intent: ParsedIntentKind,
  targetNpc?: LocationNpc,
  targetLoc?: LocationNode,
  usesAmmo?: boolean,
  isStunt?: boolean,
  isNaturalDialogue?: boolean
): string {
  switch (intent) {
    case 'observe':
      return targetNpc
        ? `study ${targetNpc.name} and read the room from cover`
        : 'survey the room, sightlines, and exits from cover';
    case 'move':
      return targetLoc ? `move toward ${targetLoc.name}` : 'shift toward the nearest exit';
    case 'sabotage_lights':
      return 'kill the room lighting to plunge the space into darkness';
    case 'stealth':
      return targetNpc
        ? `slip past ${targetNpc.name} using cover and shadow`
        : 'move low behind cover out of sight';
    case 'search':
      return 'search the room and dropped gear for physical leads';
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
      return 'bypass locks, wiring, or mechanical rigging';
    case 'recover':
      return 'bandage wounds and stabilize breathing behind cover';
    default:
      return isStunt
        ? 'attempt a flashy acrobatic stunt across the open floor'
        : 'improvise a tactical move in the room';
  }
}

export function computeOddsAndModifiers(params: {
  campaign: CampaignState;
  skill: SkillKey;
  intent: ParsedIntentKind;
  rawInput: string;
  isStunt: boolean;
  usesAmmo: boolean;
  targetNpc?: LocationNpc;
  currentLoc: LocationNode;
  stance?: ActionStance;
}): {
  modifiers: ModifierChip[];
  targetNumber: number;
  oddsLabel: string;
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
    currentLoc,
    stance = 'standard',
  } = params;
  const { ruleset, character, wounds, ammo } = campaign;
  const skillVal = character.skills[skill];
  const modifiers: ModifierChip[] = [];

  const isD100 = ruleset.diceSystem === 'd100';
  const is2d6 = ruleset.diceSystem === '2d6';

  // 1. Base skill chip
  if (isD100) {
    const basePct = 25 + skillVal * 11; // 36%..80%
    modifiers.push({ label: `${skill.toUpperCase()} ${skillVal}`, value: basePct, kind: 'neutral' });
  } else if (is2d6) {
    const baseMod = Math.floor((skillVal - 1) * 0.75); // 0..3
    modifiers.push({ label: `${skill.toUpperCase()} ${skillVal}`, value: baseMod, kind: baseMod > 0 ? 'positive' : 'neutral' });
  } else {
    modifiers.push({ label: `${skill.toUpperCase()} ${skillVal}`, value: skillVal, kind: 'positive' });
  }

  // 2. Ruleset lethality adjustment
  if (ruleset.lethality === 'forgiving') {
    modifiers.push({
      label: 'Forgiving Odds',
      value: isD100 ? 10 : 1,
      kind: 'positive',
    });
  } else if (ruleset.lethality === 'brutal') {
    modifiers.push({
      label: 'Brutal Ruleset',
      value: isD100 ? -5 : -1,
      kind: 'negative',
    });
  }

  // 3. Reckless stunt penalty: strict under Gritty Realism, moderate under Survival Horror & Pulp/Heroic
  if (isStunt) {
    const harsh =
      /\b(triple backflip|double backflip|backflip|frontflip|somersault|cartwheel|handspring|mid-air|blindfold|two guns|through glass|off the roof|acrobatic|jump over)\b/.test(
        rawInput.toLowerCase()
      );
    if (ruleset.stuntStrictness === 'strict') {
      modifiers.push({
        label: harsh ? 'Reckless Stunt (Strict)' : 'High-Risk Stunt',
        value: isD100 ? (harsh ? -40 : -30) : is2d6 ? -3 : -5,
        kind: 'negative',
      });
    } else if (ruleset.stuntStrictness === 'grounded') {
      modifiers.push({
        label: harsh ? 'Reckless Stunt' : 'Risky Stunt',
        value: isD100 ? (harsh ? -25 : -15) : is2d6 ? -2 : -3,
        kind: 'negative',
      });
    } else {
      modifiers.push({
        label: harsh ? 'Flashy Stunt Penalty' : 'Risky Stunt',
        value: isD100 ? (harsh ? -15 : -10) : is2d6 ? -1 : -2,
        kind: 'negative',
      });
    }
  }

  // 4. Active Flaw (ONLY when physically relevant!)
  const flawChip = getRelevantFlawModifier(
    character.flaw,
    skill,
    intent,
    rawInput,
    ruleset.diceSystem
  );
  if (flawChip) modifiers.push(flawChip);

  // 5. Concrete Wounds (ONLY when physically relevant!)
  const woundChips = getRelevantWoundModifiers(wounds, skill, intent, ruleset.diceSystem);
  modifiers.push(...woundChips);

  // 6. Room lighting & cover physics
  if (intent === 'stealth' && (currentLoc.lightingLevel === 'dark' || currentLoc.lightingLevel === 'dim')) {
    modifiers.push({
      label: 'Low Light Cover',
      value: isD100 ? 10 : 1,
      kind: 'positive',
    });
  }
  if ((intent === 'search' || intent === 'combat') && currentLoc.lightingLevel === 'dark') {
    modifiers.push({
      label: 'Pitch Dark',
      value: isD100 ? -10 : -1,
      kind: 'negative',
    });
  }

  // 7. Out-of-ammo penalty if attempting a firearm shot with 0 rounds
  if (usesAmmo && ammo <= 0) {
    modifiers.push({
      label: 'Empty Magazine',
      value: isD100 ? -25 : -2,
      kind: 'negative',
    });
  }

  // 8. Opponent threat realism (unarmed civilians don't resist like armored enforcers)
  if (targetNpc && (intent === 'combat' || intent === 'kidnap' || intent === 'rob' || intent === 'betray')) {
    if (targetNpc.threatTag === 'HEAVY_ENFORCER') {
      modifiers.push({
        label: 'Heavy Armor',
        value: isD100 ? -15 : -2,
        kind: 'negative',
      });
    } else if (targetNpc.threatTag === 'UNARMED_CIVILIAN') {
      modifiers.push({
        label: 'Unarmed Target',
        value: isD100 ? 15 : 1,
        kind: 'positive',
      });
    }
  }

  // 9. Action Stance (Careful · Standard · Desperate)
  if (stance === 'careful') {
    const carefulBonus =
      intent === 'stealth' || intent === 'search' || intent === 'craft' || intent === 'recover';
    modifiers.push({
      label: 'Careful Approach',
      value: carefulBonus ? (isD100 ? 8 : 1) : isD100 ? -5 : 0,
      kind: carefulBonus ? 'positive' : 'neutral',
    });
  } else if (stance === 'desperate') {
    modifiers.push({
      label: 'Desperate Push (High Risk)',
      value: isD100 ? 15 : is2d6 ? 1 : 2,
      kind: 'positive',
    });
  }

  // 10. Death's Door Last Stand pressure
  if (campaign.combatState === 'DEATHS_DOOR') {
    modifiers.push({
      label: "Death's Door",
      value: isD100 ? -10 : -1,
      kind: 'negative',
    });
  }

  if (isD100) {
    const rawTarget = modifiers.reduce((sum, m) => sum + m.value, 0);
    const targetNumber = Math.max(5, Math.min(92, rawTarget));
    return {
      modifiers,
      targetNumber,
      oddsLabel: `Roll <= ${targetNumber}% on 2d10 (d100)`,
      flawTriggered: flawChip ? character.flaw.name : undefined,
    };
  }

  if (is2d6) {
    const totalMod = modifiers.reduce((sum, m) => sum + m.value, 0);
    const sign = totalMod >= 0 ? `+${totalMod}` : `${totalMod}`;
    return {
      modifiers,
      targetNumber: 10,
      oddsLabel: `2d6 ${sign} (10+ Clean · 7–9 Mixed)`,
      flawTriggered: flawChip ? character.flaw.name : undefined,
    };
  }

  const totalMod = modifiers.reduce((sum, m) => sum + m.value, 0);
  const dc = ruleset.lethality === 'brutal' ? 14 : ruleset.lethality === 'forgiving' ? 10 : 12;
  const sign = totalMod >= 0 ? `+${totalMod}` : `${totalMod}`;
  return {
    modifiers,
    targetNumber: dc,
    oddsLabel: `1d20 ${sign} vs DC ${dc}`,
    flawTriggered: flawChip ? character.flaw.name : undefined,
  };
}

/**
 * Step 1 of the 2-Step Intent Catcher:
 * Parses raw freeform typing into structured intent, rejects impossible moves or
 * combat-blocked casual resting/looting, detects zero-risk free actions, or builds
 * a full transparent Dice Tray plan with auto-selected Skill + Modifiers.
 */
export function parseFreeformAction(
  rawInput: string,
  campaign: CampaignState,
  explicitTargetLocationId?: string,
  stance: ActionStance = 'standard'
): ParsedActionPlan {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const currentLoc =
    campaign.locations.find((l) => l.id === campaign.currentLocationId) ?? campaign.locations[0];

  // 1. Reject impossible / genre-breaking moves cleanly
  for (const rule of IMPOSSIBLE_PATTERNS) {
    if (rule.re.test(trimmed)) {
      return {
        rawInput: trimmed,
        normalizedAction: 'invalid action',
        intent: 'general',
        skill: 'wits',
        defaultSkill: 'wits',
        requiresRoll: false,
        rejected: true,
        rejectionReason: rule.reason,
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
  }

  const targetLoc =
    (explicitTargetLocationId
      ? campaign.locations.find((l) => l.id === explicitTargetLocationId)
      : undefined) ?? findTargetLocation(lower, currentLoc, campaign.locations);
  const targetNpc = findTargetNpc(lower, currentLoc);

  const isStunt =
    /\b(triple backflip|double backflip|backflip|frontflip|somersault|cartwheel|handspring|flip|parkour|vault|swing across|dive through|leap over|jump over|jump across|slide under|sprint across|drop from|acrobatic|blindfold|two guns)\b/.test(
      lower
    );
  const usesAmmo =
    /(shoot|fire|pistol|rifle|carbine|shotgun|musket|pull the trigger|gun down|blast|snipe|round)/.test(
      lower
    );
  const isLoud =
    usesAmmo ||
    isStunt ||
    /(smash|kick down|kick open|break down|shout|yell|scream|explod|charge|brawl|break open|shatter)/.test(lower);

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

  // 3. Classify structured intent & default Universal Skill
  let intent: ParsedIntentKind = 'general';
  let skill: SkillKey = 'wits';
  let requiresRoll = true;
  let usesSupplies = false;

  const isAggressiveOrActive =
    isStunt ||
    /(attack|shoot|fire|stab|strike|hit|kick|smash|steal|rob|pickpocket|grab|sneak past|slip past|pick lock|pry|break|force|tackle|choke|kill|betray|kidnap|tie up|jump|leap|vault|sprint|climb|dodge|somersault|cartwheel|backflip|flip)/.test(
      lower
    );

  const isPureObservation =
    !isAggressiveOrActive &&
    (/^(look around|look|watch|observe|study|listen|check exits|check the exits|check doors|survey|scan|peek|size up|scope|take stock|wait and watch|keep watching|check surroundings|check gear|check wounds|status|who is here|what are they doing|see what)\b/.test(
      lower
    ) ||
      /(look around|watch them|watch the|study the|observe the|listen closely|listen in|listen at the door|check exits|check the exits|check the room|size them up|peek around|from cover)/.test(
        lower
      ));

  const isCoerciveParley =
    /(bluff|lie|deceive|trick|intimidate|threaten|bribe|blackmail|extort|coerce|demand|forged|fake pass|show pass|distract|order them|make them|convince .* (leave|drop|surrender|hand over|open|unlock)|recruit|ally)/.test(
      lower
    );

  const isNaturalConversation =
    !isAggressiveOrActive &&
    !isCoerciveParley &&
    (trimmed.includes('?') ||
      /\b(ask|talk to|speak to|speak with|greet|question|whisper to|say to|tell|chat|inquire|who are you|what happened|where is|what do you know|how do i get)\b/.test(
        lower
      ));

  const isLightSabotage =
    /(kick|smash|shoot|cut|kill|extinguish|douse|break|knock over).*(lantern|lamp|light|bulb|torch|fuse|power)/.test(
      lower
    ) || /(kill the lights|cut the power|douse the lantern)/.test(lower);

  const isKidnap = /(kidnap|tie up|bind|restrain|gag|hostage|chloroform|drag .* captive)/.test(lower);
  const isBetray = /(betray|stab .* back|double.?cross|sell out|shoot .* ally)/.test(lower);
  const isRob = /(rob|pickpocket|mug|steal from|strip .* gear|take .* gun|take .* keys|loot|grab .* loot|collect)/.test(
    lower
  );
  const isCombat =
    usesAmmo ||
    /(attack|strike|hit|fight|tackle|grapple|shove|punch|stab|slash|choke|club|kill|execute|finish off|ambush|disarm)/.test(
      lower
    );
  const isMove =
    Boolean(explicitTargetLocationId) ||
    Boolean(targetLoc) ||
    /^(go|move|head|walk|slip|travel|enter|retreat|flee|exit|leave|run to)\b/.test(lower);
  const isSearch =
    /(search|inspect|examine|investigate|rummage|check bag|surgeon.?s bag|clue|lead|body|corpse|pockets|desk|wall safe|the safe|spot|analyze|decipher|read the)/.test(
      lower
    );
  const isStealth =
    !isStunt &&
    /\b(sneak|hide|crouch|creep|slip past|stealth|shadow|blend in)\b/.test(lower);
  const isAcrobaticOrAgility =
    isStunt ||
    /\b(backflip|frontflip|somersault|cartwheel|handspring|flip|parkour|jump|leap|vault|sprint|climb|dodge|duck|roll|tumble|dash|evade)\b/.test(
      lower
    );
  const isForceOrBrawn =
    /\b(force open|kick open|kick down|break down|break open|shoulder|heave|lift|drag|smash|wrench open|rip open|push aside|hold the door|brace the door|muscle)\b/.test(
      lower
    );
  const isEndureOrGrit =
    /\b(endure|brace|hold breath|hold my breath|push through|resist|withstand|tough out|shrug off|steady myself|keep standing|ignore the pain|grit my teeth|power through)\b/.test(
      lower
    );
  const isParley =
    isCoerciveParley ||
    isNaturalConversation ||
    /(talk|ask|bluff|lie|convince|threaten|bribe|negotiate|calm|distract|parley|speak|forged pass|show pass|intimidate|ally|recruit|persuade)/.test(
      lower
    );
  const isCraft =
    /(lock|hack|wire|rig|repair|pick|jam|tinker|craft|trap|bypass|cut|weld|unlock|barricade|pry)/.test(
      lower
    );
  const isRecover =
    /(bandage|patch|heal|stitch|tend|treat|tourniquet|medkit|stop the bleeding|rest|stabilize|splint)/.test(
      lower
    );

  let isNaturalDialogue = false;
  const exposedInCombat = inActiveCombat && (campaign.playerCover ?? 'SOLID_COVER') === 'EXPOSED';
  const canSpeakFreely =
    isNaturalConversation &&
    !isCoerciveParley &&
    !inActiveCombat &&
    Boolean(targetNpc) &&
    (targetNpc!.status === 'ACTIVE' || targetNpc!.status === 'CAPTIVE') &&
    targetNpc!.disposition !== 'hostile';

  if (isPureObservation) {
    intent = 'observe';
    skill = 'wits';
    // Free observation from cover or outside active gunfire — NEVER costs a roll!
    requiresRoll = exposedInCombat;
  } else if (isLightSabotage) {
    intent = 'sabotage_lights';
    skill = usesAmmo ? 'agility' : /(cut|wire|fuse)/.test(lower) ? 'craft' : 'agility';
    requiresRoll = true;
  } else if (isBetray) {
    intent = 'betray';
    skill = 'nerve';
    requiresRoll = true;
  } else if (isKidnap) {
    intent = 'kidnap';
    skill = 'brawn';
    requiresRoll = true;
  } else if (isCombat) {
    intent = 'combat';
    skill = usesAmmo || isStunt ? 'agility' : 'brawn';
    requiresRoll = true;
  } else if (canSpeakFreely) {
    // Asking a direct question to a non-hostile NPC resolves smoothly without a forced roll
    intent = 'parley';
    skill = 'nerve';
    isNaturalDialogue = true;
    requiresRoll = false;
  } else if (isRob) {
    intent = 'rob';
    skill = /(mug|rip|wrestle|force)/.test(lower) ? 'brawn' : 'agility';
    // Picking up already dropped loot in an empty/non-combat room is a zero-risk free action
    const hasUncollectedDrop = currentLoc.droppedLoot.some((d) => !d.collected);
    const activeThreat = currentLoc.npcs.some(
      (n) => n.status === 'ACTIVE' && (n.disposition === 'hostile' || n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    requiresRoll = !(hasUncollectedDrop && !inActiveCombat && !activeThreat && !targetNpc);
  } else if (isRecover) {
    intent = 'recover';
    skill = /(bandage|stitch|medkit|splint|tourniquet)/.test(lower) ? 'craft' : 'grit';
    usesSupplies = true;
    requiresRoll = true;
  } else if (isMove) {
    intent = 'move';
    skill = 'agility';
    const destId = targetLoc?.id ?? currentLoc.connections[0];
    const exitState = destId ? currentLoc.exitStatus[destId] ?? 'CLEAR' : 'CLEAR';
    const pinned = hasWound(campaign.wounds, 'PINNED');
    const hostileBlocking =
      inActiveCombat ||
      pinned ||
      isStunt ||
      exitState !== 'CLEAR' ||
      currentLoc.npcs.some(
        (n) =>
          n.status === 'ACTIVE' &&
          n.disposition === 'hostile' &&
          (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
      );
    // Moving through a genuinely CLEAR exit without active combat or blocking hostiles is a ZERO-RISK free action!
    requiresRoll = hostileBlocking;
  } else if (isStunt) {
    // Flashy acrobatic stunts ALWAYS route to AGILITY, NEVER WITS, and NEVER count as stealth!
    intent = 'general';
    skill = 'agility';
    requiresRoll = true;
  } else if (isForceOrBrawn) {
    intent = 'general';
    skill = 'brawn';
    requiresRoll = true;
  } else if (isEndureOrGrit) {
    intent = 'general';
    skill = 'grit';
    requiresRoll = true;
  } else if (isSearch) {
    intent = 'search';
    skill = 'wits';
    requiresRoll = true;
  } else if (isCraft) {
    intent = 'craft';
    skill = 'craft';
    requiresRoll = true;
  } else if (isParley) {
    intent = 'parley';
    skill = 'nerve';
    requiresRoll = true;
  } else if (isStealth) {
    intent = 'stealth';
    skill = 'agility';
    requiresRoll = true;
  } else if (isAcrobaticOrAgility) {
    intent = 'general';
    skill = 'agility';
    requiresRoll = true;
  } else {
    intent = 'general';
    skill = 'wits';
    requiresRoll = true;
  }

  // Reject bandage/recover with 0 supplies if trying to dress a bleeding wound cleanly
  if (intent === 'recover' && campaign.supplies <= 0) {
    return {
      rawInput: trimmed,
      normalizedAction: 'out of supplies',
      intent: 'recover',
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

  const normalizedAction = buildNormalizedAction(
    intent,
    targetNpc,
    targetLoc,
    usesAmmo,
    isStunt,
    isNaturalDialogue
  );

  if (!requiresRoll) {
    return {
      rawInput: trimmed,
      normalizedAction,
      intent,
      skill,
      defaultSkill: skill,
      requiresRoll: false,
      rejected: false,
      targetNpcId: targetNpc?.id,
      targetLocationId: targetLoc?.id ?? (intent === 'move' ? currentLoc.connections[0] : undefined),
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
    };
  }

  const { modifiers, targetNumber, oddsLabel, flawTriggered } = computeOddsAndModifiers({
    campaign,
    skill,
    intent,
    rawInput: trimmed,
    isStunt,
    usesAmmo,
    targetNpc,
    currentLoc,
    stance,
  });

  const riskSummary =
    campaign.combatState === 'DEATHS_DOOR'
      ? "DEATH'S DOOR — Failure here is fatal."
      : stance === 'desperate'
        ? 'Desperate push: better odds now, but failure exposes you and spikes threat sharply.'
        : stance === 'careful'
          ? 'Careful footing: keeps you tight behind cover and dampens fallout.'
          : intent === 'combat'
            ? 'High risk: hostiles will answer immediately and loud shots attract offscreen patrols.'
            : isStunt
              ? 'Reckless stunt: failure shifts the room and risks severe physical trauma.'
              : 'Failure shifts room conditions, advances clocks, or provokes nearby figures.';

  return {
    rawInput: trimmed,
    normalizedAction,
    intent,
    skill,
    defaultSkill: skill,
    requiresRoll: true,
    rejected: false,
    targetNpcId: targetNpc?.id,
    targetLocationId: targetLoc?.id ?? (intent === 'move' ? currentLoc.connections[0] : undefined),
    isLoud,
    isStunt,
    usesAmmo,
    usesSupplies,
    flawTriggered,
    modifiers,
    targetNumber,
    oddsLabel,
    riskSummary,
    stance,
  };
}

/**
 * 1-tap Skill Override inside the Interactive Dice Tray.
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

  const { modifiers, targetNumber, oddsLabel, flawTriggered } = computeOddsAndModifiers({
    campaign,
    skill: newSkill,
    intent: plan.intent,
    rawInput: plan.rawInput,
    isStunt: plan.isStunt,
    usesAmmo: plan.usesAmmo,
    targetNpc,
    currentLoc,
    stance: plan.stance ?? 'standard',
  });

  return {
    ...plan,
    skill: newSkill,
    modifiers,
    targetNumber,
    oddsLabel,
    flawTriggered,
  };
}
