import type {
  ActionStance,
  CampaignState,
  IntentBucket,
  LocationNode,
  LocationNpc,
  RoomStatefulObject,
  SkillKey,
} from '../types/game';
import { hydrateLocationObjects } from './entityAndItemState';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'to', 'of', 'in', 'on', 'at', 'by', 'for',
  'with', 'from', 'into', 'onto', 'over', 'under', 'up', 'down', 'out', 'off', 'back',
  'my', 'your', 'his', 'her', 'its', 'our', 'their', 'me', 'him', 'them', 'us', 'you',
  'he', 'she', 'it', 'we', 'they', 'i', 'im', 'this', 'that', 'these', 'those', 'there',
  'here', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'can',
  'could', 'would', 'should', 'will', 'just', 'now', 'then', 'than', 'very', 'really',
  'all', 'some', 'any', 'no', 'not', 'as', 'so', 'way', 'right', 'straight',
]);

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance.
 * Handles adjacent character transpositions (e.g. "opne" -> "open", "mvoe" -> "move")
 * as distance 1, as well as insertions, deletions, and substitutions.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (a === b) return 0;

  // Quick bound check
  if (Math.abs(m - n) > 2) return Math.abs(m - n);

  const d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1,      // deletion
        d[i][j - 1] + 1,      // insertion
        d[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, d[i - 2][j - 2] + cost); // transposition
      }
      d[i][j] = val;
    }
  }
  return d[m][n];
}

export function tokenizeInput(rawInput: string): string[] {
  return rawInput
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 0);
}

const COMMON_ENGLISH_NO_FUZZY_WORDS = new Set([
  // Canonical keywords & common English words that must NEVER fuzzy-collide with a different verb
  'watch', 'patch', 'sneak', 'speak', 'walk', 'talk', 'kick', 'pick', 'lock', 'look',
  'light', 'fight', 'right', 'tight', 'night', 'sight', 'might', 'bench', 'punch',
  'guard', 'hard', 'card', 'ward', 'door', 'floor', 'poor', 'room', 'boom', 'loom',
  'past', 'pass', 'fast', 'last', 'cast', 'west', 'rest', 'test', 'best', 'nest',
  'hand', 'band', 'land', 'sand', 'stand', 'line', 'fine', 'mine', 'pine', 'wire',
  'fire', 'tire', 'hire', 'dire', 'wall', 'hall', 'call', 'fall', 'tall', 'ball',
  'hold', 'bold', 'cold', 'fold', 'gold', 'sold', 'told', 'bolt', 'belt', 'felt',
  'melt', 'head', 'dead', 'lead', 'read', 'beam', 'team', 'seam', 'steam', 'step',
  'stop', 'drop', 'prop', 'crop', 'shop', 'chop', 'slip', 'flip', 'clip', 'grip',
  'trip', 'drip', 'ship', 'whip', 'jump', 'pump', 'bump', 'dump', 'lump', 'leap',
  'heap', 'reap', 'keep', 'deep', 'weep', 'peep', 'creep', 'sleep', 'sweep', 'steep',
  'hide', 'ride', 'side', 'wide', 'tide', 'push', 'rush', 'bush', 'hush', 'crush',
  'slam', 'clam', 'ram', 'jam', 'dam', 'ham', 'pan', 'man', 'ran', 'fan', 'can',
  'cut', 'put', 'gut', 'hut', 'nut', 'shut', 'hit', 'bit', 'fit', 'pit', 'sit', 'lit',
  'run', 'gun', 'sun', 'fun', 'bun', 'stun', 'open', 'oven', 'even', 'move', 'love',
  'dove', 'cove', 'shove', 'glove', 'above', 'bluff', 'stuff', 'cuff', 'puff', 'rough',
  'tough', 'take', 'make', 'wake', 'fake', 'bake', 'lake', 'sake', 'rake', 'shake',
  'break', 'speak', 'sneak', 'creak', 'freak', 'streak', 'weak', 'peak', 'leak',
  'check', 'deck', 'neck', 'wreck', 'fleck', 'search', 'arch', 'march', 'torch',
  'porch', 'grab', 'stab', 'crab', 'slab', 'drab', 'shoot', 'shout', 'short', 'shirt',
  'skirt', 'dart', 'part', 'cart', 'start', 'smart', 'heart', 'heal', 'deal', 'meal',
  'seal', 'real', 'steal', 'peel', 'feel', 'heel', 'keel', 'steel', 'wheel', 'kneel',
  'pull', 'full', 'bull', 'hull', 'dull', 'lull', 'skull', 'fill', 'kill', 'bill',
  'hill', 'mill', 'pill', 'sill', 'till', 'will', 'still', 'drill', 'grill', 'spill',
  'chill', 'skill', 'throw', 'crow', 'grow', 'know', 'show', 'slow', 'blow', 'flow',
  'glow', 'plow', 'snow', 'stow', 'draw', 'claw', 'flaw', 'gnaw', 'thaw', 'straw',
  'crate', 'grate', 'plate', 'slate', 'state', 'gate', 'late', 'mate', 'rate', 'date',
  'hate', 'fate', 'wait', 'bait', 'gait', 'trait', 'vault', 'fault', 'halt', 'salt',
  'climb', 'limb', 'dim', 'rim', 'trim', 'brim', 'grim', 'slim', 'swim', 'skid',
  'slide', 'glide', 'pride', 'bride', 'stride', 'charge', 'large', 'barge', 'targe',
  'force', 'forge', 'gorge', 'source', 'course', 'horse', 'pry', 'try', 'cry', 'dry',
  'fry', 'sky', 'fly', 'shy', 'spy', 'why', 'ply', 'way', 'pay', 'say', 'day', 'lay',
  'may', 'bay', 'hay', 'ray', 'stay', 'play', 'clay', 'gray', 'tray', 'pray', 'sway',
  'ask', 'task', 'mask', 'cask', 'bask', 'flask', 'desk', 'dusk', 'husk', 'musk',
  'risk', 'disk', 'brisk', 'frisk', 'whisk', 'tell', 'bell', 'cell', 'fell', 'hell',
  'sell', 'well', 'yell', 'shell', 'smell', 'spell', 'swell', 'dwell', 'calm', 'palm',
  'balm', 'psalm', 'harm', 'farm', 'warm', 'arm', 'charm', 'alarm', 'warn', 'barn',
  'darn', 'yarn', 'earn', 'learn', 'turn', 'burn', 'churn', 'spurn', 'stern', 'fern',
  'dodge', 'lodge', 'wedge', 'ledge', 'hedge', 'edge', 'sledge', 'pledge', 'dredge',
  'pin', 'bin', 'din', 'fin', 'gin', 'kin', 'sin', 'tin', 'win', 'chin', 'grin',
  'shin', 'skin', 'spin', 'thin', 'twin', 'grin', 'bind', 'find', 'kind', 'mind',
  'rind', 'wind', 'blind', 'grind', 'behind', 'brace', 'grace', 'place', 'space',
  'trace', 'face', 'lace', 'mace', 'pace', 'race', 'case', 'base', 'vase', 'chase',
  'ease', 'lease', 'cease', 'tease', 'please', 'grease', 'crease', 'freeze', 'breeze',
  'sneeze', 'squeeze', 'wheeze', 'loot', 'boot', 'foot', 'hoot', 'moot', 'root',
  'soot', 'toot', 'scoot', 'rob', 'bob', 'cob', 'fob', 'gob', 'hob', 'job', 'knob',
  'lob', 'mob', 'sob', 'throb', 'mug', 'bug', 'dug', 'hug', 'jug', 'lug', 'pug',
  'rug', 'tug', 'drug', 'plug', 'slug', 'smug', 'snug', 'thug', 'shrug', 'drag',
  'bag', 'brag', 'crag', 'flag', 'gag', 'hag', 'jag', 'lag', 'nag', 'rag', 'sag',
  'slag', 'snag', 'stag', 'swag', 'tag', 'wag', 'spot', 'blot', 'clot', 'cot', 'dot',
  'got', 'hot', 'jot', 'knot', 'lot', 'not', 'plot', 'pot', 'rot', 'shot', 'slot',
  'snot', 'tot', 'trot', 'lie', 'die', 'pie', 'tie', 'vie', 'hack', 'back', 'black',
  'clack', 'crack', 'flack', 'jack', 'knack', 'lack', 'pack', 'quack', 'rack', 'sack',
  'shack', 'slack', 'smack', 'snack', 'stack', 'tack', 'track', 'whack', 'wrack',
  'rig', 'big', 'brig', 'dig', 'fig', 'gig', 'jig', 'pig', 'swig', 'twig', 'wig',
  'trap', 'cap', 'chap', 'clap', 'crap', 'flap', 'gap', 'lap', 'map', 'nap', 'rap',
  'sap', 'scrap', 'slap', 'snap', 'strap', 'swap', 'tap', 'wrap', 'yap', 'zap',
  'duck', 'buck', 'chuck', 'cluck', 'luck', 'muck', 'pluck', 'puck', 'shuck', 'struck',
  'stuck', 'suck', 'truck', 'tuck', 'roll', 'boll', 'doll', 'droll', 'knoll', 'loll',
  'poll', 'scroll', 'stroll', 'toll', 'troll', 'dash', 'ash', 'bash', 'brash', 'cash',
  'clash', 'crash', 'flash', 'gash', 'gnash', 'hash', 'lash', 'mash', 'rash', 'sash',
  'slash', 'smash', 'splash', 'stash', 'thrash', 'trash', 'wash', 'flank', 'bank',
  'blank', 'clank', 'crank', 'dank', 'drank', 'frank', 'hank', 'lank', 'plank', 'prank',
  'rank', 'sank', 'shank', 'shrank', 'spank', 'stank', 'tank', 'thank', 'yank',
  'scope', 'cope', 'dope', 'grope', 'hope', 'lope', 'mope', 'nope', 'pope', 'rope',
  'slope', 'trope', 'scan', 'ban', 'bran', 'clan', 'flan', 'plan', 'span', 'swan',
  'tan', 'van', 'greet', 'beet', 'feet', 'fleet', 'meet', 'sheet', 'sleet', 'street',
  'sweet', 'tweet', 'chat', 'bat', 'brat', 'cat', 'drat', 'fat', 'flat', 'gnat', 'hat',
  'mat', 'pat', 'plat', 'rat', 'sat', 'scat', 'slat', 'spat', 'splat', 'stat', 'vat',
  'flare', 'bare', 'blare', 'care', 'dare', 'fare', 'glare', 'hare', 'mare', 'pare',
  'rare', 'scare', 'share', 'snare', 'spare', 'square', 'stare', 'swear', 'ware',
  'ally', 'alley', 'dally', 'rally', 'sally', 'tally', 'bribe', 'scribe', 'tribe',
  'trick', 'brick', 'chick', 'click', 'flick', 'kick', 'lick', 'nick', 'pick', 'prick',
  'quick', 'rick', 'sick', 'slick', 'stick', 'thick', 'tick', 'wick', 'straight',
  'archway', 'corridor', 'hallway', 'doorway', 'lockers', 'locker', 'lantern', 'panel',
]);

/**
 * Returns similarity score (0, 0.72, 0.86, or 1.0) between a player token and a canonical keyword.
 * Enforces safe length and known-word guards so real English words never falsely collide
 * with unrelated verbs (e.g. "sneak" never matches "speak", "watch" never matches "patch").
 */
export function fuzzyWordScore(token: string, keyword: string): number {
  if (token === keyword) return 1.0;
  if (STOP_WORDS.has(token)) return 0;

  // Handle common inflections cleanly (-s, -es, -ed, -ing)
  if (
    token === `${keyword}s` ||
    token === `${keyword}es` ||
    token === `${keyword}ed` ||
    token === `${keyword}d` ||
    token === `${keyword}ing` ||
    (keyword.endsWith('e') && token === `${keyword.slice(0, -1)}ing`)
  ) {
    return 0.98;
  }

  // Exact Known Word Exclusion Rule: never fuzzy-mutate a valid known English word into a different verb
  if (COMMON_ENGLISH_NO_FUZZY_WORDS.has(token)) {
    return 0;
  }

  const dist = damerauLevenshtein(token, keyword);
  if (dist === 0) return 1.0;

  // For short keywords (<= 3 chars like "pry", "cut", "ram", "hit", "run", "go"), require exact or pure transposition
  if (keyword.length <= 3) {
    if (token.length === keyword.length && dist === 1 && token.split('').sort().join('') === keyword.split('').sort().join('')) {
      return 0.86;
    }
    return 0;
  }

  // Distance 1 for length >= 4 keywords (e.g. "opne"->"open", "shov"->"shove", "snek"->"sneak", "bluf"->"bluff", "tacle"->"tackle")
  if (dist === 1 && token.length >= 3) {
    const sameFirst = token[0] === keyword[0];
    const isTransposition =
      token.length === keyword.length &&
      token.split('').sort().join('') === keyword.split('').sort().join('');
    if (sameFirst || isTransposition) {
      return 0.86;
    }
    return 0;
  }

  // Distance 2 for longer keywords (>= 6 chars) and tokens (>= 5 chars) with same starting letter
  // Catches typos like "baricade"->"barricade", "intmidate"->"intimidate", "carfully"->"carefully", "despratly"->"desperately"
  if (dist === 2 && keyword.length >= 6 && token.length >= 5 && token[0] === keyword[0]) {
    return 0.72;
  }

  // Stem match for 5+ char typos missing a tail letter (e.g. "examin"->"examine", "bandg"->"bandage", "tackl"->"tackle")
  if (keyword.length >= 6 && token.length >= 5 && keyword.startsWith(token)) {
    return 0.82;
  }

  return 0;
}

/**
 * Checks whether any token in `tokens` fuzzy-matches any word in `keywords`.
 * Returns the highest match score (0 if none).
 */
export function bestFuzzyKeywordMatch(tokens: string[], keywords: string[]): { score: number; matched?: string } {
  let best = 0;
  let matched: string | undefined;
  for (const tok of tokens) {
    for (const kw of keywords) {
      const s = fuzzyWordScore(tok, kw);
      if (s > best) {
        best = s;
        matched = kw;
        if (best >= 1.0) return { score: 1.0, matched };
      }
    }
  }
  return { score: best, matched };
}

/**
 * Checks whether a multi-word phrase (e.g., ["knock", "over"] or ["force", "open"])
 * appears in the tokenized input with fuzzy matching on each word.
 */
export function hasFuzzyPhrase(tokens: string[], phraseWords: string[]): number {
  if (phraseWords.length === 0) return 0;
  let minScore = 1.0;
  let lastIdx = -1;
  for (const pw of phraseWords) {
    let foundIdx = -1;
    let bestForWord = 0;
    for (let i = Math.max(0, lastIdx + 1); i < tokens.length; i++) {
      // Allow up to 2 intervening words (e.g. "knock him over", "pry the hatch open")
      if (lastIdx >= 0 && i - lastIdx > 3) break;
      const sc = STOP_WORDS.has(pw)
        ? tokens[i] === pw ? 1.0 : 0
        : fuzzyWordScore(tokens[i], pw);
      if (sc > bestForWord) {
        bestForWord = sc;
        foundIdx = i;
      }
    }
    if (foundIdx === -1 || bestForWord === 0) return 0;
    minScore = Math.min(minScore, bestForWord);
    lastIdx = foundIdx;
  }
  return minScore;
}

const CAREFUL_KEYWORDS = [
  'carefully', 'careful', 'slowly', 'slow', 'quietly', 'quiet', 'cautiously', 'cautious',
  'gently', 'gentle', 'ease', 'steady', 'steadily', 'peek', 'creep', 'softly',
  'deliberately', 'deliberate', 'methodically', 'methodical', 'gingerly', 'patiently',
];

const DESPERATE_KEYWORDS = [
  'desperately', 'desperate', 'blindly', 'reckless', 'recklessly', 'wildly', 'frantic',
  'frantically', 'hasty', 'hastily', 'rush', 'sprint', 'charge', 'dive', 'slam',
  'ram', 'lunge', 'smash', 'blast', 'barrel', 'burst', 'straight', 'fullspeed',
];

/**
 * Typo-tolerant automatic Approach detector (CAREFUL / DESPERATE / STANDARD).
 * Catches typos like "streight", "carfully", "queitly", "despratly", "tacle".
 */
export function detectActionApproachFuzzy(rawInput: string): ActionStance {
  const lower = rawInput.toLowerCase();
  const tokens = tokenizeInput(rawInput);

  const hasExplicitCareful =
    bestFuzzyKeywordMatch(tokens, CAREFUL_KEYWORDS).score >= 0.72 ||
    /\b(take my time|check first)\b/.test(lower);

  const hasStrongDesperate =
    bestFuzzyKeywordMatch(tokens, DESPERATE_KEYWORDS).score >= 0.72 ||
    /\b(all-out|all out|throw myself|barrel through|burst through)\b/.test(lower);

  const hasForcefulDesperate =
    bestFuzzyKeywordMatch(tokens, ['force']).score >= 0.85;

  // "straight" alone is only desperate if paired with a charging/physical verb ("charge straight", "tacle him streight")
  const onlyStraight =
    !hasForcefulDesperate &&
    bestFuzzyKeywordMatch(tokens, DESPERATE_KEYWORDS.filter((w) => w !== 'straight')).score < 0.72 &&
    !/\b(all-out|all out|throw myself|barrel through|burst through)\b/.test(lower) &&
    bestFuzzyKeywordMatch(tokens, ['straight']).score >= 0.72;

  const hasPhysicalCharge = bestFuzzyKeywordMatch(tokens, ['tackle', 'shove', 'knock', 'run', 'push', 'headbutt', 'rush', 'charge']).score >= 0.72;

  const effectiveDesperate = hasStrongDesperate && (!onlyStraight || hasPhysicalCharge);

  if (effectiveDesperate && !hasExplicitCareful) {
    return 'desperate';
  }
  if (hasExplicitCareful) {
    return 'careful';
  }
  if (effectiveDesperate || hasForcefulDesperate) {
    return 'desperate';
  }
  return 'standard';
}

export interface BucketScoreDetail {
  bucket: IntentBucket;
  score: number;
  matchedTerms: string[];
  suggestedSkill: SkillKey;
}

export interface FuzzyIntentResolution {
  topBucket: IntentBucket | null;
  topScore: number;
  scores: Record<IntentBucket, number>;
  details: BucketScoreDetail[];
  suggestedSkill: SkillKey;
  needsClarification: boolean;
  isStunt: boolean;
  isLightSabotage: boolean;
  isNaturalConversation: boolean;
  isCoerciveParley: boolean;
  isPureObservation: boolean;
  isKidnap: boolean;
  isBetray: boolean;
  isRob: boolean;
  isPryOrForce: boolean;
  isDelicateLockpick: boolean;
  isEndureGrit: boolean;
  isReloadOrLight: boolean;
  isGrappleKnockdown: boolean;
  isDisarmAttempt: boolean;
}

const BUCKET_KEYWORDS: Record<IntentBucket, { words: string[]; phrases: string[][] }> = {
  GRAPPLE_SHOVE: {
    words: [
      'charge', 'tackle', 'shove', 'ram', 'rush', 'lunge', 'grapple', 'slam',
      'wrestle', 'pin', 'disarm', 'headbutt', 'shoulder', 'trip', 'restrain',
      'bind', 'kidnap', 'subdue', 'chokehold', 'bodycheck', 'push', 'bulldoze', 'grab',
    ],
    phrases: [
      ['knock', 'over'],
      ['knock', 'down'],
      ['take', 'down'],
      ['bring', 'down'],
      ['pin', 'down'],
      ['tie', 'up'],
      ['bull', 'rush'],
      ['throw', 'down'],
      ['drag', 'captive'],
      ['push', 'aside'],
      ['push', 'down'],
      ['shove', 'down'],
      ['shove', 'into'],
    ],
  },
  ATTACK: {
    words: [
      'attack', 'strike', 'hit', 'fight', 'punch', 'stab', 'slash', 'choke',
      'club', 'kill', 'execute', 'ambush', 'shoot', 'fire', 'snipe', 'blast',
      'swing', 'cleave', 'slice', 'thrust', 'throw', 'toss', 'smack', 'whack',
      'bludgeon', 'bash', 'beat', 'betray', 'backstab', 'maul', 'kick',
    ],
    phrases: [
      ['finish', 'off'],
      ['open', 'fire'],
      ['pull', 'trigger'],
      ['gun', 'down'],
      ['stab', 'back'],
      ['double', 'cross'],
      ['cut', 'down'],
    ],
  },
  MANIPULATE: {
    words: [
      'open', 'pry', 'unlock', 'pick', 'cut', 'flip', 'pull', 'jam', 'wedge',
      'barricade', 'sabotage', 'hack', 'wire', 'rig', 'repair', 'weld', 'bypass',
      'tinker', 'craft', 'trap', 'wrench', 'lever', 'douse', 'extinguish',
      'shatter', 'smash', 'break', 'force', 'unscrew', 'unbolt', 'unlatch',
      'disable', 'sever', 'toggle', 'crank', 'heave', 'lift', 'brace', 'muscle',
    ],
    phrases: [
      ['break', 'open'],
      ['force', 'open'],
      ['kick', 'open'],
      ['kick', 'down'],
      ['break', 'down'],
      ['pry', 'open'],
      ['rip', 'open'],
      ['wrench', 'open'],
      ['ease', 'open'],
      ['pick', 'lock'],
      ['kill', 'lights'],
      ['cut', 'power'],
      ['douse', 'lantern'],
      ['shut', 'off'],
      ['hold', 'door'],
      ['brace', 'door'],
      ['knock', 'over', 'lantern'],
    ],
  },
  MOVE: {
    words: [
      'move', 'go', 'head', 'walk', 'slip', 'travel', 'enter', 'retreat', 'bolt',
      'climb', 'flee', 'exit', 'leave', 'run', 'cross', 'step', 'advance',
      'escape', 'sprint', 'dash', 'vault', 'jump', 'leap', 'parkour',
      'backflip', 'frontflip', 'somersault', 'cartwheel', 'handspring', 'flip',
    ],
    phrases: [
      ['slip', 'into'],
      ['duck', 'into'],
      ['back', 'into'],
      ['head', 'to'],
      ['run', 'to'],
      ['move', 'to'],
      ['go', 'to'],
      ['jump', 'over'],
      ['leap', 'over'],
      ['swing', 'across'],
      ['dive', 'through'],
      ['slide', 'under'],
    ],
  },
  SNEAK_POSITION: {
    words: [
      'sneak', 'hide', 'duck', 'flank', 'creep', 'crouch', 'stealth', 'shadow',
      'dodge', 'evade', 'sidestep', 'tumble', 'roll', 'skulk', 'prowl', 'hunker',
    ],
    phrases: [
      ['take', 'cover'],
      ['get', 'cover'],
      ['roll', 'behind'],
      ['slip', 'past'],
      ['sneak', 'past'],
      ['blend', 'in'],
      ['stay', 'low'],
      ['hug', 'wall'],
      ['move', 'low'],
    ],
  },
  SOCIAL: {
    words: [
      'bluff', 'lie', 'deceive', 'trick', 'intimidate', 'threaten', 'bribe',
      'distract', 'calm', 'negotiate', 'persuade', 'convince', 'parley',
      'ask', 'talk', 'speak', 'greet', 'question', 'whisper', 'tell', 'chat',
      'inquire', 'recruit', 'ally', 'extort', 'coerce', 'demand', 'blackmail',
      'yell', 'shout', 'warn', 'hail', 'plead', 'bargain', 'taunt',
    ],
    phrases: [
      ['show', 'pass'],
      ['forged', 'pass'],
      ['fake', 'pass'],
      ['call', 'out'],
      ['talk', 'to'],
      ['speak', 'to'],
      ['speak', 'with'],
      ['who', 'are', 'you'],
      ['what', 'happened'],
      ['where', 'is'],
      ['what', 'do', 'you', 'know'],
    ],
  },
  USE_HEAL_RELOAD: {
    words: [
      'bandage', 'patch', 'heal', 'reload', 'stitch', 'tend', 'treat',
      'tourniquet', 'medkit', 'splint', 'stabilize', 'rest', 'endure', 'brace',
      'withstand', 'resist', 'flare', 'ignite', 'spark', 'medicate', 'cleanse',
    ],
    phrases: [
      ['switch', 'on'],
      ['turn', 'on'],
      ['click', 'on'],
      ['light', 'torch'],
      ['light', 'lantern'],
      ['light', 'flare'],
      ['throw', 'flare'],
      ['toss', 'flare'],
      ['stop', 'bleeding'],
      ['hold', 'breath'],
      ['push', 'through'],
      ['tough', 'out'],
      ['shrug', 'off'],
      ['steady', 'myself'],
      ['keep', 'standing'],
      ['ignore', 'pain'],
      ['grit', 'teeth'],
      ['power', 'through'],
      ['use', 'medkit'],
      ['use', 'bandage'],
    ],
  },
  INSPECT_LISTEN: {
    words: [
      'watch', 'look', 'scan', 'listen', 'examine', 'check', 'observe', 'study',
      'survey', 'peek', 'scope', 'search', 'investigate', 'rummage', 'spot',
      'analyze', 'decipher', 'read', 'inspect', 'loot', 'rob', 'pickpocket',
      'mug', 'steal', 'collect', 'scavenge', 'strip', 'status',
    ],
    phrases: [
      ['look', 'around'],
      ['size', 'up'],
      ['take', 'stock'],
      ['check', 'exits'],
      ['check', 'doors'],
      ['check', 'room'],
      ['check', 'body'],
      ['check', 'corpse'],
      ['check', 'gear'],
      ['check', 'wounds'],
      ['check', 'surroundings'],
      ['wait', 'watch'],
      ['keep', 'watching'],
      ['pick', 'up'],
      ['search', 'body'],
      ['search', 'corpse'],
      ['who', 'is', 'here'],
    ],
  },
};

const STUNT_WORDS = [
  'backflip', 'frontflip', 'somersault', 'cartwheel', 'handspring', 'flip',
  'parkour', 'acrobatic', 'blindfold',
];

const STUNT_PHRASES = [
  ['triple', 'backflip'],
  ['double', 'backflip'],
  ['swing', 'across'],
  ['dive', 'through'],
  ['leap', 'over'],
  ['jump', 'over'],
  ['jump', 'across'],
  ['slide', 'under'],
  ['sprint', 'across'],
  ['drop', 'from'],
  ['two', 'guns'],
];

const PRONOUN_ENTITY_REGEX =
  /\b(him|her|them|himself|herself|themselves|the guy|that guy|the man|the woman|the bastard|the target|the foe|the enemy|the attacker|the hostile)\b/i;

const PRONOUN_OBJECT_REGEX =
  /\b(it|that|this|the latch|the lock|the hatch|the door|the fixture|the cable|the wire|the panel|the grate|the box|the crate|the safe|the light)\b/i;

/**
 * Smart Entity Resolver with Pronoun Binding:
 * Resolves explicit names/roles first, then binds pronouns ("him", "her", "them", "the guard")
 * to `campaign.lastTargetEntityId` (if still valid in the room) or the primary engaged threat.
 */
export function resolveTargetEntityWithPronouns(params: {
  rawInput: string;
  currentLoc: LocationNode;
  lastTargetEntityId?: string;
  verifiedNpc?: LocationNpc;
  allowDead?: boolean;
}): { npc?: LocationNpc; explicitOrPronoun: boolean } {
  const { rawInput, currentLoc, lastTargetEntityId, verifiedNpc, allowDead = false } = params;
  if (verifiedNpc) return { npc: verifiedNpc, explicitOrPronoun: true };

  const lower = rawInput.toLowerCase();
  const tokens = tokenizeInput(rawInput);
  const candidates = currentLoc.npcs.filter(
    (n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE' || (allowDead && n.status === 'DEAD')
  );
  if (candidates.length === 0) return { npc: undefined, explicitOrPronoun: false };

  // 1. Direct or fuzzy name match
  const byName = candidates.find((n) =>
    n.name
      .toLowerCase()
      .split(/\s+/)
      .some((part) => part.length >= 3 && (lower.includes(part) || bestFuzzyKeywordMatch(tokens, [part]).score >= 0.84))
  );
  if (byName) return { npc: byName, explicitOrPronoun: true };

  // 2. Direct or fuzzy role/species match
  const byRole = candidates.find((n) =>
    `${n.role} ${n.species ?? ''}`
      .toLowerCase()
      .split(/\s+/)
      .some((part) => part.length >= 4 && (lower.includes(part) || bestFuzzyKeywordMatch(tokens, [part]).score >= 0.84))
  );
  if (byRole) return { npc: byRole, explicitOrPronoun: true };

  // 3. Generic archetype nouns
  if (bestFuzzyKeywordMatch(tokens, ['monster', 'creature', 'beast', 'hound', 'mastiff', 'boar', 'swarm', 'stalker', 'drone', 'turret', 'horror', 'predator', 'thing']).score >= 0.82) {
    const mon = candidates.find((n) => n.entityType === 'MONSTER');
    if (mon) return { npc: mon, explicitOrPronoun: true };
  }
  if (bestFuzzyKeywordMatch(tokens, ['guard', 'sentry', 'patrol', 'soldier', 'redcoat', 'corsair', 'enforcer', 'gunman', 'warden', 'watchman']).score >= 0.82) {
    const guard = candidates.find(
      (n) =>
        n.entityType !== 'MONSTER' &&
        (n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
    );
    if (guard) return { npc: guard, explicitOrPronoun: true };
  }
  if (bestFuzzyKeywordMatch(tokens, ['civilian', 'clerk', 'purser', 'scribe', 'printer', 'tech', 'bystander', 'surgeon', 'medic', 'informant', 'ally']).score >= 0.82) {
    const civ = candidates.find((n) => n.threatTag === 'UNARMED_CIVILIAN');
    if (civ) return { npc: civ, explicitOrPronoun: true };
  }

  // 4. Smart pronoun binding ("charge him", "shoot her", "knock them down", "tacle him")
  const hasPronoun = PRONOUN_ENTITY_REGEX.test(lower);
  if (hasPronoun) {
    if (lastTargetEntityId) {
      const remembered = candidates.find((n) => n.id === lastTargetEntityId);
      if (remembered) return { npc: remembered, explicitOrPronoun: true };
    }
    const engaged = candidates.find((n) => n.awareness === 'ENGAGED' && n.status === 'ACTIVE');
    if (engaged) return { npc: engaged, explicitOrPronoun: true };
    const hostile = candidates.find((n) => (n.disposition === 'hostile' || n.entityType === 'MONSTER') && n.status === 'ACTIVE');
    if (hostile) return { npc: hostile, explicitOrPronoun: true };
    return { npc: candidates[0], explicitOrPronoun: true };
  }

  // 5. Passive context fallback (remembered target first, then engaged, then first present)
  if (lastTargetEntityId) {
    const remembered = candidates.find((n) => n.id === lastTargetEntityId);
    if (remembered) return { npc: remembered, explicitOrPronoun: false };
  }
  const engaged = candidates.find((n) => n.awareness === 'ENGAGED' && n.status === 'ACTIVE');
  if (engaged) return { npc: engaged, explicitOrPronoun: false };
  return { npc: candidates[0], explicitOrPronoun: false };
}

/**
 * Smart Room Object Resolver with Pronoun Binding:
 * Matches typed nouns (including typos like "htach"->"hatch", "lanter"->"lantern")
 * against `currentLoc.objects`, or binds `"pry it open"` / `"cut it"` to `lastReferencedProp`.
 */
export function resolveTargetRoomObject(params: {
  rawInput: string;
  currentLoc: LocationNode;
  allLocations: LocationNode[];
  lastReferencedProp?: string;
}): { obj?: RoomStatefulObject; explicitOrPronoun: boolean } {
  const { rawInput, currentLoc, allLocations, lastReferencedProp } = params;
  const objects =
    currentLoc.objects && currentLoc.objects.length > 0
      ? currentLoc.objects
      : hydrateLocationObjects(currentLoc, allLocations, 17);

  if (objects.length === 0) return { obj: undefined, explicitOrPronoun: false };

  const lower = rawInput.toLowerCase();
  const tokens = tokenizeInput(rawInput);

  // 1. Direct or fuzzy match against object names
  let bestObj: RoomStatefulObject | undefined;
  let bestScore = 0;
  for (const obj of objects) {
    const nameLower = obj.name.toLowerCase();
    if (nameLower.length >= 4 && lower.includes(nameLower)) {
      return { obj, explicitOrPronoun: true };
    }
    const nameWords = tokenizeInput(obj.name).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
    const match = bestFuzzyKeywordMatch(tokens, nameWords);
    if (match.score > bestScore && match.score >= 0.82) {
      bestScore = match.score;
      bestObj = obj;
    }
  }
  if (bestObj) return { obj: bestObj, explicitOrPronoun: true };

  // 2. Category noun match (e.g., "hatch", "door", "lantern", "wire", "lock", "crate", "locker")
  if (bestFuzzyKeywordMatch(tokens, ['lantern', 'lamp', 'light', 'bulb', 'torch', 'fuse', 'fixture']).score >= 0.82) {
    const lightObj = objects.find((o) => o.kind === 'fixture');
    if (lightObj) return { obj: lightObj, explicitOrPronoun: true };
  }
  if (bestFuzzyKeywordMatch(tokens, ['hatch', 'door', 'gate', 'arch', 'grate', 'bulkhead', 'airlock', 'passage', 'exit', 'latch']).score >= 0.82) {
    const lockedOrJammed = objects.find((o) => o.kind === 'exit' && (o.status === 'LOCKED' || o.status === 'JAMMED'));
    const anyExit = lockedOrJammed ?? objects.find((o) => o.kind === 'exit');
    if (anyExit) return { obj: anyExit, explicitOrPronoun: true };
  }
  if (bestFuzzyKeywordMatch(tokens, ['wire', 'wiring', 'cable', 'snare', 'trap', 'valve', 'steam', 'hazard', 'power', 'panel']).score >= 0.82) {
    const hazObj = objects.find((o) => o.kind === 'hazard' && o.status === 'INTACT') ?? objects.find((o) => o.kind === 'hazard');
    if (hazObj) return { obj: hazObj, explicitOrPronoun: true };
  }
  if (bestFuzzyKeywordMatch(tokens, ['locker', 'lockers', 'crate', 'desk', 'safe', 'bag', 'chest', 'drawer', 'cabinet', 'console', 'cover', 'pillar', 'barricade']).score >= 0.82) {
    const propObj = objects.find((o) => o.kind === 'prop');
    if (propObj) return { obj: propObj, explicitOrPronoun: true };
  }

  // 3. Pronoun binding ("pry it open", "cut it", "unlock that")
  if (PRONOUN_OBJECT_REGEX.test(lower) && lastReferencedProp) {
    const remembered = objects.find(
      (o) => o.id === lastReferencedProp || o.name.toLowerCase() === lastReferencedProp.toLowerCase()
    );
    if (remembered) return { obj: remembered, explicitOrPronoun: true };
  }

  // Fallback for "pry it open" when no previous prop was saved yet: pick first locked/jammed exit or intact hazard
  if (/\b(it|that|this)\b/i.test(lower)) {
    const actionable =
      objects.find((o) => o.kind === 'exit' && (o.status === 'LOCKED' || o.status === 'JAMMED')) ??
      objects.find((o) => o.kind === 'hazard' && o.status === 'INTACT') ??
      objects.find((o) => o.kind === 'prop' && o.status === 'INTACT');
    if (actionable) return { obj: actionable, explicitOrPronoun: true };
  }

  return { obj: undefined, explicitOrPronoun: false };
}

/**
 * Scored 8-Bucket Typo-Proof Fuzzy Intent Resolver.
 * Replaces brittle exact-word regex chains with weighted scoring across all 8 tactical buckets.
 */
export function resolveFuzzyIntent(params: {
  rawInput: string;
  usesAmmo: boolean;
  hasExplicitExit: boolean;
  hasExplicitNpc: boolean;
  hasExplicitObject: boolean;
  targetNpc?: LocationNpc;
  targetObj?: RoomStatefulObject;
}): FuzzyIntentResolution {
  const { rawInput, usesAmmo, hasExplicitExit, hasExplicitNpc, hasExplicitObject, targetNpc, targetObj } = params;
  const lower = rawInput.toLowerCase().trim();
  const tokens = tokenizeInput(rawInput);

  // Key tactical sub-flags (fuzzy-aware)
  const isStunt =
    bestFuzzyKeywordMatch(tokens, STUNT_WORDS).score >= 0.82 ||
    STUNT_PHRASES.some((ph) => hasFuzzyPhrase(tokens, ph) >= 0.8);

  const isLightSabotage =
    (bestFuzzyKeywordMatch(tokens, ['kick', 'smash', 'shoot', 'cut', 'kill', 'extinguish', 'douse', 'break', 'shatter']).score >= 0.82 &&
      bestFuzzyKeywordMatch(tokens, ['lantern', 'lamp', 'light', 'lights', 'bulb', 'torch', 'fuse', 'power', 'fixture']).score >= 0.82) ||
    hasFuzzyPhrase(tokens, ['kill', 'lights']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['cut', 'power']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['douse', 'lantern']) >= 0.82;

  const isKidnap =
    bestFuzzyKeywordMatch(tokens, ['kidnap', 'restrain', 'gag', 'hostage', 'chloroform']).score >= 0.82 ||
    hasFuzzyPhrase(tokens, ['tie', 'up']) >= 0.85 ||
    hasFuzzyPhrase(tokens, ['drag', 'captive']) >= 0.82;

  const isBetray =
    bestFuzzyKeywordMatch(tokens, ['betray', 'backstab']).score >= 0.82 ||
    hasFuzzyPhrase(tokens, ['stab', 'back']) >= 0.85 ||
    hasFuzzyPhrase(tokens, ['double', 'cross']) >= 0.82 ||
    /\b(sell out|shoot .* ally)\b/.test(lower);

  const isRob =
    bestFuzzyKeywordMatch(tokens, ['rob', 'pickpocket', 'mug', 'loot', 'collect', 'steal']).score >= 0.82 ||
    /\b(strip .* gear|take .* gun|take .* keys|grab .* loot)\b/.test(lower);

  const isCoerciveParley =
    bestFuzzyKeywordMatch(tokens, [
      'bluff', 'lie', 'deceive', 'trick', 'intimidate', 'threaten', 'bribe',
      'blackmail', 'extort', 'coerce', 'demand', 'distract', 'recruit', 'ally',
    ]).score >= 0.78 ||
    hasFuzzyPhrase(tokens, ['forged', 'pass']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['fake', 'pass']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['show', 'pass']) >= 0.8 ||
    /\b(order them|make them|convince .* (leave|drop|surrender|hand over|open|unlock))\b/.test(lower);

  const isGrappleKnockdown =
    bestFuzzyKeywordMatch(tokens, ['tackle', 'shove', 'grapple', 'wrestle', 'pin', 'ram', 'slam', 'charge', 'lunge', 'trip', 'headbutt', 'bulldoze']).score >= 0.78 ||
    hasFuzzyPhrase(tokens, ['knock', 'over']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['knock', 'down']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['take', 'down']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['pin', 'down']) >= 0.8;

  const isDisarmAttempt =
    bestFuzzyKeywordMatch(tokens, ['disarm']).score >= 0.82 ||
    hasFuzzyPhrase(tokens, ['knock', 'weapon']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['wrench', 'gun']) >= 0.8;

  const isPryOrForce =
    bestFuzzyKeywordMatch(tokens, ['pry', 'lever', 'force', 'wedge', 'jam', 'barricade', 'wrench', 'heave', 'smash', 'break', 'rip', 'muscle']).score >= 0.8 ||
    hasFuzzyPhrase(tokens, ['force', 'open']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['pry', 'open']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['break', 'open']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['kick', 'open']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['kick', 'down']) >= 0.8;

  const isDelicateLockpick =
    (bestFuzzyKeywordMatch(tokens, ['pick', 'lockpick', 'bypass', 'hack', 'key', 'keycard']).score >= 0.82 &&
      !bestFuzzyKeywordMatch(tokens, ['pry', 'force', 'smash', 'kick', 'break', 'rip', 'wrench', 'lever']).score) ||
    hasFuzzyPhrase(tokens, ['pick', 'lock']) >= 0.82;

  const isEndureGrit =
    bestFuzzyKeywordMatch(tokens, ['endure', 'withstand', 'resist']).score >= 0.8 ||
    hasFuzzyPhrase(tokens, ['hold', 'breath']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['push', 'through']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['tough', 'out']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['shrug', 'off']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['steady', 'myself']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['keep', 'standing']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['ignore', 'pain']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['grit', 'teeth']) >= 0.8 ||
    hasFuzzyPhrase(tokens, ['power', 'through']) >= 0.8;

  const isReloadOrLight =
    bestFuzzyKeywordMatch(tokens, ['reload', 'flare', 'ignite']).score >= 0.82 ||
    hasFuzzyPhrase(tokens, ['switch', 'on']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['turn', 'on']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['light', 'torch']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['light', 'lantern']) >= 0.82 ||
    hasFuzzyPhrase(tokens, ['throw', 'flare']) >= 0.82;

  // Score all 8 buckets
  const scores: Record<IntentBucket, number> = {
    GRAPPLE_SHOVE: 0,
    ATTACK: 0,
    MANIPULATE: 0,
    MOVE: 0,
    SNEAK_POSITION: 0,
    SOCIAL: 0,
    USE_HEAL_RELOAD: 0,
    INSPECT_LISTEN: 0,
  };

  const details: BucketScoreDetail[] = [];

  (Object.keys(BUCKET_KEYWORDS) as IntentBucket[]).forEach((bucket) => {
    const def = BUCKET_KEYWORDS[bucket];
    let total = 0;
    const matchedTerms: string[] = [];

    for (const kw of def.words) {
      const m = bestFuzzyKeywordMatch(tokens, [kw]);
      if (m.score >= 0.72) {
        total += m.score;
        matchedTerms.push(kw);
      }
    }
    for (const ph of def.phrases) {
      const ps = hasFuzzyPhrase(tokens, ph);
      if (ps >= 0.78) {
        total += ps * 1.45;
        matchedTerms.push(ph.join(' '));
      }
    }

    scores[bucket] = Number(total.toFixed(3));
    details.push({
      bucket,
      score: scores[bucket],
      matchedTerms,
      suggestedSkill: getDefaultBucketSkill(bucket, {
        usesAmmo,
        isStunt,
        isPryOrForce,
        isDelicateLockpick,
        isEndureGrit,
        lower,
        tokens,
      }),
    });
  });

  // Contextual tie-breakers & boosts so intent routing stays ultra-accurate:
  if (usesAmmo) {
    scores.ATTACK += 1.6;
  }
  if (isLightSabotage) {
    scores.MANIPULATE += 2.2;
  }
  if (isGrappleKnockdown || isDisarmAttempt || isKidnap) {
    scores.GRAPPLE_SHOVE += 1.3;
  }
  if (isBetray) {
    scores.ATTACK += 1.4;
  }
  if (isEndureGrit) {
    scores.USE_HEAL_RELOAD += 1.5;
  }
  if (isReloadOrLight) {
    scores.USE_HEAL_RELOAD += 1.3;
  }
  if (hasExplicitExit && scores.SOCIAL < 0.8 && scores.ATTACK < 0.8 && scores.GRAPPLE_SHOVE < 0.8) {
    scores.MOVE += 1.35;
  }
  if (hasExplicitObject && targetObj) {
    if (scores.MANIPULATE > 0) scores.MANIPULATE += 0.55;
    if (scores.INSPECT_LISTEN > 0) scores.INSPECT_LISTEN += 0.45;
  }
  if (hasExplicitNpc && targetNpc && rawInput.includes('?') && scores.ATTACK === 0 && scores.GRAPPLE_SHOVE === 0) {
    scores.SOCIAL += 1.2;
  }
  if (isStunt && scores.ATTACK === 0 && scores.GRAPPLE_SHOVE === 0) {
    scores.MOVE += 1.1;
  }

  // Refresh detail scores & sort descending
  for (const d of details) {
    d.score = Number(scores[d.bucket].toFixed(3));
    d.suggestedSkill = getDefaultBucketSkill(d.bucket, {
      usesAmmo,
      isStunt,
      isPryOrForce,
      isDelicateLockpick,
      isEndureGrit,
      lower,
      tokens,
    });
  }
  details.sort((a, b) => b.score - a.score);

  const isAggressiveOrActive =
    isStunt ||
    usesAmmo ||
    scores.ATTACK >= 0.8 ||
    scores.GRAPPLE_SHOVE >= 0.8 ||
    scores.MANIPULATE >= 0.8 ||
    isRob ||
    isKidnap ||
    isBetray;

  const isPureObservation =
    !isAggressiveOrActive &&
    !isCoerciveParley &&
    scores.SOCIAL < 0.8 &&
    scores.MOVE < 0.8 &&
    scores.USE_HEAL_RELOAD < 0.8 &&
    scores.SNEAK_POSITION < 0.8 &&
    (bestFuzzyKeywordMatch(tokens, ['look', 'watch', 'observe', 'study', 'listen', 'survey', 'scan', 'peek', 'scope', 'status']).score >= 0.82 ||
      hasFuzzyPhrase(tokens, ['check', 'exits']) >= 0.8 ||
      hasFuzzyPhrase(tokens, ['check', 'doors']) >= 0.8 ||
      hasFuzzyPhrase(tokens, ['check', 'room']) >= 0.8 ||
      hasFuzzyPhrase(tokens, ['size', 'up']) >= 0.8 ||
      hasFuzzyPhrase(tokens, ['take', 'stock']) >= 0.8 ||
      /\b(from cover|who is here|what are they doing|check surroundings|check gear|check wounds)\b/.test(lower)) &&
    !bestFuzzyKeywordMatch(tokens, ['search', 'rummage', 'investigate', 'spot', 'analyze', 'decipher', 'loot', 'rob', 'steal', 'pickpocket']).score;

  const isNaturalConversation =
    !isAggressiveOrActive &&
    !isCoerciveParley &&
    (rawInput.includes('?') ||
      bestFuzzyKeywordMatch(tokens, ['ask', 'talk', 'speak', 'greet', 'question', 'whisper', 'tell', 'chat', 'inquire']).score >= 0.82 ||
      /\b(who are you|what happened|where is|what do you know|how do i get)\b/.test(lower));

  const winner = details[0];
  const topScore = winner?.score ?? 0;

  // Honest Clarification Rule: if NO bucket has any confident match (< 0.72), NEVER silently fall back to WITS!
  const needsClarification = topScore < 0.72 && !hasExplicitExit && !isNaturalConversation;

  return {
    topBucket: needsClarification ? null : winner.bucket,
    topScore,
    scores,
    details,
    suggestedSkill: needsClarification ? 'wits' : winner.suggestedSkill,
    needsClarification,
    isStunt,
    isLightSabotage,
    isNaturalConversation,
    isCoerciveParley,
    isPureObservation,
    isKidnap,
    isBetray,
    isRob,
    isPryOrForce,
    isDelicateLockpick,
    isEndureGrit,
    isReloadOrLight,
    isGrappleKnockdown,
    isDisarmAttempt,
  };
}

function getDefaultBucketSkill(
  bucket: IntentBucket,
  ctx: {
    usesAmmo: boolean;
    isStunt: boolean;
    isPryOrForce: boolean;
    isDelicateLockpick: boolean;
    isEndureGrit: boolean;
    lower: string;
    tokens: string[];
  }
): SkillKey {
  switch (bucket) {
    case 'GRAPPLE_SHOVE':
      return ctx.isStunt ? 'agility' : 'brawn';
    case 'ATTACK': {
      const isRangedThrow =
        ctx.usesAmmo ||
        bestFuzzyKeywordMatch(ctx.tokens, ['throw', 'toss', 'snipe', 'shoot', 'fire']).score >= 0.82;
      return isRangedThrow || ctx.isStunt ? 'agility' : 'brawn';
    }
    case 'MANIPULATE': {
      if (ctx.isDelicateLockpick) return 'craft';
      const isForceMuscle =
        ctx.isPryOrForce &&
        bestFuzzyKeywordMatch(ctx.tokens, ['force', 'kick', 'smash', 'break', 'heave', 'lift', 'muscle', 'rip', 'wedge', 'barricade', 'pry', 'wrench', 'lever']).score >= 0.82 &&
        bestFuzzyKeywordMatch(ctx.tokens, ['wire', 'hack', 'rig', 'repair', 'weld', 'tinker', 'craft', 'pick', 'lockpick', 'bypass']).score < 0.82;
      return isForceMuscle ? 'brawn' : 'craft';
    }
    case 'MOVE':
      return 'agility';
    case 'SNEAK_POSITION':
      return 'agility';
    case 'SOCIAL':
      return 'nerve';
    case 'USE_HEAL_RELOAD': {
      if (ctx.isEndureGrit) return 'grit';
      const isCraftMedical =
        bestFuzzyKeywordMatch(ctx.tokens, ['bandage', 'stitch', 'medkit', 'splint', 'tourniquet', 'reload', 'flare', 'patch', 'treat']).score >= 0.8 ||
        hasFuzzyPhrase(ctx.tokens, ['switch', 'on']) >= 0.8;
      return isCraftMedical ? 'craft' : 'grit';
    }
    case 'INSPECT_LISTEN':
    default:
      return 'wits';
  }
}

/**
 * Generates a blunt, grounded 1-line clarification prompt referencing real objects,
 * NPCs, and exits in the current room — costs 0 turns and 0 Heat.
 */
export function buildClarificationPrompt(
  currentLoc: LocationNode,
  campaign: CampaignState
): string {
  const hints: string[] = [];

  const activeNpc = currentLoc.npcs.find((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE');
  if (activeNpc) {
    hints.push(`confront or talk to ${activeNpc.name}`);
  }

  const actionableObj = (currentLoc.objects ?? []).find(
    (o) => o.status === 'LOCKED' || o.status === 'JAMMED' || (o.kind === 'hazard' && o.status === 'INTACT') || (o.kind === 'prop' && o.status === 'INTACT')
  );
  if (actionableObj) {
    if (actionableObj.status === 'LOCKED' || actionableObj.status === 'JAMMED') {
      hints.push(`pry or unlock ${actionableObj.name}`);
    } else if (actionableObj.kind === 'hazard') {
      hints.push(`disable ${actionableObj.name}`);
    } else {
      hints.push(`search ${actionableObj.name}`);
    }
  }

  const connected = currentLoc.connections
    .map((id) => campaign.locations.find((l) => l.id === id))
    .filter((l): l is LocationNode => Boolean(l));
  if (connected[0]) {
    hints.push(`move toward ${connected[0].name}`);
  }

  if (hints.length === 0) {
    return `Unclear action in ${currentLoc.name} — describe a concrete move (look around, sneak, inspect, or head for an exit).`;
  }

  return `Unclear action — be specific with what's in ${currentLoc.name}: ${hints.slice(0, 3).join(', ')}, or look around.`;
}
