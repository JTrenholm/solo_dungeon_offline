import type { LocationNode, PacingMode } from '../types/game';

export interface ProseSegment {
  text: string;
  isAnchor: boolean;
  anchorLabel?: string;
}

/**
 * Curated fallback tactile room props that frequently appear in grounded scenes
 * (e.g. "waxed case", "iron grate", "key ring", "shutter latch", "drainage grate").
 */
const TACTILE_OBJECT_FALLBACKS = [
  'bronze drainage grate',
  'service grate',
  'iron grate',
  'waxed scroll-case',
  'waxed case',
  'tarnished key ring',
  'shutter latch',
  'rusted sluice wheel',
  'flickering taper',
  'guttering lantern',
  'work lamp',
  'oilskin satchel',
  'brass compass',
  'pocket ledger',
  'folding table',
  'blast doors',
  'pressure bulkhead',
  'snapped iron crowbar',
  'bronze vault door',
  'bronze doors',
  'steel cranequin crossbow',
  'flechette carbine',
  'flintlock musket',
];

function normalizeCandidate(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/[.,;:!?]+$/, '')
    .trim();
}

/**
 * Extracts concrete physical objects/props present in the current room so
 * 2–3 mentioned in prose can be subtly highlighted without adding premade action buttons.
 */
export function extractRoomAnchors(location: LocationNode): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const push = (val?: string) => {
    if (!val) return;
    const clean = normalizeCandidate(val);
    if (clean.length < 4 || clean.length > 42) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  // 1. Concrete cover & hazards in this room
  location.cover.forEach((c) => push(c));
  location.hazards.forEach((h) => push(h));

  // 2. Physical clues & dropped loot in this room
  location.droppedLoot.filter((d) => !d.collected).forEach((d) => push(d.title));
  location.clues.forEach((c) => push(c.title));

  // 3. Visible NPC physical gear items
  location.npcs
    .filter((n) => n.status !== 'FLED')
    .forEach((n) => {
      n.gear.split(',').forEach((piece) => push(piece));
    });

  // 4. Tactile environmental anchors
  TACTILE_OBJECT_FALLBACKS.forEach((t) => push(t));

  // Sort longest first so multi-word objects ("stacked expedition crates") match cleanly before short pieces
  return out.sort((a, b) => b.length - a.length);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Splits a prose paragraph into plain text and up to `maxHighlights` (default 3)
 * subtle interactive room-object anchors. Skips text inside spoken dialogue quotes.
 */
export function segmentProseWithAnchors(
  prose: string,
  candidates: string[],
  maxHighlights = 3
): ProseSegment[] {
  if (!prose || candidates.length === 0 || maxHighlights <= 0) {
    return prose ? [{ text: prose, isAnchor: false }] : [];
  }

  // Track spoken quote spans ("...") so we only highlight descriptive narration, never NPC dialogue
  const quoteSpans: Array<[number, number]> = [];
  const quoteRe = /"[^"]*"|\u201c[^\u201d]*\u201d/g;
  let qMatch: RegExpExecArray | null;
  while ((qMatch = quoteRe.exec(prose)) !== null) {
    quoteSpans.push([qMatch.index, qMatch.index + qMatch[0].length]);
  }
  const insideQuote = (start: number, end: number) =>
    quoteSpans.some(([qs, qe]) => start < qe && end > qs);

  interface FoundSpan {
    start: number;
    end: number;
    label: string;
  }

  const found: FoundSpan[] = [];
  const usedLabels = new Set<string>();

  for (const candidate of candidates) {
    if (found.length >= maxHighlights) break;
    const key = candidate.toLowerCase();
    if (usedLabels.has(key)) continue;

    const re = new RegExp(`\\b${escapeRegExp(candidate)}\\b`, 'i');
    const match = re.exec(prose);
    if (!match) continue;

    const start = match.index;
    const end = start + match[0].length;
    if (insideQuote(start, end)) continue;

    const overlaps = found.some((f) => start < f.end && end > f.start);
    if (overlaps) continue;

    found.push({ start, end, label: candidate });
    usedLabels.add(key);
  }

  if (found.length === 0) {
    return [{ text: prose, isAnchor: false }];
  }

  found.sort((a, b) => a.start - b.start);

  const segments: ProseSegment[] = [];
  let cursor = 0;
  for (const span of found) {
    if (span.start > cursor) {
      segments.push({ text: prose.slice(cursor, span.start), isAnchor: false });
    }
    segments.push({
      text: prose.slice(span.start, span.end),
      isAnchor: true,
      anchorLabel: span.label,
    });
    cursor = span.end;
  }
  if (cursor < prose.length) {
    segments.push({ text: prose.slice(cursor), isAnchor: false });
  }

  return segments;
}

/**
 * Computes deliberate cinematic choreography timings per pacing mode.
 */
export function getChoreographyTimings(
  pacing: PacingMode,
  visualBoardActive: boolean
): {
  boardLeadInMs: number;
  baseCharDelayMs: number;
  charsPerTick: number;
  sentencePauseMs: number;
  tickSoundInterval: number;
} {
  if (pacing === 'instant') {
    return {
      boardLeadInMs: 0,
      baseCharDelayMs: 0,
      charsPerTick: 9999,
      sentencePauseMs: 0,
      tickSoundInterval: 0,
    };
  }
  if (pacing === 'snappy') {
    return {
      boardLeadInMs: visualBoardActive ? 180 : 0,
      baseCharDelayMs: 9,
      charsPerTick: 3,
      sentencePauseMs: 36,
      tickSoundInterval: 24,
    };
  }
  // Default: Cinematic mode
  return {
    boardLeadInMs: visualBoardActive ? 380 : 0,
    baseCharDelayMs: 20,
    charsPerTick: 1,
    sentencePauseMs: 110,
    tickSoundInterval: 11,
  };
}
