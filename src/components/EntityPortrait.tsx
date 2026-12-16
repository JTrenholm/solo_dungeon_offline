import React from 'react';
import type { LocationNpc, MonsterPortraitStyle } from '../types/game';

export type PortraitEntityInput = Pick<
  LocationNpc,
  | 'id'
  | 'name'
  | 'role'
  | 'gear'
  | 'entityType'
  | 'species'
  | 'threatTag'
  | 'disposition'
  | 'status'
  | 'avatarSeed'
  | 'portraitStyle'
>;

interface EntityPortraitProps {
  entity: PortraitEntityInput;
  size?: number;
  variant?: 'card' | 'token';
  className?: string;
}

/** Deterministic FNV-1a style hash for consistent NPC/Monster visual traits */
function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const ACCENT_PALETTE = [
  '#d99b26',
  '#5ea88d',
  '#c95b49',
  '#6a9bd8',
  '#b87fd6',
  '#d47a44',
  '#84b362',
];

function inferMonsterStyle(entity: PortraitEntityInput, seedNum: number): MonsterPortraitStyle {
  if (entity.portraitStyle) return entity.portraitStyle;
  const hay = `${entity.name} ${entity.species ?? ''} ${entity.role} ${entity.gear}`.toLowerCase();
  if (/(drone|turret|automaton|sentinel|bot|mech|construct|golem|clockwork)/.test(hay)) {
    return 'automaton';
  }
  if (/(swarm|rats|beetle|leech|wasp|locust|flock|spiders|mites)/.test(hay)) {
    return 'swarm';
  }
  if (/(abyssal|tentacle|carapace|crawler|squid|eel|horror|ooze|leviathan|tide)/.test(hay)) {
    return 'abyssal';
  }
  if (/(hound|dog|mastiff|boar|wolf|beast|bear|hyena|burrower|stalker-hound|feral)/.test(hay)) {
    return 'beast';
  }
  const styles: MonsterPortraitStyle[] = ['stalker', 'abyssal', 'swarm', 'automaton', 'beast'];
  return styles[seedNum % styles.length];
}

function getRimColor(entity: PortraitEntityInput): string {
  if (entity.status === 'DEAD' || entity.status === 'UNCONSCIOUS') return '#667085';
  if (entity.entityType === 'MONSTER') return 'var(--pg-danger)';
  if (entity.disposition === 'allied') return 'var(--pg-success)';
  if (entity.disposition === 'hostile') return 'var(--pg-danger)';
  if (entity.disposition === 'wary') return 'var(--pg-warning)';
  return 'var(--pg-border)';
}

export const EntityPortrait: React.FC<EntityPortraitProps> = ({
  entity,
  size = 48,
  variant = 'card',
  className = '',
}) => {
  const seedStr = entity.avatarSeed || `${entity.name}|${entity.role}|${entity.gear}`;
  const h = hashSeed(seedStr);
  const isDead = entity.status === 'DEAD';
  const isMonster = entity.entityType === 'MONSTER';
  const rimColor = getRimColor(entity);
  const clipId = `pg-ep-${(entity.id || 'x').replace(/[^a-zA-Z0-9_-]/g, '')}-${h % 9999}-${variant}`;

  const accent = isMonster
    ? entity.disposition === 'wary'
      ? 'var(--pg-warning)'
      : 'var(--pg-danger)'
    : ACCENT_PALETTE[h % ACCENT_PALETTE.length];

  if (isMonster) {
    const mStyle = inferMonsterStyle(entity, h);
    const eyeGlow = isDead ? '#555d6e' : 'var(--pg-warning)';
    const bodyFill = isDead ? '#242934' : '#1b202b';
    const armorFill = isDead ? '#323846' : '#2a3140';

    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        className={className}
        aria-label={`${entity.name} creature portrait`}
        role="img"
      >
        <defs>
          <clipPath id={clipId}>
            {variant === 'token' ? (
              <circle cx="32" cy="32" r="30" />
            ) : (
              <rect x="1.5" y="1.5" width="61" height="61" rx="11" />
            )}
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`} opacity={isDead ? 0.58 : 1}>
          {/* Atmospheric backdrop */}
          <rect width="64" height="64" fill="var(--pg-bg)" />
          <circle cx="32" cy="28" r="24" fill={accent} opacity="0.14" />

          {mStyle === 'automaton' && (
            <g>
              {/* Mechanical hull & shoulder struts */}
              <path d="M12 58 L18 39 L46 39 L52 58 Z" fill={armorFill} stroke={accent} strokeWidth="1.2" />
              <polygon points="20,16 44,16 50,29 44,41 20,41 14,29" fill={bodyFill} stroke="var(--pg-border)" strokeWidth="1.6" />
              {/* Antennae / twin sensor prongs */}
              <line x1="22" y1="16" x2="17" y2="8" stroke={accent} strokeWidth="2" strokeLinecap="round" />
              <line x1="42" y1="16" x2="47" y2="8" stroke={accent} strokeWidth="2" strokeLinecap="round" />
              {/* Glowing central cyclops optic */}
              <circle cx="32" cy="28" r="7.5" fill="#0c0f16" stroke={accent} strokeWidth="1.5" />
              <circle cx="32" cy="28" r="3.6" fill={eyeGlow} />
              <line x1="20" y1="36" x2="44" y2="36" stroke="var(--pg-border)" strokeWidth="1.2" strokeDasharray="3 2" />
            </g>
          )}

          {mStyle === 'beast' && (
            <g>
              {/* Bristled hound/boar silhouette */}
              <path d="M10 60 C13 42 20 35 32 35 C44 35 51 42 54 60 Z" fill={armorFill} />
              {/* Pointed ears & skull */}
              <polygon points="17,28 13,11 26,20" fill={bodyFill} stroke="var(--pg-border)" strokeWidth="1.2" />
              <polygon points="47,28 51,11 38,20" fill={bodyFill} stroke="var(--pg-border)" strokeWidth="1.2" />
              <path d="M17 26 C17 18 47 18 47 26 L44 42 L32 47 L20 42 Z" fill={bodyFill} stroke={accent} strokeWidth="1.3" />
              {/* Snarling fangs / tusks */}
              <polygon points="23,41 26,48 29,42" fill="#e8e4da" />
              <polygon points="41,41 38,48 35,42" fill="#e8e4da" />
              {/* Glowing predatory eyes */}
              <polygon points="22,27 28,29 23,31" fill={eyeGlow} />
              <polygon points="42,27 36,29 41,31" fill={eyeGlow} />
            </g>
          )}

          {mStyle === 'abyssal' && (
            <g>
              {/* Domed carapace & writhing tendrils */}
              <path d="M18 36 C11 45 12 56 17 61" fill="none" stroke={armorFill} strokeWidth="4.2" strokeLinecap="round" />
              <path d="M26 38 C23 48 25 56 22 62" fill="none" stroke={armorFill} strokeWidth="3.8" strokeLinecap="round" />
              <path d="M38 38 C41 48 39 56 42 62" fill="none" stroke={armorFill} strokeWidth="3.8" strokeLinecap="round" />
              <path d="M46 36 C53 45 52 56 47 61" fill="none" stroke={armorFill} strokeWidth="4.2" strokeLinecap="round" />
              <path d="M15 34 C15 14 49 14 49 34 C49 41 15 41 15 34 Z" fill={bodyFill} stroke={accent} strokeWidth="1.5" />
              {/* Bioluminescent multi-eye cluster */}
              <circle cx="25" cy="27" r="2.6" fill={eyeGlow} />
              <circle cx="32" cy="23" r="3" fill={eyeGlow} />
              <circle cx="39" cy="27" r="2.6" fill={eyeGlow} />
              <circle cx="29" cy="31" r="1.5" fill={accent} />
              <circle cx="35" cy="31" r="1.5" fill={accent} />
            </g>
          )}

          {mStyle === 'swarm' && (
            <g>
              {/* Multi-creature jagged silhouettes */}
              {[
                { x: 20, y: 22, s: 0.9 },
                { x: 43, y: 20, s: 0.85 },
                { x: 32, y: 34, s: 1.15 },
                { x: 18, y: 44, s: 0.85 },
                { x: 46, y: 43, s: 0.9 },
              ].map((m, i) => (
                <g key={i} transform={`translate(${m.x}, ${m.y}) scale(${m.s})`}>
                  <path
                    d="M-10 -2 L-4 -6 L0 -2 L4 -6 L10 -2 L5 3 L0 7 L-5 3 Z"
                    fill={bodyFill}
                    stroke={accent}
                    strokeWidth="1.1"
                  />
                  <circle cx="-2.2" cy="0" r="1.2" fill={eyeGlow} />
                  <circle cx="2.2" cy="0" r="1.2" fill={eyeGlow} />
                </g>
              ))}
            </g>
          )}

          {mStyle === 'stalker' && (
            <g>
              {/* Horned hunched stalker silhouette */}
              <path d="M10 61 C12 41 21 36 32 36 C43 36 52 41 54 61 Z" fill={armorFill} />
              {/* Swept jagged horns */}
              <path d="M22 21 C15 15 13 9 16 6 C18 11 22 14 27 17 Z" fill={accent} />
              <path d="M42 21 C49 15 51 9 48 6 C46 11 42 14 37 17 Z" fill={accent} />
              {/* Gaunt angular skull */}
              <polygon points="21,18 43,18 45,32 32,44 19,32" fill={bodyFill} stroke="var(--pg-border)" strokeWidth="1.4" />
              <polygon points="24,26 30,28 24,30" fill={eyeGlow} />
              <polygon points="40,26 34,28 40,30" fill={eyeGlow} />
            </g>
          )}

          {isDead && (
            <g stroke="var(--pg-danger)" strokeWidth="2.4" strokeLinecap="round" opacity="0.85">
              <line x1="16" y1="16" x2="48" y2="48" />
              <line x1="48" y1="16" x2="16" y2="48" />
            </g>
          )}
        </g>

        {variant === 'token' ? (
          <circle cx="32" cy="32" r="30.5" fill="none" stroke={rimColor} strokeWidth="2.8" />
        ) : (
          <rect x="1.5" y="1.5" width="61" height="61" rx="11" fill="none" stroke={rimColor} strokeWidth="1.6" />
        )}
      </svg>
    );
  }

  // --- Humanoid NPC Portrait (Deterministically Seeded) ---
  const roleGearLower = `${entity.role} ${entity.gear}`.toLowerCase();
  const isArmored =
    entity.threatTag === 'HEAVY_ENFORCER' ||
    /(armor|enforcer|knight|warden|heavy|riot|plate|soldier)/.test(roleGearLower);
  const isCloaked =
    /(cloister|monk|brother|sister|priest|inquisitor|courier|smuggler|hood|spy|thief|rogue)/.test(
      roleGearLower
    );

  const shoulderWidth = isArmored ? 44 : h % 3 === 0 ? 34 : 39;
  const headwearKind = isArmored
    ? 'helmet'
    : isCloaked
      ? 'hood'
      : (['cropped', 'swept', 'brim-hat', 'cap', 'hood', 'shaved'] as const)[(h >>> 3) % 6];
  const faceDetail = isArmored
    ? 'visor'
    : (['clean', 'scar', 'goggles', 'mask', 'eyepatch', 'spectacles'] as const)[(h >>> 6) % 6];

  const skinTones = ['#d8b99c', '#c39a79', '#a5795b', '#e2cbb4', '#8d6247'];
  const skin = isDead ? '#7d838f' : skinTones[(h >>> 9) % skinTones.length];
  const coatTones = ['#232a36', '#2c2520', '#1e2c27', '#2f2228', '#272b38'];
  const coat = coatTones[(h >>> 12) % coatTones.length];
  const hairTones = ['#181b22', '#3c2e24', '#5c4b3d', '#8e8a84', '#2c221e'];
  const hair = hairTones[(h >>> 15) % hairTones.length];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      aria-label={`${entity.name} portrait`}
      role="img"
    >
      <defs>
        <clipPath id={clipId}>
          {variant === 'token' ? (
            <circle cx="32" cy="32" r="30" />
          ) : (
            <rect x="1.5" y="1.5" width="61" height="61" rx="11" />
          )}
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`} opacity={isDead ? 0.56 : 1}>
        <rect width="64" height="64" fill="var(--pg-bg)" />
        <circle cx="32" cy="24" r="22" fill={accent} opacity="0.12" />

        {/* Back hood / collar layer */}
        {headwearKind === 'hood' && (
          <path d="M16 40 C16 14 48 14 48 40 L52 62 L12 62 Z" fill={coat} stroke={accent} strokeWidth="1.2" />
        )}

        {/* Shoulders / Coat / Armor */}
        <path
          d={`M ${32 - shoulderWidth / 2} 62 C ${32 - shoulderWidth / 2 + 2} 44 ${32 - 12} 40 32 40 C ${32 + 12} 40 ${32 + shoulderWidth / 2 - 2} 44 ${32 + shoulderWidth / 2} 62 Z`}
          fill={coat}
          stroke="var(--pg-border)"
          strokeWidth="1.2"
        />
        {/* Accent lapel / armor chest strap */}
        {isArmored ? (
          <g>
            <path d="M18 45 L46 45 L43 56 L21 56 Z" fill="#181d27" stroke={accent} strokeWidth="1.2" />
            <line x1="32" y1="45" x2="32" y2="56" stroke={accent} strokeWidth="1.2" />
          </g>
        ) : (
          <path d="M25 41 L32 51 L39 41" fill="none" stroke={accent} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        )}

        {/* Neck & Head */}
        <rect x="28" y="34" width="8" height="8" rx="2" fill={skin} />
        <ellipse cx="32" cy="26" rx="10.5" ry="12" fill={skin} />

        {/* Subtle Eyes */}
        <circle cx="28" cy="26" r="1.2" fill="#12161f" />
        <circle cx="36" cy="26" r="1.2" fill="#12161f" />
        <line x1="29" y1="32.5" x2="35" y2="32.5" stroke="#3a2c24" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />

        {/* Headwear / Hair */}
        {headwearKind === 'helmet' && (
          <path d="M20 25 C20 12 44 12 44 25 L43 29 L21 29 Z" fill="#232936" stroke={accent} strokeWidth="1.4" />
        )}
        {headwearKind === 'brim-hat' && (
          <g>
            <ellipse cx="32" cy="19" rx="16.5" ry="3.2" fill={coat} stroke={accent} strokeWidth="1" />
            <path d="M22 19 L24 10 L40 10 L42 19 Z" fill={coat} />
            <line x1="23" y1="16.5" x2="41" y2="16.5" stroke={accent} strokeWidth="1.5" />
          </g>
        )}
        {headwearKind === 'cap' && (
          <g>
            <path d="M21 21 C21 13 43 13 43 21 Z" fill={coat} />
            <path d="M21 21 L46 21 L44 23.5 L21 22.5 Z" fill={accent} />
          </g>
        )}
        {headwearKind === 'cropped' && (
          <path d="M21.5 23 C21.5 13.5 42.5 13.5 42.5 23 C38 19 26 19 21.5 23 Z" fill={hair} />
        )}
        {headwearKind === 'swept' && (
          <path d="M21 25 C20 12 43 12 43 24 C39 18 28 17 21 25 Z" fill={hair} />
        )}

        {/* Facial Details */}
        {faceDetail === 'visor' && (
          <rect x="22" y="23" width="20" height="5.5" rx="2.5" fill={accent} opacity="0.88" />
        )}
        {faceDetail === 'goggles' && (
          <g>
            <line x1="21" y1="25" x2="43" y2="25" stroke="#181c24" strokeWidth="1.5" />
            <circle cx="27.5" cy="25" r="3.6" fill="#18202c" stroke={accent} strokeWidth="1.3" />
            <circle cx="36.5" cy="25" r="3.6" fill="#18202c" stroke={accent} strokeWidth="1.3" />
          </g>
        )}
        {faceDetail === 'spectacles' && (
          <g fill="none" stroke={accent} strokeWidth="1.1">
            <circle cx="27.5" cy="26" r="3.1" />
            <circle cx="36.5" cy="26" r="3.1" />
            <line x1="30.6" y1="26" x2="33.4" y2="26" />
          </g>
        )}
        {faceDetail === 'mask' && (
          <path d="M22 29 L42 29 L40 37 L32 39 L24 37 Z" fill={coat} stroke={accent} strokeWidth="1.1" />
        )}
        {faceDetail === 'eyepatch' && (
          <g>
            <line x1="21" y1="22" x2="43" y2="28" stroke="#141820" strokeWidth="1.3" />
            <rect x="24.5" y="23.5" width="6" height="4.8" rx="1.5" fill="#141820" />
          </g>
        )}
        {faceDetail === 'scar' && (
          <line x1="35" y1="23" x2="39" y2="32" stroke="#a64444" strokeWidth="1.3" strokeLinecap="round" />
        )}

        {isDead && (
          <g stroke="var(--pg-danger)" strokeWidth="2.4" strokeLinecap="round" opacity="0.85">
            <line x1="16" y1="16" x2="48" y2="48" />
            <line x1="48" y1="16" x2="16" y2="48" />
          </g>
        )}
      </g>

      {variant === 'token' ? (
        <circle cx="32" cy="32" r="30.5" fill="none" stroke={rimColor} strokeWidth="2.8" />
      ) : (
        <rect x="1.5" y="1.5" width="61" height="61" rx="11" fill="none" stroke={rimColor} strokeWidth="1.6" />
      )}
    </svg>
  );
};
