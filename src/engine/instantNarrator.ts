import type { CampaignState, NpcThreatTag, TurnFactCard } from '../types/game';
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
  if (/^(a|an|the|this|that|some|loose|crumbling|slippery|broken|scattered|rising|cold|wet|swirling|flickering|spilled|hanging|snapped|slick|pooled|thick|jagged|rusted|shifting|uneven|sharp|deep|exposed|live|heavy|cracked|steep|narrow|open|frayed|leaking|low|flooded|rotten|sweeping|damp|gravel|sparks|steam)\b/.test(lower)) {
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
  const gearLower = (gear ?? 'a satchel').toLowerCase();
  const mainItem = firstGearItem(gear);

  if (activeBehavior) {
    if (threatTag === 'UNARMED_CIVILIAN') {
      return `${name}, a ${role.toLowerCase()} carrying no weapon, ${activeBehavior}`;
    }
    return `${name} ${activeBehavior}`;
  }

  if (threatTag === 'UNARMED_CIVILIAN') {
    return `${name} clutches only ${withThe(gearLower)}, clearly unarmed`;
  }
  if (threatTag === 'IMPROVISED_DEFENDER') {
    return `${name} grips ${withThe(mainItem)} like a club`;
  }
  if (threatTag === 'HEAVY_ENFORCER') {
    return `${name} carries ${gearLower} in a ready grip`;
  }
  return `${name} keeps a gloved hand ready on ${withThe(mainItem)}`;
}

/**
 * Rich, grounded 3-stage offline Scripted Fallback Narrator.
 * - Stage 1: Active room behavior + physical armed descriptions (zero raw code tags)
 * - Stage 2: Cause-and-effect physical reaction to being watched, addressed, bluffed, sabotaged, or struck
 * - Stage 3: Motive-driven spoken dialogue & actionable physical room details
 * Strictly second-person present tense ("You"), varied phrasing per room/turn,
 * zero AI clichés, zero raw player quote echoing.
 */
export function generateInstantNarration(
  fact: TurnFactCard,
  campaign: CampaignState
): string {
  const parts: string[] = [];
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
        ? `clutches ${withThe(gearRef)} tight against their chest`
        : `keeps one hand resting near ${withThe(gearRef)}`;

    parts.push(
      `You lean just far enough past ${coverRef} to catch ${name}'s eye without drawing the rest of ${fact.locationName}.`
    );
    parts.push(
      `The ${role.toLowerCase()} ${posture}, glances once toward the threshold, and answers under their breath: ${
        spokenLine ?? '"Keep your voice down—nothing stays quiet in here for long."'
      }`
    );
    if (fact.actionableDetail) {
      parts.push(fact.actionableDetail);
    } else {
      parts.push(`Under ${lightRef}, a cold draft carries the faint creak of hinges from the next passage.`);
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH B: FREE OBSERVATION FROM COVER (NO ROLL, UNSEEN) ---
  if (fact.outcomeTier === 'free-action' && fact.intentKind === 'observe') {
    parts.push(
      pickVariant(
        [
          `You stay low behind ${coverRef} in ${fact.locationName}, breathing slow under ${lightRef} while you read every angle.`,
          `You hold still beside ${coverRef}, letting your eyes adjust to ${lightRef} across ${fact.locationName}.`,
          `From the blind edge of ${coverRef}, you measure the sightlines of ${fact.locationName} under ${lightRef}.`,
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
      parts.push(`${npcLines.join('; ')}.`);
      parts.push(
        fact.roomNpcs.length > 1
          ? `Neither shifts toward your cover—you remain unseen.`
          : `Their attention stays away from ${coverRef}—you remain unseen.`
      );
    } else if (fact.npcBeat) {
      parts.push(
        `${describeArmedStatusPhysically({
          name: fact.npcBeat.name,
          role: fact.npcBeat.role,
          threatTag: fact.npcBeat.threatTag,
          gear: fact.npcBeat.gear,
          activeBehavior: fact.npcBeat.tell,
        })}, unaware of you behind ${coverRef}.`
      );
    } else {
      parts.push(
        `The floor ahead stands empty, with ${hazardRef} marking the rough ground between you and the far wall.`
      );
    }

    if (fact.actionableDetail) {
      parts.push(fact.actionableDetail);
    }

    const exitsText = loc
      ? loc.connections
          .map((cid) => {
            const target = campaign.locations.find((l) => l.id === cid);
            if (!target) return null;
            const st = loc.exitStatus[cid] ?? 'CLEAR';
            return `${target.name} (${st.toLowerCase()})`;
          })
          .filter(Boolean)
          .join(', ')
      : '';
    if (exitsText) {
      parts.push(`Exits lead toward ${exitsText}.`);
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH C: FREE MOVE OR FREE LOOT ---
  if (fact.outcomeTier === 'free-action') {
    if (fact.actionSummary.startsWith('move toward')) {
      const moveOpeners = [
        `You cross the threshold into ${fact.locationName}, keeping low beside ${coverRef} under ${lightRef}.`,
        `You step through into ${fact.locationName} and duck behind ${coverRef}, skirting ${hazardRef}.`,
        `You shoulder past the entry into ${fact.locationName}, catching the chill of ${lightRef} as you settle near ${coverRef}.`,
        `You slip through the lane into ${fact.locationName}, pausing beside ${coverRef} while checking the ground around ${hazardRef}.`,
        `You clear the doorway of ${fact.locationName} at a steady crouch, using ${coverRef} to break your silhouette against ${lightRef}.`,
      ];
      parts.push(pickVariant(moveOpeners, variantSeed));

      if (fact.roomAtmosphere) {
        parts.push(fact.roomAtmosphere);
      }

      // If an armed guard spotted/challenged you on re-entry, narrate the confrontation directly!
      if (fact.npcBeat?.spokenLine) {
        parts.push(
          `${fact.npcBeat.name} ${fact.npcBeat.reaction}, snapping: ${fact.npcBeat.spokenLine}`
        );
      } else if (fact.roomNpcs && fact.roomNpcs.length > 0) {
        const first = fact.roomNpcs[0];
        parts.push(
          `${describeArmedStatusPhysically({
            name: first.name,
            role: first.role,
            threatTag: first.threatTag,
            gear: first.gear,
            activeBehavior: first.activeBehavior,
          })}.`
        );
      }

      if (fact.physicalRoomShift && !fact.npcBeat?.spokenLine) {
        parts.push(fact.physicalRoomShift);
      }
      if (fact.actionableDetail) {
        parts.push(fact.actionableDetail);
      }
    } else if (fact.actionSummary.includes('loot')) {
      parts.push(
        `You crouch beside ${coverRef} inside ${fact.locationName} and sweep the loose gear cleanly into your kit while the room stays quiet.`
      );
    } else {
      parts.push(
        `You hold behind ${coverRef} in ${fact.locationName}, taking stock under ${lightRef}.`
      );
      if (fact.actionableDetail) {
        parts.push(fact.actionableDetail);
      }
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH D: RISKY ROLL RESOLUTION (CONNECTED CAUSE & EFFECT) ---
  if (fact.isStunt) {
    // Flashy stunts NEVER read as stealthy or quiet — even when you stick the landing!
    if (fact.outcomeTier === 'critical-success' || fact.outcomeTier === 'success') {
      parts.push(
        pickVariant(
          [
            `You hurl yourself clear of ${coverRef} and stick the landing across ${fact.locationName}, heels skidding loud over ${hazardRef} in full view of the room.`,
            `Momentum carries you cleanly through the stunt in ${fact.locationName}, though the heavy impact slams down past ${coverRef} and blows every scrap of stealth.`,
          ],
          variantSeed
        )
      );
    } else if (fact.outcomeTier === 'mixed') {
      parts.push(
        `You scrape through the stunt inside ${fact.locationName}, coming down hard beside ${hazardRef} with your ribs heaving and your position wide open.`
      );
    } else {
      parts.push(
        pickVariant(
          [
            `Mid-turn, your footing shears loose over ${hazardRef} and you crash hard across the open floor of ${fact.locationName}, completely exposed.`,
            `The flashy stunt collapses almost at once—your boots clip ${hazardRef} and send you skidding noisily out from ${coverRef} into the open.`,
          ],
          variantSeed
        )
      );
    }
  } else if (fact.outcomeTier === 'critical-success' || fact.outcomeTier === 'success') {
    if (fact.intentKind === 'sabotage_lights') {
      parts.push(
        `You snap forward from ${coverRef} and smash the fixture cleanly before anyone can track the swing.`
      );
    } else if (fact.intentKind === 'stealth') {
      parts.push(
        pickVariant(
          [
            `You time the breath between shadows and glide past ${hazardRef} without a scrape of grit under your boots.`,
            `Hugging ${coverRef}, you drift across ${fact.locationName} under ${lightRef} without drawing a single glance.`,
          ],
          variantSeed
        )
      );
    } else if (fact.intentKind === 'move') {
      parts.push(
        pickVariant(
          [
            `You break clear through the lane into ${fact.locationName}, dropping hard behind ${coverRef} before anyone can track your angle.`,
            `You drive past the choke point into ${fact.locationName}, clearing ${hazardRef} and catching hard footing beside ${coverRef}.`,
            `You slip the pinch and reach ${fact.locationName} under ${lightRef}, tucking low against ${coverRef}.`,
          ],
          variantSeed
        )
      );
    } else if (fact.intentKind === 'parley') {
      parts.push(
        `You hold steady across ${fact.locationName}, pitching your tone flat and certain so the leverage lands before nerves break.`
      );
    } else if (fact.intentKind === 'combat' || fact.intentKind === 'betray' || fact.intentKind === 'kidnap') {
      parts.push(
        pickVariant(
          [
            `You close the angle fast from ${coverRef} and commit cleanly before the room can brace.`,
            `Stepping off ${coverRef}, you strike first under ${lightRef} and force the initiative your way.`,
          ],
          variantSeed
        )
      );
    } else if (fact.intentKind === 'search' || fact.intentKind === 'rob') {
      parts.push(
        `You work quickly under ${lightRef}, keeping ${coverRef} between your shoulders and the open lane.`
      );
    } else if (fact.intentKind === 'craft') {
      parts.push(
        `Your hands stay steady beside ${coverRef}, working the mechanism free under ${lightRef} with a clean mechanical click.`
      );
    } else {
      parts.push(
        pickVariant(
          [
            `You commit decisively inside ${fact.locationName}, using ${coverRef} to keep control of the footing.`,
            `You lean into the move under ${lightRef}, keeping ${coverRef} at your shoulder while you seize the angle.`,
          ],
          variantSeed
        )
      );
    }
  } else if (fact.outcomeTier === 'mixed') {
    if (fact.devilsBargainCost) {
      parts.push(
        `You force the opening inside ${fact.locationName} anyway, paying for the margin in scraped skin, noise, and lost seconds.`
      );
    } else if (fact.intentKind === 'move') {
      parts.push(
        pickVariant(
          [
            `You push into ${fact.locationName} at a rough clip, boots scraping past ${hazardRef} as you grab cover beside ${coverRef}.`,
            `You shoulder through into ${fact.locationName} under ${lightRef}, though ${hazardRef} slows your stride and leaves your flank exposed.`,
            `You make it across the threshold into ${fact.locationName}, breathing hard beside ${coverRef} after kicking noise across ${hazardRef}.`,
          ],
          variantSeed
        )
      );
    } else {
      parts.push(
        pickVariant(
          [
            `You force the move through under ${lightRef}, though ${hazardRef} clips your footing and leaves your flank thin.`,
            `The push lands inside ${fact.locationName}, but your heel scrapes against ${hazardRef} and costs you clean cover.`,
            `You scrape past the worst of it near ${coverRef}, trading silence for momentum as ${hazardRef} shifts beneath you.`,
          ],
          variantSeed
        )
      );
    }
  } else {
    parts.push(
      pickVariant(
        [
          `Your angle breaks apart inside ${fact.locationName} as ${hazardRef} catches your heel and throws you off balance.`,
          `The move stalls hard under ${lightRef}—you lose traction against ${hazardRef} and stumble clear of ${coverRef}.`,
          `Timing slips inside ${fact.locationName}; ${hazardRef} wrecks your footing and leaves you wide open in the lane.`,
          `You come up short beside ${coverRef}, your boot jarring loud across ${hazardRef} as the room closes in.`,
        ],
        variantSeed
      )
    );
  }

  // Stage 2 & 3: Physical NPC reaction + motive-driven spoken line
  if (fact.npcBeat) {
    const { name, tell, reaction, status, spokenLine } = fact.npcBeat;
    if (status === 'DEAD') {
      parts.push(`${name} ${reaction}.`);
    } else if (spokenLine) {
      parts.push(`${name} ${reaction}, barking out: ${spokenLine}`);
    } else {
      parts.push(`${name} ${tell}, then ${reaction}.`);
    }
  }

  if (fact.physicalRoomShift) {
    parts.push(fact.physicalRoomShift);
  }
  if (
    fact.evidenceDropped &&
    (!fact.physicalRoomShift || !fact.physicalRoomShift.includes(fact.evidenceDropped.split(':')[0]))
  ) {
    parts.push(`Now within reach: ${fact.evidenceDropped}.`);
  }

  if (fact.woundDelta) {
    parts.push(`Sharp pain locks in—${fact.woundDelta.toLowerCase()} slows every breath.`);
  } else if (fact.bloodTrailActive) {
    parts.push(`Dark drops from your wound streak the floor behind your boots.`);
  }

  if (fact.offscreenEvent) {
    parts.push(fact.offscreenEvent);
  }

  if (campaign.status === 'dead' && campaign.epitaph) {
    parts.push(campaign.epitaph.join('\n'));
  } else if (fact.combatState === 'DEATHS_DOOR') {
    parts.push(`Your vision narrows at the edges—one final stand remains before the floor takes you.`);
  }

  const raw = parts.join(' ');
  const cleaned = cleanProse(raw);
  return cleaned.text || raw;
}
