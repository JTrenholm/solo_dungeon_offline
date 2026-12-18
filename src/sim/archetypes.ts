import { getWorldCartridge } from './cartridges';
import { getItemDefById, getItemsForWorld, instantiateItemAsset } from './itemRegistry';
import type { SeededRng } from './rng';
import type {
  ArchetypeId,
  MadLibBackstory,
  SimAsset,
  WorldCartridge,
} from './types';
import type { V3Archetype, V3CampaignState, V3Skills } from './v3Campaign';

export type BaseArchetypeId = Exclude<ArchetypeId, 'custom'>;

export interface ArchetypePerkDef {
  id: string;
  archetypeId: BaseArchetypeId;
  name: string;
  description: string;
  skillBonus?: Partial<V3Skills>;
  creditBonus?: number;
}

export interface BaseArchetypeDef {
  id: BaseArchetypeId;
  legacyArchetype: V3Archetype;
  defaultTitle: string;
  defaultSubtitle: string;
  startingCredits: number;
  baseSkills: V3Skills;
  primaryPerk: ArchetypePerkDef;
  secondaryEdge: ArchetypePerkDef;
  fallbackStarterItemId: string;
}

export interface StartingFlawDef {
  id: string;
  name: string;
  description: string;
  penaltySummary: string;
  rewardSummary: string;
  startingVitalityDelta?: number;
  startingCreditDelta?: number;
  startingRepDelta?: number;
  bonusSkillDelta?: Partial<V3Skills>;
  bonusItemId?: string;
}

export interface MadLibSlotOption {
  id: string;
  label: string;
  phrase: string;
  effectHint: string;
  skillBonus?: Partial<V3Skills>;
  creditDelta?: number;
  itemId?: string;
  injectRivalGrudge?: boolean;
  injectInsiderRumor?: boolean;
  factionRepShift?: number;
}

export const BASE_ARCHETYPES: Record<BaseArchetypeId, BaseArchetypeDef> = {
  phantom: {
    id: 'phantom',
    legacyArchetype: 'Infiltrator',
    defaultTitle: 'Phantom',
    defaultSubtitle: 'Unseen approaches, clean bypasses, and silent takedowns.',
    startingCredits: 95,
    baseSkills: { force: 44, stealth: 74, tech: 58, social: 52, wits: 66 },
    primaryPerk: {
      id: 'perk_ghost_step',
      archetypeId: 'phantom',
      name: 'Ghost Step',
      description: '+6 Stealth and lower patrol friction on quiet entries.',
      skillBonus: { stealth: 6 },
    },
    secondaryEdge: {
      id: 'edge_cold_read',
      archetypeId: 'phantom',
      name: 'Cold Sightline',
      description: '+5 Wits when scouting rooms and hidden traps.',
      skillBonus: { wits: 5 },
    },
    fallbackStarterItemId: 'item_lockpick_roll',
  },
  enforcer: {
    id: 'enforcer',
    legacyArchetype: 'Bruiser',
    defaultTitle: 'Enforcer',
    defaultSubtitle: 'Direct force, breach discipline, and unshakable nerve under fire.',
    startingCredits: 85,
    baseSkills: { force: 76, stealth: 46, tech: 48, social: 48, wits: 56 },
    primaryPerk: {
      id: 'perk_iron_breach',
      archetypeId: 'enforcer',
      name: 'Iron Breach',
      description: '+6 Force and decisive edge in close-quarters clashes.',
      skillBonus: { force: 6 },
    },
    secondaryEdge: {
      id: 'edge_hard_stare',
      archetypeId: 'enforcer',
      name: 'Hard Stare',
      description: '+5 Social when pressing intimidation and threats.',
      skillBonus: { social: 5 },
    },
    fallbackStarterItemId: 'item_silenced_22',
  },
  broker: {
    id: 'broker',
    legacyArchetype: 'Fixer',
    defaultTitle: 'Broker',
    defaultSubtitle: 'Leverage, dirty ledgers, faction deals, and liquid capital.',
    startingCredits: 145,
    baseSkills: { force: 42, stealth: 54, tech: 52, social: 76, wits: 70 },
    primaryPerk: {
      id: 'perk_velvet_leverage',
      archetypeId: 'broker',
      name: 'Velvet Leverage',
      description: '+6 Social and stronger standing gains when closing deals.',
      skillBonus: { social: 6 },
    },
    secondaryEdge: {
      id: 'edge_liquid_margin',
      archetypeId: 'broker',
      name: 'Liquid Margin',
      description: '+40 starting reserve funds and sharp appraisal instincts.',
      creditBonus: 40,
      skillBonus: { wits: 4 },
    },
    fallbackStarterItemId: 'item_laundered_ledger',
  },
  specialist: {
    id: 'specialist',
    legacyArchetype: 'Saboteur',
    defaultTitle: 'Specialist',
    defaultSubtitle: 'Technical overrides, arcane/env craft, and surgical sabotage.',
    startingCredits: 105,
    baseSkills: { force: 50, stealth: 60, tech: 76, social: 46, wits: 64 },
    primaryPerk: {
      id: 'perk_master_craft',
      archetypeId: 'specialist',
      name: 'Master Artificer',
      description: '+6 Tech for bypassing locks, relays, and room hazards.',
      skillBonus: { tech: 6 },
    },
    secondaryEdge: {
      id: 'edge_hazard_sense',
      archetypeId: 'specialist',
      name: 'Hazard Sense',
      description: '+5 Stealth when rigging traps or slipping alarms.',
      skillBonus: { stealth: 5 },
    },
    fallbackStarterItemId: 'item_crowbar',
  },
  wildcard: {
    id: 'wildcard',
    legacyArchetype: 'Infiltrator',
    defaultTitle: 'Wildcard',
    defaultSubtitle: 'Adaptable drifter mixing street luck, improvisation, and fast exits.',
    startingCredits: 115,
    baseSkills: { force: 58, stealth: 62, tech: 58, social: 60, wits: 62 },
    primaryPerk: {
      id: 'perk_slippery_luck',
      archetypeId: 'wildcard',
      name: 'Devil’s Improv',
      description: '+4 Stealth & +4 Social for flipping bad odds on the fly.',
      skillBonus: { stealth: 4, social: 4 },
    },
    secondaryEdge: {
      id: 'edge_sixth_sense',
      archetypeId: 'wildcard',
      name: 'Alley Instinct',
      description: '+5 Wits for spotting exits, tells, and loose assets.',
      skillBonus: { wits: 5 },
    },
    fallbackStarterItemId: 'item_smoke_canister',
  },
};

export const ALL_ARCHETYPE_PERKS: readonly ArchetypePerkDef[] = Object.values(
  BASE_ARCHETYPES
).flatMap((a) => [a.primaryPerk, a.secondaryEdge]);

export const STARTING_FLAWS: readonly StartingFlawDef[] = [
  {
    id: 'flaw_marked_by_faction',
    name: 'Marked by Faction',
    description: 'The strongest faction in town already has your face on a quiet kill-sheet.',
    penaltySummary: '-25 starting standing with top faction',
    rewardSummary: '+6 Stealth & bonus Smoke Canister',
    startingRepDelta: -25,
    bonusSkillDelta: { stealth: 6 },
    bonusItemId: 'item_smoke_canister',
  },
  {
    id: 'flaw_debt_bound',
    name: 'Debt-Bound',
    description: 'You burned your savings buying passage in—every score has to count.',
    penaltySummary: '-45 starting funds',
    rewardSummary: '+6 Social & +4 Wits',
    startingCreditDelta: -45,
    bonusSkillDelta: { social: 6, wits: 4 },
  },
  {
    id: 'flaw_glass_jaw',
    name: 'Glass Jaw',
    description: 'An old injury never healed clean; you cannot afford prolonged firefights.',
    penaltySummary: '-15 max Vitality (85/85)',
    rewardSummary: '+7 Tech & Trauma Stitch Kit',
    startingVitalityDelta: -15,
    bonusSkillDelta: { tech: 7 },
    bonusItemId: 'item_medkit_field',
  },
  {
    id: 'flaw_notorious_face',
    name: 'Notorious Face',
    description: 'Watchmen and fixers recognize your walk before you clear the doorway.',
    penaltySummary: '-15 standing across all factions',
    rewardSummary: '+6 Force & Forged Pry Crowbar',
    startingRepDelta: -15,
    bonusSkillDelta: { force: 6 },
    bonusItemId: 'item_crowbar',
  },
  {
    id: 'flaw_burned_cover',
    name: 'Burned Credentials',
    description: 'Your old patron cut you loose with half a dossier still floating on the street.',
    penaltySummary: '-20 standing with top faction',
    rewardSummary: '+5 Wits & Tension Lockpick Roll',
    startingRepDelta: -20,
    bonusSkillDelta: { wits: 5 },
    bonusItemId: 'item_lockpick_roll',
  },
  {
    id: 'flaw_hair_trigger',
    name: 'Hair-Trigger Nerve',
    description: 'You move first and negotiate second, drawing heat faster than peers.',
    penaltySummary: '-10 max Vitality & -10 standing',
    rewardSummary: '+7 Force & +4 Stealth',
    startingVitalityDelta: -10,
    startingRepDelta: -10,
    bonusSkillDelta: { force: 7, stealth: 4 },
  },
];

export const MADLIB_ORIGINS: readonly MadLibSlotOption[] = [
  {
    id: 'orig_disgraced_insider',
    label: 'Disgraced Insider',
    phrase: 'Once a trusted insider who saw too much of the upper ledgers',
    effectHint: '+5% Social, starts with an insider faction rumor',
    skillBonus: { social: 5 },
    injectInsiderRumor: true,
  },
  {
    id: 'orig_street_survivor',
    label: 'Alley Survivor',
    phrase: 'Raised in the back alleys where locked doors meant empty stomachs',
    effectHint: '+5% Stealth, starts with Tension Lockpick Roll',
    skillBonus: { stealth: 5 },
    itemId: 'item_lockpick_roll',
  },
  {
    id: 'orig_former_enforcer',
    label: 'Ex-Security Muscle',
    phrase: 'Walked away from a badge or syndicate detail with bruised knuckles',
    effectHint: '+5% Force, starts with Trauma Stitch Kit',
    skillBonus: { force: 5 },
    itemId: 'item_medkit_field',
  },
  {
    id: 'orig_backroom_tinker',
    label: 'Black-Market Tinker',
    phrase: 'Spent years rewiring contraband hardware for reckless buyers',
    effectHint: '+5% Tech, starts with Forged Pry Crowbar',
    skillBonus: { tech: 5 },
    itemId: 'item_crowbar',
  },
  {
    id: 'orig_cold_analyst',
    label: 'Archive Auditor',
    phrase: 'Tracked secret payrolls and dirty manifests across rival territories',
    effectHint: '+5% Wits, uncovers an extra starting rumor',
    skillBonus: { wits: 5 },
    injectInsiderRumor: true,
  },
];

export const MADLIB_CATALYSTS: readonly MadLibSlotOption[] = [
  {
    id: 'cat_betrayed_heist',
    label: 'Sold Out on a Job',
    phrase: 'until a rival operative burned your team on a midnight score',
    effectHint: 'Injects a real blood-grudge linking you to a live 50-tick NPC',
    injectRivalGrudge: true,
    skillBonus: { wits: 3 },
  },
  {
    id: 'cat_stolen_ledger',
    label: 'Inherited a Hot Secret',
    phrase: 'until a dying contact pressed a coded dossier into your palm',
    effectHint: 'Starts with an extra verified rumor on the Conspiracy Board',
    injectInsiderRumor: true,
  },
  {
    id: 'cat_seized_turf',
    label: 'Lost Everything to a Raid',
    phrase: 'until a sudden faction sweep wiped out your safe house overnight',
    effectHint: '+4% Force & +3% Stealth, starts tense with top faction',
    skillBonus: { force: 4, stealth: 3 },
    factionRepShift: -12,
  },
  {
    id: 'cat_quiet_bounty',
    label: 'Hired Off the Books',
    phrase: 'until an anonymous patron wired a silent retainer to enter town',
    effectHint: '+35 starting funds & +3% Social',
    creditDelta: 35,
    skillBonus: { social: 3 },
  },
];

export const MADLIB_AMBITIONS: readonly MadLibSlotOption[] = [
  {
    id: 'amb_seize_throne',
    label: 'Rule From the Top',
    phrase: 'now determined to build a crew and claim the district’s real seat of power',
    effectHint: '+4% Social & +2% Force',
    skillBonus: { social: 4, force: 2 },
  },
  {
    id: 'amb_clean_score',
    label: 'One Legendary Score',
    phrase: 'hunting one untouchable payout big enough to vanish forever',
    effectHint: '+4% Stealth & +2% Tech',
    skillBonus: { stealth: 4, tech: 2 },
  },
  {
    id: 'amb_expose_rot',
    label: 'Burn the Conspiracy Down',
    phrase: 'hell-bent on dragging every bribed boss and traitor into daylight',
    effectHint: '+4% Wits & uncovers an extra local lead',
    skillBonus: { wits: 4 },
    injectInsiderRumor: true,
  },
  {
    id: 'amb_settle_score',
    label: 'Collect a Blood Debt',
    phrase: 'sworn to make the power-broker who ruined you pay in full',
    effectHint: '+4% Force & links a living rival with an active grudge',
    skillBonus: { force: 4 },
    injectRivalGrudge: true,
  },
];

export const MADLIB_BURDENS: readonly MadLibSlotOption[] = [
  {
    id: 'bur_empty_pockets',
    label: 'Running on Fumes',
    phrase: 'even with pockets nearly dry and creditors watching the exits.',
    effectHint: '-25 starting funds, +4% Wits from street desperation',
    creditDelta: -25,
    skillBonus: { wits: 4 },
  },
  {
    id: 'bur_wanted_whisper',
    label: 'Whispers on the Wire',
    phrase: 'while rival lookouts already whisper your alias near the docks.',
    effectHint: '-10 standing with controlling faction, +4% Stealth',
    factionRepShift: -10,
    skillBonus: { stealth: 4 },
  },
  {
    id: 'bur_old_vow',
    label: 'Unbroken Code',
    phrase: 'bound by a quiet promise never to leave a debt unpaid.',
    effectHint: '+10 standing with one minor faction & +3% Social',
    factionRepShift: 10,
    skillBonus: { social: 3 },
  },
  {
    id: 'bur_borrowed_kit',
    label: 'Stolen Hardware',
    phrase: 'carrying lifted gear whose previous owner wants it back.',
    effectHint: 'Adds Tactical Smoke Canister & links an angry NPC',
    itemId: 'item_smoke_canister',
    injectRivalGrudge: true,
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Resolves the world-skinned title, subtitle, and starter item for a base archetype.
 */
export function getSkinnedArchetype(
  archetypeId: BaseArchetypeId,
  blueprint: WorldCartridge
): {
  id: BaseArchetypeId;
  title: string;
  subtitle: string;
  starterItemId: string;
  def: BaseArchetypeDef;
} {
  const def = BASE_ARCHETYPES[archetypeId];
  const skin = blueprint.archetypeSkins?.[archetypeId];
  return {
    id: archetypeId,
    title: skin?.title ?? def.defaultTitle,
    subtitle: skin?.subtitle ?? def.defaultSubtitle,
    starterItemId: skin?.starterItemId ?? def.fallbackStarterItemId,
    def,
  };
}

/**
 * Deterministically rolls balanced custom character stats bounded to 35–75 per skill,
 * normalized around a 295-point budget so custom builds stay fair against base archetypes.
 */
export function rollCustomStats(rng: SeededRng): V3Skills {
  const keys: Array<keyof V3Skills> = ['force', 'stealth', 'tech', 'social', 'wits'];
  const raw: Record<keyof V3Skills, number> = {
    force: rng.int(35, 75),
    stealth: rng.int(35, 75),
    tech: rng.int(35, 75),
    social: rng.int(35, 75),
    wits: rng.int(35, 75),
  };

  const targetTotal = 295;
  let guard = 0;
  while (guard < 40) {
    guard += 1;
    const sum = keys.reduce((acc, k) => acc + raw[k], 0);
    const diff = targetTotal - sum;
    if (Math.abs(diff) <= 3) break;
    const step = diff > 0 ? 1 : -1;
    const eligible = keys.filter((k) => (step > 0 ? raw[k] < 75 : raw[k] > 35));
    if (eligible.length === 0) break;
    const pickKey = rng.pick(eligible);
    raw[pickKey] += step;
  }

  return {
    force: clamp(raw.force, 35, 75),
    stealth: clamp(raw.stealth, 35, 75),
    tech: clamp(raw.tech, 35, 75),
    social: clamp(raw.social, 35, 75),
    wits: clamp(raw.wits, 35, 75),
  };
}

export function buildStarterItemForArchetype(
  archetypeId: ArchetypeId,
  blueprint: WorldCartridge,
  startNodeId: string,
  suffix: string
): SimAsset {
  const effectiveBase: BaseArchetypeId =
    archetypeId === 'custom' ? 'wildcard' : archetypeId;
  const skinned = getSkinnedArchetype(effectiveBase, blueprint);
  const itemDef =
    getItemDefById(skinned.starterItemId) ??
    getItemsForWorld(blueprint.eraPools ?? ['universal'], blueprint.id)[0];

  if (itemDef) {
    return instantiateItemAsset(itemDef, startNodeId, 'player', suffix);
  }
  return {
    id: `starter_kit_${suffix}`,
    name: 'Field Utility Kit',
    kind: 'KEY',
    value: 35,
    ownerActorId: 'player',
    locationId: startNodeId,
    tags: ['sealed'],
    originEventId: null,
  };
}

export function composeMadLibBackstory(
  originId: string,
  catalystId: string,
  ambitionId: string,
  burdenId: string
): MadLibBackstory {
  const o = MADLIB_ORIGINS.find((x) => x.id === originId) ?? MADLIB_ORIGINS[0];
  const c = MADLIB_CATALYSTS.find((x) => x.id === catalystId) ?? MADLIB_CATALYSTS[0];
  const a = MADLIB_AMBITIONS.find((x) => x.id === ambitionId) ?? MADLIB_AMBITIONS[0];
  const b = MADLIB_BURDENS.find((x) => x.id === burdenId) ?? MADLIB_BURDENS[0];

  return {
    originId: o.id,
    catalystId: c.id,
    ambitionId: a.id,
    burdenId: b.id,
    summary: `${o.phrase}, ${c.phrase} — ${a.phrase}, ${b.phrase}`,
  };
}

/**
 * Concretely mutates Turn 1 campaign state from a 4-slot Mad-Lib Backstory:
 * applies skill bonuses, starting items, funds adjustments, extra Conspiracy Board rumors,
 * and living rival grudges tied to real 50-tick NPCs!
 */
export function applyBackstoryToCampaign(
  state: V3CampaignState,
  backstory: MadLibBackstory
): V3CampaignState {
  const slots = [
    MADLIB_ORIGINS.find((x) => x.id === backstory.originId),
    MADLIB_CATALYSTS.find((x) => x.id === backstory.catalystId),
    MADLIB_AMBITIONS.find((x) => x.id === backstory.ambitionId),
    MADLIB_BURDENS.find((x) => x.id === backstory.burdenId),
  ].filter((x): x is MadLibSlotOption => Boolean(x));

  const nextSkills: V3Skills = { ...state.player.skills };
  let nextCredits = state.player.credits;
  const nextInventory = state.player.inventory.map((a) => ({ ...a, tags: [...a.tags] }));
  const nextKnownRumors = new Set(state.player.knownRumorIds);
  const nextReputation = { ...state.player.reputation };
  const nextWorld = {
    ...state.world,
    actors: state.world.actors.map((a) => ({
      ...a,
      grudges: { ...a.grudges },
      secrets: [...(a.secrets ?? [])],
    })),
    rumors: [...state.world.rumors],
  };

  const backstoryNotes: string[] = [`Backstory: ${backstory.summary}`];
  const blueprint = getWorldCartridge(state.world.cartridgeId);

  let wantsRumor = 0;
  let wantsGrudge = false;

  for (const opt of slots) {
    if (opt.skillBonus) {
      for (const [k, delta] of Object.entries(opt.skillBonus) as Array<[keyof V3Skills, number]>) {
        nextSkills[k] = clamp(nextSkills[k] + delta, 15, 90);
      }
    }
    if (typeof opt.creditDelta === 'number') {
      nextCredits = Math.max(0, nextCredits + opt.creditDelta);
    }
    if (opt.itemId) {
      const def = getItemDefById(opt.itemId);
      if (def && !nextInventory.some((a) => a.itemDefId === def.id || a.name === def.name)) {
        nextInventory.push(
          instantiateItemAsset(def, state.player.currentNodeId, 'player', `bg_${opt.id}`)
        );
        backstoryNotes.push(`Backstory Gear: Started with ${def.name}.`);
      }
    }
    if (opt.injectInsiderRumor) wantsRumor += 1;
    if (opt.injectRivalGrudge) wantsGrudge = true;
    if (typeof opt.factionRepShift === 'number' && state.world.factions.length > 0) {
      const targetFac =
        opt.factionRepShift < 0
          ? state.world.factions[0]
          : state.world.factions[state.world.factions.length - 1];
      nextReputation[targetFac.id] = clamp(
        (nextReputation[targetFac.id] ?? 0) + opt.factionRepShift,
        -100,
        100
      );
      backstoryNotes.push(
        `Backstory Standing: ${targetFac.name} ${opt.factionRepShift > 0 ? `+${opt.factionRepShift}` : opt.factionRepShift}.`
      );
    }
  }

  // Unlock real rumors from the 50-tick history
  if (wantsRumor > 0) {
    let added = 0;
    for (const rum of nextWorld.rumors) {
      if (added >= wantsRumor) break;
      if (!nextKnownRumors.has(rum.id)) {
        nextKnownRumors.add(rum.id);
        added += 1;
        backstoryNotes.push(`Backstory Intel: "${rum.text}"`);
      }
    }
  }

  // Tie a concrete 50-tick living NPC to the player's backstory with a real grudge + rumor
  if (wantsGrudge) {
    const rival =
      nextWorld.actors.find((a) => a.alive && a.status === 'FREE' && a.factionId !== null) ??
      nextWorld.actors.find((a) => a.alive);
    if (rival) {
      rival.grudges['player'] = clamp((rival.grudges['player'] ?? 0) + 65, 1, 100);
      const rumId = `rum_backstory_${nextWorld.tick}_${nextWorld.rumors.length + 1}`;
      const rivalNode =
        nextWorld.nodes.find((n) => n.id === rival.locationId)?.name ?? blueprint.title;
      const locationPhrase =
        rival.locationId === state.player.currentNodeId
          ? `is already here in ${rivalNode}`
          : `was last spotted in ${rivalNode}`;
      const rumText = `${rival.name} (${rival.role}) holds an old blood-score against ${state.player.name} and ${locationPhrase}.`;
      nextWorld.rumors.push({
        id: rumId,
        eventId: nextWorld.history[nextWorld.history.length - 1]?.id ?? 'evt_backstory',
        text: rumText,
        knownByActorIds: [rival.id],
        trueFact: true,
      });
      nextKnownRumors.add(rumId);
      backstoryNotes.push(`Backstory Rival: ${rumText}`);
    }
  }

  const nextLog = state.log.map((entry, idx) =>
    idx === 0
      ? { ...entry, mutations: [...entry.mutations, ...backstoryNotes] }
      : entry
  );

  return {
    ...state,
    world: nextWorld,
    backstory,
    player: {
      ...state.player,
      skills: nextSkills,
      credits: nextCredits,
      inventory: nextInventory,
      knownRumorIds: Array.from(nextKnownRumors),
      reputation: nextReputation,
    },
    log: nextLog,
  };
}
