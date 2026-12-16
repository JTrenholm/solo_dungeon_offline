import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Dice5,
  Map as MapIcon,
  Minus,
  Plus,
  UserCheck,
  UserPlus,
  Flame,
} from 'lucide-react';
import type {
  AvatarConfig,
  CampaignState,
  CharacterFlaw,
  CharacterProfile,
  DiceSystem,
  PlayMode,
  RulesetConfig,
  SkillKey,
  SkillsMap,
  WorldPreset,
} from '../types/game';
import {
  ARCHETYPE_TEMPLATES,
  BUILT_IN_FLAWS,
  BUILT_IN_WORLDS,
  getGenreMatchedGoalsForWorld,
  RANDOM_CHARACTER_POOL,
  SKILL_META,
  SKILL_POINT_BUDGET,
} from '../worlds/builtInWorlds';
import {
  BUILT_IN_RULESETS,
  createDefaultCustomRuleset,
} from '../rulesets/builtInRulesets';
import { AVATAR_ACCENT_SWATCHES, AvatarSvg } from './AvatarSvg';
import { sfx } from '../audio/sfx';

export interface WizardLaunchPayload {
  slotId: 1 | 2 | 3;
  playMode: PlayMode;
  character: CharacterProfile;
  world: WorldPreset;
  ruleset: RulesetConfig;
  saveCustomWorld?: boolean;
  saveCustomRuleset?: boolean;
}

interface CampaignWizardProps {
  initialSlot?: 1 | 2 | 3;
  existingCampaigns: CampaignState[];
  roster: CharacterProfile[];
  customWorlds: WorldPreset[];
  customRulesets: RulesetConfig[];
  onCancel: () => void;
  onLaunch: (payload: WizardLaunchPayload) => void;
}

const BUILD_OPTIONS: Array<{ value: AvatarConfig['build']; label: string }> = [
  { value: 'lean', label: 'Lean' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'broad', label: 'Broad' },
  { value: 'cloaked', label: 'Cloaked' },
];

const HEADWEAR_OPTIONS: Array<{ value: AvatarConfig['headwear']; label: string }> = [
  { value: 'cropped', label: 'Cropped' },
  { value: 'swept', label: 'Swept' },
  { value: 'hood', label: 'Hood' },
  { value: 'brim-hat', label: 'Brimmed Hat' },
  { value: 'visor-cap', label: 'Visor Cap' },
  { value: 'shaved', label: 'Shaved' },
];

const GEAR_OPTIONS: Array<{ value: AvatarConfig['gear']; label: string }> = [
  { value: 'trenchcoat', label: 'Trenchcoat' },
  { value: 'flight-jacket', label: 'Flight Jacket' },
  { value: 'armored-rig', label: 'Armored Rig' },
  { value: 'field-poncho', label: 'Field Poncho' },
  { value: 'tailored-coat', label: 'Tailored Coat' },
];

const FACE_OPTIONS: Array<{ value: AvatarConfig['face']; label: string }> = [
  { value: 'clean', label: 'Clean' },
  { value: 'cheek-scar', label: 'Cheek Scar' },
  { value: 'tactical-visor', label: 'Tactical Visor' },
  { value: 'half-mask', label: 'Half-Mask' },
  { value: 'eyepatch', label: 'Eyepatch' },
  { value: 'goggles', label: 'Goggles' },
];

function randomPick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateRandomSkills(): SkillsMap {
  const keys: SkillKey[] = ['brawn', 'agility', 'grit', 'wits', 'craft', 'nerve'];
  const skills: SkillsMap = { brawn: 1, agility: 1, grit: 1, wits: 1, craft: 1, nerve: 1 };
  let remaining = SKILL_POINT_BUDGET - 6;
  while (remaining > 0) {
    const k = randomPick(keys);
    if (skills[k] < 5) {
      skills[k] += 1;
      remaining -= 1;
    }
  }
  return skills;
}

export const CampaignWizard: React.FC<CampaignWizardProps> = ({
  initialSlot,
  existingCampaigns,
  roster,
  customWorlds,
  customRulesets,
  onCancel,
  onLaunch,
}) => {
  const occupiedSlots = useMemo(
    () => new Map(existingCampaigns.map((c) => [c.slotId, c])),
    [existingCampaigns]
  );

  const firstEmptySlot = ([1, 2, 3] as const).find((s) => !occupiedSlots.has(s)) ?? 1;

  // Wizard Step (1..4; Step 3 is skipped automatically when playMode === 'text')
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [validationError, setValidationError] = useState<string>('');

  // Step 1: Mode & Slot
  const [playMode, setPlayMode] = useState<PlayMode>('visual');
  const [slotId, setSlotId] = useState<1 | 2 | 3>(initialSlot ?? firstEmptySlot);

  // Step 2: Character & 6 Universal Skills
  const [characterSource, setCharacterSource] = useState<'fresh' | 'roster'>('fresh');
  const [selectedRosterId, setSelectedRosterId] = useState<string>(roster[0]?.id ?? '');
  const [charName, setCharName] = useState<string>('Maren Vance');
  const [charRole, setCharRole] = useState<string>('Ghost Courier');
  const [charGoal, setCharGoal] = useState<string>(
    getGenreMatchedGoalsForWorld(BUILT_IN_WORLDS[0].id)[0]
  );
  const [goalEditedByUser, setGoalEditedByUser] = useState<boolean>(false);
  const [charPerk, setCharPerk] = useState<string>(ARCHETYPE_TEMPLATES[0].perk);
  const [flawMode, setFlawMode] = useState<'preset' | 'custom'>('preset');
  const [selectedFlawId, setSelectedFlawId] = useState<string>(BUILT_IN_FLAWS[0].id);
  const [customFlawName, setCustomFlawName] = useState<string>('');
  const [customFlawEffect, setCustomFlawEffect] = useState<string>('');
  const [customFlawSkill, setCustomFlawSkill] = useState<SkillKey>('agility');
  const [skills, setSkills] = useState<SkillsMap>({ ...ARCHETYPE_TEMPLATES[0].skills });

  // Step 3: Layered SVG Avatar Designer
  const [avatar, setAvatar] = useState<AvatarConfig>({
    ...ARCHETYPE_TEMPLATES[0].suggestedAvatar,
  });

  // Step 4: World & Decoupled Ruleset
  const [worldMode, setWorldMode] = useState<'preset' | 'custom'>('preset');
  const allPresetWorlds = useMemo(() => [...BUILT_IN_WORLDS, ...customWorlds], [customWorlds]);
  const [selectedWorldId, setSelectedWorldId] = useState<string>(BUILT_IN_WORLDS[0].id);
  const [customWorldName, setCustomWorldName] = useState<string>('');
  const [customWorldTone, setCustomWorldTone] = useState<string>('Tense Noir Survival');
  const [customWorldPremise, setCustomWorldPremise] = useState<string>('');
  const [customCurrency, setCustomCurrency] = useState<string>('Marks');
  const [customDangerLabel, setCustomDangerLabel] = useState<string>('Alert');

  const [rulesetMode, setRulesetMode] = useState<'preset' | 'custom'>('preset');
  const allPresetRulesets = useMemo(
    () => [...BUILT_IN_RULESETS, ...customRulesets],
    [customRulesets]
  );
  const [selectedRulesetId, setSelectedRulesetId] = useState<string>(BUILT_IN_RULESETS[0].id);
  const [customRuleset, setCustomRuleset] = useState<RulesetConfig>(createDefaultCustomRuleset);

  const usedSkillPoints = Object.values(skills).reduce((sum, v) => sum + v, 0);
  const remainingSkillPoints = SKILL_POINT_BUDGET - usedSkillPoints;

  const visibleSteps = useMemo(() => {
    const base: Array<{ id: 1 | 2 | 3 | 4; label: string }> = [
      { id: 1, label: 'Play Mode' },
      { id: 2, label: 'Character' },
    ];
    if (playMode === 'visual') {
      base.push({ id: 3, label: 'Avatar' });
    }
    base.push({ id: 4, label: 'World & Rules' });
    return base;
  }, [playMode]);

  const applyArchetype = (templateId: string) => {
    const tpl = ARCHETYPE_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    sfx.playClick(1.06);
    setCharRole(tpl.role);
    setCharPerk(tpl.perk);
    setSkills({ ...tpl.skills });
    setFlawMode('preset');
    setSelectedFlawId(tpl.suggestedFlawId);
    setAvatar({ ...tpl.suggestedAvatar });
  };

  const adjustSkill = (key: SkillKey, delta: number) => {
    const curr = skills[key];
    const next = curr + delta;
    if (next < 1 || next > 5) return;
    if (delta > 0 && remainingSkillPoints <= 0) return;
    sfx.playClick(delta > 0 ? 1.12 : 0.92);
    setSkills((prev) => ({ ...prev, [key]: next }));
  };

  const handleQuickRandomize = () => {
    sfx.playDiceTumble();
    setValidationError('');

    if (step === 1) {
      setPlayMode(Math.random() > 0.35 ? 'visual' : 'text');
      return;
    }

    if (step === 2) {
      setCharacterSource('fresh');
      setCharName(randomPick(RANDOM_CHARACTER_POOL.names));
      setCharRole(randomPick(RANDOM_CHARACTER_POOL.roles));
      setCharGoal(randomPick(getGenreMatchedGoalsForWorld(selectedWorldId)));
      setGoalEditedByUser(false);
      setCharPerk(randomPick(RANDOM_CHARACTER_POOL.perks));
      setFlawMode('preset');
      setSelectedFlawId(randomPick(BUILT_IN_FLAWS).id);
      setSkills(generateRandomSkills());
      return;
    }

    if (step === 3) {
      setAvatar({
        build: randomPick(BUILD_OPTIONS).value,
        headwear: randomPick(HEADWEAR_OPTIONS).value,
        gear: randomPick(GEAR_OPTIONS).value,
        face: randomPick(FACE_OPTIONS).value,
        accentColor: randomPick(AVATAR_ACCENT_SWATCHES).hex,
      });
      return;
    }

    if (step === 4) {
      setWorldMode('preset');
      const nextWorld = randomPick(BUILT_IN_WORLDS);
      setSelectedWorldId(nextWorld.id);
      if (!goalEditedByUser) {
        setCharGoal(randomPick(getGenreMatchedGoalsForWorld(nextWorld.id)));
      }
      setRulesetMode('preset');
      setSelectedRulesetId(randomPick(BUILT_IN_RULESETS).id);
    }
  };

  const resolveCharacter = (): CharacterProfile | null => {
    if (characterSource === 'roster' && roster.length > 0) {
      const found = roster.find((c) => c.id === selectedRosterId);
      if (found) {
        return { ...found, avatar };
      }
    }

    if (!charName.trim() || !charRole.trim() || !charGoal.trim()) {
      setValidationError('Please enter your character Name, Role, and Personal Goal.');
      return null;
    }

    let flaw: CharacterFlaw;
    if (flawMode === 'custom') {
      if (!customFlawName.trim()) {
        setValidationError('Enter a name for your custom mechanical flaw or choose a preset flaw.');
        return null;
      }
      flaw = {
        id: `custom-flaw-${Date.now()}`,
        name: customFlawName.trim(),
        mechanicalEffect:
          customFlawEffect.trim() || `Triggers under pressure on ${customFlawSkill} checks.`,
        triggerSkill: customFlawSkill,
      };
    } else {
      flaw = BUILT_IN_FLAWS.find((f) => f.id === selectedFlawId) ?? BUILT_IN_FLAWS[0];
    }

    return {
      id: `char-${Date.now()}-${Math.floor(Math.random() * 9999)}`,
      name: charName.trim(),
      role: charRole.trim(),
      goal: charGoal.trim(),
      perk: charPerk.trim() || RANDOM_CHARACTER_POOL.perks[0],
      flaw,
      skills,
      avatar,
      campaignsSurvived: 0,
      createdAt: Date.now(),
    };
  };

  const handleNext = () => {
    setValidationError('');
    if (step === 1) {
      sfx.playClick(1.08);
      setStep(2);
      return;
    }
    if (step === 2) {
      const char = resolveCharacter();
      if (!char) return;
      // If picked from roster, copy their saved avatar into Step 3 designer
      if (characterSource === 'roster') {
        const picked = roster.find((c) => c.id === selectedRosterId);
        if (picked) setAvatar(picked.avatar);
      }
      sfx.playClick(1.08);
      setStep(playMode === 'visual' ? 3 : 4);
      return;
    }
    if (step === 3) {
      sfx.playClick(1.08);
      setStep(4);
    }
  };

  const handleBack = () => {
    setValidationError('');
    sfx.playClick(0.92);
    if (step === 1) {
      onCancel();
    } else if (step === 2) {
      setStep(1);
    } else if (step === 3) {
      setStep(2);
    } else if (step === 4) {
      setStep(playMode === 'visual' ? 3 : 2);
    }
  };

  const handleLaunch = () => {
    setValidationError('');
    const character = resolveCharacter();
    if (!character) {
      setStep(2);
      return;
    }

    let chosenWorld: WorldPreset;
    if (worldMode === 'custom') {
      if (!customWorldName.trim() || !customWorldPremise.trim()) {
        setValidationError('Enter a Setting Title and Premise for your Custom World.');
        return;
      }
      chosenWorld = {
        id: `custom-world-${Date.now()}`,
        name: customWorldName.trim(),
        era: 'Custom Setting',
        tone: customWorldTone.trim() || 'Grounded Thriller',
        premise: customWorldPremise.trim(),
        currencyName: customCurrency.trim() || 'Coin',
        dangerLabel: customDangerLabel.trim() || 'Alert',
        isCustom: true,
        factions: ['Local Authority', 'Rival Syndicate', 'Underground Cell'],
        accentHint: avatar.accentColor,
      };
    } else {
      chosenWorld =
        allPresetWorlds.find((w) => w.id === selectedWorldId) ?? BUILT_IN_WORLDS[0];
    }

    let chosenRuleset: RulesetConfig;
    if (rulesetMode === 'custom') {
      if (!customRuleset.name.trim()) {
        setValidationError('Enter a name for your Custom Ruleset.');
        return;
      }
      chosenRuleset = {
        ...customRuleset,
        id: `custom-ruleset-${Date.now()}`,
        name: customRuleset.name.trim(),
        tagline: `${customRuleset.diceSystem} · ${customRuleset.lethality} lethality · ${
          customRuleset.permadeath ? 'Permadeath ON' : 'Permadeath OFF'
        }`,
        isCustom: true,
      };
    } else {
      chosenRuleset =
        allPresetRulesets.find((r) => r.id === selectedRulesetId) ?? BUILT_IN_RULESETS[0];
    }

    sfx.playChime();
    onLaunch({
      slotId,
      playMode,
      character,
      world: chosenWorld,
      ruleset: chosenRuleset,
      saveCustomWorld: worldMode === 'custom',
      saveCustomRuleset: rulesetMode === 'custom',
    });
  };

  const currentStepIndex = visibleSteps.findIndex((s) => s.id === step);

  return (
    <div
      className="min-h-screen w-full flex flex-col"
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
    >
      {/* Wizard Top Bar */}
      <header
        className="sticky top-0 z-20 border-b px-4 sm:px-6 py-3"
        style={{
          backgroundColor: 'var(--pg-bg)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleBack}
            className="min-h-[42px] px-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <ArrowLeft className="w-4 h-4" />
            {step === 1 ? 'Start Screen' : 'Back'}
          </button>

          {/* Compact Step Breadcrumb */}
          <nav aria-label="Campaign wizard steps" className="hidden sm:flex items-center gap-2 text-xs">
            {visibleSteps.map((s, idx) => {
              const active = s.id === step;
              const completed = idx < currentStepIndex;
              return (
                <React.Fragment key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (idx <= currentStepIndex) {
                        sfx.playClick();
                        setStep(s.id);
                      }
                    }}
                    disabled={idx > currentStepIndex}
                    className="px-2.5 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-45"
                    style={{
                      backgroundColor: active ? 'var(--pg-surface-elevated)' : 'transparent',
                      color: active
                        ? 'var(--pg-accent)'
                        : completed
                          ? 'var(--pg-text)'
                          : 'var(--pg-text-muted)',
                    }}
                  >
                    {idx + 1}. {s.label}
                  </button>
                  {idx < visibleSteps.length - 1 && (
                    <span aria-hidden="true" style={{ color: 'var(--pg-border)' }}>
                      /
                    </span>
                  )}
                </React.Fragment>
              );
            })}
          </nav>

          {/* Quick Randomize Button — available on EVERY step */}
          <button
            type="button"
            onClick={handleQuickRandomize}
            className="min-h-[42px] px-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-accent)',
              color: 'var(--pg-accent)',
            }}
          >
            <Dice5 className="w-4 h-4" />
            Quick Randomize
          </button>
        </div>
      </header>

      {/* Wizard Content Body */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="mb-5 sm:hidden text-xs font-mono" style={{ color: 'var(--pg-text-muted)' }}>
          Step {currentStepIndex + 1} of {visibleSteps.length} · {visibleSteps[currentStepIndex]?.label}
        </div>

        {validationError && (
          <div
            role="alert"
            className="mb-5 rounded-xl border px-4 py-3 text-sm"
            style={{
              backgroundColor: 'rgba(217, 83, 79, 0.12)',
              borderColor: 'var(--pg-danger)',
              color: 'var(--pg-text)',
            }}
          >
            {validationError}
          </div>
        )}

        {/* STEP 1 — PLAY MODE & SAVE SLOT */}
        {step === 1 && (
          <section className="pg-animate-in space-y-6">
            <div>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                Choose How You Play
              </h1>
              <p className="mt-1.5 text-sm" style={{ color: 'var(--pg-text-muted)' }}>
                Switch seamlessly between tactical tabletop board play and pure interactive thriller prose.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Visual Gameplay Card */}
              <button
                type="button"
                onClick={() => {
                  sfx.playClick(1.1);
                  setPlayMode('visual');
                }}
                aria-pressed={playMode === 'visual'}
                className="rounded-2xl border p-5 text-left transition-all flex flex-col justify-between"
                style={{
                  backgroundColor:
                    playMode === 'visual' ? 'var(--pg-surface-elevated)' : 'var(--pg-surface)',
                  borderColor: playMode === 'visual' ? 'var(--pg-accent)' : 'var(--pg-border)',
                }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-base font-semibold">
                      <MapIcon className="w-5 h-5" style={{ color: 'var(--pg-accent)' }} />
                      Visual Gameplay ON
                    </span>
                    <span className="text-xs font-mono" style={{ color: playMode === 'visual' ? 'var(--pg-accent)' : 'var(--pg-text-muted)' }}>
                      {playMode === 'visual' ? 'Selected' : 'Tap to select'}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                    Animated SVG tabletop play board with interconnected location web, lighting cues, NPC threat markers, and your custom moving SVG avatar piece.
                  </p>
                </div>

                {/* Live Mini SVG Tabletop Preview */}
                <div
                  className="mt-4 rounded-xl border p-3 overflow-hidden"
                  style={{
                    backgroundColor: 'var(--pg-board-bg)',
                    borderColor: 'var(--pg-border-subtle)',
                  }}
                >
                  <svg viewBox="0 0 260 96" className="w-full h-24" aria-hidden="true">
                    <line x1="42" y1="54" x2="128" y2="28" stroke="var(--pg-border)" strokeWidth="2" />
                    <line x1="42" y1="54" x2="132" y2="72" stroke="var(--pg-border)" strokeWidth="2" />
                    <line x1="128" y1="28" x2="216" y2="48" stroke="var(--pg-border)" strokeWidth="2" />
                    <line x1="132" y1="72" x2="216" y2="48" stroke="var(--pg-border)" strokeWidth="2" />
                    <line x1="128" y1="28" x2="132" y2="72" stroke="var(--pg-border)" strokeWidth="1.5" strokeDasharray="3 3" />
                    <circle cx="42" cy="54" r="14" fill="var(--pg-surface)" stroke="var(--pg-accent)" strokeWidth="2.5" />
                    <circle cx="42" cy="54" r="5" fill="var(--pg-accent)" />
                    <circle cx="128" cy="28" r="10" fill="var(--pg-surface)" stroke="var(--pg-border)" strokeWidth="2" />
                    <circle cx="132" cy="72" r="10" fill="var(--pg-surface)" stroke="var(--pg-danger)" strokeWidth="2" />
                    <circle cx="216" cy="48" r="10" fill="var(--pg-surface)" stroke="var(--pg-border)" strokeWidth="2" />
                  </svg>
                </div>
              </button>

              {/* Text-Only Mode Card */}
              <button
                type="button"
                onClick={() => {
                  sfx.playClick(0.95);
                  setPlayMode('text');
                }}
                aria-pressed={playMode === 'text'}
                className="rounded-2xl border p-5 text-left transition-all flex flex-col justify-between"
                style={{
                  backgroundColor:
                    playMode === 'text' ? 'var(--pg-surface-elevated)' : 'var(--pg-surface)',
                  borderColor: playMode === 'text' ? 'var(--pg-accent)' : 'var(--pg-border)',
                }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-base font-semibold">
                      <BookOpen className="w-5 h-5" style={{ color: 'var(--pg-accent)' }} />
                      Text-Only Mode
                    </span>
                    <span className="text-xs font-mono" style={{ color: playMode === 'text' ? 'var(--pg-accent)' : 'var(--pg-text-muted)' }}>
                      {playMode === 'text' ? 'Selected' : 'Tap to select'}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                    Pure distraction-free interactive thriller novel. Skips the avatar designer and puts crisp prose, exits, and freeform decisions front and center.
                  </p>
                </div>

                {/* Mini Editorial Novel Preview */}
                <div
                  className="mt-4 rounded-xl border p-3.5 space-y-2"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border-subtle)',
                  }}
                >
                  <div className="text-xs font-mono" style={{ color: 'var(--pg-accent)' }}>
                    Turn 1 · Harbor Warehouse
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                    Lantern smoke curls beneath damp rafters. Two redcoat sentries pause near the salt casks while the cellar grate stands ajar…
                  </p>
                </div>
              </button>
            </div>

            {/* Save Slot Picker */}
            <div className="pt-2">
              <h2 className="text-sm font-semibold mb-2.5">Campaign Save Slot</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {([1, 2, 3] as const).map((s) => {
                  const occ = occupiedSlots.get(s);
                  const active = slotId === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        sfx.playClick();
                        setSlotId(s);
                      }}
                      className="min-h-[60px] rounded-xl border px-4 py-3 text-left transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--pg-surface-elevated)' : 'var(--pg-surface)',
                        borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                      }}
                    >
                      <div className="flex items-center justify-between text-sm font-medium">
                        <span>Slot {s}</span>
                        <span className="text-xs font-mono" style={{ color: occ ? 'var(--pg-warning)' : 'var(--pg-success)' }}>
                          {occ ? 'Overwrite' : 'Empty'}
                        </span>
                      </div>
                      <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--pg-text-muted)' }}>
                        {occ ? `${occ.character.name} · ${occ.world.name}` : 'Available save slot'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* STEP 2 — CHARACTER & 6 UNIVERSAL SKILLS */}
        {step === 2 && (
          <section className="pg-animate-in space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                  Character & Universal Skills
                </h1>
                <p className="mt-1 text-sm" style={{ color: 'var(--pg-text-muted)' }}>
                  Create fresh or reuse a surviving character from your Roster.
                </p>
              </div>

              {/* Create Fresh vs Saved Roster toggle */}
              <div
                className="inline-flex items-center p-1 rounded-xl border"
                style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
              >
                <button
                  type="button"
                  onClick={() => {
                    sfx.playClick();
                    setCharacterSource('fresh');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  style={{
                    backgroundColor:
                      characterSource === 'fresh' ? 'var(--pg-accent)' : 'transparent',
                    color:
                      characterSource === 'fresh' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                  }}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Create Fresh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.playClick();
                    setCharacterSource('roster');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  style={{
                    backgroundColor:
                      characterSource === 'roster' ? 'var(--pg-accent)' : 'transparent',
                    color:
                      characterSource === 'roster' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                  }}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Saved Roster ({roster.length})
                </button>
              </div>
            </div>

            {characterSource === 'roster' ? (
              <div
                className="rounded-2xl border p-5"
                style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
              >
                {roster.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm" style={{ color: 'var(--pg-text-muted)' }}>
                      Your Character Roster is empty. Launch a campaign to save your first survivor automatically.
                    </p>
                    <button
                      type="button"
                      onClick={() => setCharacterSource('fresh')}
                      className="mt-4 min-h-[42px] px-4 rounded-xl text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--pg-accent)',
                        color: 'var(--pg-accent-fg)',
                      }}
                    >
                      Create Fresh Character
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {roster.map((c) => {
                      const active = selectedRosterId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            sfx.playClick();
                            setSelectedRosterId(c.id);
                            setAvatar(c.avatar);
                          }}
                          className="flex items-start gap-3.5 rounded-xl border p-4 text-left transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-surface-elevated)' : 'var(--pg-bg)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          }}
                        >
                          <AvatarSvg avatar={c.avatar} size={56} variant="portrait" className="shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-sm">{c.name}</div>
                            <div className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                              {c.role} · Flaw: {c.flaw.name}
                            </div>
                            <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums" style={{ color: 'var(--pg-accent)' }}>
                              {SKILL_META.map((sm) => (
                                <span key={sm.key}>
                                  {sm.label.slice(0, 3)} {c.skills[sm.key]}
                                </span>
                              ))}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Column: Identity, Perk & Flaw */}
                <div className="lg:col-span-7 space-y-5">
                  {/* Archetype Quick Templates */}
                  <div>
                    <div className="text-xs font-medium mb-2" style={{ color: 'var(--pg-text-muted)' }}>
                      Quick Archetype Templates
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {ARCHETYPE_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => applyArchetype(tpl.id)}
                          className="min-h-[42px] px-3 py-2 rounded-xl border text-xs font-medium text-center transition-colors hover:opacity-90"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border)',
                            color: 'var(--pg-text)',
                          }}
                        >
                          {tpl.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Identity Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="char-name" className="block text-xs font-medium mb-1.5">
                        Character Name
                      </label>
                      <input
                        id="char-name"
                        type="text"
                        value={charName}
                        onChange={(e) => setCharName(e.target.value)}
                        placeholder="e.g., Maren Vance"
                        className="w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm focus:outline-none"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="char-role" className="block text-xs font-medium mb-1.5">
                        Role / Background
                      </label>
                      <input
                        id="char-role"
                        type="text"
                        value={charRole}
                        onChange={(e) => setCharRole(e.target.value)}
                        placeholder="e.g., Hull Mechanic"
                        className="w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm focus:outline-none"
                        style={{
                          backgroundColor: 'var(--pg-surface)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="char-goal" className="block text-xs font-medium mb-1.5">
                      Personal Goal
                    </label>
                    <input
                      id="char-goal"
                      type="text"
                      value={charGoal}
                      onChange={(e) => {
                        setCharGoal(e.target.value);
                        setGoalEditedByUser(e.target.value.trim().length > 0);
                      }}
                      placeholder="What are you risking everything to accomplish?"
                      className="w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-border)',
                        color: 'var(--pg-text)',
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor="char-perk" className="block text-xs font-medium mb-1.5">
                      Signature Perk
                    </label>
                    <input
                      id="char-perk"
                      type="text"
                      value={charPerk}
                      onChange={(e) => setCharPerk(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-border)',
                        color: 'var(--pg-text)',
                      }}
                    />
                  </div>

                  {/* Mechanical Flaw Picker */}
                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">Mechanical Flaw (1 Required)</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setFlawMode('preset')}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium"
                          style={{
                            backgroundColor:
                              flawMode === 'preset' ? 'var(--pg-accent)' : 'var(--pg-bg)',
                            color: flawMode === 'preset' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                          }}
                        >
                          Presets
                        </button>
                        <button
                          type="button"
                          onClick={() => setFlawMode('custom')}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium"
                          style={{
                            backgroundColor:
                              flawMode === 'custom' ? 'var(--pg-accent)' : 'var(--pg-bg)',
                            color: flawMode === 'custom' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                          }}
                        >
                          Custom
                        </button>
                      </div>
                    </div>

                    {flawMode === 'preset' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {BUILT_IN_FLAWS.map((flaw) => {
                          const active = selectedFlawId === flaw.id;
                          return (
                            <button
                              key={flaw.id}
                              type="button"
                              onClick={() => {
                                sfx.playClick();
                                setSelectedFlawId(flaw.id);
                              }}
                              className="rounded-lg border p-2.5 text-left transition-colors"
                              style={{
                                backgroundColor: active
                                  ? 'var(--pg-surface-elevated)'
                                  : 'var(--pg-bg)',
                                borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border-subtle)',
                              }}
                            >
                              <div className="text-xs font-semibold">{flaw.name}</div>
                              <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                                {flaw.mechanicalEffect}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label htmlFor="custom-flaw-name" className="block text-xs mb-1" style={{ color: 'var(--pg-text-muted)' }}>
                              Flaw Name
                            </label>
                            <input
                              id="custom-flaw-name"
                              type="text"
                              value={customFlawName}
                              onChange={(e) => setCustomFlawName(e.target.value)}
                              placeholder="e.g., Claustrophobic"
                              className="w-full min-h-[40px] rounded-lg border px-3 text-xs"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: 'var(--pg-border)',
                                color: 'var(--pg-text)',
                              }}
                            />
                          </div>
                          <div>
                            <label htmlFor="custom-flaw-skill" className="block text-xs mb-1" style={{ color: 'var(--pg-text-muted)' }}>
                              Affected Skill
                            </label>
                            <select
                              id="custom-flaw-skill"
                              value={customFlawSkill}
                              onChange={(e) => setCustomFlawSkill(e.target.value as SkillKey)}
                              className="w-full min-h-[40px] rounded-lg border px-3 text-xs"
                              style={{
                                backgroundColor: 'var(--pg-bg)',
                                borderColor: 'var(--pg-border)',
                                color: 'var(--pg-text)',
                              }}
                            >
                              {SKILL_META.map((s) => (
                                <option key={s.key} value={s.key}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="custom-flaw-effect" className="block text-xs mb-1" style={{ color: 'var(--pg-text-muted)' }}>
                            Mechanical Consequence
                          </label>
                          <input
                            id="custom-flaw-effect"
                            type="text"
                            value={customFlawEffect}
                            onChange={(e) => setCustomFlawEffect(e.target.value)}
                            placeholder="e.g., Suffers penalty in cramped corridors or vents."
                            className="w-full min-h-[40px] rounded-lg border px-3 text-xs"
                            style={{
                              backgroundColor: 'var(--pg-bg)',
                              borderColor: 'var(--pg-border)',
                              color: 'var(--pg-text)',
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: 6 Universal Skills Allocator */}
                <div
                  className="lg:col-span-5 rounded-2xl border p-5 flex flex-col justify-between"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--pg-border-subtle)' }}>
                      <h2 className="text-base font-semibold">6 Universal Skills</h2>
                      <span
                        className="text-xs font-mono tabular-nums"
                        style={{
                          color: remainingSkillPoints > 0 ? 'var(--pg-accent)' : 'var(--pg-text-muted)',
                        }}
                      >
                        {remainingSkillPoints} pts left ({usedSkillPoints}/{SKILL_POINT_BUDGET})
                      </span>
                    </div>

                    <div className="mt-4 space-y-3.5">
                      {SKILL_META.map((sm) => {
                        const val = skills[sm.key];
                        return (
                          <div key={sm.key} className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-medium">{sm.label}</div>
                              <div className="text-[11px] truncate" style={{ color: 'var(--pg-text-muted)' }}>
                                {sm.shortDesc}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => adjustSkill(sm.key, -1)}
                                disabled={val <= 1}
                                aria-label={`Decrease ${sm.label}`}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border disabled:opacity-35"
                                style={{
                                  backgroundColor: 'var(--pg-bg)',
                                  borderColor: 'var(--pg-border)',
                                  color: 'var(--pg-text)',
                                }}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <div className="w-16 flex flex-col items-center">
                                <span className="text-sm font-mono font-semibold tabular-nums">
                                  {val}
                                </span>
                                <div className="flex gap-1 mt-0.5" aria-hidden="true">
                                  {[1, 2, 3, 4, 5].map((pip) => (
                                    <span
                                      key={pip}
                                      className="w-2 h-1 rounded-xs"
                                      style={{
                                        backgroundColor:
                                          pip <= val ? 'var(--pg-accent)' : 'var(--pg-border)',
                                      }}
                                    />
                                  ))}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => adjustSkill(sm.key, 1)}
                                disabled={val >= 5 || remainingSkillPoints <= 0}
                                aria-label={`Increase ${sm.label}`}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border disabled:opacity-35"
                                style={{
                                  backgroundColor: 'var(--pg-bg)',
                                  borderColor: 'var(--pg-border)',
                                  color: 'var(--pg-text)',
                                }}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <p className="mt-5 pt-3 border-t text-xs" style={{ borderColor: 'var(--pg-border-subtle)', color: 'var(--pg-text-muted)' }}>
                    Skills range 1–5 and translate cleanly across d100, 2d6, and d20 rulesets.
                  </p>
                </div>
              </div>
            )}
          </section>
        )}

        {/* STEP 3 — LIGHTWEIGHT LAYERED SVG AVATAR DESIGNER */}
        {step === 3 && (
          <section className="pg-animate-in space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                  Layered SVG Avatar Designer
                </h1>
                <p className="mt-1 text-sm" style={{ color: 'var(--pg-text-muted)' }}>
                  Scales crisply onto your Character Sheet and your moving tabletop Play Board piece.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.playClick();
                  setStep(4);
                }}
                className="min-h-[40px] px-4 rounded-xl border text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--pg-surface)',
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text-muted)',
                }}
              >
                Skip Avatar
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Live SVG Preview Card */}
              <div
                className="lg:col-span-5 rounded-2xl border p-6 flex flex-col items-center text-center"
                style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
              >
                <AvatarSvg avatar={avatar} size={184} variant="portrait" />
                <div className="mt-4 text-base font-semibold">{charName || 'Unnamed Character'}</div>
                <div className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                  {charRole || 'Adventurer'}
                </div>

                {/* Tabletop Token Scale Preview */}
                <div
                  className="mt-5 pt-4 w-full border-t flex items-center justify-center gap-4"
                  style={{ borderColor: 'var(--pg-border-subtle)' }}
                >
                  <AvatarSvg avatar={avatar} size={46} variant="token" />
                  <div className="text-left">
                    <div className="text-xs font-medium">Play Board Token</div>
                    <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                      Moves live between connected nodes
                    </div>
                  </div>
                </div>
              </div>

              {/* Clean Tap Selectors */}
              <div className="lg:col-span-7 space-y-5">
                {/* Silhouette / Build */}
                <div>
                  <h2 className="text-xs font-semibold mb-2">1. Silhouette / Build</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {BUILD_OPTIONS.map((opt) => {
                      const active = avatar.build === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.04);
                            setAvatar((a) => ({ ...a, build: opt.value }));
                          }}
                          className="min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Hair / Headwear */}
                <div>
                  <h2 className="text-xs font-semibold mb-2">2. Hair / Headwear</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {HEADWEAR_OPTIONS.map((opt) => {
                      const active = avatar.headwear === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.06);
                            setAvatar((a) => ({ ...a, headwear: opt.value }));
                          }}
                          className="min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Coat / Gear */}
                <div>
                  <h2 className="text-xs font-semibold mb-2">3. Coat / Gear</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {GEAR_OPTIONS.map((opt) => {
                      const active = avatar.gear === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.08);
                            setAvatar((a) => ({ ...a, gear: opt.value }));
                          }}
                          className="min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Face / Visor / Scar */}
                <div>
                  <h2 className="text-xs font-semibold mb-2">4. Face / Visor / Scar</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {FACE_OPTIONS.map((opt) => {
                      const active = avatar.face === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.1);
                            setAvatar((a) => ({ ...a, face: opt.value }));
                          }}
                          className="min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-surface)',
                            color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Accent Color */}
                <div>
                  <h2 className="text-xs font-semibold mb-2">5. Accent Color</h2>
                  <div className="flex flex-wrap gap-2.5">
                    {AVATAR_ACCENT_SWATCHES.map((sw) => {
                      const active = avatar.accentColor === sw.hex;
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.12);
                            setAvatar((a) => ({ ...a, accentColor: sw.hex }));
                          }}
                          aria-label={`Accent color ${sw.label}`}
                          aria-pressed={active}
                          className="min-h-[44px] px-3.5 rounded-xl border flex items-center gap-2 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: active ? sw.hex : 'var(--pg-border)',
                            color: 'var(--pg-text)',
                          }}
                        >
                          <span
                            className="w-4 h-4 rounded-full border"
                            style={{ backgroundColor: sw.hex, borderColor: 'rgba(255,255,255,0.25)' }}
                          />
                          {sw.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* STEP 4 — CAMPAIGN WORLD & DECOUPLED RULESET */}
        {step === 4 && (
          <section className="pg-animate-in space-y-8">
            <div>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                Campaign World & Ruleset
              </h1>
              <p className="mt-1 text-sm" style={{ color: 'var(--pg-text-muted)' }}>
                Pair any open-world sandbox or custom premise with any decoupled ruleset.
              </p>
            </div>

            {/* WORLD SELECTION */}
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">1. Open-World Sandbox</h2>
                <div
                  className="inline-flex p-1 rounded-xl border"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => setWorldMode('preset')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium"
                    style={{
                      backgroundColor: worldMode === 'preset' ? 'var(--pg-accent)' : 'transparent',
                      color: worldMode === 'preset' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    Presets ({allPresetWorlds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorldMode('custom')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium"
                    style={{
                      backgroundColor: worldMode === 'custom' ? 'var(--pg-accent)' : 'transparent',
                      color: worldMode === 'custom' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    Custom Premise
                  </button>
                </div>
              </div>

              {worldMode === 'preset' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {allPresetWorlds.map((w) => {
                    const active = selectedWorldId === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => {
                          sfx.playClick();
                          setSelectedWorldId(w.id);
                          if (!goalEditedByUser) {
                            setCharGoal(getGenreMatchedGoalsForWorld(w.id)[0]);
                          }
                        }}
                        className="rounded-2xl border p-4 text-left transition-all"
                        style={{
                          backgroundColor: active
                            ? 'var(--pg-surface-elevated)'
                            : 'var(--pg-surface)',
                          borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                        }}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="text-base font-semibold">{w.name}</h3>
                          <span className="text-xs font-mono" style={{ color: 'var(--pg-accent)' }}>
                            {w.currencyName}
                          </span>
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                          {w.era} · {w.tone}
                        </div>
                        <p className="mt-2 text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                          {w.premise}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="rounded-2xl border p-5 space-y-4"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="custom-world-name" className="block text-xs font-medium mb-1">
                        Setting Title
                      </label>
                      <input
                        id="custom-world-name"
                        type="text"
                        value={customWorldName}
                        onChange={(e) => setCustomWorldName(e.target.value)}
                        placeholder="e.g., Ashfall Express"
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="custom-world-tone" className="block text-xs font-medium mb-1">
                        Tone
                      </label>
                      <input
                        id="custom-world-tone"
                        type="text"
                        value={customWorldTone}
                        onChange={(e) => setCustomWorldTone(e.target.value)}
                        placeholder="e.g., Cold-War Espionage Noir"
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="custom-world-premise" className="block text-xs font-medium mb-1">
                      Setting Premise
                    </label>
                    <textarea
                      id="custom-world-premise"
                      rows={3}
                      value={customWorldPremise}
                      onChange={(e) => setCustomWorldPremise(e.target.value)}
                      placeholder="Describe the location, crisis, and rival forces..."
                      className="w-full rounded-xl border p-3 text-sm"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'var(--pg-border)',
                        color: 'var(--pg-text)',
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="custom-currency" className="block text-xs font-medium mb-1">
                        Resource / Currency Name
                      </label>
                      <input
                        id="custom-currency"
                        type="text"
                        value={customCurrency}
                        onChange={(e) => setCustomCurrency(e.target.value)}
                        placeholder="e.g., Sovereign Notes"
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="custom-danger" className="block text-xs font-medium mb-1">
                        Threat / Clock Label
                      </label>
                      <input
                        id="custom-danger"
                        type="text"
                        value={customDangerLabel}
                        onChange={(e) => setCustomDangerLabel(e.target.value)}
                        placeholder="e.g., Curfew Sweep"
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* DECOUPLED RULESET SELECTION */}
            <div className="space-y-3.5 pt-2 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">2. Decoupled Ruleset</h2>
                <div
                  className="inline-flex p-1 rounded-xl border"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => setRulesetMode('preset')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium"
                    style={{
                      backgroundColor: rulesetMode === 'preset' ? 'var(--pg-accent)' : 'transparent',
                      color: rulesetMode === 'preset' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    Built-In & Saved ({allPresetRulesets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRulesetMode('custom')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium"
                    style={{
                      backgroundColor: rulesetMode === 'custom' ? 'var(--pg-accent)' : 'transparent',
                      color: rulesetMode === 'custom' ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                    }}
                  >
                    Custom Ruleset
                  </button>
                </div>
              </div>

              {rulesetMode === 'preset' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {allPresetRulesets.map((rs) => {
                    const active = selectedRulesetId === rs.id;
                    return (
                      <button
                        key={rs.id}
                        type="button"
                        onClick={() => {
                          sfx.playClick();
                          setSelectedRulesetId(rs.id);
                        }}
                        className="rounded-2xl border p-4 text-left transition-all"
                        style={{
                          backgroundColor: active
                            ? 'var(--pg-surface-elevated)'
                            : 'var(--pg-surface)',
                          borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                        }}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="text-base font-semibold">{rs.name}</h3>
                          <span className="text-xs font-mono" style={{ color: 'var(--pg-accent)' }}>
                            {rs.diceSystem}
                          </span>
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                          {rs.tagline}
                        </div>
                        <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
                          {rs.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="rounded-2xl border p-5 space-y-4"
                  style={{ backgroundColor: 'var(--pg-surface)', borderColor: 'var(--pg-border)' }}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label htmlFor="cr-name" className="block text-xs font-medium mb-1">
                        Ruleset Name
                      </label>
                      <input
                        id="cr-name"
                        type="text"
                        value={customRuleset.name}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({ ...r, name: e.target.value }))
                        }
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="cr-dice" className="block text-xs font-medium mb-1">
                        Dice System
                      </label>
                      <select
                        id="cr-dice"
                        value={customRuleset.diceSystem}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({
                            ...r,
                            diceSystem: e.target.value as DiceSystem,
                          }))
                        }
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      >
                        <option value="d100">d100 (Roll-Under)</option>
                        <option value="2d6">2d6 + Skill</option>
                        <option value="d20">d20 + Skill</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cr-lethality" className="block text-xs font-medium mb-1">
                        Lethality
                      </label>
                      <select
                        id="cr-lethality"
                        value={customRuleset.lethality}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({
                            ...r,
                            lethality: e.target.value as RulesetConfig['lethality'],
                          }))
                        }
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      >
                        <option value="forgiving">Forgiving</option>
                        <option value="standard">Standard</option>
                        <option value="brutal">Brutal</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label htmlFor="cr-stunts" className="block text-xs font-medium mb-1">
                        Stunt Strictness
                      </label>
                      <select
                        id="cr-stunts"
                        value={customRuleset.stuntStrictness}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({
                            ...r,
                            stuntStrictness: e.target.value as RulesetConfig['stuntStrictness'],
                          }))
                        }
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      >
                        <option value="cinematic">Cinematic</option>
                        <option value="grounded">Grounded</option>
                        <option value="strict">Strict Physics</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cr-clocks" className="block text-xs font-medium mb-1">
                        Clock Pressure
                      </label>
                      <select
                        id="cr-clocks"
                        value={customRuleset.clockPressure}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({
                            ...r,
                            clockPressure: e.target.value as RulesetConfig['clockPressure'],
                          }))
                        }
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      >
                        <option value="low">Low</option>
                        <option value="moderate">Moderate</option>
                        <option value="relentless">Relentless</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cr-meter" className="block text-xs font-medium mb-1">
                        Secondary Meter Label
                      </label>
                      <input
                        id="cr-meter"
                        type="text"
                        value={customRuleset.secondaryMeterLabel}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({ ...r, secondaryMeterLabel: e.target.value }))
                        }
                        placeholder="e.g., Heat, Dread, Exposure"
                        className="w-full min-h-[42px] rounded-xl border px-3 text-sm"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: 'var(--pg-border)',
                          color: 'var(--pg-text)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={customRuleset.permadeath}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({ ...r, permadeath: e.target.checked }))
                        }
                        className="w-4 h-4 accent-[var(--pg-accent)]"
                      />
                      Permadeath ON (writes to Graveyard)
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={customRuleset.devilsBargains}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({ ...r, devilsBargains: e.target.checked }))
                        }
                        className="w-4 h-4 accent-[var(--pg-accent)]"
                      />
                      Devil&apos;s Bargains ON
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={customRuleset.lingeringWounds}
                        onChange={(e) =>
                          setCustomRuleset((r) => ({ ...r, lingeringWounds: e.target.checked }))
                        }
                        className="w-4 h-4 accent-[var(--pg-accent)]"
                      />
                      Lingering Wounds
                    </label>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Bottom Action Footer */}
      <footer
        className="sticky bottom-0 z-20 border-t px-4 sm:px-6 py-3.5"
        style={{
          backgroundColor: 'var(--pg-bg)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="text-xs hidden sm:block" style={{ color: 'var(--pg-text-muted)' }}>
            Slot {slotId} · {playMode === 'visual' ? 'Visual Board' : 'Text-Only'} ·{' '}
            {characterSource === 'roster' && roster.find((c) => c.id === selectedRosterId)
              ? roster.find((c) => c.id === selectedRosterId)?.name
              : charName || 'New Character'}
          </div>

          <div className="flex items-center gap-3 ml-auto w-full sm:w-auto justify-end">
            {step < 4 ? (
              <button
                type="button"
                onClick={handleNext}
                className="min-h-[48px] w-full sm:w-auto px-6 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                Continue
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLaunch}
                className="min-h-[48px] w-full sm:w-auto px-7 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                <Flame className="w-4 h-4" />
                Launch Campaign
              </button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
};
