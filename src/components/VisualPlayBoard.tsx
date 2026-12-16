import React, { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import type {
  AvatarConfig,
  CoverPosture,
  LocationNode,
  LocationNpc,
} from '../types/game';
import { AvatarSvg } from './AvatarSvg';
import { EntityPortrait } from './EntityPortrait';
import { sfx } from '../audio/sfx';

interface VisualPlayBoardProps {
  location: LocationNode;
  allLocations: LocationNode[];
  avatar: AvatarConfig;
  playerCover: CoverPosture;
  collapsed: boolean;
  turnPulseKey?: string;
  hazardFlashTone?: 'accent' | 'danger' | 'none';
  onToggleCollapse: () => void;
}

const COVER_COORDS: Record<CoverPosture, { x: number; y: number; label: string }> = {
  SOLID_COVER: { x: 112, y: 170, label: 'SOLID COVER' },
  FRAGILE_COVER: { x: 320, y: 170, label: 'FRAGILE COVER' },
  EXPOSED: { x: 520, y: 162, label: 'EXPOSED' },
};

const RANGE_Y: Record<'FAR' | 'MID' | 'CLOSE', number> = {
  FAR: 64,
  MID: 102,
  CLOSE: 134,
};

function attitudeColor(npc: LocationNpc): string {
  if (npc.status === 'DEAD' || npc.status === 'UNCONSCIOUS') return '#667085';
  if (npc.disposition === 'allied') return 'var(--pg-success)';
  if (npc.disposition === 'hostile') return 'var(--pg-danger)';
  if (npc.disposition === 'wary') return 'var(--pg-warning)';
  return 'var(--pg-text-muted)';
}

function isNpcArmed(npc: LocationNpc): boolean {
  return (
    npc.status === 'ACTIVE' &&
    (npc.threatTag === 'ARMED_GUARD' ||
      npc.threatTag === 'HEAVY_ENFORCER' ||
      npc.threatTag === 'IMPROVISED_DEFENDER')
  );
}

function lightingTag(level: LocationNode['lightingLevel']): 'BRIGHT' | 'DIM' | 'PITCH_BLACK' {
  if (level === 'bright') return 'BRIGHT';
  if (level === 'dark') return 'PITCH_BLACK';
  return 'DIM';
}

export const VisualPlayBoard: React.FC<VisualPlayBoardProps> = ({
  location,
  allLocations,
  avatar,
  playerCover,
  collapsed,
  turnPulseKey,
  hazardFlashTone = 'none',
  onToggleCollapse,
}) => {
  const lightState = lightingTag(location.lightingLevel);

  const exits = useMemo(() => {
    return location.connections
      .map((cid) => {
        const target = allLocations.find((l) => l.id === cid);
        if (!target) return null;
        const status = location.exitStatus[cid] ?? 'CLEAR';
        return { id: cid, name: target.name, status };
      })
      .filter(
        (
          e
        ): e is {
          id: string;
          name: string;
          status: LocationNode['exitStatus'][string];
        } => Boolean(e)
      )
      .slice(0, 4);
  }, [location, allLocations]);

  const hazardFlags = useMemo(() => {
    const joined = `${location.hazards.join(' ')} ${location.lighting}`.toLowerCase();
    return {
      laser: /(laser|scanner|turret|beam|tripwire|strobe)/.test(joined),
      smoke: /(smoke|mist|fog|steam|coolant|gas|vapor|dust|ash)/.test(joined),
      sparks: /(spark|fire|arc|live wire|flame|acid|leak|slick|oil)/.test(joined),
    };
  }, [location]);

  const visibleNpcs = useMemo(
    () => location.npcs.filter((n) => n.status !== 'FLED').slice(0, 5),
    [location.npcs]
  );

  const uncollectedLoot = useMemo(
    () => location.droppedLoot.filter((d) => !d.collected).slice(0, 2),
    [location.droppedLoot]
  );

  const playerPos = COVER_COORDS[playerCover] ?? COVER_COORDS.SOLID_COVER;

  if (collapsed) {
    return (
      <div
        className="w-full border-b px-3.5 sm:px-5 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono"
        style={{
          backgroundColor: 'var(--pg-board-bg)',
          borderColor: 'var(--pg-border-subtle)',
          color: 'var(--pg-text-muted)',
        }}
      >
        <span className="truncate">
          Board hidden · {location.name} ({visibleNpcs.filter((n) => n.status === 'ACTIVE').length} present)
        </span>
        <button
          type="button"
          onClick={() => {
            sfx.playClick(1.05);
            onToggleCollapse();
          }}
          className="inline-flex items-center gap-1 font-sans text-xs font-medium shrink-0"
          style={{ color: 'var(--pg-accent)' }}
        >
          <span>Show Board</span>
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      className="relative w-full border-b select-none overflow-hidden"
      style={{
        backgroundColor: 'var(--pg-board-bg)',
        borderColor: 'var(--pg-border-subtle)',
      }}
      data-testid="visual-play-board"
    >
      <div className="max-w-3xl mx-auto relative">
        {/* Strictly View-Only Visual Play Mat (Zero Click/Hover Interactivity) */}
        <svg
          viewBox="0 0 640 218"
          className="w-full h-auto block max-h-[225px] pointer-events-none"
          style={{ pointerEvents: 'none' }}
          role="img"
          aria-label={`View-only scene board for ${location.name} under ${lightState} lighting`}
          data-testid="visual-play-board-svg"
        >
          <defs>
            <pattern id="pg-room-grid" width="28" height="28" patternUnits="userSpaceOnUse">
              <path
                d="M 28 0 L 0 0 0 28"
                fill="none"
                stroke="var(--pg-board-grid)"
                strokeWidth="1"
              />
            </pattern>
            <radialGradient id="pg-bright-wash" cx="50%" cy="35%" r="65%">
              <stop offset="0%" stopColor="var(--pg-accent)" stopOpacity="0.14" />
              <stop offset="100%" stopColor="var(--pg-board-bg)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="pg-torch-cone" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
              <stop offset="65%" stopColor="var(--pg-accent)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Base tabletop floor */}
          <rect width="640" height="218" fill="var(--pg-board-bg)" />
          <rect
            x="18"
            y="18"
            width="604"
            height="184"
            rx="10"
            fill="url(#pg-room-grid)"
            stroke="var(--pg-border)"
            strokeWidth="1.4"
          />

          {/* Room Lighting Layer (smoothly shifts BRIGHT / DIM / PITCH_BLACK) */}
          <rect
            x="19"
            y="19"
            width="602"
            height="182"
            rx="9"
            fill={
              lightState === 'BRIGHT'
                ? 'url(#pg-bright-wash)'
                : lightState === 'PITCH_BLACK'
                  ? '#020306'
                  : '#05070c'
            }
            style={{
              opacity: lightState === 'BRIGHT' ? 0.9 : lightState === 'PITCH_BLACK' ? 0.68 : 0.28,
              transition: 'opacity 550ms ease, fill 550ms ease',
            }}
          />

          {/* Step 1 Turn Choreography: Single-shot Board Shift / Hazard Flash */}
          {turnPulseKey && hazardFlashTone !== 'none' && (
            <rect
              key={`${turnPulseKey}-${hazardFlashTone}`}
              x="19"
              y="19"
              width="602"
              height="182"
              rx="9"
              fill={hazardFlashTone === 'danger' ? 'var(--pg-danger)' : 'var(--pg-accent)'}
              className="pg-board-flash"
              data-testid="board-shift-flash"
            />
          )}

          {/* Subtle Range Band Guide Lines (FAR / MID / CLOSE) */}
          <line x1="28" y1="84" x2="612" y2="84" stroke="var(--pg-border-subtle)" strokeDasharray="4 6" strokeWidth="1" />
          <line x1="28" y1="122" x2="612" y2="122" stroke="var(--pg-border-subtle)" strokeDasharray="4 6" strokeWidth="1" />
          <text x="30" y="54" fontSize="8.5" fontFamily="ui-monospace, monospace" fill="var(--pg-text-muted)" opacity="0.55">
            FAR
          </text>
          <text x="30" y="97" fontSize="8.5" fontFamily="ui-monospace, monospace" fill="var(--pg-text-muted)" opacity="0.55">
            MID
          </text>
          <text x="30" y="135" fontSize="8.5" fontFamily="ui-monospace, monospace" fill="var(--pg-text-muted)" opacity="0.55">
            CLOSE
          </text>

          {/* Animated Room Hazards */}
          {hazardFlags.smoke && (
            <g className="pg-smoke-drift">
              <ellipse cx="220" cy="96" rx="88" ry="22" fill="var(--pg-text-muted)" opacity="0.22" />
              <ellipse cx="430" cy="112" rx="76" ry="18" fill="var(--pg-text-muted)" opacity="0.18" />
            </g>
          )}
          {hazardFlags.laser && (
            <g className="pg-laser-sweep">
              <line x1="320" y1="22" x2="210" y2="148" stroke="var(--pg-danger)" strokeWidth="1.4" strokeDasharray="5 3" opacity="0.7" />
              <line x1="320" y1="22" x2="430" y2="148" stroke="var(--pg-danger)" strokeWidth="1.2" opacity="0.45" />
            </g>
          )}
          {hazardFlags.sparks && (
            <g className="pg-hazard-pulse">
              <circle cx="485" cy="96" r="14" fill="var(--pg-warning)" opacity="0.18" />
              <circle cx="485" cy="96" r="3" fill="var(--pg-warning)" />
            </g>
          )}

          {/* Blood Trail Streak if BLEEDING left tracks */}
          {location.bloodTrail && (
            <path
              d="M 118 176 Q 220 164 316 174"
              fill="none"
              stroke="var(--pg-danger)"
              strokeWidth="2"
              strokeDasharray="3 6"
              opacity="0.75"
            />
          )}

          {/* View-Only Top-Wall Doorways */}
          {exits.map((ex, idx) => {
            const count = exits.length;
            const span = 520;
            const startX = 60;
            const x = count === 1 ? 320 : startX + (span / (count - 1)) * idx;
            const locked = ex.status === 'LOCKED' || ex.status === 'BLOCKED';
            const guarded = ex.status === 'GUARDED';
            const strokeColor = locked
              ? 'var(--pg-danger)'
              : guarded
                ? 'var(--pg-warning)'
                : 'var(--pg-accent)';

            return (
              <g key={ex.id} transform={`translate(${x}, 18)`}>
                <rect
                  x="-54"
                  y="-10"
                  width="108"
                  height="22"
                  rx="5"
                  fill="var(--pg-surface)"
                  stroke={strokeColor}
                  strokeWidth="1.3"
                />
                {locked && (
                  <line x1="-46" y1="12" x2="46" y2="12" stroke="var(--pg-danger)" strokeWidth="2.4" />
                )}
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="600"
                  fill="var(--pg-text)"
                >
                  {ex.name.length > 15 ? `${ex.name.slice(0, 14)}…` : ex.name}
                </text>
              </g>
            );
          })}

          {/* View-Only Cover Zones */}
          <g transform="translate(112, 168)">
            <rect
              x="-66"
              y="-18"
              width="132"
              height="36"
              rx="7"
              fill="var(--pg-surface)"
              fillOpacity={playerCover === 'SOLID_COVER' ? 0.95 : 0.65}
              stroke={playerCover === 'SOLID_COVER' ? 'var(--pg-accent)' : 'var(--pg-border)'}
              strokeWidth={playerCover === 'SOLID_COVER' ? 1.6 : 1.1}
            />
            <text
              x="0"
              y="13"
              textAnchor="middle"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
              fill={playerCover === 'SOLID_COVER' ? 'var(--pg-accent)' : 'var(--pg-text-muted)'}
            >
              SOLID COVER
            </text>
          </g>

          <g transform="translate(320, 168)">
            <rect
              x="-66"
              y="-18"
              width="132"
              height="36"
              rx="7"
              fill="var(--pg-surface)"
              fillOpacity={playerCover === 'FRAGILE_COVER' ? 0.95 : 0.55}
              stroke={playerCover === 'FRAGILE_COVER' ? 'var(--pg-warning)' : 'var(--pg-border)'}
              strokeDasharray="4 3"
              strokeWidth={playerCover === 'FRAGILE_COVER' ? 1.6 : 1.1}
            />
            <text
              x="0"
              y="13"
              textAnchor="middle"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
              fill={playerCover === 'FRAGILE_COVER' ? 'var(--pg-warning)' : 'var(--pg-text-muted)'}
            >
              FRAGILE COVER
            </text>
          </g>

          <g transform="translate(520, 168)">
            <rect
              x="-60"
              y="-18"
              width="120"
              height="36"
              rx="7"
              fill="var(--pg-danger)"
              fillOpacity={playerCover === 'EXPOSED' ? 0.16 : 0.04}
              stroke={playerCover === 'EXPOSED' ? 'var(--pg-danger)' : 'var(--pg-border-subtle)'}
              strokeDasharray="2 4"
              strokeWidth={playerCover === 'EXPOSED' ? 1.5 : 1}
            />
            <text
              x="0"
              y="13"
              textAnchor="middle"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
              fill={playerCover === 'EXPOSED' ? 'var(--pg-danger)' : 'var(--pg-text-muted)'}
            >
              EXPOSED
            </text>
          </g>

          {/* View-Only Dropped Loot Markers on Floor */}
          {uncollectedLoot.map((item, idx) => (
            <g key={item.id} transform={`translate(${214 + idx * 212}, 136)`}>
              <polygon
                points="0,-7 7,0 0,7 -7,0"
                fill="var(--pg-accent)"
                stroke="var(--pg-board-bg)"
                strokeWidth="1.4"
              />
              <text
                x="11"
                y="3"
                fontSize="8.5"
                fontWeight="600"
                fill="var(--pg-accent)"
              >
                {item.title.length > 16 ? `${item.title.slice(0, 15)}…` : item.title}
              </text>
            </g>
          ))}

          {/* View-Only Gliding NPC Tokens Across FAR / MID / CLOSE */}
          {visibleNpcs.map((npc, idx) => {
            const count = visibleNpcs.length;
            const spread = Math.min(340, count * 120);
            const baseX = count === 1 ? 320 : 320 - spread / 2 + (spread / (count - 1)) * idx;
            const band: 'FAR' | 'MID' | 'CLOSE' =
              npc.status === 'DEAD'
                ? 'MID'
                : npc.disposition === 'hostile'
                  ? location.distance
                  : location.distance === 'CLOSE'
                    ? 'MID'
                    : 'FAR';
            const ny = RANGE_Y[band] + (idx % 2 === 0 ? -4 : 6);
            const color = attitudeColor(npc);
            const armed = isNpcArmed(npc);

            return (
              <g
                key={npc.id}
                style={{
                  transform: `translate(${baseX}px, ${ny}px)`,
                  transition: 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                data-testid={npc.entityType === 'MONSTER' ? 'board-monster-token' : 'board-npc-token'}
              >
                <foreignObject x="-16" y="-16" width="32" height="32">
                  <div className="w-[32px] h-[32px] flex items-center justify-center">
                    <EntityPortrait entity={npc} size={32} variant="token" />
                  </div>
                </foreignObject>

                {armed && (
                  <g transform="translate(13, -12)">
                    <circle r="5.5" fill="var(--pg-board-bg)" stroke={color} strokeWidth="1" />
                    <path
                      d={
                        npc.entityType === 'MONSTER'
                          ? 'M -2.5 -2 L 0 2.5 L 2.5 -2'
                          : 'M -2.5 1 L 2.5 1 M 0.8 -1 L 2.5 1 L 0.8 3'
                      }
                      stroke={color}
                      strokeWidth="1.4"
                      fill="none"
                      strokeLinecap="round"
                    />
                  </g>
                )}

                <text
                  y="25"
                  textAnchor="middle"
                  fontSize="8.5"
                  fontWeight="600"
                  fill="var(--pg-text)"
                  stroke="var(--pg-board-bg)"
                  strokeWidth="3"
                  style={{ paintOrder: 'stroke fill' }}
                >
                  {npc.name.split(' ')[0]}
                </text>
              </g>
            );
          })}

          {/* Sliding Custom SVG Player Avatar Piece */}
          <g
            style={{
              transform: `translate(${playerPos.x - 19}px, ${playerPos.y - 31}px)`,
              transition: 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            {lightState === 'PITCH_BLACK' && (
              <circle cx="19" cy="19" r="56" fill="url(#pg-torch-cone)" />
            )}
            <foreignObject x="0" y="0" width="38" height="38">
              <div className="w-[38px] h-[38px] flex items-center justify-center">
                <AvatarSvg avatar={avatar} size={36} variant="token" />
              </div>
            </foreignObject>
          </g>
        </svg>
      </div>
    </div>
  );
};
