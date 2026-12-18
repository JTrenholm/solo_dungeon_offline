import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Backpack,
  Compass,
  Crown,
  Dices,
  Eye,
  Heart,
  Info,
  LogOut,
  Map as MapIcon,
  Network,
  Send,
  Settings,
  Shield,
  Skull,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AppSettings, DiceMode } from '../types/game';
import { sfx } from '../audio/sfx';
import type { PreRollContract } from '../sim/actionCompiler';
import type { StimulusType } from '../sim/types';
import {
  STIMULUS_TYPES,
  extractBrainFeatures,
  recordBrainFeedback,
} from '../sim/stimulusBrain';
import { getWorldCartridge } from '../sim/cartridges';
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
    return 'bg-rose-500/12 text-rose-300 border-rose-500/35';
  }
  if (tag === 'conductive' || tag === 'sealed' || tag === 'fortified' || tag === 'dark') {
    return 'bg-sky-500/12 text-sky-300 border-sky-500/35';
  }
  if (tag === 'black_market' || tag === 'supply_hub' || tag === 'leverage' || tag === 'corruptible') {
    return 'bg-amber-500/12 text-amber-300 border-amber-500/35';
  }
  return 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35';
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

  useEffect(() => {
    if (subTab === 'play') {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [campaign.log.length, subTab]);

  const cartridge = useMemo(
    () => getWorldCartridge(campaign.world.cartridgeId),
    [campaign.world.cartridgeId]
  );

  const currentNode = useMemo(
    () =>
      campaign.world.nodes.find((n) => n.id === campaign.player.currentNodeId) ??
      campaign.world.nodes[0],
    [campaign.world.nodes, campaign.player.currentNodeId]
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

  const roomLeads = useMemo(() => getDynamicRoomLeads(campaign), [campaign]);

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
  const handleCompileInput = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || campaign.status !== 'ALIVE') return;

    // Secret developer command: /dev_brain opens DevBrainModal without spending a turn
    if (trimmed.toLowerCase() === '/dev_brain') {
      setDraftInput('');
      setPendingContract(null);
      sfx.playChime();
      onOpenDevBrain();
      return;
    }

    sfx.playClick(1.06);
    const compiled = compileV3Action(campaign, trimmed);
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
    const nextStimulus = patch.overrideStimulus ?? pendingContract.stimulus;
    const next = compileV3Action(campaign, baseInput, {
      overrideStimulus: nextStimulus,
      overrideTargetActorId:
        patch.overrideTargetActorId !== undefined
          ? patch.overrideTargetActorId
          : pendingContract.targetActorId,
      overrideTargetExitId:
        patch.overrideTargetExitId !== undefined
          ? patch.overrideTargetExitId
          : pendingContract.targetExitId,
    });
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
      className={`min-h-screen w-full flex flex-col ${
        consoleShakeKey > 0 ? 'pg-animate-shake' : ''
      }`}
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
      data-testid="v3-play-view"
    >
      {/* TACTILE STICKY TOP HUD (zero backdrop-blur for mobile Chromium RAM safety) */}
      <header
        className="sticky top-0 z-30 border-b shadow-md"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
        }}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-5 pt-2.5 pb-2.5 space-y-2.5">
          {/* Row 1: Cartridge Title, Zoom Tier, Vitality Bar, Credits, Exit */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="font-sans font-bold text-sm sm:text-base tracking-tight truncate"
                style={{ color: 'var(--pg-text)' }}
              >
                {cartridge.title}
              </span>
              <span
                className={`text-[10px] font-mono font-bold uppercase tracking-widest px-2 py-0.5 rounded-md border ${tierBadgeStyle(
                  campaign.player.tier
                )}`}
                data-testid="v3-tier-badge"
              >
                {campaign.player.tier}
              </span>
              <span
                className="hidden md:inline text-[11px] font-mono"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                Tick {campaign.world.tick}
                {campaign.world.scopeMode === 'CHRONICLE' && campaign.world.eraYearsElapsed > 0
                  ? ` · Yr ${campaign.world.eraYearsElapsed}`
                  : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Animated Vitality Bar with trailing damage ghost */}
              <div
                className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs font-mono ${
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
                <div className="w-14 sm:w-20 h-2 rounded-full overflow-hidden bg-white/10 relative">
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
                  className={`font-bold ${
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
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold text-amber-300"
                style={{
                  backgroundColor: 'var(--pg-bg)',
                  borderColor: 'var(--pg-border)',
                }}
                title="Liquid Credits"
              >
                <span>¢{campaign.player.credits}</span>
              </div>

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
                className="px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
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

          {/* Row 2: Visual Segmented Pip Pressure Clocks Strip */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
            {campaign.world.clocks.map((clock) => {
              const ratio = clock.current / Math.max(1, clock.max);
              const critical = clock.current >= clock.max - 1;
              const warm = !critical && ratio >= 0.5;
              const pipCount = Math.min(12, Math.max(2, clock.max));

              return (
                <div
                  key={clock.id}
                  className={`shrink-0 flex items-center gap-2 px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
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
                    className={
                      critical ? 'text-rose-300 font-semibold' : warm ? 'text-orange-300' : ''
                    }
                    style={!critical && !warm ? { color: 'var(--pg-text-muted)' } : undefined}
                  >
                    {clock.name}
                  </span>
                  <div className="flex items-center gap-0.5" aria-hidden="true">
                    {Array.from({ length: pipCount }).map((_, idx) => {
                      const filled = idx < clock.current;
                      return (
                        <span
                          key={idx}
                          className={`w-2 h-2.5 rounded-[2px] border transition-colors ${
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
                    className={
                      critical
                        ? 'text-rose-300 font-bold'
                        : warm
                          ? 'text-orange-300 font-semibold'
                          : 'text-amber-300'
                    }
                  >
                    {clock.current}/{clock.max}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Row 3: 4-Tab Pill Rail */}
          <nav
            className="grid grid-cols-4 gap-1 p-1 rounded-xl border"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            aria-label="v3 Console Tabs"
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
                  className="py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-mono flex items-center justify-center gap-1.5 transition-colors cursor-pointer pg-btn-tactile"
                  style={{
                    backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                    color: active ? '#0b0e13' : 'var(--pg-text-muted)',
                    fontWeight: active ? 700 : 500,
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.shortLabel}</span>
                  {tab.count !== null && tab.count > 0 && (
                    <span
                      className="text-[10px] px-1.5 py-0.2 rounded-full font-bold"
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
      <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-5 py-4 pb-64">
        {/* ================= PLAY TAB ================= */}
        {subTab === 'play' && (
          <div className="space-y-4">
            {claimedToast && (
              <div
                className="rounded-lg border px-3 py-1.5 text-xs font-mono text-emerald-200 bg-emerald-500/15 border-emerald-400/50 pg-animate-delta-float"
                role="status"
              >
                {claimedToast}
              </div>
            )}

            {/* PUNCHY SCENE CARD */}
            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{
                backgroundColor: 'var(--pg-surface)',
                borderColor: 'var(--pg-border)',
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="text-[10px] font-mono uppercase tracking-widest font-semibold"
                      style={{ color: 'var(--pg-accent)' }}
                    >
                      {currentNode.zone}
                    </span>
                    {campaign.player.ownedNodeIds.includes(currentNode.id) && (
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">
                        YOUR TURF
                      </span>
                    )}
                  </div>
                  <h2 className="font-sans text-lg sm:text-xl font-bold tracking-tight">
                    {currentNode.name}
                  </h2>
                  <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                    {currentNode.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                  <span
                    className="px-2 py-0.5 rounded-md border font-semibold"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  >
                    Sec {currentNode.security}%
                  </span>
                  {currentNode.controllerFactionId && (
                    <span
                      className="px-2 py-0.5 rounded-md border"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      {campaign.world.factions.find(
                        (f) => f.id === currentNode.controllerFactionId
                      )?.name ?? 'Controlled'}
                    </span>
                  )}
                  {campaign.player.activeSetup && (
                    <span className="px-2 py-0.5 rounded-md border bg-cyan-500/20 text-cyan-200 border-cyan-400/50 font-semibold">
                      {campaign.player.activeSetup.label} +{campaign.player.activeSetup.bonus}%
                    </span>
                  )}
                </div>
              </div>

              {/* Live Hazard Callout Banner (left accent bar) */}
              {currentNode.hazard && (
                <div
                  className="flex items-center gap-2 px-3 py-2 rounded-lg border-l-4 bg-rose-500/12 border border-rose-500/35 text-xs text-rose-200 font-mono"
                  style={{ borderLeftColor: '#f43f5e' }}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{currentNode.hazard}</span>
                </div>
              )}

              {/* Color-Coded #affordance Pills */}
              <div className="flex flex-wrap gap-1.5">
                {currentNode.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${affordancePillColor(
                      tag
                    )}`}
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              {/* Present Actors / Floor Items / Connected Exits */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
                <div
                  className="rounded-xl border p-2.5 space-y-1.5"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Present Here ({localActors.length})
                  </div>
                  {localActors.length === 0 ? (
                    <div className="text-[11px] opacity-60 italic">No one in sight.</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {localActors.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.08);
                            setDraftInput((prev) =>
                              prev.trim().length > 0
                                ? `${prev.trim()} ${act.name}`
                                : `Confront ${act.name}`
                            );
                          }}
                          className="text-left text-[11px] px-2 py-1 rounded-lg border cursor-pointer pg-btn-tactile"
                          style={{
                            borderColor: campaign.player.crewActorIds.includes(act.id)
                              ? 'rgba(34, 211, 238, 0.55)'
                              : 'var(--pg-border)',
                            backgroundColor: 'var(--pg-surface)',
                          }}
                          title={`${act.role} · Loyalty ${act.drives.loyalty} · Tap to reference`}
                        >
                          <span className="font-semibold">{act.name}</span>
                          <span className="opacity-65"> · {act.role}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  className="rounded-xl border p-2.5 space-y-1.5"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Visible Items ({floorAssets.length})
                  </div>
                  {floorAssets.length === 0 ? (
                    <div className="text-[11px] opacity-60 italic">Nothing left unattended.</div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {floorAssets.map((asset) => {
                        const isStash = asset.name.endsWith("'s Stash");
                        return (
                          <div
                            key={asset.id}
                            className="flex items-center justify-between gap-1.5 text-[11px]"
                          >
                            <span
                              className={
                                isStash ? 'text-amber-300 font-semibold truncate' : 'truncate'
                              }
                            >
                              {isStash ? '★ ' : ''}
                              {asset.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => handlePickupAsset(asset.id, asset.name)}
                              className="shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold cursor-pointer pg-btn-tactile"
                              style={{
                                borderColor: 'var(--pg-accent)',
                                color: 'var(--pg-accent)',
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

                <div
                  className="rounded-xl border p-2.5 space-y-1.5"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                >
                  <div
                    className="text-[10px] font-mono uppercase tracking-wider"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    Connected Exits ({connectedExits.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {connectedExits.map((ex) => (
                      <button
                        key={ex.id}
                        type="button"
                        onClick={() => handleCompileInput(`Slip quietly toward ${ex.name}`)}
                        className="text-[11px] px-2 py-1 rounded-lg border cursor-pointer pg-btn-tactile"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                        }}
                      >
                        → {ex.name}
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
                            className={`px-2 py-0.5 rounded-md border font-bold ${outcomeBadgeStyle(
                              entry.tier
                            )}`}
                          >
                            d100: {entry.roll} vs {entry.finalChance}% ·{' '}
                            {entry.tier?.replace(/_/g, ' ')}
                          </span>
                        )}
                        {entry.vitalityDelta && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md border font-bold ${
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
                            className={`px-1.5 py-0.5 rounded-md border font-bold ${
                              entry.creditsDelta > 0
                                ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                                : 'bg-white/5 text-amber-200/80 border-white/10'
                            } ${isLatest ? 'pg-animate-delta-float' : ''}`}
                          >
                            {entry.creditsDelta > 0
                              ? `+¢${entry.creditsDelta}`
                              : `-¢${Math.abs(entry.creditsDelta)}`}
                          </span>
                        )}
                      </div>
                    </div>

                    {entry.playerInput && entry.kind !== 'SCENE' && (
                      <div
                        className="text-sm font-sans font-medium italic"
                        style={{ color: 'var(--pg-text)' }}
                      >
                        “{entry.playerInput}”
                      </div>
                    )}

                    <ul className="space-y-1 text-xs sm:text-sm leading-relaxed">
                      {entry.mutations.map((m, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span style={{ color: spineColor }}>▸</span>
                          <span>{m}</span>
                        </li>
                      ))}
                    </ul>

                    {entry.offscreenSummary && (
                      <div
                        className="mt-2 ml-2 pl-3 py-1.5 border-l-2 rounded-r-md text-[11px] font-mono flex items-center gap-2"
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
                        <span>
                          <strong style={{ color: 'var(--pg-text)' }}>Elsewhere:</strong>{' '}
                          {entry.offscreenSummary}
                        </span>
                      </div>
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

        {/* ================= MAP TAB ================= */}
        {subTab === 'map' && (
          <div className="space-y-4" data-testid="v3-map-view">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-sans text-base font-bold">
                Living Territory Graph — {cartridge.title}
              </h2>
              <span className="text-xs font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                Owned: {campaign.player.ownedNodeIds.length} / {campaign.world.nodes.length} nodes
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {campaign.world.nodes.map((node) => {
                const isHere = node.id === currentNode.id;
                const isAdjacent = currentNode.connections.includes(node.id);
                const isOwned = campaign.player.ownedNodeIds.includes(node.id);
                const fac = campaign.world.factions.find((f) => f.id === node.controllerFactionId);
                const actorsHere = campaign.world.actors.filter(
                  (a) => a.alive && a.locationId === node.id
                );
                const itemsHere = campaign.world.assets.filter(
                  (a) => a.locationId === node.id && a.ownerActorId === null
                );

                return (
                  <div
                    key={node.id}
                    className="rounded-2xl border p-3.5 space-y-2 pg-surface-card"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: isHere
                        ? 'var(--pg-accent)'
                        : isOwned
                          ? 'rgba(16, 185, 129, 0.55)'
                          : 'var(--pg-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-sans font-bold text-sm">{node.name}</span>
                          {isHere && (
                            <span
                              className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded font-bold"
                              style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                            >
                              YOU
                            </span>
                          )}
                          {isOwned && (
                            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                              OWNED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                          {node.zone} · {fac ? fac.name : 'Unclaimed'} · Sec {node.security}% · Wealth{' '}
                          {node.wealth}
                        </div>
                      </div>

                      {isAdjacent && campaign.status === 'ALIVE' && (
                        <button
                          type="button"
                          onClick={() => {
                            setSubTab('play');
                            handleCompileInput(`Slip quietly toward ${node.name}`);
                          }}
                          className="shrink-0 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold cursor-pointer pg-btn-tactile"
                          style={{
                            borderColor: 'var(--pg-accent)',
                            color: 'var(--pg-accent)',
                          }}
                        >
                          Move Here →
                        </button>
                      )}
                    </div>

                    {node.hazard && (
                      <div className="text-[11px] font-mono text-rose-300">
                        ⚠ {node.hazard}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1">
                      {node.tags.map((t) => (
                        <span
                          key={t}
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${affordancePillColor(
                            t
                          )}`}
                        >
                          #{t}
                        </span>
                      ))}
                    </div>

                    <div className="text-[11px] flex flex-wrap gap-3" style={{ color: 'var(--pg-text-muted)' }}>
                      <span>Actors: {actorsHere.map((a) => a.name).join(', ') || 'None'}</span>
                      {itemsHere.length > 0 && (
                        <span className="text-amber-300">
                          Loot: {itemsHere.map((i) => i.name).join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================= GEAR & OPS TAB ================= */}
        {subTab === 'ops' && (
          <div className="space-y-4" data-testid="v3-ops-view">
            <section
              className="rounded-2xl border p-4 space-y-3 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <div>
                <h2 className="font-sans text-base font-bold">
                  {campaign.player.name} · {campaign.player.archetype}
                </h2>
                <p className="text-xs font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                  Zoom Tier: {campaign.player.tier} · Crew: {crewMembers.length} · Territory:{' '}
                  {campaign.player.ownedNodeIds.length} · Credits: ¢{campaign.player.credits}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {(Object.entries(campaign.player.skills) as Array<[string, number]>).map(
                  ([key, val]) => (
                    <div
                      key={key}
                      className="rounded-xl border p-2.5 text-center font-mono"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                        {key}
                      </div>
                      <div className="text-sm font-bold">{val}%</div>
                    </div>
                  )
                )}
              </div>
            </section>

            <section
              className="rounded-2xl border p-4 space-y-2.5 pg-surface-card"
              style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
            >
              <h3 className="font-sans text-sm font-bold">
                Carried Gear &amp; Evidence ({campaign.player.inventory.length})
              </h3>
              {campaign.player.inventory.length === 0 ? (
                <p className="text-xs italic" style={{ color: 'var(--pg-text-muted)' }}>
                  Travel light — claim floor assets, steal faction ledgers, or recover fallen stashes.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {campaign.player.inventory.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border p-2.5 text-xs flex items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                    >
                      <div>
                        <div className="font-semibold">{item.name}</div>
                        <div className="text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                          {item.kind} · Val ¢{item.value} · {item.tags.join(', ') || 'standard'}
                        </div>
                      </div>
                    </div>
                  ))}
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
                    : 'Unlock: Own 3+ nodes, flip a Leader, OR ¢500 + 2 clues'}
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
                          {d.label} (¢{cost})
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
          className="fixed bottom-0 inset-x-0 z-30 border-t shadow-[0_-8px_28px_rgba(0,0,0,0.45)]"
          style={{
            backgroundColor: 'var(--pg-surface)',
            borderColor: 'var(--pg-border)',
          }}
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-5 py-3">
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
                              handleCompileInput(pivot.promptText);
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
                            handleCompileInput(pivot.promptText);
                          }}
                          className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-slate-500/55 bg-slate-700/50 text-slate-100 cursor-pointer pg-btn-tactile"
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
                    const active = pendingContract.stimulus === st;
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
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={draftInput}
                    onChange={(e) => setDraftInput(e.target.value)}
                    placeholder={`What does ${campaign.player.name} do in ${currentNode.name}?`}
                    className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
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
                    className="px-4 py-2.5 rounded-xl font-sans text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 pg-btn-tactile"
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
