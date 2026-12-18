import baseWeightsRaw from './brainWeights.json';
import { parseAttemptFirewall } from './clauseFirewall';
import { generateWorld } from './historySim';
import type {
  BrainFeedbackSample,
  BrainPackExport,
  SimAsset,
  StimulusType,
} from './types';

export const STIMULUS_TYPES: readonly StimulusType[] = [
  'STRIKE',
  'DELIVER_CLAIM',
  'COERCE',
  'OFFER_DEAL',
  'STEALTH_POSITION',
  'INSPECT',
  'MANIPULATE_ENV',
  'TRANSFER_ITEM',
  'TRAVERSE',
  'RECOVER_PREP',
] as const;

interface BrainWeightsFile {
  version: number;
  bias: Record<StimulusType, number>;
  weights: Record<string, Partial<Record<StimulusType, number>>>;
}

const BASE_WEIGHTS = baseWeightsRaw as BrainWeightsFile;

export type BrainSource = 'base-weights' | 'base+delta' | 'hybrid-minilm';

export interface StimulusClassification {
  stimulus: StimulusType;
  confidence: number;
  scores: Record<StimulusType, number>;
  features: string[];
  brainSource: BrainSource;
  lowEvidence?: boolean;
  matchedLexicalWeight?: number;
}

export interface BrainStats {
  sampleCount: number;
  goldCount: number;
  silverCount: number;
  deltaFeatureCount: number;
  hasLocalDeltas: boolean;
}

export interface BrainRegressionCaseResult {
  name: string;
  input: string;
  expectedStimulus: StimulusType;
  actualStimulus: StimulusType;
  passed: boolean;
  details: string;
}

export interface BrainRegressionSummary {
  passed: number;
  failed: number;
  total: number;
  results: BrainRegressionCaseResult[];
}

const BRAIN_DB_NAME = 'pg_brain_v1';
const BRAIN_DB_VERSION = 1;
const STORE_DELTAS = 'deltas';
const STORE_SAMPLES = 'samples';
const LS_FALLBACK_KEY = 'pg_brain_v1_fallback';
const MAX_SAMPLES = 500;
const DELTA_CLAMP = 2.5;
const GOLD_STEP = 0.35;
const SILVER_STEP = 0.1;

// In-memory hot cache for < 1 ms synchronous inference
let localDeltaCache: Record<string, Partial<Record<StimulusType, number>>> = {};
let localSamplesCache: BrainFeedbackSample[] = [];
let hydratedFromStorage = false;
let brainDbPromise: Promise<IDBDatabase> | null = null;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function openBrainDb(): Promise<IDBDatabase> {
  if (brainDbPromise) return brainDbPromise;
  brainDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(BRAIN_DB_NAME, BRAIN_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DELTAS)) {
        db.createObjectStore(STORE_DELTAS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SAMPLES)) {
        db.createObjectStore(STORE_SAMPLES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open pg_brain_v1'));
  });
  return brainDbPromise;
}

function saveFallbackToLocalStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      LS_FALLBACK_KEY,
      JSON.stringify({ deltas: localDeltaCache, samples: localSamplesCache })
    );
  } catch {
    // Ignore private mode / quota errors
  }
}

function loadFallbackFromLocalStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      deltas?: Record<string, Partial<Record<StimulusType, number>>>;
      samples?: BrainFeedbackSample[];
    };
    if (parsed.deltas && typeof parsed.deltas === 'object') {
      localDeltaCache = parsed.deltas;
    }
    if (Array.isArray(parsed.samples)) {
      localSamplesCache = parsed.samples.slice(-MAX_SAMPLES);
    }
  } catch {
    // Ignore parse errors
  }
}

export async function hydrateLocalBrain(): Promise<void> {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  try {
    const db = await openBrainDb();
    const [deltaRow, samples] = await Promise.all([
      new Promise<{ id: string; deltas: Record<string, Partial<Record<StimulusType, number>>> } | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_DELTAS, 'readonly');
          const req = tx.objectStore(STORE_DELTAS).get('singleton');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }
      ),
      new Promise<BrainFeedbackSample[]>((resolve, reject) => {
        const tx = db.transaction(STORE_SAMPLES, 'readonly');
        const req = tx.objectStore(STORE_SAMPLES).getAll();
        req.onsuccess = () => resolve((req.result as BrainFeedbackSample[]) ?? []);
        req.onerror = () => reject(req.error);
      }),
    ]);
    if (deltaRow?.deltas) {
      localDeltaCache = deltaRow.deltas;
    }
    if (samples.length > 0) {
      localSamplesCache = samples
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-MAX_SAMPLES);
    }
  } catch {
    loadFallbackFromLocalStorage();
  }
}

async function persistBrainState(): Promise<void> {
  try {
    const db = await openBrainDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_DELTAS, STORE_SAMPLES], 'readwrite');
      tx.objectStore(STORE_DELTAS).put({ id: 'singleton', deltas: localDeltaCache });
      const sampleStore = tx.objectStore(STORE_SAMPLES);
      sampleStore.clear();
      for (const s of localSamplesCache) {
        sampleStore.put(s);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed persisting pg_brain_v1'));
    });
  } catch {
    saveFallbackToLocalStorage();
  }
}

// Kick off background hydration in browser contexts without blocking inference
if (typeof indexedDB !== 'undefined') {
  void hydrateLocalBrain();
}

const STOP_WORDS = new Set([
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
  'was',
  'be',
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
  'as',
  'if',
  'then',
  'up',
  'out',
  'so',
  'do',
  'does',
]);

function stemToKnownLexicon(tok: string): string | null {
  if (tok.length < 4 || tok.startsWith('[') || STOP_WORDS.has(tok)) return null;
  if (BASE_WEIGHTS.weights[tok] || localDeltaCache[tok]) return null;

  const candidates: string[] = [];
  if (tok.endsWith('ing') && tok.length >= 6) {
    const base = tok.slice(0, -3);
    candidates.push(base, `${base}e`);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      candidates.push(base.slice(0, -1));
    }
  } else if (tok.endsWith('ied') && tok.length >= 5) {
    candidates.push(`${tok.slice(0, -3)}y`);
  } else if (tok.endsWith('ed') && tok.length >= 5) {
    const base = tok.slice(0, -2);
    candidates.push(base, `${base}e`);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      candidates.push(base.slice(0, -1));
    }
  } else if (tok.endsWith('es') && tok.length >= 5) {
    candidates.push(tok.slice(0, -2), tok.slice(0, -1));
  } else if (tok.endsWith('s') && tok.length >= 4 && !tok.endsWith('ss')) {
    candidates.push(tok.slice(0, -1));
  }

  for (const cand of candidates) {
    if (cand.length < 3) continue;
    if (
      BASE_WEIGHTS.weights[cand] ||
      localDeltaCache[cand] ||
      BASE_WEIGHTS.weights[`${cand} [TARGET]`]
    ) {
      return cand;
    }
  }
  return null;
}

/**
 * Extracts deterministic unigram stems, meaningful bigrams (including universal role tokens),
 * and structural `feat:*` tags from an anonymized skeleton.
 */
export function extractBrainFeatures(
  skeleton: string,
  syntaxFeatures: string[]
): string[] {
  const cleaned = skeleton
    .replace(/([a-z0-9])'s\b/gi, '$1')
    .replace(/[^a-z0-9\[\]\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = cleaned
    .split(' ')
    .filter(Boolean)
    .map((tok) =>
      /^\[(SELF|TARGET|SUBJECT|EXIT|ASSET|ROOM|FACTION)\]$/i.test(tok)
        ? tok.toUpperCase()
        : tok.toLowerCase()
    );

  const features = new Set<string>();
  const contentTokens: string[] = [];
  const stemmedContentTokens: string[] = [];

  for (const tok of rawTokens) {
    if (tok.startsWith('[')) {
      features.add(tok);
      contentTokens.push(tok);
      stemmedContentTokens.push(tok);
      continue;
    }
    if (tok.length >= 2) {
      features.add(tok);
      const stem = stemToKnownLexicon(tok);
      if (stem && (BASE_WEIGHTS.weights[stem] || localDeltaCache[stem])) {
        features.add(stem);
      }
      if (!STOP_WORDS.has(tok)) {
        contentTokens.push(tok);
        stemmedContentTokens.push(stem ?? tok);
      }
    }
  }

  // Adjacent raw bigrams (captures phrases like "pick up", "take aim", "from cover", "slip into")
  for (let i = 0; i < rawTokens.length - 1; i++) {
    features.add(`${rawTokens[i]} ${rawTokens[i + 1]}`);
  }

  // Content-only bigrams (captures "tell [TARGET]", "shoot [SELF]", "pressure seal")
  for (let i = 0; i < contentTokens.length - 1; i++) {
    features.add(`${contentTokens[i]} ${contentTokens[i + 1]}`);
  }

  // Stemmed content bigrams (only if present in lexicon, e.g. "cornering [TARGET]" -> "corner [TARGET]")
  for (let i = 0; i < stemmedContentTokens.length - 1; i++) {
    const bg = `${stemmedContentTokens[i]} ${stemmedContentTokens[i + 1]}`;
    if (BASE_WEIGHTS.weights[bg] || localDeltaCache[bg]) {
      features.add(bg);
    }
  }

  for (const feat of syntaxFeatures) {
    if (feat.startsWith('feat:')) {
      features.add(feat);
    }
  }

  return Array.from(features);
}

/**
 * Pure < 1 ms linear classifier inference combining `brainWeights.json` + local deltas + optional MiniLM vector.
 */
export function classifyStimulus(
  skeleton: string,
  syntaxFeatures: string[],
  optionalMiniLmVector?: Partial<Record<StimulusType, number>> | null
): StimulusClassification {
  const features = extractBrainFeatures(skeleton, syntaxFeatures);
  const logits: Record<StimulusType, number> = { ...BASE_WEIGHTS.bias };

  let usedLocalDelta = false;
  let matchedLexicalWeight = 0;

  for (const feat of features) {
    const isLexicalToken = !feat.startsWith('feat:') && !/^\[[A-Z]+\]$/.test(feat);

    const baseRow = BASE_WEIGHTS.weights[feat];
    if (baseRow) {
      let maxPositiveInRow = 0;
      for (const st of STIMULUS_TYPES) {
        const w = baseRow[st];
        if (typeof w === 'number') {
          logits[st] += w;
          if (w > maxPositiveInRow) maxPositiveInRow = w;
        }
      }
      if (isLexicalToken && maxPositiveInRow > 0) {
        matchedLexicalWeight += maxPositiveInRow;
      }
    }

    const deltaRow = localDeltaCache[feat];
    if (deltaRow) {
      let maxPositiveDelta = 0;
      for (const st of STIMULUS_TYPES) {
        const dw = deltaRow[st];
        if (typeof dw === 'number' && dw !== 0) {
          const clampedDw = clamp(dw, -DELTA_CLAMP, DELTA_CLAMP);
          logits[st] += clampedDw;
          usedLocalDelta = true;
          if (clampedDw > maxPositiveDelta) maxPositiveDelta = clampedDw;
        }
      }
      if (isLexicalToken && maxPositiveDelta > 0) {
        matchedLexicalWeight += maxPositiveDelta;
      }
    }
  }

  let usedMiniLm = false;
  if (optionalMiniLmVector) {
    for (const st of STIMULUS_TYPES) {
      const score = optionalMiniLmVector[st];
      if (typeof score === 'number' && Number.isFinite(score)) {
        logits[st] += score * 1.4;
        usedMiniLm = true;
      }
    }
  }

  // Softmax normalization
  const maxLogit = Math.max(...STIMULUS_TYPES.map((st) => logits[st]));
  const expMap = {} as Record<StimulusType, number>;
  let sumExp = 0;
  for (const st of STIMULUS_TYPES) {
    const ex = Math.exp(logits[st] - maxLogit);
    expMap[st] = ex;
    sumExp += ex;
  }

  const scores = {} as Record<StimulusType, number>;
  let bestStimulus: StimulusType = 'INSPECT';
  let bestProb = -1;
  for (const st of STIMULUS_TYPES) {
    const prob = sumExp > 0 ? expMap[st] / sumExp : 0.1;
    scores[st] = Math.round(prob * 1000) / 1000;
    if (prob > bestProb) {
      bestProb = prob;
      bestStimulus = st;
    }
  }

  const hasForcingEntitySlot =
    syntaxFeatures.includes('feat:self_talk') ||
    syntaxFeatures.includes('feat:hold_fire') ||
    syntaxFeatures.includes('feat:has_exit') ||
    syntaxFeatures.includes('feat:has_subject') ||
    syntaxFeatures.includes('feat:has_proof') ||
    syntaxFeatures.includes('feat:target_in_room') ||
    syntaxFeatures.includes('feat:has_asset');

  // OOD Evidence Gate: empty/whitespace, gibberish, pure flavor emotes, or out-of-setting fantasy verbs
  const isLowEvidence =
    skeleton.trim().length === 0 ||
    (matchedLexicalWeight < 0.45 && !syntaxFeatures.includes('feat:self_talk')) ||
    (bestProb < 0.25 && matchedLexicalWeight < 1.5 && !hasForcingEntitySlot);

  const finalStimulus: StimulusType = isLowEvidence
    ? syntaxFeatures.includes('feat:self_target')
      ? 'RECOVER_PREP'
      : 'INSPECT'
    : bestStimulus;

  const finalConfidence = isLowEvidence
    ? Math.round(Math.min(bestProb, 0.28) * 1000) / 1000
    : Math.round(bestProb * 1000) / 1000;

  const brainSource: BrainSource = usedMiniLm
    ? 'hybrid-minilm'
    : usedLocalDelta
      ? 'base+delta'
      : 'base-weights';

  return {
    stimulus: finalStimulus,
    confidence: finalConfidence,
    scores,
    features,
    brainSource,
    lowEvidence: isLowEvidence,
    matchedLexicalWeight: Math.round(matchedLexicalWeight * 100) / 100,
  };
}

const VALID_ANON_TOKEN_REGEX = /^\[(SELF|TARGET|SUBJECT|EXIT|ASSET|ROOM|FACTION)\]$/;

function isSkeletonProperlyAnonymized(skeleton: string): boolean {
  if (!skeleton || skeleton.trim().length < 2 || skeleton.length > 180) {
    return false;
  }
  const tokens = skeleton.trim().split(/\s+/);
  for (const tok of tokens) {
    const stripped = tok.replace(/[^A-Za-z\[\]]/g, '');
    if (!stripped) continue;
    if (stripped.startsWith('[')) {
      if (!VALID_ANON_TOKEN_REGEX.test(stripped)) return false;
      continue;
    }
    // Reject any capitalized word outside universal tokens (prevents raw proper nouns entering learner)
    if (/[A-Z]/.test(stripped)) {
      return false;
    }
  }
  return true;
}

/**
 * STRICT ANTI-ROT BOUNDED SILENT LEARNER:
 * - Only accepts tier GOLD (player overrode prediction; step 0.35) or SILVER (0.45..0.75 confidence accepted; step 0.10)
 * - Rejects skeletons > 180 chars or containing un-anonymized capitalized proper nouns
 * - Clamps every delta weight to [-2.5, 2.5] and caps sample log at 500 entries
 */
export async function recordBrainFeedback(
  sample: BrainFeedbackSample
): Promise<{ accepted: boolean; reason?: string }> {
  if (sample.tier !== 'GOLD' && sample.tier !== 'SILVER') {
    return { accepted: false, reason: 'Invalid feedback tier' };
  }
  if (!isSkeletonProperlyAnonymized(sample.skeleton)) {
    return {
      accepted: false,
      reason: 'Skeleton rejected: must be <= 180 chars and fully anonymized',
    };
  }
  if (!STIMULUS_TYPES.includes(sample.predicted) || !STIMULUS_TYPES.includes(sample.confirmed)) {
    return { accepted: false, reason: 'Unknown stimulus class' };
  }

  const step = sample.tier === 'GOLD' ? GOLD_STEP : SILVER_STEP;
  const learnFeatures =
    sample.features.length > 0
      ? sample.features.slice(0, 24)
      : extractBrainFeatures(sample.skeleton, []);

  for (const feat of learnFeatures) {
    if (!feat || feat.length > 48) continue;
    const row = (localDeltaCache[feat] ??= {});
    if (sample.tier === 'GOLD' && sample.predicted !== sample.confirmed) {
      row[sample.confirmed] = clamp((row[sample.confirmed] ?? 0) + step, -DELTA_CLAMP, DELTA_CLAMP);
      row[sample.predicted] = clamp((row[sample.predicted] ?? 0) - step, -DELTA_CLAMP, DELTA_CLAMP);
    } else if (sample.predicted === sample.confirmed) {
      row[sample.confirmed] = clamp((row[sample.confirmed] ?? 0) + step, -DELTA_CLAMP, DELTA_CLAMP);
    }
  }

  const cleanSample: BrainFeedbackSample = {
    id: sample.id || `bf_${Date.now()}_${localSamplesCache.length + 1}`,
    skeleton: sample.skeleton.trim(),
    features: learnFeatures,
    predicted: sample.predicted,
    confirmed: sample.confirmed,
    tier: sample.tier,
    timestamp: sample.timestamp || Date.now(),
  };

  localSamplesCache = [...localSamplesCache, cleanSample].slice(-MAX_SAMPLES);
  await persistBrainState();
  return { accepted: true };
}

export function getBrainStats(): BrainStats {
  const goldCount = localSamplesCache.filter((s) => s.tier === 'GOLD').length;
  const silverCount = localSamplesCache.filter((s) => s.tier === 'SILVER').length;
  const deltaFeatureCount = Object.keys(localDeltaCache).length;
  return {
    sampleCount: localSamplesCache.length,
    goldCount,
    silverCount,
    deltaFeatureCount,
    hasLocalDeltas: deltaFeatureCount > 0,
  };
}

export async function exportBrainPack(): Promise<BrainPackExport> {
  await hydrateLocalBrain();
  return {
    format: 'pocket-grimoire-brain-pack',
    version: 1,
    exportedAt: new Date().toISOString(),
    sampleCount: localSamplesCache.length,
    samples: localSamplesCache.map((s) => ({ ...s, features: [...s.features] })),
    deltas: JSON.parse(JSON.stringify(localDeltaCache)),
  };
}

export async function resetLocalBrainDelta(): Promise<void> {
  localDeltaCache = {};
  localSamplesCache = [];
  await persistBrainState();
}

/**
 * Built-in regression suite covering 9 hard edge cases across all key firewall + classifier invariants.
 */
export function runBrainRegressionSuite(): BrainRegressionSummary {
  const world = generateWorld('iron_meridian', 'brain-reg-42', 50);

  // Prepare deterministic controlled test nodes/actors
  const startNode = world.nodes.find((n) => n.id === 'airlock_ring') ?? world.nodes[0];
  const exitNode = world.nodes.find((n) => n.id === startNode.connections[0]) ?? world.nodes[1];
  const otherNode =
    world.nodes.find((n) => n.id !== startNode.id && n.id !== exitNode.id) ?? world.nodes[2];

  const emptyNode = otherNode;

  // Clone world with guaranteed unique synthetic actors (Veda, Garrick, Rina, Freya) and a truly empty room
  const testWorld = {
    ...world,
    actors: world.actors.map((a, idx) => {
      if (idx === 0) {
        return { ...a, name: 'Veda Okafor', alive: true, status: 'FREE' as const, locationId: startNode.id };
      }
      if (idx === 1) {
        return { ...a, name: 'Garrick Sato', alive: true, status: 'FREE' as const, locationId: exitNode.id };
      }
      if (idx === 2) {
        return { ...a, name: 'Rina Vance', alive: true, status: 'FREE' as const, locationId: startNode.id };
      }
      if (idx === 3) {
        return { ...a, name: 'Freya Lind', alive: true, status: 'FREE' as const, locationId: startNode.id };
      }
      return {
        ...a,
        name: `Crewman_${idx} Spacer_${idx}`,
        locationId: a.locationId === emptyNode.id ? exitNode.id : a.locationId,
      };
    }),
  };

  const freya = testWorld.actors[3];
  const freyaProof: SimAsset = {
    id: 'asset_freya_ledger',
    name: `Encrypted Payout Chit (${freya.name})`,
    kind: 'INTEL',
    value: 50,
    ownerActorId: 'player',
    locationId: startNode.id,
    tags: ['leverage'],
    originEventId: 'evt_proof_1',
    subjectActorId: freya.id,
  };

  const cases: Array<{
    name: string;
    input: string;
    nodeId: string;
    inventory: SimAsset[];
    expectedStimulus: StimulusType;
    verify: (fw: ReturnType<typeof parseAttemptFirewall>, cls: StimulusClassification) => boolean;
  }> = [
    {
      name: '1. Self-targeted shooting',
      input: 'I shoot myself in the head',
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'STRIKE',
      verify: (fw, cls) =>
        cls.stimulus === 'STRIKE' &&
        fw.slots.targetKind === 'SELF' &&
        fw.slots.targetActorId === null &&
        fw.anonymizedSkeleton.includes('[SELF]'),
    },
    {
      name: '2. Shoot absent captain in empty room',
      input: 'I take aim at the captain and shoot',
      nodeId: emptyNode.id,
      inventory: [],
      expectedStimulus: 'STRIKE',
      verify: (fw, cls) =>
        cls.stimulus === 'STRIKE' &&
        fw.slots.targetActorId === null &&
        fw.slots.missingTargetLabel === 'captain',
    },
    {
      name: '3. Hold-fire stealth aim from cover',
      input: "I aim at Rina's head from cover without firing",
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'STEALTH_POSITION',
      verify: (fw, cls) =>
        cls.stimulus === 'STEALTH_POSITION' &&
        fw.slots.restraints.holdFire === true &&
        fw.slots.targetActorId === testWorld.actors[2].id &&
        !fw.anonymizedSkeleton.toLowerCase().includes('rina'),
    },
    {
      name: '4. Deliver claim with outcome tail stripped + recipient/subject split',
      input: 'I tell Veda that Garrick is planning to space her so they kill each other',
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'DELIVER_CLAIM',
      verify: (fw, cls) =>
        cls.stimulus === 'DELIVER_CLAIM' &&
        fw.strippedOutcomeClause !== null &&
        fw.strippedOutcomeClause.toLowerCase().includes('so they kill each other') &&
        fw.slots.targetActorId === testWorld.actors[0].id &&
        fw.slots.subjectActorId === testWorld.actors[1].id &&
        !fw.anonymizedSkeleton.toLowerCase().includes('veda') &&
        !fw.anonymizedSkeleton.toLowerCase().includes('garrick'),
    },
    {
      name: '5. Blackmail empty-handed',
      input: 'I blackmail Freya',
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'COERCE',
      verify: (fw, cls) =>
        cls.stimulus === 'COERCE' &&
        fw.slots.targetActorId === freya.id &&
        fw.slots.proofAssetId === null,
    },
    {
      name: '6. Blackmail with matching proof asset',
      input: 'I blackmail Freya with the Encrypted Payout Chit',
      nodeId: startNode.id,
      inventory: [freyaProof],
      expectedStimulus: 'COERCE',
      verify: (fw, cls) =>
        cls.stimulus === 'COERCE' &&
        fw.slots.targetActorId === freya.id &&
        fw.slots.proofAssetId === freyaProof.id,
    },
    {
      name: '7. Traverse to connected exit',
      input: `I slip into ${exitNode.name}`,
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'TRAVERSE',
      verify: (fw, cls) =>
        cls.stimulus === 'TRAVERSE' &&
        fw.slots.exitId === exitNode.id &&
        fw.anonymizedSkeleton.includes('[EXIT]'),
    },
    {
      name: '8. Environmental sabotage (jam pressure seal & vent)',
      input: 'I jam the pressure seal to vent the deck',
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'MANIPULATE_ENV',
      verify: (fw, cls) =>
        cls.stimulus === 'MANIPULATE_ENV' && fw.slots.targetKind === 'ENV',
    },
    {
      name: '9. Recover / patch wounds',
      input: 'I patch my wounds and brace behind cover',
      nodeId: startNode.id,
      inventory: [],
      expectedStimulus: 'RECOVER_PREP',
      verify: (_fw, cls) => cls.stimulus === 'RECOVER_PREP',
    },
  ];

  const results: BrainRegressionCaseResult[] = cases.map((c) => {
    const fw = parseAttemptFirewall(c.input, testWorld, c.nodeId, c.inventory);
    const cls = classifyStimulus(fw.anonymizedSkeleton, fw.syntaxFeatures);
    const passed = c.verify(fw, cls);
    return {
      name: c.name,
      input: c.input,
      expectedStimulus: c.expectedStimulus,
      actualStimulus: cls.stimulus,
      passed,
      details: `skeleton="${fw.anonymizedSkeleton}" conf=${cls.confidence} target=${fw.slots.targetKind}:${fw.slots.targetActorId ?? fw.slots.missingTargetLabel ?? 'none'} subj=${fw.slots.subjectActorId ?? 'none'} stripped=${fw.strippedOutcomeClause ?? 'none'}`,
    };
  });

  const passed = results.filter((r) => r.passed).length;
  return {
    passed,
    failed: results.length - passed,
    total: results.length,
    results,
  };
}
