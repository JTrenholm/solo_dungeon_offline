import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type {
  AvatarConfig,
  CoverPosture,
  LocationNode,
  LocationNpc,
} from '../types/game';
import { AvatarSvg } from './AvatarSvg';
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
  onPrefillAction: (phrase: string) => void;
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
  onPrefillAction,
}) => {
  const [inspectedExitId, setInspectedExitId] = useState<string | null>(null);
  const lightState = lightingTag(location.lightingLevel);

  useEffect(() => {
    setInspectedExitId(null);
  }, [location.id]);

  const exits = useMemo(() => {
    return location.connections
      .map((cid) => {
        const target = allLocations.find((l) => l.id === cid);
        if (!target) return null;
        const status = location.exitStatus[cid] ?? 'CLEAR';
        return { id: cid, name: target.name, status, node: target };
      })
      .filter(
        (
          e
        ): e is {
          id: string;
          name: string;
          status: LocationNode['exitStatus'][string];
          node: LocationNode;
        } => Boolean(e)
      )
      .slice(0, 4);
  }, [location, allLocations]);

  const inspectedExit = useMemo(
    () => exits.find((e) => e.id === inspectedExitId) ?? null,
    [exits, inspectedExitId]
  );

  const hazardFlags = useMemo(() => {
    const joined = `${location.hazards.join(' ')} ${location.lighting}`.toLowerCase();
    return {
      laser: /(laser|scanner|turret|beam|tripwire|strobe)/.test(joined),
      smoke: /(smoke|mist|fog|steam|coolant|gas|vapor|dust|ash)/.test(joined),
      sparks: /(spark|fire|arc|live wire|flame|acid|leak|slick|oil)/.test(joined),
      lockedDoor: Object.values(location.exitStatus).some(
        (s) => s === 'LOCKED' || s === 'BLOCKED'
      ),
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

  const primaryCoverProp = location.cover[0] ?? 'Steel Crate';
  const primaryHazardProp = location.hazards[0] ?? 'Loose Grating';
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
        <svg
          viewBox="0 0 640 218"
          className="w-full h-auto block max-h-[225px]"
          role="img"
          aria-label={`Tactical room board for ${location.name} under ${lightState} lighting`}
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
          <rect x="18" y="18" width="604" height="184" rx="10" fill="url(#pg-room-grid)" stroke="var(--pg-border)" strokeWidth="1.4" />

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
              pointerEvents: 'none',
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
              style={{ pointerEvents: 'none' }}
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
            <g className="pg-smoke-drift" style={{ pointerEvents: 'none' }}>
              <ellipse cx="220" cy="96" rx="88" ry="22" fill="var(--pg-text-muted)" opacity="0.22" />
              <ellipse cx="430" cy="112" rx="76" ry="18" fill="var(--pg-text-muted)" opacity="0.18" />
            </g>
          )}
          {hazardFlags.laser && (
            <g className="pg-laser-sweep" style={{ pointerEvents: 'none' }}>
              <line x1="320" y1="22" x2="210" y2="148" stroke="var(--pg-danger)" strokeWidth="1.4" strokeDasharray="5 3" opacity="0.7" />
              <line x1="320" y1="22" x2="430" y2="148" stroke="var(--pg-danger)" strokeWidth="1.2" opacity="0.45" />
            </g>
          )}
          {hazardFlags.sparks && (
            <g className="pg-hazard-pulse" style={{ pointerEvents: 'none' }}>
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
              style={{ pointerEvents: 'none' }}
            />
          )}

          {/* Interactive Top-Wall Doorways (Tap to pre-fill "Move to ...") */}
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
              <g
                key={ex.id}
                transform={`translate(${x}, 18)`}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Exit to ${ex.name} (${ex.status})`}
                onClick={() => {
                  sfx.playClick(1.06);
                  setInspectedExitId((curr) => (curr === ex.id ? null : ex.id));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setInspectedExitId((curr) => (curr === ex.id ? null : ex.id));
                  }
                }}
              >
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

          {/* Interactive Room Props: Cover Prop & Hazard Prop (Tap to pre-fill "Inspect ...") */}
          <g
            transform="translate(112, 168)"
            className="cursor-pointer"
            role="button"
            tabIndex={0}
            aria-label={`Inspect ${primaryCoverProp}`}
            onClick={() => {
              sfx.playClick(1.02);
              onPrefillAction(`Inspect ${primaryCoverProp.toLowerCase()}`);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPrefillAction(`Inspect ${primaryCoverProp.toLowerCase()}`);
              }
            }}
          >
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

          <g
            transform="translate(320, 168)"
            className="cursor-pointer"
            role="button"
            tabIndex={0}
            aria-label={`Inspect ${primaryHazardProp}`}
            onClick={() => {
              sfx.playClick(1.02);
              onPrefillAction(`Inspect ${primaryHazardProp.toLowerCase()}`);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPrefillAction(`Inspect ${primaryHazardProp.toLowerCase()}`);
              }
            }}
          >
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

          {/* Interactive Dropped Loot Tokens on Floor */}
          {uncollectedLoot.map((item, idx) => (
            <g
              key={item.id}
              transform={`translate(${214 + idx * 212}, 136)`}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              aria-label={`Loot ${item.title}`}
              onClick={() => {
                sfx.playClick(1.1);
                onPrefillAction(`Loot ${item.title.toLowerCase()}`);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPrefillAction(`Loot ${item.title.toLowerCase()}`);
                }
              }}
            >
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

          {/* Gliding NPC Tokens Across FAR / MID / CLOSE */}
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
                className="cursor-pointer"
                style={{
                  transform: `translate(${baseX}px, ${ny}px)`,
                  transition: 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                onClick={() => {
                  sfx.playClick(1.04);
                  onPrefillAction(
                    npc.status === 'DEAD'
                      ? `Search ${npc.name}`
                      : npc.disposition === 'hostile'
                        ? `Target ${npc.name}`
                        : `Talk to ${npc.name}`
                  );
                }}
              >
                <circle
                  r={14}
                  fill="var(--pg-surface-elevated)"
                  stroke={color}
                  strokeWidth={npc.disposition === 'hostile' ? 2.2 : 1.6}
                  opacity={npc.status === 'DEAD' ? 0.5 : 1}
                />
                {/* Monogram or X for dead */}
                <text
                  y="3.5"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="700"
                  fill={color}
                >
                  {npc.status === 'DEAD'
                    ? '✕'
                    : npc.name
                        .split(' ')
                        .map((w) => w[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                </text>

                {/* Tiny crisp weapon indicator ONLY if armed */}
                {armed && (
                  <g transform="translate(11, -11)">
                    <circle r="6" fill="var(--pg-board-bg)" stroke={color} strokeWidth="1" />
                    <path
                      d="M -3 1 L 3 1 M 1 -1 L 3 1 L 1 3"
                      stroke={color}
                      strokeWidth="1.4"
                      fill="none"
                      strokeLinecap="round"
                    />
                  </g>
                )}

                {/* Crisp Nameplate */}
                <text
                  y="24"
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
              pointerEvents: 'none',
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

        {/* Compact Exit Room Inspector Card (never auto-teleports) */}
        {inspectedExit && (
          <div
            className="mx-3 mb-2.5 rounded-xl border px-3 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2.5"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-accent)',
            }}
            data-testid="board-room-inspector"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-semibold">{inspectedExit.name}</span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--pg-text-muted)' }}>
                  Adjacent · {inspectedExit.status}
                </span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                NPCs:{' '}
                {inspectedExit.node.discovered || inspectedExit.node.visited
                  ? inspectedExit.node.npcs.filter((n) => n.status !== 'FLED').length > 0
                    ? inspectedExit.node.npcs
                        .filter((n) => n.status !== 'FLED')
                        .map((n) => n.name)
                        .join(', ')
                    : 'None spotted'
                  : 'Unscouted'}{' '}
                · Hazards:{' '}
                {inspectedExit.node.discovered || inspectedExit.node.visited
                  ? inspectedExit.node.hazards[0] ?? 'None noted'
                  : 'Unknown'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  sfx.playClick(1.08);
                  onPrefillAction(`Move to ${inspectedExit.name}`);
                  setInspectedExitId(null);
                }}
                className="min-h-[32px] px-3 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                Draft Move
              </button>
              <button
                type="button"
                aria-label="Close room inspector"
                onClick={() => setInspectedExitId(null)}
                className="min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center"
                style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
