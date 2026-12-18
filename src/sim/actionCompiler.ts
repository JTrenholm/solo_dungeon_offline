import { getWorldCartridge } from './cartridges';
import { parseAttemptFirewall } from './clauseFirewall';
import { advanceSimTicks } from './historySim';
import type { ActionPrimitive, EmbeddingEngineMode } from './semanticEmbedder';
import {
  classifyStimulus,
  type BrainSource,
  type StimulusClassification,
} from './stimulusBrain';
import type {
  BoundSlots,
  FeasibilityStatus,
  HistoryEvent,
  SimActor,
  SimAsset,
  SimNode,
  SimWorld,
  StimulusType,
} from './types';

export type SimSkill = 'Brawn' | 'Agility' | 'Grit' | 'Wits' | 'Craft' | 'Nerve';

export interface ActionRestraints {
  holdFire: boolean;
  stealthy: boolean;
  nonLethal: boolean;
  stayInRoom: boolean;
  strippedClauses: string[];
  cleanedInput: string;
}

export interface ContractModifier {
  label: string;
  delta: number;
}

export interface SuggestedPivot {
  label: string;
  stimulus: StimulusType;
  promptText: string;
}

export interface PreRollContract {
  primitive: ActionPrimitive;
  skill: SimSkill;
  baseChance: number;
  modifiers: ContractModifier[];
  finalChance: number;
  targetActorId: string | null;
  targetExitId: string | null;
  usedAssetId: string | null;
  hostile: boolean;
  affordanceChain: string[];
  successPreview: string;
  failForwardPreview: string;
  confidence: number;
  engineMode: EmbeddingEngineMode;
  restraints?: ActionRestraints;
  warning?: string | null;
  // Pass 1 Unified Stimulus Brain & Reality Engine additive fields
  stimulus?: StimulusType;
  slots?: BoundSlots;
  anonymizedSkeleton?: string;
  strippedOutcomeClause?: string | null;
  feasibility?: FeasibilityStatus;
  suggestedPivots?: SuggestedPivot[];
  brainSource?: BrainSource;
}

export interface TacticalAdvantage {
  label: string;
  delta: number;
  targetActorId: string | null;
}

export interface CompileActionOptions {
  tacticalAdvantage?: TacticalAdvantage | null;
  knownRumorIds?: string[];
  crewActorIds?: string[];
  playerVitality?: number;
  playerMaxVitality?: number;
  overridePrimitive?: ActionPrimitive | null;
  overrideStimulus?: StimulusType | null;
  overrideTargetActorId?: string | null;
  overrideTargetExitId?: string | null;
  overrideUsedAssetId?: string | null;
}

export type RollOutcomeTier =
  | 'CRITICAL_HIT'
  | 'CLEAN_HIT'
  | 'MIXED'
  | 'MISS'
  | 'CRITICAL_FAIL';

export type NpcReactionOutcome = 'CONVINCED' | 'SKEPTICAL' | 'BACKFIRE' | null;

export interface ExecuteContractResult {
  world: SimWorld;
  nextPlayerNodeId: string;
  roll: number;
  finalChance: number;
  tier: RollOutcomeTier;
  succeeded: boolean;
  playerMutations: string[];
  offscreenEvent: HistoryEvent | null;
  tacticalAdvantageGranted: TacticalAdvantage | null;
  acquiredAsset: SimAsset | null;
  // Pass 1 additive economy / NPC / reality metadata
  npcReaction?: NpcReactionOutcome;
  lootedCredits?: number;
  fencedAssetId?: string | null;
  presentActorsCount?: number;
}

const ARMED_STRIKE_VERBS_REGEX =
  /\b(?:shoot|fire|gun|blast|stab|slash|blade|knife|rifle|pistol|carbine|execute)\b/i;

const FENCE_VERBS_REGEX = /\b(?:fence|sell|hawk|pawn|offload)\b/i;
const SKIM_VERBS_REGEX = /\b(?:skim|siphon|pilfer|steal\s+credits|raid\s+the\s+till|crack\s+the\s+safe)\b/i;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function deepCloneWorldForAction(world: SimWorld): SimWorld {
  return {
    ...world,
    nodes: world.nodes.map((n) => ({
      ...n,
      connections: [...n.connections],
      tags: [...n.tags],
    })),
    factions: world.factions.map((f) => ({
      ...f,
      relations: { ...f.relations },
    })),
    actors: world.actors.map((a) => ({
      ...a,
      drives: { ...a.drives },
      tags: [...a.tags],
      secrets: [...(a.secrets ?? (a.secret ? [a.secret] : []))],
      grudges: { ...a.grudges },
      activePlan: [...a.activePlan],
      bribedByFactionIds: a.bribedByFactionIds ? [...a.bribedByFactionIds] : [],
      profile: a.profile ? { ...a.profile } : undefined,
    })),
    assets: world.assets.map((as) => ({
      ...as,
      tags: [...as.tags],
      trackerEffect: as.trackerEffect ? { ...as.trackerEffect } : undefined,
    })),
    clocks: world.clocks.map((c) => ({ ...c })),
    history: world.history.map((h) => ({
      ...h,
      actorIds: [...h.actorIds],
      factionIds: [...h.factionIds],
      witnessIds: [...h.witnessIds],
    })),
    rumors: world.rumors.map((r) => ({
      ...r,
      knownByActorIds: [...r.knownByActorIds],
    })),
  };
}

export function mapStimulusToPrimitive(stimulus: StimulusType): ActionPrimitive {
  switch (stimulus) {
    case 'STRIKE':
      return 'FORCE_COMBAT';
    case 'DELIVER_CLAIM':
    case 'OFFER_DEAL':
      return 'SOCIAL_PERSUADE';
    case 'COERCE':
      return 'LEVERAGE_BLACKMAIL';
    case 'STEALTH_POSITION':
      return 'STEALTH_SETUP';
    case 'INSPECT':
      return 'INVESTIGATE_INTEL';
    case 'MANIPULATE_ENV':
      return 'SABOTAGE_ENVIRONMENT';
    case 'TRANSFER_ITEM':
      return 'MANIPULATE_ASSET';
    case 'TRAVERSE':
      return 'MOVE_TRAVERSE';
    case 'RECOVER_PREP':
      return 'IMPROVISE_TACTICAL';
  }
}

export function mapPrimitiveToStimulus(primitive: ActionPrimitive): StimulusType {
  switch (primitive) {
    case 'FORCE_COMBAT':
      return 'STRIKE';
    case 'SOCIAL_PERSUADE':
      return 'OFFER_DEAL';
    case 'LEVERAGE_BLACKMAIL':
      return 'COERCE';
    case 'STEALTH_SETUP':
      return 'STEALTH_POSITION';
    case 'INVESTIGATE_INTEL':
      return 'INSPECT';
    case 'SABOTAGE_ENVIRONMENT':
      return 'MANIPULATE_ENV';
    case 'MANIPULATE_ASSET':
      return 'TRANSFER_ITEM';
    case 'MOVE_TRAVERSE':
      return 'TRAVERSE';
    case 'IMPROVISE_TACTICAL':
      return 'RECOVER_PREP';
  }
}

/**
 * Preserved backward-compatible export for restraint extraction.
 */
export function extractRestraints(rawInput: string): ActionRestraints {
  let working = rawInput.trim();
  const strippedClauses: string[] = [];

  let holdFire = false;
  let stealthy = false;
  let nonLethal = false;
  let stayInRoom = false;

  const stripPatterns: Array<{
    regex: RegExp;
    onMatch: () => void;
    removeText: boolean;
  }> = [
    {
      regex:
        /\b(?:without\s+(?:actually\s+)?(?:firing|shooting|attacking|striking|pulling\s+the\s+trigger|opening\s+fire)|not\s+(?:yet\s+)?(?:firing|shooting|attacking|opening\s+fire)|(?:do\s+not|don'?t)\s+(?:fire|shoot|attack|open\s+fire|pull\s+the\s+trigger)|hold(?:ing)?\s+(?:my\s+)?fire|no\s+shots?\s+fired)\b/gi,
      onMatch: () => {
        holdFire = true;
      },
      removeText: true,
    },
    {
      regex:
        /\b(?:just\s+(?:watching|tracking|observing|aiming|waiting|keeping\s+an\s+eye\s+on)|only\s+(?:watching|tracking|observing|aiming))\b/gi,
      onMatch: () => {
        holdFire = true;
        stealthy = true;
      },
      removeText: false,
    },
    {
      regex:
        /\b(?:without\s+killing|(?:do\s+not|don'?t)\s+kill|not\s+killing|no\s+killing|non[\s-]?lethal(?:ly)?|keep(?:ing)?\s+(?:them|him|her)\s+alive|take\s+(?:them|him|her)\s+alive)\b/gi,
      onMatch: () => {
        nonLethal = true;
      },
      removeText: true,
    },
    {
      regex:
        /\b(?:stay(?:ing)?\s+(?:right\s+)?here|remain(?:ing)?\s+here|stay(?:ing)?\s+put|(?:do\s+not|don'?t)\s+(?:move|leave)|without\s+leaving|hold(?:ing)?\s+position|stay(?:ing)?\s+in\s+(?:this\s+room|the\s+room|cover))\b/gi,
      onMatch: () => {
        stayInRoom = true;
      },
      removeText: true,
    },
    {
      regex:
        /\b(?:quietly|silently|stealthily|from\s+(?:dark\s+)?cover|behind\s+cover|in\s+(?:the\s+)?shadows|from\s+the\s+shadows|without\s+(?:being\s+seen|alerting\s+(?:anyone|them|him|her))|(?:do\s+not|don'?t)\s+alert\s+(?:anyone|them|him|her)|unseen|unnoticed)\b/gi,
      onMatch: () => {
        stealthy = true;
      },
      removeText: false,
    },
  ];

  for (const rule of stripPatterns) {
    working = working.replace(rule.regex, (match) => {
      rule.onMatch();
      strippedClauses.push(match.trim());
      return rule.removeText ? ' ' : match;
    });
  }

  const cleanedInput = working.replace(/\s+/g, ' ').trim();
  return {
    holdFire,
    stealthy,
    nonLethal,
    stayInRoom,
    strippedClauses,
    cleanedInput: cleanedInput.length > 0 ? cleanedInput : rawInput.trim(),
  };
}

function normalizeTextForMatch(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystackNorm: string, needleNorm: string): boolean {
  if (!needleNorm || needleNorm.length < 2) return false;
  const rx = new RegExp(`\\b${escapeRegExp(needleNorm)}\\b`, 'i');
  return rx.test(haystackNorm);
}

function isClueMatchingActor(asset: SimAsset, actor: SimActor): boolean {
  if (asset.subjectActorId && asset.subjectActorId === actor.id) return true;
  if (asset.originEventId === null && !asset.tags.includes('leverage')) return false;
  const normName = normalizeTextForMatch(asset.name);
  const fullActor = normalizeTextForMatch(actor.name);
  const firstName = fullActor.split(' ')[0];
  return (
    containsWholePhrase(normName, fullActor) ||
    (firstName.length >= 3 && containsWholePhrase(normName, firstName))
  );
}

function hasKnownRumorImplicatingActor(
  world: SimWorld,
  actor: SimActor,
  knownRumorIds: string[] = []
): boolean {
  if (knownRumorIds.length === 0) return false;
  const knownSet = new Set(knownRumorIds);
  const fullNorm = normalizeTextForMatch(actor.name);
  const firstNorm = fullNorm.split(' ')[0];
  const eventById = new Map(world.history.map((h) => [h.id, h]));

  for (const r of world.rumors) {
    if (!knownSet.has(r.id)) continue;
    const rNorm = normalizeTextForMatch(r.text);
    if (
      containsWholePhrase(rNorm, fullNorm) ||
      (firstNorm.length >= 3 && containsWholePhrase(rNorm, firstNorm))
    ) {
      return true;
    }
    const ev = eventById.get(r.eventId);
    if (
      ev &&
      ev.actorIds.includes(actor.id) &&
      ['BRIBE', 'BETRAYAL', 'MUTINY_PLOT', 'ASSASSINATION', 'HEIST'].includes(ev.type)
    ) {
      return true;
    }
  }
  return false;
}

function chooseSkillForStimulus(
  stimulus: StimulusType,
  restraints: BoundSlots['restraints'],
  usedAsset: SimAsset | null
): SimSkill {
  switch (stimulus) {
    case 'COERCE':
    case 'DELIVER_CLAIM':
    case 'OFFER_DEAL':
      return 'Nerve';
    case 'MANIPULATE_ENV':
      return 'Craft';
    case 'STRIKE':
      if (restraints.stealthy || usedAsset?.name.toLowerCase().includes('carbine') || usedAsset?.name.toLowerCase().includes('pistol')) {
        return 'Agility';
      }
      return 'Brawn';
    case 'STEALTH_POSITION':
    case 'TRAVERSE':
      return 'Agility';
    case 'INSPECT':
      return 'Wits';
    case 'TRANSFER_ITEM':
      return restraints.stealthy ? 'Agility' : 'Craft';
    case 'RECOVER_PREP':
      return 'Grit';
  }
}

function buildSafeNoTargetPivots(currentNode: SimNode): SuggestedPivot[] {
  return [
    {
      label: `Inspect ${currentNode.name}`,
      stimulus: 'INSPECT',
      promptText: `Search ${currentNode.name} for local leads and patrol blind spots`,
    },
    {
      label: 'Draw Patrols (Env)',
      stimulus: 'MANIPULATE_ENV',
      promptText: `Trigger a noisy distraction in ${currentNode.name} to draw patrols`,
    },
  ];
}

const OOD_EMOTE_BLOCKLIST_REGEX =
  /\b(?:backflip(?:ping|s)?|danc(?:e|ing|es)|star(?:e|ing|es)|summon(?:ing|s)?|dragon|wizard|fireball|teleport(?:ing|s)?|asdfghjkl)\b/i;

const ENTITY_FALLBACK_STOP_WORDS = new Set([
  'i',
  'a',
  'an',
  'the',
  'to',
  'of',
  'on',
  'in',
  'at',
  'is',
  'are',
  'for',
  'with',
  'my',
  'your',
  'his',
  'her',
  'their',
  'it',
  'that',
  'this',
  'and',
  'or',
  'but',
  'by',
  'just',
]);

function hasPlausibleNonOodVerb(skeleton: string): boolean {
  const words = skeleton
    .replace(/\[(SELF|TARGET|SUBJECT|EXIT|ASSET|ROOM|FACTION)\]/gi, ' ')
    .replace(/[^a-z\s]/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !ENTITY_FALLBACK_STOP_WORDS.has(w));
  return words.some((w) => /[aeiouy]/.test(w));
}

function compileCoreContract(
  rawInput: string,
  world: SimWorld,
  playerNodeId: string,
  playerInventory: SimAsset[],
  options: CompileActionOptions,
  miniLmStimulusVec?: Partial<Record<StimulusType, number>> | null,
  engineModeOverride?: EmbeddingEngineMode
): PreRollContract {
  const currentNode =
    world.nodes.find((n) => n.id === playerNodeId) ?? world.nodes[0];
  const localActors = world.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
  );
  const connectedExits = currentNode.connections
    .map((cid) => world.nodes.find((n) => n.id === cid))
    .filter((n): n is SimNode => Boolean(n));

  // LAYER 1: Attempt-Only Clause & Role Firewall
  const firewall = parseAttemptFirewall(rawInput, world, currentNode.id, playerInventory);
  const legacyRestraints = extractRestraints(firewall.attemptClause);

  // LAYER 2: Trainable Stimulus Brain (< 1 ms)
  const classification: StimulusClassification = classifyStimulus(
    firewall.anonymizedSkeleton,
    firewall.syntaxFeatures,
    miniLmStimulusVec
  );

  let stimulus: StimulusType =
    options.overrideStimulus ??
    (options.overridePrimitive
      ? mapPrimitiveToStimulus(options.overridePrimitive)
      : classification.stimulus);

  // Restraint hard safety locks when not explicitly overridden
  if (!options.overrideStimulus && !options.overridePrimitive) {
    if (stimulus === 'STRIKE' && firewall.slots.restraints.holdFire) {
      stimulus = 'STEALTH_POSITION';
    }
    if (
      stimulus === 'TRAVERSE' &&
      (firewall.slots.restraints.stayInRoom || !firewall.slots.exitId)
    ) {
      stimulus = firewall.slots.restraints.stealthy ? 'STEALTH_POSITION' : 'INSPECT';
    }
  }

  let primitive: ActionPrimitive =
    options.overridePrimitive ?? mapStimulusToPrimitive(stimulus);

  // Resolve targetActorId (STRICT room presence ONLY)
  let targetActor: SimActor | null = null;
  if (options.overrideTargetActorId !== undefined) {
    targetActor = options.overrideTargetActorId
      ? localActors.find((a) => a.id === options.overrideTargetActorId) ?? null
      : null;
  } else if (firewall.slots.targetKind !== 'SELF') {
    targetActor = firewall.slots.targetActorId
      ? localActors.find((a) => a.id === firewall.slots.targetActorId) ?? null
      : null;
  }

  const subjectActor: SimActor | null = firewall.slots.subjectActorId
    ? world.actors.find((a) => a.id === firewall.slots.subjectActorId) ?? null
    : null;

  // Resolve connected exit
  const firewallBoundExit: SimNode | null = firewall.slots.exitId
    ? connectedExits.find((e) => e.id === firewall.slots.exitId) ?? null
    : null;
  let targetExit: SimNode | null =
    options.overrideTargetExitId !== undefined
      ? options.overrideTargetExitId
        ? connectedExits.find((e) => e.id === options.overrideTargetExitId) ?? null
        : null
      : firewallBoundExit;

  if (stimulus === 'TRAVERSE' && !targetExit && connectedExits.length > 0) {
    targetExit = connectedExits[0];
  }
  if (stimulus !== 'TRAVERSE' && options.overrideTargetExitId === undefined) {
    targetExit = null;
  }

  // Resolve asset & proof
  let usedAsset: SimAsset | null =
    options.overrideUsedAssetId !== undefined
      ? options.overrideUsedAssetId
        ? [...playerInventory, ...world.assets].find((a) => a.id === options.overrideUsedAssetId) ??
          null
        : null
      : firewall.slots.assetId
        ? [...playerInventory, ...world.assets].find((a) => a.id === firewall.slots.assetId) ??
          null
        : null;

  const proofSubject = subjectActor ?? targetActor;
  const clueForTarget: SimAsset | null = proofSubject
    ? playerInventory.find((as) => isClueMatchingActor(as, proofSubject)) ??
      world.assets.find(
        (as) =>
          as.locationId === currentNode.id &&
          as.ownerActorId === null &&
          isClueMatchingActor(as, proofSubject)
      ) ??
      null
    : null;

  const rumorProofForTarget = proofSubject
    ? hasKnownRumorImplicatingActor(world, proofSubject, options.knownRumorIds)
    : false;

  if (!usedAsset && clueForTarget && (stimulus === 'COERCE' || stimulus === 'DELIVER_CLAIM')) {
    usedAsset = clueForTarget;
  }

  // Update bound slots with any resolved override/clue
  const finalSlots: BoundSlots = {
    ...firewall.slots,
    targetKind:
      options.overrideTargetActorId && targetActor
        ? 'ACTOR'
        : firewall.slots.targetKind,
    targetActorId: targetActor?.id ?? null,
    exitId: targetExit?.id ?? null,
    assetId: usedAsset?.id ?? firewall.slots.assetId,
    proofAssetId: clueForTarget?.id ?? firewall.slots.proofAssetId,
  };

  // LAYER 3: WORLD PHYSICS TYPE-CHECKER
  const ACTOR_REQUIRED_STIMULI: StimulusType[] = [
    'STRIKE',
    'DELIVER_CLAIM',
    'COERCE',
    'OFFER_DEAL',
  ];

  let feasibility: FeasibilityStatus = 'VALID';
  let warning: string | null = null;
  let suggestedPivots: SuggestedPivot[] | undefined = undefined;
  const modifiers: ContractModifier[] = [];
  const affordanceChain: string[] = [];

  let skill = chooseSkillForStimulus(stimulus, finalSlots.restraints, usedAsset);
  let baseChance = 55;
  let finalChance = 55;
  let hostile = stimulus === 'STRIKE' || stimulus === 'MANIPULATE_ENV';
  let successPreview = '';
  let failForwardPreview = '';

  const actorLabel = targetActor ? targetActor.name : 'local opposition';
  const subjectLabel = subjectActor ? subjectActor.name : 'the rival';
  let exitLabel = targetExit ? targetExit.name : 'the next corridor';
  const assetLabel = usedAsset ? usedAsset.name : 'the target object';

  // Never false-block clear bound-entity actions unless the input is an explicit OOD/emote/gibberish
  let routedLowEvidenceEntity = false;
  if (
    !options.overrideStimulus &&
    !options.overridePrimitive &&
    classification.lowEvidence &&
    !OOD_EMOTE_BLOCKLIST_REGEX.test(firewall.attemptClause) &&
    hasPlausibleNonOodVerb(firewall.anonymizedSkeleton)
  ) {
    if (firewallBoundExit && !firewall.slots.restraints.stayInRoom) {
      stimulus = 'TRAVERSE';
      targetExit = firewallBoundExit;
      finalSlots.exitId = firewallBoundExit.id;
      exitLabel = firewallBoundExit.name;
      routedLowEvidenceEntity = true;
    } else if (usedAsset) {
      stimulus = 'TRANSFER_ITEM';
      routedLowEvidenceEntity = true;
    } else if (targetActor) {
      stimulus = 'DELIVER_CLAIM';
      routedLowEvidenceEntity = true;
    }
    if (routedLowEvidenceEntity) {
      primitive = mapStimulusToPrimitive(stimulus);
      skill = chooseSkillForStimulus(stimulus, finalSlots.restraints, usedAsset);
      hostile = false;
    }
  }

  // --- TYPE-CHECK 0: LOW-EVIDENCE / OOD / EMOTE ABSTENTION ---
  if (
    !options.overrideStimulus &&
    !options.overridePrimitive &&
    classification.lowEvidence &&
    !routedLowEvidenceEntity
  ) {
    feasibility = 'AMBIGUOUS_INTENT';
    hostile = false;
    stimulus = classification.stimulus;
    primitive = mapStimulusToPrimitive(stimulus);
    targetActor = null;
    targetExit = null;
    finalSlots.targetActorId = null;
    finalSlots.exitId = null;
    baseChance = 50;
    finalChance = 50;
    warning =
      'No clear world action detected. Pick an intent chip below, rephrase what you physically do, or log as a flavor beat.';
    suggestedPivots = buildSafeNoTargetPivots(currentNode);
    affordanceChain.push('Ambiguous / Emote / Out-of-Domain -> No High-Impact World Mutation');
    successPreview = `Pure flavor beat in ${currentNode.name} — zero security, credit, loot, or faction mutations.`;
    failForwardPreview = `No tactical consequence — pick an intent chip or rephrase to act on ${currentNode.name}.`;
  } else if (stimulus === 'STRIKE' && finalSlots.targetKind === 'SELF') {
    // --- TYPE-CHECK 1: SELF-TARGETED STRIKE ---
    feasibility = 'SELF_TARGETED';
    baseChance = 100;
    finalChance = 100;
    hostile = false;
    targetActor = null;
    warning = 'Self-targeted action — applies force to YOU, not an enemy. Zero loot/progress.';
    affordanceChain.push('Self-Targeted Force -> Direct Vitality Damage to Player');
    successPreview =
      'Applies lethal/severe self-inflicted trauma directly to you (-35 to -60 VIT). Zero enemies cleared, zero loot, zero security drop.';
    failForwardPreview =
      'Self-inflicted strike still wounds you heavily with zero tactical advantage.';
    suggestedPivots = [
      {
        label: `Inspect ${currentNode.name}`,
        stimulus: 'INSPECT',
        promptText: `Search ${currentNode.name} for leads and cover`,
      },
      {
        label: 'Recover & Brace',
        stimulus: 'RECOVER_PREP',
        promptText: 'Patch my wounds and steady my nerves',
      },
    ];
  } else if (
    ACTOR_REQUIRED_STIMULI.includes(stimulus) &&
    targetActor === null
  ) {
    // --- TYPE-CHECK 2: NO TARGET PRESENT (empty room OR named actor/role absent) ---
    feasibility = 'NO_TARGET_PRESENT';
    hostile = false;
    const namedOffRoomActor = firewall.slots.missingTargetLabel
      ? world.actors.find(
          (a) =>
            normalizeTextForMatch(a.name) ===
            normalizeTextForMatch(firewall.slots.missingTargetLabel!)
        )
      : null;

    if (namedOffRoomActor) {
      warning = `${namedOffRoomActor.name} is not in ${currentNode.name}`;
      // Backward-compatible reroute of legacy primitive to INVESTIGATE_INTEL when off-room named actor targeted
      if (!options.overridePrimitive) {
        primitive = 'INVESTIGATE_INTEL';
      }
    } else if (firewall.slots.missingTargetLabel) {
      warning = `No ${firewall.slots.missingTargetLabel} is present in ${currentNode.name}.`;
    } else {
      warning = `No valid target in ${currentNode.name}.`;
    }

    suggestedPivots = buildSafeNoTargetPivots(currentNode);
    affordanceChain.push(`No Live Target in ${currentNode.name} -> Pivot to Inspect or Env Action`);
    successPreview = namedOffRoomActor
      ? `Search ${currentNode.name} for local traces, sightings, or rumors pointing to ${namedOffRoomActor.name}'s whereabouts.`
      : `No living target is in ${currentNode.name} to receive ${stimulus.replace(/_/g, ' ')}. Choose a pivot or relocate first.`;
    failForwardPreview = `Wasting time calling out in an empty room draws suspicion—a pressure clock ticks +1 and nearby patrols take notice.`;
    finalChance = clamp(baseChance, 10, 95);
  } else {
    // --- NORMAL PHYSICS & AFFORDANCE MODIFIERS ---
    // Persistent tactical advantage from prior STEALTH_SETUP
    if (
      options.tacticalAdvantage &&
      stimulus !== 'STEALTH_POSITION' &&
      (!options.tacticalAdvantage.targetActorId ||
        options.tacticalAdvantage.targetActorId === targetActor?.id)
    ) {
      modifiers.push({
        label: options.tacticalAdvantage.label,
        delta: options.tacticalAdvantage.delta,
      });
      affordanceChain.push(
        `Setup Carryover -> ${options.tacticalAdvantage.label} (+${options.tacticalAdvantage.delta}%)`
      );
    }

    // --- TYPE-CHECK 3: PROOF-GATED COERCE / DELIVER_CLAIM ---
    if (stimulus === 'COERCE' && targetActor) {
      if (clueForTarget || rumorProofForTarget) {
        modifiers.push({ label: 'Verified Proof', delta: 25 });
        affordanceChain.push(
          clueForTarget
            ? `${clueForTarget.name} -> Verified Proof (Loyalty Flip / Surrender)`
            : `Verified Rumor Intel -> Incriminates ${targetActor.name}`
        );
      } else {
        feasibility = 'MISSING_PROOF';
        modifiers.push({ label: 'Empty Bluff (no proof)', delta: -20 });
        affordanceChain.push('No Verified Proof -> High-Risk Empty Bluff (-20%)');
      }
      if (currentNode.tags.includes('corruptible') || currentNode.tags.includes('leverage')) {
        modifiers.push({ label: 'Room Leverage Context', delta: 8 });
      }
    } else if (stimulus === 'DELIVER_CLAIM' && targetActor) {
      if (clueForTarget || rumorProofForTarget) {
        modifiers.push({ label: 'Verified Proof', delta: 25 });
        affordanceChain.push(
          `Verified Evidence -> Strengthens Claim to ${targetActor.name} about ${subjectLabel}`
        );
      } else {
        modifiers.push({ label: 'Unverified Claim', delta: -10 });
        affordanceChain.push(
          `Unverified Claim -> ${targetActor.name} weighs drives & grudges independently`
        );
      }
    } else if (stimulus === 'OFFER_DEAL' && targetActor) {
      if (clueForTarget || rumorProofForTarget) {
        modifiers.push({ label: 'Verified Proof', delta: 25 });
        affordanceChain.push('Verified Intel -> Strong Bargaining Position');
      } else if (targetActor.tags.includes('corruptible') || targetActor.secret !== null) {
        modifiers.push({ label: 'Corruptible Target', delta: 12 });
        affordanceChain.push('Corruptible Target -> Open to Deals');
      }
    }

    // --- TYPE-CHECK 4: UNARMED STRIKE WARNING ---
    const hasWeaponEquipped = playerInventory.some(
      (a) => a.kind === 'WEAPON' || a.tags.includes('lethal')
    );
    if (
      stimulus === 'STRIKE' &&
      ARMED_STRIKE_VERBS_REGEX.test(firewall.attemptClause) &&
      !hasWeaponEquipped
    ) {
      feasibility = 'UNARMED_WARNING';
      modifiers.push({ label: 'Unarmed / No Weapon', delta: -25 });
      warning = 'Unarmed warning: no weapon in inventory (-25% penalty).';
      affordanceChain.push('No Equipped Weapon -> Improvised Unarmed Strike (-25%)');
    }

    // Environmental sabotage physics
    if (
      stimulus === 'MANIPULATE_ENV' &&
      (currentNode.tags.includes('ventable') || currentNode.tags.includes('pressurized'))
    ) {
      modifiers.push({ label: 'Ventable / Pressurized Hull', delta: 15 });
      affordanceChain.push('Pressurized Hull -> Decompression Vent Hazard');
    }
    if (
      stimulus === 'MANIPULATE_ENV' &&
      (currentNode.tags.includes('flammable') || currentNode.tags.includes('conductive'))
    ) {
      const label = currentNode.tags.includes('flammable')
        ? 'Flammable Hazard Synergy'
        : 'Conductive Relay Overload';
      modifiers.push({ label, delta: 15 });
      affordanceChain.push(
        currentNode.tags.includes('flammable')
          ? 'Flammable Fuel/Dust -> Ignition Flash'
          : 'Conductive Relays -> Deck Power Blackout'
      );
    } else if (stimulus === 'MANIPULATE_ENV' && currentNode.tags.includes('sealed')) {
      modifiers.push({ label: 'Sealed Bulkhead Controls', delta: 10 });
      affordanceChain.push('Sealed Bulkhead -> Lockout Override');
    }

    // Dark cover + stealth setup physics
    if (
      currentNode.tags.includes('dark') &&
      (stimulus === 'STEALTH_POSITION' ||
        finalSlots.restraints.stealthy ||
        stimulus === 'TRANSFER_ITEM')
    ) {
      modifiers.push({ label: 'Dark Cover', delta: 10 });
      affordanceChain.push('Dark Room -> Concealed Approach');
    }
    if (stimulus === 'STEALTH_POSITION') {
      affordanceChain.push('Silent Setup -> Grants Persistent Aim Lock (+15%)');
      if (finalSlots.restraints.holdFire) {
        modifiers.push({ label: 'Disciplined Hold-Fire', delta: 8 });
      }
    }

    // Asset synergies
    if (usedAsset) {
      if (stimulus === 'STRIKE' && (usedAsset.tags.includes('lethal') || usedAsset.kind === 'WEAPON')) {
        modifiers.push({ label: `Lethal Gear (${usedAsset.name})`, delta: 12 });
        affordanceChain.push(`${usedAsset.name} -> Lethal Force Multiplier`);
      } else if (
        (stimulus === 'MANIPULATE_ENV' || stimulus === 'TRANSFER_ITEM') &&
        (usedAsset.tags.includes('flammable') ||
          usedAsset.tags.includes('conductive') ||
          usedAsset.tags.includes('sealed') ||
          usedAsset.kind === 'KEY')
      ) {
        modifiers.push({ label: 'Matched Tool/Key', delta: 12 });
        affordanceChain.push(`${usedAsset.name} -> Bypass / Sabotage Catalyst`);
      } else if (
        usedAsset.kind === 'DISGUISE' &&
        (stimulus === 'STEALTH_POSITION' ||
          stimulus === 'OFFER_DEAL' ||
          stimulus === 'DELIVER_CLAIM')
      ) {
        modifiers.push({ label: `Disguise Cover (${usedAsset.name})`, delta: 12 });
        affordanceChain.push(`${usedAsset.name} -> Blends Past Local Scrutiny (+12%)`);
      } else if (
        usedAsset.kind === 'ARCANA' &&
        (stimulus === 'MANIPULATE_ENV' || stimulus === 'INSPECT' || stimulus === 'STRIKE')
      ) {
        modifiers.push({ label: `Arcane Catalyst (${usedAsset.name})`, delta: 12 });
        affordanceChain.push(`${usedAsset.name} -> Channeled Aether/Arcane Surge (+12%)`);
      } else if (
        usedAsset.kind === 'CONSUMABLE' &&
        (stimulus === 'RECOVER_PREP' || stimulus === 'STEALTH_POSITION')
      ) {
        modifiers.push({ label: `Field Supply (${usedAsset.name})`, delta: 12 });
        affordanceChain.push(`${usedAsset.name} -> Immediate Tactical Support (+12%)`);
      }
    }

    // Intel hub physics
    if (
      stimulus === 'INSPECT' &&
      (currentNode.tags.includes('public') ||
        currentNode.tags.includes('black_market') ||
        currentNode.tags.includes('leverage'))
    ) {
      modifiers.push({ label: 'Active Intel Hub', delta: 10 });
      affordanceChain.push('Rumor Hub -> Local Leads & Secrets');
    }

    // Mid-threat rest/recovery & full-Vitality guards
    if (stimulus === 'RECOVER_PREP') {
      const crewSet = new Set(options.crewActorIds ?? []);
      const activeThreatNpcs = localActors.filter(
        (a) => a.alive && a.status !== 'DEAD' && a.status !== 'CAPTIVE' && !crewSet.has(a.id)
      );
      if (activeThreatNpcs.length > 0 && !finalSlots.restraints.selfTalk) {
        modifiers.push({ label: 'Active Threat in Room', delta: -35 });
        const threatMsg = `Unsafe to rest/sleep with ${activeThreatNpcs[0].name} active in ${currentNode.name}!`;
        warning = warning ? `${warning} ${threatMsg}` : threatMsg;
        affordanceChain.push(
          `Active Opposition (${activeThreatNpcs[0].name}) -> Exposed While Resting (-35%)`
        );
      }
      if (
        typeof options.playerVitality === 'number' &&
        typeof options.playerMaxVitality === 'number' &&
        options.playerVitality >= options.playerMaxVitality
      ) {
        const fullHpMsg = `Already at full Vitality (${options.playerVitality}/${options.playerMaxVitality}) — bracing instead of healing.`;
        warning = warning ? `${warning} ${fullHpMsg}` : fullHpMsg;
      }
    }

    // Security & opposition friction
    if (
      ['STRIKE', 'MANIPULATE_ENV', 'TRANSFER_ITEM'].includes(stimulus) &&
      (currentNode.tags.includes('fortified') || currentNode.security >= 75)
    ) {
      modifiers.push({ label: 'Fortified Security', delta: -10 });
      affordanceChain.push('Fortified Defenses -> Elevated Opposition');
    }
    if (stimulus === 'STRIKE' && targetActor?.status === 'CAPTIVE') {
      modifiers.push({ label: 'Restrained Captive Target', delta: 25 });
      const captiveMsg = `${targetActor.name} is CAPTIVE and restrained — attacking a helpless prisoner draws ruthless heat.`;
      warning = warning ? `${warning} ${captiveMsg}` : captiveMsg;
      affordanceChain.push('Restrained Captive -> No Counter-Fire, High Faction Heat');
    } else if (stimulus === 'STRIKE' && targetActor?.tags.includes('lethal')) {
      modifiers.push({ label: 'Armed Lethal Target', delta: -8 });
    }
    if (stimulus === 'STRIKE' && finalSlots.restraints.nonLethal) {
      modifiers.push({ label: 'Non-Lethal Restraint', delta: -5 });
      affordanceChain.push('Non-Lethal Intent -> Capture Instead of Kill');
    }
    if (stimulus === 'TRAVERSE' && currentNode.security >= 75 && !finalSlots.restraints.stealthy) {
      modifiers.push({ label: 'Tight Patrol Chokepoint', delta: -8 });
    }

    if (affordanceChain.length === 0) {
      affordanceChain.push(
        `${currentNode.name} (${currentNode.zone}) -> ${stimulus.replace(/_/g, ' ')}`
      );
    }

    const totalDelta = modifiers.reduce((sum, m) => sum + m.delta, 0);
    finalChance = clamp(baseChance + totalDelta, 10, 95);

    switch (stimulus) {
      case 'COERCE':
        successPreview = clueForTarget
          ? `Force ${actorLabel} to fold or flip loyalty using ${clueForTarget.name}.`
          : `Press ${actorLabel} with an empty bluff—high risk, but could shake their nerve.`;
        failForwardPreview = `${actorLabel} calls your bluff—heat rises (+10), a localized rumor spreads, and an active pressure clock ticks +1.`;
        break;
      case 'DELIVER_CLAIM':
        successPreview = `Deliver your claim to ${actorLabel} about ${subjectLabel}—they react independently based on proof, grudges, and loyalty.`;
        failForwardPreview = `${actorLabel} doubts your claim, spreads word tipping off ${subjectLabel}'s circle, and your standing drops.`;
        break;
      case 'OFFER_DEAL':
        successPreview = `Win over ${actorLabel}—lower tension, improve standing (+12), and open recruitment or inside intel.`;
        failForwardPreview = `Talks sour—${actorLabel} grows suspicious, spreads a hostile rumor locally, and patrols tighten (+6 security).`;
        break;
      case 'MANIPULATE_ENV':
        successPreview =
          currentNode.tags.includes('ventable') || currentNode.tags.includes('pressurized')
            ? `Blow seals in ${currentNode.name}, triggering a decompression hazard that drops security (-20) and scatters hostiles.`
            : currentNode.tags.includes('flammable') || currentNode.tags.includes('conductive')
              ? `Trigger fire/blackout across ${currentNode.name}, cutting security (-20) and forcing rival actors out.`
              : `Sabotage ${currentNode.name}'s infrastructure, slashing security (-20) and disrupting faction control.`;
        failForwardPreview = `Sabotage trips emergency containment—controlling faction heat spikes, room security locks tighter (+8), and a clock ticks +1.`;
        break;
      case 'STRIKE':
        successPreview = finalSlots.restraints.nonLethal
          ? `Subdue and detain ${actorLabel} non-lethally, stripping their carried assets.`
          : `Neutralize ${actorLabel} in ${currentNode.name}, seizing their gear and breaking local resistance.`;
        failForwardPreview = `${actorLabel} survives the clash, returns fire, alerts nearby rooms via rumor, and ticks a pressure clock +1.`;
        break;
      case 'STEALTH_POSITION':
        successPreview = `Lock onto ${actorLabel} from unseen cover—gain persistent Aim Lock (+15% on next roll) without alerting the room.`;
        failForwardPreview = `A floorboard or sightline betrays your presence—room security tightens (+6) and ${actorLabel} goes on alert.`;
        break;
      case 'INSPECT':
        successPreview = `Uncover actionable intel in ${currentNode.name}—expose a hidden secret/conspiracy or reveal security blind spots (-8 security).`;
        failForwardPreview = `Sifting the scene takes too long—an active pressure clock ticks +1 and word spreads someone is snooping here.`;
        break;
      case 'TRANSFER_ITEM':
        successPreview =
          FENCE_VERBS_REGEX.test(firewall.attemptClause) &&
          (currentNode.tags.includes('black_market') || currentNode.tags.includes('supply_hub')) &&
          usedAsset
            ? `Fence ${usedAsset.name} through ${currentNode.name} for real liquid credits.`
            : SKIM_VERBS_REGEX.test(firewall.attemptClause)
              ? `Skim liquid wealth directly from ${currentNode.name} (reducing room wealth).`
              : `Secure ${assetLabel} cleanly into your inventory (or bypass sealed security in ${currentNode.name}).`;
        failForwardPreview = `Tampering trips an alert—${assetLabel} stays contested, a local witness catches wind, and a pressure clock ticks +1.`;
        break;
      case 'TRAVERSE':
        successPreview = `Slip cleanly out of ${currentNode.name} and arrive in ${exitLabel} undetected.`;
        failForwardPreview = `You still push through to ${exitLabel}, but patrols spot your movement—heat climbs (+8) and a pressure clock ticks +1.`;
        break;
      case 'RECOVER_PREP':
        successPreview = `Tend wounds (+15–25 VIT) and steady your footing inside ${currentNode.name}.`;
        failForwardPreview = `Taking time to regroup lets patrols close in—a pressure clock ticks +1 and tension climbs.`;
        break;
    }
  }

  return {
    primitive,
    skill,
    baseChance,
    modifiers,
    finalChance,
    targetActorId: targetActor?.id ?? null,
    targetExitId: targetExit?.id ?? null,
    usedAssetId: usedAsset?.id ?? null,
    hostile,
    affordanceChain,
    successPreview,
    failForwardPreview,
    confidence:
      options.overrideStimulus || options.overridePrimitive
        ? 1
        : classification.confidence,
    engineMode: engineModeOverride ?? 'deterministic-vec',
    restraints: {
      ...legacyRestraints,
      ...finalSlots.restraints,
    },
    warning,
    stimulus,
    slots: finalSlots,
    anonymizedSkeleton: firewall.anonymizedSkeleton,
    strippedOutcomeClause: firewall.strippedOutcomeClause,
    feasibility,
    suggestedPivots,
    brainSource: classification.brainSource,
  };
}

/**
 * Synchronous deterministic compiler (< 1 ms, works everywhere including unit tests).
 */
export function compilePlayerAction(
  input: string,
  world: SimWorld,
  playerNodeId: string,
  playerInventory: SimAsset[] = [],
  options: CompileActionOptions = {}
): PreRollContract {
  return compileCoreContract(input, world, playerNodeId, playerInventory, options);
}

/**
 * Async hybrid compiler: blends MiniLM WASM embeddings when loaded,
 * falling back seamlessly to < 1 ms linear Stimulus Brain weights otherwise.
 */
export async function compilePlayerActionAsync(
  input: string,
  world: SimWorld,
  playerNodeId: string,
  playerInventory: SimAsset[] = [],
  options: CompileActionOptions = {}
): Promise<PreRollContract> {
  const firewall = parseAttemptFirewall(input, world, playerNodeId, playerInventory);
  let miniLmVec: Partial<Record<StimulusType, number>> | null = null;
  let engineMode: EmbeddingEngineMode = 'deterministic-vec';

  try {
    const { scorePrimitivesAsync } = await import('./semanticEmbedder');
    const sem = await scorePrimitivesAsync(firewall.attemptClause);
    engineMode = sem.engineMode;
    if (sem.engineMode === 'minilm-wasm') {
      miniLmVec = {
        STRIKE: sem.scores.FORCE_COMBAT,
        COERCE: sem.scores.LEVERAGE_BLACKMAIL,
        OFFER_DEAL: sem.scores.SOCIAL_PERSUADE,
        DELIVER_CLAIM: sem.scores.SOCIAL_PERSUADE * 0.85,
        STEALTH_POSITION: sem.scores.STEALTH_SETUP,
        INSPECT: sem.scores.INVESTIGATE_INTEL,
        MANIPULATE_ENV: sem.scores.SABOTAGE_ENVIRONMENT,
        TRANSFER_ITEM: sem.scores.MANIPULATE_ASSET,
        TRAVERSE: sem.scores.MOVE_TRAVERSE,
        RECOVER_PREP: sem.scores.IMPROVISE_TACTICAL,
      };
    }
  } catch {
    engineMode = 'deterministic-vec';
  }

  return compileCoreContract(
    input,
    world,
    playerNodeId,
    playerInventory,
    options,
    miniLmVec,
    engineMode
  );
}

export interface OverridePlayerState {
  skills: {
    force: number;
    stealth: number;
    tech: number;
    social: number;
    wits: number;
  };
  inventory: SimAsset[];
  vitality?: number;
  maxVitality?: number;
  knownRumorIds?: string[];
  crewActorIds?: string[];
  tacticalAdvantage?: TacticalAdvantage | null;
}

function mapSimSkillToOverrideKey(skill: SimSkill): keyof OverridePlayerState['skills'] {
  switch (skill) {
    case 'Brawn':
    case 'Grit':
      return 'force';
    case 'Agility':
      return 'stealth';
    case 'Craft':
      return 'tech';
    case 'Nerve':
      return 'social';
    case 'Wits':
      return 'wits';
  }
}

/**
 * Recompiles an existing PreRollContract when the player taps an Override intent chip
 * or changes the Target/Exit dropdown. Immediately clears AMBIGUOUS_INTENT, re-checks
 * real physical blockers (such as NO_TARGET_PRESENT), and applies the player's real skill %.
 */
export function recompileContractWithOverride(
  world: SimWorld,
  contract: PreRollContract,
  overrideStimulus: StimulusType | null | undefined,
  overrideTargetActorId: string | null | undefined,
  playerNodeId: string,
  playerState: OverridePlayerState,
  extra?: {
    rawInput?: string;
    overrideTargetExitId?: string | null;
  }
): PreRollContract {
  const currentNode =
    world.nodes.find((n) => n.id === playerNodeId) ?? world.nodes[0];
  const localActors = world.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
  );

  let resolvedStimulus: StimulusType =
    overrideStimulus ?? contract.stimulus ?? 'INSPECT';

  // If the player picked an actor from the dropdown while stuck in AMBIGUOUS_INTENT,
  // promote the fallback INSPECT stimulus to DELIVER_CLAIM so rolling unlocks immediately.
  if (
    !overrideStimulus &&
    contract.feasibility === 'AMBIGUOUS_INTENT' &&
    overrideTargetActorId
  ) {
    resolvedStimulus = 'DELIVER_CLAIM';
  }

  const actorRequired: StimulusType[] = [
    'STRIKE',
    'DELIVER_CLAIM',
    'COERCE',
    'OFFER_DEAL',
  ];

  let resolvedTargetActorId: string | null | undefined =
    overrideTargetActorId !== undefined
      ? overrideTargetActorId
      : contract.targetActorId;

  // When tapping an actor-required override chip in an occupied room with no actor yet bound,
  // auto-bind the first living local actor instead of bouncing into NO_TARGET_PRESENT.
  if (
    resolvedTargetActorId == null &&
    overrideTargetActorId === undefined &&
    actorRequired.includes(resolvedStimulus) &&
    localActors.length > 0
  ) {
    resolvedTargetActorId =
      (localActors.find((a) => a.status === 'FREE') ?? localActors[0]).id;
  }

  const baseInput =
    (extra?.rawInput ?? contract.attemptClause ?? '').trim() || 'take action';

  const recompiled = compileCoreContract(
    baseInput,
    world,
    playerNodeId,
    playerState.inventory,
    {
      overrideStimulus: resolvedStimulus,
      overrideTargetActorId: resolvedTargetActorId,
      overrideTargetExitId:
        extra?.overrideTargetExitId !== undefined
          ? extra.overrideTargetExitId
          : contract.targetExitId,
      knownRumorIds: playerState.knownRumorIds,
      crewActorIds: playerState.crewActorIds,
      playerVitality: playerState.vitality,
      playerMaxVitality: playerState.maxVitality,
      tacticalAdvantage: playerState.tacticalAdvantage ?? null,
    }
  );

  if (
    recompiled.feasibility === 'SELF_TARGETED' ||
    recompiled.feasibility === 'AMBIGUOUS_INTENT'
  ) {
    return recompiled;
  }

  const skillKey = mapSimSkillToOverrideKey(recompiled.skill);
  const skillValue = clamp(playerState.skills[skillKey], 15, 90);
  const totalDelta = recompiled.modifiers.reduce((sum, m) => sum + m.delta, 0);
  const finalChance = clamp(skillValue + totalDelta, 10, 95);

  return {
    ...recompiled,
    baseChance: skillValue,
    finalChance,
  };
}

function classifyD100Roll(roll: number, finalChance: number): RollOutcomeTier {
  if (roll >= 95) return 'CRITICAL_FAIL';
  if (roll <= 10 && roll <= finalChance) return 'CRITICAL_HIT';
  if (roll <= finalChance) return 'CLEAN_HIT';
  if (roll <= finalChance + 15) return 'MIXED';
  return 'MISS';
}

function emitLocalizedPlayerRumor(
  world: SimWorld,
  locationId: string,
  text: string
): void {
  const node = world.nodes.find((n) => n.id === locationId);
  const adjacentSet = new Set(node?.connections ?? []);
  const recipients = world.actors
    .filter(
      (a) =>
        a.alive &&
        a.status !== 'DEAD' &&
        (a.locationId === locationId || adjacentSet.has(a.locationId))
    )
    .map((a) => a.id);

  if (recipients.length === 0) return;
  world.rumors.push({
    id: `rum_p_${world.tick}_${world.rumors.length + 1}`,
    eventId: world.history[world.history.length - 1]?.id ?? `player_tick_${world.tick}`,
    text,
    knownByActorIds: recipients,
    trueFact: true,
  });
}

function tickOpenClock(world: SimWorld): string | null {
  const open = world.clocks.find((c) => c.active && c.current < c.max);
  if (!open) return null;
  open.current = Math.min(open.max, open.current + 1);
  return `${open.name} ticked to ${open.current}/${open.max}`;
}

/**
 * Executes a compiled PreRollContract against a live SimWorld:
 * - Enforces SELF_TARGETED, NO_TARGET_PRESENT, Independent NPC Reactions, Conservation of Economy,
 *   and Non-Contradictory Security Deltas.
 * - Advances 1 off-screen simulation tick via `advanceSimTicks(..., 1)`.
 */
export function executeContract(
  world: SimWorld,
  contract: PreRollContract,
  roll: number,
  playerNodeId: string
): ExecuteContractResult {
  const working = deepCloneWorldForAction(world);
  const cartridge = getWorldCartridge(working.cartridgeId);
  const detentionNodeId = working.nodes.some((n) => n.id === cartridge.detentionNodeId)
    ? cartridge.detentionNodeId
    : working.nodes[0].id;

  const currentNode =
    working.nodes.find((n) => n.id === playerNodeId) ?? working.nodes[0];
  const presentActorsBefore = working.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
  );
  const presentActorsCount = presentActorsBefore.length;

  const targetActor = contract.targetActorId
    ? working.actors.find(
        (a) =>
          a.id === contract.targetActorId &&
          a.alive &&
          a.status !== 'DEAD' &&
          a.locationId === currentNode.id
      ) ?? null
    : null;
  const subjectActor = contract.slots?.subjectActorId
    ? working.actors.find((a) => a.id === contract.slots!.subjectActorId) ?? null
    : null;
  const targetExit = contract.targetExitId
    ? working.nodes.find((n) => n.id === contract.targetExitId) ?? null
    : null;
  const usedAsset = contract.usedAssetId
    ? working.assets.find((a) => a.id === contract.usedAssetId) ?? null
    : null;
  const controllerFaction = currentNode.controllerFactionId
    ? working.factions.find((f) => f.id === currentNode.controllerFactionId) ?? null
    : null;

  const safeRoll = clamp(roll, 1, 100);
  const tier = classifyD100Roll(safeRoll, contract.finalChance);
  const succeeded = tier === 'CRITICAL_HIT' || tier === 'CLEAN_HIT' || tier === 'MIXED';
  const hasComplication = tier === 'MIXED' || tier === 'MISS' || tier === 'CRITICAL_FAIL';

  const playerMutations: string[] = [];
  let nextPlayerNodeId = currentNode.id;
  let tacticalAdvantageGranted: TacticalAdvantage | null = null;
  let acquiredAsset: SimAsset | null = null;
  let npcReaction: NpcReactionOutcome = null;
  let lootedCredits = 0;
  let fencedAssetId: string | null = null;

  const securityBefore = currentNode.security;
  const effectiveStimulus: StimulusType =
    contract.stimulus ?? mapPrimitiveToStimulus(contract.primitive);

  // --- SPECIAL REALITY PATH 0: AMBIGUOUS / EMOTE / OOD ---
  if (contract.feasibility === 'AMBIGUOUS_INTENT') {
    playerMutations.push(
      `No clear tactical action taken in ${currentNode.name} (flavor beat — zero world state, credit, or loot mutations).`
    );
    const beforeHistoryLen = working.history.length;
    const worldAfterTick = advanceSimTicks(working, 1, 0, {
      preSimMode: false,
      cartridgeOverride: cartridge,
      clockSpeed: cartridge.clockSpeed,
    });
    const offscreenEvent =
      worldAfterTick.history.length > beforeHistoryLen
        ? worldAfterTick.history[worldAfterTick.history.length - 1]
        : null;
    return {
      world: worldAfterTick,
      nextPlayerNodeId,
      roll: safeRoll,
      finalChance: contract.finalChance,
      tier: 'CLEAN_HIT',
      succeeded: false,
      playerMutations,
      offscreenEvent,
      tacticalAdvantageGranted: null,
      acquiredAsset: null,
      npcReaction: null,
      lootedCredits: 0,
      fencedAssetId: null,
      presentActorsCount,
    };
  }

  // --- SPECIAL REALITY PATH 1: SELF-TARGETED STRIKE ---
  if (contract.feasibility === 'SELF_TARGETED') {
    playerMutations.push(
      `Self-targeted strike inside ${currentNode.name}: force applied directly to you (zero enemies cleared, zero loot, zero security change).`
    );
    emitLocalizedPlayerRumor(
      working,
      currentNode.id,
      `A sharp commotion and cry of pain echoed from ${currentNode.name}.`
    );
    const beforeHistoryLen = working.history.length;
    const worldAfterTick = advanceSimTicks(working, 1, 0, {
      preSimMode: false,
      cartridgeOverride: cartridge,
      clockSpeed: cartridge.clockSpeed,
    });
    const offscreenEvent =
      worldAfterTick.history.length > beforeHistoryLen
        ? worldAfterTick.history[worldAfterTick.history.length - 1]
        : null;
    return {
      world: worldAfterTick,
      nextPlayerNodeId,
      roll: safeRoll,
      finalChance: contract.finalChance,
      tier: 'CLEAN_HIT',
      succeeded: true,
      playerMutations,
      offscreenEvent,
      tacticalAdvantageGranted: null,
      acquiredAsset: null,
      npcReaction: null,
      lootedCredits: 0,
      fencedAssetId: null,
      presentActorsCount,
    };
  }

  // --- SPECIAL REALITY PATH 2: NO TARGET PRESENT ---
  if (contract.feasibility === 'NO_TARGET_PRESENT') {
    if (contract.primitive === 'INVESTIGATE_INTEL' && succeeded) {
      currentNode.security = clamp(currentNode.security - 8, 10, 95);
      const secretHolder = working.actors.find((a) => a.secret);
      if (secretHolder?.secret) {
        playerMutations.push(
          `No target here—searched ${currentNode.name} instead and uncovered intel on ${secretHolder.name}: "${secretHolder.secret}".`
        );
      } else {
        playerMutations.push(
          `No target here—swept ${currentNode.name} for patrol blind spots (-8 security).`
        );
      }
    } else {
      playerMutations.push(
        `No valid living target was present in ${currentNode.name}; your attempt hit empty air.`
      );
      const ticked = tickOpenClock(working);
      if (ticked) playerMutations.push(`Clock Escalation: ${ticked}.`);
    }
    const beforeHistoryLen = working.history.length;
    const worldAfterTick = advanceSimTicks(working, 1, 0, {
      preSimMode: false,
      cartridgeOverride: cartridge,
      clockSpeed: cartridge.clockSpeed,
    });
    const offscreenEvent =
      worldAfterTick.history.length > beforeHistoryLen
        ? worldAfterTick.history[worldAfterTick.history.length - 1]
        : null;
    return {
      world: worldAfterTick,
      nextPlayerNodeId,
      roll: safeRoll,
      finalChance: contract.finalChance,
      tier,
      succeeded: contract.primitive === 'INVESTIGATE_INTEL' ? succeeded : false,
      playerMutations,
      offscreenEvent,
      tacticalAdvantageGranted: null,
      acquiredAsset: null,
      npcReaction: null,
      lootedCredits: 0,
      fencedAssetId: null,
      presentActorsCount,
    };
  }

  // --- NORMAL RESOLUTION BY STIMULUS ---
  if (effectiveStimulus === 'DELIVER_CLAIM' && targetActor) {
    // INDEPENDENT NPC REACTION ENGINE (NEVER force player's desired outcome!)
    const hasProof =
      Boolean(contract.slots?.proofAssetId) ||
      contract.modifiers.some((m) => m.label === 'Verified Proof');
    const existingGrudge = subjectActor ? targetActor.grudges[subjectActor.id] ?? 0 : 0;
    const sameFaction = Boolean(
      subjectActor &&
        targetActor.factionId &&
        targetActor.factionId === subjectActor.factionId
    );

    if (
      succeeded &&
      subjectActor &&
      (hasProof ||
        existingGrudge >= 25 ||
        targetActor.drives.ambition >= 65 ||
        (!sameFaction && targetActor.drives.loyalty <= 55))
    ) {
      npcReaction = 'CONVINCED';
      const grudgeGain = hasProof ? 45 : 32;
      targetActor.grudges[subjectActor.id] = clamp(existingGrudge + grudgeGain, 0, 100);
      if (targetActor.factionId && subjectActor.factionId && targetActor.factionId !== subjectActor.factionId) {
        const tFac = working.factions.find((f) => f.id === targetActor.factionId);
        if (tFac) {
          tFac.relations[subjectActor.factionId] = clamp(
            (tFac.relations[subjectActor.factionId] ?? 0) - 18,
            -100,
            100
          );
        }
      } else if (sameFaction) {
        targetActor.drives.loyalty = clamp(targetActor.drives.loyalty - 22, 0, 100);
      }
      const planStep = `RETALIATE:${subjectActor.id}`;
      if (!targetActor.activePlan.includes(planStep)) {
        targetActor.activePlan.push(planStep);
      }
      playerMutations.push(
        `Independent Reaction (Convinced): ${targetActor.name} believed your claim against ${subjectActor.name} (grudge -> ${targetActor.grudges[subjectActor.id]}) and queued retaliation.`
      );
    } else if (succeeded && subjectActor && !hasProof && targetActor.drives.loyalty < 75) {
      npcReaction = 'SKEPTICAL';
      playerMutations.push(
        `Independent Reaction (Skeptical): ${targetActor.name} dismissed your unverified claim about ${subjectActor.name} and demanded hard proof.`
      );
    } else {
      npcReaction = 'BACKFIRE';
      const aboutLabel = subjectActor ? subjectActor.name : 'your accusation';
      emitLocalizedPlayerRumor(
        working,
        currentNode.id,
        `${targetActor.name} rejected an outsider's claim about ${aboutLabel} and tipped off their allies.`
      );
      playerMutations.push(
        `Independent Reaction (Backfire): ${targetActor.name} stayed loyal, rejected your claim about ${aboutLabel}, and spread word tipping off rivals.`
      );
    }
  } else if (succeeded) {
    switch (effectiveStimulus) {
      case 'COERCE': {
        if (targetActor) {
          const hasProof =
            contract.feasibility !== 'MISSING_PROOF' &&
            (Boolean(contract.slots?.proofAssetId) ||
              contract.modifiers.some((m) => m.label === 'Verified Proof'));

          if (!hasProof) {
            targetActor.drives.loyalty = clamp(targetActor.drives.loyalty - 10, 0, 100);
            playerMutations.push(
              `${targetActor.name} was rattled by your bluff (loyalty -> ${targetActor.drives.loyalty}), but refused to surrender any gear or credits without hard proof.`
            );
          } else {
            targetActor.drives.loyalty = clamp(targetActor.drives.loyalty - 32, 0, 100);
            targetActor.status = 'HIDING';
            targetActor.activePlan = [];
            const carried = working.assets.find((a) => a.ownerActorId === targetActor.id);
            if (carried) {
              carried.ownerActorId = null;
              carried.locationId = currentNode.id;
              acquiredAsset = { ...carried };
              playerMutations.push(
                `${targetActor.name} folded under verified leverage (loyalty -> ${targetActor.drives.loyalty}), stood down without fighting, and surrendered ${carried.name}.`
              );
            } else {
              playerMutations.push(
                `${targetActor.name} folded under verified leverage (loyalty -> ${targetActor.drives.loyalty}), abandoned their post, and agreed to look the other way.`
              );
            }
            // Conservation of Economy: verified-proof coerce extracts real hush credits ONCE from node/faction wealth
            if (!targetActor.looted) {
              const hushMoney = Math.min(55, Math.max(15, Math.round(currentNode.wealth * 0.6)));
              if (currentNode.wealth >= hushMoney) {
                currentNode.wealth = clamp(currentNode.wealth - hushMoney, 0, 100);
                targetActor.looted = true;
                lootedCredits += hushMoney;
                playerMutations.push(
                  `${targetActor.name} paid ¢${hushMoney} in hush money drawn from local coffers.`
                );
              }
            }
            if (targetActor.factionId) {
              const fac = working.factions.find((f) => f.id === targetActor.factionId);
              if (fac) {
                fac.influence = clamp(fac.influence - 6, 0, 100);
                playerMutations.push(`${fac.name} lost internal grip (-6 influence).`);
              }
            }
          }
        }
        break;
      }

      case 'MANIPULATE_ENV': {
        currentNode.security = clamp(currentNode.security - 20, 10, 95);
        const isVent =
          currentNode.tags.includes('ventable') || currentNode.tags.includes('pressurized');
        const isFireOrPower =
          currentNode.tags.includes('flammable') || currentNode.tags.includes('conductive');
        if (isVent) {
          currentNode.hazard = 'SABOTAGED: Bulkhead vented / decompression alarm roaring';
          playerMutations.push(`Vented ${currentNode.name} (-20 security, live decompression hazard).`);
        } else if (isFireOrPower) {
          currentNode.hazard = 'SABOTAGED: Relays shorted / smoke and blackout across deck';
          playerMutations.push(
            `Shorted/ignited ${currentNode.name} (-20 security, live blackout/fire hazard).`
          );
        } else {
          currentNode.hazard = 'SABOTAGED: Local locks and defenses compromised';
          playerMutations.push(`Sabotaged infrastructure in ${currentNode.name} (-20 security).`);
        }

        const adjId = currentNode.connections[0];
        if (adjId) {
          const adjName = working.nodes.find((n) => n.id === adjId)?.name ?? adjId;
          const scattered = working.actors.filter(
            (a) => a.alive && a.status === 'FREE' && a.locationId === currentNode.id
          );
          for (const act of scattered) {
            act.locationId = adjId;
            for (const as of working.assets) {
              if (as.ownerActorId === act.id) as.locationId = adjId;
            }
          }
          if (scattered.length > 0) {
            playerMutations.push(
              `Hazard scattered ${scattered.map((s) => s.name).join(', ')} out into ${adjName}.`
            );
          }
        }
        if (currentNode.security < 30 && currentNode.controllerFactionId) {
          const oldFac = working.factions.find((f) => f.id === currentNode.controllerFactionId);
          currentNode.controllerFactionId = null;
          playerMutations.push(
            `${oldFac?.name ?? 'Controlling faction'} lost control of ${currentNode.name}.`
          );
        }
        break;
      }

      case 'STRIKE': {
        if (targetActor) {
          const wasCaptive = targetActor.status === 'CAPTIVE';
          const nonLethal = Boolean(contract.restraints?.nonLethal);
          if (nonLethal) {
            targetActor.status = 'CAPTIVE';
            targetActor.locationId = detentionNodeId;
            targetActor.want = 'escape detention and settle scores with their captors';
            targetActor.activePlan = [];
            const detName =
              working.nodes.find((n) => n.id === detentionNodeId)?.name ?? detentionNodeId;
            playerMutations.push(
              `Subdued ${targetActor.name} non-lethally and locked them in ${detName}.`
            );
          } else {
            targetActor.alive = false;
            targetActor.status = 'DEAD';
            targetActor.activePlan = [];
            playerMutations.push(
              wasCaptive
                ? `Executed restrained captive ${targetActor.name} in ${currentNode.name} (ruthless act).`
                : `Eliminated ${targetActor.name} in ${currentNode.name}.`
            );
          }
          if (wasCaptive) {
            const outragedFac =
              (targetActor.factionId
                ? working.factions.find((f) => f.id === targetActor.factionId)
                : null) ?? controllerFaction;
            if (outragedFac) {
              outragedFac.heat = clamp(outragedFac.heat + 14, 0, 100);
              playerMutations.push(
                `Ruthless Act: ${outragedFac.name} heat spiked to ${outragedFac.heat}.`
              );
            }
          }
          for (const as of working.assets) {
            if (as.ownerActorId === targetActor.id) {
              as.ownerActorId = null;
              as.locationId = currentNode.id;
              if (!acquiredAsset) acquiredAsset = { ...as };
              playerMutations.push(`Claimed ${as.name} from ${targetActor.name}.`);
            }
          }
          // Conservation of Economy: loot pocket credits ONCE from a defeated live actor
          if (!targetActor.looted) {
            targetActor.looted = true;
            const pocketCredits = Math.min(45, Math.max(10, Math.round(targetActor.drives.greed * 0.45)));
            lootedCredits += pocketCredits;
            playerMutations.push(
              `Looted ¢${pocketCredits} from ${targetActor.name}'s pockets.`
            );
          }
          emitLocalizedPlayerRumor(
            working,
            currentNode.id,
            wasCaptive
              ? `Word spread fast that a restrained captive (${targetActor.name}) was struck down in cold blood inside ${currentNode.name}.`
              : `Gunfire and chaos in ${currentNode.name}—${targetActor.name} went down.`
          );
        }
        break;
      }

      case 'STEALTH_POSITION': {
        tacticalAdvantageGranted = {
          label: 'Aim Lock',
          delta: 15,
          targetActorId: targetActor?.id ?? null,
        };
        playerMutations.push(
          `Locked a clean sightline${targetActor ? ` on ${targetActor.name}` : ''} from cover — gained persistent Aim Lock (+15%) without alerting anyone.`
        );
        break;
      }

      case 'INSPECT': {
        currentNode.security = clamp(currentNode.security - 8, 10, 95);
        const secretHolder =
          (targetActor?.secret ? targetActor : null) ??
          working.actors.find((a) => a.locationId === currentNode.id && a.secret) ??
          working.actors.find((a) => a.secret);
        if (secretHolder?.secret) {
          playerMutations.push(
            `Uncovered lead on ${secretHolder.name}: "${secretHolder.secret}" (-8 room security via blind spots).`
          );
        } else {
          playerMutations.push(
            `Mapped patrol blind spots and hidden vents across ${currentNode.name} (-8 security).`
          );
        }
        break;
      }

      case 'OFFER_DEAL': {
        if (targetActor) {
          targetActor.drives.fear = clamp(targetActor.drives.fear + 10, 0, 100);
          if (targetActor.factionId) {
            const fac = working.factions.find((f) => f.id === targetActor.factionId);
            if (fac) {
              fac.heat = clamp(fac.heat - 6, 0, 100);
            }
          }
          playerMutations.push(
            `Won ${targetActor.name}'s cooperation—learned their agenda ("${targetActor.want}") and eased local tension.`
          );
        }
        break;
      }

      case 'TRANSFER_ITEM': {
        const isFenceNode =
          currentNode.tags.includes('black_market') || currentNode.tags.includes('supply_hub');
        const rawAttempt = contract.anonymizedSkeleton ?? '';
        if (FENCE_VERBS_REGEX.test(rawAttempt) && isFenceNode && contract.usedAssetId) {
          // Fencing a carried asset in a black_market/supply_hub node
          const carried = working.assets.find((a) => a.id === contract.usedAssetId);
          const fenceValue = Math.max(20, Math.round((carried?.value ?? 50) * 0.8));
          fencedAssetId = contract.usedAssetId;
          lootedCredits += fenceValue;
          playerMutations.push(
            `Fenced carried item in ${currentNode.name} for ¢${fenceValue}.`
          );
        } else if (SKIM_VERBS_REGEX.test(rawAttempt) && currentNode.wealth >= 10) {
          // Skimming real room wealth (conserved: subtracts directly from node.wealth!)
          const skimmed = Math.min(35, currentNode.wealth);
          currentNode.wealth = clamp(currentNode.wealth - skimmed, 0, 100);
          lootedCredits += skimmed;
          playerMutations.push(
            `Skimmed ¢${skimmed} from ${currentNode.name} (node wealth dropped to ${currentNode.wealth}).`
          );
        } else if (usedAsset) {
          usedAsset.ownerActorId = null;
          usedAsset.locationId = currentNode.id;
          acquiredAsset = { ...usedAsset };
          playerMutations.push(`Secured ${usedAsset.name} into your inventory.`);
        } else {
          currentNode.tags = currentNode.tags.filter((t) => t !== 'sealed');
          currentNode.security = clamp(currentNode.security - 10, 10, 95);
          playerMutations.push(`Bypassed physical locks inside ${currentNode.name} (-10 security).`);
        }
        break;
      }

      case 'TRAVERSE': {
        if (targetExit) {
          nextPlayerNodeId = targetExit.id;
          playerMutations.push(`Moved cleanly from ${currentNode.name} into ${targetExit.name}.`);
        } else {
          playerMutations.push(`Repositioned safely inside ${currentNode.name}.`);
        }
        break;
      }

      case 'RECOVER_PREP': {
        playerMutations.push(
          `Steadied breathing and tended wounds inside ${currentNode.name}.`
        );
        break;
      }
    }
  }

  // FAIL-FORWARD / MIXED COMPLICATION (with NON-CONTRADICTORY SECURITY DELTAS!)
  if (hasComplication) {
    if (!succeeded && effectiveStimulus === 'TRAVERSE' && targetExit) {
      nextPlayerNodeId = targetExit.id;
      playerMutations.push(
        `Fail-Forward: You forced your way into ${targetExit.name}, but tripped patrol sensors along the way.`
      );
    }

    if (controllerFaction) {
      controllerFaction.heat = clamp(controllerFaction.heat + (succeeded ? 6 : 10), 0, 100);
      playerMutations.push(
        `${controllerFaction.name} heat escalated to ${controllerFaction.heat}.`
      );
    }

    // NON-CONTRADICTORY DELTA RULE: NEVER raise node.security on the same turn success lowered it!
    const securityDroppedThisTurn = currentNode.security < securityBefore;
    if (!securityDroppedThisTurn) {
      currentNode.security = clamp(currentNode.security + (succeeded ? 4 : 8), 10, 98);
      playerMutations.push(
        `${currentNode.name} security tightened to ${currentNode.security}.`
      );
    }

    const ticked = tickOpenClock(working);
    if (ticked) {
      playerMutations.push(`Clock Escalation: ${ticked}.`);
    }

    emitLocalizedPlayerRumor(
      working,
      currentNode.id,
      `Alarms and hurried footsteps reported inside ${currentNode.name}—someone is making moves.`
    );
    playerMutations.push('Localized rumor spread to witnesses and adjacent compartments.');
  }

  // Advance 1 off-screen autonomous faction tick so the world immediately reacts
  const beforeHistoryLen = working.history.length;
  const worldAfterTick = advanceSimTicks(working, 1, 0, {
    preSimMode: false,
    cartridgeOverride: cartridge,
    clockSpeed: cartridge.clockSpeed,
  });
  const offscreenEvent =
    worldAfterTick.history.length > beforeHistoryLen
      ? worldAfterTick.history[worldAfterTick.history.length - 1]
      : null;

  return {
    world: worldAfterTick,
    nextPlayerNodeId,
    roll: safeRoll,
    finalChance: contract.finalChance,
    tier,
    succeeded,
    playerMutations,
    offscreenEvent,
    tacticalAdvantageGranted,
    acquiredAsset,
    npcReaction,
    lootedCredits,
    fencedAssetId,
    presentActorsCount,
  };
}
