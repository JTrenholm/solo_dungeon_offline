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
import { PlayBoardSvg } from './PlayBoardSvg';
import { SettingsAndVaultPanel } from './SettingsAndVaultPanel';
import { webLlmNarrator } from '../ai/webLlmNarrator';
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
  onReturnToTitle,
  roster,
  customWorlds,
  customRulesets,
}) => {
  const [inspectedLocId, setInspectedLocId] = useState(campaign.currentLocationId);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [twistInput, setTwistInput] = useState('');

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

  const allNpcs = useMemo(() => {
    return campaign.locations.flatMap((loc) =>
      loc.npcs.map((npc) => ({ npc, locationName: loc.name, visited: loc.visited || loc.discovered }))
    );
  }, [campaign.locations]);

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

        {/* 5-Tab Bar */}
        <nav
          aria-label="Menu sections"
          className="grid grid-cols-5 border-b px-2 py-1.5 gap-1 shrink-0"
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
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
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
            const knownNpcs = isKnown
              ? inspectedLoc.npcs.filter((n) => n.status !== 'FLED')
              : [];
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

          {/* TAB 3: CHARACTER + CONFIRMED UNDO */}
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
                        {campaign.character.skills[sk.key]}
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

              {/* NPC Dossier */}
              <section className="space-y-2">
                <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                  NPC Dossier (Zero Plot Armor)
                </h3>
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {allNpcs
                    .filter((item) => item.visited || item.npc.status !== 'ACTIVE')
                    .map(({ npc, locationName }) => (
                      <div
                        key={npc.id}
                        className="rounded-xl border px-3 py-2 text-xs space-y-0.5"
                        style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border-subtle)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">
                            {npc.name}{' '}
                            <span className="font-normal" style={{ color: 'var(--pg-text-muted)' }}>
                              · {npc.role}
                            </span>
                          </span>
                          <span
                            className="font-mono text-[10px] uppercase shrink-0"
                            style={{
                              color:
                                npc.status === 'DEAD'
                                  ? 'var(--pg-danger)'
                                  : npc.disposition === 'allied'
                                    ? 'var(--pg-success)'
                                    : npc.disposition === 'hostile'
                                      ? 'var(--pg-danger)'
                                      : 'var(--pg-text-muted)',
                            }}
                          >
                            {npc.status === 'ACTIVE' ? npc.disposition : npc.status}
                          </span>
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                          {locationName} · {npc.gear}
                        </div>
                      </div>
                    ))}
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
              roster={roster}
              customWorlds={customWorlds}
              customRulesets={customRulesets}
            />
          )}
        </div>

        {/* Crisp Storyteller Status Line inside Menu */}
        {(() => {
          const localAiReady =
            settings.localAiEnabled &&
            (settings.localAiStatus === 'ready' ||
              (settings.localAiModel !== 'none' &&
                webLlmNarrator.getLoadedModelId() === settings.localAiModel));
          return (
            <button
              type="button"
              onClick={() => {
                sfx.playClick();
                onSelectTab('settings');
              }}
              data-testid="menu-storyteller-status"
              className="px-4 py-1.5 border-t text-left text-[11px] font-mono truncate shrink-0 transition-colors"
              style={{
                borderColor: 'var(--pg-border-subtle)',
                backgroundColor: 'var(--pg-surface)',
                color: localAiReady ? 'var(--pg-success)' : 'var(--pg-text-muted)',
              }}
            >
              {localAiReady
                ? 'Storyteller: Local AI (Offline Ready)'
                : 'Storyteller: Scripted Fallback — Download Local AI for Full Freeform Story'}
            </button>
          );
        })()}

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
            G·M·C·W·S · Esc close
          </span>
        </div>
      </div>
    </div>
  );
};
