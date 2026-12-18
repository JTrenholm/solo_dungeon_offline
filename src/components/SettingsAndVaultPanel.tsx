import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  FileJson,
  FlaskConical,
  Smartphone,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppSettings,
  CampaignState,
  CharacterProfile,
  LocalAiModelId,
  PacingMode,
  PaletteId,
  PlayMode,
  RulesetConfig,
  WorldPreset,
} from '../types/game';
import { sfx } from '../audio/sfx';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { WEBLLM_MODELS, webLlmNarrator } from '../ai/webLlmNarrator';
import {
  downloadJsonFile,
  getBlankTemplate,
  parseAndValidateImport,
  serializeVaultAsset,
  type ParsedVaultResult,
  type VaultAssetKind,
} from '../storage/importers';
import { isBuiltInWorldId } from '../storage/db';
import { SimLabModal } from './SimLabModal';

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

interface SettingsAndVaultPanelProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  activeCampaign?: CampaignState | null;
  playMode?: PlayMode;
  onTogglePlayMode?: () => void;
  onImportAsset?: (result: Extract<ParsedVaultResult, { ok: true }>) => Promise<void> | void;
  onDeleteCustomWorld?: (worldId: string) => Promise<void> | void;
  roster?: CharacterProfile[];
  customWorlds?: WorldPreset[];
  customRulesets?: RulesetConfig[];
}

export const SettingsAndVaultPanel: React.FC<SettingsAndVaultPanelProps> = ({
  settings,
  onUpdateSettings,
  activeCampaign,
  playMode,
  onTogglePlayMode,
  onImportAsset,
  onDeleteCustomWorld,
  roster = [],
  customWorlds = [],
  customRulesets = [],
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSHint, setShowIOSHint] = useState(false);

  // Local AI Manager state
  const [webGpuAvailable, setWebGpuAvailable] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [modelNotice, setModelNotice] = useState('');
  const [isLoadingModel, setIsLoadingModel] = useState(false);

  // Import/Export Vault state
  const [vaultKind, setVaultKind] = useState<VaultAssetKind>('character');
  const [pasteJson, setPasteJson] = useState('');
  const [vaultFeedback, setVaultFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDeleteWorldId, setConfirmDeleteWorldId] = useState<string | null>(null);
  const [simLabOpen, setSimLabOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const deletableCustomWorlds = customWorlds.filter((w) => !isBuiltInWorldId(w.id));

  useEffect(() => {
    setWebGpuAvailable(webLlmNarrator.isWebGpuSupported());
  }, []);

  const loadedModelId = webLlmNarrator.getLoadedModelId();
  const isModelReady =
    settings.localAiStatus === 'ready' ||
    (settings.localAiModel !== 'none' && loadedModelId === settings.localAiModel);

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
    setModelNotice('Downloading weights via @mlc-ai/web-llm (bypasses Service Worker)…');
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
      setModelNotice('Offline Ready ✓ Cached in browser storage with 12s failsafe.');
    } else {
      onUpdateSettings({ ...settings, localAiModel: targetModel, localAiStatus: 'unsupported' });
      setModelNotice('WebGPU initialization failed here. Scripted Fallback remains active.');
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

  // --- Vault Export Helpers ---
  const getExportablePayload = (kind: VaultAssetKind): { json: string; filename: string } => {
    if (kind === 'character') {
      const char = activeCampaign?.character ?? roster[0];
      if (char) {
        return {
          json: serializeVaultAsset('character', char),
          filename: `pg-character-${char.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
        };
      }
    }
    if (kind === 'world') {
      const world = activeCampaign?.world ?? customWorlds[0];
      if (world) {
        return {
          json: serializeVaultAsset('world', world),
          filename: `pg-world-${world.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
        };
      }
    }
    if (kind === 'ruleset') {
      const rs = activeCampaign?.ruleset ?? customRulesets[0];
      if (rs) {
        return {
          json: serializeVaultAsset('ruleset', rs),
          filename: `pg-ruleset-${rs.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
        };
      }
    }
    if (kind === 'save' && activeCampaign) {
      return {
        json: serializeVaultAsset('save', activeCampaign),
        filename: `pg-save-slot${activeCampaign.slotId}-turn${activeCampaign.turn}.json`,
      };
    }
    return {
      json: getBlankTemplate(kind),
      filename: `pg-${kind}-template.json`,
    };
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
      // Fallback below
    }
    setPasteJson(text);
    setVaultFeedback({ ok: true, text: `${successLabel} (placed in text box below).` });
  };

  const handleDownloadExport = () => {
    sfx.playClick(1.06);
    const { json, filename } = getExportablePayload(vaultKind);
    downloadJsonFile(filename, json);
    setVaultFeedback({ ok: true, text: `Downloaded ${filename}` });
  };

  const handleCopyExport = () => {
    const { json } = getExportablePayload(vaultKind);
    copyTextSafe(json, `Copied ${vaultKind} JSON to clipboard.`);
  };

  const handleCopyTemplate = () => {
    const tpl = getBlankTemplate(vaultKind);
    copyTextSafe(tpl, `Copied blank ${vaultKind} template.`);
  };

  const handleRunImport = async (rawText: string, strictKind?: VaultAssetKind) => {
    const res = parseAndValidateImport(rawText, strictKind);
    if (!res.ok) {
      sfx.playDangerPulse();
      setVaultFeedback({ ok: false, text: res.error });
      return;
    }
    if (onImportAsset) {
      await onImportAsset(res);
    }
    sfx.playChime();
    setPasteJson('');
    setVaultFeedback({ ok: true, text: `Imported ${res.summary}` });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      void handleRunImport(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6 pb-24" data-testid="settings-vault-panel">
      {/* 1. 5 Instant Offline Color Palettes */}
      <section>
        <h3 className="text-xs font-mono uppercase tracking-wider mb-2.5" style={{ color: 'var(--pg-text-muted)' }}>
          Offline Color Palettes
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
                className="min-h-[48px] flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors"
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

      {/* 2. Gameplay, Pacing & Audio Toggles */}
      <section className="pt-4 border-t space-y-3.5" style={{ borderColor: 'var(--pg-border-subtle)' }}>
        <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
          Display, Pacing & Sound
        </h3>

        {onTogglePlayMode && playMode && (
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold">Visual Gameplay</div>
              <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Show live room SVG board or hide for pure thriller prose
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                sfx.playClick();
                onTogglePlayMode();
              }}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0"
              style={{
                backgroundColor: playMode === 'visual' ? 'var(--pg-accent)' : 'var(--pg-bg)',
                color: playMode === 'visual' ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                borderColor: playMode === 'visual' ? 'var(--pg-accent)' : 'var(--pg-border)',
              }}
            >
              {playMode === 'visual' ? 'Visual ON' : 'Text-Only'}
            </button>
          </div>
        )}

        {/* Typewriter Pacing */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold">Story Pacing</div>
            <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              Tap active card or press Enter/Space anytime to skip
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
                  className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium capitalize"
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

        {/* Dice Mode: 3D Virtual d100 vs Roll My Own Physical Dice */}
        <div className="space-y-1.5">
          <div>
            <div className="text-xs font-semibold">Dice Mode</div>
            <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              Roll animated 3D percentile dice or enter your own physical d100 roll
            </div>
          </div>
          <div
            className="grid grid-cols-1 sm:grid-cols-2 rounded-lg border p-0.5 gap-0.5"
            style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-bg)' }}
          >
            <button
              type="button"
              data-testid="settings-dice-mode-virtual"
              onClick={() => {
                sfx.playClick();
                onUpdateSettings({ ...settings, diceMode: 'virtual-3d' });
              }}
              className="min-h-[34px] px-2.5 rounded-md text-[11px] font-semibold"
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
              className="min-h-[34px] px-2.5 rounded-md text-[11px] font-semibold"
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

        {/* Devil's Bargains Toggle (OFF by default) */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Devil&apos;s Bargains</div>
            <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              Offer a costly bargain on failed rolls to scrape by as Mixed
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
            className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0"
            style={{
              backgroundColor: settings.devilsBargainsEnabled ? 'var(--pg-accent)' : 'var(--pg-bg)',
              color: settings.devilsBargainsEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
              borderColor: settings.devilsBargainsEnabled ? 'var(--pg-accent)' : 'var(--pg-border)',
            }}
          >
            {settings.devilsBargainsEnabled ? 'Bargains ON' : 'OFF'}
          </button>
        </div>

        {/* Show Brain Trace Toggle (OFF by default) */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Show Brain Trace</div>
            <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              Show a compact collapsible 1-line debug readout at the bottom of each turn card
            </div>
          </div>
          <button
            type="button"
            data-testid="settings-brain-trace-toggle"
            aria-pressed={settings.showBrainTrace === true}
            onClick={() => {
              sfx.playClick();
              onUpdateSettings({
                ...settings,
                showBrainTrace: !settings.showBrainTrace,
              });
            }}
            className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0"
            style={{
              backgroundColor: settings.showBrainTrace ? 'var(--pg-accent)' : 'var(--pg-bg)',
              color: settings.showBrainTrace ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
              borderColor: settings.showBrainTrace ? 'var(--pg-accent)' : 'var(--pg-border)',
            }}
          >
            {settings.showBrainTrace ? 'Trace ON' : 'OFF'}
          </button>
        </div>

        {/* Instant Roll Toggle */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Instant Roll</div>
            <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              Auto-roll dice as soon as the tray opens (still pauses on Devil's Bargain)
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.playClick();
              onUpdateSettings({ ...settings, instantRoll: !settings.instantRoll });
            }}
            className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0"
            style={{
              backgroundColor: settings.instantRoll ? 'var(--pg-accent)' : 'var(--pg-bg)',
              color: settings.instantRoll ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
              borderColor: settings.instantRoll ? 'var(--pg-accent)' : 'var(--pg-border)',
            }}
          >
            {settings.instantRoll ? 'Instant ON' : 'Manual Roll'}
          </button>
        </div>

        {/* Audio SFX Mute + Volume */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs font-semibold">Procedural Web Audio SFX</div>
            <button
              type="button"
              onClick={() => {
                const nextEnabled = !settings.sfxEnabled;
                sfx.configure(nextEnabled, settings.sfxVolume);
                if (nextEnabled) sfx.playChime();
                onUpdateSettings({ ...settings, sfxEnabled: nextEnabled });
              }}
              className="min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
              style={{
                backgroundColor: settings.sfxEnabled ? 'var(--pg-accent)' : 'var(--pg-bg)',
                color: settings.sfxEnabled ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                borderColor: settings.sfxEnabled ? 'var(--pg-accent)' : 'var(--pg-border)',
              }}
            >
              {settings.sfxEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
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
            <span className="text-[11px] font-mono tabular-nums w-8 text-right">
              {Math.round(settings.sfxVolume * 100)}%
            </span>
          </div>
        </div>
      </section>

      {/* 3. Local AI Model Manager */}
      <section className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--pg-border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-mono uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--pg-text-muted)' }}>
            <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
            Local AI Storyteller
          </h3>
          <span className="text-[11px] font-mono" style={{ color: isModelReady ? 'var(--pg-success)' : 'var(--pg-text-muted)' }}>
            {isModelReady ? 'Offline Ready ✓' : webGpuAvailable ? 'WebGPU Ready' : 'Fallback'}
          </span>
        </div>

        {/* Active Narrator Mode Switch + Live Status */}
        <div
          className="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--pg-bg)',
            borderColor: settings.localAiEnabled && isModelReady ? 'var(--pg-success)' : 'var(--pg-border)',
          }}
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold">Active Narrator</div>
            <div
              data-testid="storyteller-status-line"
              className="text-[11px] leading-snug mt-0.5"
              style={{
                color: settings.localAiEnabled && isModelReady ? 'var(--pg-success)' : 'var(--pg-text-muted)',
              }}
            >
              {settings.localAiEnabled && isModelReady
                ? 'Local AI active (Offline Ready)'
                : 'Instant Mode active — download a local model below for offline AI prose'}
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
              className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium"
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
              className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium"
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
                className="w-full flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left"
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
            className="min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--pg-accent)',
              color: 'var(--pg-accent-fg)',
            }}
          >
            <Download className="w-3.5 h-3.5" />
            {isLoadingModel ? 'Downloading…' : isModelReady ? 'Reload Model' : 'Download Weights'}
          </button>
          <button
            type="button"
            onClick={handleClearModelCache}
            className="min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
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
            <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pg-border-subtle)' }}>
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
      </section>

      {/* 4. Modular Import / Export Vault */}
      <section className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--pg-border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-mono uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--pg-text-muted)' }}>
            <FileJson className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
            Import / Export Vault
          </h3>
          <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
            Offline JSON
          </span>
        </div>

        {/* Asset Kind Selector */}
        <div
          className="grid grid-cols-4 rounded-xl border p-0.5 text-[11px]"
          style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-bg)' }}
        >
          {(['character', 'world', 'ruleset', 'save'] as VaultAssetKind[]).map((k) => {
            const active = vaultKind === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  sfx.playClick();
                  setVaultKind(k);
                  setVaultFeedback(null);
                }}
                className="min-h-[32px] rounded-lg font-medium capitalize"
                style={{
                  backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                  color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                }}
              >
                {k === 'save' ? 'Full Save' : `${k}s`}
              </button>
            );
          })}
        </div>

        {/* Export / Template / Upload Row */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadExport}
            className="min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)', color: 'var(--pg-text)' }}
          >
            <Download className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
            Download .json
          </button>
          <button
            type="button"
            onClick={handleCopyExport}
            className="min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)', color: 'var(--pg-text)' }}
          >
            <Copy className="w-3.5 h-3.5" />
            Copy JSON
          </button>
          <button
            type="button"
            onClick={handleCopyTemplate}
            className="min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
          >
            Copy Blank Template
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)', color: 'var(--pg-text)' }}
          >
            <Upload className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
            Upload .json
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>

        {/* Universal Quick Import Auto-Detector */}
        <div className="space-y-2">
          <label htmlFor="pg-vault-paste" className="block text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
            Paste any Character, World, Ruleset, or Full Save JSON (Quick Import auto-detects type)
          </label>
          <textarea
            id="pg-vault-paste"
            rows={3}
            value={pasteJson}
            onChange={(e) => setPasteJson(e.target.value)}
            placeholder='{"format":"pocket-grimoire","kind":"character","data":{...}}'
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
              onClick={() => void handleRunImport(pasteJson)}
              className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--pg-accent)',
                color: 'var(--pg-accent-fg)',
              }}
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
                className="min-h-[36px] px-2.5 rounded-lg text-xs"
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

        {/* Saved Custom Worlds Manager (never lists built-in worlds as deletable) */}
        {vaultKind === 'world' && (
          <div
            className="pt-3 border-t space-y-2"
            style={{ borderColor: 'var(--pg-border-subtle)' }}
            data-testid="vault-custom-worlds-list"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[11px] font-mono uppercase tracking-wider"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                Saved Custom Worlds ({deletableCustomWorlds.length})
              </span>
              <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                Built-ins protected
              </span>
            </div>
            {deletableCustomWorlds.length === 0 ? (
              <p className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                No custom or imported worlds saved yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                {deletableCustomWorlds.map((world) => {
                  const confirming = confirmDeleteWorldId === world.id;
                  return (
                    <div
                      key={world.id}
                      data-testid={`vault-custom-world-row-${world.id}`}
                      className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: confirming ? 'var(--pg-danger)' : 'var(--pg-border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{world.name}</div>
                        <div className="text-[10px] truncate" style={{ color: 'var(--pg-text-muted)' }}>
                          {world.era} · {world.tone}
                          {world.customRooms?.length ? ` · ${world.customRooms.length} rooms` : ''}
                        </div>
                      </div>
                      {onDeleteCustomWorld && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                data-testid={`vault-confirm-delete-world-${world.id}`}
                                onClick={async () => {
                                  sfx.playDangerPulse();
                                  await onDeleteCustomWorld(world.id);
                                  setConfirmDeleteWorldId(null);
                                  setVaultFeedback({
                                    ok: true,
                                    text: `Deleted custom world "${world.name}".`,
                                  });
                                }}
                                className="min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--pg-danger)',
                                  color: '#ffffff',
                                }}
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  sfx.playClick(0.95);
                                  setConfirmDeleteWorldId(null);
                                }}
                                className="min-h-[28px] px-2 rounded-md border text-[11px]"
                                style={{
                                  borderColor: 'var(--pg-border)',
                                  color: 'var(--pg-text-muted)',
                                }}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              data-testid={`vault-delete-world-${world.id}`}
                              aria-label={`Delete custom world ${world.name}`}
                              onClick={() => {
                                sfx.playClick(0.92);
                                setConfirmDeleteWorldId(world.id);
                              }}
                              className="min-h-[28px] px-2 rounded-md border inline-flex items-center gap-1 text-[11px]"
                              style={{
                                borderColor: 'var(--pg-border)',
                                color: 'var(--pg-danger)',
                              }}
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete?</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. PWA Install */}
      {!isInstalled && (isInstallable || isIOS) && (
        <section className="pt-4 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
                Install Pocket Grimoire
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Fullscreen standalone offline PWA
              </p>
            </div>
            {isInstallable ? (
              <button
                type="button"
                onClick={() => {
                  sfx.playClick();
                  install();
                }}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
              >
                Install
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowIOSHint((v) => !v)}
                className="min-h-[36px] px-3 rounded-lg border text-xs"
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

      {/* 6. Pocket Grimoire v3 Simulation Core Lab (Standalone Alpha Inspector) */}
      <section className="pt-4 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
              v3 Simulation Core Lab
            </h3>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
              Inspect deterministic 50-tick world history, Utility AI conspiracies, and clue provenance.
            </p>
          </div>
          <button
            type="button"
            data-testid="open-v3-sim-lab-btn"
            onClick={() => {
              sfx.playClick(1.08);
              setSimLabOpen(true);
            }}
            className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-accent)',
              color: 'var(--pg-accent)',
            }}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Open v3 Sim Lab (Alpha)</span>
          </button>
        </div>
      </section>

      <SimLabModal open={simLabOpen} onClose={() => setSimLabOpen(false)} />
    </div>
  );
};
