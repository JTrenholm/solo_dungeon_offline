import React from 'react';
import type { DiceRollOutcome } from '../types/game';

interface PercentileDice3DProps {
  tensFace: string;
  onesFace: string;
  isRolling: boolean;
  settledTotal?: number;
  target: number;
  tier?: DiceRollOutcome['tier'];
  isPhysical?: boolean;
}

export function getD100VerdictStyle(tier?: DiceRollOutcome['tier']): {
  label: string;
  color: string;
} | null {
  if (!tier) return null;
  if (tier === 'critical-success') {
    return { label: 'CRIT HIT', color: 'var(--pg-success)' };
  }
  if (tier === 'success') {
    return { label: 'CLEAN HIT', color: 'var(--pg-success)' };
  }
  if (tier === 'mixed') {
    return { label: 'MIXED', color: 'var(--pg-warning)' };
  }
  if (tier === 'critical-failure') {
    return { label: 'CRIT FAIL', color: 'var(--pg-danger)' };
  }
  return { label: 'MISS', color: 'var(--pg-danger)' };
}

interface DieFaceVisualProps {
  value: string;
  variant: 'tens' | 'ones';
  accentOutline?: string;
  dimmed?: boolean;
}

/**
 * Pure SVG faceted polyhedral bevel for each 3D cube face.
 * Adapts automatically to all 5 CSS-variable palettes with zero external libraries.
 */
const DieFaceVisual: React.FC<DieFaceVisualProps> = ({
  value,
  variant,
  accentOutline,
  dimmed = false,
}) => {
  const isTens = variant === 'tens';
  const baseFill = isTens ? 'var(--pg-accent)' : 'var(--pg-surface-elevated)';
  const textFill = isTens ? 'var(--pg-accent-fg)' : 'var(--pg-text)';
  const strokeColor = accentOutline
    ? accentOutline
    : isTens
      ? 'rgba(255, 255, 255, 0.34)'
      : 'var(--pg-border)';

  return (
    <div
      className="relative w-full h-full select-none"
      style={{
        backgroundColor: baseFill,
        boxShadow: isTens
          ? 'inset 0 0 0 1.5px rgba(255,255,255,0.22), inset 0 -8px 14px rgba(0,0,0,0.28)'
          : 'inset 0 0 0 1.5px var(--pg-border), inset 0 -8px 14px rgba(0,0,0,0.28)',
        opacity: dimmed ? 0.92 : 1,
      }}
    >
      {/* Faceted d10 kite / beveled polyhedral SVG overlay */}
      <svg
        viewBox="0 0 72 72"
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      >
        {/* Outer bevel frame */}
        <rect
          x="2"
          y="2"
          width="68"
          height="68"
          rx="11"
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.5"
        />
        {/* Upper specular triangle facet */}
        <polygon
          points="36,5 64,26 36,19 8,26"
          fill={isTens ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)'}
        />
        {/* Inner diamond/kite facet border */}
        <polygon
          points="36,7 63,36 36,65 9,36"
          fill={isTens ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.12)'}
          stroke={isTens ? 'rgba(255,255,255,0.34)' : 'var(--pg-border)'}
          strokeWidth="1.1"
        />
        {/* Lower shadow bevel */}
        <polygon
          points="8,46 36,65 64,46 36,55"
          fill="rgba(0,0,0,0.18)"
        />
        {/* Micro corner pips */}
        <circle cx="11" cy="11" r="1.4" fill={isTens ? 'rgba(255,255,255,0.4)' : 'var(--pg-text-muted)'} />
        <circle cx="61" cy="11" r="1.4" fill={isTens ? 'rgba(255,255,255,0.4)' : 'var(--pg-text-muted)'} />
        <circle cx="11" cy="61" r="1.4" fill={isTens ? 'rgba(255,255,255,0.4)' : 'var(--pg-text-muted)'} />
        <circle cx="61" cy="61" r="1.4" fill={isTens ? 'rgba(255,255,255,0.4)' : 'var(--pg-text-muted)'} />
      </svg>

      {/* Crisp engraved percentile numeral */}
      <span
        className="relative z-10 w-full h-full flex items-center justify-center font-mono font-extrabold tracking-tight tabular-nums"
        style={{
          color: textFill,
          fontSize: value.length >= 2 ? '1.5rem' : '1.65rem',
          textShadow: isTens
            ? '0 1px 0 rgba(255,255,255,0.22)'
            : '0 1px 2px rgba(0,0,0,0.35)',
        }}
      >
        {value}
      </span>
    </div>
  );
};

export const PercentileDice3D: React.FC<PercentileDice3DProps> = ({
  tensFace,
  onesFace,
  isRolling,
  settledTotal,
  target,
  tier,
  isPhysical = false,
}) => {
  const verdict = getD100VerdictStyle(tier);
  const clampedTarget = Math.max(5, Math.min(95, Math.round(target)));
  const critHitEnd = Math.min(10, clampedTarget);
  const cleanHitWidth = Math.max(0, clampedTarget - critHitEnd);
  const mixedEnd = Math.min(94, clampedTarget + 15);
  const mixedWidth = Math.max(0, mixedEnd - clampedTarget);
  const missWidth = Math.max(0, 94 - mixedEnd);
  const critFailWidth = 6; // 95–100

  const tensCubeClass = isRolling
    ? 'pg-die-cube pg-die-rolling-tens'
    : settledTotal !== undefined
      ? 'pg-die-cube pg-die-settled'
      : 'pg-die-cube pg-die-idle-tens';

  const onesCubeClass = isRolling
    ? 'pg-die-cube pg-die-rolling-ones'
    : settledTotal !== undefined
      ? 'pg-die-cube pg-die-settled'
      : 'pg-die-cube pg-die-idle-ones';

  const outlineColor = verdict ? verdict.color : undefined;

  return (
    <div
      className="rounded-xl border px-3.5 py-3.5 space-y-3.5"
      style={{
        backgroundColor: 'var(--pg-bg)',
        borderColor: verdict ? verdict.color : 'var(--pg-border-subtle)',
        backgroundImage:
          'radial-gradient(ellipse at 50% 25%, rgba(255,255,255,0.04) 0%, rgba(0,0,0,0.18) 100%)',
      }}
      data-testid="percentile-dice-3d-stage"
    >
      {/* Twin 3D Percentile Dice Stage */}
      <div className="pg-dice-scene flex items-center justify-center gap-7 sm:gap-9 pt-2 pb-1">
        {/* Tens Die (00–90) — Primary Accent Finish */}
        <div className="flex flex-col items-center gap-2">
          <div className={tensCubeClass} data-testid="die-tens-cube">
            <div className="pg-die-face pg-die-face-front">
              <DieFaceVisual value={tensFace} variant="tens" accentOutline={outlineColor} />
            </div>
            <div className="pg-die-face pg-die-face-back">
              <DieFaceVisual value="50" variant="tens" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-right">
              <DieFaceVisual value="30" variant="tens" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-left">
              <DieFaceVisual value="80" variant="tens" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-top">
              <DieFaceVisual value="10" variant="tens" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-bottom">
              <DieFaceVisual value="70" variant="tens" dimmed />
            </div>
          </div>
          <div
            className={`pg-die-shadow ${isRolling ? 'pg-die-shadow-rolling' : ''}`}
            aria-hidden="true"
          />
          <span
            className="text-[10px] font-mono uppercase tracking-wider"
            style={{ color: 'var(--pg-text-muted)' }}
          >
            Tens · 00–90
          </span>
        </div>

        {/* Center Percentile Separator */}
        <div
          className="flex flex-col items-center justify-center pb-5 select-none"
          aria-hidden="true"
        >
          <span
            className="text-[10px] font-mono uppercase tracking-widest"
            style={{ color: 'var(--pg-text-muted)' }}
          >
            d100
          </span>
          <span
            className="text-base font-mono font-bold leading-none mt-0.5"
            style={{ color: verdict ? verdict.color : 'var(--pg-accent)' }}
          >
            +
          </span>
        </div>

        {/* Ones Die (0–9) — High-Contrast Secondary Finish */}
        <div className="flex flex-col items-center gap-2">
          <div className={onesCubeClass} data-testid="die-ones-cube">
            <div className="pg-die-face pg-die-face-front">
              <DieFaceVisual value={onesFace} variant="ones" accentOutline={outlineColor} />
            </div>
            <div className="pg-die-face pg-die-face-back">
              <DieFaceVisual value="6" variant="ones" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-right">
              <DieFaceVisual value="4" variant="ones" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-left">
              <DieFaceVisual value="9" variant="ones" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-top">
              <DieFaceVisual value="2" variant="ones" dimmed />
            </div>
            <div className="pg-die-face pg-die-face-bottom">
              <DieFaceVisual value="7" variant="ones" dimmed />
            </div>
          </div>
          <div
            className={`pg-die-shadow ${isRolling ? 'pg-die-shadow-rolling' : ''}`}
            aria-hidden="true"
          />
          <span
            className="text-[10px] font-mono uppercase tracking-wider"
            style={{ color: 'var(--pg-text-muted)' }}
          >
            Ones · 0–9
          </span>
        </div>
      </div>

      {/* Special 00 + 0 = 100 clarification */}
      {settledTotal === 100 && (
        <div
          className="text-center text-[11px] font-mono"
          style={{ color: 'var(--pg-danger)' }}
        >
          00 + 0 reads as 100 (Critical Fail)
        </div>
      )}

      {/* Target % Bar (01–100) with Live Roll Pin */}
      <div className="space-y-1.5" data-testid="d100-target-bar">
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
          <span style={{ color: 'var(--pg-success)' }}>01–10 CRIT</span>
          <span className="font-semibold" style={{ color: 'var(--pg-accent)' }}>
            Target ≤ {clampedTarget}%
          </span>
          <span style={{ color: 'var(--pg-danger)' }}>95–100 FAIL</span>
        </div>

        <div className="relative h-3 rounded-full overflow-visible">
          {/* Segmented d100 probability track */}
          <div
            className="w-full h-3 rounded-full overflow-hidden flex border"
            style={{ borderColor: 'var(--pg-border)' }}
          >
            <div
              style={{
                width: `${critHitEnd}%`,
                backgroundColor: 'var(--pg-success)',
              }}
              title="01–10: Crit Hit"
            />
            {cleanHitWidth > 0 && (
              <div
                style={{
                  width: `${cleanHitWidth}%`,
                  backgroundColor: 'var(--pg-accent)',
                  opacity: 0.78,
                }}
                title={`11–${clampedTarget}: Clean Hit`}
              />
            )}
            {mixedWidth > 0 && (
              <div
                style={{
                  width: `${mixedWidth}%`,
                  backgroundColor: 'var(--pg-warning)',
                  opacity: 0.75,
                }}
                title={`${clampedTarget + 1}–${mixedEnd}: Mixed`}
              />
            )}
            {missWidth > 0 && (
              <div
                style={{
                  width: `${missWidth}%`,
                  backgroundColor: 'var(--pg-surface-elevated)',
                }}
                title={`${mixedEnd + 1}–94: Miss`}
              />
            )}
            <div
              style={{
                width: `${critFailWidth}%`,
                backgroundColor: 'var(--pg-danger)',
              }}
              title="95–100: Crit Fail"
            />
          </div>

          {/* Target threshold notch */}
          <div
            className="absolute top-[-3px] bottom-[-3px] w-[2px] pointer-events-none"
            style={{
              left: `${clampedTarget}%`,
              backgroundColor: 'var(--pg-text)',
              transform: 'translateX(-1px)',
            }}
            aria-hidden="true"
          />

          {/* Settled Roll Marker Pin */}
          {settledTotal !== undefined && verdict && (
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full border-2 shadow-md transition-all duration-300"
              style={{
                left: `${Math.max(2, Math.min(98, settledTotal))}%`,
                backgroundColor: verdict.color,
                borderColor: 'var(--pg-bg)',
              }}
              data-testid="d100-roll-pin"
              aria-label={`Rolled ${settledTotal}`}
            />
          )}
        </div>
      </div>

      {/* Settled Combined Total + Verdict Stamp */}
      {settledTotal !== undefined && verdict && (
        <div
          className="pg-verdict-pop flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
          data-testid="roll-verdict"
        >
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span
              className="text-2xl font-extrabold leading-none"
              style={{ color: verdict.color }}
              data-testid="d100-settled-total"
            >
              {settledTotal === 100 ? '100' : String(settledTotal).padStart(2, '0')}
            </span>
            <span className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
              / ≤ {clampedTarget}%
            </span>
            {isPhysical && (
              <span
                className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border"
                style={{
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text-muted)',
                  backgroundColor: 'var(--pg-surface)',
                }}
              >
                Physical
              </span>
            )}
          </div>

          <span
            className="inline-block px-3 py-1 rounded-md border text-xs font-mono font-extrabold tracking-wider uppercase"
            style={{
              borderColor: verdict.color,
              color: verdict.color,
              backgroundColor: 'var(--pg-surface)',
            }}
          >
            {verdict.label}
          </span>
        </div>
      )}
    </div>
  );
};
