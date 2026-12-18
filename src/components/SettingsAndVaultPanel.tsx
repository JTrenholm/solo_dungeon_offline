import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Dices,
  Download,
  FileJson,
  Palette,
  Play,
  Smartphone,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AppSettings, LocalAiModelId, PacingMode, PaletteId } from '../types/game';
import type { CustomWorldConfig, EraPool, ScopeMode } from '../sim/types';
import type { V3CampaignState } from '../sim/v3Campaign';
import { V4_WORLD_BLUEPRINTS, compileCustomWorldBlueprint } from '../sim/worldBlueprints';
import { sfx } from '../audio/sfx';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { WEBLLM_MODELS, webLlmNarrator } from '../ai/webLlmNarrator';

export const PALETTE_OPTIONS: Array<{
  id: PaletteId;
  name: string;
  desc: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'noir-slate',
    name: 'Noir Slate',
    desc: 'Matte dark slate & warm brass',
    swatches: ['#0c0e13', '#1b212e', '#d99b26'],
  },
  {
    id: 'phosphor-green',
    name: 'Phosphor Green',
    desc: 'Retro CRT terminal emerald',
    swatches: ['#07100b', '#12241a', '#3ddc84'],
  },
  {
    id: 'amber-crt',
    name: 'Amber CRT',
    desc: 'Warm monochrome phosphor monitor',
    swatches: ['#110b05', '#26190a', '#f5a623'],
  },
  {
    id: 'bone-ink',
    name: 'Bone & Ink',
    desc: 'High-contrast daylight paper',
    swatches: ['#f4f0e6', '#ffffff', '#8f4714'],
  },
  {
    id: 'bloodline',
    name: 'Bloodline',
    desc: 'Crimson noir on dark soot',
    swatches: ['#110a0c', '#26161b', '#d94854'],
  },
];

const CUSTOM_BLUEPRINTS_STORAGE_KEY = 'pg_v4_custom_blueprints';
const VALID_ERA_POOLS = new Set<string>([
  'modern',
  'fantasy',
  'scifi',
  'spy',
  'war',
  'steampunk',
  'arcane',
]);

type SettingsTab = 'appearance' | 'tabletop' | 'vault' | 'ai';

export interface SavedCustomBlueprintEntry {
  id: string;
  savedAt: number;
  config: CustomWorldConfig;
}

function loadSavedBlueprints(): SavedCustomBlueprintEntry[] {
  try {
    const raw = localStorage.getItem(CUSTOM_BLUEPRINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SavedCustomBlueprintEntry =>
        Boolean(
          x &&
            typeof x === 'object' &&
            typeof (x as SavedCustomBlueprintEntry).id === 'string' &&
            (x as SavedCustomBlueprintEntry).config &&
            typeof (x as SavedCustomBlueprintEntry).config.baseBlueprintId === 'string'
        )
    );
  } catch {
    return [];
  }
}

function persistSavedBlueprints(entries: SavedCustomBlueprintEntry[]): void {
  try {
    localStorage.setItem(CUSTOM_BLUEPRINTS_STORAGE_KEY, JSON.stringify(entries.slice(0, 24)));
  } catch {
    // Ignore storage quota errors
  }
}

function triggerJsonDownload(filename: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isSafeV4Campaign(raw: unknown): raw is V3CampaignState {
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

function validateCustomWorldBlueprint(
  raw: unknown
): { ok: true; config: CustomWorldConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Blueprint must be a valid JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const baseId = typeof obj.baseBlueprintId === 'string' ? obj.baseBlueprintId : '';
  const baseBp = V4_WORLD_BLUEPRINTS.find((b) => b.id === baseId);
  if (!baseBp) {
    return { ok: false, error: `Unknown baseBlueprintId "${baseId}".` };
  }

  const customTitle =
    typeof obj.customTitle === 'string' && obj.customTitle.trim()
      ? obj.customTitle.trim().slice(0, 64)
      : `${baseBp.title} · Remix`;

  const rawPools = Array.isArray(obj.enabledEraPools) ? obj.enabledEraPools : [];
  const pools = Array.from(
    new Set(rawPools.filter((p): p is EraPool => typeof p === 'string' && VALID_ERA_POOLS.has(p)))
  );
  const fallbackPools = (baseBp.eraPools ?? ['modern']).filter((p): p is EraPool =>
    VALID_ERA_POOLS.has(p)
  );
  const enabledEraPools: EraPool[] = pools.length > 0 ? pools : fallbackPools.length > 0 ? fallbackPools : ['modern'];

  const scopeMode: ScopeMode =
    obj.scopeMode === 'PRESSURE_COOKER' || obj.scopeMode === 'CHRONICLE'
      ? obj.scopeMode
      : baseBp.scopeMode;

  const clockSpeed: 'SLOW' | 'NORMAL' | 'FAST' =
    obj.clockSpeed === 'SLOW' || obj.clockSpeed === 'NORMAL' || obj.clockSpeed === 'FAST'
      ? obj.clockSpeed
      : 'NORMAL';

  const permadeathLegacy = typeof obj.permadeathLegacy === 'boolean' ? obj.permadeathLegacy : true;

  const renamedFactions: Record<string, string> = {};
  if (obj.renamedFactions && typeof obj.renamedFactions === 'object') {
    for (const [k, v] of Object.entries(obj.renamedFactions as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) renamedFactions[k] = v.trim().slice(0, 48);
    }
  }

  const renamedNodes: Record<string, string> = {};
  if (obj.renamedNodes && typeof obj.renamedNodes === 'object') {
    for (const [k, v] of Object.entries(obj.renamedNodes as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) renamedNodes[k] = v.trim().slice(0, 48);
    }
  }

  const pinnedNpcs: Array<{ name: string; role: string; factionIndex: number }> = [];
  if (Array.isArray(obj.pinnedNpcs)) {
    for (const entry of obj.pinnedNpcs.slice(0, 5)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const name = typeof e.name === 'string' ? e.name.trim().slice(0, 40) : '';
      const role = typeof e.role === 'string' ? e.role.trim().slice(0, 40) : 'Operative';
      const factionIndex =
        typeof e.factionIndex === 'number' && Number.isFinite(e.factionIndex)
          ? Math.max(0, Math.min(baseBp.factionTemplates.length - 1, Math.floor(e.factionIndex)))
          : 0;
      if (name) pinnedNpcs.push({ name, role: role || 'Operative', factionIndex });
    }
  }

  return {
    ok: true,
    config: {
      baseBlueprintId: baseBp.id,
      customTitle,
      enabledEraPools,
      scopeMode,
      clockSpeed,
      permadeathLegacy,
      renamedFactions: Object.keys(renamedFactions).length > 0 ? renamedFactions : undefined,
      renamedNodes: Object.keys(renamedNodes).length > 0 ? renamedNodes : undefined,
      pinnedNpcs: pinnedNpcs.length > 0 ? pinnedNpcs : undefined,
    },
  };
}

export interface SettingsAndVaultPanelProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  activeCampaign?: V3CampaignState | null;
  savedCampaigns?: V3CampaignState[];
  onImportV4Save?: (campaign: V3CampaignState) => Promise<void> | void;
  onLaunchCustomBlueprint?: (config: CustomWorldConfig) => void;
}

export const SettingsAndVaultPanel: React.FC<SettingsAndVaultPanelProps> = ({
  settings,
  onUpdateSettings,
  activeCampaign,
  savedCampaigns = [],
  onImportV4Save,
  onLaunchCustomBlueprint,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [showIOSHint, setShowIOSHint] = useState(false);

  // Local AI Manager state
  const [webGpuAvailable, setWebGpuAvailable] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [modelNotice, setModelNotice] = useState('');
  const [isLoadingModel, setIsLoadingModel] = useState(false);

  // V4 Offline Vault state
  const [vaultMode, setVaultMode] = useState<'save' | 'blueprint'>('save');
  const [selectedExportSlot, setSelectedExportSlot] = useState<1 | 2 | 3>(
    activeCampaign?.slotId ?? savedCampaigns[0]?.slotId ?? 1
  );
  const [savedBlueprints, setSavedBlueprints] = useState<SavedCustomBlueprintEntry[]>(() =>
    loadSavedBlueprints()
  );
  const [pasteJson, setPasteJson] = useState('');
  const [vaultFeedback, setVaultFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWebGpuAvailable(webLlmNarrator.isWebGpuSupported());
  }, []);

  useEffect(() => {
    if (activeCampaign) {
      setSelectedExportSlot(activeCampaign.slotId);
    } else if (savedCampaigns.length > 0) {
      setSelectedExportSlot(savedCampaigns[0].slotId);
    }
  }, [activeCampaign, savedCampaigns]);

  const loadedModelId = webLlmNarrator.getLoadedModelId();
  const isModelReady =
    settings.localAiStatus === 'ready' ||
    (settings.localAiModel !== 'none' && loadedModelId === settings.localAiModel);

  const exportTargetSave = useMemo(() => {
    if (activeCampaign && activeCampaign.slotId === selectedExportSlot) return activeCampaign;
    return savedCampaigns.find((c) => c.slotId === selectedExportSlot) ?? activeCampaign ?? savedCampaigns[0] ?? null;
  }, [activeCampaign, savedCampaigns, selectedExportSlot]);

  const activeCustomBlueprints = useMemo<CustomWorldConfig[]>(() => {
    const list: CustomWorldConfig[] = [];
    const seen = new Set<string>();
    const pushIfNew = (cfg: CustomWorldConfig) => {
      const key = `${cfg.baseBlueprintId}::${cfg.customTitle}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cfg);
      }
    };
    if (activeCampaign?.customWorldConfig) pushIfNew(activeCampaign.customWorldConfig);
    for (const c of savedCampaigns) {
      if (c.customWorldConfig) pushIfNew(c.customWorldConfig);
    }
    for (const entry of savedBlueprints) {
      pushIfNew(entry.config);
    }
    return list;
  }, [activeCampaign, savedCampaigns, savedBlueprints]);

  const handleModelSelect = (modelId: Exclude<LocalAiModelId, 'none'>) => {
    sfx.playClick();
    setDownloadProgress(null);
    setModelNotice('');
    const alreadyLoaded = webLlmNarrator.getLoadedModelId() === modelId;
    onUpdateSettings({
      ...settings,
      localAiModel: modelId,
      localAiStatus: alreadyLoaded ? 'ready' : 'not-downloaded',
    });
  };

  const handleDownloadModel = async () => {
    sfx.playClick(1.12);
    const targetModel: Exclude<LocalAiModelId, 'none'> =
      settings.localAiModel === 'none'
        ? 'Llama-3.2-1B-Instruct-q4f16_1-MLC'
        : settings.localAiModel;

    if (!webGpuAvailable) {
      onUpdateSettings({ ...settings, localAiModel: targetModel, localAiStatus: 'unsupported' });
      setModelNotice(
        'WebGPU was not detected on this device. Pocket Grimoire stays fast and offline in Instant Mode.'
      );
      return;
    }
    if (!navigator.onLine) {
      setModelNotice(
        'Currently offline — connect once to cache model weights, or keep playing in Instant Mode.'
      );
      return;
    }

    setIsLoadingModel(true);
    setDownloadProgress(2);
    setModelNotice('Downloading weights via @mlc-ai/web-llm…');
    onUpdateSettings({
      ...settings,
      localAiModel: targetModel,
      localAiStatus: 'downloading',
    });

    const ok = await webLlmNarrator.loadModel(targetModel, (u) => {
      setDownloadProgress(Math.round(u.progress * 100));
      setModelNotice(u.text);
    });

    setIsLoadingModel(false);
    if (ok) {
      setDownloadProgress(100);
      onUpdateSettings({
        ...settings,
        localAiModel: targetModel,
        localAiEnabled: true,
        localAiStatus: 'ready',
      });
      sfx.playChime();
      setModelNotice('Offline Ready ✓ Cached locally in browser storage.');
    } else {
      onUpdateSettings({ ...settings, localAiModel: targetModel, localAiStatus: 'unsupported' });
      setModelNotice('WebGPU initialization failed here. Instant Mode remains active.');
    }
  };

  const handleClearModelCache = async () => {
    sfx.playClick(0.85);
    await webLlmNarrator.clearCache();
    setDownloadProgress(null);
    onUpdateSettings({
      ...settings,
      localAiEnabled: false,
      localAiStatus: 'not-downloaded',
    });
    setModelNotice('Local AI cache cleared. Switched to Instant Mode.');
  };

  const copyTextSafe = async (text: string, successLabel: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        sfx.playChime();
        setVaultFeedback({ ok: true, text: successLabel });
        return;
      }
    } catch {
      // Fall back to text box
    }
    setPasteJson(text);
    setVaultFeedback({ ok: true, text: `${successLabel} (placed in text box below).` });
  };

  const buildSaveExport = (): { json: string; filename: string } | null => {
    if (!exportTargetSave) return null;
    const payload = {
      format: 'pocket-grimoire-v4-save',
      version: 4,
      exportedAt: new Date().toISOString(),
      campaign: exportTargetSave,
    };
    const slug =
      exportTargetSave.player.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'campaign';
    return {
      json: JSON.stringify(payload, null, 2),
      filename: `pg-v4-save-slot${exportTargetSave.slotId}-${slug}.json`,
    };
  };

  const buildBlueprintExport = (cfg?: CustomWorldConfig): { json: string; filename: string } => {
    const target: CustomWorldConfig =
      cfg ??
      activeCustomBlueprints[0] ?? {
        baseBlueprintId: V4_WORLD_BLUEPRINTS[0].id,
        customTitle: 'Custom World Blueprint',
        enabledEraPools: ['modern', 'arcane'],
        scopeMode: 'CHRONICLE',
        clockSpeed: 'NORMAL',
        permadeathLegacy: true,
      };
    const slug =
      target.customTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-world';
    return {
      json: JSON.stringify(target, null, 2),
      filename: `${slug}.grimoire.json`,
    };
  };

  const handleDownloadVault = () => {
    sfx.playClick(1.06);
    if (vaultMode === 'save') {
      const exp = buildSaveExport();
      if (!exp) {
        setVaultFeedback({ ok: false, text: 'No active or saved V4 campaign found to export.' });
        return;
      }
      triggerJsonDownload(exp.filename, exp.json);
      setVaultFeedback({ ok: true, text: `Downloaded ${exp.filename}` });
      return;
    }
    const exp = buildBlueprintExport();
    triggerJsonDownload(exp.filename, exp.json);
    setVaultFeedback({ ok: true, text: `Downloaded ${exp.filename}` });
  };

  const handleCopyVault = () => {
    if (vaultMode === 'save') {
      const exp = buildSaveExport();
      if (!exp) {
        setVaultFeedback({ ok: false, text: 'No active or saved V4 campaign found to copy.' });
        return;
      }
      void copyTextSafe(exp.json, `Copied Slot #${exportTargetSave?.slotId} V4 Save JSON.`);
      return;
    }
    const exp = buildBlueprintExport();
    void copyTextSafe(exp.json, 'Copied .grimoire.json Custom World Blueprint.');
  };

  const handleAutoDetectImport = async (rawText: string) => {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('JSON must be an object.');
      }
      const obj = parsed as Record<string, unknown>;

      // 1. Detect V4 Campaign Save (wrapped or direct V3CampaignState)
      const candidateSave =
        obj.format === 'pocket-grimoire-v4-save' && obj.campaign ? obj.campaign : parsed;
      if (isSafeV4Campaign(candidateSave)) {
        if (onImportV4Save) {
          await onImportV4Save(candidateSave);
        }
        const cart = candidateSave.customWorldConfig
          ? compileCustomWorldBlueprint(candidateSave.customWorldConfig)
          : V4_WORLD_BLUEPRINTS.find((b) => b.id === candidateSave.world.cartridgeId);
        sfx.playChime();
        setPasteJson('');
        setVaultFeedback({
          ok: true,
          text: `Imported V4 Campaign Save into Slot #${candidateSave.slotId}: ${candidateSave.player.name} · ${cart?.title ?? candidateSave.world.cartridgeId}.`,
        });
        return;
      }

      // 2. Detect Custom World Blueprint (.grimoire.json)
      const candidateBp = obj.config && typeof obj.config === 'object' ? obj.config : parsed;
      const checked = validateCustomWorldBlueprint(candidateBp);
      if (checked.ok) {
        const nextEntry: SavedCustomBlueprintEntry = {
          id: `bp-${Date.now()}`,
          savedAt: Date.now(),
          config: checked.config,
        };
        const updated = [
          nextEntry,
          ...savedBlueprints.filter(
            (b) =>
              !(
                b.config.baseBlueprintId === checked.config.baseBlueprintId &&
                b.config.customTitle === checked.config.customTitle
              )
          ),
        ];
        setSavedBlueprints(updated);
        persistSavedBlueprints(updated);
        sfx.playChime();
        setPasteJson('');
        setVaultMode('blueprint');
        setVaultFeedback({
          ok: true,
          text: `Imported Custom World Blueprint "${checked.config.customTitle}" (.grimoire.json).`,
        });
        return;
      }

      sfx.playDangerPulse();
      setVaultFeedback({
        ok: false,
        text: 'Unrecognized JSON. Paste a V4 Campaign Save or a .grimoire.json Custom World Blueprint.',
      });
    } catch {
      sfx.playDangerPulse();
      setVaultFeedback({ ok: false, text: 'Invalid JSON syntax. Check formatting and try again.' });
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      void handleAutoDetectImport(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDeleteBlueprint = (id: string) => {
    sfx.playClick(0.92);
    const updated = savedBlueprints.filter((b) => b.id !== id);
    setSavedBlueprints(updated);
    persistSavedBlueprints(updated);
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'appearance', label: 'Look & SFX', icon: Palette },
    { id: 'tabletop', label: 'Tabletop', icon: Dices },
    { id: 'vault', label: 'Vault', icon: FileJson },
    { id: 'ai', label: 'Local AI', icon: Cpu },
  ];

  return (
    <div className="space-y-4" data-testid="settings-vault-panel">
      {/* 4-Tab Player Navigation Rail */}
      <div
        className="grid grid-cols-4 gap-1 p-1 rounded-xl border"
        style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
        role="tablist"
        aria-label="Settings sections"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`settings-tab-${tab.id}`}
              onClick={() => {
                sfx.playClick(1.05);
                setActiveTab(tab.id);
              }}
              className="min-h-[38px] px-1.5 py-1.5 rounded-lg text-[10px] sm:text-xs font-mono font-semibold flex items-center justify-center gap-1 cursor-pointer pg-btn-tactile"
              style={{
                backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
              }}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: APPEARANCE & AUDIO */}
      {activeTab === 'appearance' && (
        <div className="space-y-5" data-testid="settings-panel-appearance">
          <section className="space-y-2.5">
            <h3
              className="text-[11px] font-mono uppercase tracking-wider"
              style={{ color: 'var(--pg-text-muted)' }}
            >
              5 Offline Color Palettes
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PALETTE_OPTIONS.map((pal) => {
                const active = settings.palette === pal.id;
                return (
                  <button
                    key={pal.id}
                    type="button"
                    onClick={() => {
                      sfx.playClick(1.08);
                      onUpdateSettings({ ...settings, palette: pal.id });
                    }}
                    className="min-h-[48px] flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: active ? 'var(--pg-surface-elevated)' : 'var(--pg-bg)',
                      borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{pal.name}</div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--pg-text-muted)' }}>
                        {pal.desc}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                      {pal.swatches.map((hex) => (
                        <span
                          key={hex}
                          className="w-3 h-3 rounded-full border"
                          style={{ backgroundColor: hex, borderColor: 'rgba(128,128,128,0.4)' }}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            className="pt-4 border-t space-y-4"
            style={{ borderColor: 'var(--pg-border-subtle)' }}
          >
            {/* Story Pacing */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">Story Pacing</div>
                <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                  Controls narrative reveal cadence
                </div>
              </div>
              <div
                className="inline-flex rounded-lg border p-0.5"
                style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-bg)' }}
              >
                {(['cinematic', 'snappy', 'instant'] as PacingMode[]).map((mode) => {
                  const active = settings.pacing === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        sfx.playClick();
                        onUpdateSettings({ ...settings, pacing: mode });
                      }}
                      className="min-h-[32px] px-2.5 rounded-md text-[11px] font-medium capitalize cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                        color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                      }}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Procedural Web Audio SFX */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold">Procedural Web Audio SFX</div>
                  <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                    Tactile clicks, chimes, and tension pulses
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextEnabled = !settings.sfxEnabled;
                    sfx.configure(nextEnabled, settings.sfxVolume);
                    if (nextEnabled) sfx.playChime();
                    onUpdateSettings({ ...settings, sfxEnabled: nextEnabled });
                  }}
                  className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: settings.sfxEnabled ? 'var(--pg-accent)' : 'var(--pg-bg)',
                    color: settings.sfxEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                    borderColor: settings.sfxEnabled ? 'var(--pg-accent)' : 'var(--pg-border)',
                  }}
                >
                  {settings.sfxEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  {settings.sfxEnabled ? 'Sound On' : 'Muted'}
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                <input
                  type="range"
                  aria-label="Audio volume"
                  min={0}
                  max={100}
                  value={Math.round(settings.sfxVolume * 100)}
                  onChange={(e) => {
                    const vol = Number(e.target.value) / 100;
                    sfx.configure(settings.sfxEnabled, vol);
                    onUpdateSettings({ ...settings, sfxVolume: vol });
                  }}
                  className="flex-1 accent-[var(--pg-accent)]"
                />
                <span className="text-[11px] font-mono tabular-nums w-9 text-right">
                  {Math.round(settings.sfxVolume * 100)}%
                </span>
              </div>
            </div>
          </section>

          {/* Optional PWA Install prompt */}
          {!isInstalled && (isInstallable || isIOS) && (
            <section className="pt-4 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
                    Install Pocket Grimoire
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                    Fullscreen standalone offline app
                  </p>
                </div>
                {isInstallable ? (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick();
                      install();
                    }}
                    className="min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
                  >
                    Install
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowIOSHint((v) => !v)}
                    className="min-h-[36px] px-3 rounded-lg border text-xs cursor-pointer"
                    style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text)' }}
                  >
                    iOS Steps
                  </button>
                )}
              </div>
              {showIOSHint && (
                <p className="mt-2 text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                  In Safari, tap Share and select Add to Home Screen.
                </p>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB 2: TABLETOP & DICE */}
      {activeTab === 'tabletop' && (
        <div className="space-y-4" data-testid="settings-panel-tabletop">
          {/* Dice Mode */}
          <div
            className="rounded-xl border p-3.5 space-y-2.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div>
              <div className="text-xs font-semibold">Dice Mode</div>
              <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Roll virtual 3D percentile dice or enter your own physical d100 result
              </div>
            </div>
            <div
              className="grid grid-cols-1 sm:grid-cols-2 rounded-lg border p-0.5 gap-1"
              style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-surface)' }}
            >
              <button
                type="button"
                data-testid="settings-dice-mode-virtual"
                onClick={() => {
                  sfx.playClick();
                  onUpdateSettings({ ...settings, diceMode: 'virtual-3d' });
                }}
                className="min-h-[38px] px-3 rounded-md text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor:
                    (settings.diceMode ?? 'virtual-3d') === 'virtual-3d'
                      ? 'var(--pg-accent)'
                      : 'transparent',
                  color:
                    (settings.diceMode ?? 'virtual-3d') === 'virtual-3d'
                      ? 'var(--pg-accent-fg)'
                      : 'var(--pg-text-muted)',
                }}
              >
                3D Virtual d100
              </button>
              <button
                type="button"
                data-testid="settings-dice-mode-physical"
                onClick={() => {
                  sfx.playClick();
                  onUpdateSettings({ ...settings, diceMode: 'physical' });
                }}
                className="min-h-[38px] px-3 rounded-md text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor:
                    settings.diceMode === 'physical' ? 'var(--pg-accent)' : 'transparent',
                  color:
                    settings.diceMode === 'physical'
                      ? 'var(--pg-accent-fg)'
                      : 'var(--pg-text-muted)',
                }}
              >
                Roll My Own Dice (Physical)
              </button>
            </div>
          </div>

          {/* Instant Roll Toggle */}
          <div
            className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold">Instant Roll</div>
              <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Auto-roll virtual d100 as soon as you confirm a valid action
              </div>
            </div>
            <button
              type="button"
              data-testid="settings-instant-roll-toggle"
              aria-pressed={settings.instantRoll === true}
              onClick={() => {
                sfx.playClick();
                onUpdateSettings({ ...settings, instantRoll: !settings.instantRoll });
              }}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer pg-btn-tactile"
              style={{
                backgroundColor: settings.instantRoll ? 'var(--pg-accent)' : 'var(--pg-surface)',
                color: settings.instantRoll ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                borderColor: settings.instantRoll ? 'var(--pg-accent)' : 'var(--pg-border)',
              }}
            >
              {settings.instantRoll ? 'Auto-Roll' : 'Manual Roll'}
            </button>
          </div>

          {/* Devil's Bargains Toggle */}
          <div
            className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold">Devil&apos;s Bargains</div>
              <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Allow costly side-deals to rescue failed rolls as Mixed outcomes
              </div>
            </div>
            <button
              type="button"
              data-testid="settings-devils-bargains-toggle"
              aria-pressed={settings.devilsBargainsEnabled === true}
              onClick={() => {
                sfx.playClick();
                onUpdateSettings({
                  ...settings,
                  devilsBargainsEnabled: !settings.devilsBargainsEnabled,
                });
              }}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer pg-btn-tactile"
              style={{
                backgroundColor: settings.devilsBargainsEnabled
                  ? 'var(--pg-accent)'
                  : 'var(--pg-surface)',
                color: settings.devilsBargainsEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                borderColor: settings.devilsBargainsEnabled
                  ? 'var(--pg-accent)'
                  : 'var(--pg-border)',
              }}
            >
              {settings.devilsBargainsEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: OFFLINE VAULT (V4 SAVES & CUSTOM WORLDS ONLY) */}
      {activeTab === 'vault' && (
        <div className="space-y-4" data-testid="settings-panel-vault">
          {/* V4-Only Export Kind Toggle */}
          <div
            className="grid grid-cols-2 rounded-xl border p-0.5 text-xs"
            style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-bg)' }}
          >
            <button
              type="button"
              onClick={() => {
                sfx.playClick();
                setVaultMode('save');
                setVaultFeedback(null);
              }}
              className="min-h-[34px] rounded-lg font-medium cursor-pointer"
              style={{
                backgroundColor: vaultMode === 'save' ? 'var(--pg-accent)' : 'transparent',
                color: vaultMode === 'save' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
              }}
              data-testid="vault-mode-save"
            >
              Full Campaign Saves
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.playClick();
                setVaultMode('blueprint');
                setVaultFeedback(null);
              }}
              className="min-h-[34px] rounded-lg font-medium cursor-pointer"
              style={{
                backgroundColor: vaultMode === 'blueprint' ? 'var(--pg-accent)' : 'transparent',
                color: vaultMode === 'blueprint' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
              }}
              data-testid="vault-mode-blueprint"
            >
              Custom Worlds (.grimoire.json)
            </button>
          </div>

          {vaultMode === 'save' && savedCampaigns.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <span style={{ color: 'var(--pg-text-muted)' }}>Export Slot:</span>
              {savedCampaigns.map((camp) => (
                <button
                  key={camp.slotId}
                  type="button"
                  onClick={() => setSelectedExportSlot(camp.slotId)}
                  className="px-2.5 py-1 rounded-lg border cursor-pointer"
                  style={{
                    backgroundColor:
                      selectedExportSlot === camp.slotId ? 'var(--pg-accent)' : 'var(--pg-bg)',
                    borderColor:
                      selectedExportSlot === camp.slotId ? 'var(--pg-accent)' : 'var(--pg-border)',
                    color: selectedExportSlot === camp.slotId ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                  }}
                >
                  #{camp.slotId} · {camp.player.name}
                </button>
              ))}
            </div>
          )}

          {/* Export & File Upload Actions */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadVault}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <Download className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
              {vaultMode === 'save' ? 'Download Save .json' : 'Download .grimoire.json'}
            </button>
            <button
              type="button"
              onClick={handleCopyVault}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <Copy className="w-3.5 h-3.5" />
              Copy JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <Upload className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
              Upload .json
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.grimoire.json,application/json"
              onChange={handleFileUpload}
              className="hidden"
            />
          </div>

          {/* Quick Import Auto-Detector */}
          <div className="space-y-2">
            <label
              htmlFor="pg-vault-paste"
              className="block text-[11px]"
              style={{ color: 'var(--pg-text-muted)' }}
            >
              Paste a V4 Campaign Save or <code>.grimoire.json</code> Custom World Blueprint (auto-detects type)
            </label>
            <textarea
              id="pg-vault-paste"
              rows={3}
              value={pasteJson}
              onChange={(e) => setPasteJson(e.target.value)}
              placeholder='{"baseBlueprintId":"modern_crime","customTitle":"Neon Arcana Noir",...}'
              className="w-full rounded-xl border px-3 py-2 text-xs font-mono focus:outline-none"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pasteJson.trim()}
                onClick={() => void handleAutoDetectImport(pasteJson)}
                className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold disabled:opacity-40 cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
                data-testid="vault-quick-import-btn"
              >
                Quick Import
              </button>
              {pasteJson.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setPasteJson('');
                    setVaultFeedback(null);
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs cursor-pointer"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Clear
                </button>
              )}
            </div>
            {vaultFeedback && (
              <div
                role="status"
                className="rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: vaultFeedback.ok ? 'var(--pg-success)' : 'var(--pg-danger)',
                  color: vaultFeedback.ok ? 'var(--pg-success)' : 'var(--pg-danger)',
                  backgroundColor: 'var(--pg-bg)',
                }}
              >
                {vaultFeedback.text}
              </div>
            )}
          </div>

          {/* Saved Custom World Blueprints List */}
          {savedBlueprints.length > 0 && (
            <div
              className="pt-3 border-t space-y-2"
              style={{ borderColor: 'var(--pg-border-subtle)' }}
            >
              <div
                className="text-[10px] font-mono uppercase tracking-wider"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                Imported Custom World Blueprints ({savedBlueprints.length})
              </div>
              <div className="space-y-1.5">
                {savedBlueprints.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{entry.config.customTitle}</div>
                      <div className="text-[10px] font-mono truncate" style={{ color: 'var(--pg-text-muted)' }}>
                        {entry.config.baseBlueprintId} · {entry.config.enabledEraPools.join(', ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onLaunchCustomBlueprint && (
                        <button
                          type="button"
                          onClick={() => onLaunchCustomBlueprint(entry.config)}
                          className="min-h-[30px] px-2.5 rounded-lg text-[11px] font-mono font-bold inline-flex items-center gap-1 cursor-pointer"
                          style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
                        >
                          <Play className="w-3 h-3" />
                          Play
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const exp = buildBlueprintExport(entry.config);
                          triggerJsonDownload(exp.filename, exp.json);
                        }}
                        className="p-1.5 rounded-lg border cursor-pointer"
                        style={{ borderColor: 'var(--pg-border)' }}
                        aria-label={`Download ${entry.config.customTitle}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBlueprint(entry.id)}
                        className="p-1.5 rounded-lg border text-rose-300 border-rose-500/40 cursor-pointer"
                        aria-label={`Delete ${entry.config.customTitle}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: OFFLINE AI (OPTIONAL) */}
      {activeTab === 'ai' && (
        <div className="space-y-3.5" data-testid="settings-panel-ai">
          <div
            className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: settings.localAiEnabled && isModelReady ? 'var(--pg-success)' : 'var(--pg-border)',
            }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">Local AI Storyteller</span>
                <span
                  className="text-[10px] font-mono"
                  style={{ color: isModelReady ? 'var(--pg-success)' : 'var(--pg-text-muted)' }}
                >
                  {isModelReady ? 'Offline Ready ✓' : webGpuAvailable ? 'WebGPU Ready' : 'Instant Mode'}
                </span>
              </div>
              <div
                data-testid="storyteller-status-line"
                className="text-[11px] leading-snug mt-0.5"
                style={{
                  color: settings.localAiEnabled && isModelReady ? 'var(--pg-success)' : 'var(--pg-text-muted)',
                }}
              >
                {settings.localAiEnabled && isModelReady
                  ? 'Local AI active (Offline Ready)'
                  : 'Instant Mode active — optionally download browser-cached weights below'}
              </div>
            </div>
            <div
              className="inline-flex rounded-lg border p-0.5 shrink-0"
              style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-surface)' }}
            >
              <button
                type="button"
                onClick={() => {
                  sfx.playClick();
                  onUpdateSettings({ ...settings, localAiEnabled: false });
                }}
                className="min-h-[32px] px-2.5 rounded-md text-[11px] font-medium cursor-pointer"
                style={{
                  backgroundColor: !settings.localAiEnabled ? 'var(--pg-accent)' : 'transparent',
                  color: !settings.localAiEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                }}
              >
                Instant
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.playClick();
                  onUpdateSettings({
                    ...settings,
                    localAiEnabled: true,
                    localAiModel:
                      settings.localAiModel === 'none'
                        ? 'Llama-3.2-1B-Instruct-q4f16_1-MLC'
                        : settings.localAiModel,
                  });
                }}
                className="min-h-[32px] px-2.5 rounded-md text-[11px] font-medium cursor-pointer"
                style={{
                  backgroundColor: settings.localAiEnabled ? 'var(--pg-accent)' : 'transparent',
                  color: settings.localAiEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                }}
              >
                Local AI
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {WEBLLM_MODELS.map((m) => {
              const selected = settings.localAiModel === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleModelSelect(m.id)}
                  className="w-full flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--pg-surface-elevated)' : 'var(--pg-bg)',
                    borderColor: selected ? 'var(--pg-accent)' : 'var(--pg-border)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex flex-wrap items-baseline gap-1.5">
                      <span>{m.label}</span>
                      <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                        {m.sizeEstimate}
                      </span>
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--pg-text-muted)' }}>
                      {m.badge}
                    </div>
                  </div>
                  {selected && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--pg-accent)' }} />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isLoadingModel}
              onClick={handleDownloadModel}
              className="min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
            >
              <Download className="w-3.5 h-3.5" />
              {isLoadingModel ? 'Downloading…' : isModelReady ? 'Reload Model' : 'Download Weights'}
            </button>
            <button
              type="button"
              onClick={handleClearModelCache}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text-muted)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Cache
            </button>
          </div>

          {downloadProgress !== null && (
            <div className="space-y-1">
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--pg-border-subtle)' }}
              >
                <div
                  className="h-full transition-all"
                  style={{ width: `${downloadProgress}%`, backgroundColor: 'var(--pg-accent)' }}
                />
              </div>
              <div className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--pg-accent)' }}>
                {downloadProgress}%
              </div>
            </div>
          )}

          {modelNotice && (
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
              {modelNotice}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
