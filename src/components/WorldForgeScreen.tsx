import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FastForward } from 'lucide-react';
import type { CampaignState } from '../types/game';
import { sfx } from '../audio/sfx';

interface WorldForgeScreenProps {
  campaign: CampaignState;
  onComplete: () => void;
}

export const WorldForgeScreen: React.FC<WorldForgeScreenProps> = ({
  campaign,
  onComplete,
}) => {
  const [stageIndex, setStageIndex] = useState(0);
  const completedRef = useRef(false);

  const stages = useMemo(() => {
    const npcCount = campaign.locations.reduce((acc, loc) => acc + loc.npcs.length, 0);
    const clueCount = campaign.locations.reduce((acc, loc) => acc + loc.clues.length, 0);
    return [
      `Mapping ${campaign.locations.length} connected locations…`,
      `Placing rival factions (${campaign.world.factions.join(', ')})…`,
      `Seeding ${clueCount} hidden leads & ${npcCount} zero-plot-armor NPCs…`,
      'Opening scene ready',
    ];
  }, [campaign]);

  const finish = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    sfx.playChime();
    onComplete();
  };

  useEffect(() => {
    sfx.playForgeStep(0);
    const t1 = window.setTimeout(() => {
      setStageIndex(1);
      sfx.playForgeStep(1);
    }, 850);
    const t2 = window.setTimeout(() => {
      setStageIndex(2);
      sfx.playForgeStep(2);
    }, 1750);
    const t3 = window.setTimeout(() => {
      setStageIndex(3);
      sfx.playForgeStep(3);
    }, 2650);
    const t4 = window.setTimeout(() => {
      finish();
    }, 3550);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        finish();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Deduplicated undirected edges for live animated SVG web assembly
  const edges = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ x1: number; y1: number; x2: number; y2: number; key: string }> = [];
    const byId = new Map(campaign.locations.map((l) => [l.id, l]));
    for (const loc of campaign.locations) {
      for (const cid of loc.connections) {
        const key = [loc.id, cid].sort().join('--');
        if (seen.has(key)) continue;
        seen.add(key);
        const other = byId.get(cid);
        if (other) {
          list.push({ x1: loc.x, y1: loc.y, x2: other.x, y2: other.y, key });
        }
      }
    }
    return list;
  }, [campaign.locations]);

  const progressPct = Math.min(100, Math.round(((stageIndex + 1) / stages.length) * 100));

  return (
    <main
      onClick={finish}
      className="min-h-screen w-full flex flex-col items-center justify-center p-5 sm:p-8 cursor-pointer select-none"
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
      aria-live="polite"
    >
      <div
        className="w-full max-w-xl rounded-2xl border p-6 sm:p-8"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
        }}
      >
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
              World Forge
            </h1>
            <p className="text-xs mt-1" style={{ color: 'var(--pg-text-muted)' }}>
              {campaign.world.name} · {campaign.ruleset.name}
            </p>
          </div>
          <span className="text-sm font-mono tabular-nums" style={{ color: 'var(--pg-accent)' }}>
            {progressPct}%
          </span>
        </div>

        {/* Animated SVG Web Assembly Preview */}
        <div
          className="mt-5 rounded-xl border overflow-hidden p-3"
          style={{
            backgroundColor: 'var(--pg-board-bg)',
            borderColor: 'var(--pg-border-subtle)',
          }}
        >
          <svg viewBox="0 0 100 100" className="w-full h-52 sm:h-60" aria-hidden="true">
            {/* Edges draw in during stage 0 -> 1 */}
            {edges.map((e, idx) => {
              const visible = stageIndex >= 1 || idx < Math.ceil(edges.length * 0.6);
              return (
                <line
                  key={e.key}
                  x1={e.x1}
                  y1={e.y1}
                  x2={e.x2}
                  y2={e.y2}
                  stroke="var(--pg-accent)"
                  strokeWidth="0.65"
                  strokeOpacity={visible ? 0.5 : 0.08}
                  style={{ transition: 'stroke-opacity 350ms ease' }}
                />
              );
            })}

            {/* Location Nodes */}
            {campaign.locations.map((loc, idx) => {
              const isStart = loc.id === campaign.currentLocationId;
              const lit = stageIndex >= 1 || idx % 2 === 0;
              const showNpcs = stageIndex >= 2 && loc.npcs.length > 0;
              return (
                <g key={loc.id}>
                  <circle
                    cx={loc.x}
                    cy={loc.y}
                    r={isStart ? 3.8 : 2.6}
                    fill={isStart ? 'var(--pg-accent)' : 'var(--pg-surface-elevated)'}
                    stroke={lit ? 'var(--pg-accent)' : 'var(--pg-border)'}
                    strokeWidth={isStart ? 1 : 0.7}
                    style={{ transition: 'all 300ms ease' }}
                  />
                  {showNpcs && (
                    <circle
                      cx={loc.x + 3.4}
                      cy={loc.y - 3.2}
                      r={1.3}
                      fill={
                        loc.npcs.some((n) => n.threatTag === 'HEAVY_ENFORCER' || n.threatTag === 'ARMED_GUARD')
                          ? 'var(--pg-danger)'
                          : 'var(--pg-warning)'
                      }
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Progress Bar */}
        <div
          className="mt-5 h-1.5 w-full rounded-full overflow-hidden"
          style={{ backgroundColor: 'var(--pg-bg)' }}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--pg-accent)',
              transition: 'width 450ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          />
        </div>

        {/* Live Forging Steps */}
        <ol className="mt-5 space-y-2.5 text-sm">
          {stages.map((label, idx) => {
            const done = idx < stageIndex || (idx === stages.length - 1 && stageIndex === stages.length - 1);
            const active = idx === stageIndex;
            return (
              <li
                key={label}
                className="flex items-center gap-2.5 transition-opacity"
                style={{
                  opacity: idx <= stageIndex ? 1 : 0.35,
                  color: active ? 'var(--pg-text)' : 'var(--pg-text-muted)',
                }}
              >
                <span
                  className="w-5 h-5 rounded-full border flex items-center justify-center shrink-0 text-[11px] font-mono"
                  style={{
                    borderColor: done || active ? 'var(--pg-accent)' : 'var(--pg-border)',
                    backgroundColor: done ? 'var(--pg-accent)' : 'transparent',
                    color: done ? 'var(--pg-accent-fg)' : 'var(--pg-accent)',
                  }}
                >
                  {done ? <Check className="w-3 h-3" /> : idx + 1}
                </span>
                <span className={active ? 'font-medium' : ''}>{label}</span>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 pt-4 border-t flex items-center justify-between gap-3" style={{ borderColor: 'var(--pg-border-subtle)' }}>
          <span className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
            Tap anywhere or press Enter to skip
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              finish();
            }}
            className="min-h-[38px] px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <FastForward className="w-3.5 h-3.5" />
            Enter Scene
          </button>
        </div>
      </div>
    </main>
  );
};
