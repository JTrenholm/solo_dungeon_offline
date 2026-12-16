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

const BUILT_IN_WORLD_IDS = new Set<string>(BUILT_IN_WORLDS.map((w) => w.id));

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

// --- Campaigns (3 Save Slots) ---

export async function getAllCampaigns(): Promise<CampaignState[]> {
  try {
    const items = await runTx<CampaignState[]>(STORES.campaigns, 'readonly', (s) => s.getAll());
    return items.sort((a, b) => a.slotId - b.slotId);
  } catch {
    return [];
  }
}

export async function getCampaign(slotId: 1 | 2 | 3): Promise<CampaignState | undefined> {
  try {
    return await runTx<CampaignState | undefined>(STORES.campaigns, 'readonly', (s) => s.get(slotId));
  } catch {
    return undefined;
  }
}

export async function saveCampaign(campaign: CampaignState): Promise<void> {
  const payload: CampaignState = { ...campaign, updatedAt: Date.now() };
  await runTx(STORES.campaigns, 'readwrite', (s) => s.put(payload));
}

export async function deleteCampaign(slotId: 1 | 2 | 3): Promise<void> {
  await runTx(STORES.campaigns, 'readwrite', (s) => s.delete(slotId));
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
