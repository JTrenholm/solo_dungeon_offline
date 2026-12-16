import type { LocalAiModelId, NpcThreatTag, TurnFactCard, CampaignState } from '../types/game';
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

const SYSTEM_PROMPT = `You are the grounded solo-RPG storyteller for Pocket Grimoire.
Write ONE seamless, tactile paragraph continuing the scene (3 to 5 tight sentences, second-person present tense "You").
HARD RULES:
- Continue directly from the Recent Story so dialogue, tension, and room details flow naturally.
- Obey the Code Brain Truth Lock strictly: never contradict roll outcomes, wounds, loot, deaths, NPC armed status, or lighting/noise.
- Include realistic, brief spoken dialogue in quotes whenever an NPC is addressed or reacts verbally.
- Describe armed/unarmed status physically (weapons, hands, posture). NEVER print code tags like ARMED_GUARD or UNARMED_CIVILIAN.
- NEVER echo or quote the player's raw typed text inside prose.
- NEVER mention numbers, stats, dice, HP, clocks, or JSON.
- End on a live sensory detail (a sound, movement, sightline, or physical opening) — NEVER end with "What do you do?".
- BANNED clichés: "shivers down your spine", "air crackles", "sense of dread", "testament to", "against all odds", "palpable tension", "deafening silence".`;

/**
 * Formats a compact Truth-Lock Fact Card (<120 tokens) with zero raw enum tags.
 */
export function buildCompactFactCardPrompt(fact: TurnFactCard): string {
  const lines = [
    `Room: ${fact.locationName} (${fact.worldName}) | Light: ${fact.lighting} | Noise: ${fact.noise} | Range: ${fact.distance}`,
    `Cover: ${fact.cover} | Hazard: ${fact.hazard} | State: ${fact.combatState}`,
    `Outcome: ${fact.outcomeTier ?? 'free-action'} | Beat: ${fact.actionSummary}`,
  ];
  if (fact.npcBeat) {
    const armedNote = describeNpcWeaponPhysically(fact.npcBeat.threatTag, fact.npcBeat.gear);
    lines.push(
      `NPC: ${fact.npcBeat.name} (${fact.npcBeat.role}, ${armedNote}, ${fact.npcBeat.status.toLowerCase()}) — ${fact.npcBeat.tell}; ${fact.npcBeat.reaction}`
    );
    if (fact.npcBeat.spokenLine) {
      lines.push(`Spoken cue: ${fact.npcBeat.spokenLine}`);
    }
  }
  if (fact.actionableDetail) {
    lines.push(`Detail: ${fact.actionableDetail}`);
  }
  if (fact.physicalRoomShift) {
    lines.push(`Shift: ${fact.physicalRoomShift}`);
  }
  if (fact.evidenceDropped) {
    lines.push(`Find: ${fact.evidenceDropped}`);
  }
  if (fact.woundDelta) {
    lines.push(`Wound: ${fact.woundDelta}`);
  }
  if (fact.offscreenEvent) {
    lines.push(`Nearby: ${fact.offscreenEvent}`);
  }
  return lines.join('\n');
}

/**
 * Builds the rolling-continuity prompt for Local WebLLM:
 * 1) Last 2–3 turns of actual story prose for narrative & dialogue continuity
 * 2) Player's exact typed move (for context, never verbatim quoting)
 * 3) Code Brain Truth Lock (exact mechanics, NPC armed descriptions, wounds, loot, room state)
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
  const roomCast =
    fact.roomNpcs && fact.roomNpcs.length > 0
      ? `Present now: ${fact.roomNpcs
          .slice(0, 3)
          .map(
            (n) =>
              `${n.name} (${n.role}, ${describeNpcWeaponPhysically(n.threatTag, n.gear)}) — ${n.activeBehavior}`
          )
          .join(' | ')}`
      : '';

  const sections = [
    recentProse ? `RECENT STORY:\n${recentProse}` : '',
    rawPlayerInput?.trim()
      ? `PLAYER MOVE (do not quote verbatim): ${rawPlayerInput.trim()}`
      : '',
    `CODE BRAIN TRUTH LOCK:\n${truthLock}${roomCast ? `\n${roomCast}` : ''}`,
    `Continue the scene in 1 grounded paragraph (3-5 sentences, second-person present):`,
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
