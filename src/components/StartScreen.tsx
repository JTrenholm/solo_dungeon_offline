import React, { useEffect, useState } from 'react';
import {
  Play,
  Plus,
  Settings,
  Skull,
  Trash2,
  BookOpen,
  Map as MapIcon,
  Download,
  WifiOff,
} from 'lucide-react';
import type { CampaignState, GraveyardRecord } from '../types/game';
import { AvatarSvg } from './AvatarSvg';
import { sfx } from '../audio/sfx';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface StartScreenProps {
  campaigns: CampaignState[];
  graveyard: GraveyardRecord[];
  onStartNew: (preferredSlot?: 1 | 2 | 3) => void;
  onContinue: (campaign: CampaignState) => void;
  onDeleteSlot: (slotId: 1 | 2 | 3) => void;
  onOpenSettings: () => void;
  onOpenGraveyard: () => void;
}

export const StartScreen: React.FC<StartScreenProps> = ({
  campaigns,
  graveyard,
  onStartNew,
  onContinue,
  onDeleteSlot,
  onOpenSettings,
  onOpenGraveyard,
}) => {
  const [showContinuePanel, setShowContinuePanel] = useState(campaigns.length > 0);
  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState<1 | 2 | 3 | null>(null);
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  useEffect(() => {
    if (campaigns.length > 0) {
      setShowContinuePanel(true);
    }
  }, [campaigns.length]);

  // Keyboard shortcut: Enter or Space launches primary CTA when no input/dialog has focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.target instanceof HTMLButtonElement) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        sfx.playClick(1.1);
        if (campaigns.length > 0) {
          onContinue(campaigns[0]);
        } else {
          onStartNew();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [campaigns, onContinue, onStartNew]);

  const slots: Array<1 | 2 | 3> = [1, 2, 3];
  const slotMap = new Map<number, CampaignState>(campaigns.map((c) => [c.slotId, c]));

  return (
    <main
      className="relative min-h-screen w-full flex flex-col justify-between overflow-x-hidden"
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
    >
      {/* Subtle geometric pocket-console backdrop SVG — zero clutter, calm negative space */}
      <svg
        className="pointer-events-none fixed inset-0 w-full h-full opacity-40"
        aria-hidden="true"
        preserveAspectRatio="xMidYMid slice"
        viewBox="0 0 1440 900"
      >
        <defs>
          <pattern id="pg-console-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path
              d="M 48 0 L 0 0 0 48"
              fill="none"
              stroke="var(--pg-board-grid)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="1440" height="900" fill="url(#pg-console-grid)" />
        <circle
          cx="720"
          cy="340"
          r="290"
          fill="none"
          stroke="var(--pg-accent)"
          strokeOpacity="0.1"
          strokeWidth="1.2"
        />
        <circle
          cx="720"
          cy="340"
          r="420"
          fill="none"
          stroke="var(--pg-border)"
          strokeOpacity="0.35"
          strokeDasharray="4 10"
          strokeWidth="1"
        />
      </svg>

      {/* Top Corner Controls: Offline indicator (only when offline) + Install + Settings icon */}
      <div className="relative z-10 w-full max-w-5xl mx-auto px-5 sm:px-8 pt-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-h-[44px]">
          {!isOnline && (
            <span
              className="flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'var(--pg-accent)' }}
            >
              <WifiOff className="w-3.5 h-3.5" />
              Offline Ready
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={() => {
                sfx.playClick();
                install();
              }}
              className="min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 whitespace-nowrap transition-colors hover:opacity-90"
              style={{
                backgroundColor: 'var(--pg-surface)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            >
              <Download className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
              Install App
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              sfx.playClick();
              onOpenSettings();
            }}
            aria-label="Settings"
            title="Settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--pg-surface)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Central Pocket-Console Stage */}
      <div className="relative z-10 w-full max-w-5xl mx-auto px-5 sm:px-8 py-8 sm:py-12 flex-1 flex flex-col items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left / Centerpiece Emblem & Primary Hub Actions */}
          <div
            className={`flex flex-col ${
              showContinuePanel
                ? 'lg:col-span-5 items-center lg:items-start text-center lg:text-left'
                : 'lg:col-span-12 items-center text-center max-w-lg mx-auto'
            }`}
          >
            {/* Bespoke Inline SVG Title Emblem */}
            <div className="mb-5">
              <svg
                width="84"
                height="84"
                viewBox="0 0 120 120"
                role="img"
                aria-label="Pocket Grimoire Emblem"
              >
                <polygon
                  points="60,8 106,34 106,86 60,112 14,86 14,34"
                  fill="var(--pg-surface)"
                  stroke="var(--pg-accent)"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <polygon
                  points="60,22 93,41 93,79 60,98 27,79 27,41"
                  fill="none"
                  stroke="var(--pg-border)"
                  strokeWidth="1.5"
                />
                <path
                  d="M42,42 L60,33 L78,42 L78,76 L60,85 L42,76 Z"
                  fill="var(--pg-bg)"
                  stroke="var(--pg-accent-strong)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                <line
                  x1="60"
                  y1="33"
                  x2="60"
                  y2="85"
                  stroke="var(--pg-accent-strong)"
                  strokeWidth="2"
                />
                <circle cx="60" cy="59" r="5" fill="var(--pg-accent)" />
              </svg>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap justify-center lg:justify-start">
              <h1
                className="text-4xl sm:text-5xl font-semibold tracking-tight leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Pocket Grimoire
              </h1>
              <span
                data-testid="app-version-badge"
                className="text-[11px] font-mono px-2 py-0.5 rounded-md border leading-none"
                style={{
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text-muted)',
                  backgroundColor: 'var(--pg-surface)',
                }}
              >
                v2
              </span>
            </div>
            <p
              className="mt-3 text-sm sm:text-base max-w-md leading-relaxed"
              style={{ color: 'var(--pg-text-muted)' }}
            >
              Tactile solo tabletop RPG console. Open-world webs, decoupled rulesets, and zero plot armor—100% offline.
            </p>

            {/* Primary 2-Button Action Stack + Conditional Graveyard */}
            <div className="mt-8 w-full max-w-sm flex flex-col gap-3">
              <button
                type="button"
                data-start="true"
                onClick={() => {
                  sfx.playClick(1.1);
                  onStartNew();
                }}
                className="min-h-[52px] w-full px-6 py-3 rounded-xl font-semibold text-base flex items-center justify-center gap-2.5 transition-transform active:scale-[0.98] shadow-sm whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                <Plus className="w-5 h-5" />
                New Campaign
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    sfx.playClick();
                    setShowContinuePanel((v) => !v);
                  }}
                  aria-expanded={showContinuePanel}
                  className="min-h-[48px] flex-1 px-5 py-2.5 rounded-xl border font-medium text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: showContinuePanel ? 'var(--pg-accent)' : 'var(--pg-border)',
                    color: 'var(--pg-text)',
                  }}
                >
                  <Play className="w-4 h-4" style={{ color: 'var(--pg-accent)' }} />
                  Continue Campaign
                  {campaigns.length > 0 && (
                    <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--pg-text-muted)' }}>
                      ({campaigns.length}/3)
                    </span>
                  )}
                </button>

                {graveyard.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playClick(0.85);
                      onOpenGraveyard();
                    }}
                    className="min-h-[48px] px-4 py-2.5 rounded-xl border font-medium text-sm flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    style={{
                      backgroundColor: 'var(--pg-surface)',
                      borderColor: 'var(--pg-border)',
                      color: 'var(--pg-danger)',
                    }}
                    aria-label={`Open Graveyard (${graveyard.length} fallen)`}
                  >
                    <Skull className="w-4 h-4" />
                    <span>Graveyard</span>
                    <span className="font-mono text-xs tabular-nums">({graveyard.length})</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Active Campaign Save Slots Panel */}
          {showContinuePanel && (
            <section
              aria-label="Campaign Save Slots"
              className="pg-animate-in lg:col-span-7 w-full rounded-2xl border p-5 sm:p-6"
              style={{
                backgroundColor: 'var(--pg-surface)',
                borderColor: 'var(--pg-border)',
              }}
            >
              <div className="flex items-baseline justify-between gap-3 mb-4">
                <h2 className="text-base font-semibold tracking-tight">Campaign Save Slots</h2>
                <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--pg-text-muted)' }}>
                  {campaigns.length} of 3 active
                </span>
              </div>

              <div className="space-y-3">
                {slots.map((slotId) => {
                  const save = slotMap.get(slotId);
                  if (!save) {
                    return (
                      <div
                        key={slotId}
                        className="flex items-center justify-between gap-4 rounded-xl border border-dashed px-4 py-3.5"
                        style={{ borderColor: 'var(--pg-border)' }}
                      >
                        <div>
                          <div className="text-sm font-medium" style={{ color: 'var(--pg-text-muted)' }}>
                            Slot {slotId} · Empty
                          </div>
                          <div className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
                            Ready for a new procedural open world
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            sfx.playClick();
                            onStartNew(slotId);
                          }}
                          className="min-h-[40px] px-3.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0"
                          style={{
                            backgroundColor: 'var(--pg-bg)',
                            borderColor: 'var(--pg-border)',
                            color: 'var(--pg-text)',
                          }}
                        >
                          Forge in Slot {slotId}
                        </button>
                      </div>
                    );
                  }

                  const isDead = save.status === 'dead';
                  return (
                    <div
                      key={slotId}
                      className="rounded-xl border p-4 transition-colors"
                      style={{
                        backgroundColor: 'var(--pg-bg)',
                        borderColor: 'var(--pg-border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className={`shrink-0 ${isDead ? 'grayscale opacity-65' : ''}`}>
                          <AvatarSvg avatar={save.character.avatar} size={52} variant="portrait" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="text-sm sm:text-base font-semibold truncate">
                              {save.character.name}
                              {isDead && (
                                <span className="ml-2 text-xs font-normal" style={{ color: 'var(--pg-danger)' }}>
                                  Fallen
                                </span>
                              )}
                            </div>
                            <span
                              className="text-xs font-mono tabular-nums shrink-0"
                              style={{ color: 'var(--pg-text-muted)' }}
                            >
                              Slot {slotId} · Turn {save.turn}
                            </span>
                          </div>
                          <div
                            className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            <span>{save.world.name}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums" style={{ color: 'var(--pg-text)' }}>
                              {save.ruleset.primaryMeterLabel} {save.vitality}/{save.maxVitality}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{save.ruleset.name}</span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              {save.playMode === 'visual' ? (
                                <>
                                  <MapIcon className="w-3 h-3" /> Visual
                                </>
                              ) : (
                                <>
                                  <BookOpen className="w-3 h-3" /> Text-Only
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3.5 pt-3 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--pg-border-subtle)' }}>
                        {confirmDeleteSlot === slotId ? (
                          <div className="flex items-center gap-2 text-xs">
                            <span style={{ color: 'var(--pg-danger)' }}>Erase Slot {slotId}?</span>
                            <button
                              type="button"
                              onClick={() => {
                                sfx.playDangerPulse();
                                onDeleteSlot(slotId);
                                setConfirmDeleteSlot(null);
                              }}
                              className="min-h-[36px] px-3 rounded-lg font-medium text-white"
                              style={{ backgroundColor: 'var(--pg-danger)' }}
                            >
                              Erase
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSlot(null)}
                              className="min-h-[36px] px-3 rounded-lg border"
                              style={{ borderColor: 'var(--pg-border)', color: 'var(--pg-text)' }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              sfx.playClick(0.85);
                              setConfirmDeleteSlot(slotId);
                            }}
                            aria-label={`Delete campaign in slot ${slotId}`}
                            className="min-h-[38px] px-3 rounded-lg text-xs flex items-center gap-1.5 transition-colors hover:opacity-80"
                            style={{ color: 'var(--pg-text-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            sfx.playClick(1.1);
                            onContinue(save);
                          }}
                          className="min-h-[40px] px-4 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                          style={{
                            backgroundColor: 'var(--pg-accent)',
                            color: 'var(--pg-accent-fg)',
                          }}
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isDead ? 'Inspect Record' : 'Resume'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Flat, quiet bottom control hint */}
      <footer className="relative z-10 w-full max-w-5xl mx-auto px-5 sm:px-8 pb-5 text-center">
        <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
          Enter to Start · 3 Local Save Slots · IndexedDB Offline Storage
        </p>
      </footer>
    </main>
  );
};
