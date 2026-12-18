import type { SeededRng } from './rng';
import type { EraPool } from './types';

export type NameEraStyle =
  | 'modern_crime'
  | 'fantasy'
  | 'scifi'
  | 'global_spy'
  | 'wartime'
  | 'steampunk_arcane';

interface EraNamePool {
  firstNames: string[];
  lastNames: string[];
  syllableA: string[];
  syllableB: string[];
  syllableC: string[];
  epithets: string[];
}

const NAME_POOLS: Record<NameEraStyle, EraNamePool> = {
  modern_crime: {
    firstNames: [
      'Dante', 'Carmen', 'Rico', 'Elena', 'Marco', 'Nadia', 'Sal', 'Tessa',
      'Victor', 'Maya', 'Hector', 'Lydia', 'Omar', 'Chloe', 'Frankie', 'Sonia',
      'Jules', 'Devon', 'Manny', 'Iris', 'Ray', 'Bianca', 'Kenji', 'Vera',
      'Gabe', 'Rosa', 'Toby', 'Zoe', 'Arturo', 'Celine', 'Eddie', 'Naomi',
    ],
    lastNames: [
      'Moretti', 'Delgado', 'Vargas', 'Kowalski', 'Reyes', 'Castellano', 'Sato', 'Brooks',
      'Navarro', 'Romano', 'Mercer', 'Solis', 'Alvarez', 'Hollis', 'Perrin', 'Cardenas',
      'Chen', 'Okafor', 'Diaz', 'Lombardi', 'Galloway', 'Park', 'Salazar', 'Ferraro',
      'Mendez', 'Kessler', 'Cortez', 'Bianchi', 'Valdez', 'Harlow', 'Gomez', 'Vance',
    ],
    syllableA: ['Mar', 'Sal', 'Vin', 'Car', 'Dan', 'Rec', 'Lor', 'Val', 'Ter', 'Bel'],
    syllableB: ['en', 'io', 'an', 'el', 'or', 'as', 'in', 'ar', 'et', 'on'],
    syllableC: ['ti', 'ez', 'no', 'lo', 'ra', 'co', 'so', 'va', 'ro', 'da'],
    epithets: [
      'The Auditor', 'Two-Tone', 'Cold Ledger', 'Brick-Hand', 'Velvet',
      'Dead-Drop', 'Glass-Eye', 'Chrome-Tooth', 'Night-Shift', 'Clean-Sweep',
    ],
  },
  fantasy: {
    firstNames: [
      'Aldric', 'Isolde', 'Rowan', 'Mireille', 'Thane', 'Sabine', 'Gideon', 'Elara',
      'Cassian', 'Freya', 'Bastian', 'Nora', 'Dorian', 'Lyra', 'Torin', 'Celia',
      'Harlan', 'Maeve', 'Lucian', 'Astrid', 'Cedric', 'Helena', 'Alaric', 'Margot',
      'Evander', 'Clara', 'Bram', 'Ysolde', 'Kaelen', 'Tamsin', 'Orin', 'Vesper',
    ],
    lastNames: [
      'Blackwood', 'Ashford', 'Crowe', 'Halloway', 'Kestrel', 'Dusk', 'Bramwell', 'Thorne',
      'Calder', 'Graves', 'Redmond', 'Lockwood', 'Whitmore', 'Langley', 'Hargreaves', 'Pembroke',
      'Alden', 'Vane', 'Moreau', 'Sterling', 'Rooks', 'Fairfax', 'Waverly', 'Sinclair',
      'Fenwick', 'Marrow', 'Briar', 'Cairn', 'Dunmore', 'Hawthorne', 'Oakhaven', 'Vale',
    ],
    syllableA: ['Ael', 'Cor', 'Bal', 'Mor', 'Ser', 'Val', 'Fen', 'Gal', 'Tor', 'Syl'],
    syllableB: ['en', 'ir', 'an', 'or', 'is', 'ul', 'ar', 'yn', 'os', 'el'],
    syllableC: ['ric', 'wyn', 'dor', 'eth', 'mir', 'ian', 'oth', 'ane', 'ven', 'orn'],
    epithets: [
      'Ash-Hand', 'Lantern-Bearer', 'Grim-Tally', 'Iron-Vow', 'Cinder-Tongue',
      'Crypt-Walker', 'Sable-Cloak', 'Pale-Seal', 'Hollow-Eye', 'Oath-Breaker',
    ],
  },
  scifi: {
    firstNames: [
      'Maren', 'Vex', 'Kael', 'Sora', 'Jorin', 'Tamsin', 'Dax', 'Nadia',
      'Bram', 'Rhea', 'Corvus', 'Lin', 'Oren', 'Kira', 'Stellan', 'Yara',
      'Garrick', 'Nyx', 'Pietro', 'Sable', 'Tarek', 'Ines', 'Cato', 'Zora',
      'Ronan', 'Veda', 'Silas', 'Freya', 'Quill', 'Anika', 'Soren', 'Lyris',
    ],
    lastNames: [
      'Vance', 'Orlov', 'Chen', 'Pike', 'Sato', 'Mercer', 'Reyes', 'Volkov',
      'Harrow', 'Trell', 'Dumont', 'Kessler', 'Mori', 'Voss', 'Alvarez', 'Novak',
      'Kerr', 'Driscoll', 'Solis', 'Bauer', 'Linden', 'Cruz', 'Marek', 'Thorne',
      'Okafor', 'Jensen', 'Ramos', 'Kestrel', 'Takahashi', 'Kovac', 'Nasser', 'Strickland',
    ],
    syllableA: ['Kae', 'Zor', 'Vex', 'Syr', 'Tor', 'Ryn', 'Cal', 'Nov', 'Dax', 'Qor'],
    syllableB: ['li', 'en', 'ra', 'os', 'ik', 'an', 'ev', 'or', 'un', 'is'],
    syllableC: ['on', 'is', 'ek', 'ar', 'en', 'ux', 'al', 'ir', 'os', 'an'],
    epithets: [
      'Ghostline', 'Zero-G', 'Hull-Rat', 'Cold-Burn', 'Beacon',
      'Dead-Vector', 'Glass-Visor', 'Airlock', 'Static', 'Drift-King',
    ],
  },
  global_spy: {
    firstNames: [
      'Julian', 'Nadia', 'Henrik', 'Amina', 'Sasha', 'Claire', 'Matteo', 'Katya',
      'Tariq', 'celeste', 'Willem', 'Farah', 'Lukas', 'Ingrid', 'Rafael', 'Yuki',
      'Olivier', 'daria', 'Stefan', 'Ananya', 'Martin', 'Beatrice', 'Aleksei', 'Hana',
      'Emile', 'Leila', 'Gregor', 'Simone', 'Nikolai', 'Mina', 'Sebastian', 'Eva',
    ].map((n) => n.charAt(0).toUpperCase() + n.slice(1)),
    lastNames: [
      'Lindqvist', 'Delacroix', 'Kovacs', 'Al-Mansoor', 'Richter', 'Takahashi', 'Fontaine', 'Sokolov',
      'Bennet', 'Vidal', 'Hagen', 'Osei', 'Marchetti', 'Keller', 'Morozov', 'Carvalho',
      'Bergstrom', 'Bhatia', 'Vasseur', 'Novotny', 'Morel', 'Petrova', 'Ibrahim', 'Halvorsen',
      'Bauer', 'Navarro', 'Kravchenko', 'Duval', 'Sato', 'Heller', 'Costa', 'Aubert',
    ],
    syllableA: ['Vas', 'Kor', 'Bel', 'Mar', 'Sol', 'Ren', 'Hal', 'Del', 'Kri', 'Val'],
    syllableB: ['en', 'ov', 'ai', 'er', 'in', 'or', 'as', 'el', 'ik', 'an'],
    syllableC: ['ka', 'er', 'on', 'is', 'en', 'va', 'et', 'ov', 'al', 'in'],
    epithets: [
      'The Diplomat', 'Cipher-Nine', 'Clean-Glove', 'White-Noise', 'The Attaché',
      'Dead-Letter', 'Glass-Key', 'Silver-Wire', 'Cold-Cover', 'The Courier',
    ],
  },
  wartime: {
    firstNames: [
      'Tomasz', 'Klara', 'Marek', 'Hanna', 'Pavel', 'Anya', 'Viktor', 'Marta',
      'Jakub', 'Elena', 'Lukas', 'Petra', 'Anton', 'Sofie', 'Roman', 'Vera',
      'Dawid', 'Irena', 'Oskar', 'Nora', 'Filip', 'Magda', 'Emil', 'Zofia',
      'Kasper', 'Ilona', 'Stefan', 'Berta', 'Josef', 'Milena', 'Henrik', 'Lina',
    ],
    lastNames: [
      'Kowalski', 'Novak', 'Bauer', 'Horvat', 'Kral', 'Dvorak', 'Varga', 'Zeman',
      'Sokol', 'Keller', 'Urban', 'Marek', 'Blaha', 'Krupa', 'Polak', 'Richter',
      'Barta', 'Kucera', 'Wolf', 'Toth', 'Nemec', 'Fiala', 'Cerny', 'Kovac',
      'Svec', 'Ruzicka', 'Bohm', 'Sedlak', 'Konecny', 'Vavra', 'Holub', 'Klima',
    ],
    syllableA: ['Kor', 'Mar', 'Pav', 'Vik', 'Jar', 'Tom', 'Rud', 'Kas', 'Lud', 'Bran'],
    syllableB: ['ek', 'an', 'or', 'in', 'av', 'el', 'os', 'ir', 'en', 'ak'],
    syllableC: ['ov', 'ic', 'ek', 'er', 'in', 'ak', 'or', 'an', 'is', 'ko'],
    epithets: [
      'Siren', 'Shell-Shock', 'Bell-Tower', 'Ration-Boss', 'Wire-Cutter',
      'Night-Watch', 'Cinder', 'Iron-Rung', 'Trench-Rat', 'Last-Train',
    ],
  },
  steampunk_arcane: {
    firstNames: [
      'Alistair', 'Beatrix', 'Gideon', 'Clarissa', 'Phineas', 'Octavia', 'Edmund', 'Lavinia',
      'Thaddeus', 'Evangeline', 'Barnaby', 'Cordelia', 'Percival', 'Seraphina', 'Ignatius', 'Millicent',
      'Arthur', 'Genevieve', 'Cornelius', 'Aurelia', 'Horatio', 'Rosalind', 'Ambrose', 'Wilhelmina',
      'Leopold', 'Prudence', 'Reginald', 'Florence', 'Cyrus', 'Harriet', 'Silas', 'Eleanor',
    ],
    lastNames: [
      'Cogsworth', 'Blackwell', 'Pemberton', 'Vane', 'Hargreaves', 'Whitaker', 'Ashcroft', 'Sterling',
      'Bramwell', 'Thornfield', 'Redgrave', 'Pendleton', 'Kensington', 'Fairchild', 'Waverly', 'Aldridge',
      'Grimshaw', 'Lockhart', 'Cromwell', 'Ravenscroft', 'Fletcher', 'Barrow', 'Montague', 'Carlisle',
      'Sutton', 'Hawkins', 'Langford', 'Cavendish', 'Davenport', 'Sinclair', 'Mercer', 'Hollis',
    ],
    syllableA: ['Aet', 'Cor', 'Bra', 'Thad', 'Pel', 'Mor', 'Cal', 'Flet', 'Gid', 'Ald'],
    syllableB: ['er', 'in', 'or', 'al', 'en', 'us', 'is', 'an', 'ed', 'ol'],
    syllableC: ['ton', 'wick', 'more', 'ley', 'croft', 'well', 'ford', 'ham', 'worth', 'field'],
    epithets: [
      'Brass-Knuckle', 'Aether-Burn', 'Clock-Hand', 'Soot-Coat', 'The Alchemist',
      'Coil-Keeper', 'Glass-Lens', 'Valve-Turner', 'Spark-Tongue', 'The Guildsman',
    ],
  },
};

export interface GeneratedNameResult {
  firstName: string;
  lastName: string;
  fullName: string;
  epithet: string | null;
}

/**
 * Computes a lightweight phonetic key so names like "Kael" vs "Kail" or "Sora" vs "Zora"
 * are recognized as sounding too similar inside the same world cast.
 */
function phoneticSkeleton(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (cleaned.length <= 2) return cleaned;
  const normalized = cleaned
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/[cq]/g, 'k')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/v/g, 'f')
    .replace(/(.)\1+/g, '$1');
  const first = normalized[0];
  const rest = normalized.slice(1).replace(/[aeiou]/g, '');
  return `${first}${rest}`.slice(0, 4);
}

function hasPhoneticCollision(candidateFirst: string, usedFirstNames: Set<string>): boolean {
  const lower = candidateFirst.toLowerCase();
  const candSkel = phoneticSkeleton(candidateFirst);
  for (const existing of usedFirstNames) {
    const existLower = existing.toLowerCase();
    if (existLower === lower) return true;
    // Block identical leading 3 letters or identical phonetic consonant skeleton (if length >= 3)
    if (lower.length >= 3 && existLower.length >= 3) {
      if (lower.slice(0, 3) === existLower.slice(0, 3)) return true;
      if (candSkel.length >= 3 && candSkel === phoneticSkeleton(existing)) return true;
    }
  }
  return false;
}

export function resolveNameEraStyle(
  blueprintId: string,
  eraPools?: EraPool[]
): NameEraStyle {
  if (blueprintId === 'modern_crime' || blueprintId === 'gta_sandbox') return 'modern_crime';
  if (blueprintId === 'fantasy_dungeon' || blueprintId === 'crown_of_ashes') return 'fantasy';
  if (blueprintId === 'open_scifi' || blueprintId === 'iron_meridian') return 'scifi';
  if (blueprintId === 'spy_thriller') return 'global_spy';
  if (blueprintId === 'war_countdown') return 'wartime';
  if (blueprintId === 'steampunk_magic') return 'steampunk_arcane';

  const pools = eraPools ?? [];
  if (pools.includes('spy')) return 'global_spy';
  if (pools.includes('war')) return 'wartime';
  if (pools.includes('steampunk') || pools.includes('arcane')) return 'steampunk_arcane';
  if (pools.includes('scifi')) return 'scifi';
  if (pools.includes('fantasy')) return 'fantasy';
  return 'modern_crime';
}

/**
 * Deterministic seeded unique name generator with phonetic-collision guard
 * and optional earned epithet/callsign.
 */
export function generateUniqueName(
  rng: SeededRng,
  eraStyle: NameEraStyle,
  usedFirstNames: Set<string>,
  usedFullNames: Set<string>,
  epithetChance = 0.25,
  extraFirstNames?: string[],
  extraLastNames?: string[]
): GeneratedNameResult {
  const pool = NAME_POOLS[eraStyle] ?? NAME_POOLS.modern_crime;
  const firstCandidates = rng.shuffle(
    Array.from(new Set([...(extraFirstNames ?? []), ...pool.firstNames]))
  );
  const lastCandidates = rng.shuffle(
    Array.from(new Set([...(extraLastNames ?? []), ...pool.lastNames]))
  );

  let chosenFirst: string | null = null;

  // Pass 1: Strict uniqueness + phonetic-collision guard against curated pool
  for (const cand of firstCandidates) {
    if (!hasPhoneticCollision(cand, usedFirstNames)) {
      chosenFirst = cand;
      break;
    }
  }

  // Pass 2: Synthesize via phonetic syllable combiner if curated pool is saturated
  if (!chosenFirst) {
    for (let attempt = 0; attempt < 28; attempt += 1) {
      const synth = `${rng.pick(pool.syllableA)}${rng.pick(pool.syllableB)}${
        attempt % 2 === 0 ? rng.pick(pool.syllableC) : ''
      }`;
      const formatted = synth.charAt(0).toUpperCase() + synth.slice(1).toLowerCase();
      if (!hasPhoneticCollision(formatted, usedFirstNames)) {
        chosenFirst = formatted;
        break;
      }
    }
  }

  // Pass 3: Fallback — still guarantee strict unique first name
  if (!chosenFirst) {
    for (const cand of firstCandidates) {
      if (!usedFirstNames.has(cand.toLowerCase())) {
        chosenFirst = cand;
        break;
      }
    }
  }
  if (!chosenFirst) {
    chosenFirst = `Agent${usedFirstNames.size + 1}`;
  }

  let chosenLast = lastCandidates[0] ?? 'Mercer';
  for (const candLast of lastCandidates) {
    const candidateFull = `${chosenFirst} ${candLast}`;
    if (!usedFullNames.has(candidateFull.toLowerCase())) {
      chosenLast = candLast;
      break;
    }
  }

  const fullName = `${chosenFirst} ${chosenLast}`;
  usedFirstNames.add(chosenFirst.toLowerCase());
  usedFullNames.add(fullName.toLowerCase());

  const epithet = rng.chance(epithetChance) ? rng.pick(pool.epithets) : null;

  return {
    firstName: chosenFirst,
    lastName: chosenLast,
    fullName,
    epithet,
  };
}
