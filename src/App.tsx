import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Play,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { AppSettings, PaletteId } from './types/game';
import {
  DEFAULT_SETTINGS,
  clearActiveSession,
  deleteCampaign,
  getAllCampaigns,
  getAllV3Campaigns,
  getSettings,
  loadActiveSession,
  saveActiveSession,
  saveSettings,
  saveV3Campaign,
  type ActiveSessionRecord,
} from './storage/db';
import { sfx } from './audio/sfx';
import { V3PlayView } from './components/V3PlayView';
import { CampaignForgeModal } from './components/CampaignForgeModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DevBrainModal } from './components/DevBrainModal';
import { SettingsAndVaultPanel } from './components/SettingsAndVaultPanel';
import {
  createV3Campaign,
  type CreateV3CampaignParams,
  type V3CampaignState,
} from './sim/v3Campaign';
import { getWorldCartridge } from './sim/cartridges';
import { compileCustomWorldBlueprint } from './sim/worldBlueprints';
import type { CustomWorldConfig } from './sim/types';
import type { PreRollContract } from './sim/actionCompiler';

type AppScreen = 'title' | 'playing-v3';

interface LegacySlotSummary {
  name: string;
  worldName: string;
}

/** Format currency cleanly: "$80", "¢80", "£80" vs "80 GP", "80 R" */
function formatCurrency(amount: number, symbol: string): string {
  const absStr = Math.abs(amount).toLocaleString();
  const trimmed = (symbol || '¢').trim();
  const isMultiOrAlpha = trimmed.length > 1 || /^[a-zA-Z]+$/.test(trimmed);
  const sign = amount < 0 ? '-' : '';
  return isMultiOrAlpha
    ? `${sign}${absStr} ${trimmed.toUpperCase()}`
    : `${sign}${trimmed}${absStr}`;
}

/** Migrate any legacy palette names seamlessly to the 5 offline palettes */
function normalizePalette(raw: string | undefined): PaletteId {
  if (raw === 'phosphor-green' || raw === 'slate-sage') return 'phosphor-green';
  if (raw === 'amber-crt') return 'amber-crt';
  if (raw === 'bone-ink' || raw === 'parchment-ink') return 'bone-ink';
  if (raw === 'bloodline' || raw === 'crimson-night') return 'bloodline';
  return 'noir-slate';
}

/** Strict runtime schema guard so corrupted saves never crash boot */
function isSafeV3Campaign(raw: unknown): raw is V3CampaignState {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Partial<V3CampaignState>;
  if (c.version !== 3) return false;
  if (c.slotId !== 1 && c.slotId !== 2 && c.slotId !== 3) return false;
  if (!c.world || typeof c.world !== 'object') return false;
  if (!Array.isArray(c.world.nodes) || c.world.nodes.length === 0) return false;
  if (!Array.isArray(c.world.actors) || !Array.isArray(c.world.factions)) return false;
  if (!Array.isArray(c.world.clocks) || !Array.isArray(c.world.assets)) return false;
  if (!c.player || typeof c.player !== 'object') return false;
  if (typeof c.player.name !== 'string' || typeof c.player.currentNodeId !== 'string') return false;
  if (typeof c.player.vitality !== 'number' || typeof c.player.maxVitality !== 'number') return false;
  if (!c.player.skills || typeof c.player.skills !== 'object') return false;
  if (!Array.isArray(c.player.inventory) || !Array.isArray(c.log)) return false;
  return true;
}

/** Guard saved pendingContract before hydrating from pg_active_session */
function sanitizePendingContract(raw: unknown): PreRollContract | null {
  if (!raw || typeof raw !== 'object') return null;
  const pc = raw as Partial<PreRollContract>;
  if (
    typeof pc.primitive !== 'string' ||
    typeof pc.skill !== 'string' ||
    typeof pc.finalChance !== 'number' ||
    !Array.isArray(pc.modifiers)
  ) {
    return null;
  }
  return pc as PreRollContract;
}

function tierBadgeClass(tier: 'STREET' | 'CREW' | 'EMPIRE'): string {
  if (tier === 'EMPIRE') return 'bg-amber-500/20 text-amber-300 border-amber-400/50';
  if (tier === 'CREW') return 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50';
  return 'bg-amber-600/20 text-amber-200 border-amber-500/40';
}

function extractLegacySlots(
  rawLegacy: Array<{
    slotId?: unknown;
    character?: { name?: unknown };
    world?: { name?: unknown };
  }>
): Record<1 | 2 | 3, LegacySlotSummary | null> {
  const result: Record<1 | 2 | 3, LegacySlotSummary | null> = {
    1: null,
    2: null,
    3: null,
  };
  for (const item of rawLegacy) {
    if (item && (item.slotId === 1 || item.slotId === 2 || item.slotId === 3)) {
      result[item.slotId] = {
        name:
          typeof item.character?.name === 'string' && item.character.name.trim()
            ? item.character.name.trim()
            : 'Legacy Operative',
        worldName:
          typeof item.world?.name === 'string' && item.world.name.trim()
            ? item.world.name.trim()
            : 'Legacy World',
      };
    }
  }
  return result;
}

function AppCore() {
  const [screen, setScreen] = useState<AppScreen>('title');
  const [hydrated, setHydrated] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [v3Campaigns, setV3Campaigns] = useState<V3CampaignState[]>([]);
  const [legacyV2Slots, setLegacyV2Slots] = useState<Record<1 | 2 | 3, LegacySlotSummary | null>>({
    1: null,
    2: null,
    3: null,
  });
  const [activeV3Campaign, setActiveV3Campaign] = useState<V3CampaignState | null>(null);
  const [resumedSession, setResumedSession] = useState<ActiveSessionRecord | null>(null);

  // Modals (Campaign Forge, Continue Campaign, Settings, Secret Dev Console)
  const [forgeModalOpen, setForgeModalOpen] = useState(false);
  const [continueModalOpen, setContinueModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [devBrainOpen, setDevBrainOpen] = useState(false);

  const [draftSlot, setDraftSlot] = useState<1 | 2 | 3>(1);

  // 7-tap timestamps for hidden Dev Console
  const badgeTapTimesRef = useRef<number[]>([]);

  // Sync palette to documentElement and audio settings to Web Audio engine
  useEffect(() => {
    document.documentElement.setAttribute('data-palette', settings.palette);
    sfx.configure(settings.sfxEnabled, settings.sfxVolume);
  }, [settings]);

  // Mirror game state machine to body dataset
  useEffect(() => {
    document.body.dataset.state = screen === 'playing-v3' ? 'playing' : 'title';
  }, [screen]);

  // Escape key closes Settings modal cleanly
  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  // Initial IndexedDB hydration + guarded Zero-Reset Cold Boot Session Resume
  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const [loadedSettings, loadedLegacyRaw, loadedV3Raw] = await Promise.all([
          getSettings(),
          getAllCampaigns(),
          getAllV3Campaigns(),
        ]);

        if (!mounted) return;

        const safeV3Campaigns = (loadedV3Raw ?? []).filter(isSafeV3Campaign);
        const safeLegacy = extractLegacySlots(loadedLegacyRaw ?? []);

        const safeModelId =
          loadedSettings.localAiModel === 'Llama-3.2-1B-Instruct-q4f16_1-MLC' ||
          loadedSettings.localAiModel === 'Qwen3-1.7B-q4f16_1-MLC'
            ? loadedSettings.localAiModel
            : 'Llama-3.2-1B-Instruct-q4f16_1-MLC';

        setSettings({
          ...DEFAULT_SETTINGS,
          ...loadedSettings,
          instantRoll: loadedSettings.instantRoll === true,
          diceMode: loadedSettings.diceMode === 'physical' ? 'physical' : 'virtual-3d',
          devilsBargainsEnabled: loadedSettings.devilsBargainsEnabled === true,
          showBrainTrace: loadedSettings.showBrainTrace === true,
          palette: normalizePalette(loadedSettings.palette),
          localAiModel: safeModelId,
        });
        setV3Campaigns(safeV3Campaigns);
        setLegacyV2Slots(safeLegacy);

        // Guarded Cold-Boot Session Resume (V4/v3 saves only; clear stale legacy v2 sessions)
        try {
          const savedSession = loadActiveSession();
          if (savedSession && savedSession.activeSlotId) {
            if (savedSession.version === 3) {
              const matchV3 = safeV3Campaigns.find(
                (c) => c.slotId === savedSession.activeSlotId
              );
              if (matchV3 && isSafeV3Campaign(matchV3)) {
                const safeSession: ActiveSessionRecord = {
                  ...savedSession,
                  pendingContract: sanitizePendingContract(savedSession.pendingContract),
                };
                setActiveV3Campaign(matchV3);
                setResumedSession(safeSession);
                setScreen('playing-v3');
              } else {
                clearActiveSession();
              }
            } else {
              // Legacy v2 session record — do not attempt to load
              clearActiveSession();
            }
          }
        } catch {
          clearActiveSession();
        }
      } catch {
        clearActiveSession();
      } finally {
        if (mounted) {
          setHydrated(true);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const refreshPersistence = useCallback(async () => {
    try {
      const [legacyRaw, v3c] = await Promise.all([
        getAllCampaigns(),
        getAllV3Campaigns(),
      ]);
      setLegacyV2Slots(extractLegacySlots(legacyRaw ?? []));
      setV3Campaigns((v3c ?? []).filter(isSafeV3Campaign));
    } catch {
      // Keep current in-memory state if IndexedDB refresh transiently fails
    }
  }, []);

  const handleRecoverToTitle = useCallback(() => {
    clearActiveSession();
    setResumedSession(null);
    setActiveV3Campaign(null);
    setScreen('title');
  }, []);

  const handleVersionBadgeTap = () => {
    const now = Date.now();
    const recent = badgeTapTimesRef.current.filter((t) => now - t <= 4000);
    recent.push(now);
    badgeTapTimesRef.current = recent;
    if (recent.length >= 7) {
      badgeTapTimesRef.current = [];
      sfx.playChime();
      setDevBrainOpen(true);
    } else {
      sfx.playClick(1.02 + recent.length * 0.03);
    }
  };

  const handleUpdateSettings = async (next: AppSettings) => {
    setSettings(next);
    await saveSettings(next);
  };

  const handleDeleteSlot = async (slotId: 1 | 2 | 3) => {
    const curSession = loadActiveSession();
    if (curSession?.activeSlotId === slotId) {
      clearActiveSession();
    }
    if (activeV3Campaign?.slotId === slotId) {
      setActiveV3Campaign(null);
      setScreen('title');
    }
    await deleteCampaign(slotId);
    await refreshPersistence();
    sfx.playClick(0.92);
  };

  const findOpenSlot = useCallback(
    (preferred?: 1 | 2 | 3): 1 | 2 | 3 => {
      if (preferred) return preferred;
      const occupied = new Set<number>(v3Campaigns.map((c) => c.slotId));
      for (const s of [1, 2, 3] as const) {
        if (legacyV2Slots[s]) occupied.add(s);
      }
      return (
        ([1, 2, 3].find((s) => !occupied.has(s)) as 1 | 2 | 3 | undefined) ?? 1
      );
    },
    [v3Campaigns, legacyV2Slots]
  );

  const openNewCampaignForge = (slot?: 1 | 2 | 3) => {
    setDraftSlot(findOpenSlot(slot));
    setContinueModalOpen(false);
    setForgeModalOpen(true);
    sfx.playClick(1.06);
  };

  const handleLaunchV3Campaign = async (params: CreateV3CampaignParams) => {
    const fresh = createV3Campaign(params);

    // Guarantee at least 1 tick of initial world tension even when SLOW clocks pre-sim to 0/x
    if (
      fresh.world.clocks.length > 0 &&
      fresh.world.clocks.every((c) => c.current === 0)
    ) {
      const leadClock = fresh.world.clocks[0];
      leadClock.current = Math.min(Math.max(1, leadClock.max - 2), 1);
    }

    await saveV3Campaign(fresh);
    saveActiveSession({
      activeSlotId: fresh.slotId,
      version: 3,
      activeSubTab: 'play',
      draftInput: '',
      pendingContract: null,
      updatedAt: Date.now(),
    });
    setActiveV3Campaign(fresh);
    setResumedSession(null);
    setForgeModalOpen(false);
    setSettingsOpen(false);
    await refreshPersistence();
    sfx.playChime();
    setScreen('playing-v3');
  };

  const handleResumeV3Campaign = (camp: V3CampaignState) => {
    setContinueModalOpen(false);
    setActiveV3Campaign(camp);
    setResumedSession(null);
    saveActiveSession({
      activeSlotId: camp.slotId,
      version: 3,
      activeSubTab: 'play',
      draftInput: '',
      pendingContract: null,
      updatedAt: Date.now(),
    });
    sfx.playClick(1.08);
    setScreen('playing-v3');
  };

  const handleUpdateV3Campaign = useCallback(
    (next: V3CampaignState) => {
      setActiveV3Campaign(next);
      void saveV3Campaign(next).then(() => refreshPersistence());
    },
    [refreshPersistence]
  );

  const handleSaveAndExitV3 = useCallback(async () => {
    clearActiveSession();
    setResumedSession(null);
    await refreshPersistence();
    setScreen('title');
  }, [refreshPersistence]);

  const handleImportV4Save = async (imported: V3CampaignState) => {
    if (!isSafeV3Campaign(imported)) return;
    await saveV3Campaign(imported);
    await refreshPersistence();
    setActiveV3Campaign(imported);
    setResumedSession(null);
    saveActiveSession({
      activeSlotId: imported.slotId,
      version: 3,
      activeSubTab: 'play',
      draftInput: '',
      pendingContract: null,
      updatedAt: Date.now(),
    });
    setSettingsOpen(false);
    sfx.playChime();
    setScreen('playing-v3');
  };

  const handleLaunchCustomBlueprint = (config: CustomWorldConfig) => {
    const slotId = findOpenSlot();
    void handleLaunchV3Campaign({
      slotId,
      cartridgeId: config.baseBlueprintId,
      customWorldConfig: config,
      playerName: 'Maren Vance',
      archetype: 'Infiltrator',
    });
  };

  const activeSlotCount = ([1, 2, 3] as const).filter(
    (s) => v3Campaigns.some((c) => c.slotId === s) || Boolean(legacyV2Slots[s])
  ).length;

  const occupiedSlots: Record<1 | 2 | 3, string | null> = { 1: null, 2: null, 3: null };
  for (const s of [1, 2, 3] as const) {
    const v3Save = v3Campaigns.find((c) => c.slotId === s);
    if (v3Save) {
      const cart = v3Save.customWorldConfig
        ? compileCustomWorldBlueprint(v3Save.customWorldConfig)
        : getWorldCartridge(v3Save.world.cartridgeId);
      occupiedSlots[s] = `${v3Save.player.name} · ${cart.title}`;
      continue;
    }
    const legacy = legacyV2Slots[s];
    if (legacy) {
      occupiedSlots[s] = `Incompatible Legacy Save (${legacy.name})`;
    }
  }

  if (!hydrated) {
    return (
      <div
        className="min-h-screen w-full flex items-center justify-center text-sm font-mono"
        style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text-muted)' }}
      >
        Loading Pocket Grimoire…
      </div>
    );
  }

  return (
    <>
      {screen === 'title' && (
        <div
          className="relative min-h-screen w-full max-w-full flex flex-col justify-between overflow-x-hidden"
          style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
          data-testid="title-hero-screen"
        >
          {/* Floating Top-Right Settings Control */}
          <div className="w-full max-w-5xl mx-auto px-4 pt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                sfx.playClick(1.05);
                setSettingsOpen(true);
              }}
              className="w-10 h-10 rounded-full border flex items-center justify-center cursor-pointer pg-surface-card pg-btn-tactile"
              style={{
                backgroundColor: 'var(--pg-surface)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
              aria-label="Open Settings"
              data-testid="title-settings-btn"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {/* Centered Hero */}
          <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 text-center">
            <div className="relative flex flex-col items-center max-w-md w-full">
              {/* Subtle Brass Radial Aura */}
              <div className="relative mb-6 flex items-center justify-center pg-hero-aura">
                <div
                  className="w-24 h-24 rounded-3xl border flex items-center justify-center pg-surface-card"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: 'color-mix(in srgb, var(--pg-accent) 45%, var(--pg-border))',
                  }}
                >
                  {/* Custom Hexagonal Pocket Grimoire Emblem */}
                  <svg
                    viewBox="0 0 64 64"
                    className="w-14 h-14"
                    fill="none"
                    aria-hidden="true"
                  >
                    <polygon
                      points="32,4 56,18 56,46 32,60 8,46 8,18"
                      stroke="var(--pg-accent)"
                      strokeWidth="2.4"
                      fill="color-mix(in srgb, var(--pg-accent) 10%, transparent)"
                    />
                    <polygon
                      points="32,12 49,22 49,42 32,52 15,42 15,22"
                      stroke="var(--pg-accent)"
                      strokeWidth="1.2"
                      strokeOpacity="0.55"
                    />
                    <path
                      d="M32 18 L42 32 L32 46 L22 32 Z"
                      fill="var(--pg-accent)"
                      fillOpacity="0.22"
                      stroke="var(--pg-accent)"
                      strokeWidth="1.8"
                    />
                    <circle cx="32" cy="32" r="3.5" fill="var(--pg-accent)" />
                  </svg>
                </div>
              </div>

              {/* Wordmark + Interactive V4 Badge (7-tap opens hidden Dev Console) */}
              <div className="flex items-center justify-center gap-2.5">
                <h1
                  className="font-sans text-3xl sm:text-4xl font-bold tracking-tight"
                  style={{ color: 'var(--pg-text)' }}
                >
                  Pocket Grimoire
                </h1>
                <button
                  type="button"
                  onClick={handleVersionBadgeTap}
                  className="px-2 py-0.5 rounded-md border text-xs font-mono font-bold tracking-wider uppercase cursor-pointer pg-btn-tactile select-none"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                    borderColor: 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))',
                    color: 'var(--pg-accent)',
                  }}
                  title="Pocket Grimoire V4"
                  data-testid="title-v4-badge"
                >
                  V4
                </button>
              </div>

              {/* Crisp 2-line Subtitle */}
              <p
                className="mt-3 text-sm sm:text-[15px] leading-relaxed max-w-sm"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                An autonomous tabletop simulation engine. Factions scheme, clocks tick, and every
                choice reshapes a living world.
              </p>

              {/* Stacked Tactile Primary & Secondary Actions */}
              <div className="mt-8 w-full max-w-xs flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => openNewCampaignForge()}
                  className="w-full py-3.5 px-5 rounded-xl font-sans text-sm font-bold flex items-center justify-center gap-2 cursor-pointer pg-btn-tactile shadow-lg"
                  style={{
                    background:
                      'linear-gradient(180deg, color-mix(in srgb, var(--pg-accent) 100%, #fff 12%) 0%, var(--pg-accent) 100%)',
                    color: '#0b0e13',
                    boxShadow:
                      'inset 0 1px 0 rgba(255,255,255,0.35), 0 10px 26px -10px color-mix(in srgb, var(--pg-accent) 65%, transparent)',
                  }}
                  data-testid="new-v3-world-btn"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>New Campaign</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    sfx.playClick(1.04);
                    setContinueModalOpen(true);
                  }}
                  className="w-full py-3.5 px-5 rounded-xl border font-sans text-sm font-semibold flex items-center justify-between gap-2 cursor-pointer pg-surface-card pg-btn-tactile"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text)',
                  }}
                  data-testid="continue-campaign-btn"
                >
                  <span className="flex items-center gap-2">
                    <Play className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                    <span>Continue Campaign</span>
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      color: activeSlotCount > 0 ? 'var(--pg-accent)' : 'var(--pg-text-muted)',
                    }}
                  >
                    {activeSlotCount}/3
                  </span>
                </button>
              </div>
            </div>
          </main>

          {/* Subtle Offline Storage Footer */}
          <footer
            className="w-full py-4 px-4 text-center text-[11px] font-mono tracking-wide"
            style={{ color: 'var(--pg-text-muted)' }}
          >
            3 Local Save Slots · IndexedDB Offline Storage
          </footer>
        </div>
      )}

      {/* STEPPED CAMPAIGN FORGE & CUSTOM WORLD BUILDER */}
      <CampaignForgeModal
        open={forgeModalOpen}
        initialSlot={draftSlot}
        occupiedSlots={occupiedSlots}
        onClose={() => setForgeModalOpen(false)}
        onLaunch={(params) => void handleLaunchV3Campaign(params)}
      />

      {/* CONTINUE CAMPAIGN MODAL (3 Save Slots + Safe Incompatible Legacy Save handling) */}
      {continueModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
          data-testid="continue-campaign-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Continue Campaign"
        >
          <div
            className="w-full max-w-lg rounded-2xl border p-5 space-y-4 max-h-[90vh] overflow-y-auto pg-surface-card pg-animate-card-pop"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div
                  className="text-[10px] font-mono uppercase tracking-widest"
                  style={{ color: 'var(--pg-accent)' }}
                >
                  IndexedDB Offline Saves
                </div>
                <h2 className="font-sans text-lg font-bold tracking-tight">Continue Campaign</h2>
              </div>
              <button
                type="button"
                onClick={() => setContinueModalOpen(false)}
                className="p-1.5 rounded-lg border cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                aria-label="Close Continue Modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {([1, 2, 3] as const).map((slotId) => {
                const v3Save = v3Campaigns.find((c) => c.slotId === slotId);
                const legacySave = legacyV2Slots[slotId];

                if (v3Save) {
                  const cart = v3Save.customWorldConfig
                    ? compileCustomWorldBlueprint(v3Save.customWorldConfig)
                    : getWorldCartridge(v3Save.world.cartridgeId);
                  const vitPct = Math.max(
                    0,
                    Math.min(
                      100,
                      Math.round(
                        (v3Save.player.vitality / Math.max(1, v3Save.player.maxVitality)) * 100
                      )
                    )
                  );
                  return (
                    <div
                      key={slotId}
                      className="rounded-xl border p-3.5 space-y-2.5 pg-surface-card"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'color-mix(in srgb, var(--pg-accent) 45%, var(--pg-border))',
                      }}
                      data-testid={`save-slot-${slotId}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                            <span style={{ color: 'var(--pg-text-muted)' }}>SLOT {slotId}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${tierBadgeClass(
                                v3Save.player.tier
                              )}`}
                            >
                              {v3Save.player.tier}
                            </span>
                            <span style={{ color: 'var(--pg-text-muted)' }}>
                              Turn {v3Save.turn} · Tick {v3Save.world.tick}
                            </span>
                          </div>
                          <div className="font-sans text-sm font-bold mt-1 truncate">
                            {v3Save.player.name} · {cart.title}
                          </div>
                        </div>
                        <span className="text-xs font-mono text-amber-300 shrink-0 tabular-nums">
                          {formatCurrency(v3Save.player.credits, cart.currencySymbol ?? '¢')}
                        </span>
                      </div>

                      {/* Vitality Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <span style={{ color: 'var(--pg-text-muted)' }}>
                            {v3Save.status === 'DEAD'
                              ? 'FALLEN — Ready for Successor'
                              : `Vitality ${v3Save.player.vitality}/${v3Save.player.maxVitality}`}
                          </span>
                          <span>{vitPct}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full overflow-hidden bg-white/10">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              vitPct <= 35
                                ? 'bg-rose-500'
                                : vitPct <= 65
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                            }`}
                            style={{ width: `${vitPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleResumeV3Campaign(v3Save)}
                          className="flex-1 py-2 rounded-lg font-sans text-xs font-bold cursor-pointer pg-btn-tactile"
                          style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                          data-testid={`resume-slot-${slotId}`}
                        >
                          Resume Campaign
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSlot(slotId)}
                          className="p-2 rounded-lg border text-rose-300 border-rose-500/40 cursor-pointer pg-btn-tactile"
                          aria-label={`Delete Slot ${slotId}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (legacySave) {
                  return (
                    <div
                      key={slotId}
                      className="rounded-xl border p-3.5 space-y-2.5"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'rgba(245, 158, 11, 0.45)',
                      }}
                      data-testid={`save-slot-${slotId}`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span style={{ color: 'var(--pg-text-muted)' }}>SLOT {slotId}</span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40 font-bold">
                          <AlertTriangle className="w-3 h-3" />
                          Incompatible Legacy Save
                        </span>
                      </div>
                      <div className="font-sans text-sm font-bold truncate opacity-80">
                        {legacySave.name} · {legacySave.worldName}
                      </div>
                      <p className="text-[11px] leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                        Created on an older engine version and cannot be loaded in V4. Clear this slot to start a new campaign.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSlot(slotId)}
                        className="w-full py-2 rounded-lg border border-rose-500/50 bg-rose-500/15 text-rose-200 font-mono text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                        data-testid={`clear-legacy-slot-${slotId}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear Slot
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={slotId}
                    className="rounded-xl border border-dashed p-3.5 flex items-center justify-between gap-2"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid={`save-slot-${slotId}`}
                  >
                    <span className="text-xs font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                      Slot {slotId} · Empty
                    </span>
                    <button
                      type="button"
                      onClick={() => openNewCampaignForge(slotId)}
                      className="px-3 py-1.5 rounded-lg border font-mono text-xs cursor-pointer pg-btn-tactile"
                      style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-accent)' }}
                    >
                      + New in Slot {slotId}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE V4 PLAY CONSOLE */}
      {screen === 'playing-v3' && activeV3Campaign && (
        <ErrorBoundary onRecoverToTitle={handleRecoverToTitle}>
          <V3PlayView
            campaign={activeV3Campaign}
            settings={settings}
            initialSubTab={resumedSession?.activeSubTab}
            initialDraft={resumedSession?.draftInput}
            initialPendingContract={resumedSession?.pendingContract}
            onUpdateCampaign={handleUpdateV3Campaign}
            onUpdateSettings={handleUpdateSettings}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenDevBrain={() => setDevBrainOpen(true)}
            onSaveAndExit={() => void handleSaveAndExitV3()}
          />
        </ErrorBoundary>
      )}

      {/* PLAYER-FOCUSED SETTINGS MODAL (zero backdrop-blur for mobile Chromium safety) */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-label="Settings and Offline Vault"
          data-testid="settings-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl border overflow-hidden pg-surface-card pg-animate-card-pop"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <div
              className="flex items-center justify-between gap-2 px-5 py-4 border-b shrink-0"
              style={{ borderColor: 'var(--pg-border)' }}
            >
              <div>
                <h2 className="text-base font-bold font-sans tracking-tight">Settings</h2>
                <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                  Appearance · Tabletop · Offline Vault · Local AI
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-2 rounded-lg border cursor-pointer pg-btn-tactile"
                style={{
                  backgroundColor: 'var(--pg-bg)',
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text-muted)',
                }}
                aria-label="Close settings"
                data-testid="close-settings-btn"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <SettingsAndVaultPanel
                settings={settings}
                onUpdateSettings={(next) => void handleUpdateSettings(next)}
                activeCampaign={activeV3Campaign}
                savedCampaigns={v3Campaigns}
                onImportV4Save={handleImportV4Save}
                onLaunchCustomBlueprint={handleLaunchCustomBlueprint}
              />
            </div>
          </div>
        </div>
      )}

      {/* HIDDEN DEVELOPER CONSOLE (7-tap V4 badge OR /dev / /dev_brain) */}
      <DevBrainModal
        open={devBrainOpen}
        showBrainTrace={settings.showBrainTrace === true}
        onToggleBrainTrace={() =>
          void handleUpdateSettings({
            ...settings,
            showBrainTrace: !settings.showBrainTrace,
          })
        }
        onClose={() => setDevBrainOpen(false)}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppCore />
    </ErrorBoundary>
  );
}
