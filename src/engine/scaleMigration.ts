import type { SkillKey, SkillsMap } from '../types/game';

export const SKILL_BASE_VALUE = 35;
export const SKILL_BONUS_BUDGET = 120;
export const SKILL_MIN_CREATION = 20;
export const SKILL_MAX_CREATION = 80;
export const SKILL_STEP = 5;
export const SKILL_TOTAL_BUDGET = SKILL_BASE_VALUE * 6 + SKILL_BONUS_BUDGET; // 330

export const DEFAULT_STARTING_VITALITY = 100;

const SKILL_KEYS: SkillKey[] = ['brawn', 'agility', 'grit', 'wits', 'craft', 'nerve'];

/**
 * Converts a single legacy 1–5 skill value to the direct 0–100 percentile scale:
 * 1 -> 25, 2 -> 40, 3 -> 55, 4 -> 70, 5 -> 85.
 */
export function migrateSingleLegacySkill(raw: number): number {
  const n = Math.round(raw);
  if (n <= 1) return 25;
  if (n === 2) return 40;
  if (n === 3) return 55;
  if (n === 4) return 70;
  if (n === 5) return 85;
  return Math.max(5, Math.min(95, 25 + (n - 1) * 15));
}

/**
 * Detects and migrates legacy 1–5 skill blocks (all values <= 10) onto the direct 0–100 scale.
 */
export function migrateLegacySkills(
  raw: Partial<Record<SkillKey, unknown>> | SkillsMap | undefined
): { skills: SkillsMap; migrated: boolean } {
  const source = raw ?? {};
  const numericEntries = SKILL_KEYS.map((k) => {
    const val = Number(source[k]);
    return { key: k, value: Number.isFinite(val) ? val : null };
  });

  const finiteValues = numericEntries
    .map((e) => e.value)
    .filter((v): v is number => v !== null);

  const isLegacyScale =
    finiteValues.length > 0 && finiteValues.every((v) => v >= 0 && v <= 10);

  if (isLegacyScale) {
    const skills: SkillsMap = {
      brawn: SKILL_BASE_VALUE,
      agility: SKILL_BASE_VALUE,
      grit: SKILL_BASE_VALUE,
      wits: SKILL_BASE_VALUE,
      craft: SKILL_BASE_VALUE,
      nerve: SKILL_BASE_VALUE,
    };
    for (const entry of numericEntries) {
      skills[entry.key] =
        entry.value !== null ? migrateSingleLegacySkill(entry.value) : SKILL_BASE_VALUE;
    }
    return { skills, migrated: true };
  }

  const skills: SkillsMap = {
    brawn: SKILL_BASE_VALUE,
    agility: SKILL_BASE_VALUE,
    grit: SKILL_BASE_VALUE,
    wits: SKILL_BASE_VALUE,
    craft: SKILL_BASE_VALUE,
    nerve: SKILL_BASE_VALUE,
  };
  for (const entry of numericEntries) {
    skills[entry.key] =
      entry.value !== null
        ? Math.max(1, Math.min(100, Math.round(entry.value)))
        : SKILL_BASE_VALUE;
  }
  return { skills, migrated: false };
}

/**
 * Proportionally scales legacy saves with maxVitality <= 20 up to the clean 100 Vitality baseline.
 */
export function migrateLegacyVitality(
  rawVitality: unknown,
  rawMaxVitality: unknown
): { vitality: number; maxVitality: number; migrated: boolean } {
  const parsedMax = Number(rawMaxVitality);
  const maxVitality =
    Number.isFinite(parsedMax) && parsedMax > 0 ? Math.round(parsedMax) : DEFAULT_STARTING_VITALITY;
  const parsedVit = Number(rawVitality);
  const vitality =
    Number.isFinite(parsedVit) && parsedVit >= 0 ? Math.round(parsedVit) : maxVitality;

  if (maxVitality <= 20) {
    const ratio = Math.max(0, Math.min(1, vitality / Math.max(1, maxVitality)));
    return {
      vitality: Math.round(ratio * DEFAULT_STARTING_VITALITY),
      maxVitality: DEFAULT_STARTING_VITALITY,
      migrated: true,
    };
  }

  return {
    vitality: Math.max(0, Math.min(maxVitality, vitality)),
    maxVitality,
    migrated: false,
  };
}

/**
 * Normalizes a ruleset's startingVitality onto the 100 Vitality baseline (upgrading legacy <= 20 values).
 */
export function normalizeStartingVitality(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_STARTING_VITALITY;
  if (n <= 20) return DEFAULT_STARTING_VITALITY;
  return Math.max(50, Math.min(150, Math.round(n)));
}
