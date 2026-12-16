import React, { useMemo } from 'react';
import type { AvatarConfig, LocationNode, NpcThreatTag } from '../types/game';
import { AvatarSvg } from './AvatarSvg';

interface PlayBoardSvgProps {
  locations: LocationNode[];
  currentLocationId: string;
  inspectedLocationId: string;
  avatar: AvatarConfig;
  onSelectLocation: (loc: LocationNode) => void;
}

const THREAT_COLORS: Record<NpcThreatTag, string> = {
  UNARMED_CIVILIAN: '#6cb899',
  IMPROVISED_DEFENDER: '#e09132',
  ARMED_GUARD: '#d9534f',
  HEAVY_ENFORCER: '#c72c41',
};

export const PlayBoardSvg: React.FC<PlayBoardSvgProps> = ({
  locations,
  currentLocationId,
  inspectedLocationId,
  avatar,
  onSelectLocation,
}) => {
  const currentLoc = useMemo(
    () => locations.find((l) => l.id === currentLocationId) ?? locations[0],
    [locations, currentLocationId]
  );

  const adjacentSet = useMemo(
    () => new Set(currentLoc?.connections ?? []),
    [currentLoc]
  );

  const edges = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      key: string;
      a: LocationNode;
      b: LocationNode;
      isReachable: boolean;
    }> = [];
    const byId = new Map(locations.map((l) => [l.id, l]));
    for (const loc of locations) {
      for (const cid of loc.connections) {
        const key = [loc.id, cid].sort().join('--');
        if (seen.has(key)) continue;
        seen.add(key);
        const other = byId.get(cid);
        if (!other) continue;
        const isReachable = loc.id === currentLocationId || other.id === currentLocationId;
        list.push({ key, a: loc, b: other, isReachable });
      }
    }
    return list;
  }, [locations, currentLocationId]);

  const toX = (n: number) => n * 6; // 0..600 viewBox
  const toY = (n: number) => n * 4.2; // 0..420 viewBox

  const playerX = currentLoc ? toX(currentLoc.x) : 300;
  const playerY = currentLoc ? toY(currentLoc.y) : 210;

  return (
    <div
      className="relative w-full rounded-2xl border overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--pg-board-bg)',
        borderColor: 'var(--pg-border)',
      }}
      data-testid="play-board-svg"
    >
      <svg
        viewBox="0 0 600 420"
        className="w-full h-auto block"
        role="img"
        aria-label={`Open-world tactical board showing ${locations.length} interconnected locations`}
      >
        <defs>
          <pattern id="pg-board-dots" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="1" fill="var(--pg-board-grid)" />
          </pattern>
        </defs>

        <rect width="600" height="420" fill="url(#pg-board-dots)" />

        {/* Subtle compass corner marks */}
        <path d="M 16 32 L 16 16 L 32 16" fill="none" stroke="var(--pg-border)" strokeWidth="1.5" />
        <path d="M 568 16 L 584 16 L 584 32" fill="none" stroke="var(--pg-border)" strokeWidth="1.5" />
        <path d="M 16 388 L 16 404 L 32 404" fill="none" stroke="var(--pg-border)" strokeWidth="1.5" />
        <path d="M 568 404 L 584 404 L 584 388" fill="none" stroke="var(--pg-border)" strokeWidth="1.5" />

        {/* Interconnected Passages */}
        {edges.map((e) => (
          <line
            key={e.key}
            x1={toX(e.a.x)}
            y1={toY(e.a.y)}
            x2={toX(e.b.x)}
            y2={toY(e.b.y)}
            stroke={e.isReachable ? 'var(--pg-accent)' : 'var(--pg-border)'}
            strokeWidth={e.isReachable ? 2.4 : 1.5}
            strokeOpacity={e.isReachable ? 0.85 : 0.45}
            strokeDasharray={e.isReachable ? undefined : '5 5'}
          />
        ))}

        {/* Location Nodes */}
        {locations.map((loc) => {
          const cx = toX(loc.x);
          const cy = toY(loc.y);
          const isCurrent = loc.id === currentLocationId;
          const isAdjacent = adjacentSet.has(loc.id);
          const isInspected = loc.id === inspectedLocationId;
          const isFogged = !loc.discovered && !loc.visited && !isCurrent && !isAdjacent;
          const livingNpcs = loc.npcs.filter((n) => n.status === 'ACTIVE');
          const hasHiddenClue = loc.clues.some((c) => !c.discovered);
          const hasLegacy = loc.droppedLoot.some((d) => d.itemType === 'legacy');
          const isAlerted = loc.noise === 'LOUD' || loc.noise === 'ALERT';

          return (
            <g
              key={loc.id}
              transform={`translate(${cx}, ${cy})`}
              className="cursor-pointer"
              opacity={isFogged ? 0.42 : 1}
              onClick={() => {
                onSelectLocation(loc);
              }}
            >
              {/* Active LOUD / ALERT outer pulse */}
              {isAlerted && !isFogged && (
                <circle
                  r={27}
                  fill="none"
                  stroke={loc.noise === 'LOUD' ? 'var(--pg-danger)' : 'var(--pg-warning)'}
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                  className="pg-hazard-pulse"
                />
              )}

              {/* Reachable adjacent ring */}
              {isAdjacent && (
                <circle
                  r={24}
                  fill="var(--pg-accent)"
                  fillOpacity="0.09"
                  stroke="var(--pg-accent)"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                />
              )}

              {/* Node Base */}
              <circle
                r={isCurrent ? 22 : 16}
                fill={
                  isCurrent
                    ? 'var(--pg-surface-elevated)'
                    : loc.visited
                      ? 'var(--pg-surface)'
                      : 'var(--pg-bg)'
                }
                stroke={
                  isCurrent || isInspected
                    ? 'var(--pg-accent)'
                    : isAdjacent
                      ? 'var(--pg-accent-strong)'
                      : 'var(--pg-border)'
                }
                strokeWidth={isCurrent ? 2.5 : isInspected ? 2.2 : 1.6}
                strokeDasharray={isFogged ? '3 3' : undefined}
              />

              {/* Graveyard Legacy Marker */}
              {hasLegacy && (
                <g transform="translate(-15, -14)">
                  <circle r="6" fill="var(--pg-danger)" stroke="var(--pg-board-bg)" strokeWidth="1.2" />
                  <text y="3" textAnchor="middle" fontSize="8" fontWeight="700" fill="#ffffff">
                    †
                  </text>
                </g>
              )}

              {/* Clue diamond marker */}
              {hasHiddenClue && loc.discovered && !isCurrent && !hasLegacy && (
                <polygon
                  points="-15,-12 -11,-16 -7,-12 -11,-8"
                  fill="var(--pg-accent)"
                />
              )}

              {/* NPC Threat Pips around upper-right rim (hidden in fog) */}
              {!isFogged &&
                livingNpcs.slice(0, 3).map((npc, idx) => (
                  <circle
                    key={npc.id}
                    cx={13 + idx * 6}
                    cy={-13}
                    r={4}
                    fill={THREAT_COLORS[npc.threatTag]}
                    stroke="var(--pg-board-bg)"
                    strokeWidth="1.4"
                  />
                ))}

              {/* Short Location Label */}
              <text
                y={isCurrent ? 36 : 30}
                textAnchor="middle"
                fill={isCurrent || isAdjacent ? 'var(--pg-text)' : 'var(--pg-text-muted)'}
                stroke="var(--pg-board-bg)"
                strokeWidth="3.5"
                fontSize="10.5"
                fontWeight={isCurrent ? '600' : '500'}
                style={{ pointerEvents: 'none', paintOrder: 'stroke fill' }}
              >
                {isFogged
                  ? 'Uncharted'
                  : loc.name.length > 18
                    ? `${loc.name.slice(0, 16)}…`
                    : loc.name}
              </text>

              {/* Subtle Faction Territory sub-label on visited nodes */}
              {loc.visited && !isFogged && (
                <text
                  y={isCurrent ? 47 : 41}
                  textAnchor="middle"
                  fill="var(--pg-text-muted)"
                  fontSize="8"
                  opacity="0.75"
                  style={{ pointerEvents: 'none' }}
                >
                  {loc.factionPresence.length > 16
                    ? `${loc.factionPresence.slice(0, 15)}…`
                    : loc.factionPresence}
                </text>
              )}
            </g>
          );
        })}

        {/* Animated Moving Custom SVG Player Piece */}
        <g
          style={{
            transform: `translate(${playerX - 20}px, ${playerY - 20}px)`,
            transition: 'transform 420ms cubic-bezier(0.16, 1, 0.3, 1)',
            pointerEvents: 'none',
          }}
        >
          <foreignObject x="0" y="0" width="40" height="40">
            <div className="w-10 h-10 flex items-center justify-center">
              <AvatarSvg avatar={avatar} size={38} variant="token" />
            </div>
          </foreignObject>
        </g>
      </svg>

      {/* Compact Board Legend Strip */}
      <div
        className="px-3.5 py-2 border-t flex flex-wrap items-center justify-between gap-2 text-[11px]"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border-subtle)',
          color: 'var(--pg-text-muted)',
        }}
      >
        <span>Tap any room to inspect · † Legacy corpse</span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#6cb899' }} />
            Civilian
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#e09132' }} />
            Defender
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#d9534f' }} />
            Armed
          </span>
        </span>
      </div>
    </div>
  );
};
