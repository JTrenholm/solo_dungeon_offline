import type {
  CampaignState,
  CharacterProfile,
  CustomWorldMonsterSpec,
  CustomWorldNpcSpec,
  DroppedEvidence,
  ExitStatus,
  GraveyardRecord,
  LocationNode,
  LocationNpc,
  NpcThreatTag,
  PlayMode,
  RulesetConfig,
  TurnLogEntry,
  WorldClock,
  WorldPreset,
} from '../types/game';
import {
  createGenericPoolForCustomWorld,
  getGenreMatchedGoalsForWorld,
  WORLD_DEFAULT_GOALS,
  WORLD_POOLS,
} from '../worlds/builtInWorlds';
import {
  buildTaggedInventory,
  computeDefaultNpcHp,
  hydrateLocationObjects,
  sanitizeNoOrPlaceholder,
} from './entityAndItemState';

/** Deterministic Mulberry32 PRNG */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const CALM_TELLS: Record<NpcThreatTag, string[]> = {
  UNARMED_CIVILIAN: [
    'checks a pocket ledger by faint light',
    'keeps one hand near the exit latch',
    'sorts loose tools into a canvas satchel',
  ],
  IMPROVISED_DEFENDER: [
    'tests the weight of a work bar against one palm',
    'leans close to the doorway listening for boots',
    'wraps taped knuckles around a heavy handle',
  ],
  ARMED_GUARD: [
    'paces a slow beat beside the main doorway',
    'checks the safety catch without looking down',
    'leans against a crate watching the opposite corner',
  ],
  HEAVY_ENFORCER: [
    'stands square across the chokepoint with shoulders set',
    'checks heavy straps and watches every approach',
    'rests a gloved thumb along the trigger guard',
  ],
};

const PANIC_OR_COMBAT_TELLS: Record<NpcThreatTag, string[]> = {
  UNARMED_CIVILIAN: [
    'flinches back with hands raised and eyes darting for cover',
    'stumbles backward with hands thrown up, eyes wide',
    'drops their satchel and scrambles behind the nearest barrier',
  ],
  IMPROVISED_DEFENDER: [
    'snarls and swings their improvised weapon wide to hold space',
    'hunkers low behind cover, knuckles white on the shaft',
    'barks a ragged warning while backing toward the doorway',
  ],
  ARMED_GUARD: [
    'snaps the weapon up into line and barks a sharp halt',
    'drops behind cover and cycles the chamber fast',
    'shifts sideways for a clean firing angle',
  ],
  HEAVY_ENFORCER: [
    'plants both boots and levels heavy iron straight at your chest',
    'advances methodically through cover fire without flinching',
    'braces armor plates forward to pin the lane shut',
  ],
};

const DEFAULT_NPC_MOTIVES: Record<NpcThreatTag, string[]> = {
  UNARMED_CIVILIAN: [
    'Wants out alive before the lockdown closes every route.',
    'Hiding a quiet side-deal and terrified of faction reprisals.',
    'Holding onto a spare pass they hope to barter for safe passage.',
  ],
  IMPROVISED_DEFENDER: [
    'Protecting a hidden salvage stash tucked behind the back wall.',
    'Distrusts both factions and refuses to be cornered without leverage.',
    'Trying to buy time for an injured partner in an adjacent sector.',
  ],
  ARMED_GUARD: [
    'Paid to keep unauthorized trespassers out of the inner corridor.',
    'Following patrol orders tightly to avoid being blamed for a breach.',
    'Watching for rival scouts trying to slip past the chokepoint.',
  ],
  HEAVY_ENFORCER: [
    'Sworn to lock down the primary vault until their faction finishes extraction.',
    'Hunting down anyone carrying stolen manifests or bypassing checkpoints.',
    'Enforcing zero-mercy perimeter orders across the central junction.',
  ],
};

const DROP_EVIDENCE_POOL: Array<{
  title: string;
  detail: string;
  itemType: 'keycard' | 'note' | 'radio' | 'key' | 'gear';
}> = [
  {
    title: 'Bloodied Sector Keycard',
    detail: 'Opens locked security doors and overrides an adjacent checkpoint.',
    itemType: 'keycard',
  },
  {
    title: 'Folded Patrol Note',
    detail: 'Lists shift-change gaps and names the faction lieutenant holding the vault.',
    itemType: 'note',
  },
  {
    title: 'Tuned Belt Radio',
    detail: 'Hums with live guard channel chatter revealing incoming patrol routes.',
    itemType: 'radio',
  },
  {
    title: 'Stamped Brass Master Key',
    detail: 'Fits heavy padlocks and chained service hatches across the district.',
    itemType: 'key',
  },
  {
    title: 'Taped Field Med-Pouch & Spare Rounds',
    detail: 'Contains dry gauze bandages and salvaged ammunition.',
    itemType: 'gear',
  },
];

/**
 * Generates an open-world interconnected web of 8-10 locations (NEVER a linear hallway).
 * Includes full room conditions, zero-plot-armor NPCs with split calm/combat tells,
 * and optional Legacy seeding from dead prior runs in the same world.
 */
export function generateOpenWorld(
  world: WorldPreset,
  ruleset: RulesetConfig,
  seed: number,
  legacyRecords: GraveyardRecord[] = []
): { locations: LocationNode[]; clocks: WorldClock[]; startLocationId: string } {
  const rng = createSeededRng(seed);
  const pool = WORLD_POOLS[world.id] ?? createGenericPoolForCustomWorld(world);

  const customRooms = world.customRooms && world.customRooms.length > 0 ? world.customRooms : null;
  const templates = customRooms
    ? customRooms.map((room) => ({
        name: room.name,
        zoneType: room.zoneType ?? 'Sector',
        atmosphere: room.description ?? `Tight shadows and echoing angles inside ${room.name}.`,
        lighting: {
          label: room.lighting ?? 'Dim Ambient Light',
          level: room.lightingLevel ?? ('dim' as const),
        },
        cover:
          room.cover && room.cover.length >= 2
            ? ([room.cover[0], room.cover[1]] as [string, string])
            : room.cover && room.cover.length === 1
              ? ([room.cover[0], pool.coverPool[0]] as [string, string])
              : undefined,
        hazard: room.hazard,
        props: room.props ?? [],
      }))
    : shuffle(pool.locationTemplates, rng)
        .slice(0, 8 + Math.floor(rng() * 3))
        .map((t) => ({ ...t, props: [] as string[] }));

  const count = templates.length;
  const innerCount = count >= 9 ? 2 : count >= 5 ? 1 : 0;
  const outerCount = count - innerCount;
  const coords: Array<{ x: number; y: number }> = [];

  if (innerCount === 1) {
    coords.push({ x: 50, y: 50 });
  } else if (innerCount === 2) {
    const angleOffset = (rng() - 0.5) * 0.4;
    coords.push({
      x: Math.round(50 - Math.cos(angleOffset) * 17),
      y: Math.round(50 - Math.sin(angleOffset) * 14),
    });
    coords.push({
      x: Math.round(50 + Math.cos(angleOffset) * 17),
      y: Math.round(50 + Math.sin(angleOffset) * 14),
    });
  }

  const startAngle = rng() * Math.PI * 2;
  for (let i = 0; i < outerCount; i++) {
    const theta = startAngle + (i / Math.max(1, outerCount)) * Math.PI * 2;
    const rx = (innerCount === 0 ? 30 : 36) + (rng() - 0.5) * 4;
    const ry = (innerCount === 0 ? 27 : 33) + (rng() - 0.5) * 4;
    coords.push({
      x: Math.max(11, Math.min(89, Math.round(50 + Math.cos(theta) * rx))),
      y: Math.max(13, Math.min(87, Math.round(50 + Math.sin(theta) * ry))),
    });
  }

  const ids = templates.map((_, idx) => `loc-${idx + 1}`);
  const adj = new Map<string, Set<string>>();
  ids.forEach((id) => adj.set(id, new Set<string>()));

  const connect = (a: string, b: string) => {
    if (a === b) return;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  const outerIds = ids.slice(innerCount);
  if (outerIds.length >= 2) {
    for (let i = 0; i < outerIds.length; i++) {
      connect(outerIds[i], outerIds[(i + 1) % outerIds.length]);
    }
  }

  if (innerCount === 2) {
    connect(ids[0], ids[1]);
  }
  for (let h = 0; h < innerCount; h++) {
    const hubId = ids[h];
    const hubPos = coords[h];
    const rankedOuter = outerIds
      .map((oid, idx) => {
        const pos = coords[innerCount + idx];
        return { oid, dist: Math.hypot(pos.x - hubPos.x, pos.y - hubPos.y) };
      })
      .sort((a, b) => a.dist - b.dist);

    const spokeCount = innerCount === 1 ? 4 : 3;
    for (let s = 0; s < Math.min(spokeCount, rankedOuter.length); s++) {
      connect(hubId, rankedOuter[s].oid);
    }
  }

  if (outerIds.length >= 6) {
    const extraA = outerIds[0];
    const extraB = outerIds[Math.floor(outerIds.length / 2)];
    if (innerCount === 2) {
      connect(ids[0], extraB);
    } else {
      connect(extraA, outerIds[2]);
    }
  } else if (outerIds.length >= 4 && innerCount === 0) {
    connect(outerIds[0], outerIds[2]);
  }

  const shuffledClues = shuffle(pool.cluePool, rng);
  const shuffledNpcNames = shuffle(pool.npcNames, rng);
  let npcNameIdx = 0;
  let npcCounter = 1;

  const threatDistribution: NpcThreatTag[] = [
    'UNARMED_CIVILIAN',
    'IMPROVISED_DEFENDER',
    'ARMED_GUARD',
    'HEAVY_ENFORCER',
  ];

  const makeNpc = (
    forcedTag?: NpcThreatTag,
    factionOverride?: string,
    isKeyFigure = false,
    roomNameForFog?: string,
    isStartRoom = false
  ): LocationNpc => {
    const tag = forcedTag ?? pick(threatDistribution, rng);
    const roleEntry = pick(pool.npcRoles[tag], rng);
    const name = shuffledNpcNames[npcNameIdx % shuffledNpcNames.length];
    npcNameIdx += 1;

    const maxHp = computeDefaultNpcHp({ entityType: 'NPC', threatTag: tag });

    const disposition: LocationNpc['disposition'] =
      tag === 'UNARMED_CIVILIAN'
        ? 'wary'
        : tag === 'IMPROVISED_DEFENDER'
          ? 'wary'
          : 'hostile';

    const faction =
      factionOverride ??
      (world.factions.length > 0 ? pick(world.factions, rng) : 'Local Crew');

    const evidencePool = pool.dropEvidencePool ?? DROP_EVIDENCE_POOL;
    const drop = pick(evidencePool, rng);
    const clueSample = pick(shuffledClues, rng);

    return {
      id: `npc-${npcCounter++}`,
      name,
      role: roleEntry.role,
      entityType: 'NPC',
      threatTag: tag,
      faction,
      disposition,
      status: 'ACTIVE',
      vitality: maxHp,
      maxVitality: maxHp,
      hp: maxHp,
      maxHp,
      awareness: 'UNAWARE',
      posture: 'STANDING',
      morale: 'STEADY',
      memory: {
        hurtByPlayer: false,
        threatenedByPlayer: false,
        helpedByPlayer: false,
        spottedPlayer: false,
      },
      gear: roleEntry.gear,
      alive: true,
      calmTell: pick(CALM_TELLS[tag], rng),
      panicOrCombatTell: pick(PANIC_OR_COMBAT_TELLS[tag], rng),
      motive: pick(DEFAULT_NPC_MOTIVES[tag], rng),
      knownClues: clueSample ? [clueSample.detail] : [],
      avatarSeed: `${world.id}-${name}-${roleEntry.role}`,
      isKeyFigure,
      dropEvidence: { ...drop },
      encountered: isStartRoom,
      heardRumor: false,
      lastKnownRoomName: isStartRoom ? roomNameForFog : undefined,
      discoveredFacts: isStartRoom ? [`Spotted carrying: ${roleEntry.gear}`] : [],
    };
  };

  const makeNpcFromCustomSpec = (
    spec: CustomWorldNpcSpec,
    defaultFaction: string,
    roomNameForFog: string,
    isStartRoom: boolean
  ): LocationNpc => {
    const tag = spec.combatRole ?? 'IMPROVISED_DEFENDER';
    const maxHp = computeDefaultNpcHp({ entityType: 'NPC', threatTag: tag });
    const disposition: LocationNpc['disposition'] =
      spec.disposition ??
      (tag === 'UNARMED_CIVILIAN' || tag === 'IMPROVISED_DEFENDER' ? 'wary' : 'hostile');
    const gear = spec.weapon?.trim() || 'Utility blade, pocket light';
    const evidencePool = pool.dropEvidencePool ?? DROP_EVIDENCE_POOL;
    const drop = pick(evidencePool, rng);

    return {
      id: `npc-${npcCounter++}`,
      name: spec.name,
      role: spec.role,
      entityType: 'NPC',
      threatTag: tag,
      faction: spec.faction ?? defaultFaction,
      disposition,
      status: 'ACTIVE',
      vitality: maxHp,
      maxVitality: maxHp,
      hp: maxHp,
      maxHp,
      awareness: 'UNAWARE',
      posture: 'STANDING',
      morale: 'STEADY',
      memory: {
        hurtByPlayer: false,
        threatenedByPlayer: false,
        helpedByPlayer: false,
        spottedPlayer: false,
      },
      gear,
      alive: true,
      calmTell: spec.calmTell ?? pick(CALM_TELLS[tag], rng),
      panicOrCombatTell: spec.combatTell ?? pick(PANIC_OR_COMBAT_TELLS[tag], rng),
      motive: spec.motive ?? pick(DEFAULT_NPC_MOTIVES[tag], rng),
      knownClues: spec.knownClues ?? [],
      avatarSeed: spec.avatarSeed ?? `${world.id}-${spec.name}-${spec.role}`,
      isKeyFigure: tag === 'HEAVY_ENFORCER' || Boolean(spec.knownClues?.length),
      dropEvidence: { ...drop },
      encountered: isStartRoom,
      heardRumor: false,
      lastKnownRoomName: isStartRoom ? roomNameForFog : undefined,
      discoveredFacts: isStartRoom ? [`Spotted carrying: ${gear}`] : [],
    };
  };

  const makeMonsterFromSpec = (
    spec: CustomWorldMonsterSpec,
    roomNameForFog: string,
    isStartRoom: boolean
  ): LocationNpc => {
    const threatLevel = spec.threat ?? 'MODERATE';
    const threatTag: NpcThreatTag =
      threatLevel === 'APEX' || threatLevel === 'HIGH'
        ? 'HEAVY_ENFORCER'
        : threatLevel === 'LOW'
          ? 'IMPROVISED_DEFENDER'
          : 'ARMED_GUARD';
    const maxHp = computeDefaultNpcHp({
      entityType: 'MONSTER',
      threatTag,
      threatLevel,
    });
    const traits =
      spec.traits && spec.traits.length > 0
        ? spec.traits
        : ['Predatory silhouette', 'Tracks bleeding wounds and loud echoes'];
    const attackStyle =
      spec.attackStyle ?? 'Lunges from shadow with sudden vicious force';
    const weakness =
      spec.weakness ?? 'Sudden bright light, open flame, or tossed bait throws off its attack';

    return {
      id: `monster-${npcCounter++}`,
      name: spec.name,
      role: spec.species ?? 'Hostile Creature',
      species: spec.species ?? 'Hostile Creature',
      entityType: 'MONSTER',
      threatLevel,
      threatTag,
      faction: 'Wild / Apex Threat',
      disposition: 'hostile',
      status: 'ACTIVE',
      vitality: maxHp,
      maxVitality: maxHp,
      hp: maxHp,
      maxHp,
      awareness: 'UNAWARE',
      posture: 'STANDING',
      morale: 'STEADY',
      memory: {
        hurtByPlayer: false,
        threatenedByPlayer: false,
        helpedByPlayer: false,
        spottedPlayer: false,
      },
      gear: traits[0],
      alive: true,
      calmTell: `stalks low in the shadows — ${traits[0].toLowerCase()}`,
      panicOrCombatTell: attackStyle.charAt(0).toLowerCase() + attackStyle.slice(1),
      traits,
      attackStyle,
      weakness,
      portraitStyle: spec.portraitStyle ?? 'stalker',
      avatarSeed: spec.avatarSeed ?? `${world.id}-${spec.name}-${spec.species ?? 'monster'}`,
      isKeyFigure: threatLevel === 'HIGH' || threatLevel === 'APEX',
      dropEvidence: {
        title: `${spec.name} Salvage Trophy`,
        detail: `Proof of killing the ${spec.species ?? 'creature'} — prized by local scavengers and clears the immediate den hazard.`,
        itemType: 'gear',
      },
      encountered: isStartRoom,
      heardRumor: false,
      lastKnownRoomName: isStartRoom ? roomNameForFog : undefined,
      discoveredFacts: isStartRoom ? [`Observed trait: ${traits[0]}`] : [],
    };
  };

  // Custom world packs start at room 0 so authors control their opening scene cleanly
  const startIndex = customRooms ? 0 : innerCount;
  const startLocationId = ids[startIndex];

  const locations: LocationNode[] = templates.map((tpl, idx) => {
    const id = ids[idx];
    const isStart = id === startLocationId;
    const isNeighborOfStart = adj.get(startLocationId)!.has(id);
    const light = tpl.lighting ?? pool.lightingPool[idx % pool.lightingPool.length];
    const coverChoices = (tpl.cover
      ? [...tpl.cover]
      : [
          pool.coverPool[idx % pool.coverPool.length],
          pool.coverPool[(idx + 1) % pool.coverPool.length],
        ]
    ).map((c, cIdx) => sanitizeNoOrPlaceholder(c, seed + idx * 7 + cIdx));
    const hazards = (tpl.hazard
      ? [tpl.hazard]
      : [pool.hazardPool[idx % pool.hazardPool.length]]
    ).map((h, hIdx) => sanitizeNoOrPlaceholder(h, seed + idx * 13 + hIdx));
    const factionPresence =
      world.factions.length > 0 ? world.factions[idx % world.factions.length] : 'Unclaimed';

    const npcs: LocationNpc[] = [];
    if (!world.customNpcs || world.customNpcs.length === 0) {
      if (idx === startIndex) {
        // Tense opening room: 1 wary civilian informant + 1 armed guard watching an exit
        npcs.push(makeNpc('UNARMED_CIVILIAN', factionPresence, true, tpl.name, true));
        npcs.push(makeNpc('ARMED_GUARD', world.factions[0] ?? factionPresence, false, tpl.name, true));
      } else if (idx === 0 && count > 1) {
        // Central hub holds a zero-plot-armor Heavy Enforcer lieutenant
        npcs.push(makeNpc('HEAVY_ENFORCER', world.factions[0] ?? factionPresence, true, tpl.name, false));
      } else if (idx === (startIndex + 1) % count && count > 2) {
        npcs.push(makeNpc('IMPROVISED_DEFENDER', factionPresence, false, tpl.name, false));
      } else if (rng() > 0.35) {
        npcs.push(makeNpc(undefined, factionPresence, false, tpl.name, false));
      }
    }

    const clues = [];
    if (tpl.props && tpl.props.length > 0) {
      tpl.props.slice(0, 2).forEach((propText, pIdx) => {
        clues.push({
          id: `clue-${idx + 1}-p${pIdx + 1}`,
          title: propText,
          detail: `Notable room fixture inside ${tpl.name}: ${propText}.`,
          discovered: false,
          linkedLocationId: ids[(idx + 1) % count],
        });
      });
    } else if (idx < shuffledClues.length) {
      const c = shuffledClues[idx];
      clues.push({
        id: `clue-${idx + 1}`,
        title: c.title,
        detail: c.detail,
        discovered: false,
        linkedLocationId: ids[(idx + 2) % count],
      });
    }

    const connections = Array.from(adj.get(id)!);
    const exitStatus: Record<string, ExitStatus> = {};
    connections.forEach((cid, cIdx) => {
      // Ensure at least one CLEAR exit on every node so players can move freely without forced rolls
      if (cIdx === 0) {
        exitStatus[cid] = 'CLEAR';
      } else if (
        cIdx === 1 &&
        npcs.some((n) => n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')
      ) {
        exitStatus[cid] = 'GUARDED';
      } else {
        exitStatus[cid] = rng() > 0.8 ? 'LOCKED' : 'CLEAR';
      }
    });

    return {
      id,
      name: tpl.name,
      zoneType: tpl.zoneType,
      x: coords[idx].x,
      y: coords[idx].y,
      connections,
      lighting: light.label,
      lightingLevel: light.level,
      noise: 'QUIET',
      distance: npcs.length > 0 ? 'MID' : 'FAR',
      exitStatus,
      bloodTrail: false,
      cover: coverChoices,
      hazards,
      clues,
      droppedLoot: [],
      npcs,
      factionPresence,
      atmosphere: tpl.atmosphere,
      visited: isStart,
      discovered: isStart || isNeighborOfStart,
    };
  });

  // Place Custom World Pack NPCs cleanly into matching rooms or distributed across the graph
  if (world.customNpcs && world.customNpcs.length > 0) {
    world.customNpcs.forEach((spec, idx) => {
      const targetLoc =
        (spec.roomName
          ? locations.find((l) => l.name.toLowerCase() === spec.roomName!.toLowerCase()) ??
            locations.find((l) => l.name.toLowerCase().includes(spec.roomName!.toLowerCase()))
          : undefined) ?? locations[idx % locations.length];
      if (!targetLoc) return;
      const isStart = targetLoc.id === startLocationId;
      targetLoc.npcs.push(
        makeNpcFromCustomSpec(spec, targetLoc.factionPresence, targetLoc.name, isStart)
      );
      targetLoc.distance = 'MID';
    });
  }

  // Spawn Monsters: prefer Custom World Pack monsters, otherwise 1-2 genre-fitting monsters from pool
  const monsterSpecs =
    world.customMonsters && world.customMonsters.length > 0
      ? world.customMonsters
      : (pool.monsterTemplates ?? []).slice(0, 2);

  monsterSpecs.forEach((spec, idx) => {
    const nonStartLocations = locations.filter((l) => l.id !== startLocationId);
    const matchingHabitat = spec.habitat
      ? locations.find((l) => l.name.toLowerCase() === spec.habitat!.toLowerCase()) ??
        locations.find((l) => l.name.toLowerCase().includes(spec.habitat!.toLowerCase()))
      : undefined;

    // Prefer habitat if specified; for built-in monsters keep Turn 1 room safe unless custom author explicitly placed habitat in start room
    const fallbackPool = nonStartLocations.length > 0 ? nonStartLocations : locations;
    const targetLoc =
      matchingHabitat && (Boolean(world.customMonsters?.length) || matchingHabitat.id !== startLocationId)
        ? matchingHabitat
        : fallbackPool[(idx + 1) % fallbackPool.length] ?? locations[0];

    if (targetLoc) {
      const isStart = targetLoc.id === startLocationId;
      targetLoc.npcs.push(makeMonsterFromSpec(spec, targetLoc.name, isStart));
      targetLoc.distance = 'MID';
    }
  });

  // Seed Legacy corpse / dropped gear / unfinished mess from previous fallen runs in this world
  const matchingLegacy = legacyRecords.filter(
    (rec) => rec.worldId === world.id || rec.worldName === world.name
  );
  matchingLegacy.slice(0, 2).forEach((rec, idx) => {
    const targetLoc =
      locations.find((l) => l.name === rec.finalLocation) ??
      locations[(startIndex + 1 + idx) % locations.length];
    if (targetLoc) {
      const legacyItem: DroppedEvidence = {
        id: `legacy-${rec.id}`,
        title: `${rec.characterName}'s Remains & Gear`,
        detail: `${rec.droppedGear}. ${rec.unfinishedMess}`,
        itemType: 'legacy',
        sourceNpcName: rec.characterName,
        collected: false,
      };
      targetLoc.droppedLoot.push(legacyItem);
      targetLoc.bloodTrail = true;
    }
  });

  const clockTemplates =
    world.customClocks && world.customClocks.length > 0
      ? world.customClocks
      : pool.clockTemplates;

  const clocks: WorldClock[] = clockTemplates.map((tpl, idx) => ({
    id: `clock-${idx + 1}`,
    name: tpl.name,
    filled: ruleset.clockPressure === 'relentless' ? 1 : 0,
    segments: tpl.segments,
    consequence: tpl.consequence,
  }));

  // Hydrate concrete stateful RoomStatefulObjects (exits, fixtures, hazards, props) on every room
  locations.forEach((loc, idx) => {
    loc.objects = hydrateLocationObjects(loc, locations, seed + idx);
  });

  return { locations, clocks, startLocationId };
}

export function createNewCampaign(params: {
  slotId: 1 | 2 | 3;
  playMode: PlayMode;
  character: CharacterProfile;
  world: WorldPreset;
  ruleset: RulesetConfig;
  seed?: number;
  legacyRecords?: GraveyardRecord[];
}): CampaignState {
  const seed = params.seed ?? Math.floor(Date.now() % 2147483647);
  const { locations, clocks, startLocationId } = generateOpenWorld(
    params.world,
    params.ruleset,
    seed,
    params.legacyRecords ?? []
  );

  const startNode = locations.find((l) => l.id === startLocationId) ?? locations[0];

  const withNaturalArticle = (phrase: string): string => {
    const clean = phrase.trim().toLowerCase();
    if (!clean) return 'a tool';
    if (/^(the|a|an|this|that|their|his|her)\b/.test(clean)) return clean;
    return /^[aeiou]/.test(clean) ? `an ${clean}` : `a ${clean}`;
  };

  // Physical armed/unarmed/monster descriptions woven into prose — ZERO dry item checklists or enum tags
  const describeStartingNpc = (n: LocationNpc): string => {
    if (n.entityType === 'MONSTER') {
      return `${n.name}, a ${(n.species ?? n.role).toLowerCase()}, ${n.calmTell}`;
    }
    const firstItem = n.gear.split(',')[0].trim();
    const itemRef = withNaturalArticle(firstItem);
    if (n.threatTag === 'UNARMED_CIVILIAN') {
      return `${n.name}, an unarmed ${n.role.toLowerCase()}, ${n.calmTell} with ${itemRef} tucked tight against one rib`;
    }
    if (n.threatTag === 'IMPROVISED_DEFENDER') {
      return `${n.name} keeps ${itemRef} within easy reach and ${n.calmTell}`;
    }
    if (n.threatTag === 'HEAVY_ENFORCER') {
      return `${n.name} anchors the lane with ${itemRef} slung across heavy armor and ${n.calmTell}`;
    }
    return `${n.name} keeps a gloved thumb near ${itemRef} and ${n.calmTell}`;
  };

  const visibleNpcs = startNode.npcs.map(describeStartingNpc);
  const npcSceneSentence =
    visibleNpcs.length === 0
      ? `Nobody crosses the open floor yet, leaving only the steady drip and hum of the structure.`
      : visibleNpcs.length === 1
        ? `Ahead in the gloom, ${visibleNpcs[0]}.`
        : `Across the room, ${visibleNpcs[0]}, while ${visibleNpcs[1]}.`;

  // Weave connected passages naturally without mechanical "(clear)/(guarded)/(locked)" checklists
  const clearNeighbors = startNode.connections
    .filter((cid) => (startNode.exitStatus[cid] ?? 'CLEAR') === 'CLEAR')
    .map((cid) => locations.find((l) => l.id === cid)?.name)
    .filter((n): n is string => Boolean(n));
  const guardedNeighbor = startNode.connections
    .filter((cid) => startNode.exitStatus[cid] === 'GUARDED')
    .map((cid) => locations.find((l) => l.id === cid)?.name)
    .find(Boolean);
  const lockedNeighbor = startNode.connections
    .filter((cid) => startNode.exitStatus[cid] === 'LOCKED')
    .map((cid) => locations.find((l) => l.id === cid)?.name)
    .find(Boolean);

  let exitProseSentence = '';
  if (clearNeighbors.length > 0 && guardedNeighbor) {
    exitProseSentence = `A quiet gap opens toward ${clearNeighbors[0]}, while heavy sightlines choke the threshold toward ${guardedNeighbor}.`;
  } else if (clearNeighbors.length > 0 && lockedNeighbor) {
    exitProseSentence = `Cold air slips through the open lane toward ${clearNeighbors[0]}, while a bolted latch bars the way into ${lockedNeighbor}.`;
  } else if (clearNeighbors.length >= 2) {
    exitProseSentence = `Shadowed passages peel away toward ${clearNeighbors[0]} and ${clearNeighbors[1]}.`;
  } else if (clearNeighbors.length === 1) {
    exitProseSentence = `A narrow passage angles away into ${clearNeighbors[0]}.`;
  } else if (guardedNeighbor) {
    exitProseSentence = `Watched steel frames the main passage toward ${guardedNeighbor}.`;
  }

  const openingNarrative =
    `${params.world.premise}\n\n` +
    `You stay low behind ${(startNode.cover[0] ?? 'heavy cover').toLowerCase()} inside ${startNode.name} under ${startNode.lighting.toLowerCase()}. ` +
    `${startNode.atmosphere} ` +
    (startNode.hazards[0]
      ? `Across the lane, ${startNode.hazards[0].toLowerCase()} punishes careless footing. `
      : '') +
    `${npcSceneSentence}` +
    (exitProseSentence ? ` ${exitProseSentence}` : '');

  // Genre-matched default goal safeguard: honor custom world defaultGoals & avoid mismatched stock goals
  const normalizedCharacter = (() => {
    const currentGoal = params.character.goal.trim();
    const worldGoals =
      params.world.defaultGoals && params.world.defaultGoals.length > 0
        ? params.world.defaultGoals
        : getGenreMatchedGoalsForWorld(params.world.id);
    const otherWorldStockGoals = Object.entries(WORLD_DEFAULT_GOALS)
      .filter(([wid]) => wid !== params.world.id)
      .flatMap(([, goals]) => goals);
    const isCrossGenreDefault =
      !currentGoal ||
      otherWorldStockGoals.some((g) => g.toLowerCase() === currentGoal.toLowerCase()) ||
      (params.world.id !== 'void-reaver-hijack' && /black-box ledger/i.test(currentGoal));
    if (!isCrossGenreDefault) return params.character;
    const matchedGoal = worldGoals[Math.abs(seed) % worldGoals.length] ?? worldGoals[0];
    return { ...params.character, goal: matchedGoal };
  })();

  const openingLog: TurnLogEntry = {
    id: `turn-1-${seed}`,
    turn: 1,
    locationId: startNode.id,
    locationName: startNode.name,
    playerInput: 'Campaign Start',
    narrative: openingNarrative,
    narratorSource: 'instant',
    deltas: [
      `Entered ${startNode.name}`,
      `${locations.length} connected locations mapped`,
    ],
    timestamp: Date.now(),
  };

  const now = Date.now();
  const harshScarcity =
    params.ruleset.lethality === 'brutal' || params.ruleset.clockPressure === 'relentless';

  const startingKit = getStartingGearForWorldAndRole(params.world, normalizedCharacter.role);

  return {
    slotId: params.slotId,
    playMode: params.playMode,
    character: normalizedCharacter,
    world: params.world,
    ruleset: params.ruleset,
    seed,
    locations,
    currentLocationId: startNode.id,
    turn: 1,
    vitality: params.ruleset.startingVitality,
    maxVitality: params.ruleset.startingVitality,
    secondaryMeter: 0,
    secondaryMeterMax: params.ruleset.secondaryMeterMax,
    currency: harshScarcity ? 12 : 25,
    supplies: harshScarcity ? 2 : 4,
    ammo: startingKit.usesAmmo ? (harshScarcity ? 4 : 8) : 0,
    wounds: [],
    clocks,
    discoveredClues: [],
    inventory: [...startingKit.items],
    taggedInventory: buildTaggedInventory(startingKit.items),
    combatState: 'EXPLORATION',
    undoStack: [],
    undoLocked: false,
    log: [openingLog],
    status: 'active',
    updatedAt: now,
    createdAt: now,
  };
}

/**
 * Grants 3 real, physical, genre-matched starting items tailored to the active World Pack and Role.
 * NEVER places character Perks or passive traits inside Carried Gear / inventory.
 */
export function getStartingGearForWorldAndRole(
  world: WorldPreset,
  role: string
): { items: string[]; usesAmmo: boolean } {
  if (world.startingGear && world.startingGear.length > 0) {
    const customItems = world.startingGear.map((s) => s.trim()).filter(Boolean).slice(0, 6);
    if (customItems.length > 0) {
      const usesAmmo = customItems.some((item) =>
        /(pistol|revolver|rifle|carbine|shotgun|gun|crossbow|bow|musket|flare gun|blaster|sidearm)/i.test(
          item
        )
      );
      return { items: customItems, usesAmmo };
    }
  }

  const r = role.toLowerCase();
  const isMedic = /(medic|surgeon|doctor|healer|apothecary)/.test(r);
  const isBruiser = /(bruiser|enforcer|watchman|soldier|guard|brawler|mercenary|knight)/.test(r);
  const isFixer = /(fixer|broker|smuggler|diplomat|appraiser|scribe|scholar|spy)/.test(r);
  const isRangedHunter = /(hunter|archer|ranger|sharpshooter|bounty|crossbow|gunner|marksman)/.test(r);

  if (world.id === 'sunken-reliquary') {
    if (isRangedHunter) {
      return {
        items: ['Hand Crossbow', 'Flint & Tallow Stub', 'Iron Prybar'],
        usesAmmo: true,
      };
    }
    if (isMedic) {
      return {
        items: ['Bone-Handle Scalpel', 'Tallow Lantern', 'Linen Suture Roll'],
        usesAmmo: false,
      };
    }
    if (isBruiser) {
      return {
        items: ['Weighted Iron Mace', 'Tallow Lantern', 'Coiled Hemp Rope'],
        usesAmmo: false,
      };
    }
    if (isFixer) {
      return {
        items: ['Weighted Ash Cane', 'Tallow Lantern', 'Brass Lockpick Roll'],
        usesAmmo: false,
      };
    }
    return {
      items: ['Iron-Shod Dirk', 'Flint & Tallow Stub', 'Grappling Hook'],
      usesAmmo: false,
    };
  }

  if (world.id === 'void-reaver-hijack') {
    if (isMedic) {
      return {
        items: ['Laser Scalpel', 'Med-Spray Injector', 'Helmet Headlamp'],
        usesAmmo: false,
      };
    }
    if (isBruiser) {
      return {
        items: ['Compact Flechette Pistol', 'Shock Baton', 'Magnetic Prybar'],
        usesAmmo: true,
      };
    }
    if (isFixer) {
      return {
        items: ['Holdout Stub Pistol', 'Bypass Multitool', 'Chemlight Pack'],
        usesAmmo: true,
      };
    }
    return {
      items: ['Compact Flechette Pistol', 'Bypass Lockpick Kit', 'Helmet Headlamp'],
      usesAmmo: true,
    };
  }

  if (world.id === 'shadows-of-1777') {
    if (isMedic) {
      return {
        items: ['Steel Lancet', 'Bullseye Oil Lantern', 'Linen Bandage Roll'],
        usesAmmo: false,
      };
    }
    if (isBruiser) {
      return {
        items: ['Flintlock Pocket Pistol', 'Heavy Oak Cudgel', 'Iron Crowbar'],
        usesAmmo: true,
      };
    }
    if (isFixer || isRangedHunter) {
      return {
        items: ['Flintlock Pocket Pistol', 'Tinderbox & Wax Taper', 'Brass Lockpick Set'],
        usesAmmo: true,
      };
    }
    return {
      items: ['Sheffield Boot Dagger', 'Bullseye Oil Lantern', 'Brass Lockpick Set'],
      usesAmmo: false,
    };
  }

  if (world.id === 'rustbelt-salvage') {
    if (isMedic) {
      return {
        items: ['Utility Knife', 'Crank Flashlight', 'Field Trauma Roll'],
        usesAmmo: false,
      };
    }
    if (isBruiser) {
      return {
        items: ['Snub Salvage Revolver', 'Heavy Pipe Wrench', 'Steel Crowbar'],
        usesAmmo: true,
      };
    }
    return {
      items: ['Snub Salvage Revolver', 'Steel Crowbar', 'Crank Flashlight'],
      usesAmmo: true,
    };
  }

  // Custom worlds: match era/tone intelligently
  const worldFlavor = `${world.era} ${world.tone} ${world.premise}`.toLowerCase();
  if (/(sci-fi|orbital|space|cyber|neon|starship|future|mech|station)/.test(worldFlavor)) {
    return {
      items: ['Compact Sidearm', 'Bypass Multitool', 'Helmet Headlamp'],
      usesAmmo: true,
    };
  }
  if (/(fantasy|medieval|ancient|ruin|cathedral|dungeon|castle|sword|myth|arcane|dark age)/.test(worldFlavor)) {
    return {
      items: ['Iron-Shod Dirk', 'Flint & Tallow Stub', 'Grappling Hook'],
      usesAmmo: false,
    };
  }
  if (/(western|noir|spy|1777|18\d\d|19\d\d|detective|syndicate|occupied|modern|wasteland)/.test(worldFlavor)) {
    return {
      items: ['Pocket Revolver', 'Oil Lantern', 'Brass Lockpick Set'],
      usesAmmo: true,
    };
  }
  return {
    items: ['Utility Knife', 'Pocket Lantern', 'Iron Prybar'],
    usesAmmo: false,
  };
}

/**
 * Known built-in Signature Perk names that must NEVER live inside physical Carried Gear (`inventory`).
 */
const KNOWN_PERK_TITLES = [
  'silent footwork',
  "breaker's leverage",
  'silver ledger',
  'triage kit',
  'cold read',
  'wire & wedge',
  'iron grip',
  'iron nerves',
];

function extractPerkTokens(perkText: string | undefined): string[] {
  if (!perkText) return [];
  const trimmed = perkText.trim();
  if (!trimmed) return [];
  const prefix = trimmed.split(/\s*[—–-]\s*|:\s*/)[0]?.trim() ?? trimmed;
  return Array.from(new Set([trimmed.toLowerCase(), prefix.toLowerCase()].filter(Boolean)));
}

/**
 * Auto-cleans legacy saves where a character's Signature Perk (e.g. "Silent Footwork")
 * was mistakenly stored inside `inventory`, and restores the 3 real physical starting items
 * if inventory becomes empty.
 */
export function sanitizeCampaignInventory(
  campaign: Pick<CampaignState, 'inventory' | 'character' | 'world'>
): { inventory: string[]; changed: boolean } {
  const perkNames = new Set<string>([
    ...KNOWN_PERK_TITLES,
    ...extractPerkTokens(campaign.character?.perk),
  ]);

  const rawInventory = Array.isArray(campaign.inventory) ? campaign.inventory : [];
  const cleaned = rawInventory
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => {
      if (!item) return false;
      const lower = item.toLowerCase();
      const itemPrefix = lower.split(/\s*[—–-]\s*|:\s*/)[0]?.trim() ?? lower;
      if (perkNames.has(lower) || perkNames.has(itemPrefix)) return false;
      if (/^perk\s*:/i.test(item)) return false;
      return true;
    });

  if (cleaned.length === 0) {
    const starter = getStartingGearForWorldAndRole(
      campaign.world,
      campaign.character?.role ?? 'Scout'
    );
    return {
      inventory: [...starter.items],
      changed: true,
    };
  }

  const changed =
    cleaned.length !== rawInventory.length ||
    cleaned.some((item, idx) => item !== rawInventory[idx]);

  return { inventory: cleaned, changed };
}

