import type {
  CampaignState,
  LocalAiModelId,
  NpcAwareness,
  NpcPosture,
  NpcThreatTag,
  TurnFactCard,
} from '../types/game';
import { cleanProse } from '../engine/proseCleaner';
import { generateInstantNarration } from '../engine/instantNarrator';

export interface WebLlmModelSpec {
  id: Exclude<LocalAiModelId, 'none'>;
  label: string;
  badge: string;
  sizeEstimate: string;
  note: string;
  isQwen3: boolean;
}

export const WEBLLM_MODELS: WebLlmModelSpec[] = [
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B Instruct',
    badge: 'Fastest · Recommended for Phones',
    sizeEstimate: '~700 MB',
    note: 'Crisp, fast on-device WebGPU prose narrator with minimal memory footprint.',
    isQwen3: false,
  },
  {
    id: 'Qwen3-1.7B-q4f16_1-MLC',
    label: 'Qwen3 1.7B Instruct',
    badge: 'Richer Prose',
    sizeEstimate: '~1.1 GB',
    note: 'Richer tactile scene detail with thinking mode disabled for snappy turn latency.',
    isQwen3: true,
  },
];

export interface LoadProgressUpdate {
  progress: number; // 0..1
  text: string;
}

export const WEBLLM_INFERENCE_CONFIG = {
  max_tokens: 190,
  temperature: 0.68,
  repetition_penalty: 1.12,
  timeoutMs: 12_000,
} as const;

// Keep engine typed lightly so @mlc-ai/web-llm is dynamically imported only when invoked
interface MinimalMlcEngine {
  chat: {
    completions: {
      create: (req: Record<string, unknown>) => Promise<{
        choices?: Array<{ message?: { content?: string | null } }>;
      }>;
    };
  };
  unload?: () => Promise<void>;
}

function describeNpcWeaponPhysically(threatTag: NpcThreatTag, gear?: string): string {
  const firstItem = gear ? gear.split(',')[0].trim().toLowerCase() : '';
  if (threatTag === 'UNARMED_CIVILIAN') {
    return firstItem ? `unarmed, holding ${firstItem}` : 'unarmed';
  }
  if (threatTag === 'IMPROVISED_DEFENDER') {
    return firstItem ? `carrying improvised ${firstItem}` : 'carrying an improvised tool';
  }
  if (threatTag === 'HEAVY_ENFORCER') {
    return firstItem ? `armored and armed with ${firstItem}` : 'heavily armed';
  }
  return firstItem ? `armed with ${firstItem}` : 'armed';
}

function describeNpcStatePhysically(
  awareness?: NpcAwareness,
  posture?: NpcPosture
): string {
  const awareLabel =
    awareness === 'ENGAGED'
      ? 'locked in combat'
      : awareness === 'SUSPICIOUS'
        ? 'wary and alert'
        : 'unaware';
  const postureLabel =
    posture === 'PRONE'
      ? 'knocked flat on the floor'
      : posture === 'DISARMED'
        ? 'disarmed'
        : posture === 'GRAPPLED'
          ? 'pinned in a grapple'
          : posture === 'IN_COVER'
            ? 'hunkered behind cover'
            : 'on their feet';
  return `${awareLabel}, ${postureLabel}`;
}

const SYSTEM_PROMPT = `You are a tight, grounded thriller novelist narrating Pocket Grimoire.
Write ONE gritty paragraph continuing the scene (3 to 5 taut sentences, second-person present tense "You").
MANDATORY 3-BEAT RHYTHM EVERY TURN:
1. Immediate physical action & tactile consequence matching the Event Packet (exact tackle, strike, broken latch, cut power, or stealth move).
2. Visible room/NPC shift matching the exact Enemy Counter-Turn (if knocked prone or disarmed, they scramble or dive for their weapon—NEVER have them shoot on the same beat!).
3. A sharp spoken line in quotes (only if an active human speaks) OR an immediate physical threat/opening hook pulling the player into their next move.
HARD RULES:
- Continue directly from Recent Story so combat memory, postures, broken doors, and dialogue continuity NEVER reset.
- Obey the Event Packet & Truth Lock strictly: only depict verified items, present NPCs/monsters, exact postures/awareness, wounds, drops, and lighting/noise.
- Weave visible props and passages naturally into prose — NEVER write inventory recaps or exit checklists.
- Describe armed/unarmed status and posture physically (hands, stance, steel, flat on the deck). NEVER print code tags like ARMED_GUARD, UNARMED_CIVILIAN, GRAPPLE_SHOVE, or PRONE.
- NEVER echo or quote the player's raw typed text inside prose.
- NEVER mention numbers, stats, dice, HP, clocks, parenthetical status tags like (clear)/(guarded)/(locked), or JSON.
- BANNED dry filler & clichés: "you commit decisively", "you seize a cleaner angle", "you succeed at your move", "routes branch toward", "exits lead toward", "you notice", "clutches only", "now within reach", "what do you do?", "shivers down your spine", "air crackles", "sense of dread", "testament to", "against all odds", "palpable tension", "deafening silence".`;

/**
 * Formats a compact Truth-Lock Fact Card & TurnEventPacket (<160 tokens) with zero raw enum leakage in prose rules.
 */
export function buildCompactFactCardPrompt(fact: TurnFactCard): string {
  const packet = fact.eventPacket;
  const lines = [
    `Room: ${fact.locationName} (${fact.worldName}) | Light: ${fact.lighting} | Noise: ${fact.noise} | Range: ${fact.distance}`,
    `Cover: ${fact.cover} | Hazard: ${fact.hazard} | Combat State: ${fact.combatState}`,
    `Outcome: ${fact.outcomeTier ?? 'free-action'} | Action: ${packet?.playerActionSummary ?? fact.actionSummary}`,
  ];

  if (packet) {
    lines.push(`Intent: ${packet.intentBucket} | Approach: ${packet.approach}`);
    if (packet.targetName) {
      lines.push(`Target Entity: ${packet.targetName}`);
    }
    if (packet.targetObjectName) {
      lines.push(`Target Object: ${packet.targetObjectName}`);
    }
    if (packet.physicalOutcome) {
      lines.push(`Physical Outcome: ${packet.physicalOutcome}`);
    }
    if (packet.stateChanges.length > 0) {
      lines.push(`Verified Changes: ${packet.stateChanges.slice(0, 5).join('; ')}`);
    }
    if (packet.enemyCounterSummary) {
      const actorState = packet.enemyCounterActor
        ? ` [${describeNpcStatePhysically(
            packet.enemyCounterActor.awareness,
            packet.enemyCounterActor.posture
          )}]`
        : '';
      lines.push(`Enemy Counter-Turn${actorState}: ${packet.enemyCounterSummary}`);
    }
    if (packet.enemyCounterSpokenLine) {
      lines.push(`Enemy Spoken Cue: ${packet.enemyCounterSpokenLine}`);
    }
  } else if (fact.npcBeat) {
    const armedNote = describeNpcWeaponPhysically(fact.npcBeat.threatTag, fact.npcBeat.gear);
    const stateNote = describeNpcStatePhysically(fact.npcBeat.awareness, fact.npcBeat.posture);
    lines.push(
      `NPC: ${fact.npcBeat.name} (${fact.npcBeat.role}, ${armedNote}, ${stateNote}, ${fact.npcBeat.status.toLowerCase()}) — ${fact.npcBeat.tell}; ${fact.npcBeat.reaction}`
    );
    if (fact.npcBeat.spokenLine) {
      lines.push(`Spoken cue: ${fact.npcBeat.spokenLine}`);
    }
  }

  if (fact.actionableDetail) {
    lines.push(`Detail: ${fact.actionableDetail}`);
  }
  if (fact.physicalRoomShift && fact.physicalRoomShift !== packet?.physicalOutcome) {
    lines.push(`Room Shift: ${fact.physicalRoomShift}`);
  }
  const found = packet?.evidenceFound ?? fact.evidenceDropped;
  if (found) {
    lines.push(`Find: ${found}`);
  }
  const wound = packet?.woundInflicted ?? fact.woundDelta;
  if (wound) {
    lines.push(`Wound: ${wound}`);
  }
  const offscreen = packet?.offscreenCue ?? fact.offscreenEvent;
  if (offscreen) {
    lines.push(`Nearby: ${offscreen}`);
  }
  return lines.join('\n');
}

/**
 * Builds the rolling-continuity prompt for Local WebLLM:
 * 1) Last 2–3 turns of actual story prose for seamless narrative & combat continuity
 * 2) Player's exact typed move (context only, never verbatim quoting)
 * 3) Compact TurnEventPacket + live NPC awareness/posture + Code Brain Truth Lock
 */
export function buildRollingStoryPrompt(
  fact: TurnFactCard,
  campaign: CampaignState,
  rawPlayerInput?: string
): string {
  const recentEntries = campaign.log.slice(-3);
  const recentProse = recentEntries
    .map((entry) => {
      const compact = entry.narrative.replace(/\s+/g, ' ').trim();
      const clipped = compact.length > 340 ? `${compact.slice(0, 337)}...` : compact;
      return `Turn ${entry.turn} (${entry.locationName}): ${clipped}`;
    })
    .join('\n');

  const truthLock = buildCompactFactCardPrompt(fact);
  const activeLoc = campaign.locations.find((l) => l.id === campaign.currentLocationId);
  const liveNpcs = activeLoc
    ? activeLoc.npcs.filter((n) => n.status === 'ACTIVE' || n.status === 'CAPTIVE')
    : [];

  const roomCast =
    liveNpcs.length > 0
      ? `Live Room Actors: ${liveNpcs
          .slice(0, 3)
          .map(
            (n) =>
              `${n.name} (${n.entityType === 'MONSTER' ? (n.species ?? n.role) : n.role}, ${describeNpcWeaponPhysically(
                n.threatTag,
                n.gear
              )}, ${describeNpcStatePhysically(n.awareness, n.posture)})`
          )
          .join(' | ')}`
      : fact.roomNpcs && fact.roomNpcs.length > 0
        ? `Present now: ${fact.roomNpcs
            .slice(0, 3)
            .map(
              (n) =>
                `${n.name} (${n.role}, ${describeNpcWeaponPhysically(n.threatTag, n.gear)}) — ${n.activeBehavior}`
            )
            .join(' | ')}`
        : '';

  const directiveLines: string[] = [];
  if (fact.directive) {
    const d = fact.directive;
    directiveLines.push(
      d.verifiedItemUsed
        ? `Verified Item Used: ${d.verifiedItemUsed}`
        : `Carried Gear: ${campaign.inventory.length > 0 ? campaign.inventory.join(', ') : 'None (unarmed)'}`
    );
    if (d.verifiedTarget) {
      directiveLines.push(
        `Verified Target: ${d.verifiedTarget.name} (${d.verifiedTarget.role}, ${d.verifiedTarget.status.toLowerCase()})`
      );
    }
    if (d.verifiedExit) {
      directiveLines.push(
        `Verified Exit: ${d.verifiedExit.name} (${d.verifiedExit.status.toLowerCase()})`
      );
    }
    if (d.narratorInstructions.length > 0) {
      directiveLines.push(`Directive Rules: ${d.narratorInstructions.join(' ')}`);
    }
  }

  const sections = [
    recentProse ? `RECENT STORY:\n${recentProse}` : '',
    rawPlayerInput?.trim()
      ? `PLAYER MOVE (do not quote verbatim): ${rawPlayerInput.trim()}`
      : '',
    directiveLines.length > 0 ? `ENGINE DIRECTIVE:\n${directiveLines.join('\n')}` : '',
    `CODE BRAIN TRUTH LOCK:\n${truthLock}${roomCast ? `\n${roomCast}` : ''}`,
    `Write 1 gritty thriller paragraph (3-5 sentences, second-person present) narrating the exact physical outcome and enemy counter-turn without inventing contradictions:`,
  ].filter(Boolean);

  return sections.join('\n\n');
}

class WebLlmNarratorService {
  private engine: MinimalMlcEngine | null = null;
  private loadedModelId: Exclude<LocalAiModelId, 'none'> | null = null;
  private loadingPromise: Promise<boolean> | null = null;

  public isWebGpuSupported(): boolean {
    return typeof navigator !== 'undefined' && 'gpu' in navigator;
  }

  public getLoadedModelId(): Exclude<LocalAiModelId, 'none'> | null {
    return this.loadedModelId;
  }

  /**
   * Loads & caches a WebLLM model in browser storage (cross-origin fetches bypass our SW cleanly).
   */
  public async loadModel(
    modelId: Exclude<LocalAiModelId, 'none'>,
    onProgress?: (update: LoadProgressUpdate) => void
  ): Promise<boolean> {
    if (!this.isWebGpuSupported()) {
      return false;
    }
    if (this.engine && this.loadedModelId === modelId) {
      onProgress?.({ progress: 1, text: 'Model cached and ready in WebGPU memory.' });
      return true;
    }
    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.loadingPromise = (async () => {
      try {
        if (this.engine?.unload) {
          await this.engine.unload().catch(() => undefined);
          this.engine = null;
          this.loadedModelId = null;
        }

        const webllm = await import('@mlc-ai/web-llm');
        const created = await webllm.CreateMLCEngine(modelId, {
          initProgressCallback: (report: { progress: number; text: string }) => {
            onProgress?.({
              progress: Math.max(0, Math.min(1, report.progress ?? 0)),
              text: report.text ?? 'Downloading model weights…',
            });
          },
        });

        this.engine = created as unknown as MinimalMlcEngine;
        this.loadedModelId = modelId;
        return true;
      } catch {
        this.engine = null;
        this.loadedModelId = null;
        return false;
      } finally {
        this.loadingPromise = null;
      }
    })();

    return this.loadingPromise;
  }

  /**
   * Unloads active WebGPU model and clears cached WebLLM browser CacheStorage / IndexedDB entries.
   */
  public async clearCache(): Promise<void> {
    if (this.engine?.unload) {
      await this.engine.unload().catch(() => undefined);
    }
    this.engine = null;
    this.loadedModelId = null;

    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => /webllm|mlc|tvm|wasm/i.test(k))
            .map((k) => caches.delete(k))
        );
      } catch {
        // Ignore storage permission issues
      }
    }
  }

  /**
   * Generates turn narration using loaded WebLLM model with rolling story continuity,
   * strict 12-second failsafe, and Anti-Slop proseCleaner validation, falling back seamlessly to Instant Mode.
   */
  public async narrateTurn(
    fact: TurnFactCard,
    campaign: CampaignState,
    selectedModel: LocalAiModelId,
    rawPlayerInput?: string
  ): Promise<{ narrative: string; source: 'webllm' | 'instant' }> {
    const instantFallback = () => ({
      narrative: generateInstantNarration(fact, campaign),
      source: 'instant' as const,
    });

    if (
      selectedModel === 'none' ||
      !this.engine ||
      this.loadedModelId !== selectedModel ||
      campaign.status === 'dead'
    ) {
      return instantFallback();
    }

    const spec = WEBLLM_MODELS.find((m) => m.id === selectedModel);
    const userPrompt = buildRollingStoryPrompt(fact, campaign, rawPlayerInput);

    const requestPayload: Record<string, unknown> = {
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: WEBLLM_INFERENCE_CONFIG.max_tokens,
      temperature: WEBLLM_INFERENCE_CONFIG.temperature,
      repetition_penalty: WEBLLM_INFERENCE_CONFIG.repetition_penalty,
      ...(spec?.isQwen3 ? { extra_body: { enable_thinking: false } } : {}),
    };

    try {
      const timeoutPromise = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), WEBLLM_INFERENCE_CONFIG.timeoutMs);
      });

      const completion = await Promise.race([
        this.engine.chat.completions.create(requestPayload),
        timeoutPromise,
      ]);

      if (!completion) {
        return instantFallback();
      }

      const content = completion.choices?.[0]?.message?.content ?? '';
      const cleaned = cleanProse(content, rawPlayerInput);
      if (!cleaned.valid) {
        return instantFallback();
      }

      return { narrative: cleaned.text, source: 'webllm' };
    } catch {
      return instantFallback();
    }
  }
}

export const webLlmNarrator = new WebLlmNarratorService();
