import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Crown,
  MapPin,
  Package,
  Shield,
  Skull,
  Users,
} from 'lucide-react';
import type { SimNode, SimWorld } from '../sim/types';
import type { DeadLineageRecord, V3PlayerState } from '../sim/v3Campaign';

export interface InteractiveNodeMapProps {
  world: SimWorld;
  player: V3PlayerState;
  deadLineage: DeadLineageRecord[];
  currencySymbol: string;
  campaignAlive: boolean;
  onTravelToNode: (nodeName: string) => void;
}

const FACTION_COLORS = [
  '#eab308', // Amber Gold
  '#38bdf8', // Electric Cyan
  '#f43f5e', // Crimson
  '#10b981', // Emerald
  '#a855f7', // Violet
  '#f97316', // Signal Orange
];
const NEUTRAL_COLOR = '#94a3b8';

const MAP_W = 860;
const MAP_H = 540;

interface NodeCoord {
  x: number;
  y: number;
}

interface ZoneClusterBox {
  zone: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function computeDeterministicLayout(nodes: SimNode[]): {
  coords: Record<string, NodeCoord>;
  zoneBoxes: ZoneClusterBox[];
} {
  const coords: Record<string, NodeCoord> = {};
  if (nodes.length === 0) return { coords, zoneBoxes: [] };

  // Group nodes deterministically by zone order
  const zoneOrder: string[] = [];
  const byZone = new Map<string, SimNode[]>();
  for (const n of nodes) {
    if (!byZone.has(n.zone)) {
      zoneOrder.push(n.zone);
      byZone.set(n.zone, []);
    }
    byZone.get(n.zone)!.push(n);
  }

  const zCount = zoneOrder.length;
  const cols = zCount <= 2 ? zCount : zCount === 3 ? 3 : Math.min(3, Math.ceil(Math.sqrt(zCount)));
  const rows = Math.ceil(zCount / cols);

  const padX = 56;
  const padY = 58;
  const cellW = (MAP_W - padX * 2) / cols;
  const cellH = (MAP_H - padY * 2) / rows;

  zoneOrder.forEach((zone, zIdx) => {
    const col = zIdx % cols;
    const row = Math.floor(zIdx / cols);
    const zNodes = byZone.get(zone)!;
    const originX = padX + col * cellW;
    const originY = padY + row * cellH;
    const innerPadX = Math.min(48, cellW * 0.16);
    const innerPadY = Math.min(48, cellH * 0.18);
    const usableW = Math.max(70, cellW - innerPadX * 2);
    const usableH = Math.max(72, cellH - innerPadY * 2);

    zNodes.forEach((node, i) => {
      const count = zNodes.length;
      if (count === 1) {
        coords[node.id] = {
          x: originX + cellW / 2,
          y: originY + cellH / 2 + 6,
        };
      } else if (count === 2) {
        coords[node.id] = {
          x: originX + cellW / 2 + (i === 0 ? -usableW * 0.26 : usableW * 0.26),
          y: originY + cellH / 2 + (i === 0 ? -usableH * 0.18 : usableH * 0.24),
        };
      } else {
        const angle = ((i / count) * Math.PI * 2) - Math.PI / 2 + (zIdx % 2) * 0.35;
        const rx = Math.min(usableW * 0.42, 96);
        const ry = Math.min(usableH * 0.38, 92);
        coords[node.id] = {
          x: originX + cellW / 2 + Math.cos(angle) * rx,
          y: originY + cellH / 2 + 8 + Math.sin(angle) * ry,
        };
      }
    });
  });

  // Deterministic collision-avoidance pass so pins and labels never overlap
  const minDist = 116;
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = coords[nodes[i].id];
        const b = coords[nodes[j].id];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) / 2;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x = Math.max(80, Math.min(MAP_W - 80, a.x - nx * push));
          a.y = Math.max(76, Math.min(MAP_H - 68, a.y - ny * push));
          b.x = Math.max(80, Math.min(MAP_W - 80, b.x + nx * push));
          b.y = Math.max(76, Math.min(MAP_H - 68, b.y + ny * push));
        }
      }
    }
  }

  // Compute bounding cluster boxes with extra top headroom for the zone title
  const zoneBoxes: ZoneClusterBox[] = zoneOrder.map((zone) => {
    const pts = byZone.get(zone)!.map((n) => coords[n.id]);
    const minX = Math.min(...pts.map((p) => p.x)) - 64;
    const maxX = Math.max(...pts.map((p) => p.x)) + 64;
    const minY = Math.min(...pts.map((p) => p.y)) - 54;
    const maxY = Math.max(...pts.map((p) => p.y)) + 48;
    const x = Math.max(14, minX);
    const y = Math.max(14, minY);
    return {
      zone,
      x,
      y,
      w: Math.min(MAP_W - 14, maxX) - x,
      h: Math.min(MAP_H - 14, maxY) - y,
    };
  });

  return { coords, zoneBoxes };
}

function shortLabel(name: string, maxLen = 19): string {
  return name.length > maxLen ? `${name.slice(0, maxLen - 1)}…` : name;
}

export function InteractiveNodeMap({
  world,
  player,
  deadLineage,
  currencySymbol,
  campaignAlive,
  onTravelToNode,
}: InteractiveNodeMapProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>(player.currentNodeId);

  const factionColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    world.factions.forEach((f, idx) => {
      map[f.id] = FACTION_COLORS[idx % FACTION_COLORS.length];
    });
    return map;
  }, [world.factions]);

  const { coords, zoneBoxes } = useMemo(
    () => computeDeterministicLayout(world.nodes),
    [world.nodes],
  );

  // Deduplicated undirected edge pairs
  const edges = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ a: string; b: string; adjacentToPlayer: boolean }> = [];
    for (const node of world.nodes) {
      for (const targetId of node.connections) {
        if (!coords[targetId]) continue;
        const key = node.id < targetId ? `${node.id}::${targetId}` : `${targetId}::${node.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const adjacentToPlayer =
          node.id === player.currentNodeId || targetId === player.currentNodeId;
        list.push({ a: node.id, b: targetId, adjacentToPlayer });
      }
    }
    return list;
  }, [world.nodes, coords, player.currentNodeId]);

  const currentNode = world.nodes.find((n) => n.id === player.currentNodeId) ?? world.nodes[0];
  const selectedNode =
    world.nodes.find((n) => n.id === selectedNodeId) ?? currentNode;

  const isSelectedCurrent = selectedNode?.id === player.currentNodeId;
  const isSelectedReachable = Boolean(
    selectedNode &&
      currentNode &&
      currentNode.connections.includes(selectedNode.id),
  );

  const selectedFaction = selectedNode?.controllerFactionId
    ? world.factions.find((f) => f.id === selectedNode.controllerFactionId) ?? null
    : null;
  const selectedColor = selectedNode?.controllerFactionId
    ? factionColorMap[selectedNode.controllerFactionId] ?? NEUTRAL_COLOR
    : NEUTRAL_COLOR;

  const selectedActors = useMemo(
    () =>
      selectedNode
        ? world.actors.filter((a) => a.alive && a.locationId === selectedNode.id)
        : [],
    [world.actors, selectedNode],
  );

  const selectedFloorAssets = useMemo(
    () =>
      selectedNode
        ? world.assets.filter(
            (a) => a.locationId === selectedNode.id && a.ownerActorId === null,
          )
        : [],
    [world.assets, selectedNode],
  );

  const selectedCorpses = useMemo(
    () =>
      selectedNode
        ? deadLineage.filter((d) => d.diedAtNodeId === selectedNode.id)
        : [],
    [deadLineage, selectedNode],
  );

  return (
    <div data-testid="v3-map-view" className="space-y-3">
      {/* Faction & Symbol Legend Bar */}
      <div className="pg-bevel-stage rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5">
          {world.factions.map((f) => (
            <span key={f.id} className="inline-flex items-center gap-1.5 text-[var(--pg-text)]">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
                style={{ backgroundColor: factionColorMap[f.id] ?? NEUTRAL_COLOR }}
              />
              <span className="truncate max-w-[140px] font-medium">{f.name}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 text-[var(--pg-text-muted)]">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400/80 border border-white/20" />
            <span>Unclaimed</span>
          </span>
        </div>

        <div className="flex items-center gap-3 text-[10px] text-[var(--pg-text-muted)]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            You
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3.5 h-0.5 bg-sky-400 rounded-full" />
            Direct Route
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            Hazard
          </span>
        </div>
      </div>

      {/* Interactive 3D-Shaded SVG Map Canvas */}
      <div className="pg-bevel-stage rounded-2xl overflow-hidden relative">
        <svg
          data-testid="v4-interactive-svg-map"
          viewBox={`0 0 ${MAP_W} ${MAP_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Interactive Territory Map"
        >
          <defs>
            <radialGradient id="pg-map-bg" cx="50%" cy="46%" r="68%">
              <stop offset="0%" stopColor="#141c2c" />
              <stop offset="100%" stopColor="#080c14" />
            </radialGradient>
            <pattern id="pg-map-grid" width="36" height="36" patternUnits="userSpaceOnUse">
              <path
                d="M 36 0 L 0 0 0 36"
                fill="none"
                stroke="rgba(148,163,184,0.07)"
                strokeWidth="1"
              />
            </pattern>
            <radialGradient id="pg-node-core" cx="32%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="60%" stopColor="#131b2b" />
              <stop offset="100%" stopColor="#070a11" />
            </radialGradient>
            <linearGradient id="pg-route-lit" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
          </defs>

          {/* Tactical Blueprint Backdrop */}
          <rect width={MAP_W} height={MAP_H} fill="url(#pg-map-bg)" />
          <rect width={MAP_W} height={MAP_H} fill="url(#pg-map-grid)" />

          {/* Zone Cluster Enclosures */}
          {zoneBoxes.map((zb) => (
            <g key={zb.zone}>
              <rect
                x={zb.x}
                y={zb.y}
                width={zb.w}
                height={zb.h}
                rx="18"
                fill="rgba(255,255,255,0.022)"
                stroke="rgba(148,163,184,0.14)"
                strokeWidth="1"
                strokeDasharray="5 5"
              />
              <text
                x={zb.x + 14}
                y={zb.y + 18}
                fill="rgba(148,163,184,0.46)"
                fontSize="10"
                fontWeight="800"
                letterSpacing="1.6"
              >
                {zb.zone.toUpperCase()}
              </text>
            </g>
          ))}

          {/* Standard & Illuminated Travel Conduits */}
          {edges.map((edge) => {
            const p1 = coords[edge.a];
            const p2 = coords[edge.b];
            if (!p1 || !p2) return null;
            const mx = (p1.x + p2.x) / 2;
            const my = (p1.y + p2.y) / 2;
            return (
              <g key={`${edge.a}-${edge.b}`}>
                {edge.adjacentToPlayer ? (
                  <>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="rgba(56,189,248,0.22)"
                      strokeWidth="9"
                      strokeLinecap="round"
                    />
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="url(#pg-route-lit)"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                    <circle cx={mx} cy={my} r="3" fill="#bae6fd" />
                  </>
                ) : (
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke="rgba(148,163,184,0.26)"
                    strokeWidth="2.2"
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />
                )}
              </g>
            );
          })}

          {/* 3D-Shaded Interactive Node Pins */}
          {world.nodes.map((node) => {
            const pt = coords[node.id];
            if (!pt) return null;
            const isCurrent = node.id === player.currentNodeId;
            const isSelected = node.id === selectedNode?.id;
            const isReachable = Boolean(currentNode?.connections.includes(node.id));
            const isOwned = player.ownedNodeIds.includes(node.id);
            const factionColor = node.controllerFactionId
              ? factionColorMap[node.controllerFactionId] ?? NEUTRAL_COLOR
              : NEUTRAL_COLOR;
            const actorCount = world.actors.filter(
              (a) => a.alive && a.locationId === node.id,
            ).length;
            const lootCount = world.assets.filter(
              (a) => a.locationId === node.id && a.ownerActorId === null,
            ).length;
            const hasCorpse = deadLineage.some(
              (d) => d.diedAtNodeId === node.id,
            );
            const label = shortLabel(node.name, 18);
            const labelWidth = Math.max(76, label.length * 6.5 + 16);

            return (
              <g
                key={node.id}
                data-testid={`map-node-${node.id}`}
                transform={`translate(${pt.x}, ${pt.y})`}
                onClick={() => setSelectedNodeId(node.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(node.id);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${node.name}, ${node.zone}${isCurrent ? ' (Current location)' : isReachable ? ' (Direct route)' : ''}`}
                className="cursor-pointer outline-none"
              >
                {/* Animated sonar beacon on current location */}
                {isCurrent && (
                  <circle
                    cx="0"
                    cy="0"
                    r="23"
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth="2.5"
                    className="pg-beacon-ping"
                  />
                )}

                {/* Selection focus ring */}
                {isSelected && (
                  <circle
                    cx="0"
                    cy="0"
                    r="27"
                    fill="none"
                    stroke="#f8fafc"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                  />
                )}

                {/* Ground drop shadow */}
                <ellipse cx="0" cy="18" rx="18" ry="5" fill="rgba(0,0,0,0.55)" />

                {/* Outer faction-colored beveled ring */}
                <circle
                  cx="0"
                  cy="0"
                  r={isCurrent ? 22 : 19}
                  fill={factionColor}
                  fillOpacity={isCurrent ? '0.28' : isReachable ? '0.2' : '0.14'}
                  stroke={isCurrent ? '#fbbf24' : factionColor}
                  strokeWidth={isCurrent ? '3' : isReachable ? '2.4' : '1.8'}
                />

                {/* 3D radial-shaded core */}
                <circle
                  cx="0"
                  cy="0"
                  r={isCurrent ? 16.5 : 14.5}
                  fill="url(#pg-node-core)"
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="1"
                />

                {/* Upper-left specular crescent highlight */}
                <path
                  d="M-9 -8 A12 12 0 0 1 7 -10"
                  fill="none"
                  stroke="rgba(255,255,255,0.34)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />

                {/* Center monogram or YOU marker */}
                {isCurrent ? (
                  <text
                    x="0"
                    y="3.5"
                    textAnchor="middle"
                    fill="#fde68a"
                    fontSize="9"
                    fontWeight="900"
                    letterSpacing="0.8"
                  >
                    YOU
                  </text>
                ) : (
                  <text
                    x="0"
                    y="3.8"
                    textAnchor="middle"
                    fill="#e2e8f0"
                    fontSize="10"
                    fontWeight="800"
                  >
                    {node.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase()}
                  </text>
                )}

                {/* Micro-badge Top-Right: Hazard warning triangle */}
                {node.hazard && (
                  <g transform="translate(15, -15)">
                    <polygon
                      points="0,-7 7,5 -7,5"
                      fill="#e11d48"
                      stroke="#fecdd3"
                      strokeWidth="1"
                    />
                    <text
                      x="0"
                      y="3.2"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="8"
                      fontWeight="900"
                    >
                      !
                    </text>
                  </g>
                )}

                {/* Micro-badge Top-Left: Player-owned crown diamond */}
                {isOwned && (
                  <g transform="translate(-15, -15)">
                    <circle cx="0" cy="0" r="6.5" fill="#d97706" stroke="#fef08a" strokeWidth="1" />
                    <polygon points="-3.2,2.5 -3.8,-2.2 0,0.4 3.8,-2.2 3.2,2.5" fill="#fef9c3" />
                  </g>
                )}

                {/* Micro-badge Bottom-Right: Living actor count */}
                {actorCount > 0 && (
                  <g transform="translate(15, 13)">
                    <circle cx="0" cy="0" r="7" fill="#0284c7" stroke="#e0f2fe" strokeWidth="1" />
                    <text
                      x="0"
                      y="3"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="8.5"
                      fontWeight="800"
                    >
                      {actorCount}
                    </text>
                  </g>
                )}

                {/* Micro-badge Bottom-Left: Corpse Stash or Floor Loot Spark */}
                {hasCorpse ? (
                  <g transform="translate(-15, 13)">
                    <circle cx="0" cy="0" r="7" fill="#9f1239" stroke="#fda4af" strokeWidth="1" />
                    <text
                      x="0"
                      y="3"
                      textAnchor="middle"
                      fill="#ffe4e6"
                      fontSize="8"
                      fontWeight="900"
                    >
                      ☠
                    </text>
                  </g>
                ) : lootCount > 0 ? (
                  <g transform="translate(-15, 13)">
                    <circle cx="0" cy="0" r="5.2" fill="#f59e0b" stroke="#fef3c7" strokeWidth="1" />
                  </g>
                ) : null}

                {/* High-contrast label pill below pin */}
                <g transform="translate(0, 29)">
                  <rect
                    x={-labelWidth / 2}
                    y="-8.5"
                    width={labelWidth}
                    height="17"
                    rx="5"
                    fill={isSelected ? 'rgba(248,250,252,0.96)' : 'rgba(9,13,22,0.9)'}
                    stroke={isCurrent ? '#fbbf24' : isSelected ? '#ffffff' : 'rgba(148,163,184,0.28)'}
                    strokeWidth="1"
                  />
                  <text
                    x="0"
                    y="3"
                    textAnchor="middle"
                    fill={isSelected ? '#0f172a' : '#f1f5f9'}
                    fontSize="9.5"
                    fontWeight="700"
                  >
                    {label}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Tap-to-Inspect Node Drawer */}
      {selectedNode && (
        <div
          data-testid="v4-map-inspect-drawer"
          className="pg-bevel-stage rounded-2xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: selectedColor }}
                />
                <h3 className="text-base font-extrabold text-[var(--pg-text)] truncate">
                  {selectedNode.name}
                </h3>
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--pg-text-muted)]">
                  · {selectedNode.zone}
                </span>
                {isSelectedCurrent && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-[0.1em] bg-amber-500/20 text-amber-300 border border-amber-400/40">
                    Current Position
                  </span>
                )}
                {player.ownedNodeIds.includes(selectedNode.id) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-[0.1em] bg-amber-500/15 text-amber-300 border border-amber-500/35">
                    <Crown className="w-3 h-3" />
                    Owned
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--pg-text-muted)]">
                {selectedNode.description}
              </p>
            </div>

            {/* 1-Tap Travel CTA when directly adjacent */}
            <div className="shrink-0 flex items-center gap-2">
              {isSelectedReachable && campaignAlive ? (
                <button
                  type="button"
                  data-testid="v4-map-travel-btn"
                  onClick={() => onTravelToNode(selectedNode.name)}
                  className="pg-btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[var(--pg-accent)] text-[var(--pg-accent-fg)] text-xs font-extrabold uppercase tracking-[0.08em] shadow-md cursor-pointer whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Travel to {selectedNode.name}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : !isSelectedCurrent ? (
                <span className="px-2.5 py-1.5 rounded-lg bg-black/35 border border-white/10 text-[11px] text-[var(--pg-text-muted)] whitespace-nowrap">
                  Not directly linked
                </span>
              ) : null}
            </div>
          </div>

          {/* Security & Wealth Bars + Controller */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-black/30 border border-white/8 px-3 py-2">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.1em] text-[var(--pg-text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <Shield className="w-3 h-3" />
                  Security
                </span>
                <span className="font-bold text-[var(--pg-text)] tabular-nums">
                  {selectedNode.security}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-black/50 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${selectedNode.security}%`,
                    backgroundColor:
                      selectedNode.security >= 70
                        ? '#f43f5e'
                        : selectedNode.security >= 40
                          ? '#f59e0b'
                          : '#10b981',
                  }}
                />
              </div>
            </div>

            <div className="rounded-xl bg-black/30 border border-white/8 px-3 py-2">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.1em] text-[var(--pg-text-muted)]">
                <span>Wealth Index</span>
                <span className="font-bold text-amber-300 tabular-nums">
                  {selectedNode.wealth}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-black/50 overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-400"
                  style={{ width: `${selectedNode.wealth}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl bg-black/30 border border-white/8 px-3 py-2 flex flex-col justify-center">
              <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--pg-text-muted)]">
                Controller
              </div>
              <div className="mt-0.5 font-bold text-[var(--pg-text)] truncate">
                {selectedFaction ? selectedFaction.name : 'Unclaimed Territory'}
              </div>
            </div>
          </div>

          {/* Active Hazard Alert */}
          {selectedNode.hazard && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/40 px-3 py-2 flex items-center gap-2 text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                <strong className="uppercase tracking-[0.08em] text-rose-300 mr-1.5">
                  Hazard:
                </strong>
                {selectedNode.hazard}
              </span>
            </div>
          )}

          {/* Affordance Tags + Present Actors + Floor Loot + Corpse Stashes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--pg-text-muted)] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Present ({selectedActors.length})
              </div>
              {selectedActors.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedActors.map((a) => (
                    <span
                      key={a.id}
                      className="px-2 py-1 rounded-lg bg-[var(--pg-surface-elevated)] border border-[var(--pg-border)] text-[11px] text-[var(--pg-text)]"
                    >
                      <span className="font-semibold">{a.name}</span>
                      <span className="text-[var(--pg-text-muted)]"> · {a.role}</span>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--pg-text-muted)]">No known actors spotted here.</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--pg-text-muted)] flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5" />
                On-Site Assets & Stashes ({selectedFloorAssets.length + selectedCorpses.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedFloorAssets.map((item) => (
                  <span
                    key={item.id}
                    className="px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200"
                  >
                    {item.name} ({currencySymbol}
                    {item.value})
                  </span>
                ))}
                {selectedCorpses.map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200"
                  >
                    <Skull className="w-3 h-3 text-rose-400" />
                    {c.stashAssetName} ({c.name})
                  </span>
                ))}
                {selectedFloorAssets.length === 0 && selectedCorpses.length === 0 && (
                  <span className="text-[11px] text-[var(--pg-text-muted)]">None visible on deck.</span>
                )}
              </div>
            </div>
          </div>

          {/* Connected Routes Quick-Select */}
          <div className="pt-2 border-t border-[var(--pg-border-subtle)] flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--pg-text-muted)] mr-1">
              Connected Routes:
            </span>
            {selectedNode.connections.map((cid) => {
              const target = world.nodes.find((n) => n.id === cid);
              if (!target) return null;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setSelectedNodeId(cid)}
                  className="px-2.5 py-1 rounded-lg bg-[var(--pg-surface-elevated)] border border-[var(--pg-border)] text-[11px] font-medium text-[var(--pg-text)] hover:border-[var(--pg-accent)] cursor-pointer transition-colors"
                >
                  {target.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
