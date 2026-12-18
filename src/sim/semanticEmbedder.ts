/**
 * Pocket Grimoire v3 — Hybrid Semantic Embedder
 *
 * Default mode (0 ms, 100% offline):
 *   Deterministic normalized word/stem hashing + synonym expansion +
 *   character trigram n-grams + exact cosine similarity.
 *
 * Optional Neural Upgrade (~23 MB q8 WASM):
 *   Dynamically imports `@huggingface/transformers` and loads
 *   `Xenova/all-MiniLM-L6-v2` with `{ dtype: 'q8', device: 'wasm' }`
 *   and `{ pooling: 'mean', normalize: true }`.
 */

export type ActionPrimitive =
  | 'LEVERAGE_BLACKMAIL'
  | 'SABOTAGE_ENVIRONMENT'
  | 'FORCE_COMBAT'
  | 'STEALTH_SETUP'
  | 'INVESTIGATE_INTEL'
  | 'SOCIAL_PERSUADE'
  | 'MANIPULATE_ASSET'
  | 'MOVE_TRAVERSE'
  | 'IMPROVISE_TACTICAL';

export const ACTION_PRIMITIVES: readonly ActionPrimitive[] = [
  'LEVERAGE_BLACKMAIL',
  'SABOTAGE_ENVIRONMENT',
  'FORCE_COMBAT',
  'STEALTH_SETUP',
  'INVESTIGATE_INTEL',
  'SOCIAL_PERSUADE',
  'MANIPULATE_ASSET',
  'MOVE_TRAVERSE',
  'IMPROVISE_TACTICAL',
] as const;

export type EmbeddingEngineMode = 'deterministic-vec' | 'minilm-wasm';

export interface MiniLmLoadProgress {
  status: string;
  progress: number; // 0-100
  file?: string;
}

export interface PrimitiveScoreResult {
  scores: Record<ActionPrimitive, number>;
  bestPrimitive: ActionPrimitive;
  confidence: number; // 0-1
  engineMode: EmbeddingEngineMode;
}

/**
 * Rich, genre-agnostic prototype anchor phrases for the 9 systemic primitives.
 */
export const PRIMITIVE_ANCHORS: Record<ActionPrimitive, string[]> = {
  LEVERAGE_BLACKMAIL: [
    'blackmail them with incriminating proof and force them to flip sides',
    'flash the bribe receipt or secret ledger to coerce compliance without fighting',
    'expose their hidden betrayal and threaten to tell their faction leader',
    'extort the target using stolen evidence, mutiny slate, or payout chit',
    'corner them with their own dirty secret and demand surrender or keys',
  ],
  SABOTAGE_ENVIRONMENT: [
    'vent the pressurized airlock or blow the hull seal to flush the room',
    'ignite leaking fuel, grain dust, or black powder with a plasma torch or spark',
    'short out the conductive power relay coils to plunge the deck into blackout',
    'sabotage the bulkhead lock, flood the conduit, or rupture steam pipes',
    'cut the lights, jam the security grate, or rig the room hazard to blow',
  ],
  FORCE_COMBAT: [
    'shoot, fire weapon, blast, or open fire directly on the hostile enemy',
    'attack, strike, stab, slash, or brawl the target in close combat',
    'ambush and tackle, shove, or neutralize the guard with lethal force',
    'charge in swinging a weapon to break their line and put them down',
    'pull the trigger and gun them down before they can react',
  ],
  STEALTH_SETUP: [
    'aim weapon carefully from cover and track their movements without shooting',
    'hide in the shadows, stay low, and line up a silent ambush sightline',
    'stalk and shadow the target quietly while staying out of sight',
    'crouch behind crates, brace my aim, and hold fire waiting for an opening',
    'slip into dark cover and watch the room unnoticed to gain tactical advantage',
  ],
  INVESTIGATE_INTEL: [
    'search the room carefully for hidden clues, ledgers, tracks, or secret compartments',
    'inspect the terminal, examine bodies, or read the tampered log for evidence',
    'eavesdrop on whispers, ask around for local rumors, and gather intel on factions',
    'scan the bulkhead, check locks, and analyze who controls this area',
    'question witnesses about missing assets, recent betrayals, or secret plots',
  ],
  SOCIAL_PERSUADE: [
    'persuade, convince, or negotiate a truce or alliance with the person here',
    'bribe the corruptible guard with silver or favors to look the other way',
    'bluff, lie, or sweet-talk my way past security and earn their trust',
    'parley calmly, appeal to their ambition or fear, and broker a quiet deal',
    'talk them down from fighting and convince them to join my side',
  ],
  MANIPULATE_ASSET: [
    'steal, pickpocket, swipe, or lift the keycard, ledger, or weapon from them',
    'pick up, grab, stash, or secure the valuable item lying in the room',
    'unlock the sealed vault, hack the override console, or pry open the crate',
    'plant forged evidence, swap the manifest, or tamper with the equipment',
    'use my key, signet, or tool to open, repair, or claim the physical object',
  ],
  MOVE_TRAVERSE: [
    'walk, move, travel, or slip out through the exit into the next connected room',
    'retreat, flee, or escape rapidly down the corridor to another deck or district',
    'head over to the adjacent compartment, dock, ward, or passage',
    'leave this room and enter the neighboring zone through the open hatch',
    'advance along the crawlway or alley toward the connected location',
  ],
  IMPROVISE_TACTICAL: [
    'create a loud distraction, throw a decoy, or cause chaos to scatter guards',
    'improvise a makeshift barricade, tripwire, or smokescreen to control the room',
    'feint an attack, trigger a false alarm, or divert attention while repositioning',
    'toss a flare, bang pipes, or stage a fake emergency to force them to move',
    'pull off a clever stunt using whatever loose gear is nearby',
  ],
};

const VEC_DIM = 512;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with',
  'from', 'as', 'is', 'am', 'are', 'be', 'was', 'were', 'it', 'its',
  'my', 'your', 'our', 'their', 'his', 'her', 'this', 'that', 'these',
  'those', 'and', 'or', 'but', 'if', 'into', 'onto', 'up', 'down', 'out',
  'i', 'me', 'we', 'us', 'they', 'them', 'he', 'she', 'him', 'you',
]);

/**
 * Concept synonym groups: matching any token in a group injects the canonical
 * concept stem into the deterministic vector so rich natural phrasing aligns
 * cleanly with prototype anchors even at 0 ms offline.
 */
const SYNONYM_GROUPS: Array<{ concept: string; words: string[] }> = [
  {
    concept: '_blackmail_',
    words: [
      'blackmail', 'extort', 'leverage', 'coerce', 'expose', 'incriminate',
      'threaten', 'compromise', 'dirt', 'secret', 'chit', 'receipt', 'slate',
      'manifest', 'ledger', 'signet', 'dispatch', 'proof', 'evidence', 'collusion',
      'bribed', 'mutiny', 'coup', 'flip', 'turncoat',
    ],
  },
  {
    concept: '_sabotage_',
    words: [
      'sabotage', 'vent', 'decompress', 'depressurize', 'airlock', 'vacuum',
      'ignite', 'burn', 'torch', 'spark', 'fire', 'flame', 'explode', 'detonate',
      'blast', 'short', 'overload', 'electrocute', 'power', 'blackout', 'lights',
      'fuse', 'conduit', 'relay', 'steam', 'valve', 'flood', 'jam', 'seal',
      'rupture', 'cut', 'sever', 'disable', 'wreck', 'rig', 'powder', 'hydrazine',
    ],
  },
  {
    concept: '_combat_',
    words: [
      'shoot', 'blast', 'gun', 'attack', 'strike', 'hit', 'punch', 'kick',
      'stab', 'slash', 'cut', 'kill', 'murder', 'execute', 'eliminate', 'fight',
      'brawl', 'charge', 'tackle', 'shove', 'bash', 'smash', 'carbine', 'blade',
      'knife', 'pistol', 'rifle', 'weapon', 'lethal', 'ambush', 'neutralize',
    ],
  },
  {
    concept: '_stealth_',
    words: [
      'aim', 'track', 'watch', 'observe', 'overwatch', 'sight', 'scope', 'brace',
      'cover', 'hide', 'crouch', 'shadow', 'shadows', 'sneak', 'creep', 'stalk',
      'lurk', 'stealth', 'quiet', 'silent', 'silently', 'unseen', 'unnoticed',
      'conceal', 'wait', 'bide', 'line', 'sightline', 'ready', 'steady',
    ],
  },
  {
    concept: '_investigate_',
    words: [
      'search', 'inspect', 'examine', 'investigate', 'scan', 'check', 'look',
      'read', 'decipher', 'analyze', 'study', 'clue', 'clues', 'rumor', 'rumors',
      'intel', 'info', 'information', 'eavesdrop', 'listen', 'overhear', 'ask',
      'question', 'interrogate', 'probe', 'sift', 'sweep', 'scout', 'find',
    ],
  },
  {
    concept: '_social_',
    words: [
      'persuade', 'convince', 'negotiate', 'parley', 'talk', 'speak', 'chat',
      'bribe', 'pay', 'coin', 'silver', 'offer', 'deal', 'bargain', 'bluff',
      'lie', 'deceive', 'charm', 'flatter', 'beg', 'plead', 'recruit', 'ally',
      'truce', 'calm', 'deescalate', 'surrender', 'yield', 'reason', 'diplomacy',
    ],
  },
  {
    concept: '_asset_',
    words: [
      'steal', 'pickpocket', 'swipe', 'lift', 'filch', 'snatch', 'loot', 'rob',
      'grab', 'take', 'pocket', 'pickup', 'collect', 'stash', 'plant', 'swap',
      'unlock', 'lockpick', 'pry', 'hack', 'bypass', 'override', 'open', 'crate',
      'vault', 'locker', 'safe', 'key', 'keycard', 'seal', 'deed', 'item', 'gear',
    ],
  },
  {
    concept: '_traverse_',
    words: [
      'move', 'walk', 'run', 'sprint', 'go', 'leave', 'exit', 'enter', 'travel',
      'retreat', 'flee', 'escape', 'bolt', 'dash', 'climb', 'crawl', 'advance',
      'corridor', 'hatch', 'door', 'passage', 'alley', 'deck', 'ward', 'next',
    ],
  },
  {
    concept: '_improvise_',
    words: [
      'improvise', 'distract', 'distraction', 'decoy', 'divert', 'diversion',
      'feint', 'barricade', 'block', 'trap', 'tripwire', 'smoke', 'flare',
      'signal', 'alarm', 'chaos', 'panic', 'throw', 'toss', 'bang', 'noise',
      'stunt', 'trick', 'misdirect',
    ],
  },
];

const WORD_TO_CONCEPTS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const w of group.words) {
    const existing = WORD_TO_CONCEPTS.get(w) ?? [];
    existing.push(group.concept);
    WORD_TO_CONCEPTS.set(w, existing);
  }
}

function fnv1aHash(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function normalizeStem(raw: string): string {
  const w = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (w.length <= 3) return w;
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ied') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) return w.slice(0, -1);
  if (w.endsWith('ly') && w.length > 4) return w.slice(0, -2);
  return w;
}

function addHashedFeature(vec: Float32Array, feature: string, weight: number): void {
  const h = fnv1aHash(feature);
  const idx = h % VEC_DIM;
  const sign = (h & 0x80000000) === 0 ? 1 : -1;
  vec[idx] += sign * weight;
}

function l2Normalize(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  if (sumSq <= 1e-12) return vec;
  const invNorm = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < vec.length; i += 1) {
    vec[i] *= invNorm;
  }
  return vec;
}

/**
 * Deterministic 0 ms vector encoder:
 * normalized words + stems + domain synonym concepts + character trigrams.
 */
export function encodeDeterministicVector(text: string): Float32Array {
  const vec = new Float32Array(VEC_DIM);
  const cleaned = text.toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ');
  const rawTokens = cleaned.split(/[\s-]+/).filter(Boolean);

  for (const rawTok of rawTokens) {
    const cleanTok = rawTok.replace(/'/g, '');
    if (!cleanTok || STOP_WORDS.has(cleanTok)) continue;
    const stem = normalizeStem(cleanTok);

    // Exact word & stem features
    addHashedFeature(vec, `w:${cleanTok}`, 1.8);
    if (stem && stem !== cleanTok) {
      addHashedFeature(vec, `s:${stem}`, 1.5);
    }

    // Synonym concept expansion
    const concepts = WORD_TO_CONCEPTS.get(cleanTok) ?? WORD_TO_CONCEPTS.get(stem);
    if (concepts) {
      for (const c of concepts) {
        addHashedFeature(vec, `c:${c}`, 2.6);
      }
    }

    // Character trigrams for fuzzy morphology / typo resilience
    const padded = `^${stem || cleanTok}$`;
    if (padded.length >= 3) {
      for (let i = 0; i <= padded.length - 3; i += 1) {
        const tri = padded.slice(i, i + 3);
        addHashedFeature(vec, `t:${tri}`, 0.45);
      }
    }
  }

  return l2Normalize(vec);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}

// Pre-encode deterministic anchor vectors once at module load (0 ms)
const DETERMINISTIC_ANCHOR_VECS: Record<ActionPrimitive, Float32Array[]> = (() => {
  const map = {} as Record<ActionPrimitive, Float32Array[]>;
  for (const prim of ACTION_PRIMITIVES) {
    map[prim] = PRIMITIVE_ANCHORS[prim].map((phrase) => encodeDeterministicVector(phrase));
  }
  return map;
})();

// Optional MiniLM WASM runtime state
type FeatureExtractorFn = (
  text: string,
  options: { pooling: 'mean'; normalize: true }
) => Promise<{ data: Float32Array | number[] }>;

let miniLmExtractor: FeatureExtractorFn | null = null;
let miniLmAnchorVecs: Record<ActionPrimitive, Float32Array[]> | null = null;
let miniLmLoadingPromise: Promise<EmbeddingEngineMode> | null = null;

export function getEmbeddingEngineMode(): EmbeddingEngineMode {
  return miniLmExtractor && miniLmAnchorVecs ? 'minilm-wasm' : 'deterministic-vec';
}

export function isMiniLmLoaded(): boolean {
  return getEmbeddingEngineMode() === 'minilm-wasm';
}

/**
 * Optional 23 MB Neural Upgrade using `@huggingface/transformers`
 * `Xenova/all-MiniLM-L6-v2` (q8 WASM). Gracefully falls back to
 * `'deterministic-vec'` if offline or unavailable.
 */
export async function loadMiniLmEmbeddings(
  onProgress?: (progress: MiniLmLoadProgress) => void
): Promise<EmbeddingEngineMode> {
  if (miniLmExtractor && miniLmAnchorVecs) {
    onProgress?.({ status: 'ready', progress: 100 });
    return 'minilm-wasm';
  }
  if (miniLmLoadingPromise) {
    return miniLmLoadingPromise;
  }

  miniLmLoadingPromise = (async (): Promise<EmbeddingEngineMode> => {
    try {
      onProgress?.({ status: 'initializing', progress: 5 });
      const transformers = await import('@huggingface/transformers');
      if (transformers.env) {
        transformers.env.allowLocalModels = false;
      }

      const extractor = (await transformers.pipeline(
        'feature-extraction',
        'Xenova/all-MiniLM-L6-v2',
        {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
            onProgress?.({
              status: info.status ?? 'downloading',
              progress:
                typeof info.progress === 'number'
                  ? Math.max(5, Math.min(95, Math.round(info.progress)))
                  : 30,
              file: info.file,
            });
          },
        }
      )) as unknown as FeatureExtractorFn;

      onProgress?.({ status: 'encoding-anchors', progress: 96 });
      const anchorMap = {} as Record<ActionPrimitive, Float32Array[]>;
      for (const prim of ACTION_PRIMITIVES) {
        const vecs: Float32Array[] = [];
        for (const phrase of PRIMITIVE_ANCHORS[prim]) {
          const out = await extractor(phrase, { pooling: 'mean', normalize: true });
          vecs.push(out.data instanceof Float32Array ? out.data : Float32Array.from(out.data));
        }
        anchorMap[prim] = vecs;
      }

      miniLmExtractor = extractor;
      miniLmAnchorVecs = anchorMap;
      onProgress?.({ status: 'ready', progress: 100 });
      return 'minilm-wasm';
    } catch {
      // Gracefully remain on deterministic vectors if offline / unavailable
      miniLmExtractor = null;
      miniLmAnchorVecs = null;
      onProgress?.({ status: 'fallback-deterministic', progress: 0 });
      return 'deterministic-vec';
    } finally {
      miniLmLoadingPromise = null;
    }
  })();

  return miniLmLoadingPromise;
}

function summarizeScores(
  scores: Record<ActionPrimitive, number>,
  engineMode: EmbeddingEngineMode
): PrimitiveScoreResult {
  const ranked = ACTION_PRIMITIVES.map((prim) => ({ prim, score: scores[prim] })).sort(
    (a, b) => b.score - a.score
  );
  const top = ranked[0];
  const second = ranked[1];
  const margin = Math.max(0, top.score - second.score);
  const confidence = Math.max(
    0.15,
    Math.min(0.99, Number((0.45 + top.score * 0.45 + margin * 0.9).toFixed(2)))
  );

  return {
    scores,
    bestPrimitive: top.prim,
    confidence,
    engineMode,
  };
}

/**
 * Synchronous 0 ms semantic scoring via deterministic cosine vectors.
 */
export function scorePrimitivesSync(text: string): PrimitiveScoreResult {
  const queryVec = encodeDeterministicVector(text);
  const scores = {} as Record<ActionPrimitive, number>;

  for (const prim of ACTION_PRIMITIVES) {
    const anchors = DETERMINISTIC_ANCHOR_VECS[prim];
    let best = -1;
    let sum = 0;
    for (const anchorVec of anchors) {
      const sim = cosineSimilarity(queryVec, anchorVec);
      if (sim > best) best = sim;
      sum += sim;
    }
    // Blend top-anchor match (75%) with centroid average (25%)
    const avg = sum / anchors.length;
    scores[prim] = Math.max(0, Number((best * 0.75 + avg * 0.25).toFixed(4)));
  }

  return summarizeScores(scores, 'deterministic-vec');
}

/**
 * Async semantic scoring: uses MiniLM WASM embeddings if loaded,
 * otherwise runs deterministic cosine vectors at 0 ms.
 */
export async function scorePrimitivesAsync(text: string): Promise<PrimitiveScoreResult> {
  if (!miniLmExtractor || !miniLmAnchorVecs) {
    return scorePrimitivesSync(text);
  }

  try {
    const out = await miniLmExtractor(text, { pooling: 'mean', normalize: true });
    const queryVec = out.data instanceof Float32Array ? out.data : Float32Array.from(out.data);
    const detResult = scorePrimitivesSync(text);
    const scores = {} as Record<ActionPrimitive, number>;

    for (const prim of ACTION_PRIMITIVES) {
      const anchors = miniLmAnchorVecs[prim];
      let best = -1;
      let sum = 0;
      for (const anchorVec of anchors) {
        const sim = cosineSimilarity(queryVec, anchorVec);
        if (sim > best) best = sim;
        sum += sim;
      }
      const neural = Math.max(0, best * 0.78 + (sum / anchors.length) * 0.22);
      // Light blend with deterministic concept signal keeps domain vocabulary razor-sharp
      scores[prim] = Number((neural * 0.8 + detResult.scores[prim] * 0.2).toFixed(4));
    }

    return summarizeScores(scores, 'minilm-wasm');
  } catch {
    return scorePrimitivesSync(text);
  }
}
