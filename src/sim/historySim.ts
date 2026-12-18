import { getWorldCartridge } from './cartridges';
import { getItemsForWorld, instantiateItemAsset } from './itemRegistry';
import { generateCombinatorialNpc } from './npcTemplates';
import { createSeededRng, type SeededRng, type WeightedItem } from './rng';
import type {
  AdvanceSimOptions,
  AffordanceTag,
  CustomWorldConfig,
  HistoryEvent,
  HistoryEventType,
  RumorPacket,
  SimActor,
  SimAsset,
  SimClock,
  SimFaction,
  SimNode,
  SimWorld,
  WorldCartridge,
} from './types';
import { compileCustomWorldBlueprint } from './worldBlueprints';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function buildEraClueName(
  kind: 'HEIST' | 'BRIBE' | 'MUTINY_PLOT' | 'BETRAYAL' | 'ASSASSINATION',
  subject: string,
  cartridge: WorldCartridge,
  scopeMode: SimWorld['scopeMode'],
  rng: SeededRng
): string {
  const pools = cartridge.eraPools ?? [];
  const isModernGroup =
    pools.includes('modern') || pools.includes('spy') || pools.includes('war');
  const isScifi =
    pools.includes('scifi') ||
    (pools.length === 0 && scopeMode === 'PRESSURE_COOKER');

  if (isModernGroup) {
    switch (kind) {
      case 'BRIBE':
        return `${rng.pick(['Encrypted Payout Drive', 'Burner Call Log'])} (${subject})`;
      case 'ASSASSINATION':
        return `${rng.pick(['Bloodied Burner Phone', 'Tampered Dashcam Chip'])} (${subject})`;
      case 'HEIST':
        return `${rng.pick(['Shredded Manifest', 'Tampered Dashcam Chip'])} (${subject})`;
      case 'MUTINY_PLOT':
        return `${rng.pick(['Leaked Wiretap Tape', 'Burner Call Log'])} (${subject})`;
      case 'BETRAYAL':
        return `${rng.pick(['Leaked Wiretap Tape', 'Encrypted Payout Drive'])} (${subject})`;
    }
  }

  if (isScifi) {
    switch (kind) {
      case 'BRIBE':
        return `Encrypted Payout Chit (${subject})`;
      case 'ASSASSINATION':
        return `Scorched ID Tag (${subject})`;
      case 'HEIST':
        return `Tampered Transfer Log (${subject})`;
      case 'MUTINY_PLOT':
        return `Mutiny Comms Slate (${subject})`;
      case 'BETRAYAL':
        return `Bloodstained Command Override (${subject})`;
    }
  }

  switch (kind) {
    case 'BRIBE':
      return `Wax-Sealed Bribe Receipt (${subject})`;
    case 'ASSASSINATION':
      return `Stained Blood-Token (${subject})`;
    case 'HEIST':
      return `Smudged Guild Tally (${subject})`;
    case 'MUTINY_PLOT':
      return `Coded Coup Dispatch (${subject})`;
    case 'BETRAYAL':
      return `Broken Signet (${subject})`;
  }
}

function deepCloneWorld(world: SimWorld): SimWorld {
  return {
    seed: world.seed,
    cartridgeId: world.cartridgeId,
    scopeMode: world.scopeMode,
    tick: world.tick,
    eraYearsElapsed: world.eraYearsElapsed,
    nodes: world.nodes.map((n) => ({
      ...n,
      connections: [...n.connections],
      tags: [...n.tags],
    })),
    factions: world.factions.map((f) => ({
      ...f,
      relations: { ...f.relations },
    })),
    actors: world.actors.map((a) => ({
      ...a,
      drives: { ...a.drives },
      tags: [...a.tags],
      secrets: [...(a.secrets ?? (a.secret ? [a.secret] : []))],
      grudges: { ...a.grudges },
      activePlan: [...a.activePlan],
      bribedByFactionIds: a.bribedByFactionIds ? [...a.bribedByFactionIds] : [],
      profile: a.profile ? { ...a.profile } : undefined,
    })),
    assets: world.assets.map((as) => ({
      ...as,
      tags: [...as.tags],
      trackerEffect: as.trackerEffect ? { ...as.trackerEffect } : undefined,
    })),
    clocks: world.clocks.map((c) => ({ ...c })),
    history: world.history.map((h) => ({
      ...h,
      actorIds: [...h.actorIds],
      factionIds: [...h.factionIds],
      witnessIds: [...h.witnessIds],
    })),
    rumors: world.rumors.map((r) => ({
      ...r,
      knownByActorIds: [...r.knownByActorIds],
    })),
  };
}

/**
 * Guarantees symmetric undirected edges, 100% reachability across all nodes,
 * and at least multiple loops (never a degenerate straight line).
 */
function ensureConnectedLoopGraph(nodes: SimNode[], rng: SeededRng): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // 1. Symmetrize & deduplicate declared template edges
  for (const node of nodes) {
    const valid = new Set<string>();
    for (const targetId of node.connections) {
      if (targetId !== node.id && byId.has(targetId)) {
        valid.add(targetId);
      }
    }
    node.connections = Array.from(valid);
  }
  for (const node of nodes) {
    for (const targetId of node.connections) {
      const peer = byId.get(targetId);
      if (peer && !peer.connections.includes(node.id)) {
        peer.connections.push(node.id);
      }
    }
  }

  // 2. Guarantee 100% BFS reachability from node[0]
  if (nodes.length > 1) {
    const getVisited = (): Set<string> => {
      const visited = new Set<string>([nodes[0].id]);
      const queue = [nodes[0].id];
      while (queue.length > 0) {
        const currId = queue.shift()!;
        const curr = byId.get(currId)!;
        for (const nextId of curr.connections) {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push(nextId);
          }
        }
      }
      return visited;
    };

    let visited = getVisited();
    while (visited.size < nodes.length) {
      const unreachable = nodes.find((n) => !visited.has(n.id))!;
      const reachableList = nodes.filter((n) => visited.has(n.id));
      const anchor = rng.pick(reachableList);
      anchor.connections.push(unreachable.id);
      unreachable.connections.push(anchor.id);
      visited = getVisited();
    }

    // 3. Ensure loops exist (edgeCount >= nodeCount + 2)
    const countEdges = () =>
      nodes.reduce((sum, n) => sum + n.connections.length, 0) / 2;
    let attempts = 0;
    while (countEdges() < nodes.length + 2 && attempts < 20) {
      attempts += 1;
      const a = rng.pick(nodes);
      const candidates = nodes.filter(
        (b) => b.id !== a.id && !a.connections.includes(b.id)
      );
      if (candidates.length === 0) break;
      const b = rng.pick(candidates);
      a.connections.push(b.id);
      b.connections.push(a.id);
    }
  }
}

function adjustRelation(
  factions: SimFaction[],
  factionAId: string,
  factionBId: string,
  delta: number
): void {
  if (factionAId === factionBId) return;
  const a = factions.find((f) => f.id === factionAId);
  const b = factions.find((f) => f.id === factionBId);
  if (a) {
    a.relations[factionBId] = clamp((a.relations[factionBId] ?? 0) + delta, -100, 100);
  }
  if (b) {
    b.relations[factionAId] = clamp((b.relations[factionAId] ?? 0) + delta, -100, 100);
  }
}

/**
 * Computes localized witnesses (actors in the same node) and rumor recipients
 * (strictly witnesses + actors in directly connected adjacent nodes, NEVER global).
 */
function collectLocalizedWitnessesAndRecipients(
  world: SimWorld,
  locationId: string,
  excludeActorIds: string[] = []
): { witnessIds: string[]; recipientIds: string[] } {
  const excluded = new Set(excludeActorIds);
  const node = world.nodes.find((n) => n.id === locationId);
  const adjacentSet = new Set(node?.connections ?? []);

  const witnessIds: string[] = [];
  const recipientSet = new Set<string>();

  for (const actor of world.actors) {
    if (!actor.alive || actor.status === 'DEAD') continue;
    if (actor.locationId === locationId) {
      if (!excluded.has(actor.id)) {
        witnessIds.push(actor.id);
      }
      recipientSet.add(actor.id);
    } else if (adjacentSet.has(actor.locationId)) {
      recipientSet.add(actor.id);
    }
  }

  return {
    witnessIds,
    recipientIds: Array.from(recipientSet),
  };
}

function addGrudge(actor: SimActor, targetActorId: string, amount: number): void {
  if (actor.id === targetActorId || !actor.alive) return;
  actor.grudges[targetActorId] = clamp((actor.grudges[targetActorId] ?? 0) + amount, 1, 100);
}

const CAPTIVE_WANT = 'escape detention and settle scores with their captors';

function recordActorSecret(actor: SimActor, text: string, isMajor: boolean): void {
  if (!actor.secrets) {
    actor.secrets = actor.secret ? [actor.secret] : [];
  }
  if (!actor.secrets.includes(text)) {
    actor.secrets.push(text);
  }
  // Major coup/bribe secrets remain headline even if a petty heist occurs later
  if (isMajor || actor.secret === null) {
    actor.secret = text;
  }
}

function getAffordanceBonus(
  cartridge: WorldCartridge,
  tags: AffordanceTag[],
  action: HistoryEventType
): number {
  let bonus = 0;
  for (const rule of cartridge.affordanceRules) {
    if (rule.actionBias === action && tags.includes(rule.tag)) {
      bonus += rule.weightBonus;
    }
  }
  return bonus;
}

function nextArtifactId(world: SimWorld, tick: number): string {
  return `art_${tick}_${world.assets.length + 1}`;
}

function nextEventId(world: SimWorld, tick: number): string {
  return `evt_${tick}_${world.history.length + 1}`;
}

function nextRumorId(world: SimWorld, tick: number): string {
  return `rum_${tick}_${world.rumors.length + 1}`;
}

function getDetentionNodeId(world: SimWorld, cartridge: WorldCartridge): string {
  if (world.nodes.some((n) => n.id === cartridge.detentionNodeId)) {
    return cartridge.detentionNodeId;
  }
  const sealed = world.nodes.find((n) => n.tags.includes('sealed'));
  return sealed?.id ?? world.nodes[0].id;
}

function isFactionOnShortageCooldown(
  world: SimWorld,
  factionId: string,
  tickNumber: number
): boolean {
  for (let i = world.history.length - 1; i >= 0; i -= 1) {
    const ev = world.history[i];
    if (tickNumber - ev.tick >= 4) break;
    if (ev.type === 'SHORTAGE' && ev.factionIds.includes(factionId)) {
      return true;
    }
  }
  return false;
}

function hasBribeFromFaction(actor: SimActor, sponsorFaction: SimFaction): boolean {
  if (actor.bribedByFactionIds?.includes(sponsorFaction.id)) return true;
  if (actor.secret && actor.secret.includes(sponsorFaction.name)) return true;
  if (actor.leverage && actor.leverage.includes(sponsorFaction.name)) return true;
  return false;
}

function canSpawnClue(
  world: SimWorld,
  locationId: string,
  priority: 'HIGH' | 'STANDARD',
  preSimMode: boolean
): boolean {
  const spawnedClues = world.assets.filter((a) => a.originEventId !== null);
  const cluesAtNode = spawnedClues.filter((a) => a.locationId === locationId).length;
  if (cluesAtNode >= 2) return false;
  if (preSimMode) {
    // Cap total pre-sim clues to 10-14 high-signal artifacts, reserving top slots for coups/assassinations/bribes
    if (priority === 'STANDARD') {
      return spawnedClues.length < 9;
    }
    return spawnedClues.length < 14;
  }
  return cluesAtNode < 2;
}

function moveActorWithAssets(world: SimWorld, actor: SimActor, destNodeId: string): void {
  actor.locationId = destNodeId;
  for (const asset of world.assets) {
    if (asset.ownerActorId === actor.id) {
      asset.locationId = destNodeId;
    }
  }
}

/**
 * Utility-AI action evaluator and mutator for a single deterministic simulation tick.
 * Every executed event mutates real state and leaves verifiable physical/social traces.
 */
function runSingleTick(
  world: SimWorld,
  cartridge: WorldCartridge,
  tickNumber: number,
  preSimMode: boolean,
  clockSpeed: 'SLOW' | 'NORMAL' | 'FAST' = 'NORMAL'
): void {
  const rng = createSeededRng(`${world.cartridgeId}::${world.seed}::tick::${tickNumber}`);
  const detentionNodeId = getDetentionNodeId(world, cartridge);

  // Enforce Captive & Dead Lock invariants: captives stay in detention, dead/captive clear active plans
  for (const actor of world.actors) {
    if (!actor.alive || actor.status === 'DEAD') {
      actor.alive = false;
      actor.status = 'DEAD';
      actor.activePlan = [];
    } else if (actor.status === 'CAPTIVE') {
      actor.locationId = detentionNodeId;
      actor.want = CAPTIVE_WANT;
      actor.activePlan = [];
    }
  }

  const livingFreeActors = world.actors.filter((a) => a.alive && a.status === 'FREE');
  if (livingFreeActors.length === 0) return;

  // Ambient movement: 2-3 living FREE actors shift one step along connected edges
  const movers = rng.shuffle(livingFreeActors).slice(0, Math.min(3, livingFreeActors.length));
  for (const mover of movers) {
    const currNode = world.nodes.find((n) => n.id === mover.locationId);
    if (!currNode || currNode.connections.length === 0) continue;
    const isLeader = world.factions.some((f) => f.leaderId === mover.id);
    if (isLeader && rng.chance(0.55)) continue;
    const nextNodeId = rng.pick(currNode.connections);
    moveActorWithAssets(world, mover, nextNodeId);
  }

  type ActionCandidate = {
    kind:
      | 'CLAIM_TURF'
      | 'HEIST'
      | 'BRIBE'
      | 'MUTINY_STEP'
      | 'ASSASSINATION'
      | 'SHORTAGE_OR_ALLIANCE';
    weight: number;
  };

  const activeMutineer = livingFreeActors.find((a) => {
    if (a.activePlan.length === 0 || a.factionId === null) return false;
    const fac = world.factions.find((f) => f.id === a.factionId);
    const leader = fac?.leaderId ? world.actors.find((x) => x.id === fac.leaderId) : undefined;
    return Boolean(leader && leader.alive && leader.id !== a.id);
  });

  const ambitiousLieutenant = livingFreeActors.find((a) => {
    if (!a.factionId || a.activePlan.length > 0) return false;
    const fac = world.factions.find((f) => f.id === a.factionId);
    if (!fac || !fac.leaderId || fac.leaderId === a.id) return false;
    const leader = world.actors.find((x) => x.id === fac.leaderId);
    if (!leader || !leader.alive) return false;
    return a.drives.ambition >= 62 && a.drives.loyalty <= 68;
  });

  // Eligible bribe pairs (target cannot already have secret/leverage from the same sponsor faction)
  const bribePairs: Array<{ target: SimActor; sponsorFaction: SimFaction }> = [];
  for (const target of livingFreeActors) {
    if (!target.factionId) continue;
    if (!(target.tags.includes('corruptible') || target.drives.greed >= 58 || target.drives.loyalty <= 50)) {
      continue;
    }
    for (const fac of world.factions) {
      if (fac.id === target.factionId || fac.resources < 25) continue;
      if (!livingFreeActors.some((a) => a.factionId === fac.id)) continue;
      if (hasBribeFromFaction(target, fac)) continue;
      bribePairs.push({ target, sponsorFaction: fac });
    }
  }

  // Stealable non-clue assets that are NOT on their 6-tick anti-hot-potato cooldown
  const stealableAssetsGlobal = world.assets.filter(
    (as) =>
      as.originEventId === null &&
      (as.lastStolenTick == null || tickNumber - as.lastStolenTick >= 6)
  );

  // Active factions that have at least one FREE living operative
  const activeFactions = world.factions.filter((f) =>
    livingFreeActors.some((a) => a.factionId === f.id)
  );
  const lowResourceFactions = activeFactions.filter((f) => f.resources < 52);
  const shortageEligibleFactions = activeFactions.filter(
    (f) => !isFactionOnShortageCooldown(world, f.id, tickNumber)
  );

  const hasHostileRivalry = world.factions.some((f) =>
    Object.values(f.relations).some((rel) => rel <= -25)
  );

  const nodeTagBag = world.nodes.flatMap((n) => n.tags);

  const candidates: WeightedItem<ActionCandidate['kind']>[] = [
    {
      item: 'CLAIM_TURF',
      weight:
        activeFactions.length > 0
          ? 24 +
            (lowResourceFactions.length > 0 ? 14 : 6) +
            Math.min(14, getAffordanceBonus(cartridge, nodeTagBag, 'CLAIM_TURF'))
          : 0,
    },
    {
      item: 'HEIST',
      weight:
        stealableAssetsGlobal.length > 0
          ? 20 +
            (lowResourceFactions.length > 0 ? 12 : 4) +
            Math.min(16, getAffordanceBonus(cartridge, nodeTagBag, 'HEIST'))
          : 0,
    },
    {
      item: 'BRIBE',
      weight:
        bribePairs.length > 0
          ? 22 + Math.min(18, getAffordanceBonus(cartridge, nodeTagBag, 'BRIBE'))
          : 0,
    },
    {
      item: 'MUTINY_STEP',
      weight: activeMutineer
        ? 40
        : ambitiousLieutenant
          ? 20 + Math.min(14, getAffordanceBonus(cartridge, nodeTagBag, 'MUTINY_PLOT'))
          : 0,
    },
    {
      item: 'ASSASSINATION',
      weight:
        hasHostileRivalry && livingFreeActors.length >= 8
          ? 17 + Math.min(12, getAffordanceBonus(cartridge, nodeTagBag, 'ASSASSINATION'))
          : 0,
    },
    {
      item: 'SHORTAGE_OR_ALLIANCE',
      weight:
        shortageEligibleFactions.length > 0
          ? 12 + Math.min(10, getAffordanceBonus(cartridge, nodeTagBag, 'SHORTAGE'))
          : 4,
    },
  ];

  const chosen = rng.weightedPick(candidates);

  // Helper: execute turf claim / supply-hub seizure
  const runClaimOrSeizure = (preferredAggressor?: SimFaction): boolean => {
    const pool = activeFactions.length > 0 ? activeFactions : [];
    if (pool.length === 0) return false;
    const aggressor =
      preferredAggressor ??
      rng.weightedPick(
        pool.map((f) => ({
          item: f,
          // Low-resource factions prioritize seizing supply hubs to recover!
          weight: Math.max(6, (f.resources < 52 ? 42 : f.resources * 0.6) + f.influence * 0.4),
        }))
      );
    const ownedIds = new Set(
      world.nodes
        .filter((n) => n.controllerFactionId === aggressor.id)
        .map((n) => n.id)
    );

    const frontierNodes = world.nodes.filter((n) => {
      if (n.controllerFactionId === aggressor.id) return false;
      if (ownedIds.size === 0) return true;
      return n.connections.some((cid) => ownedIds.has(cid));
    });
    if (frontierNodes.length === 0) return false;

    const needsResources = aggressor.resources < 52;
    const targetNode = rng.weightedPick(
      frontierNodes.map((n) => ({
        item: n,
        weight: Math.max(
          5,
          105 -
            n.security +
            n.wealth * (needsResources ? 0.9 : 0.4) +
            (needsResources && n.tags.includes('supply_hub') ? 45 : 0)
        ),
      }))
    );

    const prevOwnerId = targetNode.controllerFactionId;
    const prevOwner = prevOwnerId
      ? world.factions.find((f) => f.id === prevOwnerId)
      : null;

    const factionActors = livingFreeActors.filter((a) => a.factionId === aggressor.id);
    if (factionActors.length === 0) return false;
    const pointActor = rng.pick(factionActors);
    moveActorWithAssets(world, pointActor, targetNode.id);

    targetNode.controllerFactionId = aggressor.id;
    targetNode.security = clamp(targetNode.security + rng.int(4, 12), 15, 95);

    const isSupplyRaid = targetNode.tags.includes('supply_hub') || targetNode.wealth >= 68;
    const resourceGain = isSupplyRaid ? rng.int(14, 22) : Math.round(targetNode.wealth * 0.12) - 4;
    aggressor.resources = clamp(aggressor.resources + resourceGain, 10, 120);
    aggressor.heat = clamp(aggressor.heat + 6, 0, 100);

    const factionIds = [aggressor.id];
    if (prevOwner) {
      factionIds.push(prevOwner.id);
      adjustRelation(world.factions, aggressor.id, prevOwner.id, -16);
      prevOwner.influence = clamp(prevOwner.influence - 5, 5, 100);
    }
    aggressor.influence = clamp(aggressor.influence + 5, 5, 100);

    const eventId = nextEventId(world, tickNumber);
    const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
      world,
      targetNode.id,
      [pointActor.id]
    );
    const eventType: HistoryEventType = prevOwner ? 'SEIZURE' : 'CLAIM_TURF';
    const recoverySuffix =
      needsResources && isSupplyRaid
        ? `, replenishing ${aggressor.name}'s stockpiles`
        : `, tightening control over the ${targetNode.zone}`;
    const summary = prevOwner
      ? `${pointActor.name} led ${aggressor.name} in seizing ${targetNode.name} from ${prevOwner.name}${recoverySuffix}.`
      : `${pointActor.name} claimed uncontested control of ${targetNode.name} for ${aggressor.name}${needsResources && isSupplyRaid ? ' to restock depleted supplies' : ''}.`;

    world.history.push({
      id: eventId,
      tick: tickNumber,
      type: eventType,
      summary,
      actorIds: [pointActor.id],
      factionIds,
      locationId: targetNode.id,
      spawnedArtifactId: null,
      witnessIds,
    });

    if (recipientIds.length > 0) {
      world.rumors.push({
        id: nextRumorId(world, tickNumber),
        eventId,
        text: prevOwner
          ? `Word around ${targetNode.name}: ${aggressor.name} pushed ${prevOwner.name} out of the sector.`
          : `Locals near ${targetNode.name} spotted ${aggressor.name} posting armed lookouts.`,
        knownByActorIds: recipientIds,
        trueFact: true,
      });
    }
    return true;
  };

  // --- ACTION 1: CLAIM / SEIZE TURF ---
  if (chosen === 'CLAIM_TURF') {
    if (runClaimOrSeizure()) return;
  }

  // --- ACTION 2: EMBEZZLE / HEIST / ROBBERY ASSET + BUDGETED CLUE ARTIFACT ---
  if (chosen === 'HEIST' && stealableAssetsGlobal.length > 0) {
    const greedyPool = livingFreeActors.map((a) => {
      const fac = world.factions.find((f) => f.id === a.factionId);
      const desperateBonus = fac && fac.resources < 52 ? 28 : 0;
      return {
        item: a,
        weight: Math.max(4, a.drives.greed + (a.tags.includes('black_market') ? 25 : 0) + desperateBonus),
      };
    });
    const thief = rng.weightedPick(greedyPool);
    const stealableForThief = stealableAssetsGlobal.filter((as) => as.ownerActorId !== thief.id);
    if (stealableForThief.length > 0) {
      const targetAsset = rng.weightedPick(
        stealableForThief.map((as) => {
          const assetNode = world.nodes.find((n) => n.id === as.locationId);
          const hubBonus = assetNode?.tags.includes('supply_hub') ? 20 : 0;
          return { item: as, weight: Math.max(10, as.value + hubBonus) };
        })
      );

      const originNode = world.nodes.find((n) => n.id === targetAsset.locationId) ?? world.nodes[0];
      const prevOwner = targetAsset.ownerActorId
        ? world.actors.find((a) => a.id === targetAsset.ownerActorId)
        : null;
      const victimPresent = Boolean(
        prevOwner && prevOwner.alive && prevOwner.status !== 'DEAD' && prevOwner.locationId === originNode.id
      );

      const stashCandidates = world.nodes.filter(
        (n) =>
          n.id !== originNode.id &&
          (n.tags.includes('dark') ||
            n.tags.includes('black_market') ||
            n.controllerFactionId === thief.factionId)
      );
      const destNode =
        stashCandidates.length > 0 ? rng.pick(stashCandidates) : rng.pick(world.nodes);

      targetAsset.ownerActorId = thief.id;
      targetAsset.lastStolenTick = tickNumber;
      moveActorWithAssets(world, thief, destNode.id);
      targetAsset.locationId = destNode.id;

      // Supply-recovery boost if thief's faction is running low on resources
      if (thief.factionId) {
        const thiefFac = world.factions.find((f) => f.id === thief.factionId);
        if (thiefFac) {
          const recover = thiefFac.resources < 52 ? rng.int(14, 20) : rng.int(4, 9);
          thiefFac.resources = clamp(thiefFac.resources + recover, 10, 120);
          if (victimPresent) {
            thiefFac.heat = clamp(thiefFac.heat + 6, 0, 100);
          }
        }
      }

      recordActorSecret(
        thief,
        victimPresent
          ? `Robbed ${prevOwner!.name} of ${targetAsset.name} in ${originNode.name} and bolted toward ${destNode.name}.`
          : `Skimmed ${targetAsset.name} out of ${originNode.name} and stashed it near ${destNode.name}.`,
        false
      );

      const eventId = nextEventId(world, tickNumber);
      let spawnedClueId: string | null = null;
      let clueName: string | null = null;

      if (
        targetAsset.value >= 65 &&
        canSpawnClue(world, originNode.id, 'STANDARD', preSimMode)
      ) {
        spawnedClueId = nextArtifactId(world, tickNumber);
        clueName = buildEraClueName(
          'HEIST',
          targetAsset.name,
          cartridge,
          world.scopeMode,
          rng
        );
        const clueAsset: SimAsset = {
          id: spawnedClueId,
          name: clueName,
          kind: 'LEDGER',
          value: 35,
          ownerActorId: null,
          locationId: originNode.id,
          tags: ['leverage', 'corruptible'],
          originEventId: eventId,
          subjectActorId: thief.id,
        };
        world.assets.push(clueAsset);
      }

      if (prevOwner && prevOwner.alive) {
        addGrudge(prevOwner, thief.id, victimPresent ? 58 : 42);
      }

      const actorIds = [thief.id, ...(prevOwner ? [prevOwner.id] : [])];
      const factionIds = Array.from(
        new Set([thief.factionId, prevOwner?.factionId].filter(Boolean) as string[])
      );
      if (thief.factionId && prevOwner?.factionId && thief.factionId !== prevOwner.factionId) {
        adjustRelation(world.factions, thief.factionId, prevOwner.factionId, victimPresent ? -18 : -12);
      }

      const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
        world,
        originNode.id,
        [thief.id]
      );

      const clueClause = clueName ? `, leaving ${clueName} behind` : '';
      const summary = victimPresent
        ? `${thief.name} confronted and robbed ${prevOwner!.name} of ${targetAsset.name} in ${originNode.name} before fleeing to ${destNode.name}${clueClause}.`
        : prevOwner
          ? `${thief.name} lifted ${targetAsset.name} belonging to ${prevOwner.name} from ${originNode.name} and hid it in ${destNode.name}${clueClause}.`
          : `${thief.name} spirited ${targetAsset.name} out of ${originNode.name} toward ${destNode.name}${clueClause}.`;

      world.history.push({
        id: eventId,
        tick: tickNumber,
        type: 'HEIST',
        summary,
        actorIds,
        factionIds,
        locationId: originNode.id,
        spawnedArtifactId: spawnedClueId,
        witnessIds,
      });

      if (recipientIds.length > 0) {
        world.rumors.push({
          id: nextRumorId(world, tickNumber),
          eventId,
          text: victimPresent
            ? `Scuffle in ${originNode.name}: ${thief.name} openly robbed ${prevOwner!.name} of ${targetAsset.name} and fled toward ${destNode.zone}.`
            : `Someone broke seals in ${originNode.name}—${targetAsset.name} is missing and fingers point toward ${destNode.zone}.`,
          knownByActorIds: recipientIds,
          trueFact: true,
        });
      }
      return;
    }
  }

  // --- ACTION 3: BRIBE / FLIP LOYALTY (NO REPEAT BRIBES FROM SAME FACTION) ---
  if (chosen === 'BRIBE' && bribePairs.length > 0) {
    const pickedPair = rng.weightedPick(
      bribePairs.map((pair) => ({
        item: pair,
        weight: Math.max(5, pair.target.drives.greed + (100 - pair.target.drives.loyalty)),
      }))
    );
    const { target, sponsorFaction } = pickedPair;
    const sponsorActors = livingFreeActors.filter((a) => a.factionId === sponsorFaction.id);
    if (sponsorActors.length > 0) {
      const briber = rng.pick(sponsorActors);
      const meetNode =
        world.nodes.find((n) => n.id === target.locationId) ?? world.nodes[0];

      sponsorFaction.resources = clamp(sponsorFaction.resources - 8, 5, 120);
      target.drives.loyalty = clamp(target.drives.loyalty - rng.int(16, 28), 0, 100);
      recordActorSecret(
        target,
        `Took quiet payout from ${briber.name} (${sponsorFaction.name}) in ${meetNode.name} to leak security schedules.`,
        true
      );
      target.leverage = `Signed cipher receipt held by ${briber.name} proving collusion with ${sponsorFaction.name}.`;
      target.bribedByFactionIds = Array.from(
        new Set([...(target.bribedByFactionIds ?? []), sponsorFaction.id])
      );
      if (!target.tags.includes('corruptible')) {
        target.tags.push('corruptible');
      }

      const eventId = nextEventId(world, tickNumber);
      let receiptId: string | null = null;
      let receiptName: string | null = null;

      if (canSpawnClue(world, meetNode.id, 'HIGH', preSimMode)) {
        receiptId = nextArtifactId(world, tickNumber);
        receiptName = buildEraClueName(
          'BRIBE',
          target.name,
          cartridge,
          world.scopeMode,
          rng
        );

        world.assets.push({
          id: receiptId,
          name: receiptName,
          kind: 'INTEL',
          value: 45,
          ownerActorId: null,
          locationId: meetNode.id,
          tags: ['leverage', 'corruptible'],
          originEventId: eventId,
          subjectActorId: target.id,
        });
      }

      const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
        world,
        meetNode.id,
        [briber.id, target.id]
      );

      const targetFactionName =
        world.factions.find((f) => f.id === target.factionId)?.name ?? 'unaffiliated circles';

      world.history.push({
        id: eventId,
        tick: tickNumber,
        type: 'BRIBE',
        summary: receiptName
          ? `${briber.name} bribed ${target.name} (${targetFactionName}) inside ${meetNode.name}, securing blackmail leverage and creating ${receiptName}.`
          : `${briber.name} bribed ${target.name} (${targetFactionName}) inside ${meetNode.name}, securing quiet leverage over their patrol schedules.`,
        actorIds: [briber.id, target.id],
        factionIds: Array.from(
          new Set([sponsorFaction.id, target.factionId].filter(Boolean) as string[])
        ),
        locationId: meetNode.id,
        spawnedArtifactId: receiptId,
        witnessIds,
      });

      if (recipientIds.length > 0) {
        world.rumors.push({
          id: nextRumorId(world, tickNumber),
          eventId,
          text: `Whispers near ${meetNode.name} say ${target.name} was seen trading coded chits with ${sponsorFaction.name}.`,
          knownByActorIds: recipientIds,
          trueFact: true,
        });
      }
      return;
    }
  }

  // --- ACTION 4: MUTINY / 3-STEP COUP PLOT (NEVER PLOT IN LEADER'S ROOM) ---
  if (chosen === 'MUTINY_STEP' && (activeMutineer || ambitiousLieutenant)) {
    const plotter = activeMutineer ?? ambitiousLieutenant!;
    const faction = world.factions.find((f) => f.id === plotter.factionId);
    const leader = faction?.leaderId
      ? world.actors.find((a) => a.id === faction.leaderId)
      : undefined;

    if (faction && leader && leader.id !== plotter.id && leader.alive) {
      let loc = world.nodes.find((n) => n.id === plotter.locationId) ?? world.nodes[0];
      let forceImmediateCoup = false;

      // Bugfix #5: Never run clandestine MUTINY_PLOT inside the target leader's room
      if (plotter.locationId === leader.locationId && plotter.activePlan.length !== 1) {
        const safeAdjacentIds = loc.connections.filter((cid) => cid !== leader.locationId);
        if (safeAdjacentIds.length > 0) {
          const movedToId = rng.pick(safeAdjacentIds);
          moveActorWithAssets(world, plotter, movedToId);
          loc = world.nodes.find((n) => n.id === movedToId) ?? loc;
        } else {
          forceImmediateCoup = true;
        }
      }

      const eventId = nextEventId(world, tickNumber);

      // Step 1: Initialize 3-step mutiny plan (away from target leader)
      if (!forceImmediateCoup && plotter.activePlan.length === 0) {
        plotter.activePlan = [
          `Recruit disillusioned insiders inside ${loc.name}`,
          `Isolate ${leader.name}'s guard detail and siphon faction keys`,
          `Depose ${leader.name} and claim leadership of ${faction.name}`,
        ];
        recordActorSecret(
          plotter,
          `Secretly organizing a 3-stage coup against ${leader.name} inside ${faction.name}.`,
          true
        );
        plotter.leverage = `List of co-conspirators plotted against ${leader.name}.`;

        const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
          world,
          loc.id,
          [plotter.id, leader.id]
        );

        world.history.push({
          id: eventId,
          tick: tickNumber,
          type: 'MUTINY_PLOT',
          summary: `${plotter.name} slipped into ${loc.name} and began quietly plotting a coup against ${leader.name} (${faction.name}).`,
          actorIds: [plotter.id, leader.id],
          factionIds: [faction.id],
          locationId: loc.id,
          spawnedArtifactId: null,
          witnessIds,
        });

        if (recipientIds.length > 0) {
          world.rumors.push({
            id: nextRumorId(world, tickNumber),
            eventId,
            text: `Low voices in ${loc.name} hint that ${plotter.name} is sounding out loyalists against ${leader.name}.`,
            knownByActorIds: recipientIds,
            trueFact: true,
          });
        }
        return;
      }

      // Step 2: Advance middle step and leave high-signal conspiracy cipher
      if (!forceImmediateCoup && plotter.activePlan.length > 1) {
        const completedStep = plotter.activePlan.shift()!;
        let cipherId: string | null = null;
        let cipherName: string | null = null;

        if (canSpawnClue(world, loc.id, 'HIGH', preSimMode)) {
          cipherId = nextArtifactId(world, tickNumber);
          cipherName = buildEraClueName(
            'MUTINY_PLOT',
            plotter.name,
            cartridge,
            world.scopeMode,
            rng
          );

          world.assets.push({
            id: cipherId,
            name: cipherName,
            kind: 'INTEL',
            value: 58,
            ownerActorId: null,
            locationId: loc.id,
            tags: ['leverage', 'corruptible'],
            originEventId: eventId,
            subjectActorId: plotter.id,
          });
        }

        const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
          world,
          loc.id,
          [plotter.id, leader.id]
        );

        world.history.push({
          id: eventId,
          tick: tickNumber,
          type: 'MUTINY_PLOT',
          summary: cipherName
            ? `${plotter.name} advanced their plot against ${leader.name} (${completedStep}), leaving ${cipherName} hidden in ${loc.name}.`
            : `${plotter.name} advanced their plot against ${leader.name} (${completedStep}) from ${loc.name}.`,
          actorIds: [plotter.id, leader.id],
          factionIds: [faction.id],
          locationId: loc.id,
          spawnedArtifactId: cipherId,
          witnessIds,
        });

        if (recipientIds.length > 0) {
          world.rumors.push({
            id: nextRumorId(world, tickNumber),
            eventId,
            text: `Someone spotted coded coup instructions passing hands near ${loc.name}.`,
            knownByActorIds: recipientIds,
            trueFact: true,
          });
        }
        return;
      }

      // Step 3: Execute the coup (BETRAYAL!)
      plotter.activePlan = [];
      const coupNode = world.nodes.find((n) => n.id === leader.locationId) ?? loc;
      moveActorWithAssets(world, plotter, coupNode.id);

      const lethalCoup = rng.chance(0.55);
      if (lethalCoup) {
        leader.alive = false;
        leader.status = 'DEAD';
        leader.activePlan = [];
      } else {
        leader.status = 'CAPTIVE';
        leader.locationId = detentionNodeId;
        leader.want = CAPTIVE_WANT;
        leader.activePlan = [];
      }

      // Transfer leader's assets to the new faction leader
      for (const as of world.assets) {
        if (as.ownerActorId === leader.id) {
          as.ownerActorId = plotter.id;
          as.locationId = plotter.locationId;
        }
      }

      faction.leaderId = plotter.id;
      faction.heat = clamp(faction.heat + 15, 0, 100);
      if (!plotter.tags.includes('high_status')) plotter.tags.push('high_status');
      recordActorSecret(
        plotter,
        `Overthrew ${leader.name} to seize command of ${faction.name}.`,
        true
      );

      for (const peer of world.actors) {
        if (
          peer.alive &&
          peer.id !== plotter.id &&
          peer.factionId === faction.id &&
          peer.drives.loyalty >= 55
        ) {
          addGrudge(peer, plotter.id, 65);
        }
      }
      if (leader.alive) {
        addGrudge(leader, plotter.id, 95);
      }

      let proofId: string | null = null;
      let proofName: string | null = null;
      if (canSpawnClue(world, coupNode.id, 'HIGH', preSimMode)) {
        proofId = nextArtifactId(world, tickNumber);
        proofName = buildEraClueName(
          'BETRAYAL',
          leader.name,
          cartridge,
          world.scopeMode,
          rng
        );
        world.assets.push({
          id: proofId,
          name: proofName,
          kind: 'INTEL',
          value: 70,
          ownerActorId: null,
          locationId: coupNode.id,
          tags: ['leverage', 'high_status'],
          originEventId: eventId,
          subjectActorId: plotter.id,
        });
      }

      const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
        world,
        coupNode.id,
        [plotter.id]
      );

      const detentionName =
        world.nodes.find((n) => n.id === detentionNodeId)?.name ?? 'detention';
      world.history.push({
        id: eventId,
        tick: tickNumber,
        type: 'BETRAYAL',
        summary: lethalCoup
          ? `COUP: ${plotter.name} betrayed and killed ${leader.name} in ${coupNode.name}, seizing control of ${faction.name}${proofName ? ` and leaving ${proofName}` : ''}.`
          : `COUP: ${plotter.name} betrayed and locked ${leader.name} inside ${detentionName}, taking command of ${faction.name}${proofName ? ` (left ${proofName})` : ''}.`,
        actorIds: [plotter.id, leader.id],
        factionIds: [faction.id],
        locationId: coupNode.id,
        spawnedArtifactId: proofId,
        witnessIds,
      });

      if (recipientIds.length > 0) {
        world.rumors.push({
          id: nextRumorId(world, tickNumber),
          eventId,
          text: `Shockwave near ${coupNode.name}: ${plotter.name} toppled ${leader.name} and now commands ${faction.name}.`,
          knownByActorIds: recipientIds,
          trueFact: true,
        });
      }
      return;
    }
  }

  // --- ACTION 5: ASSASSINATION OR CAPTURE OF A RIVAL ---
  if (chosen === 'ASSASSINATION') {
    const potentialKillers = livingFreeActors.filter(
      (a) =>
        a.factionId !== null &&
        (a.tags.includes('lethal') ||
          a.drives.ambition >= 55 ||
          Object.keys(a.grudges).length > 0)
    );
    const killer =
      potentialKillers.length > 0 ? rng.pick(potentialKillers) : rng.pick(livingFreeActors);
    const killerFaction = world.factions.find((f) => f.id === killer.factionId);

    const rivalTargets = livingFreeActors.filter((v) => {
      if (v.id === killer.id) return false;
      if (killer.grudges[v.id] && killer.grudges[v.id] >= 40) return true;
      if (!killerFaction || !v.factionId || v.factionId === killerFaction.id) return false;
      return (killerFaction.relations[v.factionId] ?? 0) <= -20;
    });

    if (rivalTargets.length > 0) {
      const victim = rng.pick(rivalTargets);
      const strikeNode =
        world.nodes.find((n) => n.id === victim.locationId) ?? world.nodes[0];
      moveActorWithAssets(world, killer, strikeNode.id);

      const isLethal =
        strikeNode.tags.includes('ventable') ||
        strikeNode.tags.includes('lethal') ||
        rng.chance(0.65);

      if (isLethal) {
        victim.alive = false;
        victim.status = 'DEAD';
        victim.activePlan = [];
      } else {
        victim.status = 'CAPTIVE';
        victim.locationId = detentionNodeId;
        victim.want = CAPTIVE_WANT;
        victim.activePlan = [];
      }

      // If victim was a faction leader, promote a living FREE successor
      if (victim.factionId) {
        const vicFac = world.factions.find((f) => f.id === victim.factionId);
        if (vicFac && vicFac.leaderId === victim.id) {
          const successor = world.actors.find(
            (a) => a.alive && a.status === 'FREE' && a.factionId === vicFac.id
          );
          vicFac.leaderId = successor?.id ?? null;
        }
      }

      // Transfer victim's assets
      for (const as of world.assets) {
        if (as.ownerActorId === victim.id) {
          as.ownerActorId = killer.id;
          as.locationId = killer.locationId;
        }
      }

      for (const ally of world.actors) {
        if (
          ally.alive &&
          ally.id !== killer.id &&
          victim.factionId &&
          ally.factionId === victim.factionId
        ) {
          addGrudge(ally, killer.id, rng.int(48, 76));
        }
      }
      if (victim.alive) {
        addGrudge(victim, killer.id, 85);
      }

      if (killer.factionId && victim.factionId) {
        adjustRelation(world.factions, killer.factionId, victim.factionId, -22);
      }

      const eventId = nextEventId(world, tickNumber);
      let evidenceId: string | null = null;
      let evidenceName: string | null = null;

      if (canSpawnClue(world, strikeNode.id, 'HIGH', preSimMode)) {
        evidenceId = nextArtifactId(world, tickNumber);
        evidenceName = buildEraClueName(
          'ASSASSINATION',
          victim.name,
          cartridge,
          world.scopeMode,
          rng
        );

        world.assets.push({
          id: evidenceId,
          name: evidenceName,
          kind: 'INTEL',
          value: 52,
          ownerActorId: null,
          locationId: strikeNode.id,
          tags: ['lethal', 'leverage'],
          originEventId: eventId,
          subjectActorId: killer.id,
        });
      }

      const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
        world,
        strikeNode.id,
        [killer.id]
      );

      const detentionName =
        world.nodes.find((n) => n.id === detentionNodeId)?.name ?? 'detention';
      world.history.push({
        id: eventId,
        tick: tickNumber,
        type: 'ASSASSINATION',
        summary: isLethal
          ? `${killer.name} ambushed and killed ${victim.name} in ${strikeNode.name}, claiming their gear${evidenceName ? ` and leaving ${evidenceName} behind` : ''}.`
          : `${killer.name} ambushed and captured ${victim.name} in ${strikeNode.name}, stripping their gear and locking them in ${detentionName}.`,
        actorIds: [killer.id, victim.id],
        factionIds: Array.from(
          new Set([killer.factionId, victim.factionId].filter(Boolean) as string[])
        ),
        locationId: strikeNode.id,
        spawnedArtifactId: evidenceId,
        witnessIds,
      });

      if (recipientIds.length > 0) {
        world.rumors.push({
          id: nextRumorId(world, tickNumber),
          eventId,
          text: isLethal
            ? `Blood on the floor of ${strikeNode.name}: ${victim.name} was cut down—locals suspect ${killer.name}.`
            : `Witnesses near ${strikeNode.name} saw ${victim.name} dragged off toward ${detentionName}.`,
          knownByActorIds: recipientIds,
          trueFact: true,
        });
      }
      return;
    }
  }

  // --- ACTION 6: TACTICAL ALLIANCE, RECOVERY RAID, OR COOLDOWN-GATED SHORTAGE ---
  const factionPool = activeFactions.length > 0 ? activeFactions : world.factions;
  const factionA =
    shortageEligibleFactions.length > 0
      ? rng.pick(shortageEligibleFactions)
      : rng.pick(factionPool);

  const potentialAlly = activeFactions.find(
    (f) =>
      f.id !== factionA.id &&
      (factionA.relations[f.id] ?? 0) >= -15 &&
      (factionA.relations[f.id] ?? 0) < 60
  );

  if (potentialAlly && (isFactionOnShortageCooldown(world, factionA.id, tickNumber) || rng.chance(0.42))) {
    adjustRelation(world.factions, factionA.id, potentialAlly.id, 22);
    const meetNode =
      world.nodes.find((n) => n.tags.includes('public') || n.tags.includes('high_status')) ??
      world.nodes[0];
    const envoyA = livingFreeActors.find((a) => a.factionId === factionA.id);
    const envoyB = livingFreeActors.find((a) => a.factionId === potentialAlly.id);
    const eventId = nextEventId(world, tickNumber);

    const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
      world,
      meetNode.id,
      [envoyA?.id ?? '', envoyB?.id ?? '']
    );

    world.history.push({
      id: eventId,
      tick: tickNumber,
      type: 'ALLIANCE',
      summary: `${factionA.name} and ${potentialAlly.name} brokered a quiet non-aggression pact inside ${meetNode.name}.`,
      actorIds: [envoyA?.id, envoyB?.id].filter(Boolean) as string[],
      factionIds: [factionA.id, potentialAlly.id],
      locationId: meetNode.id,
      spawnedArtifactId: null,
      witnessIds,
    });

    if (recipientIds.length > 0) {
      world.rumors.push({
        id: nextRumorId(world, tickNumber),
        eventId,
        text: `Envoys from ${factionA.name} and ${potentialAlly.name} were seen shaking hands in ${meetNode.name}.`,
        knownByActorIds: recipientIds,
        trueFact: true,
      });
    }
    return;
  }

  // If factionA is on SHORTAGE cooldown or critically starved, attempt a supply-hub seizure instead!
  if (
    isFactionOnShortageCooldown(world, factionA.id, tickNumber) ||
    (factionA.resources < 38 && rng.chance(0.65))
  ) {
    if (runClaimOrSeizure(factionA)) return;
  }

  // Only emit SHORTAGE if a non-cooldown faction with a FREE actor exists
  const shortageFaction = shortageEligibleFactions[0];
  if (!shortageFaction) {
    // Fallback to seizure so we NEVER violate the 4-tick shortage cooldown
    runClaimOrSeizure();
    return;
  }

  const supplyNodes = world.nodes.filter((n) => n.tags.includes('supply_hub'));
  const targetHub = supplyNodes.length > 0 ? rng.pick(supplyNodes) : rng.pick(world.nodes);
  shortageFaction.resources = clamp(shortageFaction.resources - rng.int(4, 9), 5, 120);
  shortageFaction.heat = clamp(shortageFaction.heat + 4, 0, 100);

  // Bugfix #2: Cap pre-game clock escalation at Math.max(1, clock.max - 2)
  const openClocks = world.clocks.filter((c) => {
    if (!c.active) return false;
    const cap = preSimMode ? Math.max(1, c.max - 2) : c.max;
    return c.current < cap;
  });
  let clockNote = '';
  const skipSlowTick = !preSimMode && clockSpeed === 'SLOW' && tickNumber % 2 === 1;
  if (openClocks.length > 0 && !skipSlowTick) {
    const clk = rng.pick(openClocks);
    const cap = preSimMode ? Math.max(1, clk.max - 2) : clk.max;
    const step = !preSimMode && clockSpeed === 'FAST' ? 2 : 1;
    clk.current = Math.min(cap, clk.current + step);
    clockNote = ` (${clk.name} ${clk.current}/${clk.max})`;
  }

  const pointActor = livingFreeActors.find((a) => a.factionId === shortageFaction.id);
  const eventId = nextEventId(world, tickNumber);
  const { witnessIds, recipientIds } = collectLocalizedWitnessesAndRecipients(
    world,
    targetHub.id,
    pointActor ? [pointActor.id] : []
  );

  world.history.push({
    id: eventId,
    tick: tickNumber,
    type: 'SHORTAGE',
    summary: `Supply strain hit ${shortageFaction.name} around ${targetHub.name}, forcing emergency rationing and escalating pressure${clockNote}.`,
    actorIds: pointActor ? [pointActor.id] : [],
    factionIds: [shortageFaction.id],
    locationId: targetHub.id,
    spawnedArtifactId: null,
    witnessIds,
  });

  if (recipientIds.length > 0) {
    world.rumors.push({
      id: nextRumorId(world, tickNumber),
      eventId,
      text: `Quartermasters near ${targetHub.name} are hoarding supplies as ${shortageFaction.name} runs tight${clockNote}.`,
      knownByActorIds: recipientIds,
      trueFact: true,
    });
  }
}

/**
 * Pure immutable simulation stepper.
 * Runs identically for pre-game history AND post-death Legacy Time-Skips.
 */
export function advanceSimTicks(
  world: SimWorld,
  ticks: number,
  yearsElapsed = 0,
  options: AdvanceSimOptions = {}
): SimWorld {
  const safeTicks = Math.max(0, Math.floor(ticks));
  const next = deepCloneWorld(world);
  const cartridge = options.cartridgeOverride ?? getWorldCartridge(next.cartridgeId);
  const preSimMode = Boolean(options.preSimMode);
  const clockSpeed = options.clockSpeed ?? cartridge.clockSpeed ?? 'NORMAL';

  for (let i = 0; i < safeTicks; i += 1) {
    next.tick += 1;
    runSingleTick(next, cartridge, next.tick, preSimMode, clockSpeed);
  }

  if (yearsElapsed > 0 && next.scopeMode === 'CHRONICLE') {
    next.eraYearsElapsed = Number((next.eraYearsElapsed + yearsElapsed).toFixed(2));
  }

  return next;
}

/**
 * Deterministically generates a full SimWorld from a WorldCartridge + string seed,
 * optionally compiling a CustomWorldConfig, then executes `preSimTicks` (default 50)
 * of autonomous pre-game history BEFORE Turn 1.
 */
export function generateWorld(
  cartridgeId: string,
  seed: string,
  preSimTicks = 50,
  customConfig?: CustomWorldConfig
): SimWorld {
  const cartridge = customConfig
    ? compileCustomWorldBlueprint(customConfig)
    : getWorldCartridge(cartridgeId);
  const normalizedSeed = seed.trim().length > 0 ? seed.trim() : 'iron-seed-01';
  const rng = createSeededRng(`${cartridge.id}::${normalizedSeed}::init`);

  // 1. Instantiate connected loop-rich node graph
  const nodes: SimNode[] = cartridge.nodeTemplates.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    zone: tpl.zone,
    description: tpl.description,
    connections: [...tpl.connections],
    controllerFactionId: tpl.initialFactionId,
    security: clamp(tpl.security + rng.int(-6, 6), 10, 98),
    wealth: clamp(tpl.wealth + rng.int(-5, 5), 10, 100),
    tags: [...tpl.tags],
    hazard: tpl.hazard,
  }));
  ensureConnectedLoopGraph(nodes, rng);

  // 2. Instantiate factions
  const factions: SimFaction[] = cartridge.factionTemplates.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    ideology: tpl.ideology,
    tier: tpl.tier,
    resources: clamp(tpl.resources + rng.int(-6, 6), 20, 100),
    influence: clamp(tpl.influence + rng.int(-5, 5), 20, 100),
    heat: clamp(tpl.heat + rng.int(-5, 5), 5, 95),
    relations: { ...tpl.initialRelations },
    activeAgenda: rng.pick(tpl.agendaPool),
    leaderId: null,
  }));

  // 3. Spawn 14-20 combinatorial NPCs with UNIQUE first names & rich NpcProfile
  const targetActorCount = clamp(
    rng.int(cartridge.actorCountMin, cartridge.actorCountMax),
    14,
    20
  );
  const usedNames = new Set<string>();
  const usedFirstNames = new Set<string>();
  const actors: SimActor[] = [];

  const pushActor = (params: {
    role: string;
    factionId: string | null;
    locationId: string;
    isLeader: boolean;
    forcedName?: string;
  }): SimActor => {
    const id = `act_${actors.length + 1}`;
    const actor = generateCombinatorialNpc(
      rng,
      cartridge,
      params.factionId,
      params.locationId,
      params.role,
      usedNames,
      {
        actorId: id,
        isLeader: params.isLeader,
        forcedName: params.forcedName,
        usedFirstNames,
      }
    );
    actors.push(actor);
    return actor;
  };

  // Pre-register pinned NPC first names so generated leaders/members never collide with custom cast
  const pinnedList = (cartridge.pinnedNpcs ?? [])
    .filter((p) => p.name.trim().length > 0)
    .slice(0, 5);
  for (const pinned of pinnedList) {
    const firstToken = pinned.name.trim().split(/\s+/)[0]?.toLowerCase();
    if (firstToken) usedFirstNames.add(firstToken);
  }

  // Spawn 1 leader + 2 core members per faction first
  for (const ftpl of cartridge.factionTemplates) {
    const faction = factions.find((f) => f.id === ftpl.id)!;
    const homeExists = nodes.some((n) => n.id === ftpl.homeNodeId);
    const homeNodeId = homeExists ? ftpl.homeNodeId : nodes[0].id;

    const leader = pushActor({
      role: ftpl.leaderRole,
      factionId: faction.id,
      locationId: homeNodeId,
      isLeader: true,
    });
    faction.leaderId = leader.id;

    const factionNodes = nodes.filter((n) => n.controllerFactionId === faction.id);
    const memberPool = factionNodes.length > 0 ? factionNodes : nodes;
    for (let m = 0; m < 2; m += 1) {
      pushActor({
        role: ftpl.memberRoles[m % ftpl.memberRoles.length],
        factionId: faction.id,
        locationId: rng.pick(memberPool).id,
        isLeader: false,
      });
    }
  }

  // Spawn any custom pinned NPCs into their selected factions
  for (const pinned of pinnedList) {
    if (actors.length >= 20) break;
    const faction =
      pinned.factionIndex >= 0 && factions.length > 0
        ? factions[pinned.factionIndex % factions.length]
        : null;
    const factionNodes = faction
      ? nodes.filter((n) => n.controllerFactionId === faction.id)
      : nodes;
    const spawnNode = rng.pick(factionNodes.length > 0 ? factionNodes : nodes);
    pushActor({
      role: pinned.role.trim() || 'Wildcard Operative',
      factionId: faction?.id ?? null,
      locationId: spawnNode.id,
      isLeader: false,
      forcedName: pinned.name.trim(),
    });
  }

  // Fill remaining actor slots with a mix of faction lieutenants & unaffiliated wildcards
  let fillIdx = 0;
  while (actors.length < targetActorCount) {
    const makeUnaffiliated = fillIdx % 3 === 0;
    if (makeUnaffiliated) {
      const wildNodes = nodes.filter(
        (n) => n.tags.includes('public') || n.tags.includes('black_market') || n.controllerFactionId === null
      );
      pushActor({
        role: rng.pick(cartridge.rolePools.unaffiliated),
        factionId: null,
        locationId: rng.pick(wildNodes.length > 0 ? wildNodes : nodes).id,
        isLeader: false,
      });
    } else {
      const ftpl = cartridge.factionTemplates[fillIdx % cartridge.factionTemplates.length];
      const factionNodes = nodes.filter((n) => n.controllerFactionId === ftpl.id);
      pushActor({
        role: rng.pick(ftpl.memberRoles),
        factionId: ftpl.id,
        locationId: rng.pick(factionNodes.length > 0 ? factionNodes : nodes).id,
        isLeader: false,
      });
    }
    fillIdx += 1;
  }

  // 4. Distribute initial blueprint assets + world-filtered Global Item Registry floor items
  const assets: SimAsset[] = cartridge.assetTemplates.map((tpl) => {
    const startNode = nodes.find((n) => n.id === tpl.startingNodeId) ?? nodes[0];
    const matchingOwner =
      actors.find(
        (a) =>
          a.locationId === startNode.id &&
          (!tpl.preferredFactionId || a.factionId === tpl.preferredFactionId)
      ) ??
      (tpl.preferredFactionId
        ? actors.find((a) => a.factionId === tpl.preferredFactionId)
        : undefined) ??
      null;

    return {
      id: tpl.id,
      name: tpl.name,
      kind: tpl.kind,
      value: tpl.value,
      ownerActorId: matchingOwner?.id ?? null,
      locationId: matchingOwner ? matchingOwner.locationId : startNode.id,
      tags: [...tpl.tags],
      originEventId: null,
    };
  });

  // Seed 3 era-appropriate items from the Global Item Registry onto thematic world nodes
  const worldItemPool = getItemsForWorld(
    cartridge.eraPools ?? ['universal'],
    cartridge.id
  ).filter((def) => !assets.some((as) => as.name.toLowerCase() === def.name.toLowerCase()));
  const shuffledPool = rng.shuffle(worldItemPool).slice(0, 3);
  const thematicNodes = nodes.filter(
    (n) =>
      n.tags.includes('black_market') ||
      n.tags.includes('supply_hub') ||
      n.tags.includes('dark')
  );
  shuffledPool.forEach((itemDef, idx) => {
    const hostNode = rng.pick(thematicNodes.length > 0 ? thematicNodes : nodes);
    assets.push(
      instantiateItemAsset(itemDef, hostNode.id, null, `world_${idx + 1}`)
    );
  });

  // 5. Instantiate clocks
  const clocks: SimClock[] = cartridge.clockTemplates.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    current: 0,
    max: tpl.max,
    consequence: tpl.consequence,
    active: true,
  }));

  const initialWorld: SimWorld = {
    seed: normalizedSeed,
    cartridgeId: cartridge.id,
    scopeMode: cartridge.scopeMode,
    tick: 0,
    eraYearsElapsed: 0,
    nodes,
    factions,
    actors,
    assets,
    clocks,
    history: [],
    rumors: [],
  };

  // 6. Execute autonomous pre-game history ticks with preSimMode caps (clock max-2, clean clue budget)
  return advanceSimTicks(initialWorld, preSimTicks, 0, {
    preSimMode: true,
    cartridgeOverride: cartridge,
    clockSpeed: cartridge.clockSpeed,
  });
}
