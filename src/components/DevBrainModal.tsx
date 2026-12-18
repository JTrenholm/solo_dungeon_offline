import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Cpu,
  Download,
  Flame,
  Play,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import {
  STIMULUS_TYPES,
  exportBrainPack,
  getBrainStats,
  hydrateLocalBrain,
  resetLocalBrainDelta,
  runBrainRegressionSuite,
  type BrainRegressionSummary,
  type BrainStats,
} from '../sim/stimulusBrain';
import { runFullStressTest, type StressTestReport } from '../sim/stressTester';

interface DevBrainModalProps {
  open: boolean;
  onClose: () => void;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function DevBrainModal({ open, onClose }: DevBrainModalProps) {
  const [stats, setStats] = useState<BrainStats>(() => getBrainStats());
  const [suite, setSuite] = useState<BrainRegressionSummary | null>(null);
  const [stressReport, setStressReport] = useState<StressTestReport | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedPack, setCopiedPack] = useState(false);
  const [copiedStress, setCopiedStress] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void hydrateLocalBrain()
      .then(() => {
        if (active) setStats(getBrainStats());
      })
      .catch(() => {
        if (active) setStats(getBrainStats());
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleRunSuite = () => {
    const result = runBrainRegressionSuite();
    setSuite(result);
    setStatusMessage(
      result.failed === 0
        ? `Regression suite verified: ${result.passed}/${result.total} passing.`
        : `Regression suite reported ${result.failed} failing case(s).`
    );
  };

  const handleRunStressTest = () => {
    const report = runFullStressTest();
    setStressReport(report);
    setCopiedStress(false);
    setStatusMessage(
      `Stress test finished in ${report.elapsedMs}ms — Gauntlet ${report.gauntletPassed}/${report.gauntletTotal}, Fuzzer ${report.fuzzerCleanTurns}/${report.fuzzerTotalTurns} clean, ${report.invariantViolationCount} violation(s).`
    );
  };

  const handleCopyStressReport = async () => {
    if (!stressReport) return;
    const ok = await copyTextSafe(stressReport.plainTextReport);
    if (ok) {
      setCopiedStress(true);
      setStatusMessage('Copied full stress report to clipboard.');
      window.setTimeout(() => setCopiedStress(false), 2200);
    } else {
      setStatusMessage('Clipboard unavailable — select and copy the text box below.');
    }
  };

  const handleDownloadPack = async () => {
    try {
      const pack = await exportBrainPack();
      const json = JSON.stringify(pack, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pg-brain-pack.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatusMessage(`Exported pg-brain-pack.json (${pack.sampleCount} samples).`);
    } catch {
      setStatusMessage('Unable to export pg-brain-pack.json.');
    }
  };

  const handleCopyPack = async () => {
    const pack = await exportBrainPack();
    const json = JSON.stringify(pack, null, 2);
    const ok = await copyTextSafe(json);
    if (ok) {
      setCopiedPack(true);
      setStatusMessage(`Copied pg-brain-pack.json (${pack.sampleCount} samples) to clipboard.`);
      window.setTimeout(() => setCopiedPack(false), 2000);
    } else {
      setStatusMessage('Clipboard unavailable in this browser context.');
    }
  };

  const handleResetDelta = async () => {
    await resetLocalBrainDelta();
    setStats(getBrainStats());
    setSuite(null);
    setStatusMessage('Local brain delta weights and feedback samples reset to base v1.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
      data-testid="dev-brain-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Developer Stimulus Brain Diagnostics"
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border p-5 space-y-4 pg-surface-card pg-animate-card-pop"
        style={{
          backgroundColor: 'var(--pg-surface)',
          borderColor: 'var(--pg-accent)',
          color: 'var(--pg-text)',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="p-2 rounded-xl border"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor: 'var(--pg-accent)',
                color: 'var(--pg-accent)',
              }}
            >
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div
                className="text-[10px] font-mono uppercase tracking-widest"
                style={{ color: 'var(--pg-accent)' }}
              >
                Hidden Developer Console · Zero-Cost Local Brain
              </div>
              <h2 className="font-sans text-lg font-bold tracking-tight">
                Stimulus Brain &amp; Firewall Diagnostics
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border hover:opacity-90 cursor-pointer pg-btn-tactile"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            aria-label="Close Dev Brain Console"
            data-testid="dev-brain-close-btn"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
          <div
            className="rounded-xl border p-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
              Base Weights
            </div>
            <div className="text-base font-bold mt-0.5">v1.0</div>
            <div className="text-[10px]" style={{ color: 'var(--pg-text-muted)' }}>
              {STIMULUS_TYPES.length} classes
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
              Delta Features
            </div>
            <div className="text-base font-bold mt-0.5 text-sky-300" data-testid="dev-brain-delta-count">
              {stats.deltaFeatureCount}
            </div>
            <div className="text-[10px]" style={{ color: 'var(--pg-text-muted)' }}>
              clamped ±2.5
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
              Gold Samples
            </div>
            <div className="text-base font-bold mt-0.5 text-amber-300" data-testid="dev-brain-gold-count">
              {stats.goldCount}
            </div>
            <div className="text-[10px]" style={{ color: 'var(--pg-text-muted)' }}>
              override fixes
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
              Silver Samples
            </div>
            <div className="text-base font-bold mt-0.5 text-emerald-300" data-testid="dev-brain-silver-count">
              {stats.silverCount}
            </div>
            <div className="text-[10px]" style={{ color: 'var(--pg-text-muted)' }}>
              0.45–0.75 band
            </div>
          </div>
        </div>

        {/* Punchy Full Stress Test CTA */}
        <button
          type="button"
          onClick={handleRunStressTest}
          className="w-full py-3 px-4 rounded-xl font-mono text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer pg-btn-tactile border"
          style={{
            background:
              'linear-gradient(135deg, rgba(244, 63, 94, 0.22) 0%, rgba(245, 158, 11, 0.22) 100%)',
            borderColor: 'rgba(245, 158, 11, 0.65)',
            color: '#fde68a',
          }}
          data-testid="dev-brain-stress-btn"
        >
          <Flame className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Run Full Stress Test (35 Gauntlet + 150 Fuzz Turns)</span>
        </button>

        {/* Secondary Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunSuite}
            className="px-3.5 py-2 rounded-lg font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
            style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
            data-testid="dev-brain-run-suite-btn"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run 8-Case Regression Suite</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadPack()}
            className="px-3 py-2 rounded-lg border font-mono text-xs flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
            data-testid="dev-brain-export-btn"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export pg-brain-pack.json</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyPack()}
            className="px-3 py-2 rounded-lg border font-mono text-xs flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
            style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{copiedPack ? 'Copied JSON' : 'Copy JSON'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleResetDelta()}
            className="px-3 py-2 rounded-lg border font-mono text-xs flex items-center gap-1.5 text-rose-300 border-rose-500/40 cursor-pointer pg-btn-tactile ml-auto"
            style={{ backgroundColor: 'var(--pg-bg)' }}
            data-testid="dev-brain-reset-btn"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Local Delta</span>
          </button>
        </div>

        {statusMessage && (
          <div
            className="rounded-lg border px-3 py-2 text-xs font-mono"
            style={{
              backgroundColor: 'var(--pg-bg)',
              borderColor: 'var(--pg-border)',
              color: 'var(--pg-text-muted)',
            }}
          >
            {statusMessage}
          </div>
        )}

        {/* Automated Stress-Test & Invariant Fuzzer Output */}
        {stressReport && (
          <section className="space-y-3" data-testid="dev-brain-stress-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="text-xs font-mono uppercase tracking-wider font-bold"
                style={{ color: 'var(--pg-accent)' }}
              >
                Automated Stress-Test &amp; Invariant Fuzzer Report
              </span>
              <button
                type="button"
                onClick={() => void handleCopyStressReport()}
                className="px-3 py-1.5 rounded-lg font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer pg-btn-tactile"
                style={{ backgroundColor: 'var(--pg-accent)', color: '#0b0e13' }}
                data-testid="dev-brain-copy-stress-btn"
              >
                {copiedStress ? (
                  <>
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Copied Report!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Stress Report</span>
                  </>
                )}
              </button>
            </div>

            {/* 4 Compact Summary KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
              <div
                className="rounded-xl border p-2.5"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                  Gauntlet Pass Rate
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    stressReport.gauntletPassed === stressReport.gauntletTotal
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                  data-testid="stress-kpi-gauntlet"
                >
                  {stressReport.gauntletPassed}/{stressReport.gauntletTotal} (
                  {Math.round(
                    (stressReport.gauntletPassed / Math.max(1, stressReport.gauntletTotal)) * 100
                  )}
                  %)
                </div>
              </div>

              <div
                className="rounded-xl border p-2.5"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                  Fuzz Turns Clean
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    stressReport.fuzzerCleanTurns === stressReport.fuzzerTotalTurns
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                  data-testid="stress-kpi-fuzzer"
                >
                  {stressReport.fuzzerCleanTurns}/{stressReport.fuzzerTotalTurns}
                </div>
              </div>

              <div
                className="rounded-xl border p-2.5"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                  Violations
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    stressReport.invariantViolationCount === 0
                      ? 'text-emerald-300'
                      : 'text-rose-300'
                  }`}
                  data-testid="stress-kpi-violations"
                >
                  {stressReport.invariantViolationCount}
                </div>
              </div>

              <div
                className="rounded-xl border p-2.5"
                style={{ backgroundColor: 'var(--pg-bg)', borderColor: 'var(--pg-border)' }}
              >
                <div className="text-[10px] uppercase" style={{ color: 'var(--pg-text-muted)' }}>
                  Elapsed ms
                </div>
                <div
                  className="text-sm font-bold mt-0.5 text-sky-300"
                  data-testid="stress-kpi-elapsed"
                >
                  {stressReport.elapsedMs} ms
                </div>
              </div>
            </div>

            {/* Scrollable Monospace Failure Readout */}
            <pre
              className="w-full max-h-72 overflow-auto rounded-xl border p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words select-all"
              style={{
                backgroundColor: 'var(--pg-bg)',
                borderColor:
                  stressReport.invariantViolationCount > 0 ||
                  stressReport.gauntletPassed < stressReport.gauntletTotal
                    ? 'rgba(245, 158, 11, 0.45)'
                    : 'rgba(16, 185, 129, 0.45)',
                color: 'var(--pg-text)',
              }}
              data-testid="dev-brain-stress-report"
            >
              {stressReport.plainTextReport}
            </pre>
          </section>
        )}

        {/* Regression Suite Output */}
        {suite && (
          <section className="space-y-2" data-testid="dev-brain-suite-results">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="uppercase tracking-wider" style={{ color: 'var(--pg-text-muted)' }}>
                Firewall + Stimulus Suite Results
              </span>
              <span
                className={`px-2 py-0.5 rounded font-bold border ${
                  suite.failed === 0
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}
                data-testid="dev-brain-suite-badge"
              >
                {suite.passed}/{suite.total} PASS
              </span>
            </div>

            <div className="space-y-1.5">
              {suite.results.map((r) => (
                <div
                  key={r.name}
                  className="rounded-lg border p-2.5 text-xs space-y-1"
                  style={{
                    backgroundColor: 'var(--pg-bg)',
                    borderColor: r.passed
                      ? 'rgba(16, 185, 129, 0.35)'
                      : 'rgba(244, 63, 94, 0.5)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 font-mono">
                    <div className="flex items-center gap-1.5 font-semibold min-w-0">
                      {r.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span className="truncate">{r.name}</span>
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        r.passed
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {r.passed ? 'PASS' : 'FAIL'} · {r.actualStimulus}
                    </span>
                  </div>
                  <div className="text-[11px] italic opacity-85">“{r.input}”</div>
                  <div
                    className="text-[10px] font-mono break-all"
                    style={{ color: 'var(--pg-text-muted)' }}
                  >
                    {r.details}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
