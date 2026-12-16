import type {
  ExitStatus,
  InventoryItem,
  ItemTag,
  LocationNode,
  LocationNpc,
  NpcAwareness,
  NpcMemoryFlags,
  NpcMorale,
  NpcPosture,
  RoomObjectStatus,
  RoomStatefulObject,
} from '../types/game';

/**
 * Functional Item Auto-Tagger:
 * Maps any carried item string (built-in, custom world pack, or legacy save)
 * to real mechanical tags: BLUNT, BLADE, RANGED, PRY, LIGHT, MEDICAL, LOUD, KEY, FIRE, RESTRAINT.
 */
export function inferItemTags(rawName: string): ItemTag[] {
  const lower = rawName.toLowerCase();
  const tags = new Set<ItemTag>();

  // RANGED + LOUD / FIRE
  if (
    /\b(pistol|revolver|handgun|sidearm|flintlock|flechette|rifle|carbine|shotgun|musket|gun|blaster|rpg|launcher|flare pistol|flare gun)\b/.test(
      lower
    )
  ) {
    tags.add('RANGED');
    if (!/\b(silenced|suppressed)\b/.test(lower)) {
      tags.add('LOUD');
    }
  }
  if (/\b(crossbow|longbow|shortbow|bow|sling)\b/.test(lower)) {
    tags.add('RANGED');
  }

  // FIRE / INCENDIARY
  if (
    /\b(flare|torch|tinderbox|flint|lighter|molotov|match|matches|oil lantern|tallow|candle|flame|incendiary|oil flask)\b/.test(
      lower
    )
  ) {
    tags.add('FIRE');
  }

  // LIGHT SOURCES
  if (
    /\b(flashlight|headlamp|lantern|torch|tallow|lamp|chemlight|glowstick|glow|pocket light|tinderbox|candle|flare)\b/.test(
      lower
    ) &&
    !/\b(flare pistol|flare gun)\b/.test(lower)
  ) {
    tags.add('LIGHT');
  }

  // BLADE
  if (
    /\b(dirk|dagger|knife|blade|shiv|scalpel|lancet|sword|rapier|sabre|saber|machete|axe|hatchet|cleaver|razor|katana|spear|halberd|bayonet)\b/.test(
      lower
    )
  ) {
    tags.add('BLADE');
  }

  // PRY
  if (/\b(crowbar|prybar|pry bar|wrench|jimmy|lever|wedge|halligan|tire iron|spade|shovel)\b/.test(lower)) {
    tags.add('PRY');
  }

  // BLUNT
  if (
    /\b(wrench|crowbar|prybar|pry bar|baton|club|mace|cudgel|cane|pipe|hammer|mallet|knuckle|blackjack|rake|bar)\b/.test(
      lower
    )
  ) {
    tags.add('BLUNT');
  }

  // MEDICAL
  if (
    /\b(medkit|med-kit|med-spray|med spray|med-pouch|bandage|gauze|suture|tourniquet|trauma|salve|antiseptic|splint|injector|stim|poultice)\b/.test(
      lower
    )
  ) {
    tags.add('MEDICAL');
  }

  // KEY / LOCK BYPASS
  if (
    /\b(key|keycard|key card|lockpick|lock pick|bypass|multitool|override|passcard|pass|skeleton key|pick set|pick kit|pick roll)\b/.test(
      lower
    )
  ) {
    tags.add('KEY');
  }

  // RESTRAINT
  if (
    /\b(rope|cord|cable|chain|handcuff|cuffs|zip tie|ziptie|wire|shackle|manacle|grappling|grapple|lasso|net|tape)\b/.test(
      lower
    )
  ) {
    tags.add('RESTRAINT');
  }

  // LOUD (non-gun explosives / horns / whistles)
  if (/\b(grenade|flashbang|dynamite|bomb|horn|whistle|alarm|thunderflash|firecracker)\b/.test(lower)) {
    tags.add('LOUD');
    if (/\b(grenade|dynamite|bomb|flashbang)\b/.test(lower)) {
      tags.add('FIRE');
    }
  }

  return Array.from(tags);
}

/**
 * Syncs plain-string `inventory` with rich `InventoryItem[]`, preserving any existing
 * `active` flags or custom tags while auto-tagging new or legacy strings cleanly.
 */
export function buildTaggedInventory(
  inventory: string[],
  existing?: InventoryItem[]
): InventoryItem[] {
  const existingByName = new Map<string, InventoryItem>();
  for (const entry of existing ?? []) {
    existingByName.set(entry.name.trim().toLowerCase(), entry);
  }

  return inventory
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((name, idx) => {
      const prev = existingByName.get(name.toLowerCase());
      const inferred = inferItemTags(name);
      const mergedTags = Array.from(
        new Set<ItemTag>([...(prev?.tags ?? []), ...inferred])
      );
      return {
        id: prev?.id ?? `item-${idx + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
        name,
        tags: mergedTags,
        active: prev?.active ?? (mergedTags.includes('LIGHT') ? true : undefined),
      };
    });
}

export function getItemTags(
  itemName: string,
  taggedInventory?: InventoryItem[]
): ItemTag[] {
  const found = taggedInventory?.find(
    (it) => it.name.toLowerCase() === itemName.trim().toLowerCase()
  );
  if (found && found.tags.length > 0) return found.tags;
  return inferItemTags(itemName);
}

export function findItemWithTag(
  tag: ItemTag,
  inventory: string[],
  taggedInventory?: InventoryItem[],
  requireActive = false
): InventoryItem | undefined {
  const items = buildTaggedInventory(inventory, taggedInventory);
  return items.find(
    (it) => it.tags.includes(tag) && (!requireActive || it.active !== false)
  );
}

export function hasItemWithTag(
  tag: ItemTag,
  inventory: string[],
  taggedInventory?: InventoryItem[],
  requireActive = false
): boolean {
  return Boolean(findItemWithTag(tag, inventory, taggedInventory, requireActive));
}

export function hasActiveLightItem(
  inventory: string[],
  taggedInventory?: InventoryItem[]
): boolean {
  return hasItemWithTag('LIGHT', inventory, taggedInventory, true);
}

/**
 * Scrubs any lazy "A or B" placeholder phrases (e.g. "exposed live wiring or trap-line")
 * by deterministically selecting ONE concrete physical item.
 */
export function sanitizeNoOrPlaceholder(rawText: string, seed = 0): string {
  const trimmed = rawText.trim();
  if (!trimmed) return trimmed;
  if (!/\s+or\s+/i.test(trimmed)) return trimmed;

  const parts = trimmed
    .split(/\s+or\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);

  if (parts.length <= 1) return trimmed;
  const chosen = parts[Math.abs(seed) % parts.length];
  return chosen.charAt(0).toUpperCase() + chosen.slice(1);
}

function exitStatusToObjectStatus(status: ExitStatus): RoomObjectStatus {
  if (status === 'LOCKED') return 'LOCKED';
  if (status === 'BLOCKED') return 'JAMMED';
  if (status === 'CLEAR') return 'OPEN';
  return 'INTACT';
}

/**
 * Ensures every LocationNode has concrete, stateful RoomStatefulObjects for its exits,
 * room lighting fixture, hazards, and props/clues so flipping a switch, opening a hatch,
 * cutting power, or disabling a hazard persists cleanly in that room.
 */
export function hydrateLocationObjects(
  loc: LocationNode,
  allLocations: LocationNode[],
  seed = 0
): RoomStatefulObject[] {
  const existing = loc.objects ?? [];
  const byId = new Map(existing.map((o) => [o.id, o]));
  const result: RoomStatefulObject[] = [];

  // 1. Connected exits as stateful hatches/doors
  for (const connId of loc.connections) {
    const dest = allLocations.find((l) => l.id === connId);
    const id = `obj-exit-${loc.id}-${connId}`;
    const prev = byId.get(id);
    const exitState = loc.exitStatus[connId] ?? 'CLEAR';
    const expectedStatus = exitStatusToObjectStatus(exitState);
    if (prev) {
      // Keep status synchronized with exitStatus when unlocked/cleared or re-locked
      const syncedStatus: RoomObjectStatus =
        exitState === 'CLEAR' && (prev.status === 'LOCKED' || prev.status === 'JAMMED')
          ? 'OPEN'
          : exitState === 'LOCKED' && prev.status === 'OPEN'
            ? 'LOCKED'
            : prev.status;
      result.push({ ...prev, status: syncedStatus });
    } else {
      result.push({
        id,
        name: dest ? `Hatch to ${dest.name}` : 'Passage Hatch',
        kind: 'exit',
        status: expectedStatus,
        targetLocationId: connId,
        detail: dest ? `Route connecting ${loc.name} and ${dest.name}.` : undefined,
      });
    }
  }

  // 2. Room lighting fixture
  const lightId = `obj-light-${loc.id}`;
  const prevLight = byId.get(lightId);
  if (prevLight) {
    result.push({
      ...prevLight,
      status:
        loc.lightingLevel === 'dark' && prevLight.status === 'INTACT'
          ? 'BROKEN'
          : prevLight.status,
    });
  } else {
    result.push({
      id: lightId,
      name: `${sanitizeNoOrPlaceholder(loc.lighting, seed)} Fixture`,
      kind: 'fixture',
      status: loc.lightingLevel === 'dark' ? 'DISABLED' : 'INTACT',
      detail: `Primary lighting fixture inside ${loc.name}.`,
    });
  }

  // 3. Concrete hazards
  loc.hazards.forEach((haz, hIdx) => {
    const cleanHaz = sanitizeNoOrPlaceholder(haz, seed + hIdx);
    const id = `obj-hazard-${loc.id}-${hIdx + 1}`;
    const prev = byId.get(id);
    result.push(
      prev ?? {
        id,
        name: cleanHaz,
        kind: 'hazard',
        status: 'INTACT',
        detail: `Active room hazard inside ${loc.name}.`,
      }
    );
  });

  // 4. Clues / searchable props
  loc.clues.forEach((clue) => {
    const id = `obj-prop-${clue.id}`;
    const prev = byId.get(id);
    if (prev) {
      result.push({
        ...prev,
        status: clue.discovered && prev.status === 'INTACT' ? 'SEARCHED' : prev.status,
      });
    } else {
      result.push({
        id,
        name: sanitizeNoOrPlaceholder(clue.title, seed),
        kind: 'prop',
        status: clue.discovered ? 'SEARCHED' : 'INTACT',
        detail: clue.detail,
      });
    }
  });

  // Preserve any custom/extra stateful objects already created on the room
  const includedIds = new Set(result.map((o) => o.id));
  for (const extra of existing) {
    if (!includedIds.has(extra.id)) {
      result.push(extra);
    }
  }

  return result;
}

export function setRoomObjectStatus(
  loc: LocationNode,
  objectId: string,
  nextStatus: RoomObjectStatus
): RoomStatefulObject | undefined {
  if (!loc.objects) return undefined;
  const obj = loc.objects.find((o) => o.id === objectId);
  if (!obj) return undefined;
  obj.status = nextStatus;

  // Keep room exitStatus / lighting / hazards synchronized when objects flip!
  if (obj.kind === 'exit' && obj.targetLocationId) {
    if (nextStatus === 'OPEN') {
      loc.exitStatus[obj.targetLocationId] = 'CLEAR';
    } else if (nextStatus === 'LOCKED') {
      loc.exitStatus[obj.targetLocationId] = 'LOCKED';
    } else if (nextStatus === 'JAMMED') {
      loc.exitStatus[obj.targetLocationId] = 'BLOCKED';
    }
  } else if (obj.kind === 'fixture' && (nextStatus === 'BROKEN' || nextStatus === 'CUT' || nextStatus === 'DISABLED')) {
    loc.lightingLevel = 'dark';
    loc.lighting = 'Blacked Out — Cut Power';
  } else if (obj.kind === 'hazard' && (nextStatus === 'DISABLED' || nextStatus === 'CUT' || nextStatus === 'BROKEN')) {
    loc.hazards = loc.hazards.filter(
      (h) => h.toLowerCase() !== obj.name.toLowerCase()
    );
  }
  return obj;
}

/**
 * Computes default 0-100 HP for an NPC or Monster, scaling cleanly with the 100 Vitality system.
 */
export function computeDefaultNpcHp(
  npc: Pick<LocationNpc, 'entityType' | 'threatTag' | 'threatLevel'>
): number {
  if (npc.entityType === 'MONSTER') {
    if (npc.threatLevel === 'APEX') return 100;
    if (npc.threatLevel === 'HIGH') return 90;
    if (npc.threatLevel === 'MODERATE') return 75;
    return 55;
  }
  if (npc.threatTag === 'HEAVY_ENFORCER') return 100;
  if (npc.threatTag === 'ARMED_GUARD') return 80;
  if (npc.threatTag === 'IMPROVISED_DEFENDER') return 65;
  return 45;
}

const AWARENESS_RANK: Record<NpcAwareness, number> = {
  UNAWARE: 0,
  SUSPICIOUS: 1,
  ENGAGED: 2,
};

/**
 * Strictly monotonic awareness escalation:
 * Once an NPC reaches ENGAGED, they NEVER downgrade to SUSPICIOUS or UNAWARE in the encounter!
 */
export function escalateNpcAwareness(
  npc: LocationNpc,
  target: NpcAwareness
): NpcAwareness {
  const current: NpcAwareness = npc.awareness ?? 'UNAWARE';
  if (AWARENESS_RANK[target] > AWARENESS_RANK[current]) {
    npc.awareness = target;
  } else if (!npc.awareness) {
    npc.awareness = current;
  }
  if (npc.awareness === 'ENGAGED') {
    if (!npc.memory) {
      npc.memory = {
        hurtByPlayer: false,
        threatenedByPlayer: false,
        helpedByPlayer: false,
        spottedPlayer: true,
      };
    } else {
      npc.memory.spottedPlayer = true;
    }
  }
  return npc.awareness;
}

/**
 * Initializes or migrates an NPC/Monster record onto the full living state machine
 * (hp 0-100, awareness, posture, morale, memory) without breaking legacy saves.
 */
export function ensureNpcStateMachine(npc: LocationNpc): LocationNpc {
  const defaultMaxHp = computeDefaultNpcHp(npc);
  let maxHp = npc.maxHp ?? defaultMaxHp;
  let hp: number;

  if (typeof npc.hp === 'number' && Number.isFinite(npc.hp)) {
    hp = Math.max(0, Math.min(100, Math.round(npc.hp)));
  } else if (npc.status === 'DEAD' || !npc.alive) {
    hp = 0;
  } else if (npc.maxVitality > 0 && npc.maxVitality <= 20) {
    const ratio = Math.max(0, Math.min(1, npc.vitality / npc.maxVitality));
    hp = Math.round(ratio * defaultMaxHp);
    maxHp = defaultMaxHp;
  } else {
    hp = Math.max(0, Math.min(100, Math.round(npc.vitality || defaultMaxHp)));
    maxHp = Math.max(hp, Math.min(100, Math.round(npc.maxVitality || defaultMaxHp)));
  }

  const awareness: NpcAwareness =
    npc.awareness ??
    (npc.status === 'FLED' || npc.disposition === 'hostile' && npc.encountered
      ? 'ENGAGED'
      : npc.disposition === 'wary' && npc.encountered
        ? 'SUSPICIOUS'
        : 'UNAWARE');

  const posture: NpcPosture =
    npc.posture ??
    (npc.status === 'CAPTIVE'
      ? 'GRAPPLED'
      : npc.status === 'DEAD' || npc.status === 'UNCONSCIOUS'
        ? 'PRONE'
        : 'STANDING');

  const morale: NpcMorale =
    npc.morale ??
    (npc.status === 'FLED'
      ? 'FLEEING'
      : hp <= Math.round(maxHp * 0.35)
        ? 'PANICKED'
        : hp <= Math.round(maxHp * 0.65)
          ? 'SHAKEN'
          : 'STEADY');

  const memory: NpcMemoryFlags = {
    hurtByPlayer: npc.memory?.hurtByPlayer ?? hp < maxHp,
    threatenedByPlayer: npc.memory?.threatenedByPlayer ?? false,
    helpedByPlayer: npc.memory?.helpedByPlayer ?? npc.disposition === 'allied',
    spottedPlayer: npc.memory?.spottedPlayer ?? awareness === 'ENGAGED',
  };

  npc.hp = hp;
  npc.maxHp = maxHp;
  npc.vitality = hp;
  npc.maxVitality = maxHp;
  npc.awareness = awareness;
  npc.posture = posture;
  npc.morale = morale;
  npc.memory = memory;

  return npc;
}

/**
 * Applies damage to an NPC/Monster on the 0-100 HP scale, updates morale & memory,
 * and returns whether the target was neutralized (hp === 0).
 */
export function applyNpcDamageAndMorale(
  npc: LocationNpc,
  damage: number
): { remainingHp: number; neutralized: boolean } {
  const hydrated = ensureNpcStateMachine(npc);
  const nextHp = Math.max(0, Math.min(100, (hydrated.hp ?? 80) - Math.max(0, Math.round(damage))));
  const maxHp = hydrated.maxHp ?? 80;

  npc.hp = nextHp;
  npc.maxHp = maxHp;
  npc.vitality = nextHp;
  npc.maxVitality = maxHp;
  npc.memory = {
    ...(hydrated.memory ?? {
      hurtByPlayer: false,
      threatenedByPlayer: false,
      helpedByPlayer: false,
      spottedPlayer: false,
    }),
    hurtByPlayer: true,
    spottedPlayer: true,
  };
  escalateNpcAwareness(npc, 'ENGAGED');

  if (nextHp === 0) {
    npc.alive = false;
    npc.status = 'DEAD';
    npc.posture = 'PRONE';
    npc.morale = 'PANICKED';
    return { remainingHp: 0, neutralized: true };
  }

  if (nextHp <= Math.round(maxHp * 0.35)) {
    npc.morale = npc.threatTag === 'UNARMED_CIVILIAN' ? 'FLEEING' : 'PANICKED';
  } else if (nextHp <= Math.round(maxHp * 0.7)) {
    npc.morale = 'SHAKEN';
  } else {
    npc.morale = hydrated.morale ?? 'STEADY';
  }

  return { remainingHp: nextHp, neutralized: false };
}
