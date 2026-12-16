import type {
  CampaignState,
  CharacterProfile,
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
    'stumbles backward shouting for nearby guards',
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

  const count = 8 + Math.floor(rng() * 3); // 8..10
  const templates = shuffle(pool.locationTemplates, rng).slice(0, count);

  const innerCount = count >= 9 ? 2 : 1;
  const outerCount = count - innerCount;
  const coords: Array<{ x: number; y: number }> = [];

  if (innerCount === 1) {
    coords.push({ x: 50, y: 50 });
  } else {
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
    const theta = startAngle + (i / outerCount) * Math.PI * 2;
    const rx = 36 + (rng() - 0.5) * 5;
    const ry = 33 + (rng() - 0.5) * 5;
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
  for (let i = 0; i < outerIds.length; i++) {
    connect(outerIds[i], outerIds[(i + 1) % outerIds.length]);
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
    isKeyFigure = false
  ): LocationNpc => {
    const tag = forcedTag ?? pick(threatDistribution, rng);
    const roleEntry = pick(pool.npcRoles[tag], rng);
    const name = shuffledNpcNames[npcNameIdx % shuffledNpcNames.length];
    npcNameIdx += 1;

    const maxVitality =
      tag === 'UNARMED_CIVILIAN'
        ? 4
        : tag === 'IMPROVISED_DEFENDER'
          ? 6
          : tag === 'ARMED_GUARD'
            ? 8
            : 12;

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

    return {
      id: `npc-${npcCounter++}`,
      name,
      role: roleEntry.role,
      threatTag: tag,
      faction,
      disposition,
      status: 'ACTIVE',
      vitality: maxVitality,
      maxVitality,
      gear: roleEntry.gear,
      alive: true,
      calmTell: pick(CALM_TELLS[tag], rng),
      panicOrCombatTell: pick(PANIC_OR_COMBAT_TELLS[tag], rng),
      isKeyFigure,
      dropEvidence: { ...drop },
    };
  };

  const startIndex = innerCount;
  const startLocationId = ids[startIndex];

  const locations: LocationNode[] = templates.map((tpl, idx) => {
    const id = ids[idx];
    const light = tpl.lighting ?? pool.lightingPool[idx % pool.lightingPool.length];
    const coverChoices = tpl.cover
      ? [...tpl.cover]
      : [
          pool.coverPool[idx % pool.coverPool.length],
          pool.coverPool[(idx + 1) % pool.coverPool.length],
        ];
    const hazards = tpl.hazard
      ? [tpl.hazard]
      : [pool.hazardPool[idx % pool.hazardPool.length]];
    const factionPresence =
      world.factions.length > 0 ? world.factions[idx % world.factions.length] : 'Unclaimed';

    const npcs: LocationNpc[] = [];
    if (idx === startIndex) {
      // Tense opening room: 1 wary civilian informant + 1 armed guard watching an exit
      npcs.push(makeNpc('UNARMED_CIVILIAN', factionPresence, true));
      npcs.push(makeNpc('ARMED_GUARD', world.factions[0] ?? factionPresence, false));
    } else if (idx === 0) {
      // Central hub holds a zero-plot-armor Heavy Enforcer lieutenant
      npcs.push(makeNpc('HEAVY_ENFORCER', world.factions[0] ?? factionPresence, true));
    } else if (idx === (startIndex + 1) % count) {
      npcs.push(makeNpc('IMPROVISED_DEFENDER', factionPresence, false));
    } else if (rng() > 0.28) {
      npcs.push(makeNpc(undefined, factionPresence, false));
    }

    const clues = [];
    if (idx < shuffledClues.length) {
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
      } else if (cIdx === 1 && npcs.some((n) => n.threatTag === 'ARMED_GUARD' || n.threatTag === 'HEAVY_ENFORCER')) {
        exitStatus[cid] = 'GUARDED';
      } else {
        exitStatus[cid] = rng() > 0.8 ? 'LOCKED' : 'CLEAR';
      }
    });

    const isStart = id === startLocationId;
    const isNeighborOfStart = adj.get(startLocationId)!.has(id);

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

  const clocks: WorldClock[] = pool.clockTemplates.map((tpl, idx) => ({
    id: `clock-${idx + 1}`,
    name: tpl.name,
    filled: ruleset.clockPressure === 'relentless' ? 1 : 0,
    segments: tpl.segments,
    consequence: tpl.consequence,
  }));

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
  const neighborExits = startNode.connections
    .map((cid) => {
      const n = locations.find((l) => l.id === cid);
      if (!n) return null;
      const st = startNode.exitStatus[cid] ?? 'CLEAR';
      return `${n.name} (${st.toLowerCase()})`;
    })
    .filter(Boolean)
    .join(', ');

  // Physical armed/unarmed descriptions — NEVER leak raw enum tags or Turn-1 mad-libs
  const describeStartingNpc = (n: LocationNpc): string => {
    const gearLower = n.gear.toLowerCase();
    const firstItem = n.gear.split(',')[0].trim().toLowerCase();
    if (n.threatTag === 'UNARMED_CIVILIAN') {
      return `${n.name}, a ${n.role.toLowerCase()}, clutches only ${gearLower} and ${n.calmTell}`;
    }
    if (n.threatTag === 'IMPROVISED_DEFENDER') {
      return `${n.name} keeps a ${firstItem} within easy grip and ${n.calmTell}`;
    }
    if (n.threatTag === 'HEAVY_ENFORCER') {
      return `${n.name} stands heavy in ${gearLower} and ${n.calmTell}`;
    }
    return `${n.name} rests a hand on ${firstItem} and ${n.calmTell}`;
  };

  const visibleNpcs = startNode.npcs.map(describeStartingNpc).join('; ');

  const openingNarrative =
    `${params.world.premise}\n\n` +
    `You hold low behind ${startNode.cover[0].toLowerCase()} inside ${startNode.name} under ${startNode.lighting.toLowerCase()}. ` +
    `${startNode.atmosphere} ` +
    `Across the floor, ${startNode.hazards[0].toLowerCase()} narrows the footing. ` +
    (visibleNpcs
      ? `${visibleNpcs}. `
      : `No one is moving in the open yet. `) +
    `Routes branch toward ${neighborExits}.`;

  // Genre-matched default goal safeguard: never carry another world's stock goal into a mismatched genre
  const normalizedCharacter = (() => {
    const currentGoal = params.character.goal.trim();
    const worldGoals = getGenreMatchedGoalsForWorld(params.world.id);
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
    ammo: harshScarcity ? 4 : 8,
    wounds: [],
    clocks,
    discoveredClues: [],
    inventory: [params.character.perk.split('—')[0].trim()],
    combatState: 'EXPLORATION',
    undoStack: [],
    undoLocked: false,
    log: [openingLog],
    status: 'active',
    updatedAt: now,
    createdAt: now,
  };
}
