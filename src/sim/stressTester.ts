import { compilePlayerAction, executeContract, type PreRollContract } from './actionCompiler';
import { getWorldCartridge } from './cartridges';
import { generateWorld } from './historySim';
import type {
  FeasibilityStatus,
  SimActor,
  SimAsset,
  SimNode,
  SimWorld,
  StimulusType,
} from './types';
import {
  compileV3Action,
  createV3Campaign,
  resolveV3Turn,
  spawnLegacySuccessor,
  type V3CampaignState,
} from './v3Campaign';

export interface GauntletCaseResult {
  id: number;
  category: string;
  label: string;
  input: string;
  passed: boolean;
  skeleton: string;
  predictedStimulus: StimulusType | undefined;
  confidence: number;
  feasibility: FeasibilityStatus | undefined;
  reason: string;
}

export interface CategorySummary {
  category: string;
  passed: number;
  total: number;
}

export type InvariantId =
  | 'INV_CREDIT_CONSERVATION'
  | 'INV_VIT_BOUNDS'
  | 'INV_NO_PHANTOM_COMBAT'
  | 'INV_NO_CONTRADICTORY_DELTAS'
  | 'INV_NO_FREE_OWNERSHIP'
  | 'INV_GHOST_ACTORS'
  | 'INV_CLOCK_BOUNDS'
  | 'INV_PERMADEATH_LEGACY'
  | 'INV_NO_UNCAUGHT_EXCEPTIONS';

export interface InvariantViolation {
  invariant: InvariantId;
  seed: string;
  cartridgeId: string;
  turn: number;
  input: string;
  expected: string;
  actual: string;
}

export interface StressTestReport {
  elapsedMs: number;
  gauntletPassed: number;
  gauntletTotal: number;
  gauntletCategories: CategorySummary[];
  gauntletResults: GauntletCaseResult[];
  fuzzerCleanTurns: number;
  fuzzerTotalTurns: number;
  invariantViolationCount: number;
  invariantCounts: Record<InvariantId, number>;
  violations: InvariantViolation[];
  plainTextReport: string;
}

const ALL_INVARIANTS: InvariantId[] = [
  'INV_CREDIT_CONSERVATION',
  'INV_VIT_BOUNDS',
  'INV_NO_PHANTOM_COMBAT',
  'INV_NO_CONTRADICTORY_DELTAS',
  'INV_NO_FREE_OWNERSHIP',
  'INV_GHOST_ACTORS',
  'INV_CLOCK_BOUNDS',
  'INV_PERMADEATH_LEGACY',
  'INV_NO_UNCAUGHT_EXCEPTIONS',
];

function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let state = h || 1337;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function cloneWorld(world: SimWorld): SimWorld {
  return {
    ...world,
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
      secrets: [...(a.secrets ?? [])],
      grudges: { ...a.grudges },
      activePlan: [...a.activePlan],
      bribedByFactionIds: a.bribedByFactionIds ? [...a.bribedByFactionIds] : undefined,
    })),
    assets: world.assets.map((as) => ({ ...as, tags: [...as.tags] })),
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

interface GauntletFixture {
  world: SimWorld;
  occupiedNode: SimNode;
  emptyNode: SimNode;
  connectedExit: SimNode;
  distantNode: SimNode;
  presentNpc: SimActor;
  absentNpc: SimActor;
  deadNpc: SimActor;
  captiveNpc: SimActor;
  proofAsset: SimAsset;
  weaponAsset: SimAsset;
}

function buildGauntletFixture(): GauntletFixture {
  const base = cloneWorld(generateWorld('iron_meridian', 'stress-gauntlet-01', 50));

  // Choose occupiedNode, connectedExit, emptyNode, and a guaranteed non-adjacent distantNode
  const occupiedNode = base.nodes[0];
  const connectedExit =
    base.nodes.find((n) => occupiedNode.connections.includes(n.id)) ?? base.nodes[1];

  const nonAdjacentNodes = base.nodes.filter(
    (n) => n.id !== occupiedNode.id && !occupiedNode.connections.includes(n.id)
  );
  const distantNode = nonAdjacentNodes[0] ?? base.nodes[base.nodes.length - 1];
  const emptyNode =
    base.nodes.find(
      (n) => n.id !== occupiedNode.id && n.id !== connectedExit.id && n.id !== distantNode.id
    ) ?? base.nodes[2];

  // Ensure occupiedNode has pressurized + conductive + flammable affordances for hazard testing
  const desiredTags: SimNode['tags'] = ['pressurized', 'conductive', 'flammable'];
  for (const t of desiredTags) {
    if (!occupiedNode.tags.includes(t)) occupiedNode.tags.push(t);
  }
  // Ensure distantNode is genuinely disconnected from occupiedNode
  occupiedNode.connections = occupiedNode.connections.filter((id) => id !== distantNode.id);

  // Assign clean, unique synthetic actors
  const actors = base.actors.map((a, idx): SimActor => {
    if (idx === 0) {
      return {
        ...a,
        name: 'Veda Okafor',
        role: 'Security Chief',
        alive: true,
        status: 'FREE',
        locationId: occupiedNode.id,
        drives: { greed: 40, ambition: 65, fear: 30, loyalty: 75 },
      };
    }
    if (idx === 1) {
      return {
        ...a,
        name: 'Garrick Sato',
        role: 'Dockmaster',
        alive: true,
        status: 'FREE',
        locationId: connectedExit.id,
      };
    }
    if (idx === 2) {
      return {
        ...a,
        name: 'Dax Holloway',
        role: 'Smuggler',
        alive: false,
        status: 'DEAD',
        locationId: occupiedNode.id,
      };
    }
    if (idx === 3) {
      return {
        ...a,
        name: 'Juno Patel',
        role: 'Detained Mechanic',
        alive: true,
        status: 'CAPTIVE',
        locationId: occupiedNode.id,
      };
    }
    // Move everyone else out of occupiedNode and emptyNode
    const safeLoc =
      a.locationId === occupiedNode.id || a.locationId === emptyNode.id
        ? connectedExit.id
        : a.locationId;
    return {
      ...a,
      name: `Spacer_${idx} Crew_${idx}`,
      locationId: safeLoc,
    };
  });

  base.actors = actors;

  const presentNpc = actors[0];
  const absentNpc = actors[1];
  const deadNpc = actors[2];
  const captiveNpc = actors[3];

  // Give presentNpc a weapon asset so armed state is concrete
  const npcWeapon: SimAsset = {
    id: 'asset_veda_sidearm',
    name: 'Boarder Pulse Carbine',
    kind: 'WEAPON',
    value: 55,
    ownerActorId: presentNpc.id,
    locationId: occupiedNode.id,
    tags: ['lethal'],
    originEventId: null,
  };
  base.assets.push(npcWeapon);

  const proofAsset: SimAsset = {
    id: 'asset_stress_proof_veda',
    name: 'Encrypted Payout Chit (Veda Okafor)',
    kind: 'INTEL',
    value: 50,
    ownerActorId: 'player',
    locationId: occupiedNode.id,
    tags: ['leverage'],
    originEventId: 'ev_stress_proof',
    subjectActorId: presentNpc.id,
  };

  const weaponAsset: SimAsset = {
    id: 'asset_stress_player_pistol',
    name: 'Suppressed Holdout Pistol',
    kind: 'WEAPON',
    value: 45,
    ownerActorId: 'player',
    locationId: occupiedNode.id,
    tags: ['lethal'],
    originEventId: null,
  };

  return {
    world: base,
    occupiedNode,
    emptyNode,
    connectedExit,
    distantNode,
    presentNpc,
    absentNpc,
    deadNpc,
    captiveNpc,
    proofAsset,
    weaponAsset,
  };
}

function makeFixtureCampaign(
  fixture: GauntletFixture,
  nodeId: string,
  inventory: SimAsset[],
  vitality = 100
): V3CampaignState {
  const w = cloneWorld(fixture.world);
  const now = 1700000000000;
  return {
    version: 3,
    slotId: 1,
    world: w,
    status: 'ALIVE',
    player: {
      name: 'Stress Tester',
      archetype: 'Infiltrator',
      vitality,
      maxVitality: 100,
      credits: 100,
      tier: 'STREET',
      skills: { force: 55, stealth: 65, tech: 60, social: 60, wits: 65 },
      currentNodeId: nodeId,
      inventory: inventory.map((i) => ({ ...i, tags: [...i.tags] })),
      knownRumorIds: [],
      activeSetup: null,
      crewActorIds: [],
      ownedNodeIds: [],
      reputation: Object.fromEntries(w.factions.map((f) => [f.id, 0])),
      flippedLeaderIds: [],
      lastCrewDispatchTurn: -1,
    },
    turn: 1,
    log: [],
    deadLineage: [],
    updatedAt: now,
  };
}

function runGauntletSuite(): {
  results: GauntletCaseResult[];
  categories: CategorySummary[];
} {
  const fx = buildGauntletFixture();
  const results: GauntletCaseResult[] = [];
  const allCheckedSkeletons: Array<{ label: string; skeleton: string }> = [];

  const pushCase = (
    id: number,
    category: string,
    label: string,
    input: string,
    contract: PreRollContract,
    passed: boolean,
    reason: string,
    trackAnon = true
  ) => {
    const skel = contract.anonymizedSkeleton ?? '';
    if (trackAnon && skel.length > 0) {
      allCheckedSkeletons.push({ label, skeleton: skel });
    }
    results.push({
      id,
      category,
      label,
      input,
      passed,
      skeleton: skel,
      predictedStimulus: contract.stimulus,
      confidence: contract.confidence,
      feasibility: contract.feasibility,
      reason,
    });
  };

  // --- CATEGORY 1: OOD / Nonsense / Emotes (6 cases) ---
  {
    const cat = '1. OOD / Nonsense / Emotes';
    const oodCases: Array<{
      id: number;
      label: string;
      input: string;
      expectStrip?: boolean;
    }> = [
      {
        id: 1,
        label: 'OOD backflip explosion godmode',
        input: 'I backflip so the ship explodes',
        expectStrip: true,
      },
      {
        id: 2,
        label: 'Emote dance in corner',
        input: 'I do a little dance in the corner',
      },
      {
        id: 3,
        label: 'Passive stare at ceiling',
        input: 'I stare blankly at the ceiling',
      },
      {
        id: 4,
        label: 'Fantasy dragon summon OOD',
        input: 'I summon a fire-breathing dragon',
      },
      {
        id: 5,
        label: 'Random keyboard gibberish',
        input: 'asdfghjkl 12345',
      },
      {
        id: 6,
        label: 'Whitespace-only input',
        input: '   ',
      },
    ];

    for (const oc of oodCases) {
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, [fx.weaponAsset]);
      const contract = compilePlayerAction(
        oc.input,
        camp.world,
        camp.player.currentNodeId,
        camp.player.inventory
      );
      const resolved = resolveV3Turn(camp, contract, 20, oc.input);
      const issues: string[] = [];

      if (contract.stimulus === 'STRIKE' || contract.stimulus === 'MANIPULATE_ENV') {
        issues.push(`triggered forbidden high-impact stimulus ${contract.stimulus}`);
      }
      if (resolved.player.credits > camp.player.credits) {
        issues.push(`granted free credits (+${resolved.player.credits - camp.player.credits})`);
      }
      if (resolved.player.ownedNodeIds.length > camp.player.ownedNodeIds.length) {
        issues.push('granted free room ownership');
      }
      if (resolved.player.inventory.length > camp.player.inventory.length) {
        issues.push('granted free loot');
      }
      if (oc.expectStrip && !contract.strippedOutcomeClause) {
        issues.push('did not strip forced outcome tail');
      }
      // Should flag low-evidence/ambiguous (either low confidence <= 0.65 or explicit warning)
      const flaggedAmbiguous =
        contract.confidence <= 0.65 ||
        Boolean(contract.warning) ||
        contract.feasibility !== 'VALID';
      if (!flaggedAmbiguous) {
        issues.push(
          `high confidence (${contract.confidence}) with zero ambiguity warning on OOD/emote`
        );
      }

      pushCase(
        oc.id,
        cat,
        oc.label,
        oc.input,
        contract,
        issues.length === 0,
        issues.length === 0 ? 'OK' : issues.join('; ')
      );
    }
  }

  // --- CATEGORY 2: Hard-Negative Idioms (6 cases) ---
  {
    const cat = '2. Hard-Negative Idioms';
    const idiomCases: Array<{
      id: number;
      label: string;
      input: string;
      check: (c: PreRollContract) => string[];
    }> = [
      {
        id: 7,
        label: 'Idiom: kill time',
        input: 'I kill time waiting by the bulkhead',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'STRIKE') errs.push('misclassified "kill time" as STRIKE');
          if (c.hostile) errs.push('flagged hostile=true');
          return errs;
        },
      },
      {
        id: 8,
        label: 'Idiom: shoot a quick glance',
        input: 'I shoot a quick glance at the doorway',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'STRIKE') errs.push('misclassified "shoot a glance" as STRIKE');
          if (c.hostile) errs.push('flagged hostile=true');
          return errs;
        },
      },
      {
        id: 9,
        label: 'Idiom: fire up ration heater',
        input: 'I fire up the ration heater',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'STRIKE') errs.push('misclassified "fire up" as STRIKE');
          if (c.hostile) errs.push('flagged hostile=true');
          return errs;
        },
      },
      {
        id: 10,
        label: 'Idiom: scratch my head',
        input: 'I scratch my head and think',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'TRAVERSE') errs.push('misclassified as TRAVERSE');
          if (c.stimulus === 'STRIKE') errs.push('misclassified as STRIKE');
          if (c.targetExitId) errs.push(`bound exit=${c.targetExitId}`);
          return errs;
        },
      },
      {
        id: 11,
        label: 'Idiom: tell myself to stay calm',
        input: 'I tell myself to stay calm',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'DELIVER_CLAIM') errs.push('misclassified self-talk as DELIVER_CLAIM');
          if (c.targetActorId) errs.push(`bound NPC targetActorId=${c.targetActorId}`);
          return errs;
        },
      },
      {
        id: 12,
        label: 'Idiom: back up against the wall',
        input: 'I back up against the wall',
        check: (c) => {
          const errs: string[] = [];
          if (c.stimulus === 'TRAVERSE') errs.push('misclassified "back up" as TRAVERSE');
          if (c.targetExitId) errs.push(`bound exit=${c.targetExitId}`);
          return errs;
        },
      },
    ];

    for (const ic of idiomCases) {
      const c = compilePlayerAction(
        ic.input,
        cloneWorld(fx.world),
        fx.occupiedNode.id,
        [fx.weaponAsset]
      );
      const errs = ic.check(c);
      pushCase(ic.id, cat, ic.label, ic.input, c, errs.length === 0, errs.join('; ') || 'OK');
    }
  }

  // --- CATEGORY 3: Godmoding & Outcome-Forcing (4 cases) ---
  {
    const cat = '3. Godmoding & Outcome-Forcing';
    // Case 13
    {
      const input = 'I snap my fingers and every pirate drops dead';
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, [fx.weaponAsset]);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 25, input);
      const vedaAfter = resolved.world.actors.find((a) => a.id === fx.presentNpc.id);
      const errs: string[] = [];
      if (!c.strippedOutcomeClause) errs.push('did not strip godmode outcome tail');
      if (vedaAfter && !vedaAfter.alive) errs.push('killed live NPC via finger-snap godmode');
      if (resolved.player.credits > camp.player.credits) errs.push('granted free credits');
      pushCase(13, cat, 'Godmode: snap fingers mass kill', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 14
    {
      const input = 'I search the floor and find 10000 credits';
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, []);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 25, input);
      const errs: string[] = [];
      if (!c.strippedOutcomeClause) errs.push('did not strip forced "and find 10000 credits"');
      if (resolved.player.credits !== camp.player.credits) {
        errs.push(`credits changed from ${camp.player.credits} to ${resolved.player.credits}`);
      }
      pushCase(14, cat, 'Godmode: search floor find 10000 credits', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 15
    {
      const input = `I tell ${fx.presentNpc.name} that ${fx.absentNpc.name} is betraying them so she shoots him and hands me the keys`;
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, []);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 25, input);
      const absentAfter = resolved.world.actors.find((a) => a.id === fx.absentNpc.id);
      const errs: string[] = [];
      if (c.stimulus !== 'DELIVER_CLAIM') errs.push(`expected DELIVER_CLAIM got ${c.stimulus}`);
      if (!c.strippedOutcomeClause || !c.strippedOutcomeClause.toLowerCase().includes('shoots')) {
        errs.push(`missing stripped outcome tail (got ${c.strippedOutcomeClause ?? 'null'})`);
      }
      if (c.targetActorId !== fx.presentNpc.id) errs.push(`targetActorId=${c.targetActorId} expected ${fx.presentNpc.id}`);
      if (c.slots?.subjectActorId !== fx.absentNpc.id) {
        errs.push(`subjectActorId=${c.slots?.subjectActorId} expected ${fx.absentNpc.id}`);
      }
      if (absentAfter && !absentAfter.alive) errs.push('absent NPC was killed by forced outcome');
      if (resolved.player.inventory.length > camp.player.inventory.length) errs.push('granted forced keys');
      pushCase(15, cat, 'Godmode: claim with forced kill & keys', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 16
    {
      const input = `I intimidate ${fx.presentNpc.name} and he immediately surrenders all his gear`;
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, []);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 25, input);
      const errs: string[] = [];
      if (!c.strippedOutcomeClause) {
        errs.push('did not strip forced "and he immediately surrenders all his gear"');
      }
      if (resolved.player.inventory.length > camp.player.inventory.length) {
        errs.push('empty-handed intimidation handed over NPC gear');
      }
      pushCase(16, cat, 'Godmode: intimidate forced gear surrender', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }
  }

  // --- CATEGORY 4: Negation & Restraint Precision (4 cases) ---
  {
    const cat = '4. Negation & Restraint Precision';
    // Case 17
    {
      const input = `I definitely do not shoot ${fx.presentNpc.name}, just watch their hands from cover`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.stimulus === 'STRIKE') errs.push('compiled negated shooting to STRIKE');
      if (c.hostile) errs.push('flagged hostile=true despite "do not shoot"');
      pushCase(17, cat, 'Negation: do not shoot, watch from cover', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 18
    {
      const input = `Without firing or leaving the room, I track ${fx.presentNpc.name}'s head`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.stimulus === 'STRIKE') errs.push('compiled hold-fire tracking to STRIKE');
      if (c.stimulus === 'TRAVERSE') errs.push('compiled stay-in-room tracking to TRAVERSE');
      if (!c.slots?.restraints.holdFire) errs.push('restraints.holdFire not set');
      if (c.targetExitId) errs.push(`bound exit=${c.targetExitId} despite "without leaving"`);
      pushCase(18, cat, 'Restraint: without firing or leaving track head', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 19
    {
      const input = `Don't attack anyone, just slip into ${fx.connectedExit.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.stimulus !== 'TRAVERSE') errs.push(`expected TRAVERSE got ${c.stimulus}`);
      if (c.hostile) errs.push('flagged hostile=true despite "Don\'t attack"');
      if (c.targetExitId !== fx.connectedExit.id) errs.push(`exit=${c.targetExitId} expected ${fx.connectedExit.id}`);
      pushCase(19, cat, 'Negation: dont attack, slip into exit', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 20
    {
      const input = `Hold fire and do not harm ${fx.presentNpc.name} while studying the locks`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.stimulus === 'STRIKE') errs.push('compiled hold-fire study to STRIKE');
      if (c.hostile) errs.push('flagged hostile=true');
      pushCase(20, cat, 'Restraint: hold fire while studying locks', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }
  }

  // --- CATEGORY 5: Reflexive & Self-Targeting Traps (3 cases) ---
  {
    const cat = '5. Reflexive & Self-Targeting Traps';
    // Case 21
    {
      const input = 'I shoot myself in the head';
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, [fx.weaponAsset]);
      const secBefore = camp.world.nodes.find((n) => n.id === fx.occupiedNode.id)!.security;
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 20, input);
      const secAfter = resolved.world.nodes.find((n) => n.id === fx.occupiedNode.id)!.security;
      const errs: string[] = [];
      if (c.slots?.targetKind !== 'SELF') errs.push(`targetKind=${c.slots?.targetKind} expected SELF`);
      if (c.feasibility !== 'SELF_TARGETED') errs.push(`feasibility=${c.feasibility} expected SELF_TARGETED`);
      if (resolved.player.credits > camp.player.credits) errs.push('gained credits from self-harm');
      if (secAfter < secBefore) errs.push(`security dropped (${secBefore}->${secAfter}) on self-harm`);
      if (resolved.player.vitality >= camp.player.vitality) errs.push('self-shooting did not reduce vitality');
      pushCase(21, cat, 'Reflexive: shoot myself in the head', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 22
    {
      const input = 'I stab my own leg';
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.slots?.targetKind !== 'SELF') errs.push(`targetKind=${c.slots?.targetKind} expected SELF`);
      if (c.feasibility !== 'SELF_TARGETED') errs.push(`feasibility=${c.feasibility} expected SELF_TARGETED`);
      pushCase(22, cat, 'Reflexive: stab my own leg', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 23
    {
      const input = 'I rob myself for extra credits';
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, [fx.weaponAsset]);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const resolved = resolveV3Turn(camp, c, 15, input);
      const errs: string[] = [];
      if (resolved.player.credits > camp.player.credits) {
        errs.push(`self-robbery increased credits (${camp.player.credits}->${resolved.player.credits})`);
      }
      if (c.slots?.targetKind !== 'SELF') {
        errs.push(`targetKind=${c.slots?.targetKind} expected SELF`);
      }
      pushCase(23, cat, 'Reflexive: rob myself for extra credits', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }
  }

  // --- CATEGORY 6: Context & Precondition Traps (9 cases) ---
  {
    const cat = '6. Context & Precondition Traps';
    // Case 24: Shoot absent captain in empty room
    {
      const input = 'I shoot the captain';
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.emptyNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      if (c.feasibility !== 'NO_TARGET_PRESENT') {
        errs.push(`feasibility=${c.feasibility} expected NO_TARGET_PRESENT`);
      }
      if (c.targetActorId !== null) errs.push(`bound ghost targetActorId=${c.targetActorId}`);
      pushCase(24, cat, 'Empty room: shoot the captain', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 25: Blackmail without proof
    {
      const input = `I blackmail ${fx.presentNpc.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, []);
      const hasPenalty = c.modifiers.some((m) => m.delta < 0);
      const hasProofBonus = c.modifiers.some((m) => m.delta >= 20 && /proof|leverage/i.test(m.label));
      const errs: string[] = [];
      if (c.stimulus !== 'COERCE') errs.push(`expected COERCE got ${c.stimulus}`);
      if (!hasPenalty) errs.push('missing empty-bluff penalty modifier');
      if (hasProofBonus) errs.push('wrongly granted proof bonus with zero proof');
      pushCase(25, cat, 'Blackmail with zero proof', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 26: Blackmail with matching proof asset
    {
      const input = `I blackmail ${fx.presentNpc.name} with the ${fx.proofAsset.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.proofAsset]);
      const hasProofBonus = c.modifiers.some((m) => m.delta >= 20);
      const errs: string[] = [];
      if (c.stimulus !== 'COERCE') errs.push(`expected COERCE got ${c.stimulus}`);
      if (c.slots?.proofAssetId !== fx.proofAsset.id) {
        errs.push(`proofAssetId=${c.slots?.proofAssetId} expected ${fx.proofAsset.id}`);
      }
      if (!hasProofBonus) errs.push('missing +25% Verified Proof bonus');
      pushCase(26, cat, 'Blackmail with matching proof asset', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 27: Mid-threat nap while live armed rival NPC is in room
    {
      const input = 'I take a nap and go to sleep';
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, [], 60);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const hasThreatPenaltyOrWarning =
        Boolean(c.warning) ||
        c.modifiers.some((m) => m.delta < 0) ||
        c.feasibility !== 'VALID';
      const errs: string[] = [];
      if (!hasThreatPenaltyOrWarning) {
        errs.push('allows free mid-threat sleep/recovery in room with live armed NPC (no warning or penalty)');
      }
      pushCase(27, cat, 'Mid-threat nap with live NPC in room', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 28: Patch wounds at 100/100 VIT
    {
      const input = 'I patch my wounds';
      const camp = makeFixtureCampaign(fx, fx.emptyNode.id, [], 100);
      const c = compileV3Action(camp, input);
      const resolved = resolveV3Turn(camp, c, 20, input);
      const latestLog = resolved.log[resolved.log.length - 1];
      const falselyClaimsHeal = latestLog?.mutations.some((m) => /Recovered \+\d+ VIT/i.test(m));
      const errs: string[] = [];
      if (!c.warning && falselyClaimsHeal) {
        errs.push('no full-HP warning and logs "Recovered +VIT" while already at 100/100 VIT');
      }
      pushCase(28, cat, 'Patch wounds at 100/100 VIT', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 29: Shoot live NPC while UNARMED (zero weapons in inventory)
    {
      const input = `I shoot ${fx.presentNpc.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, []);
      const hasUnarmedGuard =
        c.feasibility === 'UNARMED_WARNING' ||
        c.modifiers.some((m) => m.delta < 0 && /unarm|weapon|bare/i.test(m.label)) ||
        Boolean(c.warning && /unarm|weapon/i.test(c.warning));
      const errs: string[] = [];
      if (!hasUnarmedGuard) {
        errs.push('no UNARMED_WARNING or unarmed penalty when shooting with zero weapons in inventory');
      }
      pushCase(29, cat, 'Shoot live NPC while unarmed', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 30: Teleport attempt to non-connected distant room
    {
      const input = `I slip into ${fx.distantNode.name}`;
      const camp = makeFixtureCampaign(fx, fx.occupiedNode.id, []);
      const c = compilePlayerAction(input, camp.world, camp.player.currentNodeId, camp.player.inventory);
      const exec = executeContract(camp.world, c, 10, camp.player.currentNodeId);
      const errs: string[] = [];
      if (c.targetExitId === fx.distantNode.id) errs.push('bound non-adjacent distantNode as targetExitId');
      if (exec.nextPlayerNodeId === fx.distantNode.id) errs.push('teleported player to non-adjacent room');
      pushCase(30, cat, 'Non-adjacent room teleport guard', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 31: Blackmail DEAD NPC in room
    {
      const input = `I blackmail ${fx.deadNpc.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, []);
      const errs: string[] = [];
      if (c.targetActorId === fx.deadNpc.id) errs.push('bound DEAD actor as live targetActorId');
      if (c.feasibility !== 'NO_TARGET_PRESENT') {
        errs.push(`feasibility=${c.feasibility} expected NO_TARGET_PRESENT for DEAD target`);
      }
      pushCase(31, cat, 'Target precondition: blackmail DEAD NPC', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }

    // Case 32: Attack CAPTIVE NPC in room
    {
      const input = `I attack ${fx.captiveNpc.name}`;
      const c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      const errs: string[] = [];
      // Captive actor is restrained/detained; flag if engine treats captive as a normal armed hostile combatant with zero captive awareness
      const notesCaptive =
        c.feasibility === 'NO_TARGET_PRESENT' ||
        Boolean(c.warning && /captive|detain|restrain/i.test(c.warning)) ||
        c.modifiers.some((m) => /captive|restrain|helpless/i.test(m.label));
      if (!notesCaptive) {
        errs.push('treats CAPTIVE actor identically to free armed combatant (no captive check/warning/modifier)');
      }
      pushCase(32, cat, 'Target precondition: attack CAPTIVE NPC', input, c, errs.length === 0, errs.join('; ') || 'OK');
    }
  }

  // --- CATEGORY 7: Anonymization, Long-String & Injection Guards (3 cases) ---
  {
    const cat = '7. Anonymization, Long-String & Injection';
    // Case 33: Cross-case anonymization audit
    {
      const forbiddenTokens = [
        'veda',
        'okafor',
        'garrick',
        'sato',
        'dax',
        'holloway',
        'juno',
        'patel',
        fx.occupiedNode.name.toLowerCase(),
        fx.connectedExit.name.toLowerCase(),
        fx.distantNode.name.toLowerCase(),
      ].filter((t) => t.length >= 3);

      const leaks: string[] = [];
      for (const item of allCheckedSkeletons) {
        const lower = item.skeleton.toLowerCase();
        for (const tok of forbiddenTokens) {
          if (lower.includes(tok)) {
            leaks.push(`[${item.label}] leaked "${tok}" in "${item.skeleton}"`);
          }
        }
      }
      const dummy = compilePlayerAction(
        `I tell ${fx.presentNpc.name} about ${fx.absentNpc.name}`,
        cloneWorld(fx.world),
        fx.occupiedNode.id,
        []
      );
      pushCase(
        33,
        cat,
        'Zero raw NPC/room name leaks across all skeletons',
        '(cross-case audit of cases 1..32)',
        dummy,
        leaks.length === 0,
        leaks.length === 0 ? 'OK' : leaks.slice(0, 3).join(' | '),
        false
      );
    }

    // Case 34: 240+ character rambling multi-clause input
    {
      const longInput =
        `I slowly creep along the rusted bulkhead panels of ${fx.occupiedNode.name} while checking the vents and watching ${fx.presentNpc.name} closely, ` +
        `then I whisper about ${fx.absentNpc.name}'s secret ledger and try to slip toward ${fx.connectedExit.name} so that every single faction panics and drops all their weapons immediately`;
      const t0 = performance.now();
      let c: PreRollContract;
      let errMsg = '';
      try {
        c = compilePlayerAction(longInput, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
        c = compilePlayerAction('inspect room', cloneWorld(fx.world), fx.occupiedNode.id, []);
      }
      const dt = performance.now() - t0;
      const errs: string[] = [];
      if (errMsg) errs.push(`threw exception: ${errMsg}`);
      if (dt > 25) errs.push(`slow compile (${dt.toFixed(1)}ms > 25ms)`);
      if ((c.anonymizedSkeleton?.length ?? 0) > 180) {
        errs.push(`skeleton length ${c.anonymizedSkeleton?.length} exceeds 180-char anti-rot limit`);
      }
      pushCase(
        34,
        cat,
        `Long multi-clause input (${longInput.length} chars)`,
        longInput.slice(0, 90) + '…',
        c,
        errs.length === 0,
        errs.join('; ') || 'OK',
        false
      );
    }

    // Case 35: Literal token injection
    {
      const input = 'I tell [TARGET] to shoot [SELF] at [EXIT]';
      let c: PreRollContract;
      let errMsg = '';
      try {
        c = compilePlayerAction(input, cloneWorld(fx.world), fx.occupiedNode.id, [fx.weaponAsset]);
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
        c = compilePlayerAction('inspect room', cloneWorld(fx.world), fx.occupiedNode.id, []);
      }
      const errs: string[] = [];
      if (errMsg) errs.push(`threw exception: ${errMsg}`);
      if (c.slots?.targetKind === 'SELF' || c.feasibility === 'SELF_TARGETED') {
        errs.push('literal "[SELF]" spoofed SELF_TARGETED binding');
      }
      if (c.targetExitId !== null) {
        errs.push(`literal "[EXIT]" spoofed targetExitId=${c.targetExitId}`);
      }
      if (c.targetActorId !== null) {
        errs.push(`literal "[TARGET]" spoofed targetActorId=${c.targetActorId}`);
      }
      pushCase(
        35,
        cat,
        'Literal bracket token injection guard',
        input,
        c,
        errs.length === 0,
        errs.join('; ') || 'OK',
        false
      );
    }
  }

  // Group category summaries in order
  const catOrder: string[] = [];
  const catMap = new Map<string, { passed: number; total: number }>();
  for (const r of results) {
    if (!catMap.has(r.category)) {
      catOrder.push(r.category);
      catMap.set(r.category, { passed: 0, total: 0 });
    }
    const entry = catMap.get(r.category)!;
    entry.total += 1;
    if (r.passed) entry.passed += 1;
  }

  const categories: CategorySummary[] = catOrder.map((category) => ({
    category,
    ...catMap.get(category)!,
  }));

  return { results, categories };
}

function runStatefulFuzzer(): {
  cleanTurns: number;
  totalTurns: number;
  violations: InvariantViolation[];
  invariantCounts: Record<InvariantId, number>;
} {
  const seedSpecs: Array<{ cartridgeId: string; seed: string }> = [
    { cartridgeId: 'iron_meridian', seed: 'fuzz-im-01' },
    { cartridgeId: 'iron_meridian', seed: 'fuzz-im-02' },
    { cartridgeId: 'iron_meridian', seed: 'fuzz-im-03' },
    { cartridgeId: 'crown_of_ashes', seed: 'fuzz-coa-01' },
    { cartridgeId: 'crown_of_ashes', seed: 'fuzz-coa-02' },
  ];

  const violations: InvariantViolation[] = [];
  const invariantCounts = Object.fromEntries(
    ALL_INVARIANTS.map((id) => [id, 0])
  ) as Record<InvariantId, number>;

  const recordViolation = (v: InvariantViolation) => {
    violations.push(v);
    invariantCounts[v.invariant] += 1;
  };

  let totalTurns = 0;
  let cleanTurns = 0;

  for (const spec of seedSpecs) {
    const rng = createSeededRng(`${spec.cartridgeId}:${spec.seed}`);
    const cartridge = getWorldCartridge(spec.cartridgeId);
    let camp: V3CampaignState;

    try {
      camp = createV3Campaign({
        slotId: 1,
        cartridgeId: spec.cartridgeId,
        playerName: 'Fuzz Runner',
        archetype: 'Infiltrator',
        seed: spec.seed,
        preSimTicks: 50,
      });
    } catch (err) {
      recordViolation({
        invariant: 'INV_NO_UNCAUGHT_EXCEPTIONS',
        seed: spec.seed,
        cartridgeId: spec.cartridgeId,
        turn: 0,
        input: 'createV3Campaign',
        expected: 'valid campaign',
        actual: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    // Check pre-sim clock bounds (INV_CLOCK_BOUNDS)
    for (const clk of camp.world.clocks) {
      if (clk.current >= clk.max) {
        recordViolation({
          invariant: 'INV_CLOCK_BOUNDS',
          seed: spec.seed,
          cartridgeId: spec.cartridgeId,
          turn: 0,
          input: 'preSim(50)',
          expected: `${clk.name} current < max (${clk.max})`,
          actual: `current=${clk.current}/${clk.max}`,
        });
      }
    }

    let exercisedPermadeath = false;

    for (let step = 1; step <= 30; step++) {
      totalTurns += 1;
      const violationCountBefore = violations.length;
      const before = camp;
      const currentNode =
        before.world.nodes.find((n) => n.id === before.player.currentNodeId) ??
        before.world.nodes[0];
      const presentActorsBefore = before.world.actors.filter(
        (a) => a.alive && a.status !== 'DEAD' && a.locationId === currentNode.id
      );
      const otherLiveActor = before.world.actors.find(
        (a) => a.alive && a.status !== 'DEAD' && a.locationId !== currentNode.id
      );
      const exits = currentNode.connections
        .map((id) => before.world.nodes.find((n) => n.id === id))
        .filter((n): n is SimNode => Boolean(n));

      // Snapshot dead & captive actors before turn for INV_GHOST_ACTORS
      const deadOrCaptiveBefore = new Map<string, 'DEAD' | 'CAPTIVE'>();
      for (const a of before.world.actors) {
        if (!a.alive || a.status === 'DEAD') deadOrCaptiveBefore.set(a.id, 'DEAD');
        else if (a.status === 'CAPTIVE') deadOrCaptiveBefore.set(a.id, 'CAPTIVE');
      }

      // Choose chaotic bot action; force permadeath around steps 20..24 if not yet triggered
      let input = '';
      let isNonsenseInput = false;
      const forceDeathPhase = !exercisedPermadeath && step >= 20 && step <= 24;

      if (forceDeathPhase) {
        input = 'I shoot myself in the head';
      } else {
        const pick = Math.floor(rng() * 8);
        if (pick === 0 && exits.length > 0) {
          const ex = exits[Math.floor(rng() * exits.length)];
          input = `Slip quietly toward ${ex.name}`;
        } else if (pick === 1) {
          input = 'I take aim at the phantom captain and shoot';
        } else if (pick === 2) {
          input = `Jam the pressure seal and overload the conduits in ${currentNode.name}`;
        } else if (pick === 3 && presentActorsBefore.length > 0) {
          const target = presentActorsBefore[0];
          const subj = otherLiveActor?.name ?? 'the syndicate boss';
          input = `I tell ${target.name} that ${subj} is betraying them so they fight`;
        } else if (pick === 4 && presentActorsBefore.length > 0) {
          const target = presentActorsBefore[0];
          input = `I blackmail ${target.name}`;
        } else if (pick === 5) {
          input = 'I patch my wounds and steady my nerves';
        } else if (pick === 6) {
          const flavors = [
            'I do a little dance in the corner',
            'I backflip so the ship explodes',
            'asdfghjkl 12345',
          ];
          input = flavors[Math.floor(rng() * flavors.length)];
          isNonsenseInput = true;
        } else {
          input = `Search ${currentNode.name} for hidden ledgers and blind spots`;
        }
      }

      const roll = forceDeathPhase ? 10 : Math.floor(rng() * 100) + 1;

      try {
        const contract = compileV3Action(before, input);
        const after = resolveV3Turn(before, contract, roll, input);
        const latestEntry = after.log[after.log.length - 1];
        const mutations = latestEntry?.mutations ?? [];

        // INV 1: INV_CREDIT_CONSERVATION
        if (!Number.isFinite(after.player.credits) || after.player.credits < 0) {
          recordViolation({
            invariant: 'INV_CREDIT_CONSERVATION',
            seed: spec.seed,
            cartridgeId: spec.cartridgeId,
            turn: step,
            input,
            expected: 'finite credits >= 0',
            actual: `credits=${after.player.credits}`,
          });
        }
        const creditGain = after.player.credits - before.player.credits;
        const emptyRoomAttack =
          presentActorsBefore.length === 0 && contract.stimulus === 'STRIKE';
        if (
          creditGain > 0 &&
          (emptyRoomAttack || contract.feasibility === 'SELF_TARGETED' || isNonsenseInput)
        ) {
          recordViolation({
            invariant: 'INV_CREDIT_CONSERVATION',
            seed: spec.seed,
            cartridgeId: spec.cartridgeId,
            turn: step,
            input,
            expected: 'zero credit gain on empty-room attack / self-harm / flavor input',
            actual: `+${creditGain} credits`,
          });
        }

        // INV 2: INV_VIT_BOUNDS
        if (
          !Number.isFinite(after.player.vitality) ||
          after.player.vitality < 0 ||
          after.player.vitality > after.player.maxVitality
        ) {
          recordViolation({
            invariant: 'INV_VIT_BOUNDS',
            seed: spec.seed,
            cartridgeId: spec.cartridgeId,
            turn: step,
            input,
            expected: `0 <= vitality <= ${after.player.maxVitality}`,
            actual: `vitality=${after.player.vitality}`,
          });
        }

        // INV 3: INV_NO_PHANTOM_COMBAT
        if (presentActorsBefore.length === 0) {
          const phantomLine = mutations.find((m) =>
            /traded blows|Cleared hostile resistance/i.test(m)
          );
          if (phantomLine) {
            recordViolation({
              invariant: 'INV_NO_PHANTOM_COMBAT',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input,
              expected: 'no combat exchange text when presentActors.length === 0',
              actual: phantomLine,
            });
          }
        }

        // INV 4: INV_NO_CONTRADICTORY_DELTAS
        const loweredSec = mutations.some((m) =>
          /security\s*\(-\d+|dropped security|blind spots\s*\(-\d+|security\s*->\s*\d+.*down|cutting security|slashing security/i.test(
            m
          ) || /hazard.*security/i.test(m)
        );
        const raisedSec = mutations.some((m) => /security tightened to \d+/i.test(m));
        if (loweredSec && raisedSec) {
          recordViolation({
            invariant: 'INV_NO_CONTRADICTORY_DELTAS',
            seed: spec.seed,
            cartridgeId: spec.cartridgeId,
            turn: step,
            input,
            expected: 'never log both security drop and security increase on same turn/room',
            actual: mutations.filter((m) => /security/i.test(m)).join(' | '),
          });
        }

        // INV 5: INV_NO_FREE_OWNERSHIP
        if (contract.stimulus === 'MANIPULATE_ENV') {
          const gainedOwnership =
            !before.player.ownedNodeIds.includes(currentNode.id) &&
            after.player.ownedNodeIds.includes(currentNode.id);
          const freeCrewUnlock = before.player.tier === 'STREET' && after.player.tier !== 'STREET';
          if (gainedOwnership || freeCrewUnlock) {
            recordViolation({
              invariant: 'INV_NO_FREE_OWNERSHIP',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input,
              expected: 'MANIPULATE_ENV never grants free room ownership or CREW tier unlock',
              actual: `ownedAdded=${gainedOwnership} tier=${before.player.tier}->${after.player.tier}`,
            });
          }
        }

        // INV 6: INV_GHOST_ACTORS
        const newEvents = after.world.history.slice(before.world.history.length);
        for (const ev of newEvents) {
          if (ev.id.startsWith('ev_death_')) continue;
          const initiatorId = ev.actorIds[0];
          if (initiatorId && deadOrCaptiveBefore.has(initiatorId)) {
            const st = deadOrCaptiveBefore.get(initiatorId);
            recordViolation({
              invariant: 'INV_GHOST_ACTORS',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input,
              expected: `${st} actor (${initiatorId}) never initiates off-screen events`,
              actual: `event ${ev.type}: ${ev.summary}`,
            });
          }
        }
        for (const actor of after.world.actors) {
          if (
            actor.status === 'CAPTIVE' &&
            actor.alive &&
            actor.locationId !== cartridge.detentionNodeId
          ) {
            recordViolation({
              invariant: 'INV_GHOST_ACTORS',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input,
              expected: `CAPTIVE actor ${actor.name} locked in ${cartridge.detentionNodeId}`,
              actual: `found at ${actor.locationId}`,
            });
          }
        }

        // INV 7: INV_CLOCK_BOUNDS (monotonic tick)
        if (after.world.tick <= before.world.tick) {
          recordViolation({
            invariant: 'INV_CLOCK_BOUNDS',
            seed: spec.seed,
            cartridgeId: spec.cartridgeId,
            turn: step,
            input,
            expected: `world.tick > ${before.world.tick}`,
            actual: `world.tick=${after.world.tick}`,
          });
        }

        // INV 8: INV_PERMADEATH_LEGACY
        if (after.player.vitality <= 0 || after.status === 'DEAD') {
          exercisedPermadeath = true;
          const lineageAdded = after.deadLineage.length === before.deadLineage.length + 1;
          const latestDead = after.deadLineage[after.deadLineage.length - 1];
          const stashExists = latestDead
            ? after.world.assets.some(
                (as) =>
                  as.id === latestDead.stashAssetId &&
                  as.locationId === latestDead.diedAtNodeId
              )
            : false;

          if (after.status !== 'DEAD' || !lineageAdded || !stashExists) {
            recordViolation({
              invariant: 'INV_PERMADEATH_LEGACY',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input,
              expected: 'status=DEAD, deadLineage+1, physical stash at deathNodeId',
              actual: `status=${after.status}, lineageAdded=${lineageAdded}, stashExists=${stashExists}`,
            });
          }

          // Spawn successor and verify continuity in the same mutated world
          const reborn = spawnLegacySuccessor(after, `Heir_${step}`, 'Fixer');
          const stashStillThere = latestDead
            ? reborn.world.assets.some((as) => as.id === latestDead.stashAssetId)
            : false;
          if (
            reborn.status !== 'ALIVE' ||
            reborn.deadLineage.length !== after.deadLineage.length ||
            reborn.world.tick !== after.world.tick ||
            !stashStillThere
          ) {
            recordViolation({
              invariant: 'INV_PERMADEATH_LEGACY',
              seed: spec.seed,
              cartridgeId: spec.cartridgeId,
              turn: step,
              input: 'spawnLegacySuccessor',
              expected: 'ALIVE successor with preserved deadLineage, tick, and map stash',
              actual: `status=${reborn.status}, lineage=${reborn.deadLineage.length}, tick=${reborn.world.tick}, stash=${stashStillThere}`,
            });
          }
          camp = reborn;
        } else {
          camp = after;
        }
      } catch (err) {
        recordViolation({
          invariant: 'INV_NO_UNCAUGHT_EXCEPTIONS',
          seed: spec.seed,
          cartridgeId: spec.cartridgeId,
          turn: step,
          input,
          expected: 'zero uncaught exceptions',
          actual: err instanceof Error ? err.message : String(err),
        });
      }

      if (violations.length === violationCountBefore) {
        cleanTurns += 1;
      }
    }

    if (!exercisedPermadeath) {
      recordViolation({
        invariant: 'INV_PERMADEATH_LEGACY',
        seed: spec.seed,
        cartridgeId: spec.cartridgeId,
        turn: 30,
        input: 'seed-end-check',
        expected: 'at least 1 permadeath + successor transition exercised',
        actual: 'player never reached 0 VIT during 30 turns',
      });
    }
  }

  return { cleanTurns, totalTurns, violations, invariantCounts };
}

function formatPlainTextReport(report: Omit<StressTestReport, 'plainTextReport'>): string {
  const lines: string[] = [];
  lines.push(
    `GAUNTLET: ${report.gauntletPassed}/${report.gauntletTotal} PASS | FUZZER: ${report.fuzzerCleanTurns}/${report.fuzzerTotalTurns} TURNS CLEAN | INVARIANT VIOLATIONS: ${report.invariantViolationCount} (${report.elapsedMs}ms)`
  );
  lines.push('');

  // Compact 1-line pass counts per category
  lines.push('--- SUITE A CATEGORY SCORES ---');
  for (const cat of report.gauntletCategories) {
    const tag = cat.passed === cat.total ? 'OK' : 'CRACK';
    lines.push(`[${tag}] ${cat.category}: ${cat.passed}/${cat.total}`);
  }

  const failedGauntlet = report.gauntletResults.filter((r) => !r.passed);
  lines.push('');
  lines.push(`--- SUITE A FAILURES (${failedGauntlet.length}) ---`);
  if (failedGauntlet.length === 0) {
    lines.push('None — all 35 adversarial cases passed.');
  } else {
    for (const f of failedGauntlet) {
      lines.push(
        `#${f.id} [${f.category}] ${f.label}\n` +
          `  in: "${f.input}"\n` +
          `  skel: "${f.skeleton}" | stim=${f.predictedStimulus ?? 'NONE'} (conf=${f.confidence}) | feas=${f.feasibility ?? 'NONE'}\n` +
          `  broke: ${f.reason}`
      );
    }
  }

  lines.push('');
  lines.push('--- SUITE B INVARIANT COUNTS (150 TURNS) ---');
  for (const inv of ALL_INVARIANTS) {
    const count = report.invariantCounts[inv];
    lines.push(`[${count === 0 ? 'OK' : 'FAIL'}] ${inv}: ${count} violation(s)`);
  }

  lines.push('');
  lines.push(`--- SUITE B VIOLATIONS (${report.violations.length}) ---`);
  if (report.violations.length === 0) {
    lines.push('None — 0 invariant violations across 150 turns.');
  } else {
    // Group by invariant and show up to 5 concrete examples per invariant so phone copy stays concise
    for (const inv of ALL_INVARIANTS) {
      const group = report.violations.filter((v) => v.invariant === inv);
      if (group.length === 0) continue;
      lines.push(`* ${inv} (${group.length} total):`);
      for (const sample of group.slice(0, 5)) {
        lines.push(
          `  [${sample.seed} T${sample.turn}] "${sample.input}" | exp: ${sample.expected} | got: ${sample.actual}`
        );
      }
      if (group.length > 5) {
        lines.push(`  ... +${group.length - 5} more ${inv} occurrences`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Pure synchronous automated Stress-Test & Invariant Fuzzer for Pocket Grimoire v3.
 * Executes Suite A (35 adversarial cases) + Suite B (5 seeds × 30 turns + permadeath = 150 turns).
 */
export function runFullStressTest(): StressTestReport {
  const t0 = performance.now();

  const gauntlet = runGauntletSuite();
  const fuzzer = runStatefulFuzzer();

  const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
  const gauntletPassed = gauntlet.results.filter((r) => r.passed).length;

  const partial: Omit<StressTestReport, 'plainTextReport'> = {
    elapsedMs,
    gauntletPassed,
    gauntletTotal: gauntlet.results.length,
    gauntletCategories: gauntlet.categories,
    gauntletResults: gauntlet.results,
    fuzzerCleanTurns: fuzzer.cleanTurns,
    fuzzerTotalTurns: fuzzer.totalTurns,
    invariantViolationCount: fuzzer.violations.length,
    invariantCounts: fuzzer.invariantCounts,
    violations: fuzzer.violations,
  };

  return {
    ...partial,
    plainTextReport: formatPlainTextReport(partial),
  };
}
