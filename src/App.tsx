import { useCallback, useEffect, useState } from 'react';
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
  deleteCampaign,
  deleteCustomWorld,
  getAllCampaigns,
  getCustomRulesets,
  getCustomWorlds,
  getGraveyard,
  getRoster,
  getSettings,
  recordDeathInGraveyard,
  saveCampaign,
  saveCustomRuleset,
  saveCustomWorld,
  saveSettings,
  saveToRoster,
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
import { StartScreen } from './components/StartScreen';
import { CampaignWizard, type WizardLaunchPayload } from './components/CampaignWizard';
import { WorldForgeScreen } from './components/WorldForgeScreen';
import { PlayScreen } from './components/PlayScreen';
import { DiceTray } from './components/DiceTray';
import { SettingsModal } from './components/SettingsModal';
import { GraveyardModal } from './components/GraveyardModal';

type AppScreen = 'title' | 'wizard' | 'forging' | 'playing';

/** Migrate any Pass 1/2 palette names seamlessly to Pass 3's 5 palettes */
function normalizePalette(raw: string | undefined): PaletteId {
  if (raw === 'phosphor-green' || raw === 'slate-sage') return 'phosphor-green';
  if (raw === 'amber-crt') return 'amber-crt';
  if (raw === 'bone-ink' || raw === 'parchment-ink') return 'bone-ink';
  if (raw === 'bloodline' || raw === 'crimson-night') return 'bloodline';
  return 'noir-slate';
}

/** Backwards-compatible migration for any earlier campaigns stored in IndexedDB */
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

export default function App() {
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [graveyardOpen, setGraveyardOpen] = useState(false);

  // Interactive Dice Tray & Tactical Alert state
  const [pendingPlan, setPendingPlan] = useState<ParsedActionPlan | null>(null);
  const [rolledPreview, setRolledPreview] = useState<RolledDicePreview | null>(null);
  const [devilBargainAccepted, setDevilBargainAccepted] = useState(false);
  const [tacticalAlert, setTacticalAlert] = useState<string | null>(null);
  const [isNarrating, setIsNarrating] = useState(false);

  // Sync palette to documentElement and audio settings to Web Audio engine
  useEffect(() => {
    document.documentElement.setAttribute('data-palette', settings.palette);
    sfx.configure(settings.sfxEnabled, settings.sfxVolume);
  }, [settings]);

  // Mirror game state machine to body dataset
  useEffect(() => {
    document.body.dataset.state =
      screen === 'playing' ? 'playing' : screen === 'forging' ? 'forging' : 'title';
  }, [screen]);

  // Initial IndexedDB hydration + optional ?autostart=1 jump
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [
        loadedSettings,
        loadedCampaigns,
        loadedRoster,
        loadedGraveyard,
        loadedWorlds,
        loadedRulesets,
      ] = await Promise.all([
        getSettings(),
        getAllCampaigns(),
        getRoster(),
        getGraveyard(),
        getCustomWorlds(),
        getCustomRulesets(),
      ]);

      if (!mounted) return;
      const migratedCampaigns = loadedCampaigns.map((rawCamp) => {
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
      setRoster(loadedRoster);
      setGraveyard(loadedGraveyard);
      setCustomWorlds(loadedWorlds);
      setCustomRulesets(loadedRulesets);
      setHydrated(true);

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
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const refreshPersistence = useCallback(async () => {
    const [c, r, g, w, rs] = await Promise.all([
      getAllCampaigns(),
      getRoster(),
      getGraveyard(),
      getCustomWorlds(),
      getCustomRulesets(),
    ]);
    setCampaigns(c.map(normalizeCampaign));
    setRoster(r);
    setGraveyard(g);
    setCustomWorlds(w);
    setCustomRulesets(rs);
  }, []);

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

  const handleStartNew = (slot?: 1 | 2 | 3) => {
    setPreferredSlot(slot);
    setTacticalAlert(null);
    setPendingPlan(null);
    setRolledPreview(null);
    setScreen('wizard');
  };

  const handleContinueCampaign = (campaign: CampaignState) => {
    setActiveCampaign(normalizeCampaign(campaign));
    setTacticalAlert(null);
    setPendingPlan(null);
    setRolledPreview(null);
    setScreen('playing');
  };

  const handleDeleteSlot = async (slotId: 1 | 2 | 3) => {
    await deleteCampaign(slotId);
    await refreshPersistence();
  };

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
    await refreshPersistence();
    setScreen('forging');
  };

  /**
   * Commits a finalized turn through Code Brain + Anti-Slop Hybrid Storyteller (WebLLM or Instant)
   */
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

  /**
   * Step 1 of 2-Step Intent Catcher:
   * Parse freeform text (auto-detecting Approach from player wording) -> reject impossible/combat-blocked moves,
   * resolve zero-risk free actions immediately, or open the Interactive Roll Check Tray BEFORE rolling!
   */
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
      setTacticalAlert(plan.tacticalBlock ?? plan.rejectionReason ?? 'That action is not possible here.');
      return;
    }

    if (!plan.requiresRoll) {
      await finalizeAndNarrateTurn(plan, undefined, false);
      return;
    }

    // Risky move: pause and open centered Roll Check Tray waiting for manual ROLL DICE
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
        <StartScreen
          campaigns={campaigns}
          graveyard={graveyard}
          onStartNew={handleStartNew}
          onContinue={handleContinueCampaign}
          onDeleteSlot={handleDeleteSlot}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenGraveyard={() => setGraveyardOpen(true)}
        />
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
            refreshPersistence();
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
    </>
  );
}
