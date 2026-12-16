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

export interface LoadProgressUpdate {
  progress: number;
  text: string;
}

export interface WebLlmModelSpec {
  id: Exclude<LocalAiModelId, 'none'>;
  label: string;
  badge: string;
  sizeEstimate: string;
  note: string;
  isQwen3: boolean;
  backend: 'webgpu' | 'wasm';
}

export const WASM_FALLBACK_MODEL_ID = 'onnx-community/Qwen2.5-0.5B-Instruct' as const;

export const WEBLLM_MODELS: WebLlmModelSpec[] = [
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B Instruct',
    badge: 'WebGPU · Fast on Desktop / Supported GPUs',
    sizeEstimate: '~700 MB',
    note: 'Crisp, fast on-device WebGPU prose narrator with minimal memory footprint.',
    isQwen3: false,
    backend: 'webgpu',
  },
  {
    id: 'Qwen3-1.7B-q4f16_1-MLC',
    label: 'Qwen3 1.7B Instruct',
    badge: 'WebGPU · Richer Prose',
    sizeEstimate: '~1.1 GB',
    note: 'Richer tactile scene detail with thinking mode disabled for snappy turn latency.',
    isQwen3: true,
    backend: 'webgpu',
  },
  {
    id: WASM_FALLBACK_MODEL_ID,
    label: 'Mobile Safe · Qwen2.5 0.5B (CPU/WASM)',
    badge: 'Works Offline Without WebGPU',
    sizeEstimate: '~350 MB',
    note: 'Runs 100% offline on phone CPUs via WebAssembly when WebGPU is unavailable or unstable.',
    isQwen3: false,
    backend: 'wasm',
  },
];

export const WEBLLM_INFERENCE_CONFIG = {
  max_tokens: 190,
  wasm_max_tokens: 145,
  temperature: 0.68,
  repetition_penalty: 1.12,
  timeoutMs: 12_000,
  wasmTimeoutMs: 35_000,
} as const;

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

type WasmTextGenPipeline = (
  messages: Array<{ role: string; content: string }>,
  options?: Record<string, unknown>
) => Promise<unknown>;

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

function extractWasmText(output: unknown): string {
  const first = Array.isArray(output) ? output[0] : output;
  const generated = (first as { generated_text?: unknown } | undefined)?.generated_text;
  if (Array.isArray(generated) && generated.length > 0) {
    const last = generated[generated.length - 1] as { content?: unknown };
    return typeof last?.content === 'string' ? last.content : '';
  }
  return typeof generated === 'string' ? generated : '';
}

class WebLlmNarratorService {
  private engine: MinimalMlcEngine | null = null;
  private wasmPipeline: WasmTextGenPipeline | null = null;
  private activeBackend: 'webgpu' | 'wasm' | null = null;
  private loadedModelId: Exclude<LocalAiModelId, 'none'> | null = null;
  private loadingPromise: Promise<boolean> | null = null;
  private lastError: string | null = null;

  public isWebGpuSupported(): boolean {
    return typeof navigator !== 'undefined' && 'gpu' in navigator;
  }

  public async hasWorkingWebGpu(): Promise<boolean> {
    if (!this.isWebGpuSupported()) return false;
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      const adapter = await gpu?.requestAdapter();
      return Boolean(adapter);
    } catch {
      return false;
    }
  }

  public getLoadedModelId(): Exclude<LocalAiModelId, 'none'> | null {
    return this.loadedModelId;
  }

  public getActiveBackend(): 'webgpu' | 'wasm' | null {
    return this.activeBackend;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  private async loadWasmEngine(
    assignedModelId: Exclude<LocalAiModelId, 'none'>,
    onProgress?: (update: LoadProgressUpdate) => void,
    prefixNote?: string
  ): Promise<boolean> {
    try {
      onProgress?.({
        progress: 0.03,
        text: prefixNote
          ? `${prefixNote} Loading CPU/WASM fallback (Qwen2.5 0.5B)…`
          : 'Initializing CPU/WASM offline runtime (Qwen2.5 0.5B)…',
      });

      const transformers = await import('@huggingface/transformers');
      transformers.env.useWasmCache = true;
      transformers.env.allowLocalModels = false;

      const created = await transformers.pipeline(
        'text-generation',
        WASM_FALLBACK_MODEL_ID,
        {
          dtype: 'q4',
          device: 'wasm',
          progress_callback: (e: {
            status?: string;
            progress?: number;
            file?: string;
          }) => {
            if (e.status === 'progress_total' && typeof e.progress === 'number') {
              const pct = Math.max(0, Math.min(1, e.progress / 100));
              onProgress?.({
                progress: pct,
                text: `Downloading CPU/WASM weights… ${Math.round(pct * 100)}%`,
              });
            } else if (e.status === 'progress' && typeof e.progress === 'number') {
              const pct = Math.max(0, Math.min(0.99, e.progress / 100));
              onProgress?.({
                progress: pct,
                text: `Fetching ${e.file ?? 'model shard'} (${Math.round(pct * 100)}%)…`,
              });
            } else if (e.status === 'ready') {
              onProgress?.({
                progress: 1,
                text: 'CPU/WASM model cached and ready for Airplane Mode.',
              });
            }
          },
        }
      );

      this.wasmPipeline = created as unknown as WasmTextGenPipeline;
      this.engine = null;
      this.activeBackend = 'wasm';
      this.loadedModelId = assignedModelId;
      this.lastError = null;
      onProgress?.({
        progress: 1,
        text: 'Mobile Safe CPU/WASM Narrator ready (100% offline).',
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = `CPU/WASM init failed: ${msg}`;
      this.wasmPipeline = null;
      this.activeBackend = null;
      this.loadedModelId = null;
      onProgress?.({ progress: 0, text: this.lastError });
      return false;
    }
  }

  public async loadModel(
    modelId: Exclude<LocalAiModelId, 'none'>,
    onProgress?: (update: LoadProgressUpdate) => void
  ): Promise<boolean> {
    const spec = WEBLLM_MODELS.find((m) => m.id === modelId);
    const wantsWasm = spec?.backend === 'wasm' || modelId === WASM_FALLBACK_MODEL_ID;

    if (this.loadedModelId === modelId && (this.engine || this.wasmPipeline)) {
      onProgress?.({
        progress: 1,
        text:
          this.activeBackend === 'wasm'
            ? 'CPU/WASM model cached and ready offline.'
            : 'Model cached and ready in WebGPU memory.',
      });
      return true;
    }

    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.loadingPromise = (async () => {
      this.lastError = null;

      if (this.engine?.unload) {
        await this.engine.unload().catch(() => undefined);
      }
      this.engine = null;
      this.wasmPipeline = null;
      this.activeBackend = null;
      this.loadedModelId = null;

      // Direct CPU/WASM path (skips WebGPU entirely)
      if (wantsWasm) {
        return this.loadWasmEngine(modelId, onProgress);
      }

      // WebGPU path with automatic CPU/WASM fallback on missing adapter or GPU crash
      const hasGpu = await this.hasWorkingWebGpu();
      if (!hasGpu) {
        return this.loadWasmEngine(
          modelId,
          onProgress,
          'WebGPU adapter unavailable.'
        );
      }

      try {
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
        this.activeBackend = 'webgpu';
        this.loadedModelId = modelId;
        this.lastError = null;
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = `WebGPU failed (${msg})`;
        this.engine = null;
        return this.loadWasmEngine(
          modelId,
          onProgress,
          `WebGPU failed (${msg}).`
        );
      } finally {
        this.loadingPromise = null;
      }
    })();

    const result = await this.loadingPromise;
    this.loadingPromise = null;
    return result;
  }

  public async clearCache(): Promise<void> {
    if (this.engine?.unload) {
      await this.engine.unload().catch(() => undefined);
    }
    this.engine = null;
    this.wasmPipeline = null;
    this.activeBackend = null;
    this.loadedModelId = null;
    this.lastError = null;

    try {
      const { ModelRegistry } = await import('@huggingface/transformers');
      await ModelRegistry.clear_pipeline_cache('text-generation', WASM_FALLBACK_MODEL_ID, {
        dtype: 'q4',
        device: 'wasm',
      });
    } catch {
      // Ignore if Transformers cache was not populated yet
    }

    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => /webllm|mlc|tvm|wasm|transformers/i.test(k))
            .map((k) => caches.delete(k))
        );
      } catch {
        // Ignore storage permission issues
      }
    }
  }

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
      this.loadedModelId !== selectedModel ||
      campaign.status === 'dead' ||
      (!this.engine && !this.wasmPipeline)
    ) {
      return instantFallback();
    }

    const userPrompt = buildRollingStoryPrompt(fact, campaign, rawPlayerInput);

    // 1. CPU/WASM narration path
    if (this.activeBackend === 'wasm' && this.wasmPipeline) {
      try {
        const timeoutPromise = new Promise<null>((resolve) => {
          window.setTimeout(() => resolve(null), WEBLLM_INFERENCE_CONFIG.wasmTimeoutMs);
        });

        const output = await Promise.race([
          this.wasmPipeline(
            [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userPrompt },
            ],
            {
              max_new_tokens: WEBLLM_INFERENCE_CONFIG.wasm_max_tokens,
              temperature: WEBLLM_INFERENCE_CONFIG.temperature,
              do_sample: true,
              repetition_penalty: WEBLLM_INFERENCE_CONFIG.repetition_penalty,
            }
          ),
          timeoutPromise,
        ]);

        if (!output) return instantFallback();
        const content = extractWasmText(output);
        const cleaned = cleanProse(content, rawPlayerInput);
        if (!cleaned.valid) return instantFallback();
        return { narrative: cleaned.text, source: 'webllm' };
      } catch {
        return instantFallback();
      }
    }

    // 2. WebGPU (WebLLM) narration path
    if (!this.engine) return instantFallback();

    const spec = WEBLLM_MODELS.find((m) => m.id === selectedModel);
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

      if (!completion) return instantFallback();

      const content = completion.choices?.[0]?.message?.content ?? '';
      const cleaned = cleanProse(content, rawPlayerInput);
      if (!cleaned.valid) return instantFallback();

      return { narrative: cleaned.text, source: 'webllm' };
    } catch {
      return instantFallback();
    }
  }
}

export const webLlmNarrator = new WebLlmNarratorService();