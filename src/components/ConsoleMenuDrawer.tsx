import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Backpack,
  ChevronLeft,
  ChevronRight,
  Globe,
  Map as MapIcon,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  CampaignState,
  CharacterProfile,
  LocationNode,
  MenuTabId,
  RulesetConfig,
  WorldClock,
  WorldPreset,
} from '../types/game';
import { SKILL_META } from '../worlds/builtInWorlds';
import { AvatarSvg } from './AvatarSvg';
import { EntityPortrait } from './EntityPortrait';
import { PlayBoardSvg } from './PlayBoardSvg';
import { SettingsAndVaultPanel } from './SettingsAndVaultPanel';
import type { ParsedVaultResult } from '../storage/importers';
import { sfx } from '../audio/sfx';

export const MENU_TABS: Array<{
  id: MenuTabId;
  label: string;
  keyHint: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'gear', label: 'Gear', keyHint: 'G', Icon: Backpack },
  { id: 'map', label: 'Map', keyHint: 'M', Icon: MapIcon },
  { id: 'cast', label: 'Cast', keyHint: 'N', Icon: Users },
  { id: 'character', label: 'Character', keyHint: 'C', Icon: User },
  { id: 'world', label: 'World', keyHint: 'W', Icon: Globe },
  { id: 'settings', label: 'Settings', keyHint: 'S', Icon: Settings },
];

interface ConsoleMenuDrawerProps {
  open: boolean;
  activeTab: MenuTabId;
  onSelectTab: (tab: MenuTabId) => void;
  onCycleTab: (dir: 1 | -1) => void;
  onClose: () => void;
  campaign: CampaignState;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onTogglePlayMode: () => void;
  onUndoTurn: () => void;
  onDropItem: (itemIndex: number) => void;
  onPrefillAndClose: (phrase: string) => void;
  onInjectWorldEvent: (eventText: string) => void;
  onImportAsset: (result: Extract<ParsedVaultResult, { ok: true }>) => Promise<void> | void;
  onDeleteCustomWorld?: (worldId: string) => Promise<void> | void;
  onReturnToTitle: () => void;
  roster: CharacterProfile[];
  customWorlds: WorldPreset[];
  customRulesets: RulesetConfig[];
}

function getRoomDistance(
  locations: LocationNode[],
  startId: string,
  targetId: string
): number | null {
  if (startId === targetId) return 0;
  const byId = new Map(locations.map((l) => [l.id, l]));
  const visited = new Set<string>([startId]);
  const queue: Array<{ id: string; dist: number }> = [{ id: startId, dist: 0 }];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const node = byId.get(curr.id);
    if (!node) continue;
    for (const next of node.connections) {
      if (next === targetId) return curr.dist + 1;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push({ id: next, dist: curr.dist + 1 });
      }
    }
  }
  return null;
}

/** Genuine circular SVG Pie-Slice Clock */
const PieClockSvg: React.FC<{ clock: WorldClock }> = ({ clock }) => {
  const segs = Math.max(2, clock.segments);
  const cx = 26;
  const cy = 26;
  const r = 22;

  const slices = Array.from({ length: segs }, (_, i) => {
    const startAngle = (i / segs) * Math.PI * 2 - Math.PI / 2;
    const endAngle = ((i + 1) / segs) * Math.PI * 2 - Math.PI / 2;
    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
    const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    const filled = i < clock.filled;
    return { d, filled, i };
  });

  const critical = clock.filled >= clock.segments - 1;

  return (
    <svg viewBox="0 0 52 52" className="w-12 h-12 shrink-0" aria-label={`${clock.name}: ${clock.filled} of ${clock.segments}`}>
      {slices.map((s) => (
        <path
          key={s.i}
          d={s.d}
          fill={
            s.filled
              ? critical
                ? 'var(--pg-danger)'
                : 'var(--pg-accent)'
              : 'var(--pg-bg)'
          }
          stroke="var(--pg-border)"
          strokeWidth="1.2"
        />
      ))}
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--pg-border)" strokeWidth="1.5" />
    </svg>
  );
};

export const ConsoleMenuDrawer: React.FC<ConsoleMenuDrawerProps> = ({
  open,
  activeTab,
  onSelectTab,
  onCycleTab,
  onClose,
  campaign,
  settings,
  onUpdateSettings,
  onTogglePlayMode,
  onUndoTurn,
  onDropItem,
  onPrefillAndClose,
  onInjectWorldEvent,
  onImportAsset,
  onDeleteCustomWorld,
  onReturnToTitle,
  roster,
  customWorlds,
  customRulesets,
}) => {
  const [inspectedLocId, setInspectedLocId] = useState(campaign.currentLocationId);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [twistInput, setTwistInput] = useState('');
  const [castFilter, setCastFilter] = useState<'ALL' | 'NPC' | 'MONSTER'>('ALL');

  const currentLoc = useMemo(
    () =>
      campaign.locations.find((l) => l.id === campaign.currentLocationId) ??
      campaign.locations[0],
    [campaign.locations, campaign.currentLocationId]
  );

  const inspectedLoc = useMemo(
    () => campaign.locations.find((l) => l.id === inspectedLocId) ?? currentLoc,
    [campaign.locations, inspectedLocId, currentLoc]
  );

  // Strict Fog-of-War Cast Roster: ONLY entities actually encountered, spotted in visited rooms, or heard via concrete rumor
  const knownCast = useMemo(() => {
    const entries = campaign.locations.flatMap((loc) =>
      loc.npcs
        .filter(
          (npc) =>
            npc.encountered === true ||
            loc.visited === true ||
            npc.status === 'DEAD' ||
            npc.status === 'FLED'
        )
        .map((npc) => {
          const isHere =
            loc.id === currentLoc.id && npc.status !== 'FLED' && !npc.heardRumor;
          const locationLabel = isHere
            ? `Here — ${loc.name}`
            : npc.fledToRoomName
              ? `Fled toward ${npc.fledToRoomName}`
              : npc.status === 'FLED'
                ? `Fled toward ${loc.name}`
                : npc.heardRumor && !npc.lastKnownRoomName
                  ? 'Location Unknown'
                  : npc.lastKnownRoomName
                    ? `Last seen: ${npc.lastKnownRoomName}`
                    : loc.visited
                      ? `Last seen: ${loc.name}`
                      : 'Location Unknown';

          const statusLabel =
            npc.status === 'DEAD'
              ? 'Dead'
              : npc.status === 'CAPTIVE'
                ? 'Captive'
                : npc.vitality < npc.maxVitality
                  ? `Wounded (${npc.vitality}/${npc.maxVitality})`
                  : 'Alive';

          const isMonster = npc.entityType === 'MONSTER';
          const facts =
            npc.discoveredFacts && npc.discoveredFacts.length > 0
              ? npc.discoveredFacts
              : !npc.heardRumor
                ? [
                    isMonster
                      ? `Observed trait: ${npc.traits?.[0] ?? npc.gear}`
                      : `Spotted carrying: ${npc.gear}`,
                  ]
                : ['Mentioned in local chatter — no direct sighting yet.'];

          return {
            npc,
            isHere,
            isMonster,
            locationLabel,
            statusLabel,
            facts,
          };
        })
    );

    // Sort: present in room first, then monsters/alive, then dead
    return entries.sort((a, b) => {
      if (a.isHere !== b.isHere) return a.isHere ? -1 : 1;
      const aDead = a.npc.status === 'DEAD' ? 1 : 0;
      const bDead = b.npc.status === 'DEAD' ? 1 : 0;
      if (aDead !== bDead) return aDead - bDead;
      if (a.isMonster !== b.isMonster) return a.isMonster ? -1 : 1;
      return a.npc.name.localeCompare(b.npc.name);
    });
  }, [campaign.locations, currentLoc.id]);

  const filteredCast = useMemo(() => {
    if (castFilter === 'ALL') return knownCast;
    return knownCast.filter((entry) =>
      castFilter === 'MONSTER' ? entry.isMonster : !entry.isMonster
    );
  }, [knownCast, castFilter]);

  const uncollectedDropsHere = useMemo(
    () => currentLoc.droppedLoot.filter((d) => !d.collected),
    [currentLoc]
  );

  const canUndo =
    !campaign.undoLocked &&
    !(campaign.status === 'dead' && campaign.ruleset.permadeath) &&
    (campaign.undoStack?.length ?? 0) > 0;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.65)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Pocket Console Menu"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          sfx.playClick(0.9);
          onClose();
        }
      }}
    >
      <div
        className="pg-slide-in w-full max-w-lg h-full flex flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
          color: 'var(--pg-text)',
        }}
        data-testid="console-menu-drawer"
      >
        {/* Top Drawer Bar + Cycling Arrows */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                sfx.playClick(0.95);
                onCycleTab(-1);
              }}
              aria-label="Previous tab"
              title="Previous tab ([)"
              className="min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold px-1 truncate">
              {MENU_TABS.find((t) => t.id === activeTab)?.label}
            </span>
            <button
              type="button"
              onClick={() => {
                sfx.playClick(1.05);
                onCycleTab(1);
              }}
              aria-label="Next tab"
              title="Next tab (])"
              className="min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center"
              style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <span className="hidden sm:inline text-[10px] font-mono ml-1" style={{ color: 'var(--pg-text-muted)' }}>
              [ / ] cycle
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.9);
              onClose();
            }}
            aria-label="Close menu"
            className="min-h-[36px] min-w-[36px] rounded-lg border flex items-center justify-center"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 6-Tab Bar */}
        <nav
          aria-label="Menu sections"
          className="grid grid-cols-6 border-b px-1.5 py-1.5 gap-1 shrink-0"
          style={{ borderColor: 'var(--pg-border-subtle)', backgroundColor: 'var(--pg-bg)' }}
        >
          {MENU_TABS.map(({ id, label, keyHint, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  sfx.playClick(1.04);
                  onSelectTab(id);
                }}
                className="min-h-[42px] rounded-lg flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--pg-accent)' : 'transparent',
                  color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                <span className="sr-only">Shortcut {keyHint}</span>
              </button>
            );
          })}
        </nav>

        {/* Scrollable Active Tab Body */}
        <div
          className="flex-1 overflow-y-auto px-4 pt-4 pb-24 space-y-5"
          data-testid="console-menu-scroll-body"
        >
          {/* TAB 1: GEAR */}
          {activeTab === 'gear' && (
            <div className="space-y-5">
              {/* Core Scarcity Counters */}
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Supplies', val: campaign.supplies },
                  { label: 'Ammo', val: campaign.ammo },
                  { label: campaign.world.currencyName, val: campaign.currency },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border px-3 py-2.5 text-center"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                  >
                    <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                      {stat.label}
                    </div>
                    <div className="text-base font-mono font-bold tabular-nums mt-0.5">{stat.val}</div>
                  </div>
                ))}
              </div>

              {/* Dropped Loot on Room Floor */}
              {uncollectedDropsHere.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-accent)' }}>
                    Dropped in {currentLoc.name}
                  </h3>
                  {uncollectedDropsHere.map((drop) => (
                    <div
                      key={drop.id}
                      className="rounded-xl border p-3 flex items-center justify-between gap-3"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-accent)' }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold">{drop.title}</div>
                        <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                          {drop.detail}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPrefillAndClose(`Loot ${drop.title.toLowerCase()}`)}
                        className="min-h-[32px] px-2.5 rounded-lg text-xs font-semibold shrink-0"
                        style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
                      >
                        Grab
                      </button>
                    </div>
                  ))}
                </section>
              )}

              {/* Equipped / Carried Items */}
              <section className="space-y-2">
                <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                  Carried Gear ({campaign.inventory.length})
                </h3>
                {campaign.inventory.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                    No collected gear yet. Search rooms or loot fallen enemies for keycards and kits.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {campaign.inventory.map((item, idx) => (
                      <div
                        key={`${item}-${idx}`}
                        className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2"
                        style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                      >
                        <span className="text-xs font-medium truncate">{item}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPrefillAndClose(`Use ${item}`)}
                            className="min-h-[28px] px-2 rounded-md border text-[11px]"
                            style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-accent)' }}
                          >
                            Use
                          </button>
                          <button
                            type="button"
                            aria-label={`Drop ${item}`}
                            onClick={() => {
                              sfx.playClick(0.9);
                              onDropItem(idx);
                            }}
                            className="min-h-[28px] min-w-[28px] rounded-md border flex items-center justify-center"
                            style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Discovered Physical Clues */}
              <section className="space-y-2">
                <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                  Leads & Evidence ({campaign.discoveredClues.length})
                </h3>
                {campaign.discoveredClues.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                    No physical leads logged yet.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {campaign.discoveredClues.map((clue, idx) => (
                      <li
                        key={idx}
                        className="rounded-xl border px-3 py-2 text-xs leading-relaxed"
                        style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                      >
                        {clue}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: OPEN-WORLD MAP + ROOM INSPECTOR (NEVER AUTO-TELEPORTS) */}
          {activeTab === 'map' && (() => {
            const dist = getRoomDistance(
              campaign.locations,
              campaign.currentLocationId,
              inspectedLoc.id
            );
            const isCurrent = inspectedLoc.id === campaign.currentLocationId;
            const isKnown = inspectedLoc.discovered || inspectedLoc.visited || isCurrent;
            const knownNpcs = inspectedLoc.visited || isCurrent
              ? inspectedLoc.npcs.filter((n) => n.status !== 'FLED')
              : inspectedLoc.npcs.filter((n) => n.encountered === true && !n.heardRumor && n.status !== 'FLED');
            const exitStatusFromHere = currentLoc.exitStatus[inspectedLoc.id];

            return (
              <div className="space-y-4">
                <PlayBoardSvg
                  locations={campaign.locations}
                  currentLocationId={campaign.currentLocationId}
                  inspectedLocationId={inspectedLocId}
                  avatar={campaign.character.avatar}
                  onSelectLocation={(loc) => {
                    sfx.playClick();
                    setInspectedLocId(loc.id);
                  }}
                />

                {/* Compact Room Inspector Card */}
                <div
                  className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
                  data-testid="map-room-inspector"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm truncate">
                        {isKnown ? inspectedLoc.name : 'Uncharted Sector'}
                      </div>
                      <div className="font-mono text-[11px] mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                        {isCurrent
                          ? 'Current Position'
                          : dist === 1
                            ? `1 step away (Adjacent${exitStatusFromHere ? ` · ${exitStatusFromHere}` : ''})`
                            : dist !== null
                              ? `${dist} steps away`
                              : 'Unconnected'}
                        {isKnown ? ` · ${inspectedLoc.factionPresence}` : ''}
                      </div>
                    </div>
                    {!isCurrent && isKnown && (
                      <button
                        type="button"
                        onClick={() => {
                          sfx.playClick(1.06);
                          onPrefillAndClose(`Move to ${inspectedLoc.name}`);
                        }}
                        className="min-h-[34px] px-3 rounded-lg text-xs font-semibold shrink-0"
                        style={{
                          backgroundColor: 'var(--pg-accent)',
                          color: 'var(--pg-accent-fg)',
                        }}
                      >
                        Draft Move
                      </button>
                    )}
                  </div>

                  {isKnown ? (
                    <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
                      <div>
                        <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                          Known NPCs:{' '}
                        </span>
                        {knownNpcs.length === 0 ? (
                          <span style={{ color: 'var(--pg-text-muted)' }}>None spotted</span>
                        ) : (
                          <span>
                            {knownNpcs
                              .map((n) => `${n.name} (${n.status === 'ACTIVE' ? n.disposition : n.status})`)
                              .join(', ')}
                          </span>
                        )}
                      </div>

                      <div>
                        <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                          Known Hazards:{' '}
                        </span>
                        <span style={{ color: 'var(--pg-warning)' }}>
                          {inspectedLoc.hazards.length > 0
                            ? inspectedLoc.hazards.join(' · ')
                            : 'None noted'}
                        </span>
                      </div>

                      {inspectedLoc.droppedLoot.some((d) => d.itemType === 'legacy') && (
                        <div className="font-medium" style={{ color: 'var(--pg-danger)' }}>
                          † Legacy marker: fallen adventurer gear reported here.
                        </div>
                      )}
                    </div>
                  ) : (
                    <p style={{ color: 'var(--pg-text-muted)' }}>
                      Unexplored room. Approach an adjacent doorway or uncover leads to reveal NPCs and hazards.
                    </p>
                  )}
                </div>
              </div>
            );
          })()}

          {/* TAB 3: CAST & FOES (STRICT FOG-OF-WAR NPCS + MONSTERS) */}
          {activeTab === 'cast' && (
            <div className="space-y-4" data-testid="cast-tab-panel">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                    Known Cast & Foes ({knownCast.length})
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                    Only figures and creatures you have encountered, spotted, or heard concrete intel about.
                  </p>
                </div>
                {knownCast.length > 0 && (
                  <div className="flex items-center gap-1">
                    {(['ALL', 'NPC', 'MONSTER'] as const).map((filterKey) => {
                      const active = castFilter === filterKey;
                      const label =
                        filterKey === 'ALL'
                          ? 'All'
                          : filterKey === 'NPC'
                            ? 'NPCs'
                            : 'Monsters';
                      return (
                        <button
                          key={filterKey}
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.04);
                            setCastFilter(filterKey);
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-bg)',
                            color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text-muted)',
                            borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border-subtle)',
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {filteredCast.length === 0 ? (
                <div
                  className="rounded-xl border p-4 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: 'var(--pg-border-subtle)',
                    color: 'var(--pg-text-muted)',
                  }}
                >
                  {castFilter === 'MONSTER'
                    ? 'No creatures or monsters encountered yet. Explore adjacent sectors or talk to locals for rumors.'
                    : 'No encountered figures match this filter yet.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredCast.map(({ npc, isHere, isMonster, locationLabel, statusLabel, facts }) => {
                    const statusColor =
                      npc.status === 'DEAD'
                        ? 'var(--pg-danger)'
                        : npc.vitality < npc.maxVitality
                          ? 'var(--pg-warning)'
                          : 'var(--pg-success)';

                    const attitudeOrThreatText = isMonster
                      ? `Threat: ${npc.threatLevel ?? 'MODERATE'}`
                      : npc.disposition.charAt(0).toUpperCase() + npc.disposition.slice(1);

                    const attitudeOrThreatColor = isMonster
                      ? npc.threatLevel === 'APEX' || npc.threatLevel === 'HIGH'
                        ? 'var(--pg-danger)'
                        : 'var(--pg-warning)'
                      : npc.disposition === 'allied'
                        ? 'var(--pg-success)'
                        : npc.disposition === 'hostile'
                          ? 'var(--pg-danger)'
                          : npc.disposition === 'wary'
                            ? 'var(--pg-warning)'
                            : 'var(--pg-text-muted)';

                    return (
                      <article
                        key={npc.id}
                        data-testid={isMonster ? 'cast-card-monster' : 'cast-card-npc'}
                        className="rounded-xl border p-3 space-y-2.5"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: isHere ? 'var(--pg-border)' : 'var(--pg-border-subtle)',
                          opacity: npc.status === 'DEAD' ? 0.78 : 1,
                        }}
                      >
                        <div className="flex items-start gap-3">
                          <EntityPortrait entity={npc} size={52} variant="card" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-semibold text-sm truncate">{npc.name}</div>
                              <span
                                className="font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0"
                                style={{
                                  borderColor: isMonster ? 'var(--pg-danger)' : 'var(--pg-border)',
                                  color: isMonster ? 'var(--pg-danger)' : 'var(--pg-accent)',
                                  backgroundColor: 'var(--pg-surface)',
                                }}
                              >
                                {isMonster ? 'MONSTER' : 'NPC'}
                              </span>
                            </div>

                            <div className="text-xs truncate" style={{ color: 'var(--pg-text-muted)' }}>
                              {isMonster ? npc.species ?? npc.role : npc.role}
                              {!isMonster && npc.faction ? ` · ${npc.faction}` : ''}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono">
                              <span style={{ color: statusColor }}>{statusLabel}</span>
                              <span style={{ color: 'var(--pg-border)' }}>·</span>
                              <span style={{ color: attitudeOrThreatColor }}>
                                {attitudeOrThreatText}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div
                          className="text-[11px] font-mono px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2"
                          style={{
                            backgroundColor: 'var(--pg-surface)',
                            borderColor: 'var(--pg-border-subtle)',
                            color: isHere ? 'var(--pg-accent)' : 'var(--pg-text-muted)',
                          }}
                        >
                          <span className="truncate">{locationLabel}</span>
                          {npc.heardRumor && !npc.lastKnownRoomName && (
                            <span className="uppercase text-[9px] tracking-wider shrink-0">
                              Rumor Only
                            </span>
                          )}
                        </div>

                        <div className="space-y-1 pt-0.5">
                          <div
                            className="text-[10px] font-mono uppercase tracking-wider"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            What You Know
                          </div>
                          <ul className="space-y-1 text-xs leading-snug">
                            {facts.map((fact, idx) => (
                              <li key={`${npc.id}-fact-${idx}`} className="flex items-start gap-1.5">
                                <span style={{ color: 'var(--pg-accent)' }}>•</span>
                                <span>{fact}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: CHARACTER + CONFIRMED UNDO */}
          {activeTab === 'character' && (
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <AvatarSvg avatar={campaign.character.avatar} size={64} />
                <div className="min-w-0">
                  <div className="text-base font-bold truncate">{campaign.character.name}</div>
                  <div className="text-xs" style={{ color: 'var(--pg-accent)' }}>
                    {campaign.character.role}
                  </div>
                  <div className="text-xs mt-1 leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                    Goal: {campaign.character.goal}
                  </div>
                </div>
              </div>

              {/* 6 Universal Skills */}
              <section>
                <h3 className="text-xs font-mono uppercase tracking-wider mb-2" style={{ color: 'var(--pg-text-muted)' }}>
                  6 Universal Skills
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {SKILL_META.map((sk) => (
                    <div
                      key={sk.key}
                      className="rounded-xl border px-3 py-2 flex items-center justify-between"
                      style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                    >
                      <span className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                        {sk.label}
                      </span>
                      <span className="text-sm font-mono font-bold tabular-nums">
                        {campaign.character.skills[sk.key]}%
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Perk & Flaw */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div
                  className="rounded-xl border p-3"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                >
                  <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-success)' }}>
                    Signature Perk
                  </div>
                  <div className="font-semibold mt-1">{campaign.character.perk}</div>
                </div>
                <div
                  className="rounded-xl border p-3"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                >
                  <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-danger)' }}>
                    Mechanical Flaw
                  </div>
                  <div className="font-semibold mt-1">{campaign.character.flaw.name}</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                    {campaign.character.flaw.mechanicalEffect}
                  </div>
                </div>
              </div>

              {/* Active Wounds & Scars */}
              <section>
                <h3 className="text-xs font-mono uppercase tracking-wider mb-2" style={{ color: 'var(--pg-text-muted)' }}>
                  Active Wounds ({campaign.wounds.length})
                </h3>
                {campaign.wounds.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                    Uninjured. Watch cover and bleeding thresholds.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {campaign.wounds.map((w, idx) => (
                      <div
                        key={`${w.code}-${idx}`}
                        className="rounded-xl border px-3 py-2 flex items-center justify-between text-xs"
                        style={{
                          backgroundColor: 'var(--pg-bg)',
                          borderColor: w.severity === 'severe' ? 'var(--pg-danger)' : 'var(--pg-warning)',
                        }}
                      >
                        <span className="font-semibold">{w.label}</span>
                        <span className="font-mono text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                          {w.severity} · Turn {w.turnInflicted}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Confirmed Undo Turn */}
              <section className="pt-3 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
                {confirmingUndo && canUndo ? (
                  <div
                    className="rounded-xl border p-3 space-y-2.5"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-warning)' }}
                  >
                    <p className="text-xs font-medium" style={{ color: 'var(--pg-warning)' }}>
                      Rewind Turn {campaign.turn} and restore the previous state snapshot?
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          sfx.playClick(0.85);
                          setConfirmingUndo(false);
                          onUndoTurn();
                          onClose();
                        }}
                        className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold"
                        style={{ backgroundColor: 'var(--pg-warning)', color: '#0c0e13' }}
                      >
                        Confirm Undo
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingUndo(false)}
                        className="min-h-[36px] px-3 rounded-lg border text-xs"
                        style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={() => {
                      sfx.playClick(0.95);
                      setConfirmingUndo(true);
                    }}
                    className="w-full min-h-[42px] rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text)',
                    }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {campaign.undoLocked
                      ? 'Undo Locked (Permadeath)'
                      : canUndo
                        ? 'Undo Last Turn'
                        : 'No Turn Snapshot Yet'}
                  </button>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: WORLD (SVG PIE CLOCKS, FACTIONS, NPC DOSSIER, INJECT WORLD EVENT) */}
          {activeTab === 'world' && (
            <div className="space-y-5">
              {/* SVG Pie-Slice Clocks */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                  Active Threat Clocks
                </h3>
                {campaign.clocks.map((clk) => (
                  <div
                    key={clk.id}
                    className="rounded-xl border p-3 flex items-center gap-3.5"
                    style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                  >
                    <PieClockSvg clock={clk} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{clk.name}</span>
                        <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--pg-accent)' }}>
                          {clk.filled}/{clk.segments}
                        </span>
                      </div>
                      <p className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--pg-text-muted)' }}>
                        {clk.consequence}
                      </p>
                    </div>
                  </div>
                ))}
              </section>

              {/* Living Factions */}
              <section className="space-y-2">
                <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                  Living Factions
                </h3>
                <div className="space-y-1.5">
                  {campaign.world.factions.map((fac) => {
                    const territoryCount = campaign.locations.filter(
                      (l) => l.factionPresence === fac
                    ).length;
                    const alertRooms = campaign.locations.filter(
                      (l) => l.factionPresence === fac && l.noise !== 'QUIET'
                    ).length;
                    return (
                      <div
                        key={fac}
                        className="rounded-xl border px-3 py-2 flex items-center justify-between text-xs"
                        style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                      >
                        <span className="font-semibold">{fac}</span>
                        <span className="font-mono text-[11px]" style={{ color: alertRooms > 0 ? 'var(--pg-warning)' : 'var(--pg-text-muted)' }}>
                          {territoryCount} sectors · {alertRooms > 0 ? `${alertRooms} alerted` : 'patrolling'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Cast & Foes Quick Link (Strict Fog-of-War lives in Cast tab) */}
              <section className="space-y-2">
                <div
                  className="rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">Cast & Foes Dossier</div>
                    <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                      {knownCast.filter((e) => !e.isMonster).length} NPCs ·{' '}
                      {knownCast.filter((e) => e.isMonster).length} Monsters encountered
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick(1.04);
                      onSelectTab('cast');
                    }}
                    className="min-h-[34px] px-3 rounded-lg border text-xs font-medium shrink-0"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-accent)',
                    }}
                  >
                    Open Cast (N)
                  </button>
                </div>
              </section>

              {/* Loose Ends & Inject World Event */}
              <section className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--pg-border-subtle)' }}>
                <h3 className="text-xs font-mono uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--pg-text-muted)' }}>
                  <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--pg-accent)' }} />
                  Inject World Event
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                  Throw a custom twist into the open sandbox at any moment.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!twistInput.trim()) return;
                    sfx.playChime();
                    onInjectWorldEvent(twistInput.trim());
                    setTwistInput('');
                    onClose();
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={twistInput}
                    onChange={(e) => setTwistInput(e.target.value)}
                    placeholder="e.g., Power grid fails across deck 2…"
                    className="flex-1 min-h-[38px] rounded-lg border px-3 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-text)',
                    }}
                  />
                  <button
                    type="submit"
                    disabled={!twistInput.trim()}
                    className="min-h-[38px] px-3 rounded-lg text-xs font-semibold shrink-0 disabled:opacity-40"
                    style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
                  >
                    Inject
                  </button>
                </form>

                {(campaign.looseEnds?.length ?? 0) > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                      Loose Ends
                    </div>
                    {campaign.looseEnds!.map((le, i) => (
                      <div key={i} className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                        · {le}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 5: SETTINGS & VAULT */}
          {activeTab === 'settings' && (
            <SettingsAndVaultPanel
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              activeCampaign={campaign}
              playMode={campaign.playMode}
              onTogglePlayMode={onTogglePlayMode}
              onImportAsset={onImportAsset}
              onDeleteCustomWorld={onDeleteCustomWorld}
              roster={roster}
              customWorlds={customWorlds}
              customRulesets={customRulesets}
            />
          )}
        </div>

        {/* Minimal Footer: Return to Title + Keyboard Hint */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-between gap-2 text-xs shrink-0"
          style={{ borderColor: 'var(--pg-border-subtle)', backgroundColor: 'var(--pg-bg)' }}
        >
          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.9);
              onClose();
              onReturnToTitle();
            }}
            className="min-h-[34px] px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-xs"
            style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text-muted)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Save & Exit to Title
          </button>
          <span className="hidden sm:inline text-[10px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
            G·M·N·C·W·S · Esc close
          </span>
        </div>
      </div>
    </div>
  );
};
