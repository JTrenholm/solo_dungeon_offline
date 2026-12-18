import type { BoundSlots, SimActor, SimAsset, SimNode, SimWorld } from './types';

export interface FirewallParseResult {
  attemptClause: string;
  strippedOutcomeClause: string | null;
  slots: BoundSlots;
  anonymizedSkeleton: string;
  syntaxFeatures: string[];
}

const OUTCOME_TAIL_REGEX =
  /,?\s*\b(?:so\s+that\b.*|so\s+(?:they|he|she|it|everyone|the\s+\w+)\b.*|in\s+order\s+that\b.*|making\s+(?:them|him|her|everyone|the\s+\w+)\b.*|causing\s+(?:them|him|her|everyone|the\s+\w+)\b.*|until\s+(?:they|he|she|everyone)\b.*|and\s+(?:he|she|they)\s+(?:hands?\s+it\s+over|hands?\s+over|surrenders?|flees?|runs?\s+away|drops?|kills?|fights?|dies?|panics?|gives?\s+up|folds?|collapses?)\b.*)$/i;

const REFLEXIVE_REGEX =
  /\b(?:myself|my\s+own(?:\s+(?:head|chest|throat|face|temple|hand|arm|leg|body))?|my\s+(?:head|chest|throat|face|temple)|self)\b/i;

const BODY_PART_REGEX =
  /\b(?:his|her|their|the|my|at|to|in|on|behind|into)\s+(?:head|hand|hands|back|arm|arms|chest|face|neck|throat|shoulder|leg|legs|eye|eyes|foot|feet|temple)\b/gi;

const GENERIC_ROLE_WORDS = [
  'captain',
  'leader',
  'guard',
  'guards',
  'medic',
  'surgeon',
  'engineer',
  'enforcer',
  'warden',
  'quartermaster',
  'boss',
  'pilot',
  'auditor',
  'officer',
  'broker',
  'merchant',
  'watchman',
  'pirate',
  'crewman',
  'purser',
  'mechanic',
  'rigmaster',
  'splicer',
  'bosun',
  'mate',
  'knight',
  'inquisitor',
  'lord',
  'lady',
  'priest',
  'smuggler',
  'sentry',
];

const ENV_OBJECT_REGEX =
  /\b(?:vent|airlock|seal|bulkhead|relay|power|lights|fuse|conduit|valve|pipe|pipes|fuel|tank|console|panel|lock|door|hatch|grate|pressure|sprinkler|alarm|circuit|wiring|reactor|scrubber|barricade)\b/i;

const SPEECH_CLAIM_REGEX =
  /\b(?:tell|warn|inform|accuse|frame|rat|tip\s+off|whisper|report|claim|say\s+to|reveal\s+to|convince|alert|snitch|expose|blab|leak)\b/i;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function findWholePhraseIndex(text: string, phrase: string): number {
  if (!phrase || phrase.trim().length < 2) return -1;
  const rx = new RegExp(`\\b${escapeRegExp(phrase.trim())}\\b`, 'i');
  const match = rx.exec(text);
  return match ? match.index : -1;
}

function replaceWholePhrase(text: string, phrase: string, replacement: string): string {
  if (!phrase || phrase.trim().length < 2) return text;
  const rx = new RegExp(`\\b${escapeRegExp(phrase.trim())}\\b`, 'gi');
  return text.replace(rx, replacement);
}

function isClueMatchingActor(asset: SimAsset, actor: SimActor): boolean {
  if (asset.subjectActorId && asset.subjectActorId === actor.id) return true;
  if (asset.originEventId === null && !asset.tags.includes('leverage')) return false;
  const normName = normalizeForMatch(asset.name);
  const fullActor = normalizeForMatch(actor.name);
  const firstName = fullActor.split(' ')[0];
  return (
    findWholePhraseIndex(normName, fullActor) >= 0 ||
    (firstName.length >= 3 && findWholePhraseIndex(normName, firstName) >= 0)
  );
}

/**
 * Layer 1: Attempt-Only Clause & Role Firewall.
 * 1. Strips outcome-forcing tails ("so they kill each other", "so he surrenders", etc.)
 * 2. Extracts negations & restraints BEFORE verb/entity scoring
 * 3. Strictly binds SELF vs local Recipient (targetActorId) vs Subject (subjectActorId), Exits, and Assets
 * 4. Emits a proper-noun-free anonymizedSkeleton + compact syntaxFeatures for Layer 2
 */
export function parseAttemptFirewall(
  rawInput: string,
  world: SimWorld,
  playerNodeId: string,
  playerInventory: SimAsset[] = []
): FirewallParseResult {
  const trimmed = (rawInput ?? '').trim().slice(0, 400);

  // --- 1. OUTCOME STRIPPING (Player/World Separation) ---
  let attemptClause = trimmed;
  let strippedOutcomeClause: string | null = null;
  const outcomeMatch = OUTCOME_TAIL_REGEX.exec(trimmed);
  if (outcomeMatch && outcomeMatch.index > 2) {
    const candidateAttempt = trimmed.slice(0, outcomeMatch.index).replace(/[,\s;]+$/, '').trim();
    const candidateTail = outcomeMatch[0].replace(/^[,\s]+/, '').trim();
    if (candidateAttempt.length >= 3 && candidateTail.length >= 3) {
      attemptClause = candidateAttempt;
      strippedOutcomeClause = candidateTail;
    }
  }

  // --- 2. NEGATION & RESTRAINT EXTRACTION (before verb/entity scoring) ---
  let working = attemptClause;
  let holdFire = false;
  let nonLethal = false;
  let stealthy = false;
  let stayInRoom = false;

  const restraintRules: Array<{
    regex: RegExp;
    onMatch: () => void;
    strip: boolean;
  }> = [
    {
      regex:
        /\b(?:without\s+(?:actually\s+)?(?:firing|shooting|attacking|striking|pulling\s+the\s+trigger|opening\s+fire)|not\s+(?:yet\s+)?(?:firing|shooting|attacking|opening\s+fire)|(?:do\s+not|don'?t)\s+(?:fire|shoot|attack|open\s+fire|pull\s+the\s+trigger)|hold(?:ing)?\s+(?:my\s+)?fire|no\s+shots?\s+fired)\b/gi,
      onMatch: () => {
        holdFire = true;
      },
      strip: true,
    },
    {
      regex:
        /\b(?:just\s+(?:watching|tracking|observing|aiming|waiting|keeping\s+an\s+eye\s+on)|only\s+(?:watching|tracking|observing|aiming))\b/gi,
      onMatch: () => {
        holdFire = true;
        stealthy = true;
      },
      strip: false,
    },
    {
      regex:
        /\b(?:without\s+killing|(?:do\s+not|don'?t)\s+kill|not\s+killing|no\s+killing|non[\s-]?lethal(?:ly)?|keep(?:ing)?\s+(?:them|him|her)\s+alive|take\s+(?:them|him|her)\s+alive)\b/gi,
      onMatch: () => {
        nonLethal = true;
      },
      strip: true,
    },
    {
      regex:
        /\b(?:stay(?:ing)?\s+(?:right\s+)?here|remain(?:ing)?\s+here|stay(?:ing)?\s+put|(?:do\s+not|don'?t)\s+(?:move|leave)|without\s+leaving|hold(?:ing)?\s+position|stay(?:ing)?\s+in\s+(?:this\s+room|the\s+room|cover))\b/gi,
      onMatch: () => {
        stayInRoom = true;
      },
      strip: true,
    },
    {
      regex:
        /\b(?:quietly|silently|stealthily|from\s+(?:dark\s+)?cover|behind\s+cover|in\s+(?:the\s+)?shadows|from\s+the\s+shadows|without\s+(?:being\s+seen|alerting\s+(?:anyone|them|him|her))|(?:do\s+not|don'?t)\s+alert\s+(?:anyone|them|him|her)|unseen|unnoticed)\b/gi,
      onMatch: () => {
        stealthy = true;
      },
      strip: false,
    },
  ];

  for (const rule of restraintRules) {
    working = working.replace(rule.regex, (match) => {
      rule.onMatch();
      return rule.strip ? ' ' : match;
    });
  }
  const scoringClause = working.replace(/\s+/g, ' ').trim() || attemptClause;

  // --- 3. ROLE & ENTITY SLOT BINDING ---
  const currentNode =
    world.nodes.find((n) => n.id === playerNodeId) ?? world.nodes[0];
  const localActors = world.actors.filter(
    (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
  );
  const localActorIds = new Set(localActors.map((a) => a.id));
  const connectedExits = currentNode.connections
    .map((cid) => world.nodes.find((n) => n.id === cid))
    .filter((n): n is SimNode => Boolean(n));

  let targetKind: BoundSlots['targetKind'] = 'NONE';
  let targetActorId: string | null = null;
  let subjectActorId: string | null = null;
  let missingTargetLabel: string | null = null;
  let exitId: string | null = null;
  let assetId: string | null = null;
  let proofAssetId: string | null = null;

  // 3A. Reflexive detection FIRST (NEVER bind an enemy NPC!)
  const isReflexive = REFLEXIVE_REGEX.test(scoringClause);
  if (isReflexive) {
    targetKind = 'SELF';
  }

  // 3B. Scan ALL actor name mentions left-to-right (distinguish Recipient vs Subject)
  interface ActorMention {
    actor: SimActor;
    index: number;
    isLocal: boolean;
    matchedText: string;
  }
  const mentions: ActorMention[] = [];
  for (const actor of world.actors) {
    const fullIdx = findWholePhraseIndex(scoringClause, actor.name);
    if (fullIdx >= 0) {
      mentions.push({
        actor,
        index: fullIdx,
        isLocal: localActorIds.has(actor.id),
        matchedText: actor.name,
      });
      continue;
    }
    const parts = actor.name.split(/\s+/).filter((p) => p.length >= 3);
    let bestIdx = -1;
    let bestPart = '';
    for (const part of parts) {
      const idx = findWholePhraseIndex(scoringClause, part);
      if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestPart = part;
      }
    }
    if (bestIdx >= 0) {
      mentions.push({
        actor,
        index: bestIdx,
        isLocal: localActorIds.has(actor.id),
        matchedText: bestPart,
      });
    }
  }
  mentions.sort((a, b) => a.index - b.index);

  if (!isReflexive) {
    if (mentions.length >= 1) {
      const first = mentions[0];
      const second = mentions.find((m) => m.actor.id !== first.actor.id) ?? null;

      if (first.isLocal) {
        targetActorId = first.actor.id;
        targetKind = 'ACTOR';
      } else {
        targetActorId = null;
        missingTargetLabel = first.actor.name;
      }

      if (second) {
        subjectActorId = second.actor.id;
      } else if (!first.isLocal && SPEECH_CLAIM_REGEX.test(scoringClause)) {
        // E.g. "tell someone about Garrick" when Garrick is off-room
        subjectActorId = first.actor.id;
      }
    } else {
      // Check generic role mentions ("captain", "guard", "medic", "enforcer", etc.)
      let matchedRoleWord: string | null = null;
      let matchedRoleIndex = Infinity;
      for (const roleWord of GENERIC_ROLE_WORDS) {
        const idx = findWholePhraseIndex(scoringClause, roleWord);
        if (idx >= 0 && idx < matchedRoleIndex) {
          matchedRoleIndex = idx;
          matchedRoleWord = roleWord;
        }
      }

      if (matchedRoleWord) {
        const singular = matchedRoleWord.replace(/s$/, '');
        const localRoleActor = localActors.find((a) => {
          const roleNorm = normalizeForMatch(a.role);
          const facName = normalizeForMatch(
            world.factions.find((f) => f.id === a.factionId)?.name ?? ''
          );
          if (singular === 'leader') {
            const fac = world.factions.find((f) => f.id === a.factionId);
            return fac?.leaderId === a.id || roleNorm.includes('captain') || roleNorm.includes('chief');
          }
          return (
            roleNorm.includes(singular) ||
            (singular === 'guard' &&
              (roleNorm.includes('enforcer') ||
                roleNorm.includes('watch') ||
                roleNorm.includes('warden') ||
                roleNorm.includes('sentry'))) ||
            (singular === 'medic' && roleNorm.includes('surgeon')) ||
            (singular === 'engineer' &&
              (roleNorm.includes('mechanic') ||
                roleNorm.includes('rigmaster') ||
                roleNorm.includes('splicer') ||
                roleNorm.includes('tech'))) ||
            facName.includes(singular)
          );
        });

        if (localRoleActor) {
          targetActorId = localRoleActor.id;
          targetKind = 'ACTOR';
        } else {
          targetActorId = null;
          missingTargetLabel = matchedRoleWord;
        }
      } else if (
        localActors.length === 1 &&
        /\b(?:him|her|them|target|foe|enemy|rival)\b/i.test(scoringClause)
      ) {
        targetActorId = localActors[0].id;
        targetKind = 'ACTOR';
      }
    }
  }

  // 3C. Match connected exits ONLY (rejecting body parts like "head", "hand", "back")
  const clauseWithoutBodyParts = scoringClause.replace(BODY_PART_REGEX, ' ');
  const genericNodeWords = new Set([
    'bay',
    'row',
    'old',
    'high',
    'deck',
    'ward',
    'room',
    'ring',
    'core',
    'spine',
  ]);
  for (const exitNode of connectedExits) {
    if (findWholePhraseIndex(clauseWithoutBodyParts, exitNode.name) >= 0) {
      exitId = exitNode.id;
      break;
    }
  }
  if (!exitId) {
    for (const exitNode of connectedExits) {
      const tokens = normalizeForMatch(exitNode.name)
        .split(' ')
        .filter((t) => t.length >= 4 && !genericNodeWords.has(t));
      if (tokens.some((tok) => findWholePhraseIndex(clauseWithoutBodyParts, tok) >= 0)) {
        exitId = exitNode.id;
        break;
      }
    }
  }

  // 3D. Match assets (inventory + floor/local-held) and proofAssetId
  const localAssetPool: SimAsset[] = [
    ...playerInventory,
    ...world.assets.filter(
      (as) =>
        as.locationId === currentNode.id &&
        !playerInventory.some((inv) => inv.id === as.id)
    ),
  ];

  let matchedAsset: SimAsset | null = null;
  for (const asset of localAssetPool) {
    const baseName = asset.name.replace(/\(.*?\)/g, ' ').trim();
    if (
      findWholePhraseIndex(scoringClause, asset.name) >= 0 ||
      (baseName.length >= 4 && findWholePhraseIndex(scoringClause, baseName) >= 0)
    ) {
      matchedAsset = asset;
      break;
    }
  }
  if (!matchedAsset) {
    const genericAssetWords = new Set([
      'with',
      'from',
      'stolen',
      'heavy',
      'master',
      'forged',
      'tampered',
      'encrypted',
      'wax',
      'sealed',
    ]);
    for (const asset of localAssetPool) {
      const tokens = normalizeForMatch(asset.name.replace(/\(.*?\)/g, ' '))
        .split(' ')
        .filter((t) => t.length >= 4 && !genericAssetWords.has(t));
      if (tokens.some((tok) => findWholePhraseIndex(scoringClause, tok) >= 0)) {
        matchedAsset = asset;
        break;
      }
    }
  }
  if (matchedAsset) {
    assetId = matchedAsset.id;
  }

  // Proof asset binding for targetActor or subjectActor
  const targetActorObj = targetActorId
    ? world.actors.find((a) => a.id === targetActorId) ?? null
    : null;
  const subjectActorObj = subjectActorId
    ? world.actors.find((a) => a.id === subjectActorId) ?? null
    : null;

  const proofCandidateActor = subjectActorObj ?? targetActorObj;
  if (proofCandidateActor) {
    const foundProof =
      playerInventory.find((as) => isClueMatchingActor(as, proofCandidateActor)) ??
      localAssetPool.find(
        (as) => as.ownerActorId === null && isClueMatchingActor(as, proofCandidateActor)
      ) ??
      null;
    if (foundProof) {
      proofAssetId = foundProof.id;
      if (!assetId) assetId = foundProof.id;
    }
  } else if (
    matchedAsset &&
    (matchedAsset.originEventId !== null || matchedAsset.tags.includes('leverage'))
  ) {
    proofAssetId = matchedAsset.id;
    if (matchedAsset.subjectActorId && !targetActorId && !isReflexive) {
      const localSubj = localActors.find((a) => a.id === matchedAsset!.subjectActorId);
      if (localSubj) {
        targetActorId = localSubj.id;
        targetKind = 'ACTOR';
      }
    }
  }

  // Finalize targetKind if not SELF or ACTOR
  if (targetKind === 'NONE') {
    if (exitId && !stayInRoom) {
      targetKind = 'EXIT';
    } else if (ENV_OBJECT_REGEX.test(scoringClause)) {
      targetKind = 'ENV';
    } else if (assetId) {
      targetKind = 'ASSET';
    }
  }

  // --- 4. ANONYMIZED SKELETON (ZERO world-specific proper nouns survive!) ---
  let skeleton = scoringClause;

  // Replace reflexive terms first
  if (isReflexive) {
    skeleton = skeleton.replace(
      /\b(?:myself|my\s+own(?:\s+(?:head|chest|throat|face|temple|hand|arm|leg|body))?|my\s+(?:head|chest|throat|face|temple)|self)\b/gi,
      '[SELF]'
    );
  }

  // Replace target & subject actor names (full, first, last)
  if (targetActorObj) {
    skeleton = replaceWholePhrase(skeleton, targetActorObj.name, '[TARGET]');
    for (const part of targetActorObj.name.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[TARGET]');
    }
  }
  if (subjectActorObj) {
    skeleton = replaceWholePhrase(skeleton, subjectActorObj.name, '[SUBJECT]');
    for (const part of subjectActorObj.name.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[SUBJECT]');
    }
  }
  if (missingTargetLabel) {
    skeleton = replaceWholePhrase(skeleton, missingTargetLabel, '[TARGET]');
    for (const part of missingTargetLabel.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[TARGET]');
    }
  }

  // Scrub ANY remaining world actor names so zero proper nouns leak
  for (const actor of world.actors) {
    skeleton = replaceWholePhrase(skeleton, actor.name, '[SUBJECT]');
    for (const part of actor.name.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[SUBJECT]');
    }
  }

  // Replace connected exit name -> [EXIT], current room -> [ROOM], other nodes -> [ROOM]
  const exitObj = exitId ? connectedExits.find((e) => e.id === exitId) ?? null : null;
  if (exitObj) {
    skeleton = replaceWholePhrase(skeleton, exitObj.name, '[EXIT]');
    const exitTokens = normalizeForMatch(exitObj.name)
      .split(' ')
      .filter((t) => t.length >= 4 && !genericNodeWords.has(t));
    for (const tok of exitTokens) {
      skeleton = replaceWholePhrase(skeleton, tok, '[EXIT]');
    }
  }
  skeleton = replaceWholePhrase(skeleton, currentNode.name, '[ROOM]');
  for (const node of world.nodes) {
    if (node.id === exitId || node.id === currentNode.id) continue;
    skeleton = replaceWholePhrase(skeleton, node.name, '[ROOM]');
  }

  // Replace faction names -> [FACTION]
  for (const fac of world.factions) {
    skeleton = replaceWholePhrase(skeleton, fac.name, '[FACTION]');
  }

  // Replace matched asset & proof asset names -> [ASSET]
  const assetsToScrub = [matchedAsset, proofAssetId ? localAssetPool.find((a) => a.id === proofAssetId) ?? null : null].filter(
    (a): a is SimAsset => Boolean(a)
  );
  for (const as of assetsToScrub) {
    const baseName = as.name.replace(/\(.*?\)/g, ' ').trim();
    skeleton = replaceWholePhrase(skeleton, as.name, '[ASSET]');
    if (baseName.length >= 4) {
      skeleton = replaceWholePhrase(skeleton, baseName, '[ASSET]');
    }
  }

  // Normalize casing (keep universal tokens uppercase, everything else lowercase)
  const anonymizedSkeleton = skeleton
    .toLowerCase()
    .replace(/\[(self|target|subject|exit|asset|room|faction)\]/g, (_, tok: string) => `[${tok.toUpperCase()}]`)
    .replace(/\s+/g, ' ')
    .trim();

  // --- 5. COMPACT SYNTAX FEATURES ---
  const syntaxFeatures: string[] = [];
  if (targetKind === 'SELF') syntaxFeatures.push('feat:self_target');
  if (targetActorId !== null) syntaxFeatures.push('feat:target_in_room');
  if (missingTargetLabel !== null && targetActorId === null) syntaxFeatures.push('feat:target_missing');
  if (subjectActorId !== null) syntaxFeatures.push('feat:has_subject');
  if (exitId !== null) syntaxFeatures.push('feat:has_exit');
  if (assetId !== null) syntaxFeatures.push('feat:has_asset');
  if (proofAssetId !== null) syntaxFeatures.push('feat:has_proof');
  if (holdFire) syntaxFeatures.push('feat:hold_fire');
  if (stealthy) syntaxFeatures.push('feat:stealthy');
  if (nonLethal) syntaxFeatures.push('feat:non_lethal');
  if (stayInRoom) syntaxFeatures.push('feat:stay_in_room');
  if (
    playerInventory.some(
      (a) => a.kind === 'WEAPON' || a.tags.includes('lethal')
    )
  ) {
    syntaxFeatures.push('feat:has_weapon');
  }
  if (
    currentNode.tags.some((t) =>
      ['pressurized', 'ventable', 'flammable', 'conductive', 'sealed'].includes(t)
    )
  ) {
    syntaxFeatures.push('feat:env_tags');
  }

  return {
    attemptClause,
    strippedOutcomeClause,
    slots: {
      agent: 'PLAYER',
      targetKind,
      targetActorId,
      subjectActorId,
      missingTargetLabel,
      exitId,
      assetId,
      proofAssetId,
      restraints: {
        holdFire,
        nonLethal,
        stealthy,
        stayInRoom,
      },
    },
    anonymizedSkeleton,
    syntaxFeatures,
  };
}
