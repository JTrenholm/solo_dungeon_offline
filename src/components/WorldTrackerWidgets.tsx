import React from 'react';
import type { WorldTrackerDef } from '../sim/types';

export interface WorldTrackerWidgetsProps {
  trackers?: WorldTrackerDef[];
  values?: Record<string, number>;
  cleanCredits: number;
  dirtyCredits?: number;
  currencySymbol: string;
  canLaunderHere?: boolean;
  onQuickLaunder?: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function pctOf(val: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clamp(((val - min) / (max - min)) * 100, 0, 100);
}

/* ============================================================================
   1. VIAL (Torch & Essence / Arcane Essence)
   ============================================================================ */
function VialWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const pct = pctOf(value, def.min, def.max);
  const isLow = pct <= 25;
  const primary = def.accent || '#f59e0b';
  const secondary = def.secondaryAccent || '#a855f7';

  // Interior glass cavity spans y = 20..66 (height 46)
  const fillHeight = (pct / 100) * 46;
  const liquidTopY = 66 - fillHeight;
  const statusLabel =
    pct <= 22
      ? def.lowLabel || 'Critical'
      : pct >= 75
        ? def.highLabel || 'Full'
        : 'Steady';

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className={`pg-bevel-stage rounded-xl px-3 py-2.5 flex items-center gap-3 min-w-0 ${
        isLow ? 'border-rose-500/50' : ''
      }`}
    >
      <svg
        viewBox="0 0 60 74"
        className="w-12 h-14 shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`cap-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#52412c" />
            <stop offset="35%" stopColor="#d4a359" />
            <stop offset="65%" stopColor="#8c6432" />
            <stop offset="100%" stopColor="#3b2d1c" />
          </linearGradient>
          <linearGradient id={`glass-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1e293b" stopOpacity="0.92" />
            <stop offset="55%" stopColor="#0f172a" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#090d16" stopOpacity="0.98" />
          </linearGradient>
          <linearGradient id={`liq-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primary} />
            <stop offset="62%" stopColor={secondary} />
            <stop offset="100%" stopColor="#1e1b4b" />
          </linearGradient>
          <linearGradient id={`spec-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.52" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`clip-${uid}`}>
            <path d="M22 20 L38 20 L39 27 C46 31 50 38 50 48 C50 59 42 66 30 66 C18 66 10 59 10 48 C10 38 14 31 21 27 Z" />
          </clipPath>
        </defs>

        {/* Ground shadow */}
        <ellipse cx="30" cy="70" rx="18" ry="3.2" fill="rgba(0,0,0,0.55)" />

        {/* Brass stopper & collar */}
        <rect x="23" y="4" width="14" height="7" rx="2" fill={`url(#cap-${uid})`} />
        <rect x="20" y="11" width="20" height="5" rx="2" fill={`url(#cap-${uid})`} />
        <line x1="21" y1="13" x2="39" y2="13" stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />

        {/* Outer glass vessel */}
        <path
          d="M21 16 L39 16 L40 26 C48 30 52 38 52 48 C52 60 43 68 30 68 C17 68 8 60 8 48 C8 38 12 30 20 26 Z"
          fill={`url(#glass-${uid})`}
          stroke="rgba(203, 213, 225, 0.34)"
          strokeWidth="1.35"
        />

        {/* Clipped glowing liquid + animated meniscus wave */}
        <g clipPath={`url(#clip-${uid})`}>
          {pct > 0 && (
            <>
              <rect
                x="6"
                y={liquidTopY}
                width="48"
                height={fillHeight + 8}
                fill={`url(#liq-${uid})`}
                style={{ transition: 'y 420ms cubic-bezier(0.22,1,0.36,1), height 420ms cubic-bezier(0.22,1,0.36,1)' }}
              />
              <path
                d={`M2 ${liquidTopY} Q14 ${liquidTopY - 3.2} 26 ${liquidTopY} T50 ${liquidTopY} T74 ${liquidTopY} L74 ${liquidTopY + 9} L2 ${liquidTopY + 9} Z`}
                fill={primary}
                fillOpacity="0.65"
                className="pg-liquid-slosh"
              />
              {/* Bright meniscus highlight rim */}
              <ellipse
                cx="30"
                cy={liquidTopY + 0.6}
                rx="17"
                ry="1.8"
                fill="#ffffff"
                fillOpacity="0.32"
              />
              {/* Rising essence bubbles */}
              {pct > 14 && (
                <g className="pg-bubble-rise">
                  <circle cx="24" cy={Math.min(62, liquidTopY + 14)} r="1.8" fill="#ffffff" fillOpacity="0.6" />
                  <circle cx="34" cy={Math.min(60, liquidTopY + 20)} r="1.3" fill="#ffffff" fillOpacity="0.5" />
                  <circle cx="29" cy={Math.min(63, liquidTopY + 26)} r="1.1" fill={primary} fillOpacity="0.8" />
                </g>
              )}
            </>
          )}
        </g>

        {/* Graduated glass tick marks */}
        <g stroke="rgba(226, 232, 240, 0.36)" strokeWidth="1">
          <line x1="41" y1="36" x2="45" y2="36" />
          <line x1="43" y1="45" x2="47" y2="45" />
          <line x1="41" y1="54" x2="45" y2="54" />
        </g>

        {/* Left specular curved glass reflection */}
        <path
          d="M17 32 C13 38 12 45 14 54 C15 57 17 59 19 60 C16 54 16 42 20 34 Z"
          fill={`url(#spec-${uid})`}
        />
        {/* Subtle right rim catchlight */}
        <path
          d="M45 36 C48 42 48 51 44 58"
          fill="none"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
            {def.label}
          </span>
          <span
            className="text-sm font-black tabular-nums whitespace-nowrap"
            style={{ color: isLow ? '#fb7185' : primary }}
          >
            {Math.round(value)}
            {def.unit || ''}
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full rounded-full bg-black/50 overflow-hidden border border-white/10">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${pct}%`,
              background: `linear-gradient(90deg, ${secondary}, ${primary})`,
            }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between text-[10px]">
          <span className={isLow ? 'text-rose-400 font-semibold' : 'text-[var(--pg-text-muted)]'}>
            {statusLabel}
          </span>
          <span className="text-[var(--pg-text-muted)] opacity-75">
            {def.lowLabel} / {def.highLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   2. ALIGNMENT_SCALE (GTA Gold Badge vs Skull OR War Frontline Hold)
   ============================================================================ */
function AlignmentScaleWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const clamped = clamp(value, def.min, def.max);
  const pct = pctOf(clamped, def.min, def.max);
  const isGta = def.id === 'alignment';

  const statusText = isGta
    ? clamped <= -25
      ? 'CORRUPT KINGPIN'
      : clamped >= 25
        ? 'CLEAN BADGE'
        : 'STREET OPERATOR'
    : clamped <= -25
      ? (def.lowLabel || 'COLLAPSE').toUpperCase()
      : clamped >= 25
        ? (def.highLabel || 'LINE HELD').toUpperCase()
        : 'CONTESTED FRONT';

  const statusColor =
    clamped <= -25 ? '#f43f5e' : clamped >= 25 ? (isGta ? '#fbbf24' : '#10b981') : '#cbd5e1';

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className="pg-bevel-stage rounded-xl px-3 py-2.5 flex flex-col justify-between gap-2 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
          {def.label}
        </span>
        <span
          className="text-[10px] font-black tracking-[0.1em] uppercase whitespace-nowrap"
          style={{ color: statusColor }}
        >
          {statusText} ({clamped > 0 ? `+${Math.round(clamped)}` : Math.round(clamped)})
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        {/* Left Emblem: 3D Skull (GTA) or Breach Shell (War) */}
        <svg viewBox="0 0 36 36" className="w-8 h-8 shrink-0" aria-hidden="true">
          <defs>
            <radialGradient id={`skull-${uid}`} cx="35%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#f1f5f9" />
              <stop offset="52%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#334155" />
            </radialGradient>
            <linearGradient id={`crimson-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="100%" stopColor="#9f1239" />
            </linearGradient>
          </defs>
          <circle
            cx="18"
            cy="18"
            r="16"
            fill={clamped < -10 ? 'rgba(244,63,94,0.18)' : 'rgba(15,23,42,0.72)'}
            stroke={clamped < -10 ? '#f43f5e' : 'rgba(148,163,184,0.32)'}
            strokeWidth="1.4"
          />
          {isGta ? (
            <g>
              {/* 3D Burnished Silver Skull */}
              <path
                d="M18 7 C11.8 7 8.5 11.4 8.5 16.4 C8.5 19.8 10.2 22.1 12.4 23.4 L12.8 27.2 C12.9 28 13.5 28.5 14.3 28.5 L21.7 28.5 C22.5 28.5 23.1 28 23.2 27.2 L23.6 23.4 C25.8 22.1 27.5 19.8 27.5 16.4 C27.5 11.4 24.2 7 18 7 Z"
                fill={`url(#skull-${uid})`}
                stroke="#1e293b"
                strokeWidth="0.9"
              />
              {/* Eye sockets */}
              <ellipse cx="14.2" cy="17.2" rx="2.3" ry="2.6" fill="#0f172a" />
              <ellipse cx="21.8" cy="17.2" rx="2.3" ry="2.6" fill="#0f172a" />
              {clamped <= -25 && (
                <>
                  <circle cx="14.2" cy="17.2" r="1" fill="#fb7185" />
                  <circle cx="21.8" cy="17.2" r="1" fill="#fb7185" />
                </>
              )}
              {/* Nasal & teeth */}
              <path d="M18 19.8 L16.7 22.2 L19.3 22.2 Z" fill="#0f172a" />
              <line x1="15.5" y1="24.8" x2="15.5" y2="28" stroke="#0f172a" strokeWidth="1.1" />
              <line x1="18" y1="24.8" x2="18" y2="28" stroke="#0f172a" strokeWidth="1.1" />
              <line x1="20.5" y1="24.8" x2="20.5" y2="28" stroke="#0f172a" strokeWidth="1.1" />
            </g>
          ) : (
            <path
              d="M18 7 L21 14 L28 12 L23 18 L28 24 L20 22 L18 29 L16 22 L8 24 L13 18 L8 12 L15 14 Z"
              fill={`url(#crimson-${uid})`}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="0.8"
            />
          )}
        </svg>

        {/* Center Recessed Polarity Bar & Beveled Puck */}
        <div className="relative flex-1 h-4 flex items-center">
          <div
            className="w-full h-2.5 rounded-full overflow-hidden border border-white/15 shadow-inner relative"
            style={{
              background: isGta
                ? 'linear-gradient(90deg, #9f1239 0%, #334155 50%, #ca8a04 100%)'
                : 'linear-gradient(90deg, #b91c1c 0%, #334155 50%, #059669 100%)',
            }}
          >
            {/* Center neutral tick */}
            <div className="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 bg-white/50" />
          </div>
          {/* Beveled Metallic Sliding Puck */}
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full border border-white/75 shadow-md transition-all duration-300"
            style={{
              left: `${pct}%`,
              background: 'radial-gradient(circle at 32% 28%, #ffffff 0%, #cbd5e1 45%, #475569 100%)',
            }}
          />
        </div>

        {/* Right Emblem: 3D Metallic Gold Police Badge (GTA) or Bastion Shield (War) */}
        <svg viewBox="0 0 36 36" className="w-8 h-8 shrink-0" aria-hidden="true">
          <defs>
            <linearGradient id={`badge-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={isGta ? '#fef08a' : '#6ee7b7'} />
              <stop offset="48%" stopColor={isGta ? '#eab308' : '#10b981'} />
              <stop offset="100%" stopColor={isGta ? '#854d0e' : '#065f46'} />
            </linearGradient>
          </defs>
          <circle
            cx="18"
            cy="18"
            r="16"
            fill={clamped > 10 ? (isGta ? 'rgba(234,179,8,0.2)' : 'rgba(16,185,129,0.2)') : 'rgba(15,23,42,0.72)'}
            stroke={clamped > 10 ? (isGta ? '#eab308' : '#10b981') : 'rgba(148,163,184,0.32)'}
            strokeWidth="1.4"
          />
          {/* Beveled Shield Crest */}
          <path
            d="M18 6.5 L27.5 10.2 L26.3 20.5 C25.7 24.8 22.3 27.9 18 29.5 C13.7 27.9 10.3 24.8 9.7 20.5 L8.5 10.2 Z"
            fill={`url(#badge-${uid})`}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="0.9"
          />
          <path
            d="M18 11.2 L19.6 15 L23.7 15.3 L20.6 18 L21.5 22 L18 19.9 L14.5 22 L15.4 18 L12.3 15.3 L16.4 15 Z"
            fill="#1e293b"
            fillOpacity="0.65"
          />
        </svg>
      </div>
    </div>
  );
}

/* ============================================================================
   3. WANTED_STARS (5 Sculpted 3D Beveled Metallic Stars)
   ============================================================================ */
function WantedStarsWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const stars = clamp(Math.round(value), 0, 5);
  const pursuitActive = stars >= 3;

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className={`pg-bevel-stage rounded-xl px-3 py-2.5 flex flex-col justify-between gap-2 min-w-0 ${
        pursuitActive ? 'pg-siren-pulse border-rose-500/60' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
          {def.label}
        </span>
        <span
          className={`text-[10px] font-black uppercase tracking-[0.12em] whitespace-nowrap ${
            pursuitActive
              ? 'text-rose-400'
              : stars > 0
                ? 'text-amber-400'
                : 'text-[var(--pg-text-muted)]'
          }`}
        >
          {stars === 0 ? 'CLEAR' : pursuitActive ? `PURSUIT ★${stars}` : `ACTIVE ★${stars}`}
        </span>
      </div>

      <div className="flex items-center justify-between gap-1.5 py-0.5">
        {[1, 2, 3, 4, 5].map((idx) => {
          const lit = idx <= stars;
          const starId = `${uid}-${idx}`;
          return (
            <svg
              key={idx}
              viewBox="0 0 36 36"
              className="w-8 h-8 shrink-0 overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={`star-lit-${starId}`} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#fef9c3" />
                  <stop offset="42%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#92400e" />
                </linearGradient>
                <linearGradient id={`star-off-${starId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1e293b" />
                  <stop offset="100%" stopColor="#0f172a" />
                </linearGradient>
                <clipPath id={`star-clip-${starId}`}>
                  <polygon points="18,3 22.4,12.2 32.5,13.6 25.2,20.7 27,30.8 18,26 9,30.8 10.8,20.7 3.5,13.6 13.6,12.2" />
                </clipPath>
              </defs>

              {/* Soft outer halo for lit stars */}
              {lit && (
                <circle
                  cx="18"
                  cy="18"
                  r="14"
                  fill={pursuitActive ? 'rgba(244,63,94,0.22)' : 'rgba(245,158,11,0.22)'}
                />
              )}

              {/* Sculpted star body */}
              <polygon
                points="18,3 22.4,12.2 32.5,13.6 25.2,20.7 27,30.8 18,26 9,30.8 10.8,20.7 3.5,13.6 13.6,12.2"
                fill={lit ? `url(#star-lit-${starId})` : `url(#star-off-${starId})`}
                stroke={lit ? '#fef08a' : 'rgba(148,163,184,0.28)'}
                strokeWidth={lit ? '1.2' : '1'}
                strokeLinejoin="round"
              />

              {/* Chiseled 3D inner facet */}
              <polygon
                points="18,3 18,18.5 13.6,12.2"
                fill="#ffffff"
                fillOpacity={lit ? '0.35' : '0.05'}
              />
              <polygon
                points="18,18.5 27,30.8 18,26"
                fill="#000000"
                fillOpacity={lit ? '0.22' : '0.28'}
              />

              {/* Specular glint sweep on lit stars */}
              {lit && (
                <g clipPath={`url(#star-clip-${starId})`}>
                  <rect
                    x="-10"
                    y="0"
                    width="14"
                    height="36"
                    transform="skewX(-22)"
                    fill="rgba(255,255,255,0.52)"
                    className="pg-glint-sweep"
                  />
                </g>
              )}
            </svg>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
   4. HEAT_LIGHTBAR (Cruiser Siren Lightbar + Wiretap Waveform)
   ============================================================================ */
function HeatLightbarWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const pct = pctOf(value, def.min, def.max);
  const litSegments = Math.round((pct / 100) * 8);
  const tierLabel =
    pct < 25 ? 'COLD' : pct < 50 ? 'SURVEILLANCE' : pct < 75 ? 'WARRANT' : 'SWAT RAID';
  const highHeat = pct >= 65;

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className={`pg-bevel-stage rounded-xl px-3 py-2.5 flex flex-col justify-between gap-2 min-w-0 ${
        highHeat ? 'pg-siren-pulse border-rose-500/60' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
          {def.label}
        </span>
        <span
          className={`text-[10px] font-black uppercase tracking-[0.12em] tabular-nums whitespace-nowrap ${
            pct >= 75
              ? 'text-rose-400'
              : pct >= 50
                ? 'text-amber-400'
                : pct >= 25
                  ? 'text-sky-400'
                  : 'text-emerald-400'
          }`}
        >
          {tierLabel} · {Math.round(value)}%
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        <svg viewBox="0 0 184 36" className="flex-1 h-9 min-w-0" aria-hidden="true">
          <defs>
            <linearGradient id={`bar-housing-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="50%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#090d16" />
            </linearGradient>
            <linearGradient id={`lens-red-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fda4af" />
              <stop offset="35%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </linearGradient>
            <linearGradient id={`lens-blue-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#93c5fd" />
              <stop offset="35%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>

          {/* Mounting feet */}
          <rect x="26" y="29" width="16" height="5" rx="1.5" fill="#1e293b" />
          <rect x="142" y="29" width="16" height="5" rx="1.5" fill="#1e293b" />

          {/* Main cruiser lightbar chassis */}
          <rect
            x="4"
            y="5"
            width="176"
            height="25"
            rx="7"
            fill={`url(#bar-housing-${uid})`}
            stroke="rgba(226,232,240,0.28)"
            strokeWidth="1.2"
          />

          {/* 4 Left Red Lens Segments + 4 Right Blue Lens Segments */}
          {[0, 1, 2, 3, 4, 5, 6, 7].map((segIdx) => {
            const isRed = segIdx < 4;
            // Light outwards/proportionally so both red & blue light up together as heat rises
            const threshold = isRed ? segIdx * 2 + 1 : (7 - segIdx) * 2 + 2;
            const active = litSegments >= threshold || (pct >= 88);
            const x = isRed ? 10 + segIdx * 19 : 98 + (segIdx - 4) * 19;
            return (
              <g key={segIdx}>
                <rect
                  x={x}
                  y="9"
                  width="16"
                  height="17"
                  rx="2.5"
                  fill={
                    active
                      ? isRed
                        ? `url(#lens-red-${uid})`
                        : `url(#lens-blue-${uid})`
                      : '#0f172a'
                  }
                  stroke={active ? 'rgba(255,255,255,0.45)' : 'rgba(148,163,184,0.18)'}
                  strokeWidth="0.9"
                />
                {active && (
                  <line
                    x1={x + 2}
                    y1="12"
                    x2={x + 14}
                    y2="12"
                    stroke="rgba(255,255,255,0.55)"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                )}
              </g>
            );
          })}

          {/* Chrome center speaker grille */}
          <rect
            x="87"
            y="8"
            width="10"
            height="19"
            rx="2"
            fill="#475569"
            stroke="rgba(255,255,255,0.35)"
            strokeWidth="0.8"
          />
          <line x1="89.5" y1="12" x2="94.5" y2="12" stroke="#0f172a" strokeWidth="1" />
          <line x1="89.5" y1="16" x2="94.5" y2="16" stroke="#0f172a" strokeWidth="1" />
          <line x1="89.5" y1="20" x2="94.5" y2="20" stroke="#0f172a" strokeWidth="1" />
          <line x1="89.5" y1="24" x2="94.5" y2="24" stroke="#0f172a" strokeWidth="1" />
        </svg>

        {/* Wiretap signal bars */}
        <div
          className="flex items-end gap-0.5 h-7 px-1.5 py-1 rounded-lg bg-black/45 border border-white/10 shrink-0"
          title="Wiretap activity"
        >
          {[0.35, 0.72, 0.5, 0.95, 0.45].map((h, i) => {
            const active = pct >= (i + 1) * 18;
            return (
              <span
                key={i}
                className={`w-1 rounded-full transition-all duration-300 ${
                  active ? (pct >= 65 ? 'bg-rose-400 pg-danger-pulse' : 'bg-sky-400') : 'bg-slate-700'
                }`}
                style={{ height: `${Math.round(h * 100)}%` }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   5. CASH_SPLIT (Clean Bank Vault vs Dirty Street Cash + 1-Tap Launder)
   ============================================================================ */
function CashSplitWidget({
  def,
  value,
  cleanCredits,
  dirtyCredits,
  currencySymbol,
  canLaunderHere,
  onQuickLaunder,
}: {
  def: WorldTrackerDef;
  value: number;
  cleanCredits: number;
  dirtyCredits?: number;
  currencySymbol: string;
  canLaunderHere?: boolean;
  onQuickLaunder?: () => void;
}) {
  const uid = safeId(def.id);
  const dirty = Math.max(0, Math.round(typeof dirtyCredits === 'number' ? dirtyCredits : value));
  const clean = Math.max(0, Math.round(cleanCredits));

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className="pg-bevel-stage rounded-xl px-3 py-2.5 flex flex-col justify-between gap-2 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
          {def.label}
        </span>
        {canLaunderHere && dirty > 0 && onQuickLaunder ? (
          <button
            type="button"
            onClick={onQuickLaunder}
            data-testid="tracker-quick-launder-btn"
            className="pg-btn-tactile px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-[0.08em] bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 hover:bg-emerald-500/30 whitespace-nowrap cursor-pointer"
          >
            Launder Now
          </button>
        ) : (
          <span className="text-[10px] text-[var(--pg-text-muted)] whitespace-nowrap">
            {dirty > 0 ? 'Marked Bills Active' : 'Books Clean'}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {/* Clean Bank Vault Tray */}
        <div className="rounded-lg bg-black/35 border border-emerald-500/25 px-2.5 py-1.5 flex items-center gap-2 min-w-0">
          <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
            <defs>
              <linearGradient id={`vault-${uid}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#6ee7b7" />
                <stop offset="55%" stopColor="#10b981" />
                <stop offset="100%" stopColor="#064e3b" />
              </linearGradient>
            </defs>
            <rect
              x="3"
              y="4"
              width="26"
              height="24"
              rx="4"
              fill={`url(#vault-${uid})`}
              stroke="rgba(255,255,255,0.35)"
              strokeWidth="1"
            />
            <circle cx="16" cy="16" r="6.5" fill="#064e3b" stroke="#a7f3d0" strokeWidth="1.2" />
            <circle cx="16" cy="16" r="2" fill="#d1fae5" />
            <line x1="16" y1="10" x2="16" y2="22" stroke="#a7f3d0" strokeWidth="1.1" />
            <line x1="10" y1="16" x2="22" y2="16" stroke="#a7f3d0" strokeWidth="1.1" />
          </svg>
          <div className="min-w-0">
            <div className="text-[9px] font-bold uppercase tracking-[0.1em] text-emerald-300/80">
              Clean Bank
            </div>
            <div className="text-xs font-black tabular-nums text-emerald-300 truncate">
              {currencySymbol}
              {clean.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Dirty Street Cash Tray */}
        <div className="rounded-lg bg-black/35 border border-amber-500/30 px-2.5 py-1.5 flex items-center gap-2 min-w-0">
          <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
            <defs>
              <linearGradient id={`bill-${uid}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fde68a" />
                <stop offset="55%" stopColor="#d97706" />
                <stop offset="100%" stopColor="#78350f" />
              </linearGradient>
            </defs>
            <rect x="4" y="12" width="24" height="14" rx="2.5" fill="#451a03" />
            <rect x="4" y="9" width="24" height="14" rx="2.5" fill="#92400e" />
            <rect
              x="4"
              y="6"
              width="24"
              height="14"
              rx="2.5"
              fill={`url(#bill-${uid})`}
              stroke="rgba(255,255,255,0.35)"
              strokeWidth="0.9"
            />
            {/* Crimson bank band */}
            <rect x="13" y="5.5" width="6" height="15" rx="1" fill="#e11d48" />
            <line x1="14.5" y1="6" x2="14.5" y2="20" stroke="rgba(255,255,255,0.4)" strokeWidth="0.8" />
          </svg>
          <div className="min-w-0">
            <div className="text-[9px] font-bold uppercase tracking-[0.1em] text-amber-300/80">
              Dirty Cash
            </div>
            <div className="text-xs font-black tabular-nums text-amber-300 truncate">
              {currencySymbol}
              {dirty.toLocaleString()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   6. CELL_BAR (Titanium Plasma Cells — Fuel / Hull Integrity)
   ============================================================================ */
function CellBarWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const pct = pctOf(value, def.min, def.max);
  const filledCells = Math.round((pct / 100) * 10);

  const isHull = def.id.includes('hull') || def.secondaryAccent === '#ef4444';
  const cellColor = isHull
    ? pct >= 60
      ? '#10b981'
      : pct >= 30
        ? '#f59e0b'
        : '#ef4444'
    : pct >= 30
      ? def.accent || '#38bdf8'
      : pct >= 15
        ? '#f59e0b'
        : '#ef4444';

  const cellBright = isHull
    ? pct >= 60
      ? '#a7f3d0'
      : pct >= 30
        ? '#fde68a'
        : '#fecdd3'
    : pct >= 30
      ? '#bae6fd'
      : '#fde68a';

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className="pg-bevel-stage rounded-xl px-3 py-2.5 flex flex-col justify-between gap-2 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
          {def.label}
        </span>
        <span
          className="text-xs font-black tabular-nums whitespace-nowrap"
          style={{ color: cellColor }}
        >
          {Math.round(value)}
          {def.unit || '%'}
        </span>
      </div>

      <svg viewBox="0 0 212 34" className="w-full h-8" aria-hidden="true">
        <defs>
          <linearGradient id={`ti-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="45%" stopColor="#475569" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          <linearGradient id={`cell-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={cellBright} />
            <stop offset="38%" stopColor={cellColor} />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>

        {/* Left & Right Machined Titanium Endcaps */}
        <rect x="2" y="4" width="12" height="26" rx="3" fill={`url(#ti-${uid})`} stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />
        <rect x="198" y="4" width="12" height="26" rx="3" fill={`url(#ti-${uid})`} stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />
        <circle cx="8" cy="10" r="1.4" fill="#0f172a" />
        <circle cx="8" cy="24" r="1.4" fill="#0f172a" />
        <circle cx="204" cy="10" r="1.4" fill="#0f172a" />
        <circle cx="204" cy="24" r="1.4" fill="#0f172a" />

        {/* Recessed tube housing */}
        <rect
          x="14"
          y="6"
          width="184"
          height="22"
          rx="3"
          fill="#070b12"
          stroke="rgba(148,163,184,0.3)"
          strokeWidth="1"
        />

        {/* 10 Segmented Plasma Cells */}
        {Array.from({ length: 10 }, (_, idx) => {
          const lit = idx < filledCells;
          const x = 19 + idx * 17.6;
          return (
            <rect
              key={idx}
              x={x}
              y="9.5"
              width="14.2"
              height="15"
              rx="2"
              fill={lit ? `url(#cell-${uid})` : '#131c2e'}
              stroke={lit ? 'rgba(255,255,255,0.35)' : 'rgba(148,163,184,0.14)'}
              strokeWidth="0.8"
            />
          );
        })}

        {/* Specular glass reflection strip across cells */}
        <rect x="17" y="8.5" width="178" height="4" rx="1.5" fill="rgba(255,255,255,0.16)" />
      </svg>

      <div className="flex items-center justify-between text-[10px] text-[var(--pg-text-muted)]">
        <span>{def.lowLabel || 'Empty'}</span>
        <span>{def.highLabel || 'Optimal'}</span>
      </div>
    </div>
  );
}

/* ============================================================================
   7. DOSSIER_COVER (Laminated Spy Clearance Badge + Integrity Strip)
   ============================================================================ */
function DossierCoverWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const pct = pctOf(value, def.min, def.max);
  const state =
    pct >= 70
      ? { label: 'UNDETECTED', color: '#2dd4bf', bg: 'rgba(45,212,191,0.16)' }
      : pct >= 35
        ? { label: 'SUSPICIOUS', color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' }
        : { label: 'COMPROMISED', color: '#f43f5e', bg: 'rgba(244,63,94,0.18)' };

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className="pg-bevel-stage rounded-xl px-3 py-2.5 flex items-center gap-3 min-w-0"
    >
      <svg viewBox="0 0 54 64" className="w-11 h-13 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={`card-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="50%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id={`foil-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
            <stop offset="50%" stopColor="#a78bfa" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.45" />
          </linearGradient>
        </defs>

        {/* Laminated Badge Card */}
        <rect
          x="4"
          y="4"
          width="46"
          height="56"
          rx="6"
          fill={`url(#card-${uid})`}
          stroke={state.color}
          strokeOpacity="0.65"
          strokeWidth="1.3"
        />
        {/* Lanyard slot */}
        <rect x="20" y="8" width="14" height="3.2" rx="1.6" fill="#090d16" />

        {/* Photo silhouette frame */}
        <rect x="11" y="15" width="32" height="24" rx="3" fill="#0b1120" stroke="rgba(255,255,255,0.16)" strokeWidth="0.8" />
        <circle cx="27" cy="23.5" r="4.6" fill="#64748b" />
        <path d="M18 37 C18.5 31.5 22 29.5 27 29.5 C32 29.5 35.5 31.5 36 37 Z" fill="#475569" />

        {/* Holographic clearance stripe */}
        <polygon points="4,42 50,35 50,41 4,48" fill={`url(#foil-${uid})`} />

        {/* Micro barcode lines */}
        <g stroke="rgba(226,232,240,0.45)" strokeWidth="1.2">
          <line x1="12" y1="52" x2="30" y2="52" />
          <line x1="12" y1="55.5" x2="24" y2="55.5" />
        </g>
        <circle cx="41" cy="53.5" r="3.2" fill={state.color} />
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
            {def.label}
          </span>
          <span className="text-xs font-black tabular-nums" style={{ color: state.color }}>
            {Math.round(value)}
            {def.unit || '%'}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <span
            className="px-1.5 py-0.5 rounded text-[9px] font-black tracking-[0.12em] uppercase"
            style={{ color: state.color, backgroundColor: state.bg }}
          >
            {state.label}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full rounded-full bg-black/50 overflow-hidden border border-white/10">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{ width: `${pct}%`, backgroundColor: state.color }}
          />
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   8. DOOMSDAY_CLOCK (Riveted Brass Circular Dial + Pivoting Crimson Needle)
   ============================================================================ */
function DoomsdayClockWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const clamped = clamp(value, def.min, def.max);
  const pct = pctOf(clamped, def.min, def.max);
  const remaining = Math.max(0, Math.round(def.max - clamped));
  // Sweep needle from -135deg (start) to +135deg (Zero Hour)
  const needleAngle = -135 + (pct / 100) * 270;
  const critical = pct >= 66;

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className={`pg-bevel-stage rounded-xl px-3 py-2.5 flex items-center gap-3 min-w-0 ${
        critical ? 'border-rose-500/60' : ''
      }`}
    >
      <svg viewBox="0 0 76 76" className="w-14 h-14 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={`brass-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fde68a" />
            <stop offset="45%" stopColor="#b45309" />
            <stop offset="100%" stopColor="#451a03" />
          </linearGradient>
          <radialGradient id={`dial-${uid}`} cx="42%" cy="34%" r="68%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#070a10" />
          </radialGradient>
        </defs>

        {/* Riveted Brass Bezel */}
        <circle cx="38" cy="38" r="35" fill={`url(#brass-${uid})`} stroke="rgba(255,255,255,0.32)" strokeWidth="1" />
        <circle cx="38" cy="38" r="29" fill={`url(#dial-${uid})`} stroke="#78350f" strokeWidth="1.5" />

        {/* Brass rivets */}
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
          const rad = (deg * Math.PI) / 180;
          return (
            <circle
              key={deg}
              cx={38 + Math.cos(rad) * 32}
              cy={38 + Math.sin(rad) * 32}
              r="1.35"
              fill="#fef3c7"
              fillOpacity="0.7"
            />
          );
        })}

        {/* Red danger wedge in final third (from +45deg to +135deg relative to top = 12 o'clock) */}
        <path
          d="M38 38 L57.8 18.2 A28 28 0 0 1 57.8 57.8 Z"
          fill="rgba(239,68,68,0.28)"
        />

        {/* Dial ticks */}
        {Array.from({ length: 10 }, (_, i) => {
          const deg = -135 + i * 30;
          const rad = ((deg - 90) * Math.PI) / 180;
          const x1 = 38 + Math.cos(rad) * 23;
          const y1 = 38 + Math.sin(rad) * 23;
          const x2 = 38 + Math.cos(rad) * 27;
          const y2 = 38 + Math.sin(rad) * 27;
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={i >= 7 ? '#fb7185' : 'rgba(226,232,240,0.55)'}
              strokeWidth={i % 3 === 0 ? '1.8' : '1'}
            />
          );
        })}

        {/* Pivoting Crimson Needle */}
        <g
          style={{
            transformOrigin: '38px 38px',
            transform: `rotate(${needleAngle}deg)`,
            transition: 'transform 450ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <polygon points="38,13 40.2,39 38,44 35.8,39" fill="#ef4444" stroke="#fecdd3" strokeWidth="0.5" />
        </g>
        <circle cx="38" cy="38" r="4" fill={`url(#brass-${uid})`} stroke="#fef3c7" strokeWidth="0.9" />
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
            {def.label}
          </span>
          <span
            className={`text-xs font-black tabular-nums whitespace-nowrap ${
              critical ? 'text-rose-400 pg-danger-pulse' : 'text-amber-300'
            }`}
          >
            {Math.round(clamped)}/{def.max}
          </span>
        </div>
        <div className="mt-1 text-xs font-bold text-[var(--pg-text)] tabular-nums">
          {remaining > 0 ? `T-${remaining} ticks to Zero Hour` : 'ZERO HOUR REACHED'}
        </div>
        <div className="mt-0.5 text-[10px] text-[var(--pg-text-muted)] truncate">
          {critical ? def.highLabel || 'Imminent Strike' : def.lowLabel || 'Siege Hold'}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   9. PRESSURE_GAUGE (Half-Circle Analog Brass/Steel Dial)
   ============================================================================ */
function PressureGaugeWidget({ def, value }: { def: WorldTrackerDef; value: number }) {
  const uid = safeId(def.id);
  const clamped = clamp(value, def.min, def.max);
  const pct = pctOf(clamped, def.min, def.max);
  // Silent rating is "high = safe (Ghost)", whereas depth & instability are "high = danger"
  const highIsGood = def.id === 'silent_rating';
  const needleAngle = -90 + (pct / 100) * 180;

  const isDanger = highIsGood ? pct <= 30 : pct >= 70;
  const readoutColor = isDanger
    ? '#fb7185'
    : highIsGood
      ? '#34d399'
      : pct >= 45
        ? '#fbbf24'
        : def.accent || '#38bdf8';

  return (
    <div
      data-testid={`tracker-widget-${def.id}`}
      className={`pg-bevel-stage rounded-xl px-3 py-2.5 flex items-center gap-3 min-w-0 ${
        isDanger ? 'border-rose-500/50' : ''
      }`}
    >
      <svg viewBox="0 0 104 60" className="w-20 h-12 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={`bezel-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#cbd5e1" />
            <stop offset="50%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
        </defs>

        {/* Half-moon housing */}
        <path
          d="M8 52 A44 44 0 0 1 96 52 Z"
          fill="#0a0f1a"
          stroke={`url(#bezel-${uid})`}
          strokeWidth="3.5"
        />

        {/* Colored Zone Arcs (Green / Amber / Red) */}
        <path
          d="M16 50 A36 36 0 0 1 34 19"
          fill="none"
          stroke={highIsGood ? '#ef4444' : '#10b981'}
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M36 18 A36 36 0 0 1 68 18"
          fill="none"
          stroke="#f59e0b"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M70 19 A36 36 0 0 1 88 50"
          fill="none"
          stroke={highIsGood ? '#10b981' : '#ef4444'}
          strokeWidth="5"
          strokeLinecap="round"
        />

        {/* Pivoting Gauge Needle */}
        <g
          style={{
            transformOrigin: '52px 50px',
            transform: `rotate(${needleAngle}deg)`,
            transition: 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <polygon points="52,18 54,50 50,50" fill="#f8fafc" />
        </g>
        <circle cx="52" cy="50" r="4.5" fill={`url(#bezel-${uid})`} stroke="#f8fafc" strokeWidth="1" />
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pg-text-muted)] truncate">
            {def.label}
          </span>
          <span className="text-xs font-black tabular-nums whitespace-nowrap" style={{ color: readoutColor }}>
            {def.unit === 'Tier' ? `Tier ${Math.round(clamped)}` : `${Math.round(clamped)}${def.unit || ''}`}
          </span>
        </div>
        <div className="mt-1 text-[11px] font-semibold text-[var(--pg-text)] truncate">
          {pct >= 70
            ? def.highLabel || 'High'
            : pct <= 30
              ? def.lowLabel || 'Low'
              : 'Nominal'}
        </div>
        <div className="mt-0.5 text-[10px] text-[var(--pg-text-muted)] truncate">
          {def.lowLabel} → {def.highLabel}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   Main Export: WorldTrackerWidgets Tray
   ============================================================================ */
export function WorldTrackerWidgets({
  trackers,
  values,
  cleanCredits,
  dirtyCredits,
  currencySymbol,
  canLaunderHere,
  onQuickLaunder,
}: WorldTrackerWidgetsProps) {
  if (!trackers || trackers.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="v4-world-trackers-tray"
      aria-label="World Trackers"
      className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
    >
      {trackers.map((def) => {
        const val = typeof values?.[def.id] === 'number' ? values[def.id] : def.initial;
        switch (def.kind) {
          case 'VIAL':
            return <VialWidget key={def.id} def={def} value={val} />;
          case 'ALIGNMENT_SCALE':
            return <AlignmentScaleWidget key={def.id} def={def} value={val} />;
          case 'WANTED_STARS':
            return <WantedStarsWidget key={def.id} def={def} value={val} />;
          case 'HEAT_LIGHTBAR':
            return <HeatLightbarWidget key={def.id} def={def} value={val} />;
          case 'CASH_SPLIT':
            return (
              <CashSplitWidget
                key={def.id}
                def={def}
                value={val}
                cleanCredits={cleanCredits}
                dirtyCredits={dirtyCredits}
                currencySymbol={currencySymbol}
                canLaunderHere={canLaunderHere}
                onQuickLaunder={onQuickLaunder}
              />
            );
          case 'CELL_BAR':
            return <CellBarWidget key={def.id} def={def} value={val} />;
          case 'DOSSIER_COVER':
            return <DossierCoverWidget key={def.id} def={def} value={val} />;
          case 'DOOMSDAY_CLOCK':
            return <DoomsdayClockWidget key={def.id} def={def} value={val} />;
          case 'PRESSURE_GAUGE':
          default:
            return <PressureGaugeWidget key={def.id} def={def} value={val} />;
        }
      })}
    </section>
  );
}
