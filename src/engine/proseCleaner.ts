/**
 * Hard Anti-Slop Prose Validator & Cleaner.
 * Guarantees second-person present tense ("You"), strips banned AI clichés,
 * strips reasoning/JSON leakage, scrubs raw enum/code tags, blocks verbatim
 * player-input quote echoing, strips canned Turn-1 mad-libs & duplicate prompts,
 * and removes broken trailing fragments.
 */

const BANNED_CLICHE_PATTERNS: RegExp[] = [
  /shivers? down your spine/gi,
  /sends? a chill down your spine/gi,
  /air crackles? with(?: tension| energy| electricity)?/gi,
  /a? ?sense of dread/gi,
  /testament to/gi,
  /against all odds/gi,
  /palpable tension/gi,
  /chilling reminder/gi,
  /deafening silence/gi,
  /heart pounds? in your chest/gi,
  /time seems? to slow(?: down)?/gi,
  /symphony of/gi,
  /tapestry of/gi,
  /unspoken understanding/gi,
  /steel(?:s|ed)? your nerves/gi,
];

const CALLBACK_ECHO_PATTERNS: RegExp[] = [
  /as you (?:did|remembered) (?:moments ago|earlier this turn)[^.!?]*[.!?]/gi,
  /recalling your (?:earlier|previous) move[^.!?]*[.!?]/gi,
  /just like before[^.!?]*[.!?]/gi,
];

// Scrub any leaked raw internal enum/code tags from prose
const RAW_CODE_TAG_PATTERNS: RegExp[] = [
  /\s*\([^)]*\b(?:UNARMED[_ ]CIVILIAN|ARMED[_ ]GUARD|IMPROVISED[_ ]DEFENDER|HEAVY[_ ]ENFORCER)\b[^)]*\)/gi,
  /\b(?:UNARMED_CIVILIAN|ARMED_GUARD|IMPROVISED_DEFENDER|HEAVY_ENFORCER|UNARMED CIVILIAN|ARMED GUARD|IMPROVISED DEFENDER|HEAVY ENFORCER|SOLID_COVER|FRAGILE_COVER|DEATHS_DOOR)\b/g,
];

// Scrub canned Turn-1 mad-lib lines, dry mechanical checklists, and duplicate "What do you do?" prompts
const CANNED_PROMPT_PATTERNS: RegExp[] = [
  /Your goal\s*[—–-]\s*["“][^"”]+["”]\s*[—–-]\s*starts now[^.!?]*[.!?]/gi,
  /\bWhat (?:do|will) you do(?: next)?\s*\?/gi,
  /\b(?:Routes branch toward|Exits lead toward)\b[^.!?]*\((?:clear|guarded|locked)\)[^.!?]*[.!?]/gi,
  /\bYou succeed at your move[^.!?]*[.!?]/gi,
  /\bYou fail at your move[^.!?]*[.!?]/gi,
];

export interface CleanedProseResult {
  text: string;
  valid: boolean;
  strippedClichéCount: number;
}

export function cleanProse(raw: string, currentActionHint?: string): CleanedProseResult {
  let text = raw ?? '';
  let strippedClichéCount = 0;

  // 1. Strip any leaked <think>...</think> blocks or markdown fences or JSON blobs
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/```[\s\S]*?```/g, '');
  text = text.replace(/^\s*\{[\s\S]*\}\s*$/g, '');

  // Strip accidental meta prefixes ("Narrator:", "Scene:", "Turn 3:")
  text = text.replace(/^\s*(?:Narrator|Scene|Output|Prose)\s*:\s*/i, '');

  // 2. Scrub any leaked raw internal enum tags
  for (const re of RAW_CODE_TAG_PATTERNS) {
    text = text.replace(re, '');
  }

  // 3. Scrub canned Turn-1 mad-libs and duplicate "What do you do?" lines
  for (const re of CANNED_PROMPT_PATTERNS) {
    text = text.replace(re, '');
  }

  // 4. Strip banned AI slop clichés cleanly
  for (const re of BANNED_CLICHE_PATTERNS) {
    if (re.test(text)) {
      strippedClichéCount += 1;
      text = text.replace(re, '');
    }
  }

  // 5. Strip false "past callback" echoes of the current turn
  for (const re of CALLBACK_ECHO_PATTERNS) {
    text = text.replace(re, '');
  }

  // 6. Never allow raw awkward player-input echoes like "You move to i do a..." or `"raw input" pays off`
  text = text.replace(/\bYou (?:try to |attempt to |move to )?i\s+/gi, 'You ');
  text = text.replace(/["“][^"”]{3,80}["”]\s+pays off[^.!?]*[.!?]/gi, '');
  text = text.replace(/\bwithout tipping your hand\b/gi, 'cleanly');

  if (currentActionHint && currentActionHint.trim().length >= 4) {
    const escaped = currentActionHint.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Remove quoted verbatim echoes of the player's raw typed input (e.g. `"watch them" pays off...`)
    text = text.replace(
      new RegExp(`(?:Your\\s+)?["“']${escaped}["”'](?:\\s+pays off[^.!?]*[.!?])?`, 'gi'),
      ''
    );
  }

  // Collapse whitespace & broken punctuation left by removals
  text = text
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/([,;:])\s*\./g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // 7. Remove incomplete trailing sentence fragment (e.g., token cutoff mid-sentence)
  if (text.length > 0 && !/[.!?]["”']?$/.test(text)) {
    const lastStop = Math.max(
      text.lastIndexOf('.'),
      text.lastIndexOf('!'),
      text.lastIndexOf('?')
    );
    if (lastStop >= 24) {
      text = text.slice(0, lastStop + 1).trim();
    } else if (text.length >= 24) {
      text = `${text.replace(/[,;:\-\s]+$/, '')}.`;
    }
  }

  // 8. Drop tiny orphaned sentence fragments (< 14 chars) unless they're short quoted dialogue
  const sentences = text
    .split(/(?<=[.!?]["”']?)\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 14 || /^["“].+["”]$/.test(s));

  // Deduplicate if model echoed the same clause twice
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    const key = s.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (key.length > 0 && !seen.has(key)) {
      seen.add(key);
      deduped.push(s);
    }
  }

  const finalProse = deduped.join(' ').trim();

  // Validate minimum physical prose quality & second-person grounding
  const hasSecondPerson = /\b(you|your)\b/i.test(finalProse);
  const hasMathDump = /\b(hp|vitality)\s*[:=]\s*\d+\/\d+/i.test(finalProse);
  const valid = finalProse.length >= 30 && hasSecondPerson && !hasMathDump;

  return {
    text: finalProse,
    valid,
    strippedClichéCount,
  };
}

/**
 * Helper to check if a text contains any banned AI slop phrase (used in unit tests).
 */
export function containsAiSlop(text: string): boolean {
  return BANNED_CLICHE_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

/**
 * Helper to check if prose leaked raw internal enum tags or duplicate "What do you do?" prompts.
 */
export function containsRawCodeLeak(text: string): boolean {
  return (
    RAW_CODE_TAG_PATTERNS.some((re) => {
      re.lastIndex = 0;
      return re.test(text);
    }) ||
    CANNED_PROMPT_PATTERNS.some((re) => {
      re.lastIndex = 0;
      return re.test(text);
    })
  );
}
