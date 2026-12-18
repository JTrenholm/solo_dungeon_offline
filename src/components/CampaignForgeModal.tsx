import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Dices,
  Edit3,
  Plus,
  Shuffle,
  Sparkles,
  User,
  Wand2,
  X,
} from 'lucide-react';
import type { ArchetypeId, CustomWorldConfig, WorldCartridge } from '../sim/types';
import { V4_WORLD_BLUEPRINTS, compileCustomWorldBlueprint } from '../sim/worldBlueprints';
import {
  BASE_ARCHETYPES,
  MADLIB_AMBITIONS,
  MADLIB_BURDENS,
  MADLIB_CATALYSTS,
  MADLIB_ORIGINS,
  STARTING_FLAWS,
  composeMadLibBackstory,
  getSkinnedArchetype,
  rollCustomStats,
  type BaseArchetypeId,
} from '../sim/archetypes';
import { getItemDefById, getItemsForWorld } from '../sim/itemRegistry';
import { generateUniqueName, resolveNameEraStyle } from '../sim/nameMaker';
import { createSeededRng } from '../sim/rng';
import type { CreateV3CampaignParams, V3Skills } from '../sim/v3Campaign';
import { sfx } from '../audio/sfx';
import { CustomWorldBuilderModal } from './CustomWorldBuilderModal';

export interface CampaignForgeModalProps {
  open: boolean;
  initialSlot: 1 | 2 | 3;
  occupiedSlots: Record<1 | 2 | 3, string | null>;
  onClose: () => void;
  onLaunch: (params: CreateV3CampaignParams) => void;
}

const BASE_ARCHETYPE_ORDER: BaseArchetypeId[] = [
  'phantom',
  'enforcer',
  'broker',
  'specialist',
  'wildcard',
];

const SKILL_KEYS: Array<{ key: keyof V3Skills; short: string; label: string }> = [
  { key: 'force', short: 'FOR', label: 'Force' },
  { key: 'stealth', short: 'STL', label: 'Stealth' },
  { key: 'tech', short: 'TCH', label: 'Tech' },
  { key: 'social', short: 'SOC', label: 'Social' },
  { key: 'wits', short: 'WIT', label: 'Wits' },
];

const PRIMARY_PERK_OPTIONS = BASE_ARCHETYPE_ORDER.map((id) => BASE_ARCHETYPES[id].primaryPerk);
const SECONDARY_EDGE_OPTIONS = BASE_ARCHETYPE_ORDER.map((id) => BASE_ARCHETYPES[id].secondaryEdge);

function getBlueprintAccent(bp: WorldCartridge): string {
  return bp.trackers?.[0]?.accent ?? '#d4a359';
}

function generateEraCharacterName(bp: WorldCartridge, salt: number): string {
  const style = resolveNameEraStyle(bp.id, bp.eraPools);
  const rng = createSeededRng(`forge-name-${bp.id}-${Date.now()}-${salt}`);
  return generateUniqueName(rng, style, new Set(), new Set(), 0).fullName;
}

function generateEraAlias(bp: WorldCartridge, salt: number): string {
  const style = resolveNameEraStyle(bp.id, bp.eraPools);
  const rng = createSeededRng(`forge-alias-${bp.id}-${Date.now()}-${salt}`);
  const result = generateUniqueName(rng, style, new Set(), new Set(), 1);
  return (result.epithet ?? 'Ghost').replace(/^["']|["']$/g, '');
}

export const CampaignForgeModal: React.FC<CampaignForgeModalProps> = ({
  open,
  initialSlot,
  occupiedSlots,
  onClose,
  onLaunch,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: World & Slot
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<string>(V4_WORLD_BLUEPRINTS[0].id);
  const [customWorldConfig, setCustomWorldConfig] = useState<CustomWorldConfig | null>(null);
  const [customBuilderOpen, setCustomBuilderOpen] = useState(false);
  const [slotId, setSlotId] = useState<1 | 2 | 3>(initialSlot);
  const [seedInput, setSeedInput] = useState('');

  // Step 2: Archetype & Custom Builder
  const [archetypeId, setArchetypeId] = useState<ArchetypeId>('phantom');
  const [primaryPerkId, setPrimaryPerkId] = useState<string>(PRIMARY_PERK_OPTIONS[0].id);
  const [secondaryEdgeId, setSecondaryEdgeId] = useState<string>(SECONDARY_EDGE_OPTIONS[1].id);
  const [flawId, setFlawId] = useState<string>('');
  const [customSkills, setCustomSkills] = useState<V3Skills>(() =>
    rollCustomStats(createSeededRng(`init-custom-${Date.now()}`))
  );
  const [rerollsLeft, setRerollsLeft] = useState<number>(2);
  const [hasRolledOnce, setHasRolledOnce] = useState<boolean>(false);
  const [rollPulseKey, setRollPulseKey] = useState<number>(0);
  const [swapSourceSkill, setSwapSourceSkill] = useState<keyof V3Skills | null>(null);

  // Step 3: Identity & 4-Slot Mad-Lib Backstory
  const [playerName, setPlayerName] = useState<string>('');
  const [nameManuallyEdited, setNameManuallyEdited] = useState<boolean>(false);
  const [alias, setAlias] = useState<string>('');
  const [originId, setOriginId] = useState<string>(MADLIB_ORIGINS[0].id);
  const [catalystId, setCatalystId] = useState<string>(MADLIB_CATALYSTS[0].id);
  const [ambitionId, setAmbitionId] = useState<string>(MADLIB_AMBITIONS[0].id);
  const [burdenId, setBurdenId] = useState<string>(MADLIB_BURDENS[0].id);

  const rollSaltRef = useRef(1);

  const activeBlueprint = useMemo<WorldCartridge>(() => {
    if (customWorldConfig) {
      return compileCustomWorldBlueprint(customWorldConfig);
    }
    return (
      V4_WORLD_BLUEPRINTS.find((bp) => bp.id === selectedBlueprintId) ?? V4_WORLD_BLUEPRINTS[0]
    );
  }, [customWorldConfig, selectedBlueprintId]);

  // Reset wizard cleanly whenever modal opens
  useEffect(() => {
    if (!open) return;
    const defaultBp = V4_WORLD_BLUEPRINTS[0];
    setStep(1);
    setSelectedBlueprintId(defaultBp.id);
    setCustomWorldConfig(null);
    setCustomBuilderOpen(false);
    setSlotId(initialSlot);
    setSeedInput('');
    setArchetypeId('phantom');
    setPrimaryPerkId(PRIMARY_PERK_OPTIONS[0].id);
    setSecondaryEdgeId(SECONDARY_EDGE_OPTIONS[1].id);
    setFlawId('');
    rollSaltRef.current += 1;
    setCustomSkills(rollCustomStats(createSeededRng(`forge-open-${Date.now()}-${rollSaltRef.current}`)));
    setRerollsLeft(2);
    setHasRolledOnce(false);
    setSwapSourceSkill(null);
    setNameManuallyEdited(false);
    setPlayerName(generateEraCharacterName(defaultBp, rollSaltRef.current));
    setAlias('');
    setOriginId(MADLIB_ORIGINS[0].id);
    setCatalystId(MADLIB_CATALYSTS[0].id);
    setAmbitionId(MADLIB_AMBITIONS[0].id);
    setBurdenId(MADLIB_BURDENS[0].id);
  }, [open, initialSlot]);

  // Keep auto-generated character name matched to chosen world era until user types their own
  useEffect(() => {
    if (!open || nameManuallyEdited) return;
    rollSaltRef.current += 1;
    setPlayerName(generateEraCharacterName(activeBlueprint, rollSaltRef.current));
  }, [activeBlueprint.id, open, nameManuallyEdited]);

  const activeOrigin = useMemo(
    () => MADLIB_ORIGINS.find((o) => o.id === originId) ?? MADLIB_ORIGINS[0],
    [originId]
  );
  const activeCatalyst = useMemo(
    () => MADLIB_CATALYSTS.find((c) => c.id === catalystId) ?? MADLIB_CATALYSTS[0],
    [catalystId]
  );
  const activeAmbition = useMemo(
    () => MADLIB_AMBITIONS.find((a) => a.id === ambitionId) ?? MADLIB_AMBITIONS[0],
    [ambitionId]
  );
  const activeBurden = useMemo(
    () => MADLIB_BURDENS.find((b) => b.id === burdenId) ?? MADLIB_BURDENS[0],
    [burdenId]
  );

  const customWorldItemCount = useMemo(() => {
    if (!customWorldConfig) return 0;
    return getItemsForWorld(
      customWorldConfig.enabledEraPools,
      customWorldConfig.baseBlueprintId
    ).length;
  }, [customWorldConfig]);

  if (!open) return null;

  const handleSelectCoreWorld = (bp: WorldCartridge) => {
    sfx.playClick(1.05);
    setCustomWorldConfig(null);
    setSelectedBlueprintId(bp.id);
  };

  const handleConfirmCustomWorld = (config: CustomWorldConfig) => {
    setCustomWorldConfig(config);
    setSelectedBlueprintId(config.baseBlueprintId);
    setCustomBuilderOpen(false);
    setStep(2);
  };

  const handleRollCustomStats = () => {
    if (rerollsLeft <= 0) return;
    sfx.playClick(1.12);
    rollSaltRef.current += 1;
    const rng = createSeededRng(
      `custom-roll-${activeBlueprint.id}-${Date.now()}-${rollSaltRef.current}`
    );
    setCustomSkills(rollCustomStats(rng));
    setRerollsLeft((prev) => Math.max(0, prev - 1));
    setHasRolledOnce(true);
    setSwapSourceSkill(null);
    setRollPulseKey((k) => k + 1);
  };

  const handleTapStatForSwap = (key: keyof V3Skills) => {
    if (swapSourceSkill === null) {
      sfx.playClick(1.04);
      setSwapSourceSkill(key);
      return;
    }
    if (swapSourceSkill === key) {
      sfx.playClick(0.95);
      setSwapSourceSkill(null);
      return;
    }
    sfx.playChime();
    setCustomSkills((prev) => ({
      ...prev,
      [swapSourceSkill]: prev[key],
      [key]: prev[swapSourceSkill],
    }));
    setSwapSourceSkill(null);
    setRollPulseKey((k) => k + 1);
  };

  const handleRandomizeName = () => {
    sfx.playClick(1.08);
    rollSaltRef.current += 1;
    setPlayerName(generateEraCharacterName(activeBlueprint, rollSaltRef.current));
    setNameManuallyEdited(false);
  };

  const handleRandomizeAlias = () => {
    sfx.playClick(1.08);
    rollSaltRef.current += 1;
    setAlias(generateEraAlias(activeBlueprint, rollSaltRef.current));
  };

  const handleLaunch = () => {
    const cleanName =
      playerName.trim() || generateEraCharacterName(activeBlueprint, rollSaltRef.current + 1);
    const cleanAlias = alias.trim() || undefined;
    const backstory = composeMadLibBackstory(originId, catalystId, ambitionId, burdenId);
    const legacyArchetype =
      archetypeId === 'custom'
        ? 'Infiltrator'
        : BASE_ARCHETYPES[archetypeId].legacyArchetype;

    const params: CreateV3CampaignParams = {
      slotId,
      cartridgeId: activeBlueprint.id,
      playerName: cleanName,
      archetype: legacyArchetype,
      seed: seedInput.trim() || undefined,
      archetypeId,
      customSkills: archetypeId === 'custom' ? { ...customSkills } : undefined,
      customPerks: archetypeId === 'custom' ? [primaryPerkId, secondaryEdgeId] : undefined,
      flawId: archetypeId === 'custom' && flawId ? flawId : undefined,
      alias: cleanAlias,
      backstory,
      customWorldConfig: customWorldConfig ?? undefined,
    };

    onLaunch(params);
  };

  const activeArchetypeLabel =
    archetypeId === 'custom'
      ? 'Custom · Mix & Match'
      : getSkinnedArchetype(archetypeId, activeBlueprint).title;

  const statTotal =
    customSkills.force +
    customSkills.stealth +
    customSkills.tech +
    customSkills.social +
    customSkills.wits;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/80"
        data-testid="v3-launch-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Campaign Forge"
      >
        <div
          className="w-full sm:max-w-2xl h-[94dvh] sm:h-auto sm:max-h-[90vh] rounded-t-2xl sm:rounded-2xl border flex flex-col overflow-hidden pg-surface-card pg-animate-card-pop"
          style={{
            backgroundColor: 'var(--pg-surface)',
            borderColor: 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))',
            color: 'var(--pg-text)',
          }}
        >
          {/* Sticky Header + 3-Step Indicator */}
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
                  className="text-[10px] font-mono uppercase tracking-widest"
                  style={{ color: 'var(--pg-accent)' }}
                >
                  50-Tick Living World · Character Forge
                </div>
                <h2 className="font-sans text-base sm:text-lg font-bold tracking-tight truncate">
                  New Campaign
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-xl border flex items-center justify-center cursor-pointer pg-btn-tactile shrink-0"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                aria-label="Close Campaign Forge"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { n: 1, label: '1. World' },
                  { n: 2, label: '2. Archetype' },
                  { n: 3, label: '3. Identity' },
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
                    className="py-2 px-1.5 sm:px-2 rounded-lg border text-[10px] sm:text-[11px] font-mono font-semibold flex items-center justify-center gap-1 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: active
                        ? 'var(--pg-accent)'
                        : completed
                          ? 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-bg))'
                          : 'var(--pg-bg)',
                      borderColor: active || completed ? 'var(--pg-accent)' : 'var(--pg-border)',
                      color: active ? '#0b0e13' : 'var(--pg-text)',
                    }}
                    data-testid={`forge-step-${s.n}`}
                  >
                    {completed && <Check className="w-3 h-3 shrink-0" />}
                    <span className="truncate">{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
            {/* STEP 1: WORLD PICKER */}
            {step === 1 && (
              <div className="space-y-4" data-testid="forge-step-1-panel">
                {/* Active Custom World Summary Card (when locked in) */}
                {customWorldConfig && (
                  <div
                    className="rounded-xl border p-3.5 space-y-2.5 pg-animate-card-pop"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--pg-accent) 14%, var(--pg-bg))',
                      borderColor: 'var(--pg-accent)',
                    }}
                    data-testid="active-custom-world-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider font-bold"
                          style={{ color: 'var(--pg-accent)' }}
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Custom Blueprint Active</span>
                        </div>
                        <div className="font-sans text-sm font-bold truncate mt-0.5">
                          {customWorldConfig.customTitle}
                        </div>
                        <div
                          className="text-[11px] font-mono mt-0.5"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Chassis:{' '}
                          {V4_WORLD_BLUEPRINTS.find(
                            (b) => b.id === customWorldConfig.baseBlueprintId
                          )?.title ?? customWorldConfig.baseBlueprintId}{' '}
                          · {customWorldItemCount} items ·{' '}
                          {customWorldConfig.pinnedNpcs?.length ?? 0} pinned NPCs
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          sfx.playClick(1.05);
                          setCustomBuilderOpen(true);
                        }}
                        className="px-3 py-1.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center gap-1 cursor-pointer shrink-0 pg-btn-tactile"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-accent)',
                        }}
                        data-testid="edit-custom-world-btn"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {customWorldConfig.enabledEraPools.map((pool) => (
                        <span
                          key={pool}
                          className="px-2 py-0.5 rounded text-[10px] font-mono uppercase border"
                          style={{
                            borderColor: 'var(--pg-accent)',
                            backgroundColor: 'var(--pg-surface)',
                          }}
                        >
                          {pool}
                        </span>
                      ))}
                      <span
                        className="px-2 py-0.5 rounded text-[10px] font-mono uppercase border"
                        style={{
                          borderColor: 'var(--pg-border)',
                          backgroundColor: 'var(--pg-surface)',
                          color: 'var(--pg-text-muted)',
                        }}
                      >
                        {customWorldConfig.clockSpeed} Clocks
                      </span>
                    </div>
                  </div>
                )}

                {/* 7 Core Living Worlds + 8th Create Your Own World Card */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {V4_WORLD_BLUEPRINTS.map((bp) => {
                    const selected = !customWorldConfig && selectedBlueprintId === bp.id;
                    const bpAccent = getBlueprintAccent(bp);
                    return (
                      <button
                        key={bp.id}
                        type="button"
                        onClick={() => handleSelectCoreWorld(bp)}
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
                        data-testid={`world-card-${bp.id}`}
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
                                style={{ borderColor: 'var(--pg-border)', color: bpAccent }}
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

                  {/* 8th Standout Card: Create Your Own World */}
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick(1.08);
                      setCustomBuilderOpen(true);
                    }}
                    className="text-left rounded-xl border border-dashed p-3.5 flex flex-col justify-between gap-2 cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--pg-accent) 8%, var(--pg-bg))',
                      borderColor: 'var(--pg-accent)',
                    }}
                    data-testid="open-custom-world-builder-btn"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="w-8 h-8 rounded-lg flex items-center justify-center"
                          style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                        >
                          <Plus className="w-4 h-4 stroke-[2.5]" />
                        </span>
                        <span
                          className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border"
                          style={{ borderColor: 'var(--pg-accent)', color: 'var(--pg-accent)' }}
                        >
                          Blueprint Modder
                        </span>
                      </div>
                      <div className="font-sans text-sm font-bold pt-1">
                        Create Your Own World
                      </div>
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Remix any chassis, cross-breed era gear pools, rename districts, pin custom
                        NPCs, and share offline{' '}
                        <code className="font-mono text-[10px]">.grimoire.json</code> blueprints.
                      </p>
                    </div>
                    <div
                      className="text-[11px] font-mono font-bold flex items-center gap-1"
                      style={{ color: 'var(--pg-accent)' }}
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>{customWorldConfig ? 'Edit Custom Blueprint' : 'Open World Forge'}</span>
                    </div>
                  </button>
                </div>

                {/* Save Slot & Optional Seed */}
                <div
                  className="rounded-xl border p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div className="space-y-1.5">
                    <label
                      className="text-[10px] font-mono uppercase tracking-wider block"
                      style={{ color: 'var(--pg-text-muted)' }}
                    >
                      Save Slot (IndexedDB)
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([1, 2, 3] as const).map((s) => {
                        const occupied = occupiedSlots[s];
                        const active = slotId === s;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              sfx.playClick(1.04);
                              setSlotId(s);
                            }}
                            className="py-2 px-1.5 rounded-lg border text-center cursor-pointer pg-btn-tactile"
                            style={{
                              backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                              borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                              color: active ? '#0b0e13' : 'var(--pg-text)',
                            }}
                            data-testid={`forge-slot-${s}`}
                          >
                            <div className="font-mono text-xs font-bold">#{s}</div>
                            <div className="text-[9px] font-mono truncate opacity-80">
                              {occupied ? 'Overwrite' : 'Empty'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {occupiedSlots[slotId] && (
                      <div className="text-[10px] font-mono text-amber-300 truncate">
                        Replaces: {occupiedSlots[slotId]}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="forge-seed-input"
                      className="text-[10px] font-mono uppercase tracking-wider block"
                      style={{ color: 'var(--pg-text-muted)' }}
                    >
                      World Seed (Optional)
                    </label>
                    <input
                      id="forge-seed-input"
                      type="text"
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value)}
                      placeholder="Random if blank"
                      className="w-full rounded-lg border px-3 py-2 text-xs font-mono focus:outline-none"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-border)',
                      }}
                    />
                    <div className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                      Same seed = identical 50-tick history
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: ARCHETYPE & CUSTOM MIX-AND-MATCH */}
            {step === 2 && (
              <div className="space-y-4" data-testid="forge-step-2-panel">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-sans text-sm font-bold">
                      Choose Your Role in {activeBlueprint.title}
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                      Each base class adapts its title, perk, and starting gear to this world.
                    </p>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-md border text-[10px] font-mono"
                    style={{
                      borderColor: 'var(--pg-border)',
                      backgroundColor: 'var(--pg-bg)',
                      color: getBlueprintAccent(activeBlueprint),
                    }}
                  >
                    {activeBlueprint.currencySymbol ?? '¢'} Currency
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {BASE_ARCHETYPE_ORDER.map((id) => {
                    const skinned = getSkinnedArchetype(id, activeBlueprint);
                    const starterItem = getItemDefById(skinned.starterItemId);
                    const selected = archetypeId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          sfx.playClick(1.05);
                          setArchetypeId(id);
                        }}
                        className="text-left rounded-xl border p-3 space-y-2 flex flex-col justify-between cursor-pointer pg-btn-tactile"
                        style={{
                          backgroundColor: selected
                            ? 'color-mix(in srgb, var(--pg-accent) 14%, var(--pg-bg))'
                            : 'var(--pg-bg)',
                          borderColor: selected ? 'var(--pg-accent)' : 'var(--pg-border)',
                          boxShadow: selected ? '0 0 0 1px var(--pg-accent)' : undefined,
                        }}
                        data-testid={`archetype-card-${id}`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-sans text-sm font-bold">{skinned.title}</span>
                            {selected && (
                              <span
                                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <p
                            className="text-[11px] leading-snug"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            {skinned.subtitle}
                          </p>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border"
                              style={{
                                borderColor: 'var(--pg-accent)',
                                color: 'var(--pg-accent)',
                                backgroundColor: 'var(--pg-surface)',
                              }}
                            >
                              {skinned.def.primaryPerk.name}
                            </span>
                            {starterItem && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-mono border"
                                style={{
                                  borderColor: 'var(--pg-border)',
                                  backgroundColor: 'var(--pg-surface)',
                                  color: 'var(--pg-text-muted)',
                                }}
                              >
                                Gear: {starterItem.name}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Compact 5-Stat Strip */}
                        <div className="grid grid-cols-5 gap-1 pt-1">
                          {SKILL_KEYS.map((sk) => {
                            const val = skinned.def.baseSkills[sk.key];
                            const strong = val >= 65;
                            return (
                              <div
                                key={sk.key}
                                className="rounded-md border py-1 text-center"
                                style={{
                                  backgroundColor: 'var(--pg-surface)',
                                  borderColor: strong ? 'var(--pg-accent)' : 'var(--pg-border)',
                                }}
                              >
                                <div
                                  className="text-[9px] font-mono"
                                  style={{ color: 'var(--pg-text-muted)' }}
                                >
                                  {sk.short}
                                </div>
                                <div
                                  className="text-[11px] font-mono font-bold"
                                  style={{ color: strong ? 'var(--pg-accent)' : 'var(--pg-text)' }}
                                >
                                  {val}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </button>
                    );
                  })}

                  {/* 6th Tactile Card: Custom · Mix & Match */}
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick(1.08);
                      setArchetypeId('custom');
                    }}
                    className="text-left rounded-xl border border-dashed p-3 space-y-2 flex flex-col justify-between cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor:
                        archetypeId === 'custom'
                          ? 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-bg))'
                          : 'color-mix(in srgb, var(--pg-accent) 6%, var(--pg-bg))',
                      borderColor: 'var(--pg-accent)',
                      boxShadow: archetypeId === 'custom' ? '0 0 0 1px var(--pg-accent)' : undefined,
                    }}
                    data-testid="archetype-card-custom"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans text-sm font-bold flex items-center gap-1.5">
                          <Dices className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                          <span>Custom · Mix &amp; Match</span>
                        </span>
                        {archetypeId === 'custom' && (
                          <span
                            className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                            style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Roll your own balanced stat spread, swap any two stats with 1 tap, and pair
                        any Primary Perk, Secondary Edge, and Starting Flaw.
                      </p>
                    </div>
                    <div
                      className="text-[11px] font-mono font-bold"
                      style={{ color: 'var(--pg-accent)' }}
                    >
                      {archetypeId === 'custom' ? 'Customizing Below ↓' : 'Tap to Customize'}
                    </div>
                  </button>
                </div>

                {/* Inline Custom Mix & Match Builder Drawer */}
                {archetypeId === 'custom' && (
                  <div
                    className="rounded-xl border p-4 space-y-4 pg-animate-card-pop"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-accent)',
                    }}
                    data-testid="custom-archetype-drawer"
                  >
                    {/* Tactile Stat Roller + 1-Tap Swap */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-sans text-xs font-bold flex items-center gap-1.5">
                            <Dices className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                            <span>Stat Spread ({statTotal} pts)</span>
                          </div>
                          <div
                            className="text-[10px] font-mono flex items-center gap-1"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            <span>
                              {swapSourceSkill
                                ? `Tap another stat to swap with ${swapSourceSkill.toUpperCase()}`
                                : 'Tap any 2 stats to swap values'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={rerollsLeft <= 0}
                          onClick={handleRollCustomStats}
                          className="min-h-[38px] px-3.5 rounded-lg font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed pg-btn-tactile"
                          style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                          data-testid="roll-custom-stats-btn"
                        >
                          <Dices className="w-3.5 h-3.5" />
                          <span>
                            {!hasRolledOnce
                              ? 'Roll Stats'
                              : rerollsLeft > 0
                                ? `Reroll (${rerollsLeft} left)`
                                : 'Rerolls Used (0 left)'}
                          </span>
                        </button>
                      </div>

                      <div
                        key={rollPulseKey}
                        className="grid grid-cols-5 gap-1.5 sm:gap-2 pg-animate-card-pop"
                      >
                        {SKILL_KEYS.map((sk) => {
                          const val = customSkills[sk.key];
                          const isSource = swapSourceSkill === sk.key;
                          const isSwapTarget = swapSourceSkill !== null && !isSource;
                          return (
                            <button
                              key={sk.key}
                              type="button"
                              onClick={() => handleTapStatForSwap(sk.key)}
                              className="rounded-xl border py-2.5 px-1 text-center cursor-pointer pg-btn-tactile"
                              style={{
                                backgroundColor: isSource
                                  ? 'color-mix(in srgb, var(--pg-accent) 24%, var(--pg-surface))'
                                  : 'var(--pg-surface)',
                                borderColor: isSource
                                  ? 'var(--pg-accent)'
                                  : isSwapTarget
                                    ? 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))'
                                    : 'var(--pg-border)',
                                boxShadow: isSource ? '0 0 0 1px var(--pg-accent)' : undefined,
                              }}
                              data-testid={`custom-stat-tile-${sk.key}`}
                            >
                              <div
                                className="text-[10px] font-mono font-semibold"
                                style={{ color: 'var(--pg-text-muted)' }}
                              >
                                {sk.short}
                              </div>
                              <div
                                className="text-base sm:text-lg font-mono font-bold mt-0.5"
                                style={{ color: isSource ? 'var(--pg-accent)' : 'var(--pg-text)' }}
                              >
                                {val}%
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Primary Perk + Secondary Edge */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="custom-primary-perk"
                          className="text-[10px] font-mono uppercase tracking-wider block"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Primary Perk
                        </label>
                        <select
                          id="custom-primary-perk"
                          value={primaryPerkId}
                          onChange={(e) => setPrimaryPerkId(e.target.value)}
                          className="w-full rounded-lg border px-3 py-2 text-xs font-sans font-semibold focus:outline-none"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                          data-testid="custom-primary-perk-select"
                        >
                          {PRIMARY_PERK_OPTIONS.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <p className="text-[11px] leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                          {PRIMARY_PERK_OPTIONS.find((p) => p.id === primaryPerkId)?.description}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="custom-secondary-edge"
                          className="text-[10px] font-mono uppercase tracking-wider block"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Secondary Edge
                        </label>
                        <select
                          id="custom-secondary-edge"
                          value={secondaryEdgeId}
                          onChange={(e) => setSecondaryEdgeId(e.target.value)}
                          className="w-full rounded-lg border px-3 py-2 text-xs font-sans font-semibold focus:outline-none"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                          data-testid="custom-secondary-edge-select"
                        >
                          {SECONDARY_EDGE_OPTIONS.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.name}
                            </option>
                          ))}
                        </select>
                        <p className="text-[11px] leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                          {SECONDARY_EDGE_OPTIONS.find((e) => e.id === secondaryEdgeId)?.description}
                        </p>
                      </div>
                    </div>

                    {/* Optional Starting Flaw */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="custom-starting-flaw"
                        className="text-[10px] font-mono uppercase tracking-wider block"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Optional Starting Flaw (Risk for Bonus Edge)
                      </label>
                      <select
                        id="custom-starting-flaw"
                        value={flawId}
                        onChange={(e) => setFlawId(e.target.value)}
                        className="w-full rounded-lg border px-3 py-2 text-xs font-sans font-semibold focus:outline-none"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                        }}
                        data-testid="custom-flaw-select"
                      >
                        <option value="">None — Balanced Start</option>
                        {STARTING_FLAWS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.penaltySummary} → {f.rewardSummary})
                          </option>
                        ))}
                      </select>
                      {flawId && (
                        <div className="flex flex-wrap gap-2 text-[10px] font-mono pt-0.5">
                          {(() => {
                            const f = STARTING_FLAWS.find((x) => x.id === flawId);
                            if (!f) return null;
                            return (
                              <>
                                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/35">
                                  Penalty: {f.penaltySummary}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                                  Reward: {f.rewardSummary}
                                </span>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* STEP 3: IDENTITY, ALIAS & 4-SLOT MAD-LIB BACKSTORY */}
            {step === 3 && (
              <div className="space-y-4" data-testid="forge-step-3-panel">
                {/* Character Name + Alias */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="forge-player-name"
                      className="text-[10px] font-mono uppercase tracking-wider flex items-center gap-1"
                      style={{ color: 'var(--pg-text-muted)' }}
                    >
                      <User className="w-3 h-3" />
                      <span>Character Name</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="forge-player-name"
                        type="text"
                        maxLength={48}
                        value={playerName}
                        onChange={(e) => {
                          setPlayerName(e.target.value);
                          setNameManuallyEdited(true);
                        }}
                        className="flex-1 min-w-0 rounded-xl border px-3 py-2.5 text-sm font-sans font-semibold focus:outline-none"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                        }}
                        data-testid="v3-name-input"
                      />
                      <button
                        type="button"
                        onClick={handleRandomizeName}
                        className="min-h-[42px] px-3 rounded-xl border font-mono text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 pg-btn-tactile"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                        }}
                        title="Randomize era-matched name"
                        data-testid="randomize-name-btn"
                      >
                        <Shuffle className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
                        <span>Random</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="forge-player-alias"
                      className="text-[10px] font-mono uppercase tracking-wider block"
                      style={{ color: 'var(--pg-text-muted)' }}
                    >
                      Alias / Callsign (Optional)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="forge-player-alias"
                        type="text"
                        maxLength={32}
                        value={alias}
                        onChange={(e) => setAlias(e.target.value)}
                        placeholder='e.g. "Nightjar", "Rook"'
                        className="flex-1 min-w-0 rounded-xl border px-3 py-2.5 text-sm font-sans focus:outline-none"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                        }}
                        data-testid="v3-alias-input"
                      />
                      <button
                        type="button"
                        onClick={handleRandomizeAlias}
                        className="min-h-[42px] px-3 rounded-xl border font-mono text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 pg-btn-tactile"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                        }}
                        title="Generate era-matched alias"
                        data-testid="randomize-alias-btn"
                      >
                        <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
                        <span>Alias</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Interactive 4-Slot Mad-Lib Backstory */}
                <div
                  className="rounded-xl border p-4 space-y-3.5"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'color-mix(in srgb, var(--pg-accent) 45%, var(--pg-border))',
                  }}
                  data-testid="madlib-backstory-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="text-[10px] font-mono uppercase tracking-widest font-bold"
                      style={{ color: 'var(--pg-accent)' }}
                    >
                      4-Slot Backstory · Live Turn-1 Hooks
                    </div>
                    <span className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                      Shapes Opening Clues &amp; Grudges
                    </span>
                  </div>

                  <p className="font-serif text-sm sm:text-[15px] leading-loose">
                    Before this, I was{' '}
                    <select
                      aria-label="Origin"
                      value={originId}
                      onChange={(e) => {
                        sfx.playClick(1.04);
                        setOriginId(e.target.value);
                      }}
                      className="inline-block max-w-full rounded-lg border px-2 py-1 mx-0.5 font-sans text-xs sm:text-sm font-bold cursor-pointer focus:outline-none"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                        borderColor: 'var(--pg-accent)',
                        color: 'var(--pg-text)',
                      }}
                      data-testid="madlib-origin-select"
                    >
                      {MADLIB_ORIGINS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>{' '}
                    who got burned by{' '}
                    <select
                      aria-label="Catalyst"
                      value={catalystId}
                      onChange={(e) => {
                        sfx.playClick(1.04);
                        setCatalystId(e.target.value);
                      }}
                      className="inline-block max-w-full rounded-lg border px-2 py-1 mx-0.5 font-sans text-xs sm:text-sm font-bold cursor-pointer focus:outline-none"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                        borderColor: 'var(--pg-accent)',
                        color: 'var(--pg-text)',
                      }}
                      data-testid="madlib-catalyst-select"
                    >
                      {MADLIB_CATALYSTS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>{' '}
                    — now I&apos;m chasing{' '}
                    <select
                      aria-label="Ambition"
                      value={ambitionId}
                      onChange={(e) => {
                        sfx.playClick(1.04);
                        setAmbitionId(e.target.value);
                      }}
                      className="inline-block max-w-full rounded-lg border px-2 py-1 mx-0.5 font-sans text-xs sm:text-sm font-bold cursor-pointer focus:outline-none"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                        borderColor: 'var(--pg-accent)',
                        color: 'var(--pg-text)',
                      }}
                      data-testid="madlib-ambition-select"
                    >
                      {MADLIB_AMBITIONS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>{' '}
                    while carrying{' '}
                    <select
                      aria-label="Burden"
                      value={burdenId}
                      onChange={(e) => {
                        sfx.playClick(1.04);
                        setBurdenId(e.target.value);
                      }}
                      className="inline-block max-w-full rounded-lg border px-2 py-1 mx-0.5 font-sans text-xs sm:text-sm font-bold cursor-pointer focus:outline-none"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                        borderColor: 'var(--pg-accent)',
                        color: 'var(--pg-text)',
                      }}
                      data-testid="madlib-burden-select"
                    >
                      {MADLIB_BURDENS.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                    .
                  </p>

                  {/* Full Composed Chronicle Preview */}
                  <div
                    className="rounded-lg border px-3 py-2 font-serif italic text-xs leading-relaxed"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text-muted)',
                    }}
                  >
                    &ldquo;{composeMadLibBackstory(originId, catalystId, ambitionId, burdenId).summary}&rdquo;
                  </div>

                  {/* 4 Live Turn-1 Mechanical Hook Previews */}
                  <div
                    className="pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-1.5"
                    style={{ borderColor: 'var(--pg-border)' }}
                    data-testid="madlib-hooks-preview"
                  >
                    {[
                      { slot: 'Origin', hint: activeOrigin.effectHint },
                      { slot: 'Catalyst', hint: activeCatalyst.effectHint },
                      { slot: 'Ambition', hint: activeAmbition.effectHint },
                      { slot: 'Burden', hint: activeBurden.effectHint },
                    ].map((h) => (
                      <div
                        key={h.slot}
                        className="px-2.5 py-2 rounded-lg border text-[11px] font-mono leading-snug"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                        }}
                      >
                        <span className="font-bold mr-1.5" style={{ color: 'var(--pg-accent)' }}>
                          {h.slot}:
                        </span>
                        <span>{h.hint}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Ready-to-Forge Dossier Summary */}
                <div
                  className="rounded-xl border px-3.5 py-2.5 space-y-1 text-[11px] font-mono"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div>
                      <span style={{ color: 'var(--pg-text-muted)' }}>World: </span>
                      <span className="font-bold">{activeBlueprint.title}</span>
                    </div>
                    <span style={{ color: 'var(--pg-text-muted)' }}>
                      Slot #{slotId} · {activeBlueprint.scopeMode.replace('_', ' ')}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--pg-text-muted)' }}>Role: </span>
                    <span className="font-bold" style={{ color: 'var(--pg-accent)' }}>
                      {activeArchetypeLabel}
                    </span>
                  </div>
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
                className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[190px] px-5 rounded-xl font-sans text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                data-testid="forge-next-btn"
              >
                <span>{step === 1 ? 'Next: Pick Archetype' : 'Next: Identity & Story'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLaunch}
                className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[220px] px-5 rounded-xl font-sans text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                data-testid="v3-confirm-launch-btn"
              >
                <Sparkles className="w-4 h-4" />
                <span>Generate &amp; Enter World</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Nested 3-Step Custom World Builder Modal */}
      <CustomWorldBuilderModal
        open={customBuilderOpen}
        initialConfig={customWorldConfig}
        onClose={() => setCustomBuilderOpen(false)}
        onConfirm={handleConfirmCustomWorld}
      />
    </>
  );
};
