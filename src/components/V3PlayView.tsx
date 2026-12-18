import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Backpack,
  Compass,
  Crosshair,
  Crown,
  Dices,
  Eye,
  FileText,
  Flame,
  Heart,
  Info,
  KeyRound,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Network,
  Package,
  Send,
  Settings,
  Shield,
  Skull,
  Sparkles,
  Swords,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { AppSettings, DiceMode } from '../types/game';
import { sfx } from '../audio/sfx';
import {
  recompileContractWithOverride,
  type PreRollContract,
} from '../sim/actionCompiler';
import type { AssetKind, SimAsset, StimulusType, WorldTrackerDef } from '../sim/types';
import {
  STIMULUS_TYPES,
  extractBrainFeatures,
  recordBrainFeedback,
} from '../sim/stimulusBrain';
import { getWorldCartridge } from '../sim/cartridges';
import { compileCustomWorldBlueprint } from '../sim/worldBlueprints';
import {
  EMPIRE_DECREE_COSTS,
  V3_ARCHETYPES,
  compileV3Action,
  getDynamicRoomLeads,
  pickupFloorAsset,
  resolveV3Turn,
  runCrewDispatch,
  runEmpireDecree,
  spawnLegacySuccessor,
  type CrewDispatchAction,
  type EmpireDecreeAction,
  type V3Archetype,
  type V3CampaignState,
} from '../sim/v3Campaign';
import { saveActiveSession, saveV3Campaign } from '../storage/db';
import { WorldTrackerWidgets } from './WorldTrackerWidgets';
import { InteractiveNodeMap } from './InteractiveNodeMap';

export type V3SubTab = 'play' | 'conspiracy' | 'map' | 'ops';

interface V3PlayViewProps {
  campaign: V3CampaignState;
  settings: AppSettings;
  initialSubTab?: string;
  initialDraft?: string;
  initialPendingContract?: PreRollContract | null;
  onUpdateCampaign: (next: V3CampaignState) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenSettings: () => void;
  onOpenDevBrain: () => void;
  onSaveAndExit: () => void;
}

const STIMULUS_SHORT_LABELS: Record<StimulusType, string> = {
  STRIKE: 'Strike',
  DELIVER_CLAIM: 'Claim',
  COERCE: 'Coerce',
  OFFER_DEAL: 'Deal',
  STEALTH_POSITION: 'Stealth',
  INSPECT: 'Inspect',
  MANIPULATE_ENV: 'Env',
  TRANSFER_ITEM: 'Item',
  TRAVERSE: 'Move',
  RECOVER_PREP: 'Recover',
};

function sanitizeSubTab(raw?: string): V3SubTab {
  if (raw === 'conspiracy' || raw === 'map' || raw === 'ops') return raw;
  return 'play';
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

function tierBadgeStyle(tier: 'STREET' | 'CREW' | 'EMPIRE'): string {
  if (tier === 'EMPIRE') {
    return 'bg-amber-400/20 text-amber-200 border-amber-300/60 shadow-[0_0_12px_rgba(251,191,36,0.28)]';
  }
  if (tier === 'CREW') {
    return 'bg-cyan-400/20 text-cyan-200 border-cyan-400/55 shadow-[0_0_12px_rgba(34,211,238,0.24)]';
  }
  return 'bg-amber-600/20 text-amber-300 border-amber-500/45 shadow-[0_0_10px_rgba(217,119,6,0.2)]';
}

function outcomeBadgeStyle(tier?: string): string {
  if (tier === 'CRITICAL_HIT') return 'bg-amber-400/25 text-amber-200 border-amber-300/70';
  if (tier === 'CLEAN_HIT') return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/55';
  if (tier === 'MIXED') return 'bg-amber-500/20 text-amber-200 border-amber-400/55';
  if (tier === 'CRITICAL_FAIL') return 'bg-rose-600/30 text-rose-200 border-rose-400/70';
  return 'bg-rose-500/20 text-rose-200 border-rose-400/55';
}

function turnSpineColor(entry: V3CampaignState['log'][number]): string {
  if (entry.kind === 'LEGACY' || entry.tier === 'CRITICAL_FAIL' || entry.tier === 'MISS') {
    return '#f43f5e'; // crimson
  }
  if (entry.tier === 'CRITICAL_HIT' || entry.kind === 'DECREE') {
    return '#fbbf24'; // gold
  }
  if (entry.tier === 'CLEAN_HIT') {
    return '#10b981'; // emerald
  }
  if (entry.tier === 'MIXED') {
    return '#f59e0b'; // amber
  }
  return 'var(--pg-accent)';
}

function affordancePillColor(tag: string): string {
  if (tag === 'flammable' || tag === 'lethal' || tag === 'pressurized' || tag === 'ventable') {
    return 'bg-rose-500/14 text-rose-300 border-rose-500/40';
  }
  if (tag === 'conductive' || tag === 'sealed' || tag === 'fortified' || tag === 'dark') {
    return 'bg-sky-500/14 text-sky-300 border-sky-500/40';
  }
  if (tag === 'black_market' || tag === 'supply_hub' || tag === 'leverage' || tag === 'corruptible') {
    return 'bg-amber-500/14 text-amber-300 border-amber-500/40';
  }
  return 'bg-emerald-500/14 text-emerald-300 border-emerald-500/40';
}

const GENRE_THEME_ACCENTS: Record<string, { bar: string; tint: string }> = {
  'noir-crime': { bar: '#ef4444', tint: 'rgba(239, 68, 68, 0.08)' },
  'dark-fantasy': { bar: '#f59e0b', tint: 'rgba(245, 158, 11, 0.09)' },
  'hard-scifi': { bar: '#38bdf8', tint: 'rgba(56, 189, 248, 0.09)' },
  'neon-vice': { bar: '#ec4899', tint: 'rgba(236, 72, 153, 0.09)' },
  'espionage-slate': { bar: '#2dd4bf', tint: 'rgba(45, 212, 191, 0.08)' },
  'wartime-brass': { bar: '#d97706', tint: 'rgba(217, 119, 6, 0.09)' },
  'aether-brass': { bar: '#a855f7', tint: 'rgba(168, 85, 247, 0.09)' },
};

const FACTION_RING_COLORS = ['#eab308', '#38bdf8', '#f43f5e', '#10b981', '#a855f7', '#f97316'];

function legalityBadgeStyle(legality?: SimAsset['legality']): { label: string; cls: string } {
  if (legality === 'CONTRABAND') {
    return {
      label: 'Contraband',
      cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    };
  }
  if (legality === 'RESTRICTED') {
    return {
      label: 'Restricted',
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    };
  }
  return {
    label: 'Legal',
    cls: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35',
  };
}

function renderAssetIcon(kind: AssetKind) {
  switch (kind) {
    case 'WEAPON':
      return <Swords className="w-3.5 h-3.5 text-rose-300 shrink-0" />;
    case 'KEY':
      return <KeyRound className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
    case 'LEDGER':
    case 'DEED':
    case 'INTEL':
      return <FileText className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
    case 'ARCANA':
      return <Flame className="w-3.5 h-3.5 text-violet-300 shrink-0" />;
    case 'CONSUMABLE':
      return <Zap className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
    default:
      return <Package className="w-3.5 h-3.5 text-amber-200 shrink-0" />;
  }
}

function extractTrackerDeltas(
  mutations: string[],
  trackers?: WorldTrackerDef[]
): Array<{ label: string; delta: string; positive: boolean }> {
  if (!trackers || trackers.length === 0) return [];
  const found: Array<{ label: string; delta: string; positive: boolean }> = [];
  for (const line of mutations) {
    for (const tr of trackers) {
      if (line.toLowerCase().includes(tr.label.toLowerCase())) {
        const match = line.match(/([+-]\d+(?:\.\d+)?)/);
        if (match) {
          found.push({
            label: tr.label,
            delta: match[1],
            positive: match[1].startsWith('+'),
          });
        }
      }
    }
  }
  return found.slice(0, 3);
}

export function V3PlayView({
  campaign,
  settings,
  initialSubTab,
  initialDraft,
  initialPendingContract,
  onUpdateCampaign,
  onUpdateSettings,
  onOpenSettings,
  onOpenDevBrain,
  onSaveAndExit,
}: V3PlayViewProps) {
  const [subTab, setSubTab] = useState<V3SubTab>(() => sanitizeSubTab(initialSubTab));
  const [draftInput, setDraftInput] = useState<string>(initialDraft ?? '');
  const [pendingContract, setPendingContract] = useState<PreRollContract | null>(
    initialPendingContract ?? null
  );
  const [pendingRawInput, setPendingRawInput] = useState<string>(initialDraft ?? '');
  const [predictedStimulus, setPredictedStimulus] = useState<StimulusType | null>(
    initialPendingContract?.stimulus ?? null
  );
  const [overrodeStimulus, setOverrodeStimulus] = useState(false);

  // Tactile feedback states
  const [consoleShakeKey, setConsoleShakeKey] = useState(0);
  const [cardShakeKey, setCardShakeKey] = useState(0);
  const [claimedToast, setClaimedToast] = useState<string | null>(null);
  const [selectedActorId, setSelectedActorId] = useState<string | null>(null);

  // Trailing damage ghost Vitality bar
  const [ghostVitality, setGhostVitality] = useState<number>(campaign.player.vitality);
  useEffect(() => {
    if (campaign.player.vitality < ghostVitality) {
      const t = window.setTimeout(() => {
        setGhostVitality(campaign.player.vitality);
      }, 420);
      return () => window.clearTimeout(t);
    }
    setGhostVitality(campaign.player.vitality);
    return undefined;
  }, [campaign.player.vitality, ghostVitality]);

  // Dice roll presentation state (virtual 3D percentile animation OR physical number entry)
  const [rollingAnim, setRollingAnim] = useState<{
    tens: number;
    ones: number;
    active: boolean;
  } | null>(null);
  const [physicalInput, setPhysicalInput] = useState('');
  const rollIntervalRef = useRef<number | null>(null);
  const rollCommitTimerRef = useRef<number | null>(null);

  // Crew & Empire Ops selectors
  const [selectedCrewId, setSelectedCrewId] = useState<string>('');
  const [selectedOpNodeId, setSelectedOpNodeId] = useState<string>('');
  const [selectedDecreeFactionId, setSelectedDecreeFactionId] = useState<string>('');

  // Permadeath successor form state
  const [successorName, setSuccessorName] = useState('');
  const [successorArchetype, setSuccessorArchetype] = useState<V3Archetype>('Infiltrator');

  const feedEndRef = useRef<HTMLDivElement | null>(null);

  // Refs for instant lifecycle flush on visibilitychange / pagehide
  const latestCampaignRef = useRef(campaign);
  const latestSubTabRef = useRef(subTab);
  const latestDraftRef = useRef(draftInput);
  const latestContractRef = useRef(pendingContract);

  latestCampaignRef.current = campaign;
  latestSubTabRef.current = subTab;
  latestDraftRef.current = draftInput;
  latestContractRef.current = pendingContract;

  // Clean up any dice timers on unmount
  useEffect(() => {
    return () => {
      if (rollIntervalRef.current !== null) window.clearInterval(rollIntervalRef.current);
      if (rollCommitTimerRef.current !== null) window.clearTimeout(rollCommitTimerRef.current);
    };
  }, []);

  const flushSessionSnapshot = useCallback(() => {
    const camp = latestCampaignRef.current;
    saveActiveSession({
      activeSlotId: camp.slotId,
      version: 3,
      activeSubTab: latestSubTabRef.current,
      draftInput: latestDraftRef.current,
      pendingContract: latestContractRef.current,
      updatedAt: Date.now(),
    });
  }, []);

  useEffect(() => {
    flushSessionSnapshot();
  }, [subTab, pendingContract, campaign.updatedAt, campaign.slotId, flushSessionSnapshot]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      flushSessionSnapshot();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draftInput, flushSessionSnapshot]);

  useEffect(() => {
    const handleFlush = () => {
      flushSessionSnapshot();
      void saveV3Campaign(latestCampaignRef.current);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        handleFlush();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleFlush);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleFlush);
    };
  }, [flushSessionSnapshot]);

  const prevLogLenRef = useRef<number>(campaign.log.length);

  useEffect(() => {
    // Scroll to top when switching tabs so 3D Trackers / Interactive Map are framed cleanly
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [subTab]);

  useEffect(() => {
    // Only auto-scroll the chronicle when a NEW turn entry is appended during play
    if (subTab === 'play' && campaign.log.length > prevLogLenRef.current) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    prevLogLenRef.current = campaign.log.length;
  }, [campaign.log.length, subTab]);

  const cartridge = useMemo(
    () =>
      campaign.customWorldConfig
        ? compileCustomWorldBlueprint(campaign.customWorldConfig)
        : getWorldCartridge(campaign.world.cartridgeId),
    [campaign.customWorldConfig, campaign.world.cartridgeId]
  );

  const currencySymbol = cartridge.currencySymbol ?? '¢';
  const genreAccent =
    (cartridge.genreTheme && GENRE_THEME_ACCENTS[cartridge.genreTheme]) || null;

  const factionRingColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    campaign.world.factions.forEach((f, idx) => {
      map[f.id] = FACTION_RING_COLORS[idx % FACTION_RING_COLORS.length];
    });
    return map;
  }, [campaign.world.factions]);

  const currentNode = useMemo(
    () =>
      campaign.world.nodes.find((n) => n.id === campaign.player.currentNodeId) ??
      campaign.world.nodes[0],
    [campaign.world.nodes, campaign.player.currentNodeId]
  );

  useEffect(() => {
    setSelectedActorId(null);
  }, [currentNode.id]);

  const canLaunderHere = useMemo(
    () =>
      currentNode.tags.includes('black_market') ||
      currentNode.tags.includes('corruptible') ||
      currentNode.tags.includes('supply_hub'),
    [currentNode.tags]
  );

  const localActors = useMemo(
    () =>
      campaign.world.actors.filter(
        (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
      ),
    [campaign.world.actors, currentNode.id]
  );

  const connectedExits = useMemo(
    () =>
      currentNode.connections
        .map((id) => campaign.world.nodes.find((n) => n.id === id))
        .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    [currentNode.connections, campaign.world.nodes]
  );

  const floorAssets = useMemo(
    () =>
      campaign.world.assets.filter(
        (a) => a.locationId === currentNode.id && a.ownerActorId === null
      ),
    [campaign.world.assets, currentNode.id]
  );

  const roomLeads = useMemo(() => {
    const raw = getDynamicRoomLeads(campaign);
    return raw.map((lead) => {
      if (
        /short the conductive relays/i.test(lead) &&
        !currentNode.tags.includes('conductive')
      ) {
        if (
          currentNode.tags.includes('pressurized') ||
          currentNode.tags.includes('ventable')
        ) {
          return `Vent the pressurized seals in ${currentNode.name} to break security`;
        }
        if (currentNode.tags.includes('flammable')) {
          return `Rig a flash-fire hazard in ${currentNode.name} to scatter patrols`;
        }
        return `Gather local rumors and intel around ${currentNode.name}`;
      }
      return lead;
    });
  }, [campaign, currentNode.name, currentNode.tags]);

  const knownRumors = useMemo(() => {
    const knownSet = new Set(campaign.player.knownRumorIds);
    return campaign.world.rumors.filter((r) => knownSet.has(r.id));
  }, [campaign.world.rumors, campaign.player.knownRumorIds]);

  const crewMembers = useMemo(
    () =>
      campaign.player.crewActorIds
        .map((id) => campaign.world.actors.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a && a.alive && a.status !== 'DEAD')),
    [campaign.player.crewActorIds, campaign.world.actors]
  );

  const diceMode: DiceMode = settings.diceMode === 'physical' ? 'physical' : 'virtual-3d';

  /** Synchronous < 1 ms compilation (zero ML/WASM allocation on mobile!) */
  const handleCompileInput = (
    rawText: string,
    override?: {
      overrideStimulus?: StimulusType;
      overrideTargetActorId?: string | null;
      overrideTargetExitId?: string | null;
    }
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed || campaign.status !== 'ALIVE') return;

    // Secret developer command: /dev_brain or /dev opens DevBrainModal without spending a turn
    const lowerCmd = trimmed.toLowerCase();
    if (lowerCmd === '/dev_brain' || lowerCmd === '/dev') {
      setDraftInput('');
      setPendingContract(null);
      sfx.playChime();
      onOpenDevBrain();
      return;
    }

    sfx.playClick(1.06);
    const compiled = compileV3Action(campaign, trimmed, override);
    setPendingRawInput(trimmed);
    setPendingContract(compiled);
    setPredictedStimulus(compiled.stimulus ?? null);
    setOverrodeStimulus(false);
    setPhysicalInput('');

    if (compiled.feasibility === 'NO_TARGET_PRESENT' || compiled.feasibility === 'SELF_TARGETED') {
      sfx.playDangerPulse();
      setCardShakeKey((k) => k + 1);
    }
  };

  const handleOverrideContract = (patch: {
    overrideStimulus?: StimulusType;
    overrideTargetActorId?: string | null;
    overrideTargetExitId?: string | null;
  }) => {
    if (!pendingContract) return;
    const baseInput = pendingRawInput || draftInput || 'take action';
    const next = recompileContractWithOverride(
      campaign.world,
      pendingContract,
      patch.overrideStimulus,
      patch.overrideTargetActorId,
      campaign.player.currentNodeId,
      {
        skills: campaign.player.skills,
        inventory: campaign.player.inventory,
        vitality: campaign.player.vitality,
        maxVitality: campaign.player.maxVitality,
        knownRumorIds: campaign.player.knownRumorIds,
        crewActorIds: campaign.player.crewActorIds,
        tacticalAdvantage: campaign.player.activeSetup
          ? {
              label: campaign.player.activeSetup.label,
              delta: campaign.player.activeSetup.bonus,
              targetActorId: campaign.player.activeSetup.targetActorId ?? null,
            }
          : null,
      },
      {
        rawInput: baseInput,
        overrideTargetExitId: patch.overrideTargetExitId,
      }
    );
    setPendingContract(next);
    if (patch.overrideStimulus && predictedStimulus && patch.overrideStimulus !== predictedStimulus) {
      setOverrodeStimulus(true);
    } else if (patch.overrideStimulus && patch.overrideStimulus === predictedStimulus) {
      setOverrodeStimulus(false);
    }
    sfx.playClick(1.12);
  };

  const commitRollValue = useCallback(
    (rollVal: number) => {
      if (
        !pendingContract ||
        pendingContract.feasibility === 'NO_TARGET_PRESENT' ||
        pendingContract.feasibility === 'AMBIGUOUS_INTENT'
      ) {
        return;
      }
      const clamped = Math.max(1, Math.min(100, Math.round(rollVal)));

      // Silent Anti-Rot GOLD Learning when player manually overrode predicted stimulus
      if (
        overrodeStimulus &&
        predictedStimulus &&
        pendingContract.stimulus &&
        pendingContract.stimulus !== predictedStimulus &&
        pendingContract.anonymizedSkeleton
      ) {
        void recordBrainFeedback({
          id: `gold_${Date.now()}`,
          skeleton: pendingContract.anonymizedSkeleton,
          features: extractBrainFeatures(pendingContract.anonymizedSkeleton, []),
          predicted: predictedStimulus,
          confirmed: pendingContract.stimulus,
          tier: 'GOLD',
          timestamp: Date.now(),
        });
      }

      const nextState = resolveV3Turn(
        campaign,
        pendingContract,
        clamped,
        pendingRawInput || draftInput || pendingContract.stimulus || pendingContract.primitive
      );
      const latestEntry = nextState.log[nextState.log.length - 1];
      if (
        nextState.status === 'DEAD' ||
        latestEntry?.tier === 'MISS' ||
        latestEntry?.tier === 'CRITICAL_FAIL' ||
        pendingContract.feasibility === 'SELF_TARGETED'
      ) {
        sfx.playDangerPulse();
        setConsoleShakeKey((k) => k + 1);
      } else {
        sfx.playChime();
      }
      setPendingContract(null);
      setPredictedStimulus(null);
      setOverrodeStimulus(false);
      setDraftInput('');
      setPendingRawInput('');
      setPhysicalInput('');
      setRollingAnim(null);
      onUpdateCampaign(nextState);
    },
    [
      campaign,
      pendingContract,
      pendingRawInput,
      draftInput,
      overrodeStimulus,
      predictedStimulus,
      onUpdateCampaign,
    ]
  );

  const handleVirtualRoll = () => {
    if (
      !pendingContract ||
      rollingAnim?.active ||
      pendingContract.feasibility === 'NO_TARGET_PRESENT' ||
      pendingContract.feasibility === 'AMBIGUOUS_INTENT'
    ) {
      return;
    }
    const finalRoll = Math.floor(Math.random() * 100) + 1;
    const finalTens = finalRoll === 100 ? 0 : Math.floor(finalRoll / 10) * 10;
    const finalOnes = finalRoll % 10;
    sfx.playClick(0.95);

    let step = 0;
    const totalSteps = 7;
    setRollingAnim({ tens: 0, ones: 0, active: true });
    if (rollIntervalRef.current !== null) window.clearInterval(rollIntervalRef.current);
    rollIntervalRef.current = window.setInterval(() => {
      step += 1;
      if (step < totalSteps) {
        setRollingAnim({
          tens: Math.floor(Math.random() * 10) * 10,
          ones: Math.floor(Math.random() * 10),
          active: true,
        });
      } else {
        if (rollIntervalRef.current !== null) {
          window.clearInterval(rollIntervalRef.current);
          rollIntervalRef.current = null;
        }
        setRollingAnim({ tens: finalTens, ones: finalOnes, active: false });
        rollCommitTimerRef.current = window.setTimeout(() => {
          commitRollValue(finalRoll);
        }, 210);
      }
    }, 48);
  };

  const handlePhysicalSubmit = () => {
    if (
      pendingContract?.feasibility === 'NO_TARGET_PRESENT' ||
      pendingContract?.feasibility === 'AMBIGUOUS_INTENT'
    ) {
      return;
    }
    const val = Number.parseInt(physicalInput, 10);
    if (Number.isNaN(val) || val < 1 || val > 100) return;
    commitRollValue(val);
  };

  const handleLogFlavorBeat = () => {
    if (!pendingContract) return;
    const rawText = (pendingRawInput || draftInput || 'Paused and took in the room.').trim();
    const now = Date.now();
    const flavorEntry: V3CampaignState['log'][number] = {
      id: `v3-flavor-${now}`,
      turn: campaign.turn,
      tick: campaign.world.tick,
      nodeId: currentNode.id,
      nodeName: currentNode.name,
      kind: 'SYSTEM',
      playerInput: rawText,
      mutations: [`Flavor beat in ${currentNode.name} — no world state or clock changed.`],
      timestamp: now,
    };
    sfx.playClick(1.02);
    setPendingContract(null);
    setPredictedStimulus(null);
    setOverrodeStimulus(false);
    setDraftInput('');
    setPendingRawInput('');
    setPhysicalInput('');
    onUpdateCampaign({
      ...campaign,
      log: [...campaign.log, flavorEntry].slice(-80),
      updatedAt: now,
    });
  };

  const handlePickupAsset = (assetId: string, assetName: string) => {
    sfx.playChime();
    setClaimedToast(`+ Claimed ${assetName}`);
    window.setTimeout(() => setClaimedToast(null), 1800);
    onUpdateCampaign(pickupFloorAsset(campaign, assetId));
  };

  const handleCrewDispatch = (action: CrewDispatchAction) => {
    const crewId = selectedCrewId || crewMembers[0]?.id || 'crew_auto';
    const targetId =
      action === 'FORTIFY_NODE'
        ? selectedOpNodeId || campaign.player.ownedNodeIds[0] || currentNode.id
        : selectedOpNodeId || connectedExits[0]?.id || currentNode.id;
    sfx.playChime();
    onUpdateCampaign(runCrewDispatch(campaign, action, crewId, targetId));
  };

  const handleEmpireDecree = (decree: EmpireDecreeAction) => {
    const targetId =
      decree === 'BLOCKADE_HUB' || decree === 'SPONSOR_COUP'
        ? selectedDecreeFactionId || campaign.world.factions[0]?.id || ''
        : selectedOpNodeId || currentNode.id;
    sfx.playChime();
    onUpdateCampaign(runEmpireDecree(campaign, decree, targetId));
  };

  const handleSpawnSuccessor = () => {
    const name = successorName.trim() || 'Kaelen Rook';
    sfx.playChime();
    const reborn = spawnLegacySuccessor(campaign, name, successorArchetype);
    setSuccessorName('');
    setPendingContract(null);
    setDraftInput('');
    setSubTab('play');
    onUpdateCampaign(reborn);
  };

  const handleToggleDiceMode = () => {
    const nextMode: DiceMode = diceMode === 'virtual-3d' ? 'physical' : 'virtual-3d';
    sfx.playClick(1.1);
    onUpdateSettings({ ...settings, diceMode: nextMode });
  };

  const handleExplicitExit = async () => {
    sfx.playClick(0.95);
    await saveV3Campaign(latestCampaignRef.current);
    onSaveAndExit();
  };

  // Resolve Bound Slots display names for Pre-Roll Confirmation Card
  const boundSlots = useMemo(() => {
    if (!pendingContract) return null;
    const stimulusLabel = pendingContract.stimulus ?? 'INSPECT';
    let targetLabel = 'None';
    if (pendingContract.slots?.targetKind === 'SELF' || pendingContract.feasibility === 'SELF_TARGETED') {
      targetLabel = 'Self (YOU)';
    } else if (pendingContract.targetActorId) {
      targetLabel =
        campaign.world.actors.find((a) => a.id === pendingContract.targetActorId)?.name ??
        pendingContract.targetActorId;
    } else if (pendingContract.targetExitId) {
      targetLabel =
        campaign.world.nodes.find((n) => n.id === pendingContract.targetExitId)?.name ??
        pendingContract.targetExitId;
    } else if (pendingContract.slots?.missingTargetLabel) {
      targetLabel = `${pendingContract.slots.missingTargetLabel} (Absent)`;
    } else if (pendingContract.slots?.targetKind === 'ENV') {
      targetLabel = currentNode.name;
    }

    const subjectActor = pendingContract.slots?.subjectActorId
      ? campaign.world.actors.find((a) => a.id === pendingContract.slots?.subjectActorId)
      : null;

    const proofAsset = pendingContract.slots?.proofAssetId
      ? campaign.player.inventory.find((i) => i.id === pendingContract.slots?.proofAssetId)
      : null;

    return {
      action: stimulusLabel,
      target: targetLabel,
      about: subjectActor?.name ?? null,
      proof: proofAsset?.name ?? 'None',
    };
  }, [pendingContract, campaign.world.actors, campaign.world.nodes, campaign.player.inventory, currentNode.name]);

  const vitPct = Math.max(
    0,
    Math.min(100, Math.round((campaign.player.vitality / Math.max(1, campaign.player.maxVitality)) * 100))
  );
  const ghostVitPct = Math.max(
    vitPct,
    Math.min(100, Math.round((ghostVitality / Math.max(1, campaign.player.maxVitality)) * 100))
  );
  const lowVitality = vitPct < 35;

  const latestDead = campaign.deadLineage[campaign.deadLineage.length - 1];
  const crewReady =
    campaign.player.tier !== 'STREET' &&
    campaign.player.lastCrewDispatchTurn !== campaign.turn;

  const isRollBlocked = pendingContract?.feasibility === 'NO_TARGET_PRESENT';
  const isAmbiguousIntent = pendingContract?.feasibility === 'AMBIGUOUS_INTENT';
  const isActionRollDisabled = isRollBlocked || isAmbiguousIntent;
  const isSelfTargeted = pendingContract?.feasibility === 'SELF_TARGETED';

  return (
    <div
      key={consoleShakeKey > 0 ? `console-shake-${consoleShakeKey}` : 'console-base'}
      className={`min-h-screen w-full max-w-full overflow-x-hidden flex flex-col ${
        consoleShakeKey > 0 ? 'pg-animate-shake' : ''
      }`}
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
      data-testid="v3-play-view"
    >
      {/* TACTILE STICKY TOP HUD (zero backdrop-blur for mobile Chromium RAM safety) */}
      <header
        className="sticky top-0 z-30 w-full max-w-full overflow-x-hidden border-b shadow-md"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
          borderTop: genreAccent ? `2px solid ${genreAccent.bar}` : undefined,
        }}
      >
        <div className="w-full max-w-5xl mx-auto px-3 sm:px-5 pt-2.5 pb-2.5 space-y-2 min-w-0">
          {/* Row 1: Responsive 2-row wrap on compact viewports, single row on desktop */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 max-w-full">
              <span
                className="font-sans font-bold text-sm sm:text-base tracking-tight truncate min-w-0"
                style={{ color: 'var(--pg-text)' }}
              >
                {cartridge.title}
              </span>
              <span
                className={`shrink-0 text-[10px] font-mono font-bold uppercase tracking-widest px-2 py-0.5 rounded-md border ${tierBadgeStyle(
                  campaign.player.tier
                )}`}
                data-testid="v3-tier-badge"
              >
                {campaign.player.tier}
              </span>
              <span
                className="hidden md:inline shrink-0 text-[11px] font-mono"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                Tick {campaign.world.tick}
                {campaign.world.scopeMode === 'CHRONICLE' && campaign.world.eraYearsElapsed > 0
                  ? ` · Yr ${campaign.world.eraYearsElapsed}`
                  : ''}
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 flex-wrap min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {/* Animated Vitality Bar with trailing damage ghost */}
                <div
                  className={`flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg border text-xs font-mono shrink-0 ${
                    lowVitality ? 'pg-animate-danger-pulse border-rose-500/70' : ''
                  }`}
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: lowVitality ? undefined : 'var(--pg-border)',
                  }}
                  title="Player Vitality"
                >
                  <Heart
                    className={`w-3.5 h-3.5 shrink-0 ${
                      lowVitality
                        ? 'text-rose-400'
                        : vitPct <= 60
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                    }`}
                  />
                  <div className="w-12 sm:w-20 h-2 rounded-full overflow-hidden bg-white/10 relative">
                    {/* Trailing ghost damage bar */}
                    <div
                      className="absolute inset-y-0 left-0 bg-rose-400/65 transition-all duration-500 ease-out"
                      style={{ width: `${ghostVitPct}%` }}
                    />
                    {/* Live Vitality fill */}
                    <div
                      className={`absolute inset-y-0 left-0 transition-all duration-200 ${
                        lowVitality
                          ? 'bg-rose-500'
                          : vitPct <= 60
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                      }`}
                      style={{ width: `${vitPct}%` }}
                    />
                  </div>
                  <span
                    className={`font-bold tabular-nums ${
                      lowVitality
                        ? 'text-rose-300'
                        : vitPct <= 60
                          ? 'text-amber-200'
                          : 'text-emerald-300'
                    }`}
                    data-testid="v3-vit-readout"
                  >
                    {campaign.player.vitality}
                  </span>
                </div>

                {/* Crisp Credits Pill */}
                <div
                  className="flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold text-amber-300 tabular-nums shrink-0"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border)',
                  }}
                  title="Liquid Funds"
                  data-testid="v4-currency-pill"
                >
                  <span>{formatCurrency(campaign.player.credits, currencySymbol)}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleDiceMode}
                  className="px-2 py-1 rounded-lg border text-[11px] font-mono flex items-center gap-1 cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text-muted)',
                  }}
                  title="Toggle Virtual 3D vs Physical d100 Dice"
                >
                  <Dices className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {diceMode === 'physical' ? 'Physical' : '3D d100'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="p-1.5 rounded-lg border cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text-muted)',
                  }}
                  aria-label="Open Settings"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={handleExplicitExit}
                  className="px-2 sm:px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'color-mix(in srgb, var(--pg-accent) 60%, var(--pg-border))',
                    color: 'var(--pg-text)',
                  }}
                  data-testid="v3-save-exit-btn"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Exit</span>
                </button>
              </div>
            </div>
          </div>

          {/* Row 2: Visual Segmented Pip Pressure Clocks Strip (single compact scrollable row on all viewports) */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 no-scrollbar min-w-0 max-w-full">
            {campaign.world.clocks.map((clock) => {
              const ratio = clock.current / Math.max(1, clock.max);
              const critical = clock.current >= clock.max - 1;
              const warm = !critical && ratio >= 0.5;
              const pipCount = Math.min(12, Math.max(2, clock.max));

              return (
                <div
                  key={clock.id}
                  className={`shrink-0 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
                    critical ? 'pg-animate-danger-pulse border-rose-500/70' : ''
                  }`}
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: critical
                      ? undefined
                      : warm
                        ? 'rgba(249, 115, 22, 0.45)'
                        : 'var(--pg-border)',
                  }}
                  title={clock.consequence}
                >
                  <span
                    className={`truncate max-w-[125px] sm:max-w-none ${
                      critical ? 'text-rose-300 font-semibold' : warm ? 'text-orange-300' : ''
                    }`}
                    style={!critical && !warm ? { color: 'var(--pg-text-muted)' } : undefined}
                  >
                    {clock.name}
                  </span>
                  <div className="flex items-center gap-0.5 shrink-0" aria-hidden="true">
                    {Array.from({ length: pipCount }).map((_, idx) => {
                      const filled = idx < clock.current;
                      return (
                        <span
                          key={idx}
                          className={`w-1.5 sm:w-2 h-2.5 rounded-[2px] border transition-colors ${
                            filled
                              ? critical
                                ? 'bg-rose-500 border-rose-300'
                                : warm
                                  ? 'bg-orange-400 border-orange-300'
                                  : 'bg-amber-400 border-amber-200'
                              : 'bg-white/5 border-white/15'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <span
                    className={`shrink-0 tabular-nums ${
                      critical
                        ? 'text-rose-300 font-bold'
                        : warm
                          ? 'text-orange-300 font-semibold'
                          : 'text-amber-300'
                    }`}
                  >
                    {clock.current}/{clock.max}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Row 3: 4-Tab Pill Rail */}
          <nav
            className="grid grid-cols-4 gap-1 p-1 rounded-xl border w-full min-w-0"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            aria-label="Console Tabs"
          >
            {(
              [
                { id: 'play', label: 'Play', shortLabel: 'Play', icon: Compass, count: null },
                {
                  id: 'conspiracy',
                  label: 'Intel',
                  shortLabel: 'Intel',
                  icon: Network,
                  count: knownRumors.length,
                },
                {
                  id: 'map',
                  label: 'Map',
                  shortLabel: 'Map',
                  icon: MapIcon,
                  count: campaign.player.ownedNodeIds.length || null,
                },
                {
                  id: 'ops',
                  label: 'Ops',
                  shortLabel: 'Ops',
                  icon: Backpack,
                  count: campaign.player.inventory.length || null,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    sfx.playClick(1.05);
                    setSubTab(tab.id);
                  }}
                  data-testid={`v3-tab-${tab.id}`}
                  className="py-1.5 px-1 sm:px-2 rounded-lg text-[10px] sm:text-xs font-mono flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 transition-colors cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                    color: active ? '#0b0e13' : 'var(--pg-text-muted)',
                    fontWeight: active ? 700 : 500,
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tab.shortLabel}</span>
                  {tab.count !== null && tab.count > 0 && (
                    <span
                      className="text-[10px] px-1 sm:px-1.5 py-0.2 rounded-full font-bold shrink-0"
                      style={{
                        backgroundColor: active ? 'rgba(0,0,0,0.2)' : 'rgba(255,255,255,0.09)',
                        color: active ? '#0b0e13' : 'var(--pg-text)',
                      }}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* MAIN CONTENT BODY */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-5 py-4 pb-64 min-w-0 overflow-x-hidden">
        {/* ================= PLAY TAB ================= */}
        {subTab === 'play' && (
          <div className="space-y-4 min-w-0">
            {claimedToast && (
              <div
                className="rounded-lg border px-3 py-1.5 text-xs font-mono text-emerald-200 bg-emerald-500/15 border-emerald-400/50 pg-animate-delta-float"
                role="status"
              >
                {claimedToast}
              </div>
            )}

            {/* V4 3D-SHADED DYNAMIC WORLD TRACKERS TRAY */}
            <WorldTrackerWidgets
              trackers={cartridge.trackers}
              values={campaign.worldTrackers}
              cleanCredits={campaign.player.credits}
              dirtyCredits={campaign.dirtyCredits}
              currencySymbol={currencySymbol}
              canLaunderHere={canLaunderHere}
              onQuickLaunder={() =>
                handleCompileInput('Launder dirty cash through local front')
              }
            />

            {/* LOCATION DIORAMA STAGE */}
            <section
              data-testid="v4-location-diorama"
              className="rounded-2xl p-4 space-y-3.5 pg-bevel-stage relative overflow-hidden"
              style={{
                backgroundImage: genreAccent
                  ? `radial-gradient(ellipse at top right, ${genreAccent.tint} 0%, transparent 62%)`
                  : undefined,
              }}
            >
              {/* Atmospheric Zone Header Banner */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-[10px] font-mono uppercase tracking-[0.16em] font-bold"
                      style={{ color: genreAccent?.bar ?? 'var(--pg-accent)' }}
                    >
                      {currentNode.zone}
                    </span>
                    {campaign.player.ownedNodeIds.includes(currentNode.id) && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">
                        <Crown className="w-2.5 h-2.5" />
                        YOUR TURF
                      </span>
                    )}
                    {campaign.player.activeSetup && (
                      <span className="px-2 py-0.5 rounded-md border bg-cyan-500/20 text-cyan-200 border-cyan-400/50 text-[10px] font-mono font-bold">
                        {campaign.player.activeSetup.label} +{campaign.player.activeSetup.bonus}%
                      </span>
                    )}
                  </div>
                  <h2 className="font-sans text-lg sm:text-xl font-extrabold tracking-tight text-[var(--pg-text)]">
                    {currentNode.name}
                  </h2>
                  <p
                    className="text-xs sm:text-sm leading-relaxed"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    {currentNode.description}
                  </p>
                </div>

                {/* Tactile Security Shield Gauge + Controller Pill */}
                <div className="flex flex-col sm:items-end gap-1.5 w-full sm:w-auto sm:shrink-0 min-w-0">
                  <div
                    className="rounded-xl border px-2.5 py-1.5 flex items-center gap-2.5 w-full sm:w-auto sm:min-w-[148px]"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  >
                    <Shield
                      className={`w-4 h-4 shrink-0 ${
                        currentNode.security >= 70
                          ? 'text-rose-400'
                          : currentNode.security >= 40
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                      }`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span style={{ color: 'var(--pg-text-muted)' }}>Security</span>
                        <span className="font-bold tabular-nums">{currentNode.security}%</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${currentNode.security}%`,
                            backgroundColor:
                              currentNode.security >= 70
                                ? '#f43f5e'
                                : currentNode.security >= 40
                                  ? '#f59e0b'
                                  : '#10b981',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  {currentNode.controllerFactionId && (
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-mono"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            factionRingColorMap[currentNode.controllerFactionId] ?? '#94a3b8',
                        }}
                      />
                      <span>
                        {campaign.world.factions.find(
                          (f) => f.id === currentNode.controllerFactionId
                        )?.name ?? 'Controlled'}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Pulsing Hazard Alert Strip */}
              {currentNode.hazard && (
                <div
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl border-l-4 bg-rose-500/14 border border-rose-500/40 text-xs text-rose-200 font-mono"
                  style={{ borderLeftColor: '#f43f5e' }}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 pg-danger-pulse" />
                  <span>{currentNode.hazard}</span>
                </div>
              )}

              {/* Glossy Color-Coded #affordance Pills */}
              <div className="flex flex-wrap gap-1.5">
                {currentNode.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md border shadow-xs ${affordancePillColor(
                      tag
                    )}`}
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              {/* 3D-RINGED NPC MEDALLIONS ROW */}
              <div className="space-y-2 pt-1">
                <div
                  className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em]"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    Present Here ({localActors.length})
                  </span>
                  {localActors.length > 0 && (
                    <span className="opacity-75 whitespace-nowrap">
                      <span className="sm:hidden">Tap to act</span>
                      <span className="hidden sm:inline">Tap medallion for quick actions</span>
                    </span>
                  )}
                </div>

                {localActors.length === 0 ? (
                  <div
                    className="rounded-xl border px-3 py-2.5 text-xs italic"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border-subtle)',
                      color: 'var(--pg-text-muted)',
                    }}
                  >
                    No living actors in sight — clear to inspect, loot, or slip out.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {localActors.map((act) => {
                        const isCrew = campaign.player.crewActorIds.includes(act.id);
                        const isSelected = selectedActorId === act.id;
                        const ringColor = isCrew
                          ? '#22d3ee'
                          : (act.factionId && factionRingColorMap[act.factionId]) || '#94a3b8';
                        const initials = act.name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w) => w[0])
                          .join('')
                          .toUpperCase();
                        const statusColor =
                          act.status === 'CAPTIVE'
                            ? '#f59e0b'
                            : act.status === 'HIDING'
                              ? '#38bdf8'
                              : '#10b981';

                        return (
                          <button
                            key={act.id}
                            type="button"
                            data-testid={`npc-medallion-${act.id}`}
                            onClick={() => {
                              sfx.playClick(1.08);
                              setSelectedActorId((prev) => (prev === act.id ? null : act.id));
                            }}
                            className="pg-medallion text-left rounded-xl border p-2.5 flex items-center gap-2.5 cursor-pointer"
                            style={{
                              borderColor: isSelected
                                ? 'var(--pg-accent)'
                                : isCrew
                                  ? 'rgba(34, 211, 238, 0.55)'
                                  : 'var(--pg-border)',
                            }}
                          >
                            {/* 3D Faction-Ringed Circular Medallion */}
                            <div className="relative shrink-0">
                              <div
                                className="w-10 h-10 rounded-full flex items-center justify-center font-mono text-xs font-black text-slate-100 shadow-inner"
                                style={{
                                  border: `2.5px solid ${ringColor}`,
                                  background:
                                    'radial-gradient(circle at 30% 26%, #334155 0%, #111827 72%, #070a10 100%)',
                                  boxShadow: `0 0 10px -2px ${ringColor}66`,
                                }}
                              >
                                {initials}
                              </div>
                              <span
                                className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0e131d]"
                                style={{ backgroundColor: statusColor }}
                                title={act.status}
                              />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-[var(--pg-text)] truncate">
                                  {act.name}
                                </span>
                                {isCrew && (
                                  <span className="text-[9px] font-mono font-bold uppercase px-1 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 shrink-0">
                                    CREW
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[var(--pg-text-muted)] truncate">
                                {act.profile?.epithet ? `${act.profile.epithet} · ` : ''}
                                {act.role}
                              </div>
                              {(act.profile?.temperament || act.profile?.sensoryTell) && (
                                <div className="mt-0.5 text-[10px] font-mono text-[var(--pg-text-muted)] opacity-85 truncate">
                                  {act.profile?.temperament}
                                  {act.profile?.sensoryTell ? ` · ${act.profile.sensoryTell}` : ''}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Inline 1-Tap Quick-Action Strip for Selected NPC Medallion */}
                    {selectedActorId && (() => {
                      const targetActor = localActors.find((a) => a.id === selectedActorId);
                      if (!targetActor) return null;
                      const quickPrompts = [
                        {
                          label: 'Inspect',
                          icon: Eye,
                          stimulus: 'INSPECT' as StimulusType,
                          prompt: `Observe ${targetActor.name} closely for clues or tells`,
                          tone: 'border-sky-400/45 text-sky-200 bg-sky-500/12',
                        },
                        {
                          label: 'Talk',
                          icon: MessageSquare,
                          stimulus: 'DELIVER_CLAIM' as StimulusType,
                          prompt: `Speak with ${targetActor.name} and press for information`,
                          tone: 'border-emerald-400/45 text-emerald-200 bg-emerald-500/12',
                        },
                        {
                          label: 'Offer Deal',
                          icon: Sparkles,
                          stimulus: 'OFFER_DEAL' as StimulusType,
                          prompt: `Offer ${targetActor.name} a mutually profitable deal`,
                          tone: 'border-amber-400/45 text-amber-200 bg-amber-500/12',
                        },
                        {
                          label: 'Coerce',
                          icon: Crosshair,
                          stimulus: 'COERCE' as StimulusType,
                          prompt: `Corner and pressure ${targetActor.name} to comply`,
                          tone: 'border-orange-400/45 text-orange-200 bg-orange-500/12',
                        },
                        {
                          label: 'Strike',
                          icon: Swords,
                          stimulus: 'STRIKE' as StimulusType,
                          prompt: `Strike ${targetActor.name} before they can react`,
                          tone: 'border-rose-400/50 text-rose-200 bg-rose-500/14',
                        },
                      ];
                      return (
                        <div
                          data-testid="v4-npc-quickbar"
                          className="rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 pg-animate-card-pop"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-accent)',
                          }}
                        >
                          <div className="text-[11px] font-mono text-[var(--pg-text)]">
                            Targeting <strong>{targetActor.name}</strong>
                            <span className="text-[var(--pg-text-muted)]">
                              {' '}
                              · Want: {targetActor.want}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {quickPrompts.map((qp) => {
                              const Icon = qp.icon;
                              return (
                                <button
                                  key={qp.label}
                                  type="button"
                                  onClick={() => {
                                    setDraftInput(qp.prompt);
                                    handleCompileInput(qp.prompt, {
                                      overrideStimulus: qp.stimulus,
                                      overrideTargetActorId: targetActor.id,
                                    });
                                    setSelectedActorId(null);
                                  }}
                                  className={`pg-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold cursor-pointer whitespace-nowrap ${qp.tone}`}
                                >
                                  <Icon className="w-3 h-3" />
                                  {qp.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* TACTILE FLOOR LOOT CARDS & BEVELED EXIT PORTALS */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-xs">
                {/* Floor Loot Cards */}
                <div
                  className="rounded-xl border p-3 space-y-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-[0.14em] flex items-center gap-1.5"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    <Package className="w-3.5 h-3.5" />
                    Visible Items &amp; Clues ({floorAssets.length})
                  </div>
                  {floorAssets.length === 0 ? (
                    <div className="text-[11px] opacity-65 italic">
                      Nothing left unattended on site.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {floorAssets.map((asset) => {
                        const isStash = asset.name.endsWith("'s Stash");
                        const leg = legalityBadgeStyle(asset.legality);
                        return (
                          <div
                            key={asset.id}
                            className="rounded-xl border p-2 flex items-center justify-between gap-2"
                            style={{
                              backgroundColor: 'var(--pg-surface)',
                              borderColor:
                                asset.legality === 'CONTRABAND'
                                  ? 'rgba(244, 63, 94, 0.4)'
                                  : isStash
                                    ? 'rgba(245, 158, 11, 0.5)'
                                    : 'var(--pg-border)',
                            }}
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <div className="mt-0.5">{renderAssetIcon(asset.kind)}</div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`text-xs font-bold truncate ${
                                      isStash ? 'text-amber-300' : 'text-[var(--pg-text)]'
                                    }`}
                                  >
                                    {isStash ? '★ ' : ''}
                                    {asset.name}
                                  </span>
                                  {asset.legality && (
                                    <span
                                      className={`text-[9px] font-mono uppercase px-1.5 py-0.2 rounded border ${leg.cls}`}
                                    >
                                      {leg.label}
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="text-[10px] font-mono truncate"
                                  style={{ color: 'var(--pg-text-muted)' }}
                                >
                                  {asset.kind} · {formatCurrency(asset.value, currencySymbol)}
                                  {asset.interactionNote ? ` · ${asset.interactionNote}` : ''}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handlePickupAsset(asset.id, asset.name)}
                              className="shrink-0 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer pg-btn-tactile whitespace-nowrap"
                              style={{
                                borderColor: 'var(--pg-accent)',
                                color: 'var(--pg-accent)',
                                backgroundColor: 'rgba(255,255,255,0.03)',
                              }}
                            >
                              + Claim
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Beveled Exit Portals */}
                <div
                  className="rounded-xl border p-3 space-y-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-[0.14em] flex items-center gap-1.5"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    <Compass className="w-3.5 h-3.5" />
                    Direct Exit Portals ({connectedExits.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {connectedExits.map((ex) => (
                      <button
                        key={ex.id}
                        type="button"
                        onClick={() =>
                          handleCompileInput(`Slip quietly toward ${ex.name}`, {
                            overrideStimulus: 'TRAVERSE',
                            overrideTargetExitId: ex.id,
                          })
                        }
                        className="pg-medallion rounded-xl border px-2.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer"
                        style={{ borderColor: 'var(--pg-border)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--pg-text)] truncate">
                            {ex.name}
                          </div>
                          <div
                            className="text-[10px] font-mono truncate"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            {ex.zone} · Sec {ex.security}%
                          </div>
                        </div>
                        <ArrowRight
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--pg-accent)' }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* REACTIVE TURN CHRONICLE FEED */}
            <section className="space-y-3" data-testid="v3-chronicle-feed">
              {campaign.log.map((entry, entryIdx) => {
                const isLatest = entryIdx === campaign.log.length - 1;
                const isCritHit = entry.tier === 'CRITICAL_HIT';
                const spineColor = turnSpineColor(entry);
                const trackerDeltas = extractTrackerDeltas(entry.mutations, cartridge.trackers);

                return (
                  <article
                    key={entry.id}
                    className={`rounded-xl border border-l-4 p-3.5 space-y-2 pg-surface-card ${
                      isLatest ? 'pg-animate-card-pop' : ''
                    } ${isLatest && isCritHit ? 'pg-animate-crit-flash' : ''}`}
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                      borderLeftColor: spineColor,
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <div className="flex items-center gap-2">
                        <span className="font-bold" style={{ color: 'var(--pg-accent)' }}>
                          Turn {entry.turn} · Tick {entry.tick}
                        </span>
                        <span style={{ color: 'var(--pg-text-muted)' }}>· {entry.nodeName}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {typeof entry.roll === 'number' && typeof entry.finalChance === 'number' && (
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold tabular-nums ${outcomeBadgeStyle(
                              entry.tier
                            )}`}
                          >
                            d100: {entry.roll} vs {entry.finalChance}% ·{' '}
                            {entry.tier?.replace(/_/g, ' ')}
                          </span>
                        )}
                        {entry.vitalityDelta && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md border font-bold tabular-nums ${
                              entry.vitalityDelta > 0
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                                : 'bg-rose-500/20 text-rose-300 border-rose-400/50'
                            } ${isLatest ? 'pg-animate-delta-float' : ''}`}
                          >
                            {entry.vitalityDelta > 0
                              ? `+${entry.vitalityDelta}`
                              : entry.vitalityDelta}{' '}
                            VIT
                          </span>
                        )}
                        {entry.creditsDelta && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md border font-bold tabular-nums ${
                              entry.creditsDelta > 0
                                ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                                : 'bg-white/5 text-amber-200/80 border-white/10'
                            } ${isLatest ? 'pg-animate-delta-float' : ''}`}
                          >
                            {entry.creditsDelta > 0
                              ? `+${formatCurrency(entry.creditsDelta, currencySymbol)}`
                              : formatCurrency(entry.creditsDelta, currencySymbol)}
                          </span>
                        )}
                        {trackerDeltas.map((td, tIdx) => (
                          <span
                            key={tIdx}
                            className={`px-1.5 py-0.5 rounded-md border font-bold tabular-nums ${
                              td.positive
                                ? 'bg-sky-500/15 text-sky-200 border-sky-400/45'
                                : 'bg-violet-500/15 text-violet-200 border-violet-400/45'
                            } ${isLatest ? 'pg-animate-delta-float' : ''}`}
                          >
                            {td.label} {td.delta}
                          </span>
                        ))}
                      </div>
                    </div>

                    {entry.playerInput && entry.kind !== 'SCENE' && (
                      <div
                        className="text-sm font-sans font-medium italic break-words"
                        style={{ color: 'var(--pg-text)' }}
                      >
                        “{entry.playerInput}”
                      </div>
                    )}

                    <ul className="space-y-1 text-xs sm:text-sm leading-relaxed">
                      {entry.mutations.map((m, idx) => (
                        <li key={idx} className="flex items-start gap-2 min-w-0">
                          <span style={{ color: spineColor }}>▸</span>
                          <span className="break-words min-w-0">{m}</span>
                        </li>
                      ))}
                    </ul>

                    {entry.offscreenSummary && (
                      <div
                        className="mt-2 ml-2 pl-3 py-1.5 border-l-2 rounded-r-md text-[11px] font-mono flex items-center gap-2 min-w-0"
                        style={{
                          borderLeftColor: 'var(--pg-accent)',
                          backgroundColor: 'var(--pg-bg)',
                          color: 'var(--pg-text-muted)',
                        }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--pg-accent)' }}
                        />
                        <span className="break-words min-w-0">
                          <strong style={{ color: 'var(--pg-text)' }}>Elsewhere:</strong>{' '}
                          {entry.offscreenSummary}
                        </span>
                      </div>
                    )}

                    {/* Dev-only collapsible 1-line Brain Trace (enabled ONLY via hidden Dev Console) */}
                    {settings.showBrainTrace === true && (
                      <details
                        className="mt-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-mono"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border-subtle)',
                          color: 'var(--pg-text-muted)',
                        }}
                        data-testid="dev-turn-brain-trace"
                      >
                        <summary className="cursor-pointer select-none truncate">
                          Brain Trace · {entry.kind}
                          {entry.primitive ? `/${entry.primitive}` : ''} · T{entry.tick} ·{' '}
                          {entry.nodeId}
                        </summary>
                        <div className="pt-1 opacity-85 break-all">
                          turn={entry.turn} kind={entry.kind} primitive={entry.primitive ?? 'NONE'}{' '}
                          roll={entry.roll ?? 'N/A'} target={entry.finalChance ?? 'N/A'}% tier=
                          {entry.tier ?? 'N/A'} vitΔ={entry.vitalityDelta ?? 0} fundsΔ=
                          {entry.creditsDelta ?? 0}
                        </div>
                      </details>
                    )}
                  </article>
                );
              })}
              <div ref={feedEndRef} />
            </section>
          </div>
        )}

        {/* ================= INTEL / CONSPIRACY BOARD TAB ================= */}
        {subTab === 'conspiracy' && (
          <div className="space-y-5" data-testid="v3-conspiracy-board">
            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-sans text-base font-bold flex items-center gap-2">
                  <Eye className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                  Known Intelligence &amp; Rumors ({knownRumors.length})
                </h2>
                <span className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                  Verified proof unlocks +25% Coerce
                </span>
              </div>

              {knownRumors.length === 0 ? (
                <p className="text-xs italic" style={{ color: 'var(--pg-text-muted)' }}>
                  Inspect rooms or negotiate with locals to uncover active plots.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {knownRumors.map((rum) => (
                    <div
                      key={rum.id}
                      className="rounded-xl border p-3 text-xs space-y-1"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="text-emerald-300 uppercase font-bold">
                          {rum.trueFact ? 'Verified Lead' : 'Unverified Whisper'}
                        </span>
                        <span style={{ color: 'var(--pg-text-muted)' }}>
                          Known by {rum.knownByActorIds.length} actors
                        </span>
                      </div>
                      <p className="leading-relaxed">{rum.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <h2 className="font-sans text-base font-bold flex items-center gap-2">
                <Users className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                Active Players &amp; Faction Web
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {campaign.world.actors.map((actor) => {
                  const fac = campaign.world.factions.find((f) => f.id === actor.factionId);
                  const node = campaign.world.nodes.find((n) => n.id === actor.locationId);
                  const isCrew = campaign.player.crewActorIds.includes(actor.id);
                  const isLeader = fac?.leaderId === actor.id;
                  return (
                    <div
                      key={actor.id}
                      className="rounded-xl border p-2.5 text-xs space-y-1.5"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: isCrew ? 'rgba(34,211,238,0.5)' : 'var(--pg-border)',
                        opacity: actor.alive ? 1 : 0.55,
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold truncate">{actor.name}</span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border border-white/10">
                          {actor.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                        {actor.role} · {fac?.name ?? 'Unaffiliated'}
                      </div>
                      <div className="flex flex-wrap gap-1 text-[10px] font-mono">
                        {isCrew && (
                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                            YOUR CREW
                          </span>
                        )}
                        {isLeader && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                            LEADER
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-white/5">
                          @ {node?.name ?? actor.locationId}
                        </span>
                      </div>
                      <div className="text-[11px] leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                        Want: {actor.want}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section
              className="rounded-2xl border p-4 space-y-2.5 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <h2 className="font-sans text-base font-bold">
                Recent Simulation Chronicle ({campaign.world.history.length} total events)
              </h2>
              <div className="space-y-1.5">
                {campaign.world.history
                  .slice(-10)
                  .reverse()
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="text-xs px-2.5 py-1.5 rounded-lg border flex items-start gap-2"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      <span className="font-mono text-[10px] shrink-0 text-amber-300">
                        T{ev.tick} {ev.type}
                      </span>
                      <span>{ev.summary}</span>
                    </div>
                  ))}
              </div>
            </section>
          </div>
        )}

        {/* ================= MAP TAB (V4 INTERACTIVE 3D SVG MAP) ================= */}
        {subTab === 'map' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-sans text-base font-bold">
                Living Territory Graph — {cartridge.title}
              </h2>
              <span className="text-xs font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                Owned: {campaign.player.ownedNodeIds.length} / {campaign.world.nodes.length} nodes
              </span>
            </div>

            <InteractiveNodeMap
              world={campaign.world}
              player={campaign.player}
              deadLineage={campaign.deadLineage}
              currencySymbol={currencySymbol}
              campaignAlive={campaign.status === 'ALIVE'}
              onTravelToNode={(nodeName) => {
                setSubTab('play');
                handleCompileInput(`Slip quietly toward ${nodeName}`);
              }}
            />
          </div>
        )}

        {/* ================= GEAR & OPS TAB ================= */}
        {subTab === 'ops' && (
          <div className="space-y-4" data-testid="v3-ops-view">
            <section className="rounded-2xl p-4 space-y-3.5 pg-bevel-stage">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-sans text-base sm:text-lg font-extrabold">
                      {campaign.player.name}
                    </h2>
                    {campaign.alias && (
                      <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-white/5 border border-white/15 text-[var(--pg-text-muted)]">
                        &ldquo;{campaign.alias}&rdquo;
                      </span>
                    )}
                    <span
                      className="text-[11px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border"
                      style={{
                        borderColor: genreAccent?.bar ?? 'var(--pg-accent)',
                        color: genreAccent?.bar ?? 'var(--pg-accent)',
                      }}
                    >
                      {campaign.player.archetype}
                    </span>
                  </div>
                  <p className="text-xs font-mono break-words" style={{ color: 'var(--pg-text-muted)' }}>
                    Zoom Tier: {campaign.player.tier} · Crew: {crewMembers.length} · Territory:{' '}
                    {campaign.player.ownedNodeIds.length} · Funds:{' '}
                    {formatCurrency(campaign.player.credits, currencySymbol)}
                    {typeof campaign.dirtyCredits === 'number' && campaign.dirtyCredits > 0
                      ? ` · Dirty: ${formatCurrency(campaign.dirtyCredits, currencySymbol)}`
                      : ''}
                  </p>
                </div>
              </div>

              {campaign.backstory?.summary && (
                <div
                  className="rounded-xl border px-3 py-2 text-xs leading-relaxed italic"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text-muted)',
                  }}
                >
                  {campaign.backstory.summary}
                </div>
              )}

              {/* 3D-Shaded Horizontal Skill Bars */}
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                {(Object.entries(campaign.player.skills) as Array<[string, number]>).map(
                  ([key, val]) => {
                    const pct = Math.max(0, Math.min(100, val));
                    const barColor =
                      key === 'force'
                        ? '#f43f5e'
                        : key === 'stealth'
                          ? '#38bdf8'
                          : key === 'tech'
                            ? '#a855f7'
                            : key === 'social'
                              ? '#f59e0b'
                              : '#10b981';
                    return (
                      <div
                        key={key}
                        className="rounded-xl border p-2.5 font-mono space-y-1.5"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                        }}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className="uppercase font-bold"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            {key}
                          </span>
                          <span className="font-black tabular-nums text-[var(--pg-text)]">
                            {val}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-black/50 border border-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${pct}%`,
                              background: `linear-gradient(90deg, ${barColor}99, ${barColor})`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  }
                )}
              </div>
            </section>

            <section className="rounded-2xl p-4 space-y-2.5 pg-bevel-stage">
              <h3 className="font-sans text-sm font-bold flex items-center gap-2">
                <Backpack className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                Carried Gear &amp; Evidence ({campaign.player.inventory.length})
              </h3>
              {campaign.player.inventory.length === 0 ? (
                <p className="text-xs italic" style={{ color: 'var(--pg-text-muted)' }}>
                  Travel light — claim floor assets, steal faction ledgers, or recover fallen stashes.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {campaign.player.inventory.map((item) => {
                    const leg = legalityBadgeStyle(item.legality);
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border p-3 text-xs flex items-start gap-2.5"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor:
                            item.legality === 'CONTRABAND'
                              ? 'rgba(244, 63, 94, 0.4)'
                              : 'var(--pg-border)',
                        }}
                      >
                        <div className="mt-0.5">{renderAssetIcon(item.kind)}</div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-bold text-[var(--pg-text)] truncate">
                              {item.name}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {item.legality && (
                                <span
                                  className={`text-[9px] font-mono uppercase px-1.5 py-0.2 rounded border ${leg.cls}`}
                                >
                                  {leg.label}
                                </span>
                              )}
                              <span className="font-mono font-bold text-amber-300 tabular-nums">
                                {formatCurrency(item.value, currencySymbol)}
                              </span>
                            </div>
                          </div>
                          {item.interactionNote && (
                            <div
                              className="text-[11px] leading-snug"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              {item.interactionNote}
                            </div>
                          )}
                          <div
                            className="text-[10px] font-mono"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            {item.kind} · {item.tags.map((t) => `#${t}`).join(' ') || 'standard'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-sans text-sm font-bold flex items-center gap-2">
                  <Shield className="w-4 h-4 text-cyan-300" />
                  Crew Dispatch (CREW Tier+)
                </h3>
                <span className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                  {campaign.player.tier === 'STREET'
                    ? 'Unlock: Recruit 1 crew member OR own 1 node'
                    : crewReady
                      ? '1 dispatch available this turn'
                      : 'Dispatch spent this turn'}
                </span>
              </div>

              {campaign.player.tier !== 'STREET' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                    <select
                      value={selectedCrewId || crewMembers[0]?.id || ''}
                      onChange={(e) => setSelectedCrewId(e.target.value)}
                      className="rounded-lg border px-2.5 py-1.5"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      {crewMembers.length === 0 ? (
                        <option value="crew_auto">Local Turf Runners</option>
                      ) : (
                        crewMembers.map((c) => (
                          <option key={c.id} value={c.id}>
                            Operative: {c.name} ({c.role})
                          </option>
                        ))
                      )}
                    </select>
                    <select
                      value={selectedOpNodeId || connectedExits[0]?.id || currentNode.id}
                      onChange={(e) => setSelectedOpNodeId(e.target.value)}
                      className="rounded-lg border px-2.5 py-1.5"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      {campaign.world.nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          Target Node: {n.name} (Sec {n.security}%)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'SCOUT_ADJACENT', label: 'Scout Adjacent Node' },
                        { id: 'STEAL_ASSET', label: 'Steal / Acquire Asset' },
                        { id: 'FORTIFY_NODE', label: 'Fortify Owned Node' },
                      ] as const
                    ).map((op) => (
                      <button
                        key={op.id}
                        type="button"
                        disabled={!crewReady || campaign.status !== 'ALIVE'}
                        onClick={() => handleCrewDispatch(op.id)}
                        className="px-3 py-2 rounded-lg border text-xs font-mono cursor-pointer disabled:opacity-40 pg-btn-tactile"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'rgba(34, 211, 238, 0.5)',
                          color: '#a5f3fc',
                        }}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-sans text-sm font-bold flex items-center gap-2">
                  <Crown className="w-4 h-4 text-amber-300" />
                  Faction Decrees (EMPIRE Tier)
                </h3>
                <span className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                  {campaign.player.tier === 'EMPIRE'
                    ? 'Active Empire Authority'
                    : `Unlock: Own 3+ nodes, flip a Leader, OR ${formatCurrency(500, currencySymbol)} + 2 clues`}
                </span>
              </div>

              {campaign.player.tier === 'EMPIRE' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                    <select
                      value={selectedDecreeFactionId || campaign.world.factions[0]?.id || ''}
                      onChange={(e) => setSelectedDecreeFactionId(e.target.value)}
                      className="rounded-lg border px-2.5 py-1.5"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      {campaign.world.factions.map((f) => (
                        <option key={f.id} value={f.id}>
                          Faction: {f.name} (Res {f.resources} · Inf {f.influence})
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedOpNodeId || currentNode.id}
                      onChange={(e) => setSelectedOpNodeId(e.target.value)}
                      className="rounded-lg border px-2.5 py-1.5"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      {campaign.world.nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          District/Deck: {n.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'BLOCKADE_HUB', label: 'Blockade Hub' },
                        { id: 'SPONSOR_COUP', label: 'Sponsor Coup' },
                        { id: 'BUY_OFF_SECURITY', label: 'Buy Security' },
                        { id: 'CLAIM_TERRITORY', label: 'Claim District' },
                      ] as const
                    ).map((d) => {
                      const cost = EMPIRE_DECREE_COSTS[d.id];
                      const canAfford =
                        campaign.player.credits >= cost && campaign.status === 'ALIVE';
                      return (
                        <button
                          key={d.id}
                          type="button"
                          disabled={!canAfford}
                          onClick={() => handleEmpireDecree(d.id)}
                          className="px-2.5 py-2 rounded-lg border text-xs font-mono cursor-pointer disabled:opacity-40 pg-btn-tactile"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'rgba(245, 158, 11, 0.5)',
                            color: '#fde68a',
                          }}
                        >
                          {d.label} ({formatCurrency(cost, currencySymbol)})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {campaign.deadLineage.length > 0 && (
              <section
                className="rounded-2xl border p-4 space-y-2 pg-surface-card"
                style={{
                  backgroundColor: 'var(--pg-surface)',
                  borderColor: 'rgba(244, 63, 94, 0.4)',
                }}
              >
                <h3 className="font-sans text-sm font-bold flex items-center gap-2 text-rose-300">
                  <Skull className="w-4 h-4" />
                  Fallen Lineage ({campaign.deadLineage.length})
                </h3>
                {campaign.deadLineage.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border p-2.5 text-xs space-y-1"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  >
                    <div className="font-semibold">
                      {rec.name} ({rec.archetype} · {rec.tierReached}) — Fell at Tick {rec.diedAtTick}
                    </div>
                    <div style={{ color: 'var(--pg-text-muted)' }}>
                      {rec.causeOfDeath}. Stash dropped at {rec.diedAtNodeName}:{' '}
                      <span className="text-amber-300">{rec.stashAssetName}</span>
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </main>

      {/* BOTTOM ACTION DOCK (zero backdrop-blur for mobile Chromium RAM safety) */}
      {subTab === 'play' && campaign.status === 'ALIVE' && (
        <div
          className="fixed bottom-0 inset-x-0 z-30 w-full max-w-full overflow-x-hidden border-t shadow-[0_-8px_28px_rgba(0,0,0,0.45)]"
          style={{
            backgroundColor: 'var(--pg-surface)',
            borderColor: 'var(--pg-border)',
          }}
        >
          <div className="w-full max-w-5xl mx-auto px-3 sm:px-5 py-3 min-w-0">
            {pendingContract ? (
              /* UPGRADED PRE-ROLL CONFIRMATION CARD */
              <div
                key={`preroll-${cardShakeKey}`}
                className={`rounded-2xl border p-3.5 space-y-2.5 pg-surface-card pg-animate-card-pop ${
                  cardShakeKey > 0 && (isRollBlocked || isSelfTargeted) ? 'pg-animate-shake' : ''
                }`}
                style={{
                  backgroundColor: 'var(--pg-bg)',
                  borderColor: isSelfTargeted
                    ? 'rgba(244, 63, 94, 0.75)'
                    : isActionRollDisabled
                      ? 'rgba(245, 158, 11, 0.75)'
                      : 'var(--pg-accent)',
                }}
                data-testid="v3-preroll-card"
              >
                {/* Bound Slots Micro-Pills Row + Close */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                    {boundSlots && (
                      <>
                        <span
                          className="px-2 py-0.5 rounded-md font-bold"
                          style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                          data-testid="preroll-slot-action"
                        >
                          Action: {boundSlots.action}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-md border"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                          data-testid="preroll-slot-target"
                        >
                          Target: <strong>{boundSlots.target}</strong>
                        </span>
                        {boundSlots.about && (
                          <span
                            className="px-2 py-0.5 rounded-md border border-cyan-400/45 bg-cyan-500/12 text-cyan-200"
                            data-testid="preroll-slot-about"
                          >
                            About: <strong>{boundSlots.about}</strong>
                          </span>
                        )}
                        <span
                          className="px-2 py-0.5 rounded-md border"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor:
                              boundSlots.proof !== 'None'
                                ? 'rgba(16, 185, 129, 0.5)'
                                : 'var(--pg-border)',
                            color: boundSlots.proof !== 'None' ? '#6ee7b7' : 'var(--pg-text-muted)',
                          }}
                          data-testid="preroll-slot-proof"
                        >
                          Proof: {boundSlots.proof}
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPendingContract(null);
                      setPredictedStimulus(null);
                      setOverrodeStimulus(false);
                    }}
                    className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                    aria-label="Cancel contract"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Stripped Outcome Clause Notice */}
                {pendingContract.strippedOutcomeClause && (
                  <div
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border bg-sky-500/10 border-sky-400/35 text-[11px] font-mono text-sky-200"
                    data-testid="preroll-stripped-outcome"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0 text-sky-300" />
                    <span>
                      World decides reaction — stripped forced outcome:{' '}
                      <strong>“{pendingContract.strippedOutcomeClause}”</strong>
                    </span>
                  </div>
                )}

                {/* NO_TARGET_PRESENT Amber Warning Banner + 1-Tap Pivot Chips */}
                {isRollBlocked && (
                  <div
                    className="rounded-xl border border-amber-500/55 bg-amber-500/12 p-2.5 space-y-2"
                    data-testid="preroll-notarget-banner"
                  >
                    <div className="flex items-center gap-2 text-xs font-mono text-amber-200">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                      <span>
                        {pendingContract.warning ??
                          `No living target present in ${currentNode.name}. Roll disabled — pivot or move first.`}
                      </span>
                    </div>
                    {pendingContract.suggestedPivots && pendingContract.suggestedPivots.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {pendingContract.suggestedPivots.map((pivot, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setDraftInput(pivot.promptText);
                              handleCompileInput(pivot.promptText, {
                                overrideStimulus: pivot.stimulus,
                              });
                            }}
                            className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-amber-400/55 bg-amber-500/15 text-amber-100 cursor-pointer pg-btn-tactile"
                            data-testid={`preroll-pivot-${idx}`}
                          >
                            ↪ {pivot.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* AMBIGUOUS_INTENT Warning Banner + 1-Tap Log as Flavor Beat */}
                {isAmbiguousIntent && (
                  <div
                    className="rounded-xl border border-amber-400/50 bg-slate-800/75 p-2.5 space-y-2"
                    data-testid="preroll-ambiguous-banner"
                  >
                    <div className="flex items-center gap-2 text-xs font-mono text-amber-200">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                      <span>
                        {pendingContract.warning ??
                          'No clear world action detected. Pick an intent chip below or log this as a harmless flavor beat.'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleLogFlavorBeat}
                        className="text-[11px] font-mono font-bold px-3 py-1 rounded-lg border border-amber-400/60 bg-amber-500/20 text-amber-100 cursor-pointer pg-btn-tactile"
                        data-testid="v3-log-flavor-btn"
                      >
                        ✦ Log as Flavor Beat
                      </button>
                      {pendingContract.suggestedPivots?.map((pivot, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setDraftInput(pivot.promptText);
                            handleCompileInput(pivot.promptText, {
                              overrideStimulus: pivot.stimulus,
                            });
                          }}
                          className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-slate-500/55 bg-slate-700/50 text-slate-100 cursor-pointer pg-btn-tactile"
                          data-testid={`preroll-ambiguous-pivot-${idx}`}
                        >
                          ↪ {pivot.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* SELF_TARGETED Crimson Danger Banner */}
                {isSelfTargeted && (
                  <div
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-rose-500/70 bg-rose-500/18 text-xs font-mono text-rose-200"
                    data-testid="preroll-selftarget-banner"
                  >
                    <Skull className="w-4 h-4 shrink-0 text-rose-400" />
                    <span>
                      <strong>SELF-TARGETED ACTION:</strong> This targets YOU directly with zero
                      loot, zero intel, and zero progress. Cancel or redirect!
                    </span>
                  </div>
                )}

                {/* Odds & Modifiers Row */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
                  <span>
                    {pendingContract.skill} · Base {pendingContract.baseChance}% →{' '}
                    <strong className="text-sm" style={{ color: 'var(--pg-accent)' }}>
                      {pendingContract.finalChance}%
                    </strong>
                  </span>
                  {pendingContract.modifiers.map((mod, idx) => (
                    <span
                      key={idx}
                      className={`text-[10px] px-1.5 py-0.5 rounded-md border ${
                        mod.delta >= 0
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                      }`}
                    >
                      {mod.label} {mod.delta >= 0 ? `+${mod.delta}%` : `${mod.delta}%`}
                    </span>
                  ))}
                </div>

                {/* Success / Fail-Forward Stakes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] leading-snug">
                  <div className="rounded-lg px-2.5 py-1.5 bg-emerald-500/10 border border-emerald-500/25 text-emerald-200">
                    <strong>Success:</strong> {pendingContract.successPreview}
                  </div>
                  <div className="rounded-lg px-2.5 py-1.5 bg-rose-500/10 border border-rose-500/25 text-rose-200">
                    <strong>Fail-Forward:</strong> {pendingContract.failForwardPreview}
                  </div>
                </div>

                {/* 1-Tap Stimulus Override Chips */}
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                  <span
                    className="text-[10px] font-mono uppercase shrink-0 mr-1"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Override:
                  </span>
                  {STIMULUS_TYPES.map((st) => {
                    const active = !isAmbiguousIntent && pendingContract.stimulus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleOverrideContract({ overrideStimulus: st })}
                        className="shrink-0 text-[10px] font-mono px-2 py-0.5 rounded-md border cursor-pointer pg-btn-tactile"
                        style={{
                          backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                          borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          color: active ? '#0b0e13' : 'var(--pg-text-muted)',
                          fontWeight: active ? 700 : 500,
                        }}
                        data-testid={`override-stimulus-${st}`}
                      >
                        {STIMULUS_SHORT_LABELS[st]}
                      </button>
                    );
                  })}
                </div>

                {/* Target/Exit Selector + Roll d100 Action */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                    {pendingContract.stimulus === 'TRAVERSE' ? (
                      <select
                        aria-label="Override Target Exit"
                        value={pendingContract.targetExitId ?? ''}
                        onChange={(e) =>
                          handleOverrideContract({
                            overrideTargetExitId: e.target.value || null,
                          })
                        }
                        className="rounded-lg border px-2 py-1"
                        style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                      >
                        {connectedExits.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            Exit: {ex.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        aria-label="Override Target Actor"
                        value={pendingContract.targetActorId ?? ''}
                        onChange={(e) =>
                          handleOverrideContract({
                            overrideTargetActorId: e.target.value || null,
                          })
                        }
                        className="rounded-lg border px-2 py-1"
                        style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                      >
                        <option value="">No specific target</option>
                        {localActors.map((act) => (
                          <option key={act.id} value={act.id}>
                            Target: {act.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Virtual 3D OR Physical Dice Controls */}
                  {diceMode === 'physical' ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        disabled={isActionRollDisabled}
                        value={physicalInput}
                        onChange={(e) => setPhysicalInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handlePhysicalSubmit();
                        }}
                        placeholder="1-100"
                        className="w-20 rounded-lg border px-2 py-1.5 text-xs font-mono disabled:opacity-40"
                        style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                      />
                      <button
                        type="button"
                        disabled={isActionRollDisabled}
                        onClick={handlePhysicalSubmit}
                        className="px-3.5 py-1.5 rounded-lg font-mono text-xs font-bold cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed pg-btn-tactile"
                        style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                        data-testid="v3-roll-btn"
                      >
                        Apply Roll
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      {rollingAnim && (
                        <div className="flex items-center gap-1 font-mono text-sm font-bold px-2.5 py-1 rounded-lg border border-amber-400/50 bg-amber-500/15 text-amber-200">
                          <span>{String(rollingAnim.tens).padStart(2, '0')}</span>
                          <span>+</span>
                          <span>{rollingAnim.ones}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={isActionRollDisabled || Boolean(rollingAnim?.active)}
                        onClick={handleVirtualRoll}
                        className="px-4 py-2 rounded-xl font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed pg-btn-tactile"
                        style={{
                          backgroundColor: isSelfTargeted ? '#f43f5e' : 'var(--pg-accent)',
                          color: isSelfTargeted ? '#ffffff' : '#0b0e13',
                        }}
                        data-testid="v3-roll-btn"
                      >
                        <Dices className="w-4 h-4" />
                        <span>
                          {isRollBlocked
                            ? 'No Target Present'
                            : isAmbiguousIntent
                              ? 'Pick Intent / Flavor'
                              : rollingAnim?.active
                                ? 'Rolling…'
                                : isSelfTargeted
                                  ? 'Roll Self-Harm'
                                  : 'Roll d100'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* FREEFORM ACTION INPUT + 3 DYNAMIC ROOM LEADS */
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  <Sparkles
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--pg-accent)' }}
                  />
                  {roomLeads.map((lead, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setDraftInput(lead);
                        handleCompileInput(lead);
                      }}
                      className="shrink-0 text-[11px] font-mono px-2.5 py-1 rounded-lg border cursor-pointer pg-btn-tactile"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'var(--pg-border)',
                        color: 'var(--pg-text)',
                      }}
                    >
                      {lead}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCompileInput(draftInput);
                  }}
                  className="flex items-center gap-2 min-w-0"
                >
                  <input
                    type="text"
                    value={draftInput}
                    onChange={(e) => setDraftInput(e.target.value)}
                    placeholder={`What does ${campaign.player.name} do in ${currentNode.name}?`}
                    className="flex-1 min-w-0 rounded-xl border px-3 sm:px-3.5 py-2.5 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text)',
                    }}
                    data-testid="v3-action-input"
                  />
                  <button
                    type="submit"
                    disabled={draftInput.trim().length === 0}
                    className="shrink-0 px-3.5 sm:px-4 py-2.5 rounded-xl font-sans text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 pg-btn-tactile"
                    style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                    data-testid="v3-compile-btn"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Act</span>
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PERMADEATH EPITAPH MODAL */}
      {campaign.status === 'DEAD' && latestDead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
          data-testid="v3-permadeath-modal"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-2xl border p-5 space-y-4 max-h-[90vh] overflow-y-auto pg-surface-card pg-animate-card-pop"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'rgba(244, 63, 94, 0.6)',
            }}
          >
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-500/50 text-rose-300">
                <Skull className="w-6 h-6" />
              </div>
              <div>
                <div className="text-[11px] font-mono uppercase tracking-widest text-rose-400">
                  True Permadeath Legacy
                </div>
                <h2 className="font-sans text-xl font-bold">{latestDead.name} Has Fallen</h2>
              </div>
            </div>

            <div
              className="rounded-xl border p-3 text-xs space-y-1.5"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <div>
                <strong>Cause:</strong> {latestDead.causeOfDeath}
              </div>
              <div className="font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                Survived {latestDead.turnsSurvived} turns · Reached {latestDead.tierReached} Tier ·
                Fell at Tick {latestDead.diedAtTick}
              </div>
              <div className="text-amber-300">
                ★ Dropped <strong>{latestDead.stashAssetName}</strong> in {latestDead.diedAtNodeName}
              </div>
            </div>

            {latestDead.timeSkipHighlights.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-300">
                  15-Tick Legacy Time-Skip — The World Moved On
                </div>
                <ul className="space-y-1 text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                  {latestDead.timeSkipHighlights.map((line, i) => (
                    <li key={i}>▸ {line}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="border-t pt-3 space-y-3" style={{ borderColor: 'var(--pg-border)' }}>
              <div className="text-xs font-mono uppercase tracking-wider">
                Spawn Successor in This World
              </div>
              <input
                type="text"
                value={successorName}
                onChange={(e) => setSuccessorName(e.target.value)}
                placeholder="Successor Name (e.g. Kaelen Rook)"
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              />
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(V3_ARCHETYPES) as V3Archetype[]).map((arch) => {
                  const active = successorArchetype === arch;
                  return (
                    <button
                      key={arch}
                      type="button"
                      onClick={() => setSuccessorArchetype(arch)}
                      className="text-left rounded-xl border p-2.5 text-xs cursor-pointer pg-btn-tactile"
                      style={{
                        backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-bg)',
                        borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                        color: active ? '#0b0e13' : 'var(--pg-text)',
                      }}
                    >
                      <div className="font-mono font-bold">{arch}</div>
                      <div className="text-[10px] opacity-80">{V3_ARCHETYPES[arch].tagline}</div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleExplicitExit}
                  className="px-3 py-2 rounded-lg border text-xs font-mono cursor-pointer pg-btn-tactile"
                  style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
                >
                  Save &amp; Exit to Title
                </button>
                <button
                  type="button"
                  onClick={handleSpawnSuccessor}
                  className="px-4 py-2 rounded-xl font-sans text-xs font-bold cursor-pointer pg-btn-tactile"
                  style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                  data-testid="v3-spawn-successor-btn"
                >
                  Spawn Successor in This World
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
