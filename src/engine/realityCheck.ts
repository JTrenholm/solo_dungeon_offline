import type {
  CampaignState,
  CoverPosture,
  EngineDirective,
  ExitStatus,
  InventoryItem,
  LocationNode,
  LocationNpc,
  ModifierChip,
  ParsedIntentKind,
  SkillKey,
} from '../types/game';
import {
  findItemWithTag,
  hasActiveLightItem,
} from './entityAndItemState';

const IMPOSSIBLE_REALITY_RULES: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(cast fireball|fireball|cast spell|teleport|levitate|fly away|summon dragon|laser eyes|stop time|turn invisible|nuke the planet|respawn)\b/i,
    reason:
      'That move breaks physical reality in this setting. Describe a grounded action using your carried gear, cover, or skills.',
  },
  {
    re: /\b(cheat code|god mode|give myself 999|infinite ammo|instantly win)\b/i,
    reason: 'No shortcuts or meta-commands—earn every inch inside the scene.',
  },
];

interface GearCatalogEntry {
  id: string;
  articleLabel: string;
  claimRegex: RegExp;
  inventoryRegex: RegExp;
  usesAmmo: boolean;
  /** True for anachronistic/heavy ordnance that cannot be scavenged casually off room cover */
  blockRoomPropFallback?: boolean;
  /** True when the word is often an environmental target (e.g., "kick the lantern", "cut the rope", "pick the lock") */
  allowEnvironmentalTarget?: boolean;
  /** True if campaign.supplies > 0 satisfies this item (e.g., bandage / gauze / medkit) */
  satisfiedBySupplies?: boolean;
  /** Only enforce when explicitly claimed with a wielding/using verb (prevents false positives on generic words like "key" or "lock") */
  requireUseContext?: boolean;
}

const GEAR_CATALOG: GearCatalogEntry[] = [
  {
    id: 'rpg',
    articleLabel: 'an RPG',
    claimRegex: /\b(rpg|rocket launcher|bazooka|missile launcher|rocket)\b/i,
    inventoryRegex: /\b(rpg|rocket|bazooka|launcher)\b/i,
    usesAmmo: true,
    blockRoomPropFallback: true,
  },
  {
    id: 'explosive',
    articleLabel: 'a grenade or explosive',
    claimRegex: /\b(grenade|frag|flashbang|smoke bomb|dynamite|c4|pipe bomb|bomb)\b/i,
    inventoryRegex: /\b(grenade|frag|flashbang|bomb|dynamite|c4|explosive)\b/i,
    usesAmmo: false,
    blockRoomPropFallback: true,
  },
  {
    id: 'heavy-gun',
    articleLabel: 'a heavy firearm',
    claimRegex: /\b(machine gun|minigun|assault rifle|submachine gun|smg|sniper rifle|plasma rifle|laser rifle|railgun|flamethrower)\b/i,
    inventoryRegex: /\b(machine gun|minigun|assault rifle|smg|sniper|plasma|laser rifle|railgun|flamethrower)\b/i,
    usesAmmo: true,
    blockRoomPropFallback: true,
  },
  {
    id: 'shotgun',
    articleLabel: 'a shotgun',
    claimRegex: /\b(shotgun)\b/i,
    inventoryRegex: /\b(shotgun)\b/i,
    usesAmmo: true,
  },
  {
    id: 'rifle',
    articleLabel: 'a rifle or carbine',
    claimRegex: /\b(rifle|carbine|musket)\b/i,
    inventoryRegex: /\b(rifle|carbine|musket)\b/i,
    usesAmmo: true,
  },
  {
    id: 'pistol',
    articleLabel: 'a firearm',
    claimRegex: /\b(pistol|revolver|handgun|sidearm|flintlock|gun)\b/i,
    inventoryRegex: /\b(pistol|revolver|handgun|sidearm|flintlock|flechette|gun|carbine|rifle|shotgun|musket)\b/i,
    usesAmmo: true,
  },
  {
    id: 'crossbow',
    articleLabel: 'a crossbow or bow',
    claimRegex: /\b(crossbow|longbow|shortbow|bow)\b/i,
    inventoryRegex: /\b(crossbow|bow)\b/i,
    usesAmmo: true,
  },
  {
    id: 'sword',
    articleLabel: 'a sword',
    claimRegex: /\b(sword|rapier|sabre|saber|katana|machete|claymore)\b/i,
    inventoryRegex: /\b(sword|rapier|sabre|saber|katana|machete|claymore)\b/i,
    usesAmmo: false,
  },
  {
    id: 'axe',
    articleLabel: 'an axe',
    claimRegex: /\b(axe|hatchet)\b/i,
    inventoryRegex: /\b(axe|hatchet)\b/i,
    usesAmmo: false,
  },
  {
    id: 'polearm',
    articleLabel: 'a spear or halberd',
    claimRegex: /\b(spear|halberd|lance|pike)\b/i,
    inventoryRegex: /\b(spear|halberd|lance|pike)\b/i,
    usesAmmo: false,
  },
  {
    id: 'blade',
    articleLabel: 'a knife or blade',
    claimRegex: /\b(dagger|dirk|knife|blade|shiv|scalpel|lancet)\b/i,
    inventoryRegex: /\b(dagger|dirk|knife|blade|shiv|scalpel|lancet|sword)\b/i,
    usesAmmo: false,
  },
  {
    id: 'blunt',
    articleLabel: 'a blunt weapon',
    claimRegex: /\b(baton|club|mace|cudgel|cane|wrench)\b/i,
    inventoryRegex: /\b(baton|club|mace|cudgel|cane|wrench|crowbar|prybar)\b/i,
    usesAmmo: false,
  },
  {
    id: 'crowbar',
    articleLabel: 'a crowbar or prybar',
    claimRegex: /\b(crowbar|prybar|pry bar)\b/i,
    inventoryRegex: /\b(crowbar|prybar|pry bar|wrench)\b/i,
    usesAmmo: false,
  },
  {
    id: 'lockpick',
    articleLabel: 'lockpicks',
    claimRegex: /\b(lockpick|lockpicks|lock pick|lock picks)\b/i,
    inventoryRegex: /\b(lockpick|lock pick|wire|bypass|multitool)\b/i,
    usesAmmo: false,
  },
  {
    id: 'rope',
    articleLabel: 'a rope or grappling hook',
    claimRegex: /\b(grappling hook|grapple|rope)\b/i,
    inventoryRegex: /\b(grappling|grapple|hook|rope)\b/i,
    usesAmmo: false,
    allowEnvironmentalTarget: true,
  },
  {
    id: 'light',
    articleLabel: 'a light source',
    claimRegex: /\b(flashlight|headlamp|torch|lantern|flare|chemlight|tallow)\b/i,
    inventoryRegex: /\b(flashlight|headlamp|torch|lantern|tallow|lamp|flare|chemlight|tinderbox|candle|glow)\b/i,
    usesAmmo: false,
    allowEnvironmentalTarget: true,
  },
  {
    id: 'medkit',
    articleLabel: 'medical supplies',
    claimRegex: /\b(medkit|med-kit|med spray|bandage|gauze|tourniquet|suture)\b/i,
    inventoryRegex: /\b(medkit|med-kit|med-spray|bandage|gauze|tourniquet|suture|trauma)\b/i,
    usesAmmo: false,
    satisfiedBySupplies: true,
  },
  {
    id: 'key',
    articleLabel: 'a key or keycard',
    claimRegex: /\b(keycard|key card|master key|override card)\b/i,
    inventoryRegex: /\b(keycard|key|override|pass)\b/i,
    usesAmmo: false,
    requireUseContext: true,
  },
  {
    id: 'radio',
    articleLabel: 'a radio',
    claimRegex: /\b(radio|walkie|comms rig)\b/i,
    inventoryRegex: /\b(radio|comms|walkie)\b/i,
    usesAmmo: false,
    requireUseContext: true,
  },
];

const GENERIC_NPC_TITLES = new Set([
  'brother',
  'sister',
  'father',
  'mother',
  'captain',
  'sergeant',
  'corporal',
  'lieutenant',
  'warden',
  'watchman',
  'guard',
  'doctor',
  'master',
  'mistress',
  'lord',
  'lady',
  'chief',
  'officer',
  'agent',
  'elder',
  'deacon',
]);

const RANGED_FIRE_VERBS =
  /\b(shoot|fire at|fire on|open fire|pull the trigger|snipe|gun down|blast)\b/i;

const ACQUISITION_OR_TARGET_CONTEXT =
  /\b(search for|look for|find|scavenge|grab|take|steal|pick up|loot|disarm|knock away|wrench away|watch|inspect|study|ask about|dodge|duck|avoid)\b/i;

const ENVIRONMENTAL_LIGHT_OR_ROPE_ACTION =
  /\b(kick|smash|shatter|douse|extinguish|knock over|cut|sever|unhook|break|kill)\b/i;

export function hasCarriedLightSource(
  inventory: string[],
  taggedInventory?: InventoryItem[]
): boolean {
  return hasActiveLightItem(inventory, taggedInventory);
}

export function findOwnedAmmoWeapon(
  inventory: string[],
  taggedInventory?: InventoryItem[]
): string | undefined {
  const tagged = findItemWithTag('RANGED', inventory, taggedInventory);
  if (tagged) return tagged.name;
  return inventory.find((item) =>
    /\b(pistol|revolver|handgun|sidearm|flintlock|flechette|rifle|carbine|shotgun|musket|crossbow|bow|gun|rpg|launcher)\b/i.test(
      item
    )
  );
}

function formatCarriedGearList(inventory: string[]): string {
  return inventory.length > 0 ? inventory.join(', ') : 'None (unarmed)';
}

function findMatchingRoomProp(regex: RegExp, loc: LocationNode): string | undefined {
  const candidates = [
    ...loc.droppedLoot.filter((d) => !d.collected).map((d) => d.title),
    ...loc.cover,
    ...loc.hazards,
    ...loc.clues.filter((c) => c.discovered).map((c) => c.title),
  ];
  return candidates.find((c) => regex.test(c));
}

function matchesNpcExplicitly(lowerInput: string, npc: LocationNpc): boolean {
  const fullName = npc.name.toLowerCase().trim();
  if (fullName.length >= 3 && lowerInput.includes(fullName)) return true;

  const parts = fullName.split(/\s+/).filter((p) => p.length >= 4 && !GENERIC_NPC_TITLES.has(p));
  return parts.some((part) => {
    const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(lowerInput);
  });
}

export interface PreActionRealityResult {
  valid: boolean;
  blockReason?: string;
  verifiedItemUsed?: string;
  usesAmmo: boolean;
  verifiedNpc?: LocationNpc;
  verifiedExit?: {
    loc: LocationNode;
    status: ExitStatus;
    requiresBreach: boolean;
  };
  hasLightSource: boolean;
}

/**
 * 4-Stage Pre-Action Reality Check Gate (Checks 1, 2 & 3 pre-validation).
 * Runs BEFORE any dice roll or turn mutation — blocks unowned gear, 0-ammo shots,
 * dead/absent NPCs, non-adjacent exits, and impossible moves with ZERO turn/heat cost.
 */
export function runPreActionRealityCheck(params: {
  rawInput: string;
  campaign: CampaignState;
  currentLoc: LocationNode;
  explicitTargetLocationId?: string;
}): PreActionRealityResult {
  const { rawInput, campaign, currentLoc, explicitTargetLocationId } = params;
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const hasLightSource = hasCarriedLightSource(campaign.inventory, campaign.taggedInventory);

  // --- CHECK 3A: IMPOSSIBLE PHYSICS / META COMMANDS ---
  for (const rule of IMPOSSIBLE_REALITY_RULES) {
    if (rule.re.test(trimmed)) {
      return {
        valid: false,
        blockReason: rule.reason,
        usesAmmo: false,
        hasLightSource,
      };
    }
  }

  // --- CHECK 1: INVENTORY, AMMO & GENRE GEAR CHECK ---
  const isAcquiringOrInspecting = ACQUISITION_OR_TARGET_CONTEXT.test(lower);
  const isEnvSabotage = ENVIRONMENTAL_LIGHT_OR_ROPE_ACTION.test(lower);
  const isFiringVerb = RANGED_FIRE_VERBS.test(lower);
  let verifiedItemUsed: string | undefined;
  let usesAmmo = false;

  for (const entry of GEAR_CATALOG) {
    if (!entry.claimRegex.test(lower)) continue;

    // Skip when player is smashing/kicking/cutting a room fixture (e.g. "kick the lantern")
    // unless they're also explicitly shooting it (handled below via isFiringVerb).
    if (entry.allowEnvironmentalTarget && isEnvSabotage && !/\b(my|with|using|light my|shine|throw my)\b/i.test(lower)) {
      continue;
    }

    // Skip when player is trying to steal, search for, find, watch, or dodge someone else's item
    if (isAcquiringOrInspecting && !/\b(my|with my|using my|fire my|shoot my|draw my|swing my)\b/i.test(lower)) {
      // Never exempt heavy ordnance like "shoot an RPG" or "throw a grenade"
      if (!entry.blockRoomPropFallback) {
        continue;
      }
    }

    if (
      entry.requireUseContext &&
      !/\b(use|swipe|unlock with|open with|call on|tune|activate|my)\b/i.test(lower)
    ) {
      continue;
    }

    const ownedMatch = campaign.inventory.find((item) => entry.inventoryRegex.test(item));
    const roomPropMatch = entry.blockRoomPropFallback
      ? undefined
      : findMatchingRoomProp(entry.inventoryRegex, currentLoc);

    if (ownedMatch) {
      verifiedItemUsed = ownedMatch;
      if (entry.usesAmmo) {
        usesAmmo = true;
        if (campaign.ammo <= 0) {
          return {
            valid: false,
            blockReason: `Out of ammo (0 left) — you cannot fire your ${ownedMatch}. Switch to a melee tool, scavenge rounds, or rephrase your move.`,
            usesAmmo: true,
            hasLightSource,
          };
        }
      }
      break;
    }

    if (entry.satisfiedBySupplies && campaign.supplies > 0) {
      verifiedItemUsed = 'Field Supplies';
      break;
    }

    if (entry.satisfiedBySupplies && campaign.supplies <= 0) {
      return {
        valid: false,
        blockReason:
          'OUT OF SUPPLIES (0 left) — You have no clean gauze or medkit charges left. Scavenge a room or loot fallen gear first.',
        usesAmmo: false,
        hasLightSource,
      };
    }

    if (roomPropMatch) {
      verifiedItemUsed = roomPropMatch;
      break;
    }

    // Player claimed an item they DO NOT possess (and it is not in the room)
    return {
      valid: false,
      blockReason: `You don't have ${entry.articleLabel}. Carried gear: ${formatCarriedGearList(
        campaign.inventory
      )}. Rephrase your move.`,
      usesAmmo: entry.usesAmmo,
      hasLightSource,
    };
  }

  // If the player used a ranged firing verb ("shoot the guard", "open fire") without naming a specific gun:
  if (isFiringVerb && !usesAmmo) {
    const ownedRanged = findOwnedAmmoWeapon(campaign.inventory, campaign.taggedInventory);
    if (!ownedRanged) {
      return {
        valid: false,
        blockReason: `You don't have a firearm or ranged weapon. Carried gear: ${formatCarriedGearList(
          campaign.inventory
        )}. Rephrase your move.`,
        usesAmmo: true,
        hasLightSource,
      };
    }
    if (campaign.ammo <= 0) {
      return {
        valid: false,
        blockReason: `Out of ammo (0 left) — you cannot fire your ${ownedRanged}. Switch to a melee tool, scavenge rounds, or rephrase your move.`,
        usesAmmo: true,
        hasLightSource,
      };
    }
    verifiedItemUsed = ownedRanged;
    usesAmmo = true;
  }

  // --- CHECK 2A: TARGET NPC PRESENCE & STATUS VERIFICATION ---
  let verifiedNpc: LocationNpc | undefined;
  const isCorpseInspect =
    /\b(search|loot|inspect|examine|check|strip|take|grab|body|corpse|pockets|remains)\b/i.test(
      lower
    );
  const isTalkingVerb = /\b(talk|speak|ask|bluff|bribe|threaten|persuade|convince|question|parley)\b/i.test(
    lower
  );

  // First check NPCs inside currentLoc
  const namedInCurrent = currentLoc.npcs.find((n) => matchesNpcExplicitly(lower, n));
  if (namedInCurrent) {
    if (namedInCurrent.status === 'DEAD' && !isCorpseInspect) {
      return {
        valid: false,
        blockReason: `${namedInCurrent.name} is already dead on the floor of ${currentLoc.name}. Search the body or rephrase your move.`,
        usesAmmo: false,
        hasLightSource,
      };
    }
    if (namedInCurrent.status === 'UNCONSCIOUS' && isTalkingVerb) {
      return {
        valid: false,
        blockReason: `${namedInCurrent.name} is unconscious and cannot answer. Rephrase your move.`,
        usesAmmo: false,
        hasLightSource,
      };
    }
    verifiedNpc = namedInCurrent;
  } else {
    // Check ALL other rooms to catch players addressing/attacking an NPC who fled or is elsewhere!
    const isAskingAboutSomeone =
      /\b(ask|where is|seen|know where|heard of|about)\b/i.test(lower) &&
      currentLoc.npcs.some((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE');

    if (!isAskingAboutSomeone) {
      for (const otherLoc of campaign.locations) {
        if (otherLoc.id === currentLoc.id) continue;
        const absentNpc = otherLoc.npcs.find((n) => matchesNpcExplicitly(lower, n));
        if (absentNpc) {
          const reason =
            absentNpc.status === 'FLED'
              ? `${absentNpc.name} isn't in ${currentLoc.name} — they fled toward ${otherLoc.name}.`
              : absentNpc.status === 'DEAD'
                ? `${absentNpc.name} is already dead back in ${otherLoc.name}.`
                : `${absentNpc.name} isn't in ${currentLoc.name} (last spotted in ${otherLoc.name}).`;
          return {
            valid: false,
            blockReason: reason,
            usesAmmo: false,
            hasLightSource,
          };
        }
      }
    }
  }

  // --- CHECK 2B: LOCATION & CONNECTED EXIT VERIFICATION ---
  let verifiedExit: PreActionRealityResult['verifiedExit'];
  const connectedLocs = currentLoc.connections
    .map((cid) => campaign.locations.find((l) => l.id === cid))
    .filter((l): l is LocationNode => Boolean(l));

  if (explicitTargetLocationId) {
    const dest = campaign.locations.find((l) => l.id === explicitTargetLocationId);
    if (dest && !currentLoc.connections.includes(dest.id) && dest.id !== currentLoc.id) {
      const exitsList = connectedLocs.map((l) => l.name).join(', ') || 'None';
      return {
        valid: false,
        blockReason: `You can't reach ${dest.name} directly from ${currentLoc.name}. Connected exits: ${exitsList}.`,
        usesAmmo: false,
        hasLightSource,
      };
    }
    if (dest && currentLoc.connections.includes(dest.id)) {
      const st = currentLoc.exitStatus[dest.id] ?? 'CLEAR';
      verifiedExit = {
        loc: dest,
        status: st,
        requiresBreach: st !== 'CLEAR',
      };
    }
  } else {
    const hasMoveContext =
      /\b(go|move|head|walk|run|sprint|slip|travel|enter|retreat|flee|exit|leave|return|back to|toward|into|to the|to)\b/i.test(
        lower
      );

    // Check connected neighbors first
    const matchedConnected = connectedLocs.find((n) => lower.includes(n.name.toLowerCase()));
    if (matchedConnected) {
      const st = currentLoc.exitStatus[matchedConnected.id] ?? 'CLEAR';
      verifiedExit = {
        loc: matchedConnected,
        status: st,
        requiresBreach: st !== 'CLEAR',
      };
    } else if (hasMoveContext) {
      // Check if player named a NON-connected room on the map
      const nonConnectedNamed = campaign.locations.find(
        (l) =>
          l.id !== currentLoc.id &&
          !currentLoc.connections.includes(l.id) &&
          lower.includes(l.name.toLowerCase())
      );
      if (nonConnectedNamed) {
        const exitsList = connectedLocs.map((l) => l.name).join(', ') || 'None';
        return {
          valid: false,
          blockReason: `You can't reach ${nonConnectedNamed.name} directly from ${currentLoc.name}. Connected exits: ${exitsList}.`,
          usesAmmo: false,
          hasLightSource,
        };
      }
    }
  }

  return {
    valid: true,
    verifiedItemUsed,
    usesAmmo,
    verifiedNpc,
    verifiedExit,
    hasLightSource,
  };
}

/**
 * Compiles a complete EngineDirective object from the verified Reality Gate checks,
 * exact skill/modifiers, room physics, allowed state deltas, and narrator marching orders.
 */
export function compileEngineDirective(params: {
  valid: boolean;
  blockReason?: string;
  actionType: ParsedIntentKind;
  verifiedItemUsed?: string;
  targetNpc?: LocationNpc;
  verifiedExit?: {
    loc: LocationNode;
    status: ExitStatus;
    requiresBreach: boolean;
  };
  skill: SkillKey;
  d100TargetChance: number;
  modifiers: ModifierChip[];
  currentLoc: LocationNode;
  playerCover: CoverPosture;
  hasLightSource: boolean;
  usesAmmo: boolean;
  usesSupplies: boolean;
  requiresRoll: boolean;
  isStunt: boolean;
  inventory: string[];
}): EngineDirective {
  const {
    valid,
    blockReason,
    actionType,
    verifiedItemUsed,
    targetNpc,
    verifiedExit,
    skill,
    d100TargetChance,
    modifiers,
    currentLoc,
    playerCover,
    hasLightSource,
    usesAmmo,
    usesSupplies,
    requiresRoll,
    isStunt,
    inventory,
  } = params;

  const allowedStateDeltas: string[] = [];
  if (!valid) {
    allowedStateDeltas.push('ZERO state changes (blocked pre-turn)');
  } else if (!requiresRoll) {
    if (actionType === 'move' && verifiedExit) {
      allowedStateDeltas.push(`Move to ${verifiedExit.loc.name}`);
    } else if (actionType === 'rob') {
      allowedStateDeltas.push('Collect dropped room loot');
    } else {
      allowedStateDeltas.push('No Vitality/Clock/Ammo cost (free action)');
    }
  } else {
    if (usesAmmo) allowedStateDeltas.push('-1 Ammo');
    if (usesSupplies) allowedStateDeltas.push('-1 Supply');
    if (verifiedExit) {
      allowedStateDeltas.push(
        verifiedExit.requiresBreach
          ? `Breach/bypass ${verifiedExit.status} exit to ${verifiedExit.loc.name}`
          : `Move to ${verifiedExit.loc.name}`
      );
    }
    if (targetNpc) {
      allowedStateDeltas.push(`Resolve interaction with ${targetNpc.name} (${targetNpc.role})`);
    }
    if (actionType === 'sabotage_lights') allowedStateDeltas.push('Room lighting -> Dark');
    allowedStateDeltas.push('Vitality / Wound / Cover / Noise / Clock per dice outcome');
  }

  const narratorInstructions: string[] = [];
  if (verifiedItemUsed) {
    narratorInstructions.push(`Only depict this verified gear/prop: ${verifiedItemUsed}.`);
  } else {
    narratorInstructions.push(
      `Player carried gear is strictly: ${formatCarriedGearList(inventory)} — never invent unowned weapons or tools.`
    );
  }
  if (targetNpc) {
    narratorInstructions.push(
      `Verified target in room: ${targetNpc.name} (${targetNpc.role}, status: ${targetNpc.status.toLowerCase()}).`
    );
  }
  if (verifiedExit) {
    narratorInstructions.push(
      `Exit toward ${verifiedExit.loc.name} is ${verifiedExit.status.toLowerCase()}.`
    );
  }
  if (currentLoc.lightingLevel === 'dark' && !hasLightSource) {
    narratorInstructions.push('Room is pitch black and player has no light source.');
  } else {
    narratorInstructions.push(
      `Room lighting is ${currentLoc.lighting}; primary hazard is ${currentLoc.hazards[0] ?? 'rough ground'}.`
    );
  }
  if (isStunt) {
    narratorInstructions.push('Stunt is loud and breaks stealth/cover even if landed.');
  }

  return {
    valid,
    blockReason,
    actionType,
    verifiedItemUsed,
    verifiedTarget: targetNpc
      ? {
          id: targetNpc.id,
          name: targetNpc.name,
          role: targetNpc.role,
          threatTag: targetNpc.threatTag,
          status: targetNpc.status,
          disposition: targetNpc.disposition,
        }
      : undefined,
    verifiedExit: verifiedExit
      ? {
          id: verifiedExit.loc.id,
          name: verifiedExit.loc.name,
          status: verifiedExit.status,
          requiresBreach: verifiedExit.requiresBreach,
        }
      : undefined,
    skill,
    d100TargetChance,
    modifiers,
    scenePhysics: {
      lighting: currentLoc.lighting,
      lightingLevel: currentLoc.lightingLevel,
      hasLightSource,
      cover: playerCover,
      noise: currentLoc.noise,
      distance: currentLoc.distance,
      hazard: currentLoc.hazards[0] ?? 'uneven footing',
    },
    allowedStateDeltas,
    narratorInstructions,
  };
}
