import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { clearActiveSession } from '../storage/db';

interface ErrorBoundaryProps {
  children: ReactNode;
  scopeLabel?: string;
  onRecoverToTitle?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Mobile-safe React ErrorBoundary that catches runtime exceptions
 * and lets the player clear `pg_active_session` without losing IndexedDB saves.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected runtime error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep console logging lightweight for diagnostics
    console.error('[Pocket Grimoire ErrorBoundary]', error, info.componentStack);
  }

  handleResetSession = (): void => {
    clearActiveSession();
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onRecoverToTitle) {
      this.props.onRecoverToTitle();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="min-h-screen w-full flex items-center justify-center p-5"
        style={{ backgroundColor: 'var(--pg-bg)', color: 'var(--pg-text)' }}
        data-testid="pg-error-boundary"
      >
        <div
          className="w-full max-w-md rounded-xl border p-6 space-y-4 pg-surface-card pg-card-pop"
          style={{
            backgroundColor: 'var(--pg-surface)',
            borderColor: 'rgba(244, 63, 94, 0.45)',
          }}
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase tracking-widest text-rose-400">
                {this.props.scopeLabel ?? 'Session Recovery'}
              </div>
              <h2 className="font-semibold text-base">Renderer Paused Safely</h2>
            </div>
          </div>

          <p className="text-xs leading-relaxed" style={{ color: 'var(--pg-text-muted)' }}>
            Your IndexedDB save slots are safe. Resetting the active session pointer returns you to
            the Title Screen cleanly without deleting any campaigns.
          </p>

          {this.state.errorMessage && (
            <div
              className="rounded-md border px-3 py-2 text-[11px] font-mono break-words"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-border)',
                color: 'var(--pg-text-muted)',
              }}
            >
              {this.state.errorMessage}
            </div>
          )}

          <button
            type="button"
            onClick={this.handleResetSession}
            className="w-full py-2.5 px-4 rounded-lg font-mono text-xs font-bold flex items-center justify-center gap-2 cursor-pointer pg-btn-tactile"
            style={{
              backgroundColor: 'var(--pg-accent)',
              color: 'var(--pg-accent-fg, #0c0e13)',
            }}
            data-testid="error-boundary-recover-btn"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset Session Pointer &amp; Return to Title</span>
          </button>
        </div>
      </div>
    );
  }
}
