import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type {
  AppSettings,
  CharacterProfile,
  RulesetConfig,
  WorldPreset,
} from '../types/game';
import type { ParsedVaultResult } from '../storage/importers';
import { SettingsAndVaultPanel } from './SettingsAndVaultPanel';
import { sfx } from '../audio/sfx';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  roster?: CharacterProfile[];
  customWorlds?: WorldPreset[];
  customRulesets?: RulesetConfig[];
  onUpdate: (next: AppSettings) => void;
  onImportAsset?: (result: Extract<ParsedVaultResult, { ok: true }>) => Promise<void> | void;
  onDeleteCustomWorld?: (worldId: string) => Promise<void> | void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  roster,
  customWorlds,
  customRulesets,
  onUpdate,
  onImportAsset,
  onDeleteCustomWorld,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="pg-animate-in w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl border p-5 sm:p-6 pb-24 shadow-2xl"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-border)',
          color: 'var(--pg-text)',
        }}
      >
        <div
          className="flex items-center justify-between gap-4 pb-4 border-b mb-5"
          style={{ borderColor: 'var(--pg-border-subtle)' }}
        >
          <div>
            <h2 id="settings-title" className="text-lg font-semibold tracking-tight">
              Settings & Vault
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--pg-text-muted)' }}>
              5 offline palettes · Local AI Manager · JSON Import/Export
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.playClick(0.9);
              onClose();
            }}
            aria-label="Close settings"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border"
            style={{
              backgroundColor: 'var(--pg-surface-elevated)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text)',
            }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <SettingsAndVaultPanel
          settings={settings}
          onUpdateSettings={onUpdate}
          onImportAsset={onImportAsset}
          onDeleteCustomWorld={onDeleteCustomWorld}
          roster={roster}
          customWorlds={customWorlds}
          customRulesets={customRulesets}
        />
      </div>
    </div>
  );
};
