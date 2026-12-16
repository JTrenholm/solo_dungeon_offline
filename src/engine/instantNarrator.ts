import type {
  CampaignState,
  IntentBucket,
  NpcThreatTag,
  TurnEventPacket,
  TurnFactCard,
} from '../types/game';
import { cleanProse } from './proseCleaner';

function withThe(phrase: string): string {
  const lower = phrase.trim().toLowerCase();
  if (/^(the|a|an|this|that|your|its)\b/.test(lower)) return lower;
  return `the ${lower}`;
}

/**
 * Formats a room hazard phrase so it ALWAYS reads cleanly and grammatically
 * inside prose sentences (never "grazing sudden waist-high undertow surge"
 * or "the a snapped iron crowbar").
 */
export function formatHazardForSentence(hazard: string): string {
  const clean = hazard.trim().replace(/\.$/, '');
  if (!clean) return 'rough, uneven footing';
  const lower = clean.toLowerCase();
  if (
    /^(a|an|the|this|that|some|loose|crumbling|slippery|broken|scattered|rising|cold|wet|swirling|flickering|spilled|hanging|snapped|slick|pooled|thick|jagged|rusted|shifting|uneven|sharp|deep|exposed|live|heavy|cracked|steep|narrow|open|frayed|leaking|low|flooded|rotten|sweeping|damp|gravel|sparks|steam)\b/.test(
      lower
    )
  ) {
    return lower;
  }
  return /^[aeiou]/.test(lower) ? `an ${lower}` : `a ${lower}`;
}

function firstGearItem(gear?: string): string {
  if (!gear) return 'sidearm';
  return gear.split(',')[0].trim().toLowerCase();
}

function pickVariant<T>(pool: T[], seed: number): T {
  const idx = Math.abs(seed) % pool.length;
  return pool[idx];
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'you', 'your', 'with', 'from', 'into', 'across', 'that', 'this'].includes(w));
}

/**
 * Prevents the same physical beat, hazard slip, flee line, or counter-turn sentence
 * from EVER printing twice in a single turn.
 */
function appendUniqueSentence(parts: string[], candidate: string | undefined): void {
  if (!candidate) return;
  const trimmed = candidate.trim();
  if (!trimmed) return;

  const normNew = trimmed.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (!normNew) return;

  const newTokens = new Set(normalizeTokens(trimmed));

  for (const existing of parts) {
    const normOld = existing.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    if (!normOld) continue;
    if (normOld === normNew || normOld.includes(normNew) || normNew.includes(normOld)) {
      return;
    }

    if (newTokens.size >= 4) {
      const oldTokens = new Set(normalizeTokens(existing));
      let overlap = 0;
      for (const tok of newTokens) {
        if (oldTokens.has(tok)) overlap += 1;
      }
      const denom = Math.min(newTokens.size, oldTokens.size);
      if (denom > 0 && overlap / denom >= 0.72) {
        return;
      }
    }
  }

  parts.push(trimmed);
}

/**
 * Describes an NPC's armed/unarmed status purely through physical props & posture.
 * NEVER outputs raw enum tags like UNARMED_CIVILIAN or ARMED_GUARD.
 */
export function describeArmedStatusPhysically(params: {
  name: string;
  role: string;
  threatTag: NpcThreatTag;
  gear?: string;
  activeBehavior?: string;
}): string {
  const { name, role, threatTag, gear, activeBehavior } = params;
  const mainItem = firstGearItem(gear);

  if (activeBehavior) {
    if (threatTag === 'UNARMED_CIVILIAN') {
      return `${name}, an unarmed ${role.toLowerCase()}, ${activeBehavior}`;
    }
    return `${name} ${activeBehavior}`;
  }

  if (threatTag === 'UNARMED_CIVILIAN') {
    return `${name}, empty-handed beside ${withThe(mainItem)}, watches the floor with tight shoulders`;
  }
  if (threatTag === 'IMPROVISED_DEFENDER') {
    return `${name} tests the weight of ${withThe(mainItem)} across both palms`;
  }
  if (threatTag === 'HEAVY_ENFORCER') {
    return `${name} plants wide boots across the lane with ${withThe(mainItem)} slung ready`;
  }
  return `${name} keeps a gloved hand resting on ${withThe(mainItem)}`;
}

function pickDialogueVerb(threatTag: NpcThreatTag, provoked: boolean, seed: number): string {
  if (provoked) {
    return pickVariant(
      threatTag === 'UNARMED_CIVILIAN'
        ? ['yelps', 'gasps', 'stammers', 'cries out']
        : threatTag === 'HEAVY_ENFORCER'
          ? ['growls', 'barks', 'roars', 'rasps']
          : ['snaps', 'hisses', 'spits out', 'barks'],
      seed
    );
  }
  return pickVariant(
    threatTag === 'UNARMED_CIVILIAN'
      ? ['whispers', 'mutters under their breath', 'murmurs', 'breathes out']
      : ['mutters flatly', 'grunts', 'answers low', 'says without turning'],
    seed
  );
}

function buildOverheardWatchLine(
  npc: { name: string; role: string; threatTag: NpcThreatTag },
  locName: string,
  seed: number
): string {
  if (npc.threatTag === 'UNARMED_CIVILIAN') {
    return pickVariant(
      [
        `"If the watch seals ${locName}, we're stuck down here till morning."`,
        `"Keep the lid shut—if anyone hears that latch, we're finished."`,
        `"Just take what fits in a coat and move before the shift turns."`,
      ],
      seed
    );
  }
  if (npc.threatTag === 'HEAVY_ENFORCER') {
    return pickVariant(
      [
        `"Nobody crosses ${locName} without my sign-off. Keep the lane clean."`,
        `"Sweep the corners again—I don't care if it's just rats."`,
        `"Hold the choke. If a shadow twitches, put it down."`,
      ],
      seed
    );
  }
  if (npc.threatTag === 'ARMED_GUARD') {
    return pickVariant(
      [
        `"Two minutes till relief. Stay awake and watch the side arch."`,
        `"Did you hear that? Could be the pipes—still, keep your iron loose."`,
        `"Command wants ${locName} locked tight once the bell turns."`,
      ],
      seed
    );
  }
  return pickVariant(
    [
      `"Keep an ear on the doorway—if boots hit the stairs, we bolt."`,
      `"Hands off the stash until the corridor goes quiet."`,
      `"Someone's been poking around ${locName} already. Stay sharp."`,
    ],
    seed
  );
}

function resolveBucketFromFact(fact: TurnFactCard): IntentBucket {
  if (fact.eventPacket?.intentBucket) return fact.eventPacket.intentBucket;
  if (fact.intentBucket) return fact.intentBucket;
  switch (fact.intentKind) {
    case 'observe':
    case 'search':
      return 'INSPECT_LISTEN';
    case 'move':
      return 'MOVE';
    case 'stealth':
      return 'SNEAK_POSITION';
    case 'parley':
      return 'SOCIAL';
    case 'recover':
      return 'USE_HEAL_RELOAD';
    case 'sabotage_lights':
    case 'craft':
    case 'rob':
      return 'MANIPULATE';
    case 'kidnap':
      return 'GRAPPLE_SHOVE';
    case 'combat':
    case 'betray':
      return 'ATTACK';
    default:
      return 'MANIPULATE';
  }
}

/**
 * Distinct, punchy action-specific opening beat for all 8 IntentBuckets across
 * Clean Hit / Mixed / Miss tiers. ZERO generic filler ("commit decisively",
 * "seize a cleaner angle", etc.).
 */
function buildBucketActionBeat(params: {
  bucket: IntentBucket;
  fact: TurnFactCard;
  packet?: TurnEventPacket;
  coverRef: string;
  hazardRef: string;
  lightRef: string;
  seed: number;
}): string {
  const { bucket, fact, packet, coverRef, hazardRef, lightRef, seed } = params;
  const tier = fact.outcomeTier ?? 'success';
  const isClean = tier === 'critical-success' || tier === 'success';
  const isMixed = tier === 'mixed';
  const targetName = packet?.targetName ?? fact.npcBeat?.name;
  const objName = packet?.targetObjectName;
  const verifiedGear = fact.directive?.verifiedItemUsed?.toLowerCase();

  // Flashy stunts NEVER read as stealthy or quiet
  if (fact.isStunt) {
    if (isClean) {
      return pickVariant(
        [
          `You hurl yourself clear of ${coverRef} and stick the landing across ${fact.locationName}, boots skidding loud past ${hazardRef} in full view of the room.`,
          `Momentum carries you cleanly through the stunt in ${fact.locationName}, slamming down past ${coverRef} and blowing every scrap of stealth.`,
        ],
        seed
      );
    }
    if (isMixed) {
      return `You scrape through the stunt inside ${fact.locationName}, hitting hard beside ${hazardRef} with your ribs heaving and your guard wide open.`;
    }
    return pickVariant(
      [
        `Mid-turn, your boot shears loose across ${hazardRef} and dumps you hard onto the open floor of ${fact.locationName}.`,
        `The stunt collapses immediately—your heel clips ${hazardRef} and throws you skidding out from ${coverRef} into plain sight.`,
      ],
      seed
    );
  }

  switch (bucket) {
    case 'GRAPPLE_SHOVE': {
      const foe = targetName ?? 'your opponent';
      if (isClean) {
        return pickVariant(
          [
            `You explode off ${coverRef}, drop your shoulder low, and drive straight into ${foe}'s chest—slamming them hard onto the floor beside ${hazardRef}.`,
            `Closing the gap in two strides, you hook ${foe}'s center of gravity and crash them down across ${fact.locationName} before they can set their boots.`,
            `You bull past ${coverRef} and smash into ${foe} at point-blank range, knocking the breath out of their ribs as they hit the deck.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `You crash into ${foe} and drag them off balance across ${hazardRef}, though an elbow clips your ribs and leaves you exposed in close quarters.`,
            `You collide hard with ${foe} past ${coverRef}, wrenching their stance crooked while your own footing skids loose in the open.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `You lunge out from ${coverRef} for ${foe}, but ${hazardRef} steals your traction and leaves your shoulder slamming into empty air.`,
          `Your tackle comes up half a stride short as ${foe} pivots clear, leaving you sprawled off balance in the open lane.`,
        ],
        seed
      );
    }

    case 'ATTACK': {
      const foe = targetName ?? 'the target';
      const weaponClause = verifiedGear ? `with ${withThe(verifiedGear)}` : 'at close range';
      if (isClean) {
        return pickVariant(
          [
            `You step past ${coverRef} ${weaponClause} and put a brutal, clean strike straight into ${foe} before they can square up.`,
            `Sightline clear under ${lightRef}, you snap forward ${weaponClause} and catch ${foe} hard across the guard.`,
            `You break from ${coverRef} ${weaponClause}, driving the hit squarely home into ${foe} across ${fact.locationName}.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `You drive the strike ${weaponClause} into ${foe}, drawing blood even as ${hazardRef} jars your follow-through and opens your flank.`,
            `Your hit lands on ${foe} under ${lightRef}, though the recoil pulls you off ${coverRef} and costs you clean cover.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `You whip clear of ${coverRef} ${weaponClause}, but the shot/swing tears wide past ${foe} as ${hazardRef} shifts under your heel.`,
          `Your strike against ${foe} misses its mark under ${lightRef}, leaving you overextended and exposed past ${coverRef}.`,
        ],
        seed
      );
    }

    case 'MANIPULATE': {
      const targetProp = objName ? withThe(objName) : 'the mechanism';
      const toolClause = verifiedGear ? `with ${withThe(verifiedGear)}` : 'by hand';
      if (fact.intentKind === 'sabotage_lights') {
        if (isClean) {
          return `You surge off ${coverRef} and smash ${targetProp} ${toolClause}—glass pops, sparks die, and ${fact.locationName} drops straight into pitch darkness.`;
        }
        if (isMixed) {
          return `You crack ${targetProp} ${toolClause} enough to kill the glare, though the bang echoes loud off every wall in ${fact.locationName}.`;
        }
        return `Your swing at ${targetProp} glances off the housing with a metallic clang, leaving the glare burning bright over your position.`;
      }
      if (isClean) {
        return pickVariant(
          [
            `Bracing beside ${coverRef}, you work ${targetProp} ${toolClause} until the latch snaps free with a solid mechanical clunk.`,
            `Under ${lightRef}, you lean your weight into ${targetProp} ${toolClause} and force it cleanly past its stop.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `You wrench ${targetProp} free ${toolClause}, though the shriek of metal carries across ${fact.locationName} and scrapes your knuckles raw.`,
            `${targetProp.charAt(0).toUpperCase() + targetProp.slice(1)} finally gives way ${toolClause}, loud enough to snap heads toward ${coverRef}.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `You heave against ${targetProp} ${toolClause}, but the housing jams stubbornly shut and sends a sharp clang ringing across ${fact.locationName}.`,
          `${targetProp.charAt(0).toUpperCase() + targetProp.slice(1)} refuses to budge ${toolClause}, jarring your wrist and blowing your cover beside ${coverRef}.`,
        ],
        seed
      );
    }

    case 'MOVE': {
      if (isClean) {
        return pickVariant(
          [
            `You sprint cleanly through the threshold into ${fact.locationName}, dropping hard behind ${coverRef} before anyone can lock your angle.`,
            `Driving past the pinch point, you clear ${hazardRef} and catch solid cover beside ${coverRef} inside ${fact.locationName}.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `You shoulder through into ${fact.locationName} at a rough clip, boots scraping loud across ${hazardRef} before you grab ${coverRef}.`,
            `You force your way across the threshold into ${fact.locationName}, breathing hard beside ${coverRef} with your flank momentarily exposed.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `Your break for the exit stalls hard—${hazardRef} catches your boot and leaves you pinned short of the doorway in ${fact.locationName}.`,
          `The lane slams shut in front of you; your heel skids on ${hazardRef} and throws you wide open near ${coverRef}.`,
        ],
        seed
      );
    }

    case 'SNEAK_POSITION': {
      if (isClean) {
        return pickVariant(
          [
            `You bleed every sound from your stride and melt along ${coverRef}, sliding past ${hazardRef} unseen under ${lightRef}.`,
            `Timing the shadow break, you shift silently behind ${coverRef} and take a tighter, cleaner firing lane across ${fact.locationName}.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `You reach tighter cover behind ${coverRef}, though a grit-scrape across ${hazardRef} makes heads twitch in the dim light.`,
            `You slip into the blind angle under ${lightRef}, trading dead silence for speed as loose debris shifts beneath your boot.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `Your weight shifts a fraction too fast—your boot kicks loud debris across ${hazardRef} and paints a bullseye on ${coverRef}.`,
          `Shadow runs out mid-step under ${lightRef}, leaving you caught out in the open lane beside ${hazardRef}.`,
        ],
        seed
      );
    }

    case 'SOCIAL': {
      const foe = targetName ?? 'the room';
      if (isClean) {
        return pickVariant(
          [
            `You hold steady across ${fact.locationName}, pitching your voice flat and dead-certain until ${foe}'s nerve cracks first.`,
            `Keeping your posture unreadable beside ${coverRef}, you press the leverage straight into ${foe} without blinking.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return pickVariant(
          [
            `Your words bite into ${foe} and buy you breathing room, though their jaw stays tight and suspicion thickens across ${fact.locationName}.`,
            `${foe} hesitates on your angle, giving half an inch while eyeing the lane for a trap.`,
          ],
          seed
        );
      }
      return pickVariant(
        [
          `${foe} doesn't buy a word of it—the room goes ice-cold under ${lightRef} and hands tighten around iron.`,
          `Your pitch rings hollow across ${fact.locationName}, hardening ${foe}'s expression immediately.`,
        ],
        seed
      );
    }

    case 'USE_HEAL_RELOAD': {
      const itemRef = verifiedGear ? withThe(verifiedGear) : 'your field kit';
      if (isClean) {
        return pickVariant(
          [
            `Tucked low behind ${coverRef}, you work ${itemRef} with practiced fingers—binding torn skin and steadying your pulse under ${lightRef}.`,
            `You drop behind ${coverRef}, cinch ${itemRef} tight, and force your breathing back under cold control.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return `You fumble ${itemRef} into place behind ${coverRef}, getting the worst patched while precious seconds burn off the clock.`;
      }
      return `Your hands slick with sweat behind ${coverRef}, ${itemRef} slips before you can finish and leaves you scrambling half-ready.`;
    }

    case 'INSPECT_LISTEN':
    default: {
      if (isClean) {
        return pickVariant(
          [
            `Hugging ${coverRef} under ${lightRef}, you comb the blind corners of ${fact.locationName} and pick out what everyone else missed.`,
            `You crouch low beside ${coverRef} and sweep the room's seams and shadow pockets until a fresh detail catches the light.`,
          ],
          seed
        );
      }
      if (isMixed) {
        return `You dig up a lead near ${coverRef} under ${lightRef}, though moving fast knocks a sharp scrape across ${hazardRef}.`;
      }
      return `You sweep past ${coverRef} too quickly, kicking noise across ${hazardRef} without turning up a clean lead.`;
    }
  }
}

/**
 * Clean, single-source-of-truth Scripted Fallback Narrator consuming `fact.eventPacket`.
 * - Distinct, punchy beats for all 8 IntentBuckets
 * - Appends ONE crisp enemy counter-turn beat from Step 5 (never contradicts prone/disarmed states)
 * - ZERO boilerplate filler ("You commit decisively", "You seize a cleaner angle")
 * - Strict deduplication so the same fail/hazard/flee sentence NEVER prints twice in one turn
 */
export function generateInstantNarration(
  fact: TurnFactCard,
  campaign: CampaignState
): string {
  const parts: string[] = [];
  const packet = fact.eventPacket;
  const coverRef = withThe(fact.cover);
  const hazardRef = formatHazardForSentence(fact.hazard);
  const lightRef = fact.lighting.trim().toLowerCase();
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId);
  const variantSeed =
    fact.turn * 11 +
    fact.locationName.length * 5 +
    (fact.actionSummary?.length ?? 0) * 3 +
    (fact.cover?.length ?? 0);

  // --- PATH A: NATURAL CONVERSATION (NO ROLL) ---
  if (fact.outcomeTier === 'free-action' && fact.isNaturalDialogue && fact.npcBeat) {
    const { name, gear, spokenLine, threatTag, role } = fact.npcBeat;
    const gearRef = firstGearItem(gear);
    const posture =
      threatTag === 'UNARMED_CIVILIAN'
        ? `keeps empty hands half-raised beside ${withThe(gearRef)}`
        : `rests loose knuckles near ${withThe(gearRef)}`;
    const verb = pickDialogueVerb(threatTag, false, variantSeed);

    appendUniqueSentence(
      parts,
      pickVariant(
        [
          `You lean just far enough past ${coverRef} to catch ${name}'s eye without drawing the rest of ${fact.locationName}.`,
          `Staying tucked against ${coverRef}, you pitch your voice low enough to reach ${name} over the hum of ${fact.locationName}.`,
          `You tap the edge of ${coverRef} once to pull ${name}'s gaze without giving up your angle.`,
        ],
        variantSeed
      )
    );
    appendUniqueSentence(
      parts,
      `The ${role.toLowerCase()} ${posture}, checks the doorway over one shoulder, and ${verb}: ${
        spokenLine ?? '"Keep your voice down—nothing stays secret in here for long."'
      }`
    );
    if (fact.actionableDetail) {
      appendUniqueSentence(parts, fact.actionableDetail);
    } else {
      appendUniqueSentence(
        parts,
        pickVariant(
          [
            `Under ${lightRef}, a cold draft carries the faint creak of hinges from the next passage.`,
            `Somewhere beyond the far arch, boots scrape once and pause.`,
            `Their gaze flickers toward the darker side lane—an opening if you move before the watch turns.`,
          ],
          variantSeed + 3
        )
      );
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH B: FREE OBSERVATION FROM COVER (NO ROLL, UNSEEN) ---
  if (fact.outcomeTier === 'free-action' && fact.intentKind === 'observe') {
    appendUniqueSentence(
      parts,
      pickVariant(
        [
          `You stay low behind ${coverRef} in ${fact.locationName}, breathing slow under ${lightRef} while you read every angle.`,
          `You hold motionless beside ${coverRef}, letting your eyes adjust to ${lightRef} across ${fact.locationName}.`,
          `From the blind edge of ${coverRef}, you trace every sightline across ${fact.locationName} under ${lightRef}.`,
        ],
        variantSeed
      )
    );

    if (fact.roomNpcs && fact.roomNpcs.length > 0) {
      const npcLines = fact.roomNpcs.slice(0, 2).map((n) =>
        describeArmedStatusPhysically({
          name: n.name,
          role: n.role,
          threatTag: n.threatTag,
          gear: n.gear,
          activeBehavior: n.activeBehavior,
        })
      );
      appendUniqueSentence(parts, `${npcLines.join('; ')}.`);

      // Overheard human line (never make monsters speak English, and NEVER emit unaware lines for ENGAGED foes)
      const speaker = fact.roomNpcs.find((n) => {
        const match = loc?.npcs.find((ln) => ln.name === n.name);
        return match ? match.entityType !== 'MONSTER' : true;
      });
      if (speaker) {
        const liveSpeaker = loc?.npcs.find((ln) => ln.name === speaker.name);
        const speakerEngaged =
          liveSpeaker?.awareness === 'ENGAGED' || fact.npcBeat?.awareness === 'ENGAGED';
        if (speakerEngaged) {
          const watchVerb = pickDialogueVerb(speaker.threatTag, true, variantSeed + 1);
          appendUniqueSentence(
            parts,
            `${speaker.name} keeps ${withThe(firstGearItem(speaker.gear))} tracked squarely onto ${coverRef} and ${watchVerb}: "I know you're still behind there—don't make me flush you out."`
          );
        } else {
          const watchVerb = pickDialogueVerb(speaker.threatTag, false, variantSeed + 1);
          const line = buildOverheardWatchLine(speaker, fact.locationName, variantSeed);
          appendUniqueSentence(
            parts,
            `Still unaware of you behind ${coverRef}, ${speaker.name} ${watchVerb}: ${line}`
          );
        }
      } else {
        const monsterEngaged = loc?.npcs.some(
          (ln) =>
            ln.entityType === 'MONSTER' && ln.status === 'ACTIVE' && ln.awareness === 'ENGAGED'
        );
        appendUniqueSentence(
          parts,
          monsterEngaged
            ? `Its eyes stay locked onto ${coverRef}, body coiled to spring the moment you shift.`
            : `Its attention drifts past ${coverRef}, leaving you unseen for the moment.`
        );
      }
    } else if (fact.npcBeat) {
      const beatEngaged = fact.npcBeat.awareness === 'ENGAGED';
      appendUniqueSentence(
        parts,
        beatEngaged
          ? `${fact.npcBeat.name} keeps a sharp watch trained straight on ${coverRef}.`
          : `${describeArmedStatusPhysically({
              name: fact.npcBeat.name,
              role: fact.npcBeat.role,
              threatTag: fact.npcBeat.threatTag,
              gear: fact.npcBeat.gear,
              activeBehavior: fact.npcBeat.tell,
            })}, unaware of you behind ${coverRef}.`
      );
    } else {
      appendUniqueSentence(
        parts,
        `The floor ahead lies deserted, with ${hazardRef} breaking up the footing between you and the far wall.`
      );
    }

    if (fact.actionableDetail) {
      appendUniqueSentence(parts, fact.actionableDetail);
    } else if (loc && loc.connections.length > 0) {
      const clearId = loc.connections.find((cid) => (loc.exitStatus[cid] ?? 'CLEAR') === 'CLEAR');
      const clearName = clearId
        ? campaign.locations.find((l) => l.id === clearId)?.name
        : undefined;
      if (clearName) {
        appendUniqueSentence(
          parts,
          `A dark draft curls through the open threshold toward ${clearName}, begging for a clean move.`
        );
      }
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH C: FREE MOVE OR FREE LOOT ---
  if (fact.outcomeTier === 'free-action') {
    if (fact.actionSummary.startsWith('move toward')) {
      appendUniqueSentence(
        parts,
        pickVariant(
          [
            `You cross the threshold into ${fact.locationName}, keeping low beside ${coverRef} under ${lightRef}.`,
            `You step through into ${fact.locationName} and duck behind ${coverRef}, skirting ${hazardRef}.`,
            `You shoulder past the entry into ${fact.locationName}, catching the chill of ${lightRef} as you settle near ${coverRef}.`,
            `You clear the doorway of ${fact.locationName} at a steady crouch, using ${coverRef} to break your silhouette against ${lightRef}.`,
          ],
          variantSeed
        )
      );

      if (fact.roomAtmosphere) {
        appendUniqueSentence(parts, fact.roomAtmosphere);
      }

      if (packet?.enemyCounterSummary) {
        const spoken = packet.enemyCounterSpokenLine;
        const counterLine = spoken
          ? `${packet.enemyCounterSummary.replace(/\.$/, '')}, snapping: ${spoken}`
          : packet.enemyCounterSummary;
        appendUniqueSentence(parts, counterLine);
      } else if (fact.npcBeat?.spokenLine) {
        appendUniqueSentence(
          parts,
          `${fact.npcBeat.name} ${fact.npcBeat.reaction}, snapping: ${fact.npcBeat.spokenLine}`
        );
      } else if (fact.roomNpcs && fact.roomNpcs.length > 0) {
        const first = fact.roomNpcs[0];
        appendUniqueSentence(
          parts,
          `${describeArmedStatusPhysically({
            name: first.name,
            role: first.role,
            threatTag: first.threatTag,
            gear: first.gear,
            activeBehavior: first.activeBehavior,
          })}.`
        );
      }

      if (fact.actionableDetail) {
        appendUniqueSentence(parts, fact.actionableDetail);
      }
    } else if (fact.actionSummary.includes('loot')) {
      appendUniqueSentence(
        parts,
        `You crouch beside ${coverRef} inside ${fact.locationName} and sweep the loose gear cleanly into your kit while the room stays quiet.`
      );
    } else {
      appendUniqueSentence(
        parts,
        `You hold behind ${coverRef} in ${fact.locationName}, taking stock under ${lightRef}.`
      );
      if (fact.actionableDetail) {
        appendUniqueSentence(parts, fact.actionableDetail);
      }
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH D: 6-STEP EVENT PACKET RESOLUTION (ALL 8 BUCKETS + ONE CRISP COUNTER-BEAT) ---
  const bucket = resolveBucketFromFact(fact);

  // Beat 1: Player's exact physical action (specific to the 8 buckets)
  if (fact.devilsBargainCost && fact.outcomeTier === 'mixed') {
    appendUniqueSentence(
      parts,
      `You force the opening inside ${fact.locationName} anyway, paying for the margin in scraped skin, noise, and lost seconds.`
    );
  } else {
    appendUniqueSentence(
      parts,
      buildBucketActionBeat({
        bucket,
        fact,
        packet,
        coverRef,
        hazardRef,
        lightRef,
        seed: variantSeed,
      })
    );
  }

  // Beat 2: Concrete physical outcome / room mutation (if distinct from Beat 1)
  if (packet?.physicalOutcome) {
    appendUniqueSentence(parts, packet.physicalOutcome);
  } else if (fact.physicalRoomShift) {
    appendUniqueSentence(parts, fact.physicalRoomShift);
  }

  // Beat 3: ONE crisp enemy counter-turn beat from Step 5 (never repeats panic/flee lines, never lets prone foes shoot)
  if (packet?.enemyCounterSummary) {
    const actorTag = packet.enemyCounterActor?.threatTag ?? fact.npcBeat?.threatTag ?? 'ARMED_GUARD';
    const isMonsterActor = packet.enemyCounterActor?.entityType === 'MONSTER';
    const spoken = !isMonsterActor ? packet.enemyCounterSpokenLine : undefined;

    if (spoken && !packet.enemyCounterSummary.includes(spoken)) {
      const verb = pickDialogueVerb(actorTag, true, variantSeed + 2);
      const base = packet.enemyCounterSummary.trim().replace(/\.$/, '');
      appendUniqueSentence(parts, `${base}, ${verb}: ${spoken}`);
    } else {
      appendUniqueSentence(parts, packet.enemyCounterSummary);
    }
  } else if (fact.npcBeat) {
    const { name, reaction, status, spokenLine, threatTag } = fact.npcBeat;
    const matchedEntity = loc?.npcs.find((n) => n.name === name);
    const isMonster = matchedEntity?.entityType === 'MONSTER';
    if (status === 'DEAD') {
      appendUniqueSentence(parts, `${name} ${reaction}.`);
    } else if (spokenLine && !isMonster) {
      const verb = pickDialogueVerb(threatTag, true, variantSeed);
      appendUniqueSentence(parts, `${name} ${reaction}, ${verb}: ${spokenLine}`);
    } else {
      appendUniqueSentence(parts, `${name} ${reaction}.`);
    }
  }

  // Optional concrete room shift if Step 4 produced an extra environmental change not covered above
  if (fact.physicalRoomShift) {
    appendUniqueSentence(parts, fact.physicalRoomShift);
  }

  // Evidence dropped on floor (skip if already mentioned in physicalOutcome/shift)
  const dropped = packet?.evidenceFound ?? fact.evidenceDropped;
  if (dropped) {
    const droppedTitle = dropped.split('(')[0].split(':')[0].trim();
    const alreadyNamed = parts.some((p) =>
      p.toLowerCase().includes(droppedTitle.toLowerCase())
    );
    if (!alreadyNamed && droppedTitle) {
      const lowerTitle = droppedTitle.toLowerCase();
      appendUniqueSentence(
        parts,
        pickVariant(
          [
            `${lowerTitle.charAt(0).toUpperCase() + lowerTitle.slice(1)} skids across the floor within arm's reach.`,
            `At your feet lies ${withThe(lowerTitle)}, free for the taking before the room settles.`,
          ],
          variantSeed
        )
      );
    }
  }

  // Wound & blood trail
  const woundText = packet?.woundInflicted ?? fact.woundDelta;
  if (woundText) {
    appendUniqueSentence(
      parts,
      `Sharp pain locks in—${woundText.toLowerCase()} slows every breath.`
    );
  } else if (fact.bloodTrailActive) {
    appendUniqueSentence(parts, `Dark drops from your wound streak the floor behind your boots.`);
  }

  // Offscreen patrol / faction movement cue
  const offscreen = packet?.offscreenCue ?? fact.offscreenEvent;
  if (offscreen) {
    appendUniqueSentence(parts, offscreen);
  }

  // Death / Death's Door
  if (campaign.status === 'dead' && campaign.epitaph) {
    parts.push(campaign.epitaph.join('\n'));
  } else if (fact.combatState === 'DEATHS_DOOR') {
    appendUniqueSentence(
      parts,
      `Your vision narrows at the edges—one final stand remains before the floor takes you.`
    );
  }

  const raw = parts.join(' ');
  const cleaned = cleanProse(raw);
  return cleaned.text || raw;
}
