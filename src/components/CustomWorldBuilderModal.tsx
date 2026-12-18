import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCopy,
  Download,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type { CustomWorldConfig, EraPool, ScopeMode, WorldCartridge } from '../sim/types';
import { V4_WORLD_BLUEPRINTS } from '../sim/worldBlueprints';
import { getItemsForWorld } from '../sim/itemRegistry';
import { sfx } from '../audio/sfx';

export interface CustomWorldBuilderModalProps {
  open: boolean;
  initialConfig?: CustomWorldConfig | null;
  onClose: () => void;
  onConfirm: (config: CustomWorldConfig) => void;
}

const SELECTABLE_ERA_POOLS: Array<{ id: EraPool; label: string; hint: string; accent: string }> = [
  { id: 'modern', label: 'Modern', hint: 'Street gear, burners & vehicles', accent: '#f59e0b' },
  { id: 'fantasy', label: 'Fantasy', hint: 'Blades, lockpicks & dungeon relics', accent: '#c084fc' },
  { id: 'scifi', label: 'Sci-Fi', hint: 'Plasma rigs, chips & void tech', accent: '#38bdf8' },
  { id: 'spy', label: 'Espionage', hint: 'Wiretaps, disguises & dossiers', accent: '#2dd4bf' },
  { id: 'war', label: 'Warfront', hint: 'Field comms, munitions & rations', accent: '#f87171' },
  { id: 'steampunk', label: 'Steampunk', hint: 'Aether coils, brass & clockwork', accent: '#fb923c' },
  { id: 'arcane', label: 'Arcane', hint: 'Wards, sigils & forbidden tomes', accent: '#a855f7' },
];

const VALID_ERA_SET = new Set<string>(SELECTABLE_ERA_POOLS.map((p) => p.id));

function getBlueprintAccent(bp: WorldCartridge): string {
  return bp.trackers?.[0]?.accent ?? '#d4a359';
}

function buildDefaultConfig(bp: WorldCartridge): CustomWorldConfig {
  const initialPools = (bp.eraPools ?? ['modern']).filter((p) => VALID_ERA_SET.has(p));
  return {
    baseBlueprintId: bp.id,
    customTitle: `${bp.title} · Remix`,
    enabledEraPools: initialPools.length > 0 ? initialPools : ['modern'],
    scopeMode: bp.scopeMode,
    clockSpeed: bp.clockSpeed ?? 'NORMAL',
    permadeathLegacy: bp.permadeathLegacy ?? true,
    renamedFactions: {},
    renamedNodes: {},
    pinnedNpcs: [],
  };
}

function sanitizeCustomConfig(raw: unknown): { ok: true; config: CustomWorldConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'JSON must be a valid object.' };
  }
  const obj = raw as Record<string, unknown>;
  const baseId = typeof obj.baseBlueprintId === 'string' ? obj.baseBlueprintId : '';
  const baseBp = V4_WORLD_BLUEPRINTS.find((b) => b.id === baseId);
  if (!baseBp) {
    return {
      ok: false,
      error: `Unknown baseBlueprintId "${baseId}". Must match one of the 7 core worlds.`,
    };
  }

  const title =
    typeof obj.customTitle === 'string' && obj.customTitle.trim().length > 0
      ? obj.customTitle.trim().slice(0, 64)
      : `${baseBp.title} · Remix`;

  const rawPools = Array.isArray(obj.enabledEraPools) ? obj.enabledEraPools : [];
  const pools = Array.from(
    new Set(
      rawPools.filter((p): p is EraPool => typeof p === 'string' && VALID_ERA_SET.has(p))
    )
  );
  const enabledEraPools: EraPool[] =
    pools.length > 0 ? pools : ((baseBp.eraPools ?? ['modern']).filter((p) => VALID_ERA_SET.has(p)) as EraPool[]);

  const scopeMode: ScopeMode =
    obj.scopeMode === 'PRESSURE_COOKER' || obj.scopeMode === 'CHRONICLE'
      ? obj.scopeMode
      : baseBp.scopeMode;

  const clockSpeed: 'SLOW' | 'NORMAL' | 'FAST' =
    obj.clockSpeed === 'SLOW' || obj.clockSpeed === 'NORMAL' || obj.clockSpeed === 'FAST'
      ? obj.clockSpeed
      : 'NORMAL';

  const permadeathLegacy =
    typeof obj.permadeathLegacy === 'boolean' ? obj.permadeathLegacy : true;

  const renamedFactions: Record<string, string> = {};
  if (obj.renamedFactions && typeof obj.renamedFactions === 'object') {
    for (const [k, v] of Object.entries(obj.renamedFactions as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        renamedFactions[k] = v.trim().slice(0, 48);
      }
    }
  }

  const renamedNodes: Record<string, string> = {};
  if (obj.renamedNodes && typeof obj.renamedNodes === 'object') {
    for (const [k, v] of Object.entries(obj.renamedNodes as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        renamedNodes[k] = v.trim().slice(0, 48);
      }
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
      if (name) {
        pinnedNpcs.push({ name, role: role || 'Operative', factionIndex });
      }
    }
  }

  return {
    ok: true,
    config: {
      baseBlueprintId: baseBp.id,
      customTitle: title,
      enabledEraPools: enabledEraPools.length > 0 ? enabledEraPools : ['modern'],
      scopeMode,
      clockSpeed,
      permadeathLegacy,
      renamedFactions,
      renamedNodes,
      pinnedNpcs,
    },
  };
}

export const CustomWorldBuilderModal: React.FC<CustomWorldBuilderModalProps> = ({
  open,
  initialConfig,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [config, setConfig] = useState<CustomWorldConfig>(() =>
    initialConfig ? { ...initialConfig } : buildDefaultConfig(V4_WORLD_BLUEPRINTS[0])
  );

  // Step 3 accordions & inline pinned NPC draft
  const [factionsOpen, setFactionsOpen] = useState(false);
  const [nodesOpen, setNodesOpen] = useState(false);
  const [npcName, setNpcName] = useState('');
  const [npcRole, setNpcRole] = useState('');
  const [npcFactionIndex, setNpcFactionIndex] = useState(0);

  // Import/Export UI state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [shareFeedback, setShareFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setConfig(initialConfig ? { ...initialConfig } : buildDefaultConfig(V4_WORLD_BLUEPRINTS[0]));
    setFactionsOpen(false);
    setNodesOpen(false);
    setNpcName('');
    setNpcRole('');
    setNpcFactionIndex(0);
    setPasteOpen(false);
    setPasteText('');
    setShareFeedback(null);
  }, [open, initialConfig]);

  const baseBlueprint = useMemo(
    () =>
      V4_WORLD_BLUEPRINTS.find((bp) => bp.id === config.baseBlueprintId) ?? V4_WORLD_BLUEPRINTS[0],
    [config.baseBlueprintId]
  );

  const activeItems = useMemo(
    () => getItemsForWorld(config.enabledEraPools, config.baseBlueprintId),
    [config.enabledEraPools, config.baseBlueprintId]
  );

  if (!open) return null;

  const handleSelectChassis = (bp: WorldCartridge) => {
    sfx.playClick(1.05);
    if (bp.id === config.baseBlueprintId) return;
    setConfig(buildDefaultConfig(bp));
    setNpcFactionIndex(0);
  };

  const handleToggleEraPool = (pool: EraPool) => {
    sfx.playClick(1.06);
    setConfig((prev) => {
      const exists = prev.enabledEraPools.includes(pool);
      if (exists) {
        if (prev.enabledEraPools.length <= 1) return prev; // Keep at least 1 pool active
        return {
          ...prev,
          enabledEraPools: prev.enabledEraPools.filter((p) => p !== pool),
        };
      }
      return {
        ...prev,
        enabledEraPools: [...prev.enabledEraPools, pool],
      };
    });
  };

  const handleRenameFaction = (factionId: string, value: string) => {
    setConfig((prev) => {
      const next = { ...(prev.renamedFactions ?? {}) };
      if (value.trim()) {
        next[factionId] = value;
      } else {
        delete next[factionId];
      }
      return { ...prev, renamedFactions: next };
    });
  };

  const handleRenameNode = (nodeId: string, value: string) => {
    setConfig((prev) => {
      const next = { ...(prev.renamedNodes ?? {}) };
      if (value.trim()) {
        next[nodeId] = value;
      } else {
        delete next[nodeId];
      }
      return { ...prev, renamedNodes: next };
    });
  };

  const handleAddPinnedNpc = () => {
    const cleanName = npcName.trim();
    if (!cleanName) return;
    const currentList = config.pinnedNpcs ?? [];
    if (currentList.length >= 5) return;
    sfx.playClick(1.1);
    setConfig((prev) => ({
      ...prev,
      pinnedNpcs: [
        ...(prev.pinnedNpcs ?? []),
        {
          name: cleanName.slice(0, 40),
          role: npcRole.trim().slice(0, 40) || 'Operative',
          factionIndex: Math.max(
            0,
            Math.min(baseBlueprint.factionTemplates.length - 1, npcFactionIndex)
          ),
        },
      ],
    }));
    setNpcName('');
    setNpcRole('');
  };

  const handleRemovePinnedNpc = (idx: number) => {
    sfx.playClick(0.95);
    setConfig((prev) => ({
      ...prev,
      pinnedNpcs: (prev.pinnedNpcs ?? []).filter((_, i) => i !== idx),
    }));
  };

  const buildCleanExportPayload = (): CustomWorldConfig => {
    const cleanFactions: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.renamedFactions ?? {})) {
      if (v.trim()) cleanFactions[k] = v.trim();
    }
    const cleanNodes: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.renamedNodes ?? {})) {
      if (v.trim()) cleanNodes[k] = v.trim();
    }
    return {
      baseBlueprintId: config.baseBlueprintId,
      customTitle: config.customTitle.trim() || `${baseBlueprint.title} · Remix`,
      enabledEraPools: config.enabledEraPools.length > 0 ? config.enabledEraPools : ['modern'],
      scopeMode: config.scopeMode,
      clockSpeed: config.clockSpeed,
      permadeathLegacy: config.permadeathLegacy,
      renamedFactions: Object.keys(cleanFactions).length > 0 ? cleanFactions : undefined,
      renamedNodes: Object.keys(cleanNodes).length > 0 ? cleanNodes : undefined,
      pinnedNpcs: (config.pinnedNpcs ?? []).length > 0 ? config.pinnedNpcs : undefined,
    };
  };

  const handleDownloadJson = () => {
    const payload = buildCleanExportPayload();
    const slug =
      payload.customTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-world';
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.grimoire.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    sfx.playChime();
    setShareFeedback({ kind: 'ok', msg: `Exported ${slug}.grimoire.json` });
  };

  const handleCopyJson = async () => {
    const payload = buildCleanExportPayload();
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      sfx.playChime();
      setShareFeedback({ kind: 'ok', msg: 'Copied blueprint JSON to clipboard.' });
    } catch {
      setShareFeedback({ kind: 'err', msg: 'Clipboard unavailable — use Download instead.' });
    }
  };

  const applyRawJsonText = (text: string) => {
    try {
      const parsed: unknown = JSON.parse(text);
      const checked = sanitizeCustomConfig(parsed);
      if (!checked.ok) {
        setShareFeedback({ kind: 'err', msg: checked.error });
        return;
      }
      setConfig(checked.config);
      setPasteOpen(false);
      setPasteText('');
      sfx.playChime();
      setShareFeedback({ kind: 'ok', msg: `Loaded "${checked.config.customTitle}".` });
    } catch {
      setShareFeedback({ kind: 'err', msg: 'Invalid JSON syntax. Check formatting and try again.' });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      applyRawJsonText(String(reader.result ?? ''));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmWorld = () => {
    const payload = buildCleanExportPayload();
    sfx.playChime();
    onConfirm(payload);
  };

  const pinnedList = config.pinnedNpcs ?? [];
  const accentColor = getBlueprintAccent(baseBlueprint);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-black/85"
      data-testid="custom-world-builder-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Create Your Own World"
    >
      <div
        className="w-full sm:max-w-2xl h-[94dvh] sm:h-auto sm:max-h-[90vh] rounded-t-2xl sm:rounded-2xl border flex flex-col overflow-hidden pg-surface-card pg-animate-card-pop"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))',
          color: 'var(--pg-text)',
        }}
      >
        {/* Top Header + Stepper */}
        <div
          className="px-4 sm:px-5 pt-4 pb-3 border-b space-y-3 shrink-0"
          style={{
            borderColor: 'var(--pg-border)',
            backgroundColor: 'color-mix(in srgb, var(--pg-bg) 55%, var(--pg-surface))',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div
                className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-widest"
                style={{ color: 'var(--pg-accent)' }}
              >
                <Sparkles className="w-3 h-3" />
                <span>Blueprint Modder · Offline Forge</span>
              </div>
              <h2 className="font-sans text-base sm:text-lg font-bold tracking-tight truncate">
                Create Your Own World
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl border flex items-center justify-center cursor-pointer pg-btn-tactile shrink-0"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              aria-label="Close Custom World Builder"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3-Step Indicator */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { n: 1, label: '1. Chassis' },
                { n: 2, label: '2. Rules & Gear' },
                { n: 3, label: '3. Atlas & Share' },
              ] as const
            ).map((s) => {
              const active = step === s.n;
              const completed = step > s.n;
              return (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => {
                    sfx.playClick(1.03);
                    setStep(s.n);
                  }}
                  className="py-2 px-2 rounded-lg border text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: active
                      ? 'var(--pg-accent)'
                      : completed
                        ? 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-bg))'
                        : 'var(--pg-bg)',
                    borderColor: active || completed ? 'var(--pg-accent)' : 'var(--pg-border)',
                    color: active ? '#0b0e13' : 'var(--pg-text)',
                  }}
                  data-testid={`custom-world-step-${s.n}`}
                >
                  {completed && <Check className="w-3 h-3 shrink-0" />}
                  <span className="truncate">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {step === 1 && (
            <div className="space-y-3" data-testid="custom-world-step-1-panel">
              <div className="space-y-0.5">
                <h3 className="font-sans text-sm font-bold">Pick a Living Blueprint Chassis</h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                  Choose the map topology, faction politics, and dynamic world trackers you want to
                  remix.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {V4_WORLD_BLUEPRINTS.map((bp) => {
                  const selected = bp.id === config.baseBlueprintId;
                  const bpAccent = getBlueprintAccent(bp);
                  return (
                    <button
                      key={bp.id}
                      type="button"
                      onClick={() => handleSelectChassis(bp)}
                      className="text-left rounded-xl border overflow-hidden flex flex-col cursor-pointer pg-btn-tactile"
                      style={{
                        backgroundColor: selected
                          ? 'color-mix(in srgb, var(--pg-accent) 14%, var(--pg-bg))'
                          : 'var(--pg-bg)',
                        borderColor: selected ? 'var(--pg-accent)' : 'var(--pg-border)',
                        boxShadow: selected
                          ? '0 0 0 1px var(--pg-accent)'
                          : 'inset 0 1px 0 rgba(255,255,255,0.04)',
                      }}
                      data-testid={`chassis-card-${bp.id}`}
                    >
                      <div className="h-1.5 w-full" style={{ backgroundColor: bpAccent }} />
                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-sans text-sm font-bold leading-tight">
                              {bp.title}
                            </span>
                            {selected && (
                              <span
                                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase">
                            <span
                              className="px-1.5 py-0.5 rounded border"
                              style={{
                                borderColor: 'var(--pg-border)',
                                color: bpAccent,
                              }}
                            >
                              {bp.scopeMode.replace('_', ' ')}
                            </span>
                            <span style={{ color: 'var(--pg-text-muted)' }}>
                              {bp.currencySymbol ?? '¢'} · {bp.nodeTemplates.length} districts
                            </span>
                          </div>
                          <p
                            className="text-[11px] leading-snug"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            {bp.tagline}
                          </p>
                        </div>

                        {bp.trackers && bp.trackers.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {bp.trackers.map((t) => (
                              <span
                                key={t.id}
                                className="px-1.5 py-0.5 rounded text-[10px] font-mono border"
                                style={{
                                  borderColor: 'var(--pg-border)',
                                  backgroundColor: 'var(--pg-surface)',
                                  color: 'var(--pg-text)',
                                }}
                              >
                                {t.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4" data-testid="custom-world-step-2-panel">
              {/* Custom Title */}
              <div className="space-y-1.5">
                <label
                  htmlFor="custom-world-title"
                  className="text-[11px] font-mono uppercase tracking-wider block"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Custom World Title
                </label>
                <input
                  id="custom-world-title"
                  type="text"
                  maxLength={64}
                  value={config.customTitle}
                  onChange={(e) => setConfig((prev) => ({ ...prev, customTitle: e.target.value }))}
                  placeholder={`${baseBlueprint.title} · Remix`}
                  className="w-full rounded-xl border px-3.5 py-2.5 text-sm font-sans font-semibold focus:outline-none"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text)',
                  }}
                  data-testid="custom-world-title-input"
                />
              </div>

              {/* Pacing + Clock Speed + Permadeath */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className="rounded-xl border p-3 space-y-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Pacing Mode
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['CHRONICLE', 'PRESSURE_COOKER'] as const).map((mode) => {
                      const active = config.scopeMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.05);
                            setConfig((prev) => ({ ...prev, scopeMode: mode }));
                          }}
                          className="py-2 px-1.5 rounded-lg border text-[10px] font-mono font-bold cursor-pointer pg-btn-tactile"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                            color: active ? '#0b0e13' : 'var(--pg-text)',
                          }}
                        >
                          {mode === 'CHRONICLE' ? 'CHRONICLE' : 'COOKER'}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  className="rounded-xl border p-3 space-y-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Clock Speed
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['SLOW', 'NORMAL', 'FAST'] as const).map((spd) => {
                      const active = config.clockSpeed === spd;
                      return (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.05);
                            setConfig((prev) => ({ ...prev, clockSpeed: spd }));
                          }}
                          className="py-2 px-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer pg-btn-tactile"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                            color: active ? '#0b0e13' : 'var(--pg-text)',
                          }}
                        >
                          {spd}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  className="rounded-xl border p-3 space-y-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Permadeath Legacy
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick(1.05);
                      setConfig((prev) => ({ ...prev, permadeathLegacy: !prev.permadeathLegacy }));
                    }}
                    className="w-full py-2 px-2.5 rounded-lg border text-[11px] font-mono font-bold flex items-center justify-between cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: config.permadeathLegacy
                        ? 'color-mix(in srgb, var(--pg-accent) 18%, var(--pg-surface))'
                        : 'var(--pg-surface)',
                      borderColor: config.permadeathLegacy ? 'var(--pg-accent)' : 'var(--pg-border)',
                    }}
                  >
                    <span>{config.permadeathLegacy ? 'TRUE LEGACY' : 'FORGIVING'}</span>
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{
                        backgroundColor: config.permadeathLegacy ? 'var(--pg-accent)' : '#64748b',
                      }}
                    />
                  </button>
                </div>
              </div>

              {/* Cross-Genre Item & Ability Pool Mixing */}
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-sans text-sm font-bold">
                      <Layers className="w-4 h-4" style={{ color: accentColor }} />
                      <span>Cross-Genre Gear &amp; Ability Pools</span>
                    </div>
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                      Mix eras freely (e.g. add Arcane grimoires to Modern Crime or Sci-Fi tech to
                      Steampunk).
                    </p>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-lg border font-mono text-xs font-bold shrink-0"
                    style={{
                      borderColor: 'var(--pg-accent)',
                      backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                      color: 'var(--pg-accent)',
                    }}
                    data-testid="active-item-pool-count"
                  >
                    {activeItems.length} Active Items
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SELECTABLE_ERA_POOLS.map((pool) => {
                    const active = config.enabledEraPools.includes(pool.id);
                    return (
                      <button
                        key={pool.id}
                        type="button"
                        onClick={() => handleToggleEraPool(pool.id)}
                        className="text-left rounded-xl border p-2.5 space-y-0.5 cursor-pointer pg-btn-tactile"
                        style={{
                          backgroundColor: active
                            ? 'color-mix(in srgb, var(--pg-accent) 14%, var(--pg-surface))'
                            : 'var(--pg-surface)',
                          borderColor: active ? pool.accent : 'var(--pg-border)',
                        }}
                        data-testid={`era-pool-toggle-${pool.id}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className="font-mono text-xs font-bold uppercase"
                            style={{ color: active ? pool.accent : 'var(--pg-text)' }}
                          >
                            {pool.label}
                          </span>
                          {active && <Check className="w-3.5 h-3.5" style={{ color: pool.accent }} />}
                        </div>
                        <div
                          className="text-[10px] leading-snug"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          {pool.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Sample Unlocked Gear Preview */}
                <div className="pt-1 border-t" style={{ borderColor: 'var(--pg-border)' }}>
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider mb-1.5"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Sample Unlocked Registry Items
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeItems.slice(0, 7).map((item) => (
                      <span
                        key={item.id}
                        className="px-2 py-0.5 rounded-md border text-[10px] font-mono"
                        style={{
                          borderColor: 'var(--pg-border)',
                          backgroundColor: 'var(--pg-surface)',
                          color: 'var(--pg-text)',
                        }}
                      >
                        {item.name}
                      </span>
                    ))}
                    {activeItems.length > 7 && (
                      <span
                        className="px-2 py-0.5 text-[10px] font-mono"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        +{activeItems.length - 7} more
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3.5" data-testid="custom-world-step-3-panel">
              {/* Collapsible Rename Factions */}
              <div
                className="rounded-xl border overflow-hidden"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <button
                  type="button"
                  onClick={() => setFactionsOpen((v) => !v)}
                  className="w-full px-3.5 py-3 flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <div className="font-sans text-xs font-bold">
                      Rename Factions ({baseBlueprint.factionTemplates.length})
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                      Optional — leave blank to keep chassis names
                    </div>
                  </div>
                  {factionsOpen ? (
                    <ChevronUp className="w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0" />
                  )}
                </button>
                {factionsOpen && (
                  <div
                    className="px-3.5 pb-3.5 pt-2 border-t grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                    style={{ borderColor: 'var(--pg-border)' }}
                  >
                    {baseBlueprint.factionTemplates.map((ft) => (
                      <div key={ft.id} className="space-y-1">
                        <label
                          className="text-[10px] font-mono block truncate"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          {ft.name}
                        </label>
                        <input
                          type="text"
                          maxLength={48}
                          value={config.renamedFactions?.[ft.id] ?? ''}
                          onChange={(e) => handleRenameFaction(ft.id, e.target.value)}
                          placeholder={ft.name}
                          className="w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Collapsible Rename Districts / Nodes */}
              <div
                className="rounded-xl border overflow-hidden"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <button
                  type="button"
                  onClick={() => setNodesOpen((v) => !v)}
                  className="w-full px-3.5 py-3 flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <div className="font-sans text-xs font-bold">
                      Rename Districts &amp; Nodes ({baseBlueprint.nodeTemplates.length})
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                      Customize map landmarks across the atlas
                    </div>
                  </div>
                  {nodesOpen ? (
                    <ChevronUp className="w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0" />
                  )}
                </button>
                {nodesOpen && (
                  <div
                    className="px-3.5 pb-3.5 pt-2 border-t grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                    style={{ borderColor: 'var(--pg-border)' }}
                  >
                    {baseBlueprint.nodeTemplates.map((nt) => (
                      <div key={nt.id} className="space-y-1">
                        <label
                          className="text-[10px] font-mono block truncate"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          {nt.name} ({nt.zone})
                        </label>
                        <input
                          type="text"
                          maxLength={48}
                          value={config.renamedNodes?.[nt.id] ?? ''}
                          onChange={(e) => handleRenameNode(nt.id, e.target.value)}
                          placeholder={nt.name}
                          className="w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pin Custom NPCs (0-5) */}
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-sans text-xs font-bold">
                    <UserPlus className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                    <span>Pin Custom NPCs into the Cast</span>
                  </div>
                  <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                    {pinnedList.length}/5 Pinned
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    maxLength={40}
                    value={npcName}
                    onChange={(e) => setNpcName(e.target.value)}
                    placeholder="NPC Name (e.g. Detective Vance)"
                    className="sm:col-span-4 rounded-lg border px-2.5 py-2 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid="pin-npc-name-input"
                  />
                  <input
                    type="text"
                    maxLength={40}
                    value={npcRole}
                    onChange={(e) => setNpcRole(e.target.value)}
                    placeholder="Role (e.g. Fixer)"
                    className="sm:col-span-3 rounded-lg border px-2.5 py-2 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid="pin-npc-role-input"
                  />
                  <select
                    value={npcFactionIndex}
                    onChange={(e) => setNpcFactionIndex(Number(e.target.value))}
                    className="sm:col-span-3 rounded-lg border px-2 py-2 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    aria-label="Pinned NPC Faction"
                  >
                    {baseBlueprint.factionTemplates.map((ft, idx) => (
                      <option key={ft.id} value={idx}>
                        {config.renamedFactions?.[ft.id] || ft.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!npcName.trim() || pinnedList.length >= 5}
                    onClick={handleAddPinnedNpc}
                    className="sm:col-span-2 py-2 px-3 rounded-lg font-mono text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed pg-btn-tactile"
                    style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                    data-testid="pin-npc-add-btn"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Pin</span>
                  </button>
                </div>

                {pinnedList.length > 0 && (
                  <div className="space-y-1.5">
                    {pinnedList.map((npc, idx) => {
                      const fTemplate =
                        baseBlueprint.factionTemplates[npc.factionIndex] ??
                        baseBlueprint.factionTemplates[0];
                      const fName = fTemplate
                        ? config.renamedFactions?.[fTemplate.id] || fTemplate.name
                        : 'Independent';
                      return (
                        <div
                          key={`${npc.name}-${idx}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                          data-testid={`pinned-npc-row-${idx}`}
                        >
                          <div className="min-w-0">
                            <span className="font-bold">{npc.name}</span>
                            <span
                              className="mx-1.5 font-mono text-[10px]"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              · {npc.role} · {fName}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemovePinnedNpc(idx)}
                            className="p-1 rounded text-rose-300 hover:bg-rose-500/15 cursor-pointer shrink-0"
                            aria-label={`Remove ${npc.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Offline Export / Import .grimoire.json */}
              <div
                className="rounded-xl border p-3.5 space-y-2.5"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-sans text-xs font-bold">
                    Offline Share (<code className="font-mono text-[11px]">.grimoire.json</code>)
                  </div>
                  <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                    100% Local · No Cloud Needed
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="py-2 px-2.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid="export-grimoire-json-btn"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyJson()}
                    className="py-2 px-2.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid="copy-grimoire-json-btn"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>Copy JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-2 px-2.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import File</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPasteOpen((v) => !v)}
                    className="py-2 px-2.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: pasteOpen
                        ? 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))'
                        : 'var(--pg-surface)',
                      borderColor: pasteOpen ? 'var(--pg-accent)' : 'var(--pg-border)',
                    }}
                  >
                    <span>Paste JSON</span>
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.grimoire.json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />

                {pasteOpen && (
                  <div className="space-y-2 pt-1">
                    <textarea
                      rows={4}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder='Paste a CustomWorldConfig JSON snippet here...'
                      className="w-full rounded-lg border p-2.5 text-[11px] font-mono focus:outline-none"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-border)',
                      }}
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => applyRawJsonText(pasteText)}
                        disabled={!pasteText.trim()}
                        className="px-3.5 py-1.5 rounded-lg font-mono text-xs font-bold cursor-pointer disabled:opacity-40 pg-btn-tactile"
                        style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                      >
                        Apply Blueprint JSON
                      </button>
                    </div>
                  </div>
                )}

                {shareFeedback && (
                  <div
                    className={`text-[11px] font-mono px-2.5 py-1.5 rounded-lg border ${
                      shareFeedback.kind === 'ok'
                        ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
                        : 'text-rose-300 border-rose-500/40 bg-rose-500/10'
                    }`}
                  >
                    {shareFeedback.msg}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Thumb-Zone Navigation */}
        <div
          className="px-4 sm:px-5 py-3 border-t flex items-center justify-between gap-2.5 shrink-0"
          style={{
            borderColor: 'var(--pg-border)',
            backgroundColor: 'color-mix(in srgb, var(--pg-bg) 70%, var(--pg-surface))',
          }}
        >
          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.98);
              if (step === 1) {
                onClose();
              } else {
                setStep((prev) => (prev === 3 ? 2 : 1));
              }
            }}
            className="min-h-[44px] px-4 rounded-xl border font-sans text-xs font-semibold flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{step === 1 ? 'Cancel' : 'Back'}</span>
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                sfx.playClick(1.06);
                setStep((prev) => (prev === 1 ? 2 : 3));
              }}
              className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[180px] px-5 rounded-xl font-sans text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
              data-testid="custom-world-next-btn"
            >
              <span>{step === 1 ? 'Next: Rules & Gear' : 'Next: Atlas & Share'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConfirmWorld}
              className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[220px] px-5 rounded-xl font-sans text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
              style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
              data-testid="custom-world-confirm-btn"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>Lock Custom World &amp; Continue</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
