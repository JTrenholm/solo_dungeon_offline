/**
 * Deterministic Seeded PRNG (FNV-1a 32-bit string hash + Mulberry32)
 * Identical seed + cartridge produces the exact same SimWorld byte-for-byte.
 */

export function hashSeedFnv1a(seed: string): number {
  let hash = 0x811c9dc5; // FNV offset basis (2166136261)
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193); // FNV prime (16777619)
  }
  return hash >>> 0;
}

export interface WeightedItem<T> {
  item: T;
  weight: number;
}

export interface SeededRng {
  readonly seed: string;
  /** Returns a float in [0, 1) */
  next: () => number;
  /** Returns an inclusive integer in [min, max] */
  int: (min: number, max: number) => number;
  /** Picks one deterministic element from a non-empty array */
  pick: <T>(arr: readonly T[]) => T;
  /** Returns a new deterministically shuffled array without mutating input */
  shuffle: <T>(arr: readonly T[]) => T[];
  /** Picks one element proportional to its positive weight */
  weightedPick: <T>(items: readonly WeightedItem<T>[]) => T;
  /** Returns true with probability p in [0, 1] */
  chance: (p: number) => boolean;
}

export function createSeededRng(seed: string): SeededRng {
  const normalized = seed.length > 0 ? seed : 'pocket-grimoire-default';
  let state = hashSeedFnv1a(normalized) || 0x9e3779b9;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (lo >= hi) return lo;
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  const pick = <T,>(arr: readonly T[]): T => {
    if (arr.length === 0) {
      throw new Error('SeededRng.pick called with an empty array');
    }
    return arr[Math.floor(next() * arr.length)];
  };

  const shuffle = <T,>(arr: readonly T[]): T[] => {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  };

  const weightedPick = <T,>(items: readonly WeightedItem<T>[]): T => {
    if (items.length === 0) {
      throw new Error('SeededRng.weightedPick called with an empty array');
    }
    let totalWeight = 0;
    for (const entry of items) {
      if (entry.weight > 0) totalWeight += entry.weight;
    }
    if (totalWeight <= 0) {
      return pick(items).item;
    }
    let threshold = next() * totalWeight;
    for (const entry of items) {
      if (entry.weight <= 0) continue;
      threshold -= entry.weight;
      if (threshold <= 0) {
        return entry.item;
      }
    }
    return items[items.length - 1].item;
  };

  const chance = (p: number): boolean => next() < p;

  return {
    seed: normalized,
    next,
    int,
    pick,
    shuffle,
    weightedPick,
    chance,
  };
}
