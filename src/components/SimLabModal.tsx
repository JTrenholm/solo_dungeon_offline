import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Backpack,
  Clock,
  Compass,
  Cpu,
  Crosshair,
  Dices,
  FastForward,
  FileSearch,
  FlaskConical,
  Link2,
  Play,
  Search,
  Shield,
  Skull,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  ACTION_PRIMITIVES,
  advanceSimTicks,
  compilePlayerAction,
  compilePlayerActionAsync,
  executeContract,
  generateWorld,
  getEmbeddingEngineMode,
  getWorldCartridge,
  loadMiniLmEmbeddings,
  WORLD_CARTRIDGE_LIST,
} from '../sim';
import type {
  ActionPrimitive,
  EmbeddingEngineMode,
  ExecuteContractResult,
  HistoryEventType,
  PreRollContract,
  SimAsset,
  SimWorld,
  TacticalAdvantage,
} from '../sim';
import { sfx } from '../audio/sfx';

type SimLabTab = 'timeline' | 'factions' | 'cast' | 'nodes' | 'sandbox';

interface SimLabModalProps {
  open: boolean;
  onClose: () => void;
}

const MAJOR_EVENT_TYPES = new Set<HistoryEventType>([
  'BETRAYAL',
  'ASSASSINATION',
  'HEIST',
  'BRIBE',
  'SEIZURE',
  'MUTINY_PLOT',
]);

const RANDOM_SEEDS = [
  'meridian-77',
  'ash-crown-09',
  'copper-hull-42',
  'winter-ledger-18',
  'void-mutiny-63',
  'red-wharf-91',
  'black-seal-24',
  'iron-vow-55',
];

function relationToneColor(score: number): string {
  if (score <= -25) return 'var(--pg-danger)';
  if (score >= 25) return 'var(--pg-success)';
  return 'var(--pg-text-muted)';
}

function eventTypeColor(type: HistoryEventType): string {
  switch (type) {
    case 'BETRAYAL':
    case 'ASSASSINATION':
      return 'var(--pg-danger)';
    case 'HEIST':
    case 'BRIBE':
    case 'MUTINY_PLOT':
      return 'var(--pg-warning)';
    case 'ALLIANCE':
      return 'var(--pg-success)';
    default:
      return 'var(--pg-accent)';
  }
}

function pickPopulatedNodeId(world: SimWorld): string {
  let bestId = world.nodes[0]?.id ?? '';
  let bestScore = -1;
  for (const node of world.nodes) {
    const freeActors = world.actors.filter(
      (a) => a.alive && a.status === 'FREE' && a.locationId === node.id
    ).length;
    const floorClues = world.assets.filter(
      (as) => as.locationId === node.id && as.ownerActorId === null && as.originEventId !== null
    ).length;
    const score = freeActors * 10 + floorClues * 3 + node.connections.length;
    if (score > bestScore) {
      bestScore = score;
      bestId = node.id;
    }
  }
  return bestId;
}

const PRIMITIVE_SHORT_LABELS: Record<ActionPrimitive, string> = {
  LEVERAGE_BLACKMAIL: 'Leverage',
  SABOTAGE_ENVIRONMENT: 'Sabotage',
  FORCE_COMBAT: 'Combat',
  STEALTH_SETUP: 'Stealth Setup',
  INVESTIGATE_INTEL: 'Investigate',
  SOCIAL_PERSUADE: 'Persuade',
  MANIPULATE_ASSET: 'Asset / Loot',
  MOVE_TRAVERSE: 'Move',
  IMPROVISE_TACTICAL: 'Improvise',
};

export const SimLabModal: React.FC<SimLabModalProps> = ({ open, onClose }) => {
  const [cartridgeId, setCartridgeId] = useState<string>('iron_meridian');
  const [seedInput, setSeedInput] = useState<string>('meridian-77');
  const [world, setWorld] = useState<SimWorld>(() =>
    generateWorld('iron_meridian', 'meridian-77', 50)
  );
  const [activeTab, setActiveTab] = useState<SimLabTab>('timeline');

  // Filter & cross-link trace state
  const [majorOnly, setMajorOnly] = useState<boolean>(false);
  const [castSearch, setCastSearch] = useState<string>('');
  const [castFilter, setCastFilter] = useState<'all' | 'alive' | 'fallen' | 'schemes'>('all');
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const [highlightedArtifactId, setHighlightedArtifactId] = useState<string | null>(null);

  // Action Sandbox state
  const [sandboxNodeId, setSandboxNodeId] = useState<string>(() =>
    pickPopulatedNodeId(generateWorld('iron_meridian', 'meridian-77', 50))
  );
  const [playerInventory, setPlayerInventory] = useState<SimAsset[]>([]);
  const [tacticalAdvantage, setTacticalAdvantage] = useState<TacticalAdvantage | null>(null);
  const [actionInput, setActionInput] = useState<string>('');
  const [compiledContract, setCompiledContract] = useState<PreRollContract | null>(null);
  const [overridePrimitive, setOverridePrimitive] = useState<ActionPrimitive | null>(null);
  const [overrideTargetActorId, setOverrideTargetActorId] = useState<string | null | undefined>(
    undefined
  );
  const [overrideTargetExitId, setOverrideTargetExitId] = useState<string | null | undefined>(
    undefined
  );
  const [lastResolution, setLastResolution] = useState<ExecuteContractResult | null>(null);
  const [embeddingMode, setEmbeddingMode] = useState<EmbeddingEngineMode>(() =>
    getEmbeddingEngineMode()
  );
  const [miniLmLoading, setMiniLmLoading] = useState<boolean>(false);
  const [miniLmProgress, setMiniLmProgress] = useState<number>(0);
  const [miniLmStatusNote, setMiniLmStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const cartridge = useMemo(() => getWorldCartridge(world.cartridgeId), [world.cartridgeId]);

  const nodeById = useMemo(
    () => new Map(world.nodes.map((n) => [n.id, n])),
    [world.nodes]
  );
  const factionById = useMemo(
    () => new Map(world.factions.map((f) => [f.id, f])),
    [world.factions]
  );
  const actorById = useMemo(
    () => new Map(world.actors.map((a) => [a.id, a])),
    [world.actors]
  );
  const assetById = useMemo(
    () => new Map(world.assets.map((a) => [a.id, a])),
    [world.assets]
  );

  const livingCount = useMemo(
    () => world.actors.filter((a) => a.alive).length,
    [world.actors]
  );
  const deadOrCaptiveCount = world.actors.length - livingCount;
  const clueArtifactCount = useMemo(
    () => world.assets.filter((a) => a.originEventId !== null).length,
    [world.assets]
  );

  const visibleTimeline = useMemo(() => {
    const base = majorOnly
      ? world.history.filter((ev) => MAJOR_EVENT_TYPES.has(ev.type))
      : world.history;
    return base.slice().reverse();
  }, [world.history, majorOnly]);

  const filteredActors = useMemo(() => {
    const q = castSearch.trim().toLowerCase();
    return world.actors.filter((actor) => {
      if (castFilter === 'alive' && !actor.alive) return false;
      if (castFilter === 'fallen' && actor.alive && actor.status !== 'CAPTIVE') return false;
      if (
        castFilter === 'schemes' &&
        !actor.secret &&
        !actor.leverage &&
        actor.activePlan.length === 0 &&
        Object.keys(actor.grudges).length === 0
      ) {
        return false;
      }
      if (!q) return true;
      const factionName = actor.factionId ? factionById.get(actor.factionId)?.name ?? '' : '';
      const nodeName = nodeById.get(actor.locationId)?.name ?? '';
      const haystack = [
        actor.name,
        actor.role,
        factionName,
        nodeName,
        actor.want,
        actor.secret ?? '',
        actor.leverage ?? '',
        ...actor.activePlan,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [world.actors, castSearch, castFilter, factionById, nodeById]);

  const resetSandboxForWorld = (nextWorld: SimWorld) => {
    setSandboxNodeId(pickPopulatedNodeId(nextWorld));
    setPlayerInventory([]);
    setTacticalAdvantage(null);
    setCompiledContract(null);
    setOverridePrimitive(null);
    setOverrideTargetActorId(undefined);
    setOverrideTargetExitId(undefined);
    setLastResolution(null);
  };

  const handleSelectCartridge = (nextId: string) => {
    sfx.playClick(1.04);
    setCartridgeId(nextId);
    setHighlightedEventId(null);
    setHighlightedArtifactId(null);
    const nextWorld = generateWorld(nextId, seedInput, 50);
    setWorld(nextWorld);
    resetSandboxForWorld(nextWorld);
  };

  const handleRandomSeed = () => {
    sfx.playClick(1.08);
    const base = RANDOM_SEEDS[Math.floor(Math.random() * RANDOM_SEEDS.length)];
    const suffix = Math.floor(100 + Math.random() * 900);
    const nextSeed = `${base}-${suffix}`;
    setSeedInput(nextSeed);
    setHighlightedEventId(null);
    setHighlightedArtifactId(null);
    const nextWorld = generateWorld(cartridgeId, nextSeed, 50);
    setWorld(nextWorld);
    resetSandboxForWorld(nextWorld);
  };

  const handleGenerate50 = () => {
    sfx.playChime();
    setHighlightedEventId(null);
    setHighlightedArtifactId(null);
    const nextWorld = generateWorld(cartridgeId, seedInput, 50);
    setWorld(nextWorld);
    resetSandboxForWorld(nextWorld);
  };

  const handleTimeSkip = () => {
    sfx.playClick(1.12);
    const yearsDelta = world.scopeMode === 'CHRONICLE' ? 0.25 : 0.02;
    setWorld((prev) => advanceSimTicks(prev, 10, yearsDelta));
    setCompiledContract(null);
  };

  const jumpToEvent = (eventId: string) => {
    sfx.playClick(1.06);
    setMajorOnly(false);
    setHighlightedEventId(eventId);
    setActiveTab('timeline');
  };

  const jumpToArtifact = (artifactId: string) => {
    sfx.playClick(1.06);
    setHighlightedArtifactId(artifactId);
    setActiveTab('nodes');
  };

  // Action Sandbox derived room data
  const sandboxNode = useMemo(
    () => nodeById.get(sandboxNodeId) ?? world.nodes[0],
    [nodeById, sandboxNodeId, world.nodes]
  );
  const sandboxLocalActors = useMemo(
    () =>
      world.actors.filter(
        (a) => a.alive && a.status !== 'DEAD' && a.locationId === sandboxNode?.id
      ),
    [world.actors, sandboxNode]
  );
  const sandboxFloorAssets = useMemo(
    () =>
      world.assets.filter(
        (as) =>
          as.locationId === sandboxNode?.id &&
          as.ownerActorId === null &&
          !playerInventory.some((inv) => inv.id === as.id)
      ),
    [world.assets, sandboxNode, playerInventory]
  );
  const sandboxConnectedExits = useMemo(
    () =>
      (sandboxNode?.connections ?? [])
        .map((cid) => nodeById.get(cid))
        .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    [sandboxNode, nodeById]
  );

  const handleCompileAction = async (
    customText?: string,
    overrides?: {
      primitive?: ActionPrimitive | null;
      targetActorId?: string | null | undefined;
      targetExitId?: string | null | undefined;
    }
  ) => {
    const text = (customText ?? actionInput).trim();
    if (!text || !sandboxNode) return;
    sfx.playClick(1.06);

    const nextPrim = overrides && 'primitive' in overrides ? overrides.primitive ?? null : null;
    const nextActor =
      overrides && 'targetActorId' in overrides ? overrides.targetActorId : undefined;
    const nextExit =
      overrides && 'targetExitId' in overrides ? overrides.targetExitId : undefined;

    if (!overrides) {
      setOverridePrimitive(null);
      setOverrideTargetActorId(undefined);
      setOverrideTargetExitId(undefined);
    }

    const contract = await compilePlayerActionAsync(
      text,
      world,
      sandboxNode.id,
      playerInventory,
      {
        tacticalAdvantage,
        overridePrimitive: nextPrim,
        overrideTargetActorId: nextActor,
        overrideTargetExitId: nextExit,
      }
    );
    setCompiledContract(contract);
  };

  const applyInlineOverride = (patch: {
    primitive?: ActionPrimitive | null;
    targetActorId?: string | null | undefined;
    targetExitId?: string | null | undefined;
  }) => {
    if (!sandboxNode || !actionInput.trim()) return;
    const nextPrim =
      'primitive' in patch ? patch.primitive ?? null : overridePrimitive;
    const nextActor =
      'targetActorId' in patch ? patch.targetActorId : overrideTargetActorId;
    const nextExit =
      'targetExitId' in patch ? patch.targetExitId : overrideTargetExitId;

    setOverridePrimitive(nextPrim);
    setOverrideTargetActorId(nextActor);
    setOverrideTargetExitId(nextExit);

    // Synchronous instant recompute on override chips (0 ms responsiveness)
    const nextContract = compilePlayerAction(
      actionInput.trim(),
      world,
      sandboxNode.id,
      playerInventory,
      {
        tacticalAdvantage,
        overridePrimitive: nextPrim,
        overrideTargetActorId: nextActor,
        overrideTargetExitId: nextExit,
      }
    );
    setCompiledContract(nextContract);
  };

  const handleRollAndResolve = () => {
    if (!compiledContract || !sandboxNode) return;
    sfx.playChime();
    const roll = Math.floor(Math.random() * 100) + 1;
    const result = executeContract(world, compiledContract, roll, sandboxNode.id);

    setWorld(result.world);
    setSandboxNodeId(result.nextPlayerNodeId);
    setLastResolution(result);

    // Consume old tactical advantage if non-setup roll, or store newly earned Aim Lock
    if (result.tacticalAdvantageGranted) {
      setTacticalAdvantage(result.tacticalAdvantageGranted);
    } else if (compiledContract.primitive !== 'STEALTH_SETUP') {
      setTacticalAdvantage(null);
    }

    if (result.acquiredAsset) {
      const gained = result.acquiredAsset;
      setPlayerInventory((prev) =>
        prev.some((i) => i.id === gained.id) ? prev : [...prev, gained]
      );
    }

    setCompiledContract(null);
    setOverridePrimitive(null);
    setOverrideTargetActorId(undefined);
    setOverrideTargetExitId(undefined);
  };

  const handleLoadNeuralEmbeddings = async () => {
    if (miniLmLoading || embeddingMode === 'minilm-wasm') return;
    sfx.playClick(1.08);
    setMiniLmLoading(true);
    setMiniLmProgress(5);
    setMiniLmStatusNote('Downloading MiniLM q8 WASM (~23 MB)…');
    const mode = await loadMiniLmEmbeddings((p) => {
      setMiniLmProgress(p.progress);
      if (p.status === 'encoding-anchors') {
        setMiniLmStatusNote('Encoding 9 primitive anchors…');
      } else if (p.status === 'fallback-deterministic') {
        setMiniLmStatusNote('Offline/unavailable — staying on 0ms Deterministic Vec');
      }
    });
    setEmbeddingMode(mode);
    setMiniLmLoading(false);
    if (mode === 'minilm-wasm') {
      setMiniLmStatusNote(null);
      sfx.playChime();
    }
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex flex-col"
      style={{
        backgroundColor: 'var(--pg-bg)',
        color: 'var(--pg-text)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Pocket Grimoire v3 Sim Lab"
      data-testid="v3-sim-lab-modal"
    >
      {/* Top Header */}
      <header
        className="shrink-0 border-b px-4 sm:px-6 py-3 flex items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
        }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 shrink-0" style={{ color: 'var(--pg-accent)' }} />
            <h2 className="text-sm sm:text-base font-semibold tracking-tight truncate">
              Pocket Grimoire v3 Sim Lab
            </h2>
          </div>
          <p className="text-[11px] font-mono mt-0.5 truncate" style={{ color: 'var(--pg-text-muted)' }}>
            {cartridge.title} · {world.scopeMode === 'PRESSURE_COOKER' ? 'Pressure Cooker' : 'Chronicle'} · Tick {world.tick} ({cartridge.tickUnitLabel}s)
            {world.eraYearsElapsed > 0 ? ` · +${world.eraYearsElapsed.toFixed(2)} yrs` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            sfx.playClick(0.9);
            onClose();
          }}
          aria-label="Close v3 Sim Lab"
          data-testid="sim-lab-close-btn"
          className="min-h-[38px] px-3 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium shrink-0"
          style={{
            backgroundColor: 'var(--pg-bg)',
            borderColor: 'var(--pg-border)',
            color: 'var(--pg-text)',
          }}
        >
          <X className="w-4 h-4" />
          <span>Close</span>
        </button>
      </header>

      {/* Controls Bar */}
      <div
        className="shrink-0 border-b px-4 sm:px-6 py-3 space-y-2.5"
        style={{
          backgroundColor: 'var(--pg-surface-elevated)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Cartridge Switcher */}
          <div
            className="inline-flex rounded-lg border p-0.5"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            role="group"
            aria-label="Select Simulation Cartridge"
          >
            {WORLD_CARTRIDGE_LIST.map((cart) => {
              const selected = cartridgeId === cart.id;
              const shortLabel =
                cart.id === 'iron_meridian' ? 'Hijacked Freighter' : 'Crown of Ashes';
              return (
                <button
                  key={cart.id}
                  type="button"
                  data-testid={`sim-cartridge-${cart.id}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectCartridge(cart.id)}
                  className="min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: selected ? 'var(--pg-accent)' : 'transparent',
                    color: selected ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                  }}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>

          {/* Seed Input + Randomize */}
          <div className="flex items-center gap-1.5">
            <label htmlFor="sim-lab-seed" className="sr-only">
              Simulation Seed
            </label>
            <input
              id="sim-lab-seed"
              data-testid="sim-seed-input"
              type="text"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              placeholder="Enter deterministic seed…"
              className="min-h-[36px] w-44 sm:w-52 rounded-lg border px-2.5 text-xs font-mono focus:outline-none"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            />
            <button
              type="button"
              data-testid="sim-random-seed-btn"
              onClick={handleRandomSeed}
              className="min-h-[36px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            >
              <Dices className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
              <span>Random Seed</span>
            </button>
          </div>

          {/* Simulation Execution Actions */}
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              data-testid="sim-generate-50-btn"
              onClick={handleGenerate50}
              className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--pg-accent)',
                color: 'var(--pg-accent-fg)',
              }}
            >
              <Play className="w-3.5 h-3.5" />
              <span>Generate 50-Tick World</span>
            </button>

            <button
              type="button"
              data-testid="sim-advance-10-btn"
              onClick={handleTimeSkip}
              className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-accent)',
                color: 'var(--pg-accent)',
              }}
            >
              <FastForward className="w-3.5 h-3.5" />
              <span>+10 Ticks / Legacy Time-Skip</span>
            </button>
          </div>
        </div>

        {/* Clean Unboxed Telemetry Readout */}
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums"
          style={{ color: 'var(--pg-text-muted)' }}
          data-testid="sim-summary-bar"
        >
          <span>Seed: {world.seed}</span>
          <span aria-hidden="true">·</span>
          <span>Tick {world.tick}</span>
          <span aria-hidden="true">·</span>
          <span>{world.nodes.length} Nodes</span>
          <span aria-hidden="true">·</span>
          <span>
            {world.actors.length} Actors ({livingCount} alive, {deadOrCaptiveCount} dead)
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {world.assets.length} Assets ({clueArtifactCount} spawned clues)
          </span>
          <span aria-hidden="true">·</span>
          <span>{world.history.length} History Events</span>
          <span aria-hidden="true">·</span>
          <span>{world.rumors.length} Localized Rumors</span>
        </div>
      </div>

      {/* 5 Inspection Tabs */}
      <nav
        aria-label="Sim Lab inspector views"
        className="shrink-0 border-b px-4 sm:px-6 py-2 flex items-center gap-1.5 overflow-x-auto"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        {(
          [
            { id: 'timeline', label: 'Timeline', Icon: Clock, count: world.history.length },
            { id: 'factions', label: 'Factions & Clocks', Icon: Shield, count: world.factions.length },
            { id: 'cast', label: 'Conspiracy Web (Cast)', Icon: Users, count: world.actors.length },
            { id: 'nodes', label: 'Evidence & Nodes', Icon: Compass, count: world.nodes.length },
            { id: 'sandbox', label: 'Action Sandbox', Icon: Crosshair, count: null },
          ] as const
        ).map(({ id, label, Icon, count }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`sim-tab-${id}`}
              onClick={() => {
                sfx.playClick(1.03);
                setActiveTab(id);
              }}
              className="min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              style={{
                backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {count !== null && <span className="font-mono text-[10px] opacity-80">({count})</span>}
            </button>
          );
        })}
      </nav>

      {/* Main Scrollable Inspector Workspace */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-5xl mx-auto space-y-4 pb-12">
          {/* TAB 1: TIMELINE */}
          {activeTab === 'timeline' && (
            <section className="space-y-3" data-testid="sim-panel-timeline">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Simulated History Timeline</h3>
                  <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                    Every turning point mutated live world state and left physical artifacts, grudges, or localized rumors.
                  </p>
                </div>
                <div
                  className="inline-flex rounded-lg border p-0.5"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => setMajorOnly(false)}
                    className="min-h-[30px] px-2.5 rounded-md text-xs font-medium"
                    style={{
                      backgroundColor: !majorOnly ? 'var(--pg-accent)' : 'transparent',
                      color: !majorOnly ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    All ({world.history.length})
                  </button>
                  <button
                    type="button"
                    data-testid="sim-timeline-major-filter"
                    onClick={() => setMajorOnly(true)}
                    className="min-h-[30px] px-2.5 rounded-md text-xs font-medium"
                    style={{
                      backgroundColor: majorOnly ? 'var(--pg-accent)' : 'transparent',
                      color: majorOnly ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    Major Events
                  </button>
                </div>
              </div>

              {highlightedEventId && (
                <div
                  className="rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: 'var(--pg-accent)',
                    color: 'var(--pg-accent)',
                  }}
                >
                  <span>Tracing origin event: {highlightedEventId}</span>
                  <button
                    type="button"
                    onClick={() => setHighlightedEventId(null)}
                    className="underline text-[11px]"
                  >
                    Clear highlight
                  </button>
                </div>
              )}

              <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--pg-border)', backgroundColor: 'var(--pg-surface)' }}>
                {visibleTimeline.map((ev) => {
                  const locName = nodeById.get(ev.locationId)?.name ?? ev.locationId;
                  const actorNames = ev.actorIds
                    .map((id) => actorById.get(id)?.name ?? id)
                    .join(', ');
                  const witnessNames = ev.witnessIds
                    .map((id) => actorById.get(id)?.name ?? id)
                    .join(', ');
                  const spawnedAsset = ev.spawnedArtifactId
                    ? assetById.get(ev.spawnedArtifactId)
                    : null;
                  const isHighlighted = highlightedEventId === ev.id;

                  return (
                    <article
                      key={ev.id}
                      data-testid={`sim-event-${ev.id}`}
                      className="px-4 py-3 space-y-1.5 transition-colors"
                      style={{
                        borderColor: 'var(--pg-border-subtle)',
                        backgroundColor: isHighlighted ? 'var(--pg-surface-elevated)' : 'transparent',
                        outline: isHighlighted ? '1px solid var(--pg-accent)' : 'none',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <div className="flex flex-wrap items-center gap-2">
                          <span style={{ color: 'var(--pg-accent)' }}>
                            {cartridge.tickUnitLabel} {ev.tick}
                          </span>
                          <span aria-hidden="true" style={{ color: 'var(--pg-border)' }}>·</span>
                          <span className="font-semibold" style={{ color: eventTypeColor(ev.type) }}>
                            {ev.type.replace('_', ' ')}
                          </span>
                          <span aria-hidden="true" style={{ color: 'var(--pg-border)' }}>·</span>
                          <span style={{ color: 'var(--pg-text-muted)' }}>{locName}</span>
                        </div>
                        <span style={{ color: 'var(--pg-text-muted)' }}>{ev.id}</span>
                      </div>

                      <p className="text-xs sm:text-sm leading-relaxed">{ev.summary}</p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                        {actorNames && <span>Actors: {actorNames}</span>}
                        <span>Witnesses: {witnessNames || 'None in room'}</span>
                        {spawnedAsset && (
                          <button
                            type="button"
                            onClick={() => jumpToArtifact(spawnedAsset.id)}
                            className="inline-flex items-center gap-1 underline font-semibold"
                            style={{ color: 'var(--pg-accent)' }}
                          >
                            <FileSearch className="w-3 h-3" />
                            <span>Inspect clue: {spawnedAsset.name}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 2: FACTIONS & CLOCKS */}
          {activeTab === 'factions' && (
            <section className="space-y-6" data-testid="sim-panel-factions">
              {/* Clocks */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold">Pressure Clocks</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {world.clocks.map((clk) => {
                    const pct = clk.max > 0 ? Math.min(100, Math.round((clk.current / clk.max) * 100)) : 0;
                    const critical = clk.current >= clk.max - 1;
                    return (
                      <div
                        key={clk.id}
                        className="rounded-xl border p-3.5 space-y-2"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: critical ? 'var(--pg-danger)' : 'var(--pg-border)',
                        }}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold">{clk.name}</span>
                          <span
                            className="text-xs font-mono font-bold tabular-nums"
                            style={{ color: critical ? 'var(--pg-danger)' : 'var(--pg-accent)' }}
                          >
                            {clk.current}/{clk.max}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pg-bg)' }}>
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: critical ? 'var(--pg-danger)' : 'var(--pg-accent)',
                            }}
                          />
                        </div>
                        <p className="text-[11px] leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                          {clk.consequence}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Faction Cards */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold">Competing Factions & Relations</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {world.factions.map((fac) => {
                    const controlledNodes = world.nodes.filter(
                      (n) => n.controllerFactionId === fac.id
                    );
                    const leader = fac.leaderId ? actorById.get(fac.leaderId) : null;

                    return (
                      <article
                        key={fac.id}
                        className="rounded-xl border p-4 space-y-3"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-semibold">{fac.name}</h4>
                            <div className="text-[11px] font-mono mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                              Tier: {fac.tier} · Leader: {leader ? leader.name : 'Vacant'}
                            </div>
                          </div>
                          <div className="text-right text-[11px] font-mono tabular-nums">
                            <div style={{ color: 'var(--pg-accent)' }}>Res {fac.resources}</div>
                            <div style={{ color: 'var(--pg-text-muted)' }}>
                              Inf {fac.influence} · Heat {fac.heat}
                            </div>
                          </div>
                        </div>

                        <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                          {fac.ideology}
                        </p>

                        <div className="text-xs">
                          <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-accent)' }}>
                            Agenda:{' '}
                          </span>
                          <span>{fac.activeAgenda}</span>
                        </div>

                        <div className="text-xs">
                          <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                            Controlled Nodes ({controlledNodes.length}):{' '}
                          </span>
                          <span>
                            {controlledNodes.length > 0
                              ? controlledNodes.map((n) => n.name).join(', ')
                              : 'None'}
                          </span>
                        </div>

                        {/* Relations Matrix */}
                        <div
                          className="pt-2.5 border-t space-y-1"
                          style={{ borderColor: 'var(--pg-border-subtle)' }}
                        >
                          <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                            Relations Matrix
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                            {world.factions
                              .filter((other) => other.id !== fac.id)
                              .map((other) => {
                                const rel = fac.relations[other.id] ?? 0;
                                return (
                                  <div
                                    key={other.id}
                                    className="flex items-center justify-between gap-2 px-2 py-1 rounded"
                                    style={{ backgroundColor: 'var(--pg-bg)' }}
                                  >
                                    <span className="truncate">{other.name}</span>
                                    <span
                                      className="tabular-nums font-semibold shrink-0"
                                      style={{ color: relationToneColor(rel) }}
                                    >
                                      {rel > 0 ? `+${rel}` : rel}
                                    </span>
                                  </div>
                                );
                              })}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* TAB 3: CONSPIRACY WEB (CAST) */}
          {activeTab === 'cast' && (
            <section className="space-y-3.5" data-testid="sim-panel-cast">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search
                    className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--pg-text-muted)' }}
                  />
                  <input
                    type="text"
                    value={castSearch}
                    onChange={(e) => setCastSearch(e.target.value)}
                    placeholder="Search cast by name, role, secret, leverage, or plan…"
                    data-testid="sim-cast-search"
                    className="w-full min-h-[36px] rounded-lg border pl-8 pr-3 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text)',
                    }}
                  />
                </div>
                <div
                  className="inline-flex rounded-lg border p-0.5"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'alive', label: 'Alive' },
                      { id: 'fallen', label: 'Dead / Captive' },
                      { id: 'schemes', label: 'Secrets & Plots' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCastFilter(opt.id)}
                      className="min-h-[30px] px-2.5 rounded-md text-xs font-medium"
                      style={{
                        backgroundColor: castFilter === opt.id ? 'var(--pg-accent)' : 'transparent',
                        color: castFilter === opt.id ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredActors.map((actor) => {
                  const facName = actor.factionId
                    ? factionById.get(actor.factionId)?.name ?? 'Independent'
                    : 'Independent';
                  const locName = nodeById.get(actor.locationId)?.name ?? actor.locationId;
                  const grudgeEntries = Object.entries(actor.grudges);
                  const isLeader = world.factions.some((f) => f.leaderId === actor.id);

                  return (
                    <article
                      key={actor.id}
                      className="rounded-xl border p-3.5 space-y-2.5"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: !actor.alive
                          ? 'var(--pg-danger)'
                          : actor.activePlan.length > 0
                            ? 'var(--pg-warning)'
                            : 'var(--pg-border)',
                        opacity: actor.alive ? 1 : 0.82,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {!actor.alive && (
                              <Skull className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pg-danger)' }} />
                            )}
                            <h4 className="text-sm font-semibold truncate">{actor.name}</h4>
                          </div>
                          <div className="text-[11px] font-mono mt-0.5 truncate" style={{ color: 'var(--pg-text-muted)' }}>
                            {actor.role}
                            {isLeader ? ' (Leader)' : ''} · {facName}
                          </div>
                        </div>
                        <div className="text-right text-[11px] font-mono shrink-0">
                          <div
                            style={{
                              color:
                                actor.status === 'DEAD'
                                  ? 'var(--pg-danger)'
                                  : actor.status === 'CAPTIVE'
                                    ? 'var(--pg-warning)'
                                    : 'var(--pg-success)',
                            }}
                          >
                            {actor.status}
                          </div>
                          <div style={{ color: 'var(--pg-text-muted)' }}>{locName}</div>
                        </div>
                      </div>

                      {/* Drives Readout */}
                      <div
                        className="grid grid-cols-4 gap-1.5 text-[10px] font-mono tabular-nums py-1.5 px-2 rounded-lg"
                        style={{ backgroundColor: 'var(--pg-bg)' }}
                      >
                        <span>GRD {actor.drives.greed}</span>
                        <span>AMB {actor.drives.ambition}</span>
                        <span>FER {actor.drives.fear}</span>
                        <span>LOY {actor.drives.loyalty}</span>
                      </div>

                      <div className="space-y-1 text-xs leading-snug">
                        <div>
                          <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                            Want:{' '}
                          </span>
                          <span>{actor.want}</span>
                        </div>
                        {actor.secret && (
                          <div>
                            <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-warning)' }}>
                              Secret:{' '}
                            </span>
                            <span>{actor.secret}</span>
                          </div>
                        )}
                        {actor.leverage && (
                          <div>
                            <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-accent)' }}>
                              Leverage:{' '}
                            </span>
                            <span>{actor.leverage}</span>
                          </div>
                        )}
                      </div>

                      {actor.activePlan.length > 0 && (
                        <div
                          className="rounded-lg border px-2.5 py-2 space-y-1 text-[11px]"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-warning)',
                          }}
                        >
                          <div className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-warning)' }}>
                            Active Multi-Step Plot ({actor.activePlan.length} steps left)
                          </div>
                          {actor.activePlan.map((step, idx) => (
                            <div key={idx}>
                              {idx + 1}. {step}
                            </div>
                          ))}
                        </div>
                      )}

                      {grudgeEntries.length > 0 && (
                        <div className="text-[11px] font-mono" style={{ color: 'var(--pg-danger)' }}>
                          Grudges:{' '}
                          {grudgeEntries
                            .map(([targetId, intensity]) => {
                              const tName = actorById.get(targetId)?.name ?? targetId;
                              return `${tName} (${intensity})`;
                            })
                            .join(', ')}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 4: EVIDENCE & NODES */}
          {activeTab === 'nodes' && (
            <section className="space-y-3.5" data-testid="sim-panel-nodes">
              {highlightedArtifactId && (
                <div
                  className="rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: 'var(--pg-accent)',
                    color: 'var(--pg-accent)',
                  }}
                >
                  <span>
                    Highlighting spawned clue:{' '}
                    {assetById.get(highlightedArtifactId)?.name ?? highlightedArtifactId}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHighlightedArtifactId(null)}
                    className="underline text-[11px]"
                  >
                    Clear highlight
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {world.nodes.map((node) => {
                  const controller = node.controllerFactionId
                    ? factionById.get(node.controllerFactionId)?.name ?? node.controllerFactionId
                    : 'Unclaimed';
                  const nodeAssets = world.assets.filter((a) => a.locationId === node.id);
                  const nodeActors = world.actors.filter(
                    (a) => a.locationId === node.id && a.alive
                  );
                  const nodeActorIds = new Set(nodeActors.map((a) => a.id));
                  const localRumors = world.rumors
                    .filter((r) => r.knownByActorIds.some((aid) => nodeActorIds.has(aid)))
                    .slice(-3);

                  const hasHighlightedAsset = nodeAssets.some(
                    (a) => a.id === highlightedArtifactId
                  );

                  return (
                    <article
                      key={node.id}
                      data-testid={`sim-node-${node.id}`}
                      className="rounded-xl border p-4 space-y-2.5"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: hasHighlightedAsset ? 'var(--pg-accent)' : 'var(--pg-border)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold">{node.name}</h4>
                          <div className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                            {node.zone} · Controller: {controller}
                          </div>
                        </div>
                        <div className="text-right text-[11px] font-mono tabular-nums" style={{ color: 'var(--pg-text-muted)' }}>
                          <div>Sec {node.security}</div>
                          <div>Wlth {node.wealth}</div>
                        </div>
                      </div>

                      <p className="text-xs leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                        {node.description}
                      </p>

                      {/* AffordanceTag Pills */}
                      <div className="flex flex-wrap gap-1.5">
                        {node.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded-full border font-mono text-[10px]"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border)',
                              color: 'var(--pg-accent)',
                            }}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>

                      <div className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                        Links:{' '}
                        {node.connections
                          .map((cid) => nodeById.get(cid)?.name ?? cid)
                          .join(', ')}
                      </div>

                      {node.hazard && (
                        <div className="text-[11px]" style={{ color: 'var(--pg-warning)' }}>
                          Hazard: {node.hazard}
                        </div>
                      )}

                      {/* Physical Assets & Spawned Evidence Clues */}
                      <div
                        className="pt-2 border-t space-y-1.5"
                        style={{ borderColor: 'var(--pg-border-subtle)' }}
                      >
                        <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                          Assets & Physical Clues ({nodeAssets.length})
                        </div>
                        {nodeAssets.length === 0 ? (
                          <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                            None currently located here.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {nodeAssets.map((asset) => {
                              const holder = asset.ownerActorId
                                ? actorById.get(asset.ownerActorId)?.name
                                : null;
                              const isTarget = highlightedArtifactId === asset.id;
                              return (
                                <div
                                  key={asset.id}
                                  data-testid={`sim-asset-${asset.id}`}
                                  className="rounded-lg border px-2.5 py-1.5 text-xs space-y-0.5"
                                  style={{
                                    backgroundColor: 'var(--pg-bg)',
                                    borderColor: isTarget
                                      ? 'var(--pg-accent)'
                                      : 'var(--pg-border-subtle)',
                                  }}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold truncate">{asset.name}</span>
                                    <span
                                      className="font-mono text-[10px] shrink-0"
                                      style={{ color: 'var(--pg-text-muted)' }}
                                    >
                                      {asset.kind} · val {asset.value}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                                    <span style={{ color: 'var(--pg-text-muted)' }}>
                                      {holder ? `Held by ${holder}` : 'Unattended in room'}
                                    </span>
                                    {asset.originEventId && (
                                      <button
                                        type="button"
                                        data-testid={`trace-origin-${asset.originEventId}`}
                                        onClick={() => jumpToEvent(asset.originEventId!)}
                                        className="inline-flex items-center gap-1 underline font-semibold"
                                        style={{ color: 'var(--pg-accent)' }}
                                      >
                                        <Link2 className="w-3 h-3" />
                                        <span>Trace {asset.originEventId}</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Localized Rumors Known Here */}
                      {localRumors.length > 0 && (
                        <div
                          className="pt-2 border-t space-y-1"
                          style={{ borderColor: 'var(--pg-border-subtle)' }}
                        >
                          <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                            Localized Rumors Known Here ({localRumors.length})
                          </div>
                          {localRumors.map((r) => (
                            <div
                              key={r.id}
                              className="text-[11px] leading-snug"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              • {r.text}{' '}
                              <span className="font-mono text-[10px]">
                                ({r.knownByActorIds.length} know)
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 5: ACTION SANDBOX (Pure-Math Open-Text Brain & Affordance Physics) */}
          {activeTab === 'sandbox' && sandboxNode && (
            <section className="space-y-4" data-testid="sim-panel-sandbox">
              {/* Top Controls: Room Selector + Hybrid Embeddings Engine Bar */}
              <div
                className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--pg-surface)',
                  borderColor: 'var(--pg-border)',
                }}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <label
                    htmlFor="sandbox-room-select"
                    className="text-[11px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Room
                  </label>
                  <select
                    id="sandbox-room-select"
                    data-testid="sandbox-room-select"
                    value={sandboxNode.id}
                    onChange={(e) => {
                      sfx.playClick(1.03);
                      setSandboxNodeId(e.target.value);
                      setCompiledContract(null);
                      setOverridePrimitive(null);
                      setOverrideTargetActorId(undefined);
                      setOverrideTargetExitId(undefined);
                    }}
                    className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text)',
                    }}
                  >
                    {world.nodes.map((n) => {
                      const aCount = world.actors.filter(
                        (a) => a.alive && a.status !== 'DEAD' && a.locationId === n.id
                      ).length;
                      const cCount = world.assets.filter(
                        (as) => as.locationId === n.id && as.ownerActorId === null
                      ).length;
                      return (
                        <option key={n.id} value={n.id}>
                          {n.name} ({aCount} actors · {cCount} items)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-[11px] font-mono px-2.5 py-1 rounded-md border inline-flex items-center gap-1.5"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor:
                        embeddingMode === 'minilm-wasm'
                          ? 'var(--pg-success)'
                          : 'var(--pg-border)',
                      color:
                        embeddingMode === 'minilm-wasm'
                          ? 'var(--pg-success)'
                          : 'var(--pg-text-muted)',
                    }}
                    data-testid="sandbox-engine-status"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    {embeddingMode === 'minilm-wasm'
                      ? 'MiniLM WASM · Active'
                      : 'Deterministic Vec · 0ms'}
                  </span>

                  <button
                    type="button"
                    data-testid="sandbox-load-neural-btn"
                    disabled={miniLmLoading || embeddingMode === 'minilm-wasm'}
                    onClick={handleLoadNeuralEmbeddings}
                    className="min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-accent)',
                      color: 'var(--pg-accent)',
                    }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {embeddingMode === 'minilm-wasm'
                        ? 'Neural Embeddings Loaded'
                        : miniLmLoading
                          ? `Loading (${miniLmProgress}%)…`
                          : 'Load Neural Embeddings (23 MB)'}
                    </span>
                  </button>
                </div>

                {miniLmStatusNote && (
                  <div
                    className="w-full text-[11px] font-mono"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    {miniLmStatusNote}
                  </div>
                )}
              </div>

              {/* Main 2-Column Sandbox Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* LEFT COLUMN: LIVE ROOM STATE */}
                <div className="lg:col-span-5 space-y-3">
                  <article
                    className="rounded-xl border p-4 space-y-3"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                    data-testid="sandbox-room-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold">{sandboxNode.name}</h3>
                        <div
                          className="text-[11px] font-mono mt-0.5"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          {sandboxNode.zone} · Controller:{' '}
                          {sandboxNode.controllerFactionId
                            ? factionById.get(sandboxNode.controllerFactionId)?.name ??
                              'Contested'
                            : 'Unclaimed'}
                        </div>
                      </div>
                      <div
                        className="text-[11px] font-mono tabular-nums text-right shrink-0"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        <div>Sec {sandboxNode.security}</div>
                        <div>Wlth {sandboxNode.wealth}</div>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                      {sandboxNode.description}
                    </p>

                    {/* AffordanceTag pills */}
                    <div className="flex flex-wrap gap-1.5">
                      {sandboxNode.tags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] font-mono px-2 py-0.5 rounded-full border"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-border)',
                            color: 'var(--pg-accent)',
                          }}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                    {sandboxNode.hazard && (
                      <div
                        className="text-[11px] rounded-lg border px-2.5 py-1.5"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-warning)',
                          color: 'var(--pg-warning)',
                        }}
                      >
                        Hazard: {sandboxNode.hazard}
                      </div>
                    )}

                    {/* Persistent Aim Lock Tactical Advantage */}
                    {tacticalAdvantage && (
                      <div
                        className="text-[11px] font-mono rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-success)',
                          color: 'var(--pg-success)',
                        }}
                        data-testid="sandbox-aim-lock-badge"
                      >
                        <span>
                          Active Setup: {tacticalAdvantage.label} (+{tacticalAdvantage.delta}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => setTacticalAdvantage(null)}
                          className="underline text-[10px]"
                        >
                          Clear
                        </button>
                      </div>
                    )}

                    {/* Live Actors Here */}
                    <div
                      className="pt-2.5 border-t space-y-2"
                      style={{ borderColor: 'var(--pg-border-subtle)' }}
                    >
                      <div
                        className="text-[10px] font-mono uppercase"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Live Actors Here ({sandboxLocalActors.length})
                      </div>
                      {sandboxLocalActors.length === 0 ? (
                        <div className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                          Room is currently empty. Pick another room or move through an exit.
                        </div>
                      ) : (
                        sandboxLocalActors.map((actor) => (
                          <div
                            key={actor.id}
                            className="rounded-lg border p-2.5 space-y-1"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border-subtle)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold">{actor.name}</span>
                              <span
                                className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                                style={{
                                  borderColor: 'var(--pg-border)',
                                  color:
                                    actor.status === 'CAPTIVE'
                                      ? 'var(--pg-warning)'
                                      : 'var(--pg-success)',
                                }}
                              >
                                {actor.status}
                              </span>
                            </div>
                            <div
                              className="text-[11px] font-mono"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              {actor.role}
                              {actor.factionId
                                ? ` · ${factionById.get(actor.factionId)?.name ?? ''}`
                                : ' · Unaffiliated'}
                            </div>
                            <div className="text-[11px]">
                              <span className="font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                                WANT:{' '}
                              </span>
                              {actor.want}
                            </div>
                            {actor.secret && (
                              <div className="text-[11px]" style={{ color: 'var(--pg-warning)' }}>
                                <span className="font-mono">SECRET: </span>
                                {actor.secret}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    {/* Assets & Clues on Floor */}
                    <div
                      className="pt-2.5 border-t space-y-1.5"
                      style={{ borderColor: 'var(--pg-border-subtle)' }}
                    >
                      <div
                        className="text-[10px] font-mono uppercase"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Floor Assets & Clues ({sandboxFloorAssets.length})
                      </div>
                      {sandboxFloorAssets.length === 0 ? (
                        <div className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                          No unattended items on the floor here.
                        </div>
                      ) : (
                        sandboxFloorAssets.map((as) => (
                          <div
                            key={as.id}
                            className="rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border-subtle)',
                            }}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate">{as.name}</div>
                              <div
                                className="text-[10px] font-mono"
                                style={{ color: 'var(--pg-text-muted)' }}
                              >
                                {as.kind} · {as.tags.join(', ')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                sfx.playClick(1.06);
                                setPlayerInventory((prev) => [...prev, as]);
                              }}
                              className="min-h-[28px] px-2 rounded border text-[11px] font-semibold shrink-0"
                              style={{
                                borderColor: 'var(--pg-accent)',
                                color: 'var(--pg-accent)',
                              }}
                            >
                              + Pocket
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Player Inventory Strip */}
                    <div
                      className="pt-2.5 border-t space-y-1.5"
                      style={{ borderColor: 'var(--pg-border-subtle)' }}
                    >
                      <div
                        className="text-[10px] font-mono uppercase flex items-center gap-1.5"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        <Backpack className="w-3 h-3" />
                        <span>Player Inventory ({playerInventory.length})</span>
                      </div>
                      {playerInventory.length === 0 ? (
                        <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                          Pocket a clue or weapon from any room to trigger Clue Leverage (+25%) or gear bonuses.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {playerInventory.map((item) => (
                            <span
                              key={item.id}
                              className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-md border"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: 'var(--pg-accent)',
                                color: 'var(--pg-text)',
                              }}
                            >
                              <span>{item.name}</span>
                              <button
                                type="button"
                                aria-label={`Drop ${item.name}`}
                                onClick={() =>
                                  setPlayerInventory((prev) =>
                                    prev.filter((i) => i.id !== item.id)
                                  )
                                }
                                className="opacity-70 hover:opacity-100"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Connected Exits */}
                    <div
                      className="pt-2.5 border-t space-y-1.5"
                      style={{ borderColor: 'var(--pg-border-subtle)' }}
                    >
                      <div
                        className="text-[10px] font-mono uppercase"
                        style={{ color: 'var(--pg-text-muted)' }}
                      >
                        Connected Exits ({sandboxConnectedExits.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {sandboxConnectedExits.map((ex) => (
                          <button
                            key={ex.id}
                            type="button"
                            onClick={() => {
                              sfx.playClick(1.02);
                              setActionInput(`slip quietly into ${ex.name}`);
                            }}
                            className="text-[11px] px-2.5 py-1 rounded-md border transition-colors"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border)',
                              color: 'var(--pg-text)',
                            }}
                          >
                            → {ex.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </article>
                </div>

                {/* RIGHT COLUMN: OPEN-TEXT COMPILER, PRE-ROLL CONTRACT & LIVE RESOLUTION */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Action Input Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleCompileAction();
                    }}
                    className="rounded-xl border p-4 space-y-3"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                    }}
                  >
                    <div>
                      <h3 className="text-sm font-semibold">Open-Text Action Compiler</h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                        Tests negation & restraint extraction, grounded entity locks, semantic scoring, and affordance physics.
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={actionInput}
                        onChange={(e) => setActionInput(e.target.value)}
                        placeholder="Type ANY action… e.g. aim at their head from cover without firing"
                        aria-label="Freeform action text"
                        data-testid="sandbox-action-input"
                        className="flex-1 min-h-[40px] px-3 rounded-lg border text-xs"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                      <button
                        type="submit"
                        data-testid="sandbox-compile-btn"
                        disabled={!actionInput.trim()}
                        className="min-h-[40px] px-4 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--pg-accent)',
                          color: 'var(--pg-accent-fg)',
                        }}
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>Compile Action</span>
                      </button>
                    </div>

                    {/* Context-aware quick test buttons */}
                    <div className="flex flex-wrap gap-1.5">
                      {(() => {
                        const firstActor = sandboxLocalActors[0];
                        const firstExit = sandboxConnectedExits[0];
                        const samples: string[] = [];
                        if (firstActor) {
                          samples.push(
                            `aim at ${firstActor.name.split(' ')[0]}'s head from cover without firing`
                          );
                          samples.push(
                            `blackmail ${firstActor.name} with leverage to force surrender`
                          );
                        } else {
                          samples.push('hide in dark cover and watch the hatch without firing');
                        }
                        if (
                          sandboxNode.tags.includes('ventable') ||
                          sandboxNode.tags.includes('pressurized')
                        ) {
                          samples.push('blow the manual seal and vent the compartment');
                        } else if (
                          sandboxNode.tags.includes('flammable') ||
                          sandboxNode.tags.includes('conductive')
                        ) {
                          samples.push('short the conductive relays and trigger a blackout');
                        } else {
                          samples.push('search the room for hidden clues and local rumors');
                        }
                        if (firstExit) {
                          samples.push(`slip quietly into ${firstExit.name}`);
                        }
                        return samples.map((sample) => (
                          <button
                            key={sample}
                            type="button"
                            onClick={() => {
                              setActionInput(sample);
                              void handleCompileAction(sample);
                            }}
                            className="text-[11px] px-2 py-1 rounded-md border text-left"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border-subtle)',
                              color: 'var(--pg-text-muted)',
                            }}
                          >
                            “{sample}”
                          </button>
                        ));
                      })()}
                    </div>
                  </form>

                  {/* Pre-Roll Confirmation Card */}
                  {compiledContract && (
                    <article
                      className="rounded-xl border p-4 space-y-3.5"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-accent)',
                      }}
                      data-testid="sandbox-preroll-card"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="text-[11px] font-mono font-bold px-2 py-0.5 rounded"
                              style={{
                                backgroundColor: 'var(--pg-accent)',
                                color: 'var(--pg-accent-fg)',
                              }}
                              data-testid="sandbox-contract-primitive"
                            >
                              {compiledContract.primitive}
                            </span>
                            <span
                              className="text-[11px] font-mono px-2 py-0.5 rounded border"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: 'var(--pg-border)',
                                color: 'var(--pg-text)',
                              }}
                            >
                              CHECK: {compiledContract.skill.toUpperCase()}
                            </span>
                            <span
                              className="text-[10px] font-mono px-2 py-0.5 rounded border"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: compiledContract.hostile
                                  ? 'var(--pg-danger)'
                                  : 'var(--pg-success)',
                                color: compiledContract.hostile
                                  ? 'var(--pg-danger)'
                                  : 'var(--pg-success)',
                              }}
                              data-testid="sandbox-contract-hostile"
                            >
                              {compiledContract.hostile ? 'HOSTILE' : 'NON-HOSTILE'}
                            </span>
                            <span
                              className="text-[10px] font-mono"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              {Math.round(compiledContract.confidence * 100)}% conf ·{' '}
                              {compiledContract.engineMode}
                            </span>
                          </div>

                          <div
                            className="text-[11px] font-mono flex flex-wrap gap-x-3 gap-y-0.5"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            <span>
                              Target:{' '}
                              <strong style={{ color: 'var(--pg-text)' }}>
                                {compiledContract.targetActorId
                                  ? actorById.get(compiledContract.targetActorId)?.name ??
                                    compiledContract.targetActorId
                                  : compiledContract.targetExitId
                                    ? `Exit → ${nodeById.get(compiledContract.targetExitId)?.name ?? compiledContract.targetExitId}`
                                    : 'Environment / Room'}
                              </strong>
                            </span>
                            {compiledContract.usedAssetId && (
                              <span>
                                Asset:{' '}
                                <strong style={{ color: 'var(--pg-accent)' }}>
                                  {assetById.get(compiledContract.usedAssetId)?.name ??
                                    playerInventory.find((i) => i.id === compiledContract.usedAssetId)
                                      ?.name ??
                                    compiledContract.usedAssetId}
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className="text-2xl font-mono font-bold tabular-nums leading-none"
                            style={{ color: 'var(--pg-accent)' }}
                            data-testid="sandbox-final-chance"
                          >
                            {compiledContract.finalChance}%
                          </div>
                          <div
                            className="text-[10px] font-mono mt-0.5"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            d100 roll-under
                          </div>
                        </div>
                      </div>

                      {/* Restraints Extracted (if any) */}
                      {compiledContract.restraints &&
                        compiledContract.restraints.strippedClauses.length > 0 && (
                          <div
                            className="text-[11px] font-mono rounded-lg border px-2.5 py-1.5"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border-subtle)',
                              color: 'var(--pg-text-muted)',
                            }}
                          >
                            Restraints active:{' '}
                            {compiledContract.restraints.holdFire ? '[holdFire] ' : ''}
                            {compiledContract.restraints.stealthy ? '[stealthy] ' : ''}
                            {compiledContract.restraints.nonLethal ? '[nonLethal] ' : ''}
                            {compiledContract.restraints.stayInRoom ? '[stayInRoom] ' : ''}
                            — stripped: “{compiledContract.restraints.strippedClauses.join(', ')}”
                          </div>
                        )}

                      {/* Modifier Breakdown Pills */}
                      <div className="flex flex-wrap gap-1.5">
                        <span
                          className="text-[11px] font-mono px-2 py-0.5 rounded-md border"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-border)',
                            color: 'var(--pg-text-muted)',
                          }}
                        >
                          Base {compiledContract.baseChance}%
                        </span>
                        {compiledContract.modifiers.map((mod, idx) => (
                          <span
                            key={`${mod.label}-${idx}`}
                            className="text-[11px] font-mono px-2 py-0.5 rounded-md border"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor:
                                mod.delta >= 0 ? 'var(--pg-success)' : 'var(--pg-danger)',
                              color: mod.delta >= 0 ? 'var(--pg-success)' : 'var(--pg-danger)',
                            }}
                          >
                            {mod.label} {mod.delta >= 0 ? `+${mod.delta}%` : `${mod.delta}%`}
                          </span>
                        ))}
                      </div>

                      {/* Affordance Chain */}
                      <div className="space-y-1">
                        <div
                          className="text-[10px] font-mono uppercase"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Affordance Chain
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {compiledContract.affordanceChain.map((step, i) => (
                            <span
                              key={i}
                              className="text-[11px] px-2.5 py-1 rounded-md border"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: 'var(--pg-border)',
                                color: 'var(--pg-text)',
                              }}
                            >
                              {step}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* On Success & Fail-Forward Previews */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div
                          className="rounded-lg border p-2.5 space-y-1"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-success)',
                          }}
                        >
                          <div
                            className="text-[10px] font-mono uppercase font-semibold"
                            style={{ color: 'var(--pg-success)' }}
                          >
                            On Success (≤ {compiledContract.finalChance})
                          </div>
                          <p className="text-xs leading-snug">{compiledContract.successPreview}</p>
                        </div>

                        <div
                          className="rounded-lg border p-2.5 space-y-1"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-warning)',
                          }}
                        >
                          <div
                            className="text-[10px] font-mono uppercase font-semibold"
                            style={{ color: 'var(--pg-warning)' }}
                          >
                            Fail-Forward (&gt; {compiledContract.finalChance})
                          </div>
                          <p className="text-xs leading-snug">
                            {compiledContract.failForwardPreview}
                          </p>
                        </div>
                      </div>

                      {/* Quick 1-Tap Inline Overrides */}
                      <div
                        className="pt-2.5 border-t space-y-2"
                        style={{ borderColor: 'var(--pg-border-subtle)' }}
                      >
                        <div
                          className="text-[10px] font-mono uppercase"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Quick 1-Tap Overrides (Primitive / Target)
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {ACTION_PRIMITIVES.map((prim) => {
                            const selected = compiledContract.primitive === prim;
                            return (
                              <button
                                key={prim}
                                type="button"
                                data-testid={`sandbox-override-prim-${prim}`}
                                onClick={() => applyInlineOverride({ primitive: prim })}
                                className="text-[10px] font-mono px-2 py-1 rounded border transition-colors"
                                style={{
                                  backgroundColor: selected
                                    ? 'var(--pg-accent)'
                                    : 'var(--pg-bg)',
                                  borderColor: selected
                                    ? 'var(--pg-accent)'
                                    : 'var(--pg-border)',
                                  color: selected
                                    ? 'var(--pg-accent-fg)'
                                    : 'var(--pg-text-muted)',
                                }}
                              >
                                {PRIMITIVE_SHORT_LABELS[prim]}
                              </button>
                            );
                          })}
                        </div>

                        {sandboxLocalActors.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className="text-[10px] font-mono mr-1"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              Target:
                            </span>
                            {sandboxLocalActors.map((act) => {
                              const selected = compiledContract.targetActorId === act.id;
                              return (
                                <button
                                  key={act.id}
                                  type="button"
                                  onClick={() =>
                                    applyInlineOverride({ targetActorId: act.id })
                                  }
                                  className="text-[10px] font-mono px-2 py-0.5 rounded border"
                                  style={{
                                    backgroundColor: selected
                                      ? 'var(--pg-accent)'
                                      : 'var(--pg-bg)',
                                    borderColor: selected
                                      ? 'var(--pg-accent)'
                                      : 'var(--pg-border)',
                                    color: selected
                                      ? 'var(--pg-accent-fg)'
                                      : 'var(--pg-text-muted)',
                                  }}
                                >
                                  {act.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Primary Roll CTA */}
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          data-testid="sandbox-roll-btn"
                          onClick={handleRollAndResolve}
                          className="min-h-[40px] px-5 rounded-lg text-xs font-bold inline-flex items-center gap-2"
                          style={{
                            backgroundColor: 'var(--pg-accent)',
                            color: 'var(--pg-accent-fg)',
                          }}
                        >
                          <Dices className="w-4 h-4" />
                          <span>Roll d100 & Resolve</span>
                        </button>
                      </div>
                    </article>
                  )}

                  {/* Last Roll Resolution & Off-Screen Faction Tick */}
                  {lastResolution && (
                    <article
                      className="rounded-xl border p-4 space-y-3"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: lastResolution.succeeded
                          ? 'var(--pg-success)'
                          : 'var(--pg-danger)',
                      }}
                      data-testid="sandbox-resolution-card"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-xs font-mono font-bold px-2.5 py-0.5 rounded"
                            style={{
                              backgroundColor: lastResolution.succeeded
                                ? 'var(--pg-success)'
                                : 'var(--pg-danger)',
                              color: '#0b0e14',
                            }}
                          >
                            {lastResolution.tier.replace(/_/g, ' ')}
                          </span>
                          <span className="text-xs font-mono tabular-nums">
                            Rolled <strong>{lastResolution.roll}</strong> vs{' '}
                            <strong>{lastResolution.finalChance}%</strong>
                          </span>
                        </div>
                        <span
                          className="text-[11px] font-mono"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          World now at Tick {lastResolution.world.tick}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div
                          className="text-[10px] font-mono uppercase"
                          style={{ color: 'var(--pg-text-muted)' }}
                        >
                          Immediate World Mutations
                        </div>
                        <ul className="space-y-1 text-xs leading-snug">
                          {lastResolution.playerMutations.map((mut, idx) => (
                            <li key={idx}>• {mut}</li>
                          ))}
                        </ul>
                      </div>

                      {lastResolution.offscreenEvent && (
                        <div
                          className="rounded-lg border p-3 space-y-1"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-border)',
                          }}
                          data-testid="sandbox-offscreen-tick"
                        >
                          <div
                            className="text-[10px] font-mono uppercase flex items-center justify-between gap-2"
                            style={{ color: 'var(--pg-accent)' }}
                          >
                            <span>
                              Off-Screen World Tick ({cartridge.tickUnitLabel}{' '}
                              {lastResolution.offscreenEvent.tick} ·{' '}
                              {lastResolution.offscreenEvent.type})
                            </span>
                            <span style={{ color: 'var(--pg-text-muted)' }}>
                              {nodeById.get(lastResolution.offscreenEvent.locationId)?.name ??
                                lastResolution.offscreenEvent.locationId}
                            </span>
                          </div>
                          <p className="text-xs leading-snug">
                            {lastResolution.offscreenEvent.summary}
                          </p>
                        </div>
                      )}
                    </article>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
