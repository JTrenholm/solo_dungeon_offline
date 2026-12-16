import React, { useEffect, useRef, useState } from 'react';
import { Dices, Flame, X } from 'lucide-react';
import type {
  CampaignState,
  ParsedActionPlan,
  SkillKey,
} from '../types/game';
import type { RolledDicePreview } from '../engine/codeBrain';
import { SKILL_META } from '../worlds/builtInWorlds';
import { sfx } from '../audio/sfx';

interface DiceTrayProps {
  campaign: CampaignState;
  plan: ParsedActionPlan;
  rolledPreview: RolledDicePreview | null;
  isNarrating: boolean;
  onOverrideSkill: (skill: SkillKey) => void;
  onRoll: () => void;
  onResolveChoice: (acceptDevilsBargain: boolean) => void;
  onCancel: () => void;
}

function formatModValue(
  value: number,
  diceSystem: CampaignState['ruleset']['diceSystem'],
  isBase: boolean
): string {
  if (diceSystem === 'd100') {
    if (isBase) return `${value}%`;
    return value >= 0 ? `+${value}%` : `${value}%`;
  }
  return value >= 0 ? `+${value}` : `${value}`;
}

function sentenceCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'Resolve risky action';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function verdictBadge(
  tier: RolledDicePreview['roll']['tier']
): { label: string; color: string } {
  if (tier === 'critical-success') {
    return { label: 'CLEAN HIT · CRIT', color: 'var(--pg-success)' };
  }
  if (tier === 'success') {
    return { label: 'CLEAN HIT', color: 'var(--pg-success)' };
  }
  if (tier === 'mixed') {
    return { label: 'MIXED', color: 'var(--pg-warning)' };
  }
  if (tier === 'critical-failure') {
    return { label: 'MISS · CRIT FAIL', color: 'var(--pg-danger)' };
  }
  return { label: 'MISS', color: 'var(--pg-danger)' };
}

export const DiceTray: React.FC<DiceTrayProps> = ({
  campaign,
  plan,
  rolledPreview,
  isNarrating,
  onOverrideSkill,
  onRoll,
  onResolveChoice,
  onCancel,
}) => {
  const [isRollingAnim, setIsRollingAnim] = useState(false);
  const [tumbleFaces, setTumbleFaces] = useState<string[]>([]);
  const [tumbleTick, setTumbleTick] = useState(0);
  const tumbleIntervalRef = useRef<number | null>(null);
  const tumbleTimeoutRef = useRef<number | null>(null);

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

  // Hard-reset local animation state every time a new plan opens the Roll Check Tray
  useEffect(() => {
    clearTimers();
    setIsRollingAnim(false);
    setTumbleFaces([]);
    setTumbleTick(0);
    return clearTimers;
  }, [plan.rawInput, plan.intent]);

  const sampleTumbleFaces = (): string[] => {
    if (campaign.ruleset.diceSystem === 'd100') {
      const t = String(Math.floor(Math.random() * 10) * 10).padStart(2, '0');
      const o = String(Math.floor(Math.random() * 10));
      return [t, o];
    }
    if (campaign.ruleset.diceSystem === '2d6') {
      return [
        String(Math.floor(Math.random() * 6) + 1),
        String(Math.floor(Math.random() * 6) + 1),
      ];
    }
    return [String(Math.floor(Math.random() * 20) + 1)];
  };

  const triggerManualRoll = () => {
    if (isRollingAnim || rolledPreview || isNarrating) return;
    clearTimers();
    sfx.playDiceTumble();
    setIsRollingAnim(true);
    setTumbleFaces(sampleTumbleFaces());

    // Animate dice tumbling visibly for ~0.9s before landing on final numbers
    tumbleIntervalRef.current = window.setInterval(() => {
      setTumbleFaces(sampleTumbleFaces());
      setTumbleTick((n) => n + 1);
    }, 75);

    tumbleTimeoutRef.current = window.setTimeout(() => {
      clearTimers();
      setIsRollingAnim(false);
      onRoll();
    }, 900);
  };

  const isActualFail =
    rolledPreview?.roll.tier === 'failure' ||
    rolledPreview?.roll.tier === 'critical-failure';
  const showBargainOffer = Boolean(
    rolledPreview && isActualFail && rolledPreview.offersDevilsBargain
  );

  // Keyboard shortcuts:
  // - Space rolls manually before the roll lands
  // - Enter clicks CONTINUE after the roll lands (NEVER auto-accepts Devil's Bargain)
  // - Escape cancels before rolling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isNarrating) return;
      if (e.key === 'Escape' && !rolledPreview && !isRollingAnim) {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key === ' ' && !rolledPreview && !isRollingAnim) {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        triggerManualRoll();
        return;
      }
      if (e.key === 'Enter' && rolledPreview && !isRollingAnim) {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        onResolveChoice(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rolledPreview, isRollingAnim, isNarrating]);

  const diceLabel =
    campaign.ruleset.diceSystem === 'd100'
      ? '2d10 (d100)'
      : campaign.ruleset.diceSystem === '2d6'
        ? '2d6'
        : '1d20';

  const dieFaces: Array<{ label: string; value: string }> = (() => {
    if (rolledPreview) {
      const r = rolledPreview.roll;
      if (r.diceSystem === 'd100') {
        const tens = String(r.rawRolls[0] ?? 0).padStart(2, '0');
        const ones = String(r.rawRolls[1] ?? 0);
        return [
          { label: 'd10 Tens', value: tens },
          { label: 'd10 Ones', value: ones },
        ];
      }
      if (r.diceSystem === '2d6') {
        return [
          { label: 'Die 1', value: String(r.rawRolls[0] ?? 1) },
          { label: 'Die 2', value: String(r.rawRolls[1] ?? 1) },
        ];
      }
      return [{ label: 'd20', value: String(r.rawRolls[0] ?? 1) }];
    }

    if (isRollingAnim && tumbleFaces.length > 0) {
      if (campaign.ruleset.diceSystem === 'd100') {
        return [
          { label: 'd10 Tens', value: tumbleFaces[0] ?? '00' },
          { label: 'd10 Ones', value: tumbleFaces[1] ?? '0' },
        ];
      }
      if (campaign.ruleset.diceSystem === '2d6') {
        return [
          { label: 'Die 1', value: tumbleFaces[0] ?? '3' },
          { label: 'Die 2', value: tumbleFaces[1] ?? '4' },
        ];
      }
      return [{ label: 'd20', value: tumbleFaces[0] ?? '10' }];
    }

    if (campaign.ruleset.diceSystem === 'd100') {
      return [
        { label: 'd10 Tens', value: '--' },
        { label: 'd10 Ones', value: '-' },
      ];
    }
    if (campaign.ruleset.diceSystem === '2d6') {
      return [
        { label: 'Die 1', value: '-' },
        { label: 'Die 2', value: '-' },
      ];
    }
    return [{ label: 'd20', value: '--' }];
  })();

  const verdict = rolledPreview ? verdictBadge(rolledPreview.roll.tier) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.74)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dice-tray-title"
      data-testid="interactive-dice-tray"
    >
      <div
        className="pg-animate-in w-full max-w-lg rounded-2xl border p-5 shadow-2xl space-y-4"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: showBargainOffer ? 'var(--pg-danger)' : 'var(--pg-border)',
          color: 'var(--pg-text)',
        }}
      >
        {/* Header: What is at stake */}
        <div
          className="flex items-start justify-between gap-3 pb-3 border-b"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-mono uppercase tracking-wider" style={{ color: 'var(--pg-accent)' }}>
              Roll Check · {diceLabel} · {campaign.ruleset.name}
            </div>
            <h2 id="dice-tray-title" className="text-base sm:text-lg font-semibold mt-0.5 leading-snug">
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

        {/* 1-Tap Skill Switcher (before rolling) */}
        {!rolledPreview && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">Skill Switcher</span>
              <span className="font-mono text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
                Auto-picked: {plan.defaultSkill.toUpperCase()}
              </span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {SKILL_META.map((sm) => {
                const active = plan.skill === sm.key;
                const val = campaign.character.skills[sm.key];
                return (
                  <button
                    key={sm.key}
                    type="button"
                    disabled={isRollingAnim}
                    onClick={() => {
                      sfx.playClick(1.06);
                      onOverrideSkill(sm.key);
                    }}
                    aria-pressed={active}
                    className="min-h-[40px] px-2 py-1.5 rounded-lg border text-xs font-medium flex flex-col items-center justify-center transition-colors disabled:opacity-50"
                    style={{
                      backgroundColor: active ? 'var(--pg-accent)' : 'var(--pg-bg)',
                      borderColor: active ? 'var(--pg-accent)' : 'var(--pg-border)',
                      color: active ? 'var(--pg-accent-fg)' : 'var(--pg-text)',
                    }}
                  >
                    <span>{sm.label}</span>
                    <span className="font-mono text-[10px] opacity-85 tabular-nums">{val}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Exact Target / Odds & Visible Green/Red Modifier Chips */}
        <div
          className="rounded-xl border p-3.5 space-y-2.5"
          style={{
            backgroundColor: 'var(--pg-bg)',
            borderColor: 'var(--pg-border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono font-semibold tabular-nums" style={{ color: verdict ? verdict.color : 'var(--pg-accent)' }}>
              {rolledPreview ? rolledPreview.roll.summary : plan.oddsLabel}
            </span>
            <span className="text-[11px]" style={{ color: 'var(--pg-text-muted)' }}>
              {plan.usesAmmo
                ? 'Uses 1 Ammo'
                : plan.usesSupplies
                  ? 'Uses 1 Supply'
                  : plan.isLoud
                    ? 'Loud move'
                    : 'Quiet move'}
            </span>
          </div>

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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono tabular-nums"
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
                  <strong>{formatModValue(mod.value, campaign.ruleset.diceSystem, idx === 0)}</strong>
                </span>
              );
            })}
          </div>
        </div>

        {/* Visual Polyhedral Dice Stage (Tumbles ~0.9s -> Lands Visibly -> Verdict Stamp) */}
        <div className="flex flex-col items-center gap-2.5 py-1">
          <div className="flex items-center justify-center gap-4">
            {dieFaces.map((die, i) => {
              const rot = isRollingAnim
                ? (tumbleTick + i) % 2 === 0
                  ? -11
                  : 11
                : 0;
              return (
                <div key={die.label} className="flex flex-col items-center gap-1">
                  <div
                    className="w-16 h-16 rounded-xl border-2 flex items-center justify-center font-mono text-2xl font-bold tabular-nums transition-transform duration-75"
                    style={{
                      backgroundColor: 'var(--pg-bg)',
                      borderColor: verdict ? verdict.color : 'var(--pg-accent)',
                      color: verdict ? verdict.color : 'var(--pg-text)',
                      transform: isRollingAnim
                        ? `scale(0.93) rotate(${rot}deg)`
                        : 'scale(1) rotate(0deg)',
                    }}
                  >
                    {die.value}
                  </div>
                  <span className="text-[11px] font-mono" style={{ color: 'var(--pg-text-muted)' }}>
                    {die.label}
                  </span>
                </div>
              );
            })}
          </div>

          {verdict && rolledPreview && (
            <div className="text-center space-y-0.5" data-testid="roll-verdict">
              <div
                className="inline-block px-3 py-0.5 rounded-md border text-xs font-mono font-bold tracking-wider uppercase"
                style={{
                  borderColor: verdict.color,
                  color: verdict.color,
                  backgroundColor: 'var(--pg-bg)',
                }}
              >
                {verdict.label}
              </div>
              <div className="text-xs font-mono tabular-nums" style={{ color: 'var(--pg-text-muted)' }}>
                {rolledPreview.roll.summary}
              </div>
            </div>
          )}
        </div>

        {/* Action Footer: Manual ROLL DICE -> Explicit CONTINUE (and optional Take the Bargain ONLY after MISS) */}
        {!rolledPreview ? (
          <div className="space-y-2.5">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
              {plan.riskSummary}
            </p>
            <button
              type="button"
              onClick={triggerManualRoll}
              disabled={isRollingAnim}
              className="min-h-[48px] w-full rounded-xl text-sm font-bold tracking-wide uppercase flex items-center justify-center gap-2 transition-transform active:scale-[0.98] disabled:opacity-75"
              style={{
                backgroundColor: 'var(--pg-accent)',
                color: 'var(--pg-accent-fg)',
              }}
            >
              <Dices className="w-4 h-4" />
              {isRollingAnim ? 'Rolling…' : 'ROLL DICE (Space)'}
            </button>
          </div>
        ) : showBargainOffer ? (
          <div className="space-y-3">
            <div
              className="rounded-xl border p-3.5 space-y-1.5"
              style={{
                backgroundColor: 'rgba(217, 83, 79, 0.08)',
                borderColor: 'var(--pg-danger)',
              }}
            >
              <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pg-warning)' }}>
                <Flame className="w-3.5 h-3.5" />
                <span>Optional Devil&apos;s Bargain</span>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text)' }}>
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
