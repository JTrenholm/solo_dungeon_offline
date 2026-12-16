import type { CampaignState, NpcThreatTag, TurnFactCard } from '../types/game';
import { cleanProse } from './proseCleaner';

function withThe(phrase: string): string {
  const lower = phrase.trim().toLowerCase();
  if (/^(the|a|an|this|that|your|its)\b/.test(lower)) return lower;
  return `the ${lower}`;
}

function firstGearItem(gear?: string): string {
  if (!gear) return 'sidearm';
  return gear.split(',')[0].trim().toLowerCase();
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
 * Strictly second-person present tense ("You"), zero AI clichés, zero raw player quote echoing.
 */
export function generateInstantNarration(
  fact: TurnFactCard,
  campaign: CampaignState
): string {
  const parts: string[] = [];
  const coverRef = withThe(fact.cover);
  const hazardRef = withThe(fact.hazard);
  const loc = campaign.locations.find((l) => l.id === campaign.currentLocationId);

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
      parts.push(`The low draft under ${fact.lighting.toLowerCase()} carries the faint creak of hinges from the next passage.`);
    }

    const raw = parts.join(' ');
    const cleaned = cleanProse(raw);
    return cleaned.text || raw;
  }

  // --- PATH B: FREE OBSERVATION FROM COVER (NO ROLL, UNSEEN) ---
  if (fact.outcomeTier === 'free-action' && fact.intentKind === 'observe') {
    parts.push(
      `You stay low behind ${coverRef} in ${fact.locationName}, breathing slow under ${fact.lighting.toLowerCase()} while you read every angle.`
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
      parts.push(`Neither shifts toward your cover—you remain unseen.`);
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
      parts.push(`The floor ahead stands empty, with ${hazardRef} marking the only rough ground between you and the far wall.`);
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
      parts.push(
        `You slip cleanly into ${fact.locationName} under ${fact.lighting.toLowerCase()}, easing beside ${coverRef} before anyone checks the doorway.`
      );
      if (fact.roomNpcs && fact.roomNpcs.length > 0) {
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
      if (fact.actionableDetail) {
        parts.push(fact.actionableDetail);
      }
    } else if (fact.actionSummary.includes('loot')) {
      parts.push(
        `You crouch beside ${coverRef} inside ${fact.locationName} and sweep the loose gear cleanly into your kit while the room stays quiet.`
      );
    } else {
      parts.push(
        `You hold behind ${coverRef} in ${fact.locationName}, taking stock under ${fact.lighting.toLowerCase()}.`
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
  if (fact.outcomeTier === 'critical-success' || fact.outcomeTier === 'success') {
    if (fact.intentKind === 'sabotage_lights') {
      parts.push(
        `You snap forward from ${coverRef} and smash the fixture cleanly before anyone can track the swing.`
      );
    } else if (fact.intentKind === 'stealth') {
      parts.push(
        `You time the breath between shadows and glide past ${hazardRef} without a single scrape of grit under your boots.`
      );
    } else if (fact.intentKind === 'parley') {
      parts.push(
        `You hold steady across ${fact.locationName}, pitching your tone flat and certain so the leverage lands before nerves break.`
      );
    } else if (fact.intentKind === 'combat' || fact.intentKind === 'betray' || fact.intentKind === 'kidnap') {
      parts.push(
        `You close the angle fast from ${coverRef} and commit cleanly before the room can brace.`
      );
    } else if (fact.intentKind === 'search' || fact.intentKind === 'rob') {
      parts.push(
        `You work quickly under ${fact.lighting.toLowerCase()}, keeping ${coverRef} between your shoulders and the open lane.`
      );
    } else {
      parts.push(
        `You commit decisively inside ${fact.locationName}, using ${coverRef} to keep control of the footing.`
      );
    }
  } else if (fact.outcomeTier === 'mixed') {
    if (fact.devilsBargainCost) {
      parts.push(
        `You force the opening inside ${fact.locationName} anyway, paying for the margin in scraped skin, noise, and lost seconds.`
      );
    } else {
      parts.push(
        `You force the move through under ${fact.lighting.toLowerCase()}, though ${hazardRef} clips your footing and leaves your flank thin.`
      );
    }
  } else {
    parts.push(
      `Your angle breaks apart inside ${fact.locationName} as ${hazardRef} catches your heel and throws you off balance.`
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
