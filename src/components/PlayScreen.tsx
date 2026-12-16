import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Menu,
  Send,
  ShieldAlert,
  Skull,
} from 'lucide-react';
import type {
  AppSettings,
  CampaignState,
  CharacterProfile,
  LocationNode,
  MenuTabId,
  RulesetConfig,
  WorldPreset,
} from '../types/game';
import type { ParsedVaultResult } from '../storage/importers';
import { VisualPlayBoard } from './VisualPlayBoard';
import { ConsoleMenuDrawer, MENU_TABS } from './ConsoleMenuDrawer';
import { sfx } from '../audio/sfx';
import {
  extractRoomAnchors,
  getChoreographyTimings,
  segmentProseWithAnchors,
} from '../engine/roomAnchors';

type RevealPhase = 'idle' | 'board-shift' | 'typing' | 'done';

interface PlayScreenProps {
  campaign: CampaignState;
  settings: AppSettings;
  tacticalAlert: string | null;
  isNarrating: boolean;
  diceTrayOpen: boolean;
  roster: CharacterProfile[];
  customWorlds: WorldPreset[];
  customRulesets: RulesetConfig[];
  onDismissAlert: () => void;
  onSubmitFreeform: (
    input: string,
    explicitTargetLocationId?: string
  ) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onUndoTurn: () => void;
  onDropItem: (itemIndex: number) => void;
  onTogglePlayMode: () => void;
  onInjectWorldEvent: (eventText: string) => void;
  onImportAsset: (result: Extract<ParsedVaultResult, { ok: true }>) => Promise<void> | void;
  onDeleteCustomWorld?: (worldId: string) => Promise<void> | void;
  onReturnToTitle: () => void;
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function lightingMicroLabel(level: LocationNode['lightingLevel']): string {
  if (level === 'bright') return 'BRIGHT';
  if (level === 'dark') return 'PITCH BLACK';
  if (level === 'strobe') return 'STROBE';
  return 'DIM';
}

function coverMicroLabel(cover?: CampaignState['playerCover']): string {
  if (cover === 'EXPOSED') return 'EXPOSED';
  if (cover === 'FRAGILE_COVER') return 'FRAGILE COVER';
  return 'SOLID COVER';
}

export const PlayScreen: React.FC<PlayScreenProps> = ({
  campaign,
  settings,
  tacticalAlert,
  isNarrating,
  diceTrayOpen,
  roster,
  customWorlds,
  customRulesets,
  onDismissAlert,
  onSubmitFreeform,
  onUpdateSettings,
  onUndoTurn,
  onDropItem,
  onTogglePlayMode,
  onInjectWorldEvent,
  onImportAsset,
  onDeleteCustomWorld,
  onReturnToTitle,
}) => {
  const [actionText, setActionText] = useState('');
  const [boardCollapsed, setBoardCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<MenuTabId>('gear');
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});

  const inputRef = useRef<HTMLInputElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  // 4-step Cinematic Turn Choreography state for the latest log entry
  const latestEntry = campaign.log[campaign.log.length - 1];
  const [revealedEntryId, setRevealedEntryId] = useState<string>(latestEntry?.id ?? '');
  const [revealPhase, setRevealPhase] = useState<RevealPhase>('done');
  const [visibleChars, setVisibleChars] = useState<number>(
    latestEntry?.narrative.length ?? 0
  );

  const visualBoardActive = campaign.playMode === 'visual' && !boardCollapsed;
  const choreographyTimings = useMemo(
    () => getChoreographyTimings(settings.pacing, visualBoardActive),
    [settings.pacing, visualBoardActive]
  );

  // Guard against a 1-frame spoiler flash right before the new-turn effect starts
  const isPendingNewReveal =
    Boolean(latestEntry) &&
    latestEntry.id !== revealedEntryId &&
    settings.pacing !== 'instant' &&
    campaign.log.length > 1;

  const isRevealing =
    isPendingNewReveal ||
    (Boolean(latestEntry) &&
      latestEntry.id === revealedEntryId &&
      (revealPhase === 'board-shift' || revealPhase === 'typing'));

  // Step 1 & Step 2 initialization whenever a NEW log entry arrives (Turn > 1)
  useEffect(() => {
    if (!latestEntry) return;
    if (latestEntry.id === revealedEntryId) return;

    setRevealedEntryId(latestEntry.id);
    if (settings.pacing === 'instant' || campaign.log.length <= 1) {
      setVisibleChars(latestEntry.narrative.length);
      setRevealPhase('done');
      return;
    }

    setVisibleChars(0);
    if (choreographyTimings.boardLeadInMs > 0) {
      setRevealPhase('board-shift');
    } else {
      setRevealPhase('typing');
    }
  }, [
    latestEntry?.id,
    latestEntry?.narrative.length,
    settings.pacing,
    campaign.log.length,
    revealedEntryId,
    choreographyTimings.boardLeadInMs,
  ]);

  // Step 1: Board Shift Lead-In before live typing begins
  useEffect(() => {
    if (revealPhase !== 'board-shift' || !latestEntry || latestEntry.id !== revealedEntryId) {
      return;
    }
    const leadTimer = window.setTimeout(() => {
      setRevealPhase('typing');
    }, choreographyTimings.boardLeadInMs);

    return () => window.clearTimeout(leadTimer);
  }, [revealPhase, latestEntry, revealedEntryId, choreographyTimings.boardLeadInMs]);

  // Step 2: Live Typing Reveal with punctuation cadence & subtle Web Audio ticks
  useEffect(() => {
    if (revealPhase !== 'typing' || !latestEntry || latestEntry.id !== revealedEntryId) {
      return;
    }
    if (visibleChars >= latestEntry.narrative.length) {
      setRevealPhase('done');
      return;
    }

    const prevChar = visibleChars > 0 ? latestEntry.narrative[visibleChars - 1] : '';
    let delayMs = choreographyTimings.baseCharDelayMs;
    if (/[.!?—\n]/.test(prevChar)) {
      delayMs += choreographyTimings.sentencePauseMs;
    } else if (/[,;:]/.test(prevChar)) {
      delayMs += Math.round(choreographyTimings.sentencePauseMs * 0.45);
    }

    const timer = window.setTimeout(() => {
      const next = Math.min(
        latestEntry.narrative.length,
        visibleChars + choreographyTimings.charsPerTick
      );
      setVisibleChars(next);
      if (
        choreographyTimings.tickSoundInterval > 0 &&
        next < latestEntry.narrative.length &&
        next % choreographyTimings.tickSoundInterval < choreographyTimings.charsPerTick
      ) {
        sfx.playTick();
      }
      if (next >= latestEntry.narrative.length) {
        setRevealPhase('done');
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [visibleChars, revealPhase, latestEntry, revealedEntryId, choreographyTimings]);

  const skipTypewriter = () => {
    if (!latestEntry) return;
    setRevealedEntryId(latestEntry.id);
    setVisibleChars(latestEntry.narrative.length);
    setRevealPhase('done');
  };

  // Step 4: Smooth auto-scroll to keep the active typed line in view (especially mobile portrait)
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    if (isRevealing) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [campaign.log.length, visibleChars, revealPhase, isRevealing]);

  const currentLoc = useMemo(
    () =>
      campaign.locations.find((l) => l.id === campaign.currentLocationId) ??
      campaign.locations[0],
    [campaign.locations, campaign.currentLocationId]
  );

  const roomAnchors = useMemo(() => extractRoomAnchors(currentLoc), [currentLoc]);

  const hazardFlashTone = useMemo<'accent' | 'danger' | 'none'>(() => {
    if (campaign.log.length <= 1 || !latestEntry) return 'none';
    const hasNegativeDelta = latestEntry.deltas.some((d) =>
      /(wound|bleeding|vitality -|alarm|spotted|struck|hit|concus|cracked|pinned|shattered)/i.test(d)
    );
    if (
      campaign.combatState === 'COMBAT' ||
      campaign.combatState === 'DEATHS_DOOR' ||
      campaign.playerCover === 'EXPOSED' ||
      currentLoc.noise === 'LOUD' ||
      hasNegativeDelta
    ) {
      return 'danger';
    }
    return 'accent';
  }, [
    campaign.log.length,
    latestEntry,
    campaign.combatState,
    campaign.playerCover,
    currentLoc.noise,
  ]);

  const primaryClock = campaign.clocks[0];
  const isDead = campaign.status === 'dead';

  const cycleMenuTab = (dir: 1 | -1) => {
    setMenuTab((curr) => {
      const idx = MENU_TABS.findIndex((t) => t.id === curr);
      const nextIdx = (idx + dir + MENU_TABS.length) % MENU_TABS.length;
      return MENU_TABS[nextIdx].id;
    });
  };

  const openMenuAt = (tab: MenuTabId) => {
    sfx.playClick(1.04);
    setMenuTab(tab);
    setMenuOpen(true);
  };

  // Bluetooth Keyboard & Cardputer Global Shortcuts (strictly disabled while typing in inputs!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (diceTrayOpen) return;

      const typing = isTypingTarget(e.target);

      // Escape always unfocuses an input or closes the menu cleanly
      if (e.key === 'Escape') {
        if (typing && e.target instanceof HTMLElement) {
          e.preventDefault();
          e.target.blur();
          return;
        }
        if (menuOpen) {
          e.preventDefault();
          setMenuOpen(false);
          return;
        }
        if (tacticalAlert) {
          e.preventDefault();
          onDismissAlert();
        }
        return;
      }

      // Allow Space/Enter to skip active typing cleanly even if cursor sits in an empty action input
      if (
        (e.key === 'Enter' || e.key === ' ') &&
        isRevealing &&
        !menuOpen &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        (!typing || actionText.trim().length === 0)
      ) {
        e.preventDefault();
        skipTypewriter();
        return;
      }

      // Strictly block all single-key shortcuts while typing inside any input/textarea
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        setMenuOpen(false);
        inputRef.current?.focus();
        return;
      }

      if (e.key === '[') {
        e.preventDefault();
        sfx.playClick(0.95);
        if (!menuOpen) {
          setMenuOpen(true);
        } else {
          cycleMenuTab(-1);
        }
        return;
      }

      if (e.key === ']') {
        e.preventDefault();
        sfx.playClick(1.05);
        if (!menuOpen) {
          setMenuOpen(true);
        } else {
          cycleMenuTab(1);
        }
        return;
      }

      if (e.key === 'Tab' && menuOpen) {
        e.preventDefault();
        sfx.playClick(1.02);
        cycleMenuTab(e.shiftKey ? -1 : 1);
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'g') {
        e.preventDefault();
        openMenuAt('gear');
      } else if (lower === 'm') {
        e.preventDefault();
        openMenuAt('map');
      } else if (lower === 'n') {
        e.preventDefault();
        openMenuAt('cast');
      } else if (lower === 'c') {
        e.preventDefault();
        openMenuAt('character');
      } else if (lower === 'w') {
        e.preventDefault();
        openMenuAt('world');
      } else if (lower === 's') {
        e.preventDefault();
        openMenuAt('settings');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [diceTrayOpen, menuOpen, tacticalAlert, isRevealing, actionText, latestEntry]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Never double-submit while a turn is revealing — skip cleanly and stop
    if (isRevealing) {
      skipTypewriter();
      return;
    }
    const trimmed = actionText.trim();
    if (!trimmed || isDead || isNarrating) return;
    sfx.playTick();
    onSubmitFreeform(trimmed);
    setActionText('');
  };

  const handlePrefill = (phrase: string) => {
    setActionText(phrase);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const vitDanger = campaign.vitality <= Math.ceil(campaign.maxVitality * 0.35);

  return (
    <div
      className="h-[100dvh] w-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
    >
      {/* 1. TOP HAIRLINE BAR (1 slim row, zero clutter on 390px portrait) */}
      <header
        className="shrink-0 border-b px-3.5 sm:px-5 h-11 flex items-center justify-between gap-2.5"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-xs sm:text-sm font-semibold tracking-tight truncate">
            {campaign.world.name}
          </span>
          <span
            data-testid="app-version-badge"
            className="text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 leading-none"
            style={{
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text-muted)',
              backgroundColor: 'var(--pg-bg)',
            }}
          >
            v2
          </span>
          {campaign.combatState === 'COMBAT' && (
            <span
              className="text-[10px] font-mono font-bold uppercase shrink-0"
              style={{ color: 'var(--pg-danger)' }}
            >
              · COMBAT
            </span>
          )}
        </div>

        {/* Right: Micro-stats (VIT, Resource, SVG Clock Dots) + Single Menu (☰) button */}
        <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0 font-mono tabular-nums text-[11px]">
          <span style={{ color: vitDanger ? 'var(--pg-danger)' : 'var(--pg-text)' }}>
            <span style={{ color: 'var(--pg-text-muted)' }}>VIT </span>
            <strong>{campaign.vitality}/{campaign.maxVitality}</strong>
          </span>

          <span style={{ color: 'var(--pg-text-muted)' }}>
            SUP <strong style={{ color: 'var(--pg-text)' }}>{campaign.supplies}</strong>
          </span>

          {primaryClock && (
            <svg
              width={primaryClock.segments * 8 + 2}
              height={10}
              viewBox={`0 0 ${primaryClock.segments * 8 + 2} 10`}
              aria-label={`${primaryClock.name}: ${primaryClock.filled} of ${primaryClock.segments}`}
              className="shrink-0"
            >
              {Array.from({ length: primaryClock.segments }, (_, i) => {
                const filled = i < primaryClock.filled;
                const danger = primaryClock.filled >= primaryClock.segments - 1;
                return (
                  <circle
                    key={i}
                    cx={5 + i * 8}
                    cy={5}
                    r={2.8}
                    fill={
                      filled
                        ? danger
                          ? 'var(--pg-danger)'
                          : 'var(--pg-accent)'
                        : 'transparent'
                    }
                    stroke={filled ? 'none' : 'var(--pg-border)'}
                    strokeWidth="1.2"
                  />
                );
              })}
            </svg>
          )}

          <button
            type="button"
            onClick={() => {
              sfx.playClick(1.04);
              setMenuOpen(true);
            }}
            aria-label="Open menu"
            title="Open Pocket Menu (G/M/N/C/W/S or [ / ])"
            className="min-h-[34px] min-w-[34px] rounded-lg border flex items-center justify-center transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* 2. CONDITIONAL VISUAL PLAY BOARD (Hidden completely when Text-Only Mode is active) */}
      {campaign.playMode === 'visual' && (
        <div className="shrink-0">
          <VisualPlayBoard
            location={currentLoc}
            allLocations={campaign.locations}
            avatar={campaign.character.avatar}
            playerCover={campaign.playerCover ?? 'SOLID_COVER'}
            collapsed={boardCollapsed}
            turnPulseKey={latestEntry?.id}
            hazardFlashTone={hazardFlashTone}
            onToggleCollapse={() => setBoardCollapsed((v) => !v)}
          />
        </div>
      )}

      {/* 3. SUBTLE MICRO-CONTEXT HAIRLINE (Zero bulky pills) */}
      <div
        className="shrink-0 border-b px-3.5 sm:px-5 py-1 flex items-center justify-between gap-2 font-mono text-[10px] sm:text-[11px] tracking-wide"
        style={{
          backgroundColor: 'var(--pg-bg)',
          borderColor: 'var(--pg-border-subtle)',
          color: 'var(--pg-text-muted)',
        }}
        data-testid="micro-context-hairline"
      >
        <span className="truncate flex-1 text-center">
          {currentLoc.name} · {lightingMicroLabel(currentLoc.lightingLevel)} · {currentLoc.noise} ·{' '}
          {coverMicroLabel(campaign.playerCover)}
        </span>
        {campaign.playMode === 'visual' && !boardCollapsed && (
          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.95);
              setBoardCollapsed(true);
            }}
            aria-label="Hide visual board"
            className="text-[10px] font-mono shrink-0 hover:opacity-100 opacity-75"
            style={{ color: 'var(--pg-accent)' }}
          >
            Hide Board
          </button>
        )}
      </div>

      {/* Slim Tactical Alert / Death's Door Strip (only rendered when triggered) */}
      {(tacticalAlert || campaign.combatState === 'DEATHS_DOOR') && (
        <div className="shrink-0 max-w-2xl w-full mx-auto px-3.5 pt-2.5 space-y-1.5">
          {campaign.combatState === 'DEATHS_DOOR' && !isDead && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 flex items-center gap-2 text-xs"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pg-danger) 14%, var(--pg-surface))',
                borderColor: 'var(--pg-danger)',
                color: 'var(--pg-text)',
              }}
            >
              <Skull className="w-4 h-4 shrink-0" style={{ color: 'var(--pg-danger)' }} />
              <span>
                <strong>DEATH&apos;S DOOR:</strong> {campaign.deathsDoorReason ?? 'One Last Stand turn left.'}
              </span>
            </div>
          )}

          {tacticalAlert && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 flex items-start justify-between gap-2.5 text-xs"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pg-warning) 12%, var(--pg-surface))',
                borderColor: 'var(--pg-warning)',
                color: 'var(--pg-text)',
              }}
            >
              <div className="flex items-start gap-2">
                {tacticalAlert.startsWith('ACTIVE COMBAT') ? (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--pg-danger)' }} />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--pg-warning)' }} />
                )}
                <span>{tacticalAlert}</span>
              </div>
              <button
                type="button"
                onClick={onDismissAlert}
                className="text-[11px] font-mono shrink-0"
                style={{ color: 'var(--pg-text-muted)' }}
              >
                OK
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4. CINEMATIC STORY FEED (Wide-margin interactive novel feel + Always Tap-to-Skip) */}
      <main
        ref={feedRef}
        className={`flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-6 ${
          isRevealing ? 'cursor-pointer' : ''
        }`}
        onClick={() => {
          if (isRevealing) skipTypewriter();
        }}
        data-testid="story-feed"
      >
        <div className="mx-auto space-y-6 max-w-2xl">
          {campaign.log.map((entry, idx) => {
            const isLatest = idx === campaign.log.length - 1;
            const entryRevealing = isLatest && isRevealing;
            const displayedText = entryRevealing
              ? revealPhase === 'board-shift' || isPendingNewReveal
                ? ''
                : entry.narrative.slice(0, visibleChars)
              : entry.narrative;

            const shouldHighlightAnchors =
              entry.locationName === currentLoc.name && displayedText.length > 0;
            const proseSegments = shouldHighlightAnchors
              ? segmentProseWithAnchors(displayedText, roomAnchors, 3)
              : [{ text: displayedText, isAnchor: false }];

            return (
              <article
                key={entry.id}
                className={`space-y-2 pb-5 border-b last:border-b-0 ${isLatest ? 'pg-animate-in' : ''}`}
                style={{ borderColor: 'var(--pg-border-subtle)' }}
                data-testid={isLatest ? 'latest-story-card' : undefined}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span style={{ color: 'var(--pg-accent)' }}>
                    Turn {entry.turn} · {entry.locationName}
                  </span>
                  {entry.roll && (
                    <span
                      style={{
                        color:
                          entry.roll.tier === 'critical-success' || entry.roll.tier === 'success'
                            ? 'var(--pg-success)'
                            : entry.roll.tier === 'mixed'
                              ? 'var(--pg-warning)'
                              : 'var(--pg-danger)',
                      }}
                    >
                      {entry.roll.skill.toUpperCase()} · {entry.roll.summary}
                    </span>
                  )}
                </div>

                {entry.playerInput && (
                  <div className="text-xs italic" style={{ color: 'var(--pg-text-muted)' }}>
                    &ldquo;{entry.playerInput}&rdquo;
                  </div>
                )}

                <p
                  className={`${
                    campaign.playMode === 'text'
                      ? 'text-[15.5px] sm:text-base leading-[1.75]'
                      : 'text-[14.5px] sm:text-[15px] leading-[1.68]'
                  } whitespace-pre-line min-h-[1.5em]`}
                  style={{ color: 'var(--pg-text)' }}
                >
                  {proseSegments.map((seg, segIdx) =>
                    seg.isAnchor ? (
                      <span
                        key={segIdx}
                        className="pg-room-anchor"
                        data-room-anchor="true"
                        title={`Physical detail in ${currentLoc.name}`}
                      >
                        {seg.text}
                      </span>
                    ) : (
                      <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
                    )
                  )}
                  {entryRevealing && (
                    <span
                      className="inline-block w-1.5 h-4 ml-0.5 align-middle pg-cursor-blink"
                      style={{ backgroundColor: 'var(--pg-accent)' }}
                      aria-hidden="true"
                      data-testid="typewriter-cursor"
                    />
                  )}
                </p>

                {/* Step 3: Anti-Spoiler Outcome Chips — stay hidden until typing completes */}
                {entry.deltas.length > 0 && !entryRevealing && (
                  <div
                    className={`flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono pt-0.5 ${
                      isLatest ? 'pg-chips-reveal' : ''
                    }`}
                    style={{ color: 'var(--pg-text-muted)' }}
                    data-testid={isLatest ? 'turn-outcome-chips' : undefined}
                  >
                    {entry.deltas.map((d, i) => (
                      <span key={i}>· {d}</span>
                    ))}
                  </div>
                )}

                {/* Optional Brain Trace Readout (OFF by default, collapsible 1-line monospace) */}
                {settings.showBrainTrace === true && entry.brainTrace && !entryRevealing && (
                  <div
                    className="pt-1"
                    data-testid={isLatest ? 'brain-trace-readout' : 'brain-trace-card'}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        sfx.playClick(1.04);
                        setExpandedTraceIds((prev) => ({
                          ...prev,
                          [entry.id]: !prev[entry.id],
                        }));
                      }}
                      aria-expanded={Boolean(expandedTraceIds[entry.id])}
                      className="w-full text-left rounded-lg border px-2.5 py-1.5 font-mono text-[10px] leading-snug transition-colors"
                      style={{
                        backgroundColor: 'var(--pg-surface)',
                        borderColor: 'var(--pg-border-subtle)',
                        color: 'var(--pg-text-muted)',
                      }}
                    >
                      <div className={expandedTraceIds[entry.id] ? 'break-words' : 'truncate'}>
                        <span style={{ color: 'var(--pg-accent)' }}>TRACE</span>
                        {' · '}Intent: {entry.brainTrace.intent}
                        {' · '}Target: {entry.brainTrace.target}
                        {' · '}Approach: {entry.brainTrace.approach.toUpperCase()}
                        {' · '}Effect: {entry.brainTrace.effect}
                        {' · '}Counter: {entry.brainTrace.counter}
                      </div>
                      {expandedTraceIds[entry.id] &&
                        entry.brainTrace.details &&
                        entry.brainTrace.details.length > 0 && (
                          <div
                            className="mt-1.5 pt-1.5 border-t space-y-0.5 text-[10px]"
                            style={{ borderColor: 'var(--pg-border-subtle)' }}
                          >
                            {entry.brainTrace.details.map((line, idx) => (
                              <div key={idx}>• {line}</div>
                            ))}
                          </div>
                        )}
                    </button>
                  </div>
                )}
              </article>
            );
          })}

          {isNarrating && (
            <div className="text-xs font-mono" style={{ color: 'var(--pg-accent)' }}>
              Narrating outcome…
            </div>
          )}

          {/* Blunt 3-Line Epitaph Card on Death */}
          {isDead && (
            <div
              className="rounded-xl border p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--pg-surface)',
                borderColor: 'var(--pg-danger)',
              }}
            >
              <div className="flex items-center gap-2 text-xs font-mono uppercase" style={{ color: 'var(--pg-danger)' }}>
                <Skull className="w-4 h-4" />
                <span>Character Deceased · Logged to Legacy Graveyard</span>
              </div>
              {campaign.epitaph && (
                <div className="space-y-1 text-xs font-mono leading-relaxed">
                  {campaign.epitaph.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={onReturnToTitle}
                className="min-h-[38px] px-4 rounded-lg text-xs font-semibold"
                style={{ backgroundColor: 'var(--pg-accent)', color: 'var(--pg-accent-fg)' }}
              >
                Return to Start Screen
              </button>
            </div>
          )}
        </div>
      </main>

      {/* 5. BOTTOM FREEFORM ACTION BAR */}
      <footer
        className="shrink-0 border-t px-3.5 sm:px-5 py-2.5"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border-subtle)',
        }}
      >
        <div className="max-w-2xl mx-auto space-y-1.5">
          {isRevealing && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={skipTypewriter}
                data-testid="skip-typing-hint"
                className="text-[10px] sm:text-[11px] font-mono whitespace-nowrap shrink-0 transition-opacity hover:opacity-85"
                style={{ color: 'var(--pg-accent)' }}
              >
                Tap or press Space to skip
              </button>
            </div>
          )}

          {/* Pure Freeform Input + Act Button */}
          <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
            <input
              ref={inputRef}
              id="pg-action-input"
              aria-label="What do you do?"
              type="text"
              value={actionText}
              disabled={isDead || isNarrating}
              onChange={(e) => setActionText(e.target.value)}
              placeholder={
                isDead ? 'Campaign ended.' : 'What do you do?'
              }
              autoComplete="off"
              className="flex-1 min-h-[42px] rounded-xl border px-3.5 text-sm focus:outline-none disabled:opacity-50"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            />
            <button
              type="submit"
              disabled={isDead || isNarrating || isRevealing || !actionText.trim()}
              aria-label="Act"
              className="min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
              style={{
                backgroundColor: 'var(--pg-accent)',
                color: 'var(--pg-accent-fg)',
              }}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Act</span>
            </button>
          </form>
        </div>
      </footer>

      {/* 6. POCKET-CONSOLE CYCLING MENU DRAWER (5 Tabs: Gear · Map · Character · World · Settings & Vault) */}
      <ConsoleMenuDrawer
        open={menuOpen}
        activeTab={menuTab}
        onSelectTab={setMenuTab}
        onCycleTab={cycleMenuTab}
        onClose={() => setMenuOpen(false)}
        campaign={campaign}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onTogglePlayMode={onTogglePlayMode}
        onUndoTurn={onUndoTurn}
        onDropItem={onDropItem}
        onPrefillAndClose={(phrase) => {
          setMenuOpen(false);
          handlePrefill(phrase);
        }}
        onInjectWorldEvent={onInjectWorldEvent}
        onImportAsset={onImportAsset}
        onDeleteCustomWorld={onDeleteCustomWorld}
        onReturnToTitle={onReturnToTitle}
        roster={roster}
        customWorlds={customWorlds}
        customRulesets={customRulesets}
      />
    </div>
  );
};
