import React from 'react';
import type { AvatarConfig } from '../types/game';

interface AvatarSvgProps {
  avatar: AvatarConfig;
  size?: number;
  variant?: 'portrait' | 'token';
  className?: string;
}

export const AVATAR_ACCENT_SWATCHES = [
  { id: 'amber', label: 'Amber', hex: '#d99b26' },
  { id: 'sage', label: 'Sage', hex: '#5ea88d' },
  { id: 'crimson', label: 'Crimson', hex: '#d45d5d' },
  { id: 'cobalt', label: 'Cobalt', hex: '#5c8fd6' },
  { id: 'ochre', label: 'Ochre', hex: '#c97a3a' },
  { id: 'ivory', label: 'Ivory', hex: '#d9d3c3' },
];

export const AvatarSvg: React.FC<AvatarSvgProps> = ({
  avatar,
  size = 96,
  variant = 'portrait',
  className = '',
}) => {
  const accent = avatar.accentColor || '#d99b26';

  // Silhouette shoulder widths & cloak geometry
  const shoulderMap: Record<AvatarConfig['build'], { w: number; neck: number }> = {
    lean: { w: 28, neck: 8 },
    balanced: { w: 34, neck: 10 },
    broad: { w: 41, neck: 12 },
    cloaked: { w: 40, neck: 10 },
  };
  const { w, neck } = shoulderMap[avatar.build];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      className={className}
      role="img"
      aria-label="Character avatar"
    >
      <defs>
        <clipPath id={`pg-avatar-clip-${variant}`}>
          {variant === 'token' ? (
            <circle cx="60" cy="60" r="54" />
          ) : (
            <rect x="4" y="4" width="112" height="112" rx="14" />
          )}
        </clipPath>
      </defs>

      {/* Outer Frame */}
      {variant === 'token' ? (
        <>
          <circle cx="60" cy="60" r="56" fill="#0d1016" stroke={accent} strokeWidth="5" />
          <circle cx="60" cy="60" r="50" fill="#171d29" />
        </>
      ) : (
        <>
          <rect
            x="3"
            y="3"
            width="114"
            height="114"
            rx="15"
            fill="#121620"
            stroke="#2c3547"
            strokeWidth="2.5"
          />
          {/* Subtle architectural compass grid inside portrait */}
          <line x1="60" y1="8" x2="60" y2="112" stroke={accent} strokeOpacity="0.12" strokeWidth="1" />
          <line x1="8" y1="60" x2="112" y2="60" stroke={accent} strokeOpacity="0.12" strokeWidth="1" />
          <circle cx="60" cy="54" r="38" fill="none" stroke={accent} strokeOpacity="0.14" strokeWidth="1" />
        </>
      )}

      <g clipPath={`url(#pg-avatar-clip-${variant})`}>
        {/* Back hood / cape layer if cloaked or hooded */}
        {(avatar.build === 'cloaked' || avatar.headwear === 'hood') && (
          <path
            d={`M ${60 - w - 5} 120 L ${60 - w + 4} 70 Q 60 22 ${60 + w - 4} 70 L ${60 + w + 5} 120 Z`}
            fill="#1e2533"
            stroke="#0b0e14"
            strokeWidth="2.5"
          />
        )}

        {/* Torso & Coat / Gear layer */}
        <path
          d={`M ${60 - w} 120 L ${60 - w + 4} 84 Q ${60 - w + 6} 73 ${60 - neck} 72 L ${60 + neck} 72 Q ${60 + w - 6} 73 ${60 + w - 4} 84 L ${60 + w} 120 Z`}
          fill={
            avatar.gear === 'armored-rig'
              ? '#2b3342'
              : avatar.gear === 'flight-jacket'
                ? '#362d28'
                : avatar.gear === 'field-poncho'
                  ? '#2b3630'
                  : avatar.gear === 'tailored-coat'
                    ? '#232836'
                    : '#282c34'
          }
          stroke="#0c0f15"
          strokeWidth="2.5"
        />

        {/* Gear Specific Details */}
        {avatar.gear === 'trenchcoat' && (
          <>
            <path d={`M ${60 - neck - 4} 72 L 54 96 L 60 120`} fill="none" stroke={accent} strokeWidth="2.5" />
            <path d={`M ${60 + neck + 4} 72 L 66 96 L 60 120`} fill="none" stroke={accent} strokeWidth="2.5" />
            <path d={`M ${60 - neck - 7} 74 L 51 89 L 58 84`} fill="#191d26" stroke="#0b0e14" strokeWidth="1.5" />
            <path d={`M ${60 + neck + 7} 74 L 69 89 L 62 84`} fill="#191d26" stroke="#0b0e14" strokeWidth="1.5" />
          </>
        )}

        {avatar.gear === 'flight-jacket' && (
          <>
            <path d={`M ${60 - neck - 5} 72 Q 60 84 ${60 + neck + 5} 72`} fill="#c8bda8" stroke="#0b0e14" strokeWidth="1.5" />
            <line x1="60" y1="78" x2="60" y2="120" stroke={accent} strokeWidth="2.5" />
            <rect x={60 - w + 10} y="92" width="12" height="8" rx="1.5" fill={accent} fillOpacity="0.8" />
          </>
        )}

        {avatar.gear === 'armored-rig' && (
          <>
            <path
              d={`M ${60 - w + 6} 78 L 60 86 L ${60 + w - 6} 78 L ${60 + w - 10} 112 L 60 116 L ${60 - w + 10} 112 Z`}
              fill="#384254"
              stroke={accent}
              strokeWidth="2"
            />
            <line x1={60 - 10} y1="73" x2={60 - 12} y2="112" stroke="#11151d" strokeWidth="3" />
            <line x1={60 + 10} y1="73" x2={60 + 12} y2="112" stroke="#11151d" strokeWidth="3" />
          </>
        )}

        {avatar.gear === 'field-poncho' && (
          <>
            <path
              d={`M ${60 - w - 2} 96 L 60 114 L ${60 + w + 2} 96`}
              fill="none"
              stroke={accent}
              strokeWidth="3"
              strokeDasharray="6 3"
            />
            <path d={`M ${60 - 12} 72 L 60 88 L ${60 + 12} 72`} fill="#1d2420" stroke={accent} strokeWidth="1.5" />
          </>
        )}

        {avatar.gear === 'tailored-coat' && (
          <>
            <polygon points="60,76 53,104 60,118 67,104" fill="#d8dde6" />
            <polygon points="60,76 57,96 60,104 63,96" fill={accent} />
          </>
        )}

        {/* Neck */}
        <rect x={60 - 7} y="61" width="14" height="14" rx="4" fill="#c9ab94" />

        {/* Head Silhouette */}
        <path
          d="M 42 48 C 42 33, 78 33, 78 48 C 78 63, 70 71, 60 71 C 50 71, 42 63, 42 48 Z"
          fill="#d8bca6"
          stroke="#10141c"
          strokeWidth="2.2"
        />

        {/* Subtle Eyes & Nose */}
        <circle cx="52" cy="51" r="2.2" fill="#171b24" />
        <circle cx="68" cy="51" r="2.2" fill="#171b24" />
        <path d="M 60 51 L 59 57 L 62 57" fill="none" stroke="#9e7f69" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M 55 63 Q 60 65 65 63" fill="none" stroke="#8d6d58" strokeWidth="1.7" strokeLinecap="round" />

        {/* Face / Visor / Scar Layer */}
        {avatar.face === 'cheek-scar' && (
          <path
            d="M 66 53 L 73 63 M 68 58 L 71 57"
            stroke="#a83b3b"
            strokeWidth="2"
            strokeLinecap="round"
          />
        )}

        {avatar.face === 'tactical-visor' && (
          <g>
            <path
              d="M 41 47 L 79 47 L 76 56 L 63 56 L 60 53 L 57 56 L 44 56 Z"
              fill="#111620"
              stroke={accent}
              strokeWidth="2"
            />
            <line x1="46" y1="51" x2="74" y2="51" stroke={accent} strokeWidth="2" strokeOpacity="0.85" />
          </g>
        )}

        {avatar.face === 'half-mask' && (
          <path
            d="M 43 56 Q 60 53 77 56 L 74 69 Q 60 74 46 69 Z"
            fill="#1f2530"
            stroke={accent}
            strokeWidth="1.8"
          />
        )}

        {avatar.face === 'eyepatch' && (
          <g>
            <line x1="42" y1="44" x2="77" y2="55" stroke="#161a22" strokeWidth="2.4" />
            <ellipse cx="68" cy="51" rx="6" ry="4.5" fill="#161a22" stroke={accent} strokeWidth="1.4" />
          </g>
        )}

        {avatar.face === 'goggles' && (
          <g>
            <line x1="41" y1="40" x2="79" y2="40" stroke="#222833" strokeWidth="3" />
            <circle cx="52" cy="40" r="6" fill="#141a24" stroke={accent} strokeWidth="2" />
            <circle cx="68" cy="40" r="6" fill="#141a24" stroke={accent} strokeWidth="2" />
            <circle cx="50" cy="38" r="1.5" fill="#eef4ff" fillOpacity="0.7" />
            <circle cx="66" cy="38" r="1.5" fill="#eef4ff" fillOpacity="0.7" />
          </g>
        )}

        {/* Hair / Headwear Layer */}
        {avatar.headwear === 'cropped' && (
          <path
            d="M 41 46 C 41 31, 79 31, 79 46 C 75 39, 68 37, 60 37 C 52 37, 45 39, 41 46 Z"
            fill="#252932"
            stroke="#0e1117"
            strokeWidth="1.8"
          />
        )}

        {avatar.headwear === 'swept' && (
          <path
            d="M 40 49 C 39 30, 68 25, 81 39 C 82 44, 80 48, 78 51 C 74 41, 61 36, 47 41 Z"
            fill="#2c2420"
            stroke="#0e1117"
            strokeWidth="1.8"
          />
        )}

        {avatar.headwear === 'hood' && (
          <path
            d="M 35 66 C 33 34, 46 21, 60 21 C 74 21, 87 34, 85 66 L 78 60 C 79 38, 71 31, 60 31 C 49 31, 41 38, 42 60 Z"
            fill="#232a38"
            stroke={accent}
            strokeWidth="2"
          />
        )}

        {avatar.headwear === 'brim-hat' && (
          <g>
            <ellipse cx="60" cy="37" rx="33" ry="6.5" fill="#1f232c" stroke="#0c0f15" strokeWidth="2" />
            <path
              d="M 43 36 L 47 21 Q 60 17 73 21 L 77 36 Z"
              fill="#262b36"
              stroke="#0c0f15"
              strokeWidth="2"
            />
            <rect x="44" y="31" width="32" height="4" fill={accent} />
          </g>
        )}

        {avatar.headwear === 'visor-cap' && (
          <g>
            <path d="M 41 41 C 41 26, 79 26, 79 41 Z" fill="#232936" stroke="#0c0f15" strokeWidth="2" />
            <path d="M 40 40 Q 64 46 84 39 L 79 36 Q 60 40 41 36 Z" fill={accent} stroke="#0c0f15" strokeWidth="1.5" />
          </g>
        )}
      </g>
    </svg>
  );
};
