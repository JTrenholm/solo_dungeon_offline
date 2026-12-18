import type {
  AppSettings,
  CampaignState,
  CharacterProfile,
  GraveyardRecord,
  RulesetConfig,
  WorldPreset,
} from '../types/game';
import {
  migrateLegacySkills,
  normalizeStartingVitality,
} from '../engine/scaleMigration';
import { BUILT_IN_WORLDS } from '../worlds/builtInWorlds';
import type { PreRollContract } from '../sim/actionCompiler';
import type { V3CampaignState } from '../sim/v3Campaign';

const BUILT_IN_WORLD_IDS = new Set<string>(BUILT_IN_WORLDS.map((w) => w.id));
const ACTIVE_SESSION_STORAGE_KEY = 'pg_active_session';

const DB_NAME = 'pocket-grimoire-db';
const DB_VERSION = 1;

const STORES = {
  campaigns: 'campaigns',
  roster: 'roster',
  graveyard: 'graveyard',
  customWorlds: 'customWorlds',
  customRulesets: 'customRulesets',
  settings: 'settings',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  palette: 'noir-slate',
  sfxEnabled: true,
  sfxVolume: 0.65,
  pacing: 'cinematic',
  diceMode: 'virtual-3d',
  devilsBargainsEnabled: false,
  showBrainTrace: false,
  instantRoll: false,
  localAiEnabled: false,
  localAiModel: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
  localAiStatus: 'not-downloaded',
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.campaigns)) {
        db.createObjectStore(STORES.campaigns, { keyPath: 'slotId' });
      }
      if (!db.objectStoreNames.contains(STORES.roster)) {
        db.createObjectStore(STORES.roster, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.graveyard)) {
        db.createObjectStore(STORES.graveyard, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.customWorlds)) {
        db.createObjectStore(STORES.customWorlds, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.customRulesets)) {
        db.createObjectStore(STORES.customRulesets, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });

  return dbPromise;
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = executor(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(`IndexedDB error in ${storeName}`));
  });
}

// --- Campaigns (3 Save Slots — shared cleanly between v2 & v3) ---

export function isV3Campaign(raw: unknown): raw is V3CampaignState {
  return Boolean(
    raw &&
      typeof raw === 'object' &&
      (raw as { version?: unknown }).version === 3
  );
}

export async function getAllCampaigns(): Promise<CampaignState[]> {
  try {
    const items = await runTx<Array<CampaignState | V3CampaignState>>(
      STORES.campaigns,
      'readonly',
      (s) => s.getAll()
    );
    return items
      .filter((item): item is CampaignState => !isV3Campaign(item))
      .sort((a, b) => a.slotId - b.slotId);
  } catch {
    return [];
  }
}

export async function getAllV3Campaigns(): Promise<V3CampaignState[]> {
  try {
    const items = await runTx<Array<CampaignState | V3CampaignState>>(
      STORES.campaigns,
      'readonly',
      (s) => s.getAll()
    );
    return items
      .filter((item): item is V3CampaignState => isV3Campaign(item))
      .sort((a, b) => a.slotId - b.slotId);
  } catch {
    return [];
  }
}

export async function getCampaign(slotId: 1 | 2 | 3): Promise<CampaignState | undefined> {
  try {
    const item = await runTx<CampaignState | V3CampaignState | undefined>(
      STORES.campaigns,
      'readonly',
      (s) => s.get(slotId)
    );
    if (!item || isV3Campaign(item)) return undefined;
    return item;
  } catch {
    return undefined;
  }
}

export async function getV3Campaign(slotId: 1 | 2 | 3): Promise<V3CampaignState | undefined> {
  try {
    const item = await runTx<CampaignState | V3CampaignState | undefined>(
      STORES.campaigns,
      'readonly',
      (s) => s.get(slotId)
    );
    if (!item || !isV3Campaign(item)) return undefined;
    return item;
  } catch {
    return undefined;
  }
}

export async function saveCampaign(campaign: CampaignState): Promise<void> {
  const payload: CampaignState = { ...campaign, updatedAt: Date.now() };
  await runTx(STORES.campaigns, 'readwrite', (s) => s.put(payload));
}

export async function saveV3Campaign(campaign: V3CampaignState): Promise<void> {
  const payload: V3CampaignState = { ...campaign, version: 3, updatedAt: Date.now() };
  await runTx(STORES.campaigns, 'readwrite', (s) => s.put(payload));
}

export async function deleteCampaign(slotId: 1 | 2 | 3): Promise<void> {
  await runTx(STORES.campaigns, 'readwrite', (s) => s.delete(slotId));
}

// --- Zero-Reset Mobile Session Resume (`pg_active_session`) ---

export interface ActiveSessionRecord {
  activeSlotId: 1 | 2 | 3 | null;
  version: 2 | 3;
  activeSubTab: string;
  draftInput: string;
  pendingContract: PreRollContract | null;
  updatedAt: number;
}

export function loadActiveSession(): ActiveSessionRecord | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSessionRecord>;
    const slot = parsed.activeSlotId;
    if (slot !== 1 && slot !== 2 && slot !== 3) return null;
    const version = parsed.version === 3 ? 3 : 2;
    return {
      activeSlotId: slot,
      version,
      activeSubTab: typeof parsed.activeSubTab === 'string' ? parsed.activeSubTab : 'play',
      draftInput: typeof parsed.draftInput === 'string' ? parsed.draftInput : '',
      pendingContract: parsed.pendingContract ?? null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveActiveSession(record: ActiveSessionRecord): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      ACTIVE_SESSION_STORAGE_KEY,
      JSON.stringify({ ...record, updatedAt: Date.now() })
    );
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function clearActiveSession(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

// --- Reusable Character Roster ---

export async function getRoster(): Promise<CharacterProfile[]> {
  try {
    const items = await runTx<CharacterProfile[]>(STORES.roster, 'readonly', (s) => s.getAll());
    return items
      .map((char) => {
        const { skills, migrated } = migrateLegacySkills(char.skills);
        return migrated ? { ...char, skills } : char;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveToRoster(character: CharacterProfile): Promise<void> {
  await runTx(STORES.roster, 'readwrite', (s) => s.put(character));
}

export async function removeFromRoster(id: string): Promise<void> {
  await runTx(STORES.roster, 'readwrite', (s) => s.delete(id));
}

// --- Dead Character Graveyard / Legacy ---

export async function getGraveyard(): Promise<GraveyardRecord[]> {
  try {
    const items = await runTx<GraveyardRecord[]>(STORES.graveyard, 'readonly', (s) => s.getAll());
    return items.sort((a, b) => b.diedAt - a.diedAt);
  } catch {
    return [];
  }
}

export async function recordDeathInGraveyard(record: GraveyardRecord): Promise<void> {
  await runTx(STORES.graveyard, 'readwrite', (s) => s.put(record));
}

// --- Custom Worlds ---

export async function getCustomWorlds(): Promise<WorldPreset[]> {
  try {
    return await runTx<WorldPreset[]>(STORES.customWorlds, 'readonly', (s) => s.getAll());
  } catch {
    return [];
  }
}

export async function saveCustomWorld(world: WorldPreset): Promise<void> {
  await runTx(STORES.customWorlds, 'readwrite', (s) => s.put({ ...world, isCustom: true }));
}

export function isBuiltInWorldId(worldId: string): boolean {
  return BUILT_IN_WORLD_IDS.has(worldId);
}

export async function deleteCustomWorld(worldId: string): Promise<boolean> {
  if (!worldId || BUILT_IN_WORLD_IDS.has(worldId)) {
    return false;
  }
  await runTx(STORES.customWorlds, 'readwrite', (s) => s.delete(worldId));
  return true;
}

// --- Custom Rulesets ---

export async function getCustomRulesets(): Promise<RulesetConfig[]> {
  try {
    const items = await runTx<RulesetConfig[]>(STORES.customRulesets, 'readonly', (s) => s.getAll());
    return items.map((rs) => ({
      ...rs,
      diceSystem: 'd100',
      startingVitality: normalizeStartingVitality(rs.startingVitality),
    }));
  } catch {
    return [];
  }
}

export async function saveCustomRuleset(ruleset: RulesetConfig): Promise<void> {
  await runTx(STORES.customRulesets, 'readwrite', (s) => s.put({ ...ruleset, isCustom: true }));
}

export async function deleteCustomRuleset(id: string): Promise<void> {
  await runTx(STORES.customRulesets, 'readwrite', (s) => s.delete(id));
}

// --- App Settings ---

export async function getSettings(): Promise<AppSettings> {
  try {
    const stored = await runTx<AppSettings | undefined>(
      STORES.settings,
      'readonly',
      (s) => s.get('singleton')
    );
    return stored ? { ...DEFAULT_SETTINGS, ...stored } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await runTx(STORES.settings, 'readwrite', (s) => s.put({ ...settings, id: 'singleton' }));
}
