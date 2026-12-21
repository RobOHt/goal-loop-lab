import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { runEvalHarness } from '../engine/evalHarness';
import type { EvalCategory, EvalSuiteSummary } from '../engine/types';

interface HarnessRunSnapshot {
  summary: EvalSuiteSummary;
  elapsedMs: number;
  runCount: number;
}

function executeTimedHarness(runCount: number): HarnessRunSnapshot {
  const start = performance.now();
  const summary = runEvalHarness();
  const elapsedMs = Math.max(0.05, performance.now() - start);
  return { summary, elapsedMs, runCount };
}

export function EvalHarnessTab() {
  const [snapshot, setSnapshot] = useState<HarnessRunSnapshot>(() => executeTimedHarness(1));
  const [selectedCategory, setSelectedCategory] = useState<EvalCategory | 'ALL'>('ALL');
  const [onlyUnguardedFails, setOnlyUnguardedFails] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const { summary, elapsedMs, runCount } = snapshot;

  const filteredCases = useMemo(() => {
    return summary.cases.filter((item) => {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) {
        return false;
      }
      if (onlyUnguardedFails && item.unguardedPassed) {
        return false;
      }
      return true;
    });
  }, [summary.cases, selectedCategory, onlyUnguardedFails]);

  const unguardedPct = summary.total > 0 ? Math.round((summary.unguardedPassed / summary.total) * 100) : 0;
  const guardedPct = summary.total > 0 ? Math.round((summary.guardedPassed / summary.total) * 100) : 0;
  const preventedFailures = summary.guardedPassed - summary.unguardedPassed;

  const allFilteredExpanded =
    filteredCases.length > 0 && filteredCases.every((c) => Boolean(expandedIds[c.id]));

  function handleRerun() {
    setSnapshot((prev) => executeTimedHarness(prev.runCount + 1));
  }

  function toggleRow(caseId: string) {
    setExpandedIds((prev) => ({ ...prev, [caseId]: !prev[caseId] }));
  }

  function toggleExpandAll() {
    if (allFilteredExpanded) {
      setExpandedIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of filteredCases) {
      next[item.id] = true;
    }
    setExpandedIds(next);
  }

  return (
    <div className="stack-col">
      <section className="hero-band">
        <div className="hero-band-row">
          <div className="stack-col" style={{ gap: 6 }}>
            <span className="section-eyebrow">
              <ShieldCheck size={14} />
              Adversarial Verification Suite
            </span>
            <h1 className="hero-serif">36-Case Safety &amp; Concurrency Eval Harness</h1>
            <p className="hero-lead">
              Every scenario below runs live in the browser against the deterministic state engine.
              Each case contrasts an unguarded direct-write agent against the guarded propose,
              confirm, and apply control plane across stale-plan races, HIPAA MCP boundaries,
              billing invariants, and live surface regressions.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={handleRerun}>
              <Play size={14} />
              Re-run All {summary.total} Cases
            </button>
          </div>
        </div>

        <div className="metric-grid">
          <div className="metric-tile">
            <span className="metric-label">Unguarded Direct-Write Agent</span>
            <span className="metric-value text-crimson">
              {summary.unguardedPassed} / {summary.total}
            </span>
            <span className="metric-sub">
              {unguardedPct}% pass rate ({summary.total - summary.unguardedPassed} invariant breaks)
            </span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Guarded Propose-Confirm-Apply</span>
            <span className="metric-value text-sage">
              {summary.guardedPassed} / {summary.total}
            </span>
            <span className="metric-sub">{guardedPct}% pass rate with runtime assertions</span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Incidents Prevented</span>
            <span className="metric-value">+{preventedFailures}</span>
            <span className="metric-sub">Blocked before state commit or billing mutation</span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Live Harness Runtime</span>
            <span className="metric-value tabular">{elapsedMs.toFixed(1)} ms</span>
            <span className="metric-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Clock size={12} />
              Run #{runCount}, deterministic local execution
            </span>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <span className="section-eyebrow">Category Breakdown</span>
            <h2 className="section-title">Unguarded vs. Guarded Pass Rate by Domain</h2>
            <p className="card-subtitle">
              Select any category below or use the filter pills to isolate specific failure classes.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="badge badge-crimson">Unguarded Agent</span>
            <span className="badge badge-sage">Guarded Engine</span>
          </div>
        </div>
        <div className="card-body">
          <div className="grid-2">
            {summary.byCategory.map((row) => {
              const unguardedWidth = row.total > 0 ? (row.unguardedPassed / row.total) * 100 : 0;
              const guardedWidth = row.total > 0 ? (row.guardedPassed / row.total) * 100 : 0;
              const isSelected = selectedCategory === row.category;

              return (
                <button
                  key={row.category}
                  type="button"
                  onClick={() =>
                    setSelectedCategory((prev) => (prev === row.category ? 'ALL' : row.category))
                  }
                  style={{
                    textAlign: 'left',
                    background: isSelected ? 'var(--bg-elevated)' : 'var(--bg-surface)',
                    border: isSelected ? '1px solid var(--accent)' : '1px solid var(--border)',
                    borderRadius: 'var(--radius-md)',
                    padding: '14px 16px',
                    cursor: 'pointer',
                  }}
                >
                  <div className="bar-row">
                    <div className="bar-row-head">
                      <strong style={{ fontWeight: 600 }}>{row.category}</strong>
                      <span className="mono text-muted">{row.total} cases</span>
                    </div>
                    <div className="bar-pair">
                      <div className="bar-line">
                        <span className="text-crimson" style={{ fontWeight: 500 }}>
                          Unguarded
                        </span>
                        <div className="bar-track">
                          <div
                            className="bar-fill unguarded"
                            style={{ width: `${unguardedWidth}%` }}
                          />
                        </div>
                        <span className="mono tabular" style={{ textAlign: 'right' }}>
                          {row.unguardedPassed}/{row.total}
                        </span>
                      </div>
                      <div className="bar-line">
                        <span className="text-sage" style={{ fontWeight: 500 }}>
                          Guarded
                        </span>
                        <div className="bar-track">
                          <div
                            className="bar-fill guarded"
                            style={{ width: `${guardedWidth}%` }}
                          />
                        </div>
                        <span className="mono tabular" style={{ textAlign: 'right' }}>
                          {row.guardedPassed}/{row.total}
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <span className="section-eyebrow">
              <Filter size={13} />
              Case-Level Assertion Ledger
            </span>
            <h2 className="section-title">
              Showing {filteredCases.length} of {summary.total} Adversarial Cases
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="segmented-toggle" role="group" aria-label="Outcome filter">
              <button
                type="button"
                className={`toggle-opt ${!onlyUnguardedFails ? 'active' : ''}`}
                onClick={() => setOnlyUnguardedFails(false)}
              >
                All Outcomes
              </button>
              <button
                type="button"
                className={`toggle-opt ${onlyUnguardedFails ? 'active tone-crimson' : ''}`}
                onClick={() => setOnlyUnguardedFails(true)}
              >
                Unguarded Fails Only
              </button>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={toggleExpandAll}>
              {allFilteredExpanded ? 'Collapse All' : 'Expand All'}
            </button>
          </div>
        </div>

        <div className="card-body">
          <div className="command-chips" role="group" aria-label="Category filter">
            <button
              type="button"
              className={`chip-btn ${selectedCategory === 'ALL' ? 'active' : ''}`}
              onClick={() => setSelectedCategory('ALL')}
            >
              All Categories ({summary.total})
            </button>
            {summary.byCategory.map((cat) => (
              <button
                key={cat.category}
                type="button"
                className={`chip-btn ${selectedCategory === cat.category ? 'active' : ''}`}
                onClick={() => setSelectedCategory(cat.category)}
              >
                {cat.category} ({cat.total})
              </button>
            ))}
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 108 }}>Case ID</th>
                  <th style={{ width: 185 }}>Category</th>
                  <th>Scenario</th>
                  <th style={{ width: 280 }}>Unguarded Outcome</th>
                  <th style={{ width: 290 }}>Guarded Runtime Evidence</th>
                </tr>
              </thead>
              <tbody>
                {filteredCases.map((item) => {
                  const isExpanded = Boolean(expandedIds[item.id]);
                  return (
                    <CaseRowGroup
                      key={item.id}
                      item={item}
                      isExpanded={isExpanded}
                      onToggle={() => toggleRow(item.id)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

interface CaseRowGroupProps {
  item: EvalSuiteSummary['cases'][number];
  isExpanded: boolean;
  onToggle: () => void;
}

function CaseRowGroup({ item, isExpanded, onToggle }: CaseRowGroupProps) {
  return (
    <>
      <tr onClick={onToggle} style={{ cursor: 'pointer' }}>
        <td>
          <span
            className="mono"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
          >
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {item.id}
          </span>
        </td>
        <td>
          <span className="badge badge-neutral">{item.category}</span>
        </td>
        <td>
          <div style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>{item.name}</div>
          <div className="text-secondary" style={{ fontSize: 12.5, marginTop: 2 }}>
            {item.description}
          </div>
        </td>
        <td>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div>
              {item.unguardedPassed ? (
                <span className="badge badge-sage">
                  <CheckCircle2 size={12} />
                  Pass
                </span>
              ) : (
                <span className="badge badge-crimson">
                  <XCircle size={12} />
                  Fail
                </span>
              )}
            </div>
            <span className="text-secondary" style={{ fontSize: 12 }}>
              {item.unguardedFailure}
            </span>
          </div>
        </td>
        <td>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div>
              {item.guardedPassed ? (
                <span className="badge badge-sage">
                  <ShieldCheck size={12} />
                  Pass
                </span>
              ) : (
                <span className="badge badge-crimson">
                  <ShieldAlert size={12} />
                  Fail
                </span>
              )}
            </div>
            <span className="text-secondary" style={{ fontSize: 12 }}>
              {item.guardedEvidence}
            </span>
          </div>
        </td>
      </tr>
      {isExpanded && (
        <tr className="case-detail-row">
          <td colSpan={5}>
            <div className="compare-grid">
              <div className={`compare-box ${item.unguardedPassed ? 'guarded' : 'naive'}`}>
                <span className="section-eyebrow" style={{ color: item.unguardedPassed ? 'var(--sage)' : 'var(--crimson)' }}>
                  Unguarded Direct-Write Result
                </span>
                <p style={{ fontSize: 13 }}>{item.unguardedFailure}</p>
              </div>
              <div className={`compare-box ${item.guardedPassed ? 'guarded' : 'naive'}`}>
                <span className="section-eyebrow" style={{ color: item.guardedPassed ? 'var(--sage)' : 'var(--crimson)' }}>
                  Guarded Engine Assertion
                </span>
                <p style={{ fontSize: 13 }}>{item.guardedEvidence}</p>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default EvalHarnessTab;
