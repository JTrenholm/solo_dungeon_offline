import React, { useEffect, useRef, useState } from 'react';
import { Check, Dices, Flame, Hand, X } from 'lucide-react';
import type {
  CampaignState,
  DiceMode,
  ParsedActionPlan,
} from '../types/game';
import { splitD100Digits, type RolledDicePreview } from '../engine/codeBrain';
import { SKILL_META } from '../worlds/builtInWorlds';
import { sfx } from '../audio/sfx';
import { PercentileDice3D, getD100VerdictStyle } from './PercentileDice3D';

interface DiceTrayProps {
  campaign: CampaignState;
  plan: ParsedActionPlan;
  rolledPreview: RolledDicePreview | null;
  diceMode: DiceMode;
  devilsBargainsEnabled: boolean;
  isNarrating: boolean;
  onChangeDiceMode: (mode: DiceMode) => void;
  onRoll: () => void;
  onSubmitPhysicalRoll: (value: number) => void;
  onResolveChoice: (acceptDevilsBargain: boolean) => void;
  onCancel: () => void;
}

const TENS_OPTIONS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90] as const;
const ONES_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

function formatModValue(value: number, isBase: boolean): string {
  if (isBase) return `${value}%`;
  return value >= 0 ? `+${value}%` : `${value}%`;
}

function sentenceCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'Resolve risky action';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export const DiceTray: React.FC<DiceTrayProps> = ({
  campaign,
  plan,
  rolledPreview,
  diceMode,
  devilsBargainsEnabled,
  isNarrating,
  onChangeDiceMode,
  onRoll,
  onSubmitPhysicalRoll,
  onResolveChoice,
  onCancel,
}) => {
  const [isRollingAnim, setIsRollingAnim] = useState(false);
  const [tumbleTens, setTumbleTens] = useState('00');
  const [tumbleOnes, setTumbleOnes] = useState('0');
  const [physicalInput, setPhysicalInput] = useState('');
  const [selectedTens, setSelectedTens] = useState<number | null>(null);
  const [selectedOnes, setSelectedOnes] = useState<number | null>(null);
  const [physicalError, setPhysicalError] = useState<string | null>(null);

  const tumbleIntervalRef = useRef<number | null>(null);
  const tumbleTimeoutRef = useRef<number | null>(null);
  const lastSettledIdRef = useRef<string | null>(null);

  const clearTimers = () => {
    if (tumbleIntervalRef.current !== null) {
      window.clearInterval(tumbleIntervalRef.current);
      tumbleIntervalRef.current = null;
    }
    if (tumbleTimeoutRef.current !== null) {
      window.clearTimeout(tumbleTimeoutRef.current);
      tumbleTimeoutRef.current = null;
    }
  };

  // Hard-reset local animation & physical input state every time a new plan opens the Roll Check Tray
  useEffect(() => {
    clearTimers();
    setIsRollingAnim(false);
    setTumbleTens('--');
    setTumbleOnes('-');
    setPhysicalInput('');
    setSelectedTens(null);
    setSelectedOnes(null);
    setPhysicalError(null);
    lastSettledIdRef.current = null;
    return clearTimers;
  }, [plan.rawInput, plan.intent]);

  // Play crisp settle SFX once when a roll finishes landing (both Virtual 3D and Physical)
  useEffect(() => {
    if (!rolledPreview) {
      lastSettledIdRef.current = null;
      return;
    }
    const key = `${rolledPreview.roll.total}-${rolledPreview.roll.tier}-${rolledPreview.roll.isPhysical ? 'p' : 'v'}`;
    if (lastSettledIdRef.current === key) return;
    lastSettledIdRef.current = key;
    const tier = rolledPreview.roll.tier;
    if (tier === 'critical-success' || tier === 'success') {
      sfx.playDiceSettle('hit');
    } else if (tier === 'mixed') {
      sfx.playDiceSettle('mixed');
    } else {
      sfx.playDiceSettle('miss');
    }
  }, [rolledPreview]);

  const sampleTumble = () => {
    const tens = String(Math.floor(Math.random() * 10) * 10).padStart(2, '0');
    const ones = String(Math.floor(Math.random() * 10));
    setTumbleTens(tens);
    setTumbleOnes(ones);
  };

  const triggerManualRoll = () => {
    if (isRollingAnim || rolledPreview || isNarrating) return;
    clearTimers();
    sfx.playDiceTumble();
    setIsRollingAnim(true);
    sampleTumble();

    // Animate 3D dice tumbling across X/Y/Z axes for ~1.0s before settling cleanly
    tumbleIntervalRef.current = window.setInterval(() => {
      sampleTumble();
    }, 75);

    tumbleTimeoutRef.current = window.setTimeout(() => {
      clearTimers();
      setIsRollingAnim(false);
      onRoll();
    }, 1000);
  };

  const combinePadDigits = (tens: number, ones: number): number => {
    const raw = tens + ones;
    return raw === 0 ? 100 : raw;
  };

  const handleTapTens = (tensVal: number) => {
    sfx.playClick(1.05);
    setPhysicalError(null);
    setSelectedTens(tensVal);
    const onesVal = selectedOnes ?? 0;
    const nextTotal = combinePadDigits(tensVal, onesVal);
    setPhysicalInput(String(nextTotal));
  };

  const handleTapOnes = (onesVal: number) => {
    sfx.playClick(1.1);
    setPhysicalError(null);
    setSelectedOnes(onesVal);
    const tensVal = selectedTens ?? 0;
    const nextTotal = combinePadDigits(tensVal, onesVal);
    setPhysicalInput(String(nextTotal));
  };

  const handlePhysicalInputChange = (raw: string) => {
    const cleaned = raw.replace(/[^0-9]/g, '').slice(0, 3);
    setPhysicalInput(cleaned);
    setPhysicalError(null);
    if (!cleaned) {
      setSelectedTens(null);
      setSelectedOnes(null);
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) {
      const [tens, ones] = splitD100Digits(parsed);
      setSelectedTens(tens);
      setSelectedOnes(ones);
    } else {
      setSelectedTens(null);
      setSelectedOnes(null);
    }
  };

  const handleConfirmPhysicalRoll = () => {
    if (rolledPreview || isNarrating) return;
    const trimmed = physicalInput.trim();
    if (!trimmed) {
      sfx.playDangerPulse();
      setPhysicalError('Enter a whole number from 1 to 100 (or tap Tens + Ones below).');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      sfx.playDangerPulse();
      setPhysicalError('Physical d100 roll must be an integer between 1 and 100.');
      return;
    }
    setPhysicalError(null);
    onSubmitPhysicalRoll(parsed);
  };

  const isActualFail =
    rolledPreview?.roll.tier === 'failure' ||
    rolledPreview?.roll.tier === 'critical-failure';
  const showBargainOffer = Boolean(
    devilsBargainsEnabled &&
      rolledPreview &&
      isActualFail &&
      rolledPreview.offersDevilsBargain
  );

  const lockedSkillMeta = SKILL_META.find((sm) => sm.key === plan.skill);
  const lockedSkillLabel = (lockedSkillMeta?.label ?? plan.skill).toUpperCase();
  const lockedSkillValue = campaign.character.skills[plan.skill];
  const detectedApproach = plan.stance ?? 'standard';
  const approachLabel =
    detectedApproach === 'careful'
      ? 'APPROACH: CAREFUL (+10%)'
      : detectedApproach === 'desperate'
        ? 'APPROACH: DESPERATE (+5%)'
        : 'APPROACH: STANDARD';
  const approachColor =
    detectedApproach === 'careful'
      ? 'var(--pg-success)'
      : detectedApproach === 'desperate'
        ? 'var(--pg-danger)'
        : 'var(--pg-text-muted)';

  // Keyboard shortcuts:
  // - Space rolls manually in Virtual 3D mode (never hijacks typing in Physical input)
  // - Enter clicks CONTINUE after the roll lands (NEVER auto-accepts Devil's Bargain)
  // - Escape cancels before rolling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isNarrating) return;
      const targetEl = e.target;
      const isTextField =
        targetEl instanceof HTMLInputElement ||
        targetEl instanceof HTMLTextAreaElement;

      if (e.key === 'Escape' && !rolledPreview && !isRollingAnim) {
        e.preventDefault();
        onCancel();
        return;
      }
      if (
        e.key === ' ' &&
        diceMode === 'virtual-3d' &&
        !rolledPreview &&
        !isRollingAnim
      ) {
        if (targetEl instanceof HTMLButtonElement || isTextField) return;
        e.preventDefault();
        triggerManualRoll();
        return;
      }
      if (e.key === 'Enter' && rolledPreview && !isRollingAnim) {
        if (targetEl instanceof HTMLButtonElement) return;
        e.preventDefault();
        onResolveChoice(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rolledPreview, isRollingAnim, isNarrating, diceMode]);

  // Resolve what digits should appear on the 3D dice faces right now
  const { tensFace, onesFace } = (() => {
    if (rolledPreview) {
      const [tens, ones] = splitD100Digits(rolledPreview.roll.total);
      return {
        tensFace: String(tens).padStart(2, '0'),
        onesFace: String(ones),
      };
    }
    if (isRollingAnim) {
      return { tensFace: tumbleTens, onesFace: tumbleOnes };
    }
    return { tensFace: '--', onesFace: '-' };
  })();

  const verdict = rolledPreview ? getD100VerdictStyle(rolledPreview.roll.tier) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.76)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dice-tray-title"
      data-testid="interactive-dice-tray"
    >
      <div
        className="pg-animate-in w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border p-4 sm:p-5 shadow-2xl space-y-3.5"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: showBargainOffer ? 'var(--pg-danger)' : 'var(--pg-border)',
          color: 'var(--pg-text)',
        }}
      >
        {/* Header: What is at stake */}
        <div
          className="flex items-start justify-between gap-3 pb-2.5 border-b"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
        >
          <div className="min-w-0">
            <div
              className="text-[11px] font-mono uppercase tracking-wider"
              style={{ color: 'var(--pg-accent)' }}
            >
              d100 Roll-Under · {campaign.ruleset.name}
            </div>
            <h2
              id="dice-tray-title"
              className="text-base sm:text-lg font-semibold mt-0.5 leading-snug"
            >
              {sentenceCase(plan.normalizedAction)}
            </h2>
          </div>
          {!rolledPreview && !isRollingAnim && (
            <button
              type="button"
              onClick={() => {
                sfx.playClick(0.9);
                onCancel();
              }}
              aria-label="Cancel roll"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border shrink-0"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text)',
              }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Quick-Switch Dice Mode Toggle (Virtual 3D vs Enter Physical Roll) */}
        {!rolledPreview && (
          <div
            className="grid grid-cols-2 rounded-xl border p-0.5 gap-0.5"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-border)',
            }}
            data-testid="tray-dice-mode-toggle"
          >
            <button
              type="button"
              disabled={isRollingAnim}
              onClick={() => {
                sfx.playClick(1.04);
                setPhysicalError(null);
                onChangeDiceMode('virtual-3d');
              }}
              aria-pressed={diceMode === 'virtual-3d'}
              data-testid="tray-mode-virtual"
              className="min-h-[36px] rounded-lg px-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              style={{
                backgroundColor:
                  diceMode === 'virtual-3d' ? 'var(--pg-accent)' : 'transparent',
                color:
                  diceMode === 'virtual-3d'
                    ? 'var(--pg-accent-fg)'
                    : 'var(--pg-text-muted)',
              }}
            >
              <Dices className="w-3.5 h-3.5" />
              Virtual 3D
            </button>
            <button
              type="button"
              disabled={isRollingAnim}
              onClick={() => {
                sfx.playClick(1.04);
                setPhysicalError(null);
                onChangeDiceMode('physical');
              }}
              aria-pressed={diceMode === 'physical'}
              data-testid="tray-mode-physical"
              className="min-h-[36px] rounded-lg px-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              style={{
                backgroundColor:
                  diceMode === 'physical' ? 'var(--pg-accent)' : 'transparent',
                color:
                  diceMode === 'physical'
                    ? 'var(--pg-accent-fg)'
                    : 'var(--pg-text-muted)',
              }}
            >
              <Hand className="w-3.5 h-3.5" />
              Enter Physical Roll
            </button>
          </div>
        )}

        {/* Read-only Brain-Picked Skill & Auto-Detected Approach */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
          style={{
            backgroundColor: 'var(--pg-bg)',
            borderColor: 'var(--pg-border-subtle)',
          }}
          data-testid="locked-skill-badge"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className="text-xs font-mono font-bold tracking-wider uppercase tabular-nums"
              style={{ color: 'var(--pg-accent)' }}
            >
              CHECK: {lockedSkillLabel} ({lockedSkillValue}%)
            </span>
            <span
              data-testid="detected-approach-badge"
              className="text-[11px] font-mono font-semibold uppercase tracking-wide tabular-nums px-2 py-0.5 rounded border"
              style={{
                color: approachColor,
                borderColor:
                  detectedApproach === 'standard'
                    ? 'var(--pg-border-subtle)'
                    : approachColor,
                backgroundColor: 'var(--pg-surface)',
              }}
            >
              {approachLabel}
            </span>
          </div>
          <span
            className="text-[11px] font-mono"
            style={{ color: 'var(--pg-text-muted)' }}
          >
            {plan.usesAmmo
              ? 'Uses 1 Ammo'
              : plan.usesSupplies
                ? 'Uses 1 Supply'
                : plan.isLoud
                  ? 'Loud move'
                  : 'Quiet move'}
          </span>
        </div>

        {/* Exact Target % Odds, Transparent Math Breakdown & Green/Red Modifier Chips */}
        <div
          className="rounded-xl border p-3 space-y-2"
          style={{
            backgroundColor: 'var(--pg-bg)',
            borderColor: 'var(--pg-border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-xs font-mono font-bold tabular-nums"
              style={{ color: verdict ? verdict.color : 'var(--pg-accent)' }}
              data-testid="d100-odds-label"
            >
              {rolledPreview ? rolledPreview.roll.summary : plan.oddsLabel}
            </span>
          </div>

          {plan.mathBreakdown && (
            <div
              className="text-[11px] font-mono leading-relaxed tabular-nums"
              style={{ color: 'var(--pg-text-muted)' }}
              data-testid="d100-math-breakdown"
            >
              {plan.mathBreakdown}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {plan.modifiers.map((mod, idx) => {
              const color =
                mod.kind === 'positive'
                  ? 'var(--pg-success)'
                  : mod.kind === 'negative'
                    ? 'var(--pg-danger)'
                    : 'var(--pg-text)';
              return (
                <span
                  key={`${mod.label}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-mono tabular-nums"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor:
                      mod.kind === 'positive'
                        ? 'rgba(78, 168, 120, 0.45)'
                        : mod.kind === 'negative'
                          ? 'rgba(217, 83, 79, 0.5)'
                          : 'var(--pg-border)',
                    color,
                  }}
                >
                  <span>{mod.label}</span>
                  <strong>{formatModValue(mod.value, idx === 0)}</strong>
                </span>
              );
            })}
          </div>
        </div>

        {/* Center Stage: Either 3D Virtual Percentile Dice OR Fast Physical Dice Entry */}
        {rolledPreview || diceMode === 'virtual-3d' ? (
          <PercentileDice3D
            tensFace={tensFace}
            onesFace={onesFace}
            isRolling={isRollingAnim}
            settledTotal={rolledPreview?.roll.total}
            target={plan.targetNumber}
            tier={rolledPreview?.roll.tier}
            isPhysical={rolledPreview?.roll.isPhysical}
          />
        ) : (
          <div
            className="rounded-xl border p-3.5 space-y-3"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-border)',
            }}
            data-testid="physical-dice-entry-panel"
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="pg-physical-roll-input"
                className="text-xs font-semibold"
              >
                Roll your physical d100 (1–100)
              </label>
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: 'var(--pg-accent)' }}
              >
                Target ≤ {plan.targetNumber}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="pg-physical-roll-input"
                data-testid="physical-roll-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                placeholder="1–100"
                value={physicalInput}
                onChange={(e) => handlePhysicalInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmPhysicalRoll();
                  }
                }}
                className="flex-1 min-h-[46px] rounded-xl border px-3.5 text-center font-mono text-xl font-bold tabular-nums focus:outline-none"
                style={{
                  backgroundColor: 'var(--pg-surface)',
                  borderColor: physicalError ? 'var(--pg-danger)' : 'var(--pg-accent)',
                  color: 'var(--pg-text)',
                }}
              />
              {physicalInput && (
                <button
                  type="button"
                  onClick={() => {
                    setPhysicalInput('');
                    setSelectedTens(null);
                    setSelectedOnes(null);
                    setPhysicalError(null);
                  }}
                  className="min-h-[46px] px-3 rounded-xl border text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--pg-surface)',
                    borderColor: 'var(--pg-border)',
                    color: 'var(--pg-text-muted)',
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            {/* Optional Quick Tens (00–90) + Ones (0–9) Tap Pads */}
            <div className="space-y-2">
              <div className="space-y-1">
                <div
                  className="text-[10px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Quick Tap · Tens (00–90)
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {TENS_OPTIONS.map((t) => {
                    const active = selectedTens === t;
                    const label = String(t).padStart(2, '0');
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleTapTens(t)}
                        data-testid={`pad-tens-${label}`}
                        className="min-h-[34px] rounded-lg border text-xs font-mono font-semibold tabular-nums transition-colors"
                        style={{
                          backgroundColor: active
                            ? 'var(--pg-accent)'
                            : 'var(--pg-surface)',
                          borderColor: active
                            ? 'var(--pg-accent)'
                            : 'var(--pg-border)',
                          color: active
                            ? 'var(--pg-accent-fg)'
                            : 'var(--pg-text)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <div
                  className="text-[10px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--pg-text-muted)' }}
                >
                  Quick Tap · Ones (0–9 · 00 + 0 = 100)
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {ONES_OPTIONS.map((o) => {
                    const active = selectedOnes === o;
                    return (
                      <button
                        key={o}
                        type="button"
                        onClick={() => handleTapOnes(o)}
                        data-testid={`pad-ones-${o}`}
                        className="min-h-[34px] rounded-lg border text-xs font-mono font-semibold tabular-nums transition-colors"
                        style={{
                          backgroundColor: active
                            ? 'var(--pg-accent)'
                            : 'var(--pg-surface)',
                          borderColor: active
                            ? 'var(--pg-accent)'
                            : 'var(--pg-border)',
                          color: active
                            ? 'var(--pg-accent-fg)'
                            : 'var(--pg-text)',
                        }}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {physicalError && (
              <div
                role="alert"
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border"
                style={{
                  borderColor: 'var(--pg-danger)',
                  color: 'var(--pg-danger)',
                  backgroundColor: 'rgba(217, 83, 79, 0.08)',
                }}
                data-testid="physical-roll-error"
              >
                {physicalError}
              </div>
            )}
          </div>
        )}

        {/* Action Footer: Manual ROLL DICE / CONFIRM ROLL -> Explicit CONTINUE (and optional Devil's Bargain ONLY on MISS) */}
        {!rolledPreview ? (
          <div className="space-y-2">
            <p
              className="text-xs leading-relaxed"
              style={{ color: 'var(--pg-text-muted)' }}
            >
              {plan.riskSummary}
            </p>
            {diceMode === 'virtual-3d' ? (
              <button
                type="button"
                onClick={triggerManualRoll}
                disabled={isRollingAnim}
                data-testid="roll-dice-btn"
                className="min-h-[48px] w-full rounded-xl text-sm font-bold tracking-wide uppercase flex items-center justify-center gap-2 transition-transform active:scale-[0.98] disabled:opacity-75"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                <Dices className="w-4 h-4" />
                {isRollingAnim ? 'Rolling 3D d100…' : 'ROLL DICE (Space)'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConfirmPhysicalRoll}
                data-testid="confirm-physical-roll-btn"
                className="min-h-[48px] w-full rounded-xl text-sm font-bold tracking-wide uppercase flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                <Check className="w-4 h-4" />
                CONFIRM ROLL
              </button>
            )}
          </div>
        ) : showBargainOffer ? (
          <div className="space-y-3">
            <div
              className="rounded-xl border p-3.5 space-y-1.5"
              style={{
                backgroundColor: 'rgba(217, 83, 79, 0.08)',
                borderColor: 'var(--pg-danger)',
              }}
              data-testid="devils-bargain-card"
            >
              <div
                className="text-xs font-semibold flex items-center gap-1.5"
                style={{ color: 'var(--pg-warning)' }}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>Optional Devil&apos;s Bargain</span>
              </div>
              <p
                className="text-xs leading-relaxed"
                style={{ color: 'var(--pg-text)' }}
              >
                {rolledPreview.bargainOfferText}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isNarrating}
                onClick={() => {
                  sfx.playDangerPulse();
                  onResolveChoice(false);
                }}
                data-testid="continue-roll-btn"
                className="min-h-[46px] px-4 rounded-xl border text-xs font-bold uppercase tracking-wide"
                style={{
                  backgroundColor: 'var(--pg-bg)',
                  borderColor: 'var(--pg-border)',
                  color: 'var(--pg-text)',
                }}
              >
                {isNarrating ? 'Applying…' : 'CONTINUE (Enter)'}
              </button>
              <button
                type="button"
                disabled={isNarrating}
                onClick={() => {
                  sfx.playClick(1.1);
                  onResolveChoice(true);
                }}
                data-testid="take-bargain-btn"
                className="min-h-[46px] px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                style={{
                  backgroundColor: 'var(--pg-accent)',
                  color: 'var(--pg-accent-fg)',
                }}
              >
                <Flame className="w-4 h-4" />
                Take the Bargain
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={isNarrating}
            onClick={() => onResolveChoice(false)}
            data-testid="continue-roll-btn"
            className="min-h-[48px] w-full rounded-xl text-sm font-bold tracking-wide uppercase"
            style={{
              backgroundColor: 'var(--pg-accent)',
              color: 'var(--pg-accent-fg)',
            }}
          >
            {isNarrating ? 'Applying…' : 'CONTINUE (Enter)'}
          </button>
        )}
      </div>
    </div>
  );
};
