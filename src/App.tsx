import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Plus,
  Settings,
  Skull,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  CampaignState,
  CharacterProfile,
  DiceMode,
  GraveyardRecord,
  PaletteId,
  ParsedActionPlan,
  RulesetConfig,
  TurnLogEntry,
  WorldPreset,
  WoundEntry,
} from './types/game';
import {
  DEFAULT_SETTINGS,
  clearActiveSession,
  deleteCampaign,
  deleteCustomWorld,
  getAllCampaigns,
  getAllV3Campaigns,
  getCustomRulesets,
  getCustomWorlds,
  getGraveyard,
  getRoster,
  getSettings,
  loadActiveSession,
  recordDeathInGraveyard,
  saveActiveSession,
  saveCampaign,
  saveCustomRuleset,
  saveCustomWorld,
  saveSettings,
  saveToRoster,
  saveV3Campaign,
  type ActiveSessionRecord,
} from './storage/db';
import type { ParsedVaultResult } from './storage/importers';
import { sfx } from './audio/sfx';
import { createNewCampaign, sanitizeCampaignInventory } from './engine/worldGenerator';
import {
  migrateLegacySkills,
  migrateLegacyVitality,
  normalizeStartingVitality,
} from './engine/scaleMigration';
import {
  buildTaggedInventory,
  ensureNpcStateMachine,
  hydrateLocationObjects,
  sanitizeNoOrPlaceholder,
} from './engine/entityAndItemState';
import { parseFreeformAction } from './engine/intentParser';
import {
  appendLogEntry,
  commitResolvedTurn,
  injectWorldEvent,
  resolvePhysicalD100Roll,
  rollForPlan,
  undoLastTurn,
  type RolledDicePreview,
} from './engine/codeBrain';
import { webLlmNarrator } from './ai/webLlmNarrator';
import {
  ARCHETYPE_TEMPLATES,
  BUILT_IN_FLAWS,
  BUILT_IN_WORLDS,
  RANDOM_CHARACTER_POOL,
} from './worlds/builtInWorlds';
import { BUILT_IN_RULESETS } from './rulesets/builtInRulesets';
import { CampaignWizard, type WizardLaunchPayload } from './components/CampaignWizard';
import { WorldForgeScreen } from './components/WorldForgeScreen';
import { PlayScreen } from './components/PlayScreen';
import { DiceTray } from './components/DiceTray';
import { SettingsModal } from './components/SettingsModal';
import { GraveyardModal } from './components/GraveyardModal';
import { V3PlayView } from './components/V3PlayView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DevBrainModal } from './components/DevBrainModal';
import {
  V3_ARCHETYPES,
  createV3Campaign,
  type V3Archetype,
  type V3CampaignState,
} from './sim/v3Campaign';
import { WORLD_CARTRIDGE_LIST, getWorldCartridge } from './sim/cartridges';
import type { PreRollContract } from './sim/actionCompiler';

type AppScreen = 'title' | 'wizard' | 'forging' | 'playing' | 'playing-v3';

/** Migrate any legacy palette names seamlessly to the 5 offline palettes */
function normalizePalette(raw: string | undefined): PaletteId {
  if (raw === 'phosphor-green' || raw === 'slate-sage') return 'phosphor-green';
  if (raw === 'amber-crt') return 'amber-crt';
  if (raw === 'bone-ink' || raw === 'parchment-ink') return 'bone-ink';
  if (raw === 'bloodline' || raw === 'crimson-night') return 'bloodline';
  return 'noir-slate';
}

/** Strict runtime schema guard so pre-Pass-1 or corrupted v3 saves never crash boot */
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

/** Backwards-compatible migration for any earlier v2 campaigns stored in IndexedDB */
function normalizeCampaign(raw: CampaignState): CampaignState {
  const wounds: WoundEntry[] = (raw.wounds ?? []).map((w) =>
    typeof w === 'string'
      ? { code: 'GRAZED', label: w, severity: 'minor', turnInflicted: raw.turn }
      : w
  );

  const locations = (raw.locations ?? []).map((loc, idx) => ({
    ...loc,
    noise: loc.noise ?? 'QUIET',
    distance: loc.distance ?? 'MID',
    exitStatus:
      loc.exitStatus ??
      Object.fromEntries((loc.connections ?? []).map((cid) => [cid, 'CLEAR' as const])),
    bloodTrail: loc.bloodTrail ?? false,
    cover: (loc.cover ?? []).map((c, cIdx) => sanitizeNoOrPlaceholder(c, idx + cIdx)),
    hazards: (loc.hazards ?? []).map((h, hIdx) => sanitizeNoOrPlaceholder(h, idx + hIdx)),
    droppedLoot: loc.droppedLoot ?? [],
    npcs: (loc.npcs ?? []).map((npc) => {
      const seen = npc.encountered ?? (loc.visited || npc.status !== 'ACTIVE');
      const isMonster = npc.entityType === 'MONSTER';
      return ensureNpcStateMachine({
        ...npc,
        entityType: npc.entityType ?? 'NPC',
        status: npc.status ?? (npc.alive ? 'ACTIVE' : 'DEAD'),
        calmTell: npc.calmTell ?? 'watches the room quietly',
        panicOrCombatTell: npc.panicOrCombatTell ?? 'moves sharply behind cover',
        encountered: seen,
        heardRumor: npc.heardRumor ?? false,
        lastKnownRoomName: npc.lastKnownRoomName ?? (loc.visited ? loc.name : undefined),
        discoveredFacts:
          npc.discoveredFacts ??
          (seen
            ? [
                isMonster
                  ? `Observed trait: ${npc.traits?.[0] ?? npc.gear}`
                  : `Spotted carrying: ${npc.gear}`,
              ]
            : []),
        dropEvidence: npc.dropEvidence ?? {
          title: 'Folded Patrol Note',
          detail: 'Marks a patrol gap along the adjoining lane.',
          itemType: 'note' as const,
        },
      });
    }),
  }));

  locations.forEach((loc, idx) => {
    loc.objects = hydrateLocationObjects(loc, locations, (raw.seed ?? 0) + idx);
  });

  const { inventory: cleanedInventory } = sanitizeCampaignInventory(raw);
  const taggedInventory = buildTaggedInventory(cleanedInventory, raw.taggedInventory);
  const { skills: migratedSkills } = migrateLegacySkills(raw.character?.skills);
  const migratedVit = migrateLegacyVitality(raw.vitality, raw.maxVitality);
  const normalizedStartingVit = normalizeStartingVitality(raw.ruleset?.startingVitality);

  return {
    ...raw,
    character: {
      ...raw.character,
      skills: migratedSkills,
    },
    ruleset: {
      ...raw.ruleset,
      diceSystem: 'd100',
      startingVitality: normalizedStartingVit,
    },
    vitality: migratedVit.vitality,
    maxVitality: migratedVit.maxVitality,
    locations,
    wounds,
    supplies: raw.supplies ?? 3,
    ammo: raw.ammo ?? 6,
    inventory: cleanedInventory,
    taggedInventory,
    combatState: raw.combatState ?? 'EXPLORATION',
    playerCover: raw.playerCover ?? 'SOLID_COVER',
    looseEnds: raw.looseEnds ?? [],
    customEvents: raw.customEvents ?? [],
    undoStack: raw.undoStack ?? [],
    undoLocked: raw.undoLocked ?? false,
  };
}

function tierBadgeClass(tier: 'STREET' | 'CREW' | 'EMPIRE'): string {
  if (tier === 'EMPIRE') return 'bg-amber-500/20 text-amber-300 border-amber-400/50';
  if (tier === 'CREW') return 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50';
  return 'bg-amber-600/20 text-amber-200 border-amber-500/40';
}

function AppCore() {
  const [screen, setScreen] = useState<AppScreen>('title');
  const [hydrated, setHydrated] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [campaigns, setCampaigns] = useState<CampaignState[]>([]);
  const [roster, setRoster] = useState<CharacterProfile[]>([]);
  const [graveyard, setGraveyard] = useState<GraveyardRecord[]>([]);
  const [customWorlds, setCustomWorlds] = useState<WorldPreset[]>([]);
  const [customRulesets, setCustomRulesets] = useState<RulesetConfig[]>([]);

  const [preferredSlot, setPreferredSlot] = useState<1 | 2 | 3 | undefined>(undefined);
  const [activeCampaign, setActiveCampaign] = useState<CampaignState | null>(null);
  const [v3Campaigns, setV3Campaigns] = useState<V3CampaignState[]>([]);
  const [activeV3Campaign, setActiveV3Campaign] = useState<V3CampaignState | null>(null);
  const [resumedSession, setResumedSession] = useState<ActiveSessionRecord | null>(null);

  // Title Screen Modals (New Campaign, Continue Campaign, Secret Dev Brain)
  const [v3ModalOpen, setV3ModalOpen] = useState(false);
  const [continueModalOpen, setContinueModalOpen] = useState(false);
  const [devBrainOpen, setDevBrainOpen] = useState(false);

  const [v3DraftSlot, setV3DraftSlot] = useState<1 | 2 | 3>(1);
  const [v3DraftCartridgeId, setV3DraftCartridgeId] = useState<string>(
    WORLD_CARTRIDGE_LIST[0]?.id ?? 'iron_meridian'
  );
  const [v3DraftName, setV3DraftName] = useState<string>('Vex Calder');
  const [v3DraftArchetype, setV3DraftArchetype] = useState<V3Archetype>('Infiltrator');
  const [v3DraftSeed, setV3DraftSeed] = useState<string>('');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [graveyardOpen, setGraveyardOpen] = useState(false);

  // Interactive Dice Tray & Tactical Alert state (Legacy v2)
  const [pendingPlan, setPendingPlan] = useState<ParsedActionPlan | null>(null);
  const [rolledPreview, setRolledPreview] = useState<RolledDicePreview | null>(null);
  const [, setDevilBargainAccepted] = useState(false);
  const [tacticalAlert, setTacticalAlert] = useState<string | null>(null);
  const [isNarrating, setIsNarrating] = useState(false);

  // Single-run guard for cold-boot resume + 7-tap timestamps for hidden Dev Brain Console
  const hasBootedRef = useRef(false);
  const v3TapTimesRef = useRef<number[]>([]);

  // Sync palette to documentElement and audio settings to Web Audio engine
  useEffect(() => {
    document.documentElement.setAttribute('data-palette', settings.palette);
    sfx.configure(settings.sfxEnabled, settings.sfxVolume);
  }, [settings]);

  // Mirror game state machine to body dataset
  useEffect(() => {
    document.body.dataset.state =
      screen === 'playing' || screen === 'playing-v3'
        ? 'playing'
        : screen === 'forging'
          ? 'forging'
          : 'title';
  }, [screen]);

  // Initial IndexedDB hydration + guarded Zero-Reset Cold Boot Session Resume (runs once)
  useEffect(() => {
    if (hasBootedRef.current) return;
    hasBootedRef.current = true;
    let mounted = true;

    (async () => {
      try {
        const [
          loadedSettings,
          loadedCampaigns,
          loadedV3Raw,
          loadedRoster,
          loadedGraveyard,
          loadedWorlds,
          loadedRulesets,
        ] = await Promise.all([
          getSettings(),
          getAllCampaigns(),
          getAllV3Campaigns(),
          getRoster(),
          getGraveyard(),
          getCustomWorlds(),
          getCustomRulesets(),
        ]);

        if (!mounted) return;

        const safeV3Campaigns = (loadedV3Raw ?? []).filter(isSafeV3Campaign);
        const migratedCampaigns = (loadedCampaigns ?? []).map((rawCamp) => {
          const cleaned = normalizeCampaign(rawCamp);
          const invCheck = sanitizeCampaignInventory(rawCamp);
          const skillCheck = migrateLegacySkills(rawCamp.character?.skills);
          const vitCheck = migrateLegacyVitality(rawCamp.vitality, rawCamp.maxVitality);
          if (invCheck.changed || skillCheck.migrated || vitCheck.migrated) {
            void saveCampaign(cleaned);
          }
          return cleaned;
        });

        const safeModelId =
          loadedSettings.localAiModel === 'Llama-3.2-1B-Instruct-q4f16_1-MLC' ||
          loadedSettings.localAiModel === 'Qwen3-1.7B-q4f16_1-MLC'
            ? loadedSettings.localAiModel
            : 'Llama-3.2-1B-Instruct-q4f16_1-MLC';

        setSettings({
          ...DEFAULT_SETTINGS,
          ...loadedSettings,
          instantRoll: false,
          diceMode: loadedSettings.diceMode === 'physical' ? 'physical' : 'virtual-3d',
          devilsBargainsEnabled: loadedSettings.devilsBargainsEnabled === true,
          showBrainTrace: loadedSettings.showBrainTrace === true,
          palette: normalizePalette(loadedSettings.palette),
          localAiModel: safeModelId,
        });
        setCampaigns(migratedCampaigns);
        setV3Campaigns(safeV3Campaigns);
        setRoster(loadedRoster);
        setGraveyard(loadedGraveyard);
        setCustomWorlds(loadedWorlds);
        setCustomRulesets(loadedRulesets);

        // Guarded Cold-Boot Session Resume: validate schema before restoring!
        let restoredFromSession = false;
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
                restoredFromSession = true;
              } else {
                clearActiveSession();
              }
            } else {
              const matchV2 = migratedCampaigns.find(
                (c) => c.slotId === savedSession.activeSlotId
              );
              if (matchV2) {
                setActiveCampaign(matchV2);
                setResumedSession(savedSession);
                setScreen('playing');
                restoredFromSession = true;
              } else {
                clearActiveSession();
              }
            }
          }
        } catch {
          clearActiveSession();
        }

        if (!restoredFromSession) {
          const params = new URLSearchParams(window.location.search);
          if (params.get('autostart') === '1') {
            if (migratedCampaigns.length > 0) {
              setActiveCampaign(migratedCampaigns[0]);
              setScreen('playing');
            } else {
              const tpl = ARCHETYPE_TEMPLATES[0];
              const autoChar: CharacterProfile = {
                id: `char-auto-${Date.now()}`,
                name: 'Maren Vance',
                role: tpl.role,
                goal: RANDOM_CHARACTER_POOL.goals[0],
                perk: tpl.perk,
                flaw: BUILT_IN_FLAWS[0],
                skills: { ...tpl.skills },
                avatar: { ...tpl.suggestedAvatar },
                campaignsSurvived: 0,
                createdAt: Date.now(),
              };
              const fresh = createNewCampaign({
                slotId: 1,
                playMode: 'visual',
                character: autoChar,
                world: BUILT_IN_WORLDS[0],
                ruleset: BUILT_IN_RULESETS[0],
                seed: 7742,
                legacyRecords: loadedGraveyard,
              });
              setActiveCampaign(fresh);
              setScreen('playing');
            }
          }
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
      const [c, v3c, r, g, w, rs] = await Promise.all([
        getAllCampaigns(),
        getAllV3Campaigns(),
        getRoster(),
        getGraveyard(),
        getCustomWorlds(),
        getCustomRulesets(),
      ]);
      setCampaigns(c.map(normalizeCampaign));
      setV3Campaigns(v3c.filter(isSafeV3Campaign));
      setRoster(r);
      setGraveyard(g);
      setCustomWorlds(w);
      setCustomRulesets(rs);
    } catch {
      // Keep current in-memory state if IndexedDB refresh transiently fails
    }
  }, []);

  const handleRecoverToTitle = useCallback(() => {
    clearActiveSession();
    setResumedSession(null);
    setActiveV3Campaign(null);
    setActiveCampaign(null);
    setPendingPlan(null);
    setRolledPreview(null);
    setScreen('title');
  }, []);

  const handleV3BadgeTap = () => {
    const now = Date.now();
    const recent = v3TapTimesRef.current.filter((t) => now - t <= 4000);
    recent.push(now);
    v3TapTimesRef.current = recent;
    if (recent.length >= 7) {
      v3TapTimesRef.current = [];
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

  const handleImportVaultAsset = async (
    result: Extract<ParsedVaultResult, { ok: true }>
  ) => {
    if (result.kind === 'character') {
      await saveToRoster(result.data);
    } else if (result.kind === 'world') {
      await saveCustomWorld(result.data);
    } else if (result.kind === 'ruleset') {
      await saveCustomRuleset(result.data);
    } else if (result.kind === 'save') {
      const normalized = normalizeCampaign(result.data);
      await saveCampaign(normalized);
      setActiveCampaign(normalized);
      setScreen('playing');
    }
    await refreshPersistence();
  };

  const handleStartNewLegacyV2 = (slot?: 1 | 2 | 3) => {
    setV3ModalOpen(false);
    setContinueModalOpen(false);
    setPreferredSlot(slot);
    setTacticalAlert(null);
    setPendingPlan(null);
    setRolledPreview(null);
    setScreen('wizard');
  };

  const handleContinueCampaign = (campaign: CampaignState) => {
    const normalized = normalizeCampaign(campaign);
    setContinueModalOpen(false);
    setActiveCampaign(normalized);
    setTacticalAlert(null);
    setPendingPlan(null);
    setRolledPreview(null);
    saveActiveSession({
      activeSlotId: normalized.slotId,
      version: 2,
      activeSubTab: 'play',
      draftInput: '',
      pendingContract: null,
      updatedAt: Date.now(),
    });
    setScreen('playing');
  };

  const handleDeleteSlot = async (slotId: 1 | 2 | 3) => {
    const curSession = loadActiveSession();
    if (curSession?.activeSlotId === slotId) {
      clearActiveSession();
    }
    await deleteCampaign(slotId);
    await refreshPersistence();
  };

  const openNewV3Launcher = (slot?: 1 | 2 | 3) => {
    const occupied = new Set([
      ...campaigns.map((c) => c.slotId),
      ...v3Campaigns.map((c) => c.slotId),
    ]);
    const defaultSlot: 1 | 2 | 3 =
      slot ??
      ([1, 2, 3].find((s) => !occupied.has(s as 1 | 2 | 3)) as 1 | 2 | 3 | undefined) ??
      1;
    setV3DraftSlot(defaultSlot);
    setContinueModalOpen(false);
    setV3ModalOpen(true);
    sfx.playClick(1.06);
  };

  const handleLaunchV3Campaign = async () => {
    const fresh = createV3Campaign({
      slotId: v3DraftSlot,
      cartridgeId: v3DraftCartridgeId,
      playerName: v3DraftName,
      archetype: v3DraftArchetype,
      seed: v3DraftSeed,
    });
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
    setV3ModalOpen(false);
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

  const handleDeleteCustomWorld = async (worldId: string) => {
    const deleted = await deleteCustomWorld(worldId);
    if (deleted) {
      await refreshPersistence();
    }
  };

  const handleWizardLaunch = async (payload: WizardLaunchPayload) => {
    const forged = createNewCampaign({
      slotId: payload.slotId,
      playMode: payload.playMode,
      character: payload.character,
      world: payload.world,
      ruleset: payload.ruleset,
      legacyRecords: graveyard,
    });

    await saveCampaign(forged);
    await saveToRoster(payload.character);
    if (payload.saveCustomWorld) {
      await saveCustomWorld(payload.world);
    }
    if (payload.saveCustomRuleset) {
      await saveCustomRuleset(payload.ruleset);
    }
    if (payload.ruleset.isCustom) {
      const nextSettings: AppSettings = {
        ...settings,
        devilsBargainsEnabled: Boolean(payload.ruleset.devilsBargains),
      };
      setSettings(nextSettings);
      await saveSettings(nextSettings);
    }

    setActiveCampaign(forged);
    setTacticalAlert(null);
    setPendingPlan(null);
    setRolledPreview(null);
    saveActiveSession({
      activeSlotId: forged.slotId,
      version: 2,
      activeSubTab: 'play',
      draftInput: '',
      pendingContract: null,
      updatedAt: Date.now(),
    });
    await refreshPersistence();
    setScreen('forging');
  };

  // Legacy v2 turn finalizer
  const finalizeAndNarrateTurn = async (
    plan: ParsedActionPlan,
    roll?: RolledDicePreview['roll'],
    acceptDevilsBargain = false
  ) => {
    if (!activeCampaign) return;

    const bargainsAllowed = settings.devilsBargainsEnabled === true;
    const canApplyBargain = Boolean(
      acceptDevilsBargain === true &&
        bargainsAllowed &&
        roll &&
        (roll.tier === 'failure' || roll.tier === 'critical-failure')
    );

    setIsNarrating(true);
    const { nextCampaign, factCard, graveyardRecord, soundCue, escalationDeltas } =
      commitResolvedTurn({
        campaign: activeCampaign,
        plan,
        roll,
        acceptDevilsBargain: canApplyBargain,
        allowDevilsBargains: bargainsAllowed,
      });

    const effectiveModel = settings.localAiEnabled ? settings.localAiModel : 'none';
    const { narrative, source } = await webLlmNarrator.narrateTurn(
      factCard,
      nextCampaign,
      effectiveModel,
      plan.rawInput
    );

    const activeLoc =
      nextCampaign.locations.find((l) => l.id === nextCampaign.currentLocationId) ??
      nextCampaign.locations[0];

    const finalRoll =
      roll && canApplyBargain
        ? {
            ...roll,
            tier: 'mixed' as const,
            devilsBargainUsed: true,
            summary: `${roll.summary.replace(/\s*·\s*(?:CRIT FAIL|MISS(?:\s*·\s*CRIT FAIL)?)$/, '')} · MIXED (Devil's Bargain)`,
          }
        : roll;

    const deltas: string[] = [];
    if (factCard.devilsBargainCost) deltas.push(`Devil's Bargain (${factCard.devilsBargainCost})`);
    if (factCard.woundDelta) deltas.push(`Wound: ${factCard.woundDelta}`);
    if (factCard.evidenceDropped) deltas.push(`Evidence: ${factCard.evidenceDropped.split(':')[0]}`);
    for (const esc of escalationDeltas) {
      deltas.push(esc);
    }
    if (factCard.offscreenEvent && !escalationDeltas.includes(factCard.offscreenEvent)) {
      deltas.push(factCard.offscreenEvent);
    }
    if (nextCampaign.vitality !== activeCampaign.vitality) {
      const diff = nextCampaign.vitality - activeCampaign.vitality;
      deltas.push(`${diff > 0 ? `+${diff}` : diff} ${nextCampaign.ruleset.primaryMeterLabel}`);
    }
    if (nextCampaign.secondaryMeter !== activeCampaign.secondaryMeter) {
      const diff = nextCampaign.secondaryMeter - activeCampaign.secondaryMeter;
      deltas.push(`${diff > 0 ? `+${diff}` : diff} ${nextCampaign.ruleset.secondaryMeterLabel}`);
    }
    if (nextCampaign.currentLocationId !== activeCampaign.currentLocationId) {
      deltas.push(`Moved to ${activeLoc.name}`);
    }
    if (!plan.requiresRoll && deltas.length === 0) {
      deltas.push('Zero-risk action');
    }

    const logEntry: TurnLogEntry = {
      id: `turn-${nextCampaign.turn}-${Date.now()}`,
      turn: nextCampaign.turn,
      locationId: activeLoc.id,
      locationName: activeLoc.name,
      playerInput: plan.rawInput,
      narrative,
      narratorSource: source,
      roll: finalRoll,
      deltas,
      brainTrace: factCard.brainTrace,
      timestamp: Date.now(),
    };

    const committed = appendLogEntry(nextCampaign, logEntry);

    if (soundCue === 'chime') {
      sfx.playChime();
    } else if (soundCue === 'danger') {
      sfx.playDangerPulse();
    }

    setPendingPlan(null);
    setRolledPreview(null);
    setDevilBargainAccepted(false);
    setIsNarrating(false);
    setActiveCampaign(committed);

    await saveCampaign(committed);
    if (graveyardRecord) {
      await recordDeathInGraveyard(graveyardRecord);
    }
    await refreshPersistence();
  };

  const handleSubmitFreeform = async (
    input: string,
    explicitTargetLocationId?: string
  ) => {
    if (!activeCampaign) return;
    setTacticalAlert(null);
    setDevilBargainAccepted(false);

    const plan = parseFreeformAction(input, activeCampaign, explicitTargetLocationId);

    if (plan.rejected) {
      sfx.playDangerPulse();
      setTacticalAlert(
        plan.tacticalBlock ?? plan.rejectionReason ?? 'That action is not possible here.'
      );
      return;
    }

    if (!plan.requiresRoll) {
      await finalizeAndNarrateTurn(plan, undefined, false);
      return;
    }

    sfx.playClick(1.08);
    setDevilBargainAccepted(false);
    setPendingPlan(plan);
    setRolledPreview(null);
  };

  const handleRollDice = () => {
    if (!pendingPlan || !activeCampaign) return;
    setDevilBargainAccepted(false);
    const preview = rollForPlan(
      pendingPlan,
      activeCampaign,
      Math.random,
      settings.devilsBargainsEnabled === true
    );
    setRolledPreview(preview);
  };

  const handleSubmitPhysicalRoll = (rawValue: number) => {
    if (!pendingPlan || !activeCampaign) return;
    const res = resolvePhysicalD100Roll(
      pendingPlan,
      activeCampaign,
      rawValue,
      settings.devilsBargainsEnabled === true
    );
    if (!res.ok) return;
    setDevilBargainAccepted(false);
    setRolledPreview(res.preview);
  };

  const handleChangeDiceMode = (mode: DiceMode) => {
    void handleUpdateSettings({ ...settings, diceMode: mode });
  };

  const handleResolveTrayChoice = async (acceptDevilsBargain: boolean) => {
    if (!pendingPlan || !rolledPreview) return;
    const explicitlyAccepted = Boolean(
      acceptDevilsBargain === true &&
        settings.devilsBargainsEnabled === true &&
        (rolledPreview.roll.tier === 'failure' ||
          rolledPreview.roll.tier === 'critical-failure') &&
        rolledPreview.offersDevilsBargain
    );
    setDevilBargainAccepted(explicitlyAccepted);
    await finalizeAndNarrateTurn(pendingPlan, rolledPreview.roll, explicitlyAccepted);
  };

  const handleUndoTurn = async () => {
    if (!activeCampaign) return;
    const restored = undoLastTurn(activeCampaign);
    if (!restored) return;
    setActiveCampaign(restored);
    setTacticalAlert(null);
    await saveCampaign(restored);
    await refreshPersistence();
  };

  const handleDropItem = async (itemIndex: number) => {
    if (!activeCampaign) return;
    const nextInv = activeCampaign.inventory.filter((_, idx) => idx !== itemIndex);
    const updated: CampaignState = {
      ...activeCampaign,
      inventory: nextInv,
      taggedInventory: buildTaggedInventory(nextInv, activeCampaign.taggedInventory),
    };
    setActiveCampaign(updated);
    await saveCampaign(updated);
    await refreshPersistence();
  };

  const handleInjectWorldEvent = async (eventText: string) => {
    if (!activeCampaign) return;
    const updated = injectWorldEvent(activeCampaign, eventText);
    setActiveCampaign(updated);
    await saveCampaign(updated);
    await refreshPersistence();
  };

  const handleTogglePlayMode = async () => {
    if (!activeCampaign) return;
    const updated: CampaignState = {
      ...activeCampaign,
      playMode: activeCampaign.playMode === 'visual' ? 'text' : 'visual',
    };
    setActiveCampaign(updated);
    await saveCampaign(updated);
    await refreshPersistence();
  };

  const activeSlotCount = ([1, 2, 3] as const).filter(
    (s) =>
      v3Campaigns.some((c) => c.slotId === s) || campaigns.some((c) => c.slotId === s)
  ).length;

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
          className="relative min-h-screen w-full flex flex-col justify-between overflow-x-hidden"
          style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
          data-testid="title-hero-screen"
        >
          {/* Floating Top-Right Controls */}
          <div className="w-full max-w-5xl mx-auto px-4 pt-4 flex items-center justify-end gap-2">
            {graveyard.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  sfx.playClick(1.04);
                  setGraveyardOpen(true);
                }}
                className="w-10 h-10 rounded-full border flex items-center justify-center cursor-pointer pg-surface-card pg-btn-tactile"
                style={{
                  backgroundColor: 'var(--pg-surface)',
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text-muted)',
                }}
                aria-label="Fallen Graveyard"
                title={`Graveyard (${graveyard.length})`}
              >
                <Skull className="w-4 h-4" />
              </button>
            )}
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

              {/* Wordmark + Interactive v3 Badge (7-tap opens DevBrainModal) */}
              <div className="flex items-center justify-center gap-2.5">
                <h1
                  className="font-sans text-3xl sm:text-4xl font-bold tracking-tight"
                  style={{ color: 'var(--pg-text)' }}
                >
                  Pocket Grimoire
                </h1>
                <button
                  type="button"
                  onClick={handleV3BadgeTap}
                  className="px-2 py-0.5 rounded-md border text-xs font-mono font-bold tracking-wider uppercase cursor-pointer pg-btn-tactile select-none"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--pg-accent) 16%, var(--pg-surface))',
                    borderColor: 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))',
                    color: 'var(--pg-accent)',
                  }}
                  title="Pocket Grimoire v3"
                  data-testid="title-v3-badge"
                >
                  v3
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
                  onClick={() => openNewV3Launcher()}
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

      {/* NEW CAMPAIGN MODAL */}
      {v3ModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
          data-testid="v3-launch-modal"
          role="dialog"
          aria-modal="true"
          aria-label="New Campaign"
        >
          <div
            className="w-full max-w-lg rounded-2xl border p-5 space-y-4 max-h-[90vh] overflow-y-auto pg-surface-card pg-animate-card-pop"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'color-mix(in srgb, var(--pg-accent) 55%, var(--pg-border))',
              color: 'var(--pg-text)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div
                  className="text-[10px] font-mono uppercase tracking-widest"
                  style={{ color: 'var(--pg-accent)' }}
                >
                  50-Tick Pre-Simulated History
                </div>
                <h2 className="font-sans text-lg font-bold tracking-tight">New Campaign</h2>
              </div>
              <button
                type="button"
                onClick={() => setV3ModalOpen(false)}
                className="p-1.5 rounded-lg border cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Cartridge Picker */}
            <div className="space-y-1.5">
              <label
                className="text-[11px] font-mono uppercase tracking-wider"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                World Cartridge
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {WORLD_CARTRIDGE_LIST.map((cart) => {
                  const selected = v3DraftCartridgeId === cart.id;
                  return (
                    <button
                      key={cart.id}
                      type="button"
                      onClick={() => setV3DraftCartridgeId(cart.id)}
                      className="text-left rounded-xl border p-3 space-y-1 cursor-pointer pg-btn-tactile"
                      style={{
                        backgroundColor: selected ? 'var(--pg-accent)' : 'var(--pg-bg)',
                        borderColor: selected ? 'var(--pg-accent)' : 'var(--pg-border)',
                        color: selected ? '#0b0e13' : 'var(--pg-text)',
                      }}
                    >
                      <div className="font-sans font-bold text-sm">{cart.title}</div>
                      <div className="text-[10px] font-mono uppercase opacity-80">
                        {cart.scopeMode.replace('_', ' ')}
                      </div>
                      <div className="text-[11px] opacity-85 leading-snug">{cart.tagline}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Name & Seed */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  className="text-[11px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Character Name
                </label>
                <input
                  type="text"
                  value={v3DraftName}
                  onChange={(e) => setV3DraftName(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  data-testid="v3-name-input"
                />
              </div>
              <div className="space-y-1">
                <label
                  className="text-[11px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Seed (Optional)
                </label>
                <input
                  type="text"
                  value={v3DraftSeed}
                  onChange={(e) => setV3DraftSeed(e.target.value)}
                  placeholder="Random if blank"
                  className="w-full rounded-lg border px-3 py-2 text-sm font-mono focus:outline-none"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                />
              </div>
            </div>

            {/* Archetype Picker */}
            <div className="space-y-1.5">
              <label
                className="text-[11px] font-mono uppercase tracking-wider"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                Archetype
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(V3_ARCHETYPES) as V3Archetype[]).map((arch) => {
                  const selected = v3DraftArchetype === arch;
                  return (
                    <button
                      key={arch}
                      type="button"
                      onClick={() => setV3DraftArchetype(arch)}
                      className="text-left rounded-xl border p-2.5 cursor-pointer pg-btn-tactile"
                      style={{
                        backgroundColor: selected ? 'var(--pg-accent)' : 'var(--pg-bg)',
                        borderColor: selected ? 'var(--pg-accent)' : 'var(--pg-border)',
                        color: selected ? '#0b0e13' : 'var(--pg-text)',
                      }}
                    >
                      <div className="font-mono text-xs font-bold">{arch}</div>
                      <div className="text-[10px] opacity-80 leading-snug mt-0.5">
                        {V3_ARCHETYPES[arch].tagline}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Save Slot & Confirm */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 text-xs font-mono">
                <span style={{ color: 'var(--pg-text-muted)' }}>Slot:</span>
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setV3DraftSlot(s)}
                    className="px-2.5 py-1 rounded-lg border cursor-pointer pg-btn-tactile"
                    style={{
                      backgroundColor: v3DraftSlot === s ? 'var(--pg-accent)' : 'var(--pg-bg)',
                      borderColor: v3DraftSlot === s ? 'var(--pg-accent)' : 'var(--pg-border)',
                      color: v3DraftSlot === s ? '#0b0e13' : 'var(--pg-text)',
                    }}
                  >
                    #{s}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleLaunchV3Campaign()}
                className="px-5 py-2.5 rounded-xl font-sans text-xs font-bold cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                data-testid="v3-confirm-launch-btn"
              >
                Generate &amp; Enter World
              </button>
            </div>

            {/* Secondary Legacy v2 Option tucked neatly inside New Campaign modal */}
            <div
              className="pt-3 border-t flex items-center justify-between text-[11px] font-mono"
              style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
            >
              <span>Prefer the older engine?</span>
              <button
                type="button"
                onClick={() => handleStartNewLegacyV2(v3DraftSlot)}
                className="underline hover:opacity-90 cursor-pointer"
                style={{ color: 'var(--pg-text)' }}
                data-testid="legacy-v2-wizard-link"
              >
                Launch Legacy v2 Wizard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONTINUE CAMPAIGN MODAL (3 Save Slots with Vitality Bars & Zoom Tier Badges) */}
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
                const v2Save = campaigns.find((c) => c.slotId === slotId);

                if (v3Save) {
                  const cart = getWorldCartridge(v3Save.world.cartridgeId);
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
                          <div className="flex items-center gap-2 text-[10px] font-mono">
                            <span style={{ color: 'var(--pg-text-muted)' }}>SLOT {slotId}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${tierBadgeClass(
                                v3Save.player.tier
                              )}`}
                            >
                              v3 · {v3Save.player.tier}
                            </span>
                            <span style={{ color: 'var(--pg-text-muted)' }}>
                              Turn {v3Save.turn} · Tick {v3Save.world.tick}
                            </span>
                          </div>
                          <div className="font-sans text-sm font-bold mt-1 truncate">
                            {v3Save.player.name} · {cart.title}
                          </div>
                        </div>
                        <span className="text-xs font-mono text-amber-300 shrink-0">
                          ¢{v3Save.player.credits}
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

                if (v2Save) {
                  const vitPct = Math.max(
                    0,
                    Math.min(
                      100,
                      Math.round((v2Save.vitality / Math.max(1, v2Save.maxVitality)) * 100)
                    )
                  );
                  return (
                    <div
                      key={slotId}
                      className="rounded-xl border p-3.5 space-y-2.5"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'var(--pg-border)',
                      }}
                      data-testid={`save-slot-${slotId}`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span style={{ color: 'var(--pg-text-muted)' }}>SLOT {slotId}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-white/80 border border-white/15">
                          v2 Classic · Turn {v2Save.turn}
                        </span>
                      </div>
                      <div className="font-sans text-sm font-bold truncate">
                        {v2Save.character.name} · {v2Save.world.name}
                      </div>
                      <div className="h-1.5 w-full rounded-full overflow-hidden bg-white/10">
                        <div
                          className="h-full rounded-full bg-emerald-400"
                          style={{ width: `${vitPct}%` }}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleContinueCampaign(v2Save)}
                          className="flex-1 py-2 rounded-lg border font-sans text-xs font-semibold cursor-pointer pg-btn-tactile"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                          }}
                        >
                          Resume v2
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
                      onClick={() => openNewV3Launcher(slotId)}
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

      {screen === 'wizard' && (
        <CampaignWizard
          initialSlot={preferredSlot}
          existingCampaigns={campaigns}
          roster={roster}
          customWorlds={customWorlds}
          customRulesets={customRulesets}
          onImportAsset={handleImportVaultAsset}
          onDeleteCustomWorld={handleDeleteCustomWorld}
          onCancel={() => setScreen('title')}
          onLaunch={handleWizardLaunch}
        />
      )}

      {screen === 'forging' && activeCampaign && (
        <WorldForgeScreen
          campaign={activeCampaign}
          onComplete={() => setScreen('playing')}
        />
      )}

      {screen === 'playing' && activeCampaign && (
        <PlayScreen
          campaign={activeCampaign}
          settings={settings}
          tacticalAlert={tacticalAlert}
          isNarrating={isNarrating}
          diceTrayOpen={Boolean(pendingPlan)}
          roster={roster}
          customWorlds={customWorlds}
          customRulesets={customRulesets}
          onDismissAlert={() => setTacticalAlert(null)}
          onSubmitFreeform={handleSubmitFreeform}
          onUpdateSettings={handleUpdateSettings}
          onUndoTurn={handleUndoTurn}
          onDropItem={handleDropItem}
          onTogglePlayMode={handleTogglePlayMode}
          onInjectWorldEvent={handleInjectWorldEvent}
          onImportAsset={handleImportVaultAsset}
          onDeleteCustomWorld={handleDeleteCustomWorld}
          onReturnToTitle={() => {
            clearActiveSession();
            setResumedSession(null);
            void refreshPersistence();
            setScreen('title');
          }}
        />
      )}

      {screen === 'playing' && activeCampaign && pendingPlan && (
        <DiceTray
          campaign={activeCampaign}
          plan={pendingPlan}
          rolledPreview={rolledPreview}
          diceMode={settings.diceMode ?? 'virtual-3d'}
          devilsBargainsEnabled={settings.devilsBargainsEnabled === true}
          isNarrating={isNarrating}
          onChangeDiceMode={handleChangeDiceMode}
          onRoll={handleRollDice}
          onSubmitPhysicalRoll={handleSubmitPhysicalRoll}
          onResolveChoice={handleResolveTrayChoice}
          onCancel={() => {
            setPendingPlan(null);
            setRolledPreview(null);
            setDevilBargainAccepted(false);
          }}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        roster={roster}
        customWorlds={customWorlds}
        customRulesets={customRulesets}
        onUpdate={handleUpdateSettings}
        onImportAsset={handleImportVaultAsset}
        onDeleteCustomWorld={handleDeleteCustomWorld}
        onClose={() => setSettingsOpen(false)}
      />

      <GraveyardModal
        open={graveyardOpen}
        records={graveyard}
        onClose={() => setGraveyardOpen(false)}
      />

      <DevBrainModal open={devBrainOpen} onClose={() => setDevBrainOpen(false)} />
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
