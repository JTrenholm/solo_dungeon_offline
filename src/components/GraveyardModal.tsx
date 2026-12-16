import React from 'react';
import { X, Skull } from 'lucide-react';
import type { GraveyardRecord } from '../types/game';
import { AvatarSvg } from './AvatarSvg';
import { sfx } from '../audio/sfx';

interface GraveyardModalProps {
  open: boolean;
  records: GraveyardRecord[];
  onClose: () => void;
}

export const GraveyardModal: React.FC<GraveyardModalProps> = ({ open, records, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.74)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="graveyard-title"
    >
      <div
        className="pg-animate-in w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border p-5 sm:p-6 shadow-2xl"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
          color: 'var(--pg-text)',
        }}
      >
        <div
          className="flex items-center justify-between gap-4 pb-4 border-b"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Skull className="w-5 h-5" style={{ color: 'var(--pg-danger)' }} />
            <div>
              <h2 id="graveyard-title" className="text-lg font-semibold tracking-tight">
                Graveyard & Legacy Ledger
              </h2>
              <p className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                {records.length} fallen {records.length === 1 ? 'character' : 'characters'} · Future runs in their world may stumble across their remains
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.9);
              onClose();
            }}
            aria-label="Close graveyard"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border"
            style={{
              backgroundColor: 'var(--pg-surface-elevated)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="pt-4 space-y-3">
          {records.length === 0 ? (
            <p className="py-8 text-center text-sm" style={{ color: 'var(--pg-text-muted)' }}>
              No fallen characters yet. Characters lost at Death&apos;s Door or under Permadeath are etched here.
            </p>
          ) : (
            records.map((rec) => (
              <div
                key={rec.id}
                className="flex items-start gap-4 rounded-xl border p-4"
                style={{
                  backgroundColor: 'var(--pg-bg)',
                  borderColor: 'var(--pg-border-subtle)',
                }}
              >
                <div className="shrink-0 opacity-75 grayscale">
                  <AvatarSvg avatar={rec.avatar} size={60} variant="portrait" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold">{rec.characterName}</h3>
                    <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--pg-text-muted)' }}>
                      Turn {rec.turnsSurvived} · {new Date(rec.diedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="text-xs" style={{ color: 'var(--pg-text-muted)' }}>
                    {rec.role} · {rec.worldName} · {rec.rulesetName}
                  </div>
                  {rec.epitaphLines && rec.epitaphLines.length > 0 ? (
                    <div className="pt-1 font-mono text-xs space-y-0.5" style={{ color: 'var(--pg-text)' }}>
                      {rec.epitaphLines.map((line, i) => (
                        <div key={i} style={{ color: i === 1 ? 'var(--pg-danger)' : undefined }}>
                          {line}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <p className="text-sm" style={{ color: 'var(--pg-danger)' }}>
                        {rec.causeOfDeath} ({rec.finalLocation})
                      </p>
                      <p className="text-xs italic" style={{ color: 'var(--pg-text-muted)' }}>
                        {rec.legacyNote}
                      </p>
                    </>
                  )}
                  {rec.droppedGear && (
                    <div className="text-[11px]" style={{ color: 'var(--pg-accent)' }}>
                      Left behind: {rec.droppedGear}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
