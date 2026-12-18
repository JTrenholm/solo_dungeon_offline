import type { BoundSlots, SimActor, SimAsset, SimNode, SimWorld } from './types';

export interface FirewallParseResult {
  attemptClause: string;
  strippedOutcomeClause: string | null;
  slots: BoundSlots;
  anonymizedSkeleton: string;
  syntaxFeatures: string[];
}

// Step 0: Neutralize literal bracketed placeholder tokens BEFORE entity/reflexive matching
const LITERAL_PLACEHOLDER_TOKEN_REGEX =
  /\[(SELF|TARGET|SUBJECT|EXIT|ASSET|ROOM|FACTION)\]/gi;

// Expanded godmoding & forced-outcome strippers (match earliest tail)
const OUTCOME_TAIL_PATTERNS: RegExp[] = [
  /,?\s*\b(?:so\s+that\b.*|so\s+(?:they|he|she|it|everyone|the\s+\w+)\b.*|in\s+order\s+that\b.*|making\s+(?:them|him|her|everyone|the\s+\w+)\b.*|causing\s+(?:them|him|her|everyone|the\s+\w+)\b.*|until\s+(?:they|he|she|everyone)\b.*)$/i,
  /,?\s*\b(?:and|then|until)\s+(?:every\s+\w+|everyone|all\s+(?:the\s+)?\w+|he|she|they|the\s+\w+)\s+(?:immediately\s+|instantly\s+)?(?:drops?\s+dead|dies?|falls?\s+dead|surrenders?|hands?\s+it\s+over|hands?\s+over|gives?\s+up|drops?\s+(?:his|her|their)\s+\w+|drops?|shoots?|kills?|fights?|flees?|runs?\s+away|explodes?|blows?\s+up|panics?|folds?|collapses?)\b.*$/i,
  /,?\s*\b(?:and|then)\s+(?:i\s+)?(?:find|get|gain|loot|receive|discover|spawn)\s+(?:\d[\d,]*\s*(?:credits?|coins?|gold|cash|money)|all\s+(?:his|her|their)\s+gear)\b.*$/i,
];

const REFLEXIVE_REGEX =
  /\b(?:myself|my\s+own(?:\s+(?:head|chest|throat|face|temple|hand|arm|leg|body))?|my\s+(?:head|chest|throat|face|temple)|self)\b/i;

const BODY_PART_REGEX =
  /\b(?:his|her|their|the|my|at|to|in|on|behind|into)\s+(?:head|hand|hands|back|arm|arms|chest|face|neck|throat|shoulder|leg|legs|eye|eyes|foot|feet|temple)\b/gi;

const NON_VIOLENT_BODY_EMOTE_REGEX =
  /\b(?:scratch(?:ing)?\s+my\s+head|shak(?:e|ing)\s+my\s+head|nod(?:ding)?\s+my\s+head|rub(?:bing)?\s+my\s+(?:eyes|temples|head)|clear(?:ing)?\s+my\s+head|bit(?:e|ing)\s+my\s+lip)\b/gi;

const SELF_TALK_REGEX =
  /\b(?:tell(?:ing)?|remind(?:ing)?|talk(?:ing)?\s+to|whisper(?:ing)?\s+to|steady(?:ing)?|calm(?:ing)?)\s+myself\b/gi;

const BACK_UP_POSTURE_REGEX =
  /\b(?:back(?:ing)?\s+up\s+(?:against|from|to)|step(?:ping)?\s+back(?:\s+(?:against|from|to))?)\b/gi;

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
  /\b(?:tell|talk|speak|ask|chat|question|interrogate|confront|greet|gossip|spread|warn|inform|accuse|frame|rat|tip\s+off|whisper|report|claim|say\s+to|reveal\s+to|convince|alert|snitch|expose|blab|leak)\b/i;

const PRESENT_PERSON_REF_REGEX =
  /\b(him|her|them|person|guy|woman|man|contact|stranger|someone|target|foe|enemy|rival)\b/i;

const ROLE_STOP_WORDS = new Set([
  'high',
  'corp',
  'free',
  'iron',
  'dark',
  'deep',
  'gold',
  'deck',
  'dock',
  'crew',
  'ship',
  'city',
  'void',
  'star',
  'neon',
  'duke',
]);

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
 * Step 0: Sanitize literal bracketed placeholder tokens in user text so
 * input like "I tell [TARGET] to shoot [SELF] at [EXIT]" can NEVER spoof slots or emit [[SELF]].
 */
function sanitizeLiteralPlaceholderTokens(raw: string): string {
  return raw.replace(LITERAL_PLACEHOLDER_TOKEN_REGEX, (_match, tok: string) => {
    const upper = tok.toUpperCase();
    if (upper === 'EXIT' || upper === 'ROOM') return 'nowhere';
    if (upper === 'ASSET') return 'nothing';
    if (upper === 'FACTION') return 'the group';
    return 'redacted';
  });
}

/**
 * Deterministically trim an anonymized skeleton to <= 180 chars on a clean word boundary
 * without ever slicing a [TOKEN] placeholder in half.
 */
function trimSkeletonAtWordBoundary(skeleton: string, maxLen = 180): string {
  if (skeleton.length <= maxLen) return skeleton;
  const words = skeleton.split(' ');
  const out: string[] = [];
  let len = 0;
  for (const w of words) {
    if (!w) continue;
    const nextLen = len === 0 ? w.length : len + 1 + w.length;
    if (nextLen > maxLen) break;
    out.push(w);
    len = nextLen;
  }
  return out.join(' ').trim();
}

/**
 * Layer 1: Attempt-Only Clause & Role Firewall.
 * 0. Neutralizes literal bracketed placeholder tokens ([SELF], [TARGET], etc.)
 * 1. Strips outcome-forcing & godmode tails ("so they kill each other", "and every pirate drops dead", etc.)
 * 2. Normalizes non-violent idioms & compound phrases before verb/reflexive scoring
 * 3. Extracts negations & restraints BEFORE verb/entity scoring
 * 4. Strictly binds SELF vs local Recipient (targetActorId) vs Subject (subjectActorId), Exits, and Assets
 * 5. Emits a proper-noun-free, <=180-char anonymizedSkeleton + compact syntaxFeatures for Layer 2
 */
export function parseAttemptFirewall(
  rawInput: string,
  world: SimWorld,
  playerNodeId: string,
  playerInventory: SimAsset[] = []
): FirewallParseResult {
  // --- 0. LITERAL BRACKET TOKEN SANITIZER ---
  const sanitizedRaw = sanitizeLiteralPlaceholderTokens((rawInput ?? '').trim().slice(0, 400));

  // --- 1. EXPANDED OUTCOME & GODMODE STRIPPING ---
  let attemptClause = sanitizedRaw;
  let strippedOutcomeClause: string | null = null;

  let earliestIdx = -1;
  let earliestTail = '';
  for (const rx of OUTCOME_TAIL_PATTERNS) {
    const match = rx.exec(sanitizedRaw);
    if (match && match.index > 2) {
      if (earliestIdx === -1 || match.index < earliestIdx) {
        earliestIdx = match.index;
        earliestTail = match[0];
      }
    }
  }
  if (earliestIdx > 2) {
    const candidateAttempt = sanitizedRaw
      .slice(0, earliestIdx)
      .replace(/[,\s;]+$/, '')
      .trim();
    const candidateTail = earliestTail.replace(/^[,\s]+/, '').trim();
    if (candidateAttempt.length >= 3 && candidateTail.length >= 3) {
      attemptClause = candidateAttempt;
      strippedOutcomeClause = candidateTail;
    }
  }

  // --- 2. IDIOMATIC VERB-PHRASE NORMALIZER (before restraint & reflexive binding) ---
  let normalizedAttempt = attemptClause;
  let selfTalk = false;
  let backUpPosture = false;

  // Compound fire- modifiers that are NOT firearm STRIKE
  normalizedAttempt = normalizedAttempt
    .replace(/\bfire[\s-]breathing\b/gi, 'flame breathing')
    .replace(/\bfire\s+alarm\b/gi, 'deck alarm')
    .replace(/\bfire\s+extinguisher\b/gi, 'foam extinguisher');

  // Non-violent English idioms with combat-sounding verbs
  normalizedAttempt = normalizedAttempt
    .replace(/\b(?:kill(?:ing)?\s+time|pass(?:ing)?\s+the\s+time|bid(?:e|ing)\s+my\s+time)\b/gi, 'wait quietly')
    .replace(/\bshoot(?:ing)?\s+a\s+(?:(?:quick|brief|fast|sharp|sideways)\s+)?(?:glance|look)\b/gi, 'glance')
    .replace(/\bfire\s+up\s+(?:the\s+)?/gi, 'start up ');

  // Non-violent body emotes (prevent SELF binding & STRIKE/TRAVERSE misfire)
  normalizedAttempt = normalizedAttempt.replace(NON_VIOLENT_BODY_EMOTE_REGEX, 'ponder quietly');

  // Self-talk ("tell myself to stay calm", "remind myself", etc.)
  if (SELF_TALK_REGEX.test(normalizedAttempt)) {
    selfTalk = true;
    SELF_TALK_REGEX.lastIndex = 0;
    normalizedAttempt = normalizedAttempt.replace(SELF_TALK_REGEX, 'steady myself');
  }
  SELF_TALK_REGEX.lastIndex = 0;

  // Tactical backing up against a wall (posture, NOT room exit TRAVERSE)
  if (BACK_UP_POSTURE_REGEX.test(normalizedAttempt)) {
    backUpPosture = true;
    BACK_UP_POSTURE_REGEX.lastIndex = 0;
    normalizedAttempt = normalizedAttempt.replace(BACK_UP_POSTURE_REGEX, 'crouch from cover against');
  }
  BACK_UP_POSTURE_REGEX.lastIndex = 0;

  // --- 3. NEGATION & RESTRAINT EXTRACTION (before verb/entity scoring) ---
  let working = normalizedAttempt;
  let holdFire = false;
  let nonLethal = false;
  let stealthy = false;
  let stayInRoom = backUpPosture;

  const restraintRules: Array<{
    regex: RegExp;
    onMatch: () => void;
    strip: boolean;
  }> = [
    {
      regex:
        /\b(?:without\s+(?:actually\s+)?(?:firing|shooting|attacking|striking|pulling\s+the\s+trigger|opening\s+fire)|not\s+(?:yet\s+)?(?:firing|shooting|attacking|opening\s+fire)|(?:definitely\s+)?(?:do\s+not|don'?t)\s+(?:fire|shoot|attack|harm|hurt|strike|open\s+fire|pull\s+the\s+trigger)|hold(?:ing)?\s+(?:my\s+)?fire|no\s+shots?\s+fired)\b/gi,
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
  const scoringClause = working.replace(/\s+/g, ' ').trim() || normalizedAttempt;

  // --- 4. ROLE & ENTITY SLOT BINDING ---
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
  let matchedTargetSurface: string | null = null;
  let exitId: string | null = null;
  let assetId: string | null = null;
  let proofAssetId: string | null = null;

  // 4A. Reflexive detection FIRST (NEVER bind an enemy NPC!)
  const isReflexive = selfTalk || REFLEXIVE_REGEX.test(scoringClause);
  if (isReflexive) {
    targetKind = 'SELF';
  }

  // 4B. Scan ALL actor name mentions left-to-right (distinguish Recipient vs Subject)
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
        subjectActorId = first.actor.id;
      }
    } else {
      // 4B-2. Match partial role words directly against living local actors' role titles FIRST
      let localByRoleToken: { actor: SimActor; token: string; index: number } | null = null;
      for (const actor of localActors) {
        const roleTokens = normalizeForMatch(actor.role)
          .split(' ')
          .filter((t) => t.length >= 4 && !ROLE_STOP_WORDS.has(t));
        for (const tok of roleTokens) {
          const idx = findWholePhraseIndex(scoringClause, tok);
          if (idx >= 0 && (!localByRoleToken || idx < localByRoleToken.index)) {
            localByRoleToken = { actor, token: tok, index: idx };
          }
        }
      }

      if (localByRoleToken) {
        targetActorId = localByRoleToken.actor.id;
        targetKind = 'ACTOR';
        matchedTargetSurface = localByRoleToken.token;
      } else {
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
              return (
                fac?.leaderId === a.id || roleNorm.includes('captain') || roleNorm.includes('chief')
              );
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
            matchedTargetSurface = matchedRoleWord;
          } else {
            targetActorId = null;
            missingTargetLabel = matchedRoleWord;
          }
        } else if (localActors.length >= 1) {
          const refMatch = PRESENT_PERSON_REF_REGEX.exec(scoringClause);
          if (refMatch) {
            const chosen = localActors.find((a) => a.status === 'FREE') ?? localActors[0];
            targetActorId = chosen.id;
            targetKind = 'ACTOR';
            matchedTargetSurface = refMatch[1];
          }
        }
      }
    }
  }

  // 4C. Match connected exits ONLY (rejecting body parts like "head", "hand", "back")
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

  // 4D. Match assets (inventory + floor/local-held) and proofAssetId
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

  // --- 5. ANONYMIZED SKELETON (ZERO world-specific proper nouns survive, <= 180 chars!) ---
  let skeleton = scoringClause;

  if (isReflexive) {
    skeleton = skeleton.replace(
      /\b(?:myself|my\s+own(?:\s+(?:head|chest|throat|face|temple|hand|arm|leg|body))?|my\s+(?:head|chest|throat|face|temple)|self)\b/gi,
      '[SELF]'
    );
  }

  if (targetActorObj) {
    skeleton = replaceWholePhrase(skeleton, targetActorObj.name, '[TARGET]');
    for (const part of targetActorObj.name.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[TARGET]');
    }
    if (matchedTargetSurface) {
      skeleton = replaceWholePhrase(skeleton, matchedTargetSurface, '[TARGET]');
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

  for (const actor of world.actors) {
    skeleton = replaceWholePhrase(skeleton, actor.name, '[SUBJECT]');
    for (const part of actor.name.split(/\s+/)) {
      if (part.length >= 3) skeleton = replaceWholePhrase(skeleton, part, '[SUBJECT]');
    }
  }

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

  for (const fac of world.factions) {
    skeleton = replaceWholePhrase(skeleton, fac.name, '[FACTION]');
  }

  const assetsToScrub = [
    matchedAsset,
    proofAssetId ? localAssetPool.find((a) => a.id === proofAssetId) ?? null : null,
  ].filter((a): a is SimAsset => Boolean(a));
  for (const as of assetsToScrub) {
    const baseName = as.name.replace(/\(.*?\)/g, ' ').trim();
    skeleton = replaceWholePhrase(skeleton, as.name, '[ASSET]');
    if (baseName.length >= 4) {
      skeleton = replaceWholePhrase(skeleton, baseName, '[ASSET]');
    }
  }

  const normalizedSkeleton = skeleton
    .toLowerCase()
    .replace(
      /\[(self|target|subject|exit|asset|room|faction)\]/g,
      (_, tok: string) => `[${tok.toUpperCase()}]`
    )
    .replace(/\s+/g, ' ')
    .trim();

  // Clean 180-char word-boundary cap (never slices a [TOKEN] placeholder)
  const anonymizedSkeleton = trimSkeletonAtWordBoundary(normalizedSkeleton, 180);

  // --- 6. COMPACT SYNTAX FEATURES ---
  const syntaxFeatures: string[] = [];
  if (targetKind === 'SELF') syntaxFeatures.push('feat:self_target');
  if (selfTalk) syntaxFeatures.push('feat:self_talk');
  if (targetActorId !== null) syntaxFeatures.push('feat:target_in_room');
  if (missingTargetLabel !== null && targetActorId === null) {
    syntaxFeatures.push('feat:target_missing');
  }
  if (subjectActorId !== null) syntaxFeatures.push('feat:has_subject');
  if (exitId !== null) syntaxFeatures.push('feat:has_exit');
  if (assetId !== null) syntaxFeatures.push('feat:has_asset');
  if (proofAssetId !== null) syntaxFeatures.push('feat:has_proof');
  if (holdFire) syntaxFeatures.push('feat:hold_fire');
  if (stealthy) syntaxFeatures.push('feat:stealthy');
  if (nonLethal) syntaxFeatures.push('feat:non_lethal');
  if (stayInRoom) syntaxFeatures.push('feat:stay_in_room');
  if (playerInventory.some((a) => a.kind === 'WEAPON' || a.tags.includes('lethal'))) {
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
        selfTalk,
      },
    },
    anonymizedSkeleton,
    syntaxFeatures,
  };
}
