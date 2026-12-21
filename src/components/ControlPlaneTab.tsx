import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FastForward,
  Lock,
  Play,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Undo2,
  Zap,
} from 'lucide-react';
import { formatMoney, getLocationLabel } from '../engine/clinicState';
import {
  SCENARIOS,
  advanceLoopDay,
  applyPlan,
  executeMcpCall,
  parseCommandPrompt,
  proposePlan,
  simulateClinicMutation,
  undoPlan,
} from '../engine/goalLoopEngine';
import type {
  AgentPlan,
  ClinicMutationKind,
  ClinicState,
  McpLayer,
  McpToolName,
  ScenarioId,
} from '../engine/types';

interface ControlPlaneTabProps {
  state: ClinicState;
  onStateChange: (next: ClinicState) => void;
}

type InspectorTab = 'inventory' | 'slots' | 'outbox' | 'audit';

export function ControlPlaneTab({ state, onStateChange }: ControlPlaneTabProps) {
  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('goal-glp1-rebook');
  const [promptText, setPromptText] = useState(SCENARIOS[0].defaultPrompt);
  const [budgetCapCents, setBudgetCapCents] = useState(SCENARIOS[0].defaultBudgetCents);
  const [respectQuietHours, setRespectQuietHours] = useState(true);
  const [activePlan, setActivePlan] = useState<AgentPlan | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'sage' | 'amber' | 'crimson';
    title: string;
    detail: string;
  } | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('inventory');
  const [mcpFeedback, setMcpFeedback] = useState<string | null>(null);

  // Auto-propose the flagship GLP-1 rebooking scenario on first mount so the diff plane is immediately live
  useEffect(() => {
    if (!activePlan) {
      const res = proposePlan(state, 'goal-glp1-rebook', {
        budgetCapCents: SCENARIOS[0].defaultBudgetCents,
        respectQuietHours: true,
      });
      onStateChange(res.state);
      setActivePlan(res.plan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectScenarioPreset(id: ScenarioId) {
    const meta = SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
    setSelectedScenario(id);
    setPromptText(meta.defaultPrompt);
    setBudgetCapCents(meta.defaultBudgetCents);
    const res = proposePlan(state, id, {
      budgetCapCents: meta.defaultBudgetCents,
      respectQuietHours,
    });
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: res.plan.withinBudget ? 'sage' : 'crimson',
      title: res.plan.withinBudget
        ? `Proposed ${res.plan.mode} plan on clinic state v${res.plan.baseStateVersion}`
        : `Plan blocked by budget ceiling (${formatMoney(res.plan.estimatedCostCents)} > ${formatMoney(res.plan.budgetCapCents)})`,
      detail: `Captured state fingerprint ${res.plan.baseStateHash.slice(0, 12)}. Zero clinic writes executed yet.`,
    });
  }

  function handleRunCommand(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseCommandPrompt(promptText);
    const effectiveScenario = parsed.scenarioId;
    const effectiveBudget = parsed.budgetCapCents ?? budgetCapCents;
    const effectiveQuiet = parsed.respectQuietHours ?? respectQuietHours;
    setSelectedScenario(effectiveScenario);
    setBudgetCapCents(effectiveBudget);
    setRespectQuietHours(effectiveQuiet);
    const res = proposePlan(state, effectiveScenario, {
      budgetCapCents: effectiveBudget,
      respectQuietHours: effectiveQuiet,
      customInstruction: promptText,
    });
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: res.plan.withinBudget ? 'sage' : 'crimson',
      title: `Proposed ${res.plan.mode} plan (${res.plan.actions.length} actions)`,
      detail: res.plan.withinBudget
        ? `Ready for review against state v${res.plan.baseStateVersion} (${res.plan.baseStateHash.slice(0, 12)}).`
        : `Estimated cost ${formatMoney(res.plan.estimatedCostCents)} exceeds cap ${formatMoney(res.plan.budgetCapCents)}. Raise budget or trim scope.`,
    });
  }

  function handleBudgetChange(nextCents: number) {
    setBudgetCapCents(nextCents);
    const res = proposePlan(state, selectedScenario, {
      budgetCapCents: nextCents,
      respectQuietHours,
      customInstruction: promptText,
    });
    onStateChange(res.state);
    setActivePlan(res.plan);
  }

  function handleQuietHoursToggle(nextQuiet: boolean) {
    setRespectQuietHours(nextQuiet);
    const res = proposePlan(state, selectedScenario, {
      budgetCapCents,
      respectQuietHours: nextQuiet,
      customInstruction: promptText,
    });
    onStateChange(res.state);
    setActivePlan(res.plan);
  }

  function handleApply() {
    if (!activePlan) return;
    const res = applyPlan(state, activePlan);
    onStateChange(res.state);
    setActivePlan(res.plan);
    if (res.ok && res.idempotentReplay) {
      setBanner({
        tone: 'amber',
        title: `200 IDEMPOTENT_NOOP (Replay #${res.plan.replayCount} absorbed)`,
        detail: res.message,
      });
    } else if (res.ok) {
      setBanner({
        tone: 'sage',
        title: `200 APPLIED atomically (v${activePlan.baseStateVersion} -> v${res.state.stateVersion})`,
        detail: res.message,
      });
    } else if (res.code === 409) {
      setBanner({
        tone: 'crimson',
        title: '409 STALE_PLAN_PRECONDITION — Blind merge blocked',
        detail: res.message,
      });
    } else {
      setBanner({
        tone: 'crimson',
        title: `422 BUDGET_BLOCKED — Exceeds configured cap`,
        detail: res.message,
      });
    }
  }

  function handleRepropose() {
    const res = proposePlan(state, selectedScenario, {
      budgetCapCents,
      respectQuietHours,
      customInstruction: promptText,
    });
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: 'sage',
      title: `Re-proposed cleanly on fresh state v${res.plan.baseStateVersion} (${res.plan.baseStateHash.slice(0, 12)})`,
      detail: `Recomputed ${res.plan.actions.length} valid actions excluding stale conflicts and opt-outs.`,
    });
  }

  function handleMutation(kind: ClinicMutationKind) {
    const res = simulateClinicMutation(state, kind, activePlan);
    onStateChange(res.state);
    if (res.updatedPlan) {
      setActivePlan(res.updatedPlan);
    }
    setBanner({
      tone: kind === 'DISPATCH_QUEUED_SMS' ? 'amber' : 'crimson',
      title:
        kind === 'DISPATCH_QUEUED_SMS'
          ? 'Clock advanced to 9:05 AM PT — Queued SMS dispatched'
          : `Concurrent clinic event mutated state to v${res.state.stateVersion}`,
      detail: res.description,
    });
  }

  function handleUndo() {
    if (!activePlan) return;
    const res = undoPlan(state, activePlan);
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: res.irreversibleCount > 0 ? 'amber' : 'sage',
      title:
        res.irreversibleCount > 0
          ? `Partially reverted (${res.revertedCount} undone, ${res.irreversibleCount} irreversible)`
          : `Plan reverted cleanly (${res.revertedCount} actions undone)`,
      detail: res.message,
    });
  }

  function handleAdvanceLoopDay() {
    const nextState = advanceLoopDay(state);
    const res = proposePlan(nextState, 'loop-daily-recall', {
      budgetCapCents,
      respectQuietHours,
      cycleKey: `day-${nextState.dayIndex}`,
    });
    setSelectedScenario('loop-daily-recall');
    setPromptText(SCENARIOS.find((s) => s.id === 'loop-daily-recall')?.defaultPrompt ?? promptText);
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: 'sage',
      title: `Heartbeat advanced to Day ${nextState.dayIndex} (${res.plan.actions.length} new actions)`,
      detail: `Previously contacted Day ${nextState.dayIndex - 1} patients skipped; newly overdue patients queued.`,
    });
  }

  function handleDuplicateLoopTick() {
    const res = proposePlan(state, 'loop-daily-recall', {
      budgetCapCents,
      respectQuietHours,
      cycleKey: `day-${state.dayIndex}`,
    });
    setSelectedScenario('loop-daily-recall');
    onStateChange(res.state);
    setActivePlan(res.plan);
    setBanner({
      tone: res.plan.actions.length === 0 ? 'sage' : 'amber',
      title:
        res.plan.actions.length === 0
          ? `Duplicate Day ${state.dayIndex} heartbeat tick: 0 duplicate actions`
          : `Day ${state.dayIndex} heartbeat tick proposed ${res.plan.actions.length} unapplied actions`,
      detail:
        res.plan.actions.length === 0
          ? `Every eligible patient for cycle day-${state.dayIndex} was already processed idempotently.`
          : 'Apply Day 1 first, then fire a duplicate tick to verify zero double sends.',
    });
  }

  function handleMcpProbe(layer: McpLayer, tool: McpToolName, target: string) {
    const res = executeMcpCall(layer, tool, target, state);
    onStateChange(res.state);
    setMcpFeedback(
      `${res.invocation.statusCode} ${layer} -> ${tool}: ${res.invocation.summary} (${res.invocation.redactedPayload})`,
    );
  }

  const isStaleMismatch =
    activePlan !== null &&
    (activePlan.status === 'STALE' ||
      (activePlan.status === 'PROPOSED' &&
        (activePlan.baseStateVersion !== state.stateVersion ||
          activePlan.baseStateHash !== state.stateHash)));

  return (
    <div className="stack-lg">
      <section className="hero-band">
        <div className="hero-copy">
          <div className="section-eyebrow">
            Propose &rarr; Confirm &rarr; Apply &middot; Two-Layer HIPAA MCP
          </div>
          <h1 className="hero-serif">
            Review every clinical action like a diff before it touches a patient.
          </h1>
          <p className="hero-sub">
            Built around the architecture laid out in Decoda Health&apos;s July 2026{' '}
            <span className="mono">/goal</span> and <span className="mono">/loop</span> post.
            Test optimistic concurrency when a patient self-books underneath a pending plan, enforce
            HIPAA MCP layer isolation, replay apply calls safely, and separate reversible holds from
            already-sent messages.
          </p>
        </div>

        <form className="command-bar" onSubmit={handleRunCommand}>
          <div className="command-input-row">
            <span className="kbd-pill mono">Ctrl K</span>
            <input
              type="text"
              className="command-input"
              aria-label="Clinical goal or loop command"
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="/goal Re-book lapsed weight-loss patients into a nutrition consult ($10 cap)"
            />
            <button type="submit" className="btn btn-primary">
              <Play size={14} />
              <span>Propose Plan</span>
            </button>
          </div>

          <div className="command-chips">
            {SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                className={`chip-btn ${selectedScenario === sc.id ? 'active' : ''}`}
                onClick={() => selectScenarioPreset(sc.id)}
              >
                <span className="chip-mode mono">{sc.mode}</span>
                <span>{sc.shortLabel}</span>
              </button>
            ))}
          </div>

          <div className="command-controls">
            <div className="control-inline">
              <span className="control-label">Budget cap:</span>
              {[50, 500, 10000, 250000].map((cents) => (
                <button
                  key={cents}
                  type="button"
                  className={`pill-choice mono ${budgetCapCents === cents ? 'active' : ''}`}
                  onClick={() => handleBudgetChange(cents)}
                >
                  {formatMoney(cents)}
                </button>
              ))}
            </div>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={respectQuietHours}
                onChange={(e) => handleQuietHoursToggle(e.target.checked)}
              />
              <span>Enforce 9:00 AM TCPA local quiet hours</span>
            </label>
          </div>
        </form>
      </section>

      {banner && (
        <div className={`callout callout-${banner.tone}`} role="status">
          <div className="callout-title">{banner.title}</div>
          <div className="callout-body">{banner.detail}</div>
        </div>
      )}

      <div className="split-layout">
        {/* LEFT COLUMN: Proposed Plan Diff Card + Concurrency Chaos Strip */}
        <div className="stack-md">
          {activePlan && (
            <section className="card">
              <div className="card-header">
                <div>
                  <div className="plan-eyebrow-row">
                    <span className="badge badge-accent mono">{activePlan.mode}</span>
                    {activePlan.status === 'PROPOSED' && !isStaleMismatch && (
                      <span className="badge badge-amber">Needs your approval</span>
                    )}
                    {isStaleMismatch && (
                      <span className="badge badge-crimson">409 Stale Plan — Re-propose</span>
                    )}
                    {activePlan.status === 'BUDGET_BLOCKED' && (
                      <span className="badge badge-crimson">422 Budget Cap Exceeded</span>
                    )}
                    {activePlan.status === 'APPLIED' && (
                      <span className="badge badge-sage">Applied atomically</span>
                    )}
                    {activePlan.status === 'REVERTED' && (
                      <span className="badge badge-neutral">Reverted cleanly</span>
                    )}
                    {activePlan.status === 'PARTIALLY_REVERTED' && (
                      <span className="badge badge-amber">Partially reverted</span>
                    )}
                    <span className="mono muted-xs">
                      base v{activePlan.baseStateVersion} &middot; {activePlan.baseStateHash.slice(0, 12)}
                    </span>
                  </div>
                  <h2 className="card-title">{activePlan.title}</h2>
                </div>
              </div>

              <div className="card-body stack-md">
                {/* Summary Matrix matching James Oswald's July 2026 blog card */}
                <div className="plan-summary-grid">
                  <div className="summary-row">
                    <span className="summary-key">What it&apos;ll do</span>
                    <span className="summary-val">{activePlan.summaryWhat}</span>
                  </div>
                  <div className="summary-row">
                    <span className="summary-key">Who it reaches</span>
                    <span className="summary-val">
                      {activePlan.summaryWho}
                      {activePlan.quietHoursDeferredCount > 0 && (
                        <span className="badge badge-amber inline-badge">
                          <Clock size={11} />
                          {activePlan.quietHoursDeferredCount} held for 9:00 AM local
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span className="summary-key">Est. cost vs cap</span>
                    <span className="summary-val mono">
                      <strong>{formatMoney(activePlan.estimatedCostCents)}</strong> /{' '}
                      {formatMoney(activePlan.budgetCapCents)}{' '}
                      {activePlan.withinBudget ? (
                        <span className="badge badge-sage inline-badge">Within cap</span>
                      ) : (
                        <span className="badge badge-crimson inline-badge">Over cap</span>
                      )}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span className="summary-key">Reversible</span>
                    <span className="summary-val">{activePlan.reversibilitySummary}</span>
                  </div>
                </div>

                {activePlan.staleReason && (
                  <div className="callout callout-crimson">
                    <div className="callout-title">
                      <AlertTriangle size={14} /> Underlying clinic state changed after proposal
                    </div>
                    <div className="callout-body">{activePlan.staleReason}</div>
                  </div>
                )}

                {activePlan.excludedPatients.length > 0 && (
                  <div className="excluded-strip">
                    <span className="excluded-label">Guardrail exclusions:</span>
                    {activePlan.excludedPatients.map((ex, idx) => (
                      <span key={`${ex.patientCode}-${idx}`} className="badge badge-neutral">
                        {ex.patientCode}: {ex.reason}
                      </span>
                    ))}
                  </div>
                )}

                {/* Primary Approval / Concurrency / Idempotency / Undo Action Row */}
                <div className="action-bar">
                  {(activePlan.status === 'PROPOSED' ||
                    activePlan.status === 'STALE' ||
                    activePlan.status === 'BUDGET_BLOCKED') && (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleApply}
                      >
                        <CheckCircle2 size={15} />
                        <span>
                          {isStaleMismatch
                            ? 'Attempt Stale Approve (Expect 409)'
                            : activePlan.status === 'BUDGET_BLOCKED'
                              ? 'Attempt Over-Budget Approve (Expect 422)'
                              : 'Approve & Apply Diff'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`btn ${isStaleMismatch ? 'btn-accent-outline' : 'btn-secondary'}`}
                        onClick={handleRepropose}
                      >
                        <RefreshCw size={14} />
                        <span>Re-Propose on v{state.stateVersion}</span>
                      </button>
                    </>
                  )}

                  {activePlan.status === 'APPLIED' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleApply}
                      >
                        <Repeat size={14} />
                        <span>
                          Replay Apply (Idempotency Check
                          {activePlan.replayCount > 0 ? `: ${activePlan.replayCount} blocked` : ''})
                        </span>
                      </button>
                      <button type="button" className="btn btn-danger" onClick={handleUndo}>
                        <Undo2 size={14} />
                        <span>Undo / Revert Plan</span>
                      </button>
                    </>
                  )}

                  {(activePlan.status === 'REVERTED' ||
                    activePlan.status === 'PARTIALLY_REVERTED') && (
                    <button type="button" className="btn btn-primary" onClick={handleRepropose}>
                      <RefreshCw size={14} />
                      <span>Propose Fresh Plan</span>
                    </button>
                  )}

                  {selectedScenario === 'loop-daily-recall' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleDuplicateLoopTick}
                      >
                        <Repeat size={14} />
                        <span>Fire Duplicate Day {state.dayIndex} Tick</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleAdvanceLoopDay}
                      >
                        <FastForward size={14} />
                        <span>Advance Heartbeat to Day {state.dayIndex + 1}</span>
                      </button>
                    </>
                  )}
                </div>

                {activePlan.revertedSummary && (
                  <div className="callout callout-amber">
                    <div className="callout-title">Rollback &amp; Compensating Action Report</div>
                    <div className="callout-body">{activePlan.revertedSummary}</div>
                  </div>
                )}

                {/* Field-level Diff Table */}
                <div>
                  <div className="subhead-row">
                    <span className="section-eyebrow">
                      Proposed Mutations ({activePlan.actions.length})
                    </span>
                    <span className="mono muted-xs">key: {activePlan.idempotencyKey}</span>
                  </div>

                  {activePlan.actions.length === 0 ? (
                    <div className="empty-box">
                      No new actions required for this cycle. Every eligible record is already up to
                      date or guarded by idempotency keys.
                    </div>
                  ) : (
                    <div className="diff-table">
                      {activePlan.actions.map((act) => (
                        <div key={act.id} className="diff-row">
                          <div className="diff-top">
                            <div className="diff-title-group">
                              <span className="badge badge-neutral mono">{act.mcpTool}</span>
                              <strong>{act.targetLabel}</strong>
                            </div>
                            <div className="diff-meta-group">
                              <span className="mono muted-xs">{formatMoney(act.costCents)}</span>
                              <span
                                className={`badge ${
                                  act.reversibility === 'reversible'
                                    ? 'badge-sage'
                                    : act.reversibility === 'time_bounded'
                                      ? 'badge-amber'
                                      : 'badge-crimson'
                                }`}
                              >
                                {act.reversibilityNote}
                              </span>
                            </div>
                          </div>
                          <div className="diff-delta">
                            <span className="diff-before mono">{act.beforeSummary}</span>
                            <ArrowRight size={13} className="diff-arrow" />
                            <span className="diff-after mono">{act.afterSummary}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Concurrency & Clock Chaos Strip */}
          <section className="card">
            <div className="card-header">
              <div>
                <div className="section-eyebrow">Optimistic Concurrency &amp; Irreversibility Lab</div>
                <h3 className="card-title-sm">
                  Simulate live clinic events underneath the active plan
                </h3>
              </div>
            </div>
            <div className="card-body">
              <p className="muted-sm">
                Trigger a concurrent event while a plan is awaiting approval to verify{' '}
                <span className="mono">409 STALE_PLAN_PRECONDITION</span> protection, or advance the
                clinic clock past 9:00 AM PT after applying to test how Undo handles already-sent
                patient texts.
              </p>
              <div className="chaos-grid">
                <button
                  type="button"
                  className="chaos-btn"
                  onClick={() => handleMutation('PATIENT_SELF_BOOKED_SLOT')}
                >
                  <Zap size={14} />
                  <div>
                    <div className="chaos-title">Patient self-books open slot</div>
                    <div className="chaos-desc">Books target slot via /demo/self-schedule</div>
                  </div>
                </button>
                <button
                  type="button"
                  className="chaos-btn"
                  onClick={() => handleMutation('PATIENT_SMS_OPT_OUT')}
                >
                  <ShieldAlert size={14} />
                  <div>
                    <div className="chaos-title">Patient texts STOP (opt-out)</div>
                    <div className="chaos-desc">Revokes SMS consent mid-review</div>
                  </div>
                </button>
                <button
                  type="button"
                  className="chaos-btn"
                  onClick={() => handleMutation('CONCURRENT_BOTOX_CHART')}
                >
                  <AlertTriangle size={14} />
                  <div>
                    <div className="chaos-title">Injector charts 48u Botox</div>
                    <div className="chaos-desc">Depletes Lot BTX-2609A concurrently</div>
                  </div>
                </button>
                <button
                  type="button"
                  className="chaos-btn"
                  onClick={() => handleMutation('DISPATCH_QUEUED_SMS')}
                >
                  <Clock size={14} />
                  <div>
                    <div className="chaos-title">Advance clock to 9:05 AM PT</div>
                    <div className="chaos-desc">Dispatches queued SMS (becomes irreversible)</div>
                  </div>
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: Two-Layer HIPAA MCP Tester + Live Clinic System of Record */}
        <div className="stack-md">
          <section className="card">
            <div className="card-header">
              <div>
                <div className="section-eyebrow">HIPAA Boundary Architecture</div>
                <h3 className="card-title-sm">Two-Layer MCP Security Gate</h3>
              </div>
              <Lock size={16} className="muted-icon" />
            </div>
            <div className="card-body stack-sm">
              <p className="muted-sm">
                Decoda splits MCP into an external non-PHI <strong>Config MCP</strong> (safe for
                clinic owners&apos; own Claude clients) and an embedded BAA-scoped{' '}
                <strong>Clinical MCP</strong> inside the platform. Test the gate directly:
              </p>
              <div className="mcp-btn-stack">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mcp-probe-btn"
                  onClick={() =>
                    handleMcpProbe('CONFIG_MCP', 'get_catalog', 'Decoda Med Spa catalog (non-PHI)')
                  }
                >
                  <ShieldCheck size={14} className="text-sage" />
                  <span className="mono">CONFIG_MCP &rarr; get_catalog</span>
                  <span className="badge badge-sage">200 Allow</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mcp-probe-btn"
                  onClick={() =>
                    handleMcpProbe(
                      'CONFIG_MCP',
                      'read_patient_cohort',
                      'Attempted PHI read via external Config MCP',
                    )
                  }
                >
                  <ShieldAlert size={14} className="text-crimson" />
                  <span className="mono">CONFIG_MCP &rarr; read_patient_cohort</span>
                  <span className="badge badge-crimson">403 Block</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mcp-probe-btn"
                  onClick={() =>
                    handleMcpProbe(
                      'CLINICAL_MCP',
                      'read_patient_cohort',
                      'BAA-scoped read (redacted codes only)',
                    )
                  }
                >
                  <Terminal size={14} className="text-accent" />
                  <span className="mono">CLINICAL_MCP &rarr; read_patient_cohort</span>
                  <span className="badge badge-sage">200 BAA</span>
                </button>
              </div>
              {mcpFeedback && <div className="code-block mono">{mcpFeedback}</div>}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <div className="section-eyebrow">Live Clinic System of Record</div>
                <h3 className="card-title-sm">State Inspector (v{state.stateVersion})</h3>
              </div>
            </div>
            <div className="card-body stack-sm">
              <div className="segmented-toggle">
                <button
                  type="button"
                  className={`toggle-opt ${inspectorTab === 'inventory' ? 'active' : ''}`}
                  onClick={() => setInspectorTab('inventory')}
                >
                  FEFO Lots
                </button>
                <button
                  type="button"
                  className={`toggle-opt ${inspectorTab === 'slots' ? 'active' : ''}`}
                  onClick={() => setInspectorTab('slots')}
                >
                  3-Resource Slots
                </button>
                <button
                  type="button"
                  className={`toggle-opt ${inspectorTab === 'outbox' ? 'active' : ''}`}
                  onClick={() => setInspectorTab('outbox')}
                >
                  SMS &amp; POs ({state.queuedMessages.length + state.purchaseOrders.length})
                </button>
                <button
                  type="button"
                  className={`toggle-opt ${inspectorTab === 'audit' ? 'active' : ''}`}
                  onClick={() => setInspectorTab('audit')}
                >
                  Audit ({state.auditLog.length})
                </button>
              </div>

              {inspectorTab === 'inventory' && (
                <div className="inspector-list">
                  {state.inventoryLots.map((lot) => (
                    <div key={lot.lotNumber} className="inspector-row">
                      <div>
                        <div className="inspector-title">
                          {lot.productName}{' '}
                          <span className="mono muted-xs">{lot.lotNumber}</span>
                        </div>
                        <div className="muted-xs">
                          {getLocationLabel(lot.locationId)} &middot; Exp {lot.expiresOn}
                          {lot.clinicalToBotoxRatio > 1
                            ? ` · Ratio ${lot.clinicalToBotoxRatio}:1 clinical (1:1 draw/bill)`
                            : ''}
                        </div>
                      </div>
                      <span
                        className={`badge mono ${
                          lot.remainingUnits < 50 ? 'badge-crimson' : 'badge-sage'
                        }`}
                      >
                        {lot.remainingUnits}
                        {lot.unitLabel}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {inspectorTab === 'slots' && (
                <div className="inspector-list">
                  {state.slots.map((slot) => (
                    <div key={slot.id} className="inspector-row">
                      <div>
                        <div className="inspector-title">
                          {slot.dateLabel} {slot.timeLabel} &middot; {slot.serviceType}
                        </div>
                        <div className="muted-xs">
                          {slot.providerName} &middot; {slot.roomName}
                          {slot.deviceName ? ` · ${slot.deviceName}` : ''}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          slot.status === 'open'
                            ? 'badge-sage'
                            : slot.status === 'held'
                              ? 'badge-amber'
                              : slot.status === 'conflict'
                                ? 'badge-crimson'
                                : 'badge-neutral'
                        }`}
                      >
                        {slot.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {inspectorTab === 'outbox' && (
                <div className="inspector-list">
                  {state.queuedMessages.length === 0 &&
                    state.purchaseOrders.length === 0 &&
                    state.gfeRequests.length === 0 && (
                      <div className="empty-box">
                        No queued messages, draft POs, or GFE requests yet. Approve a plan to populate
                        the outbox.
                      </div>
                    )}
                  {state.queuedMessages.map((msg) => (
                    <div key={msg.id} className="inspector-row">
                      <div>
                        <div className="inspector-title">
                          SMS &rarr; {msg.patientCode}{' '}
                          <span className="mono muted-xs">{msg.scheduledForLocal}</span>
                        </div>
                        <div className="muted-xs">{msg.bodyPreview}</div>
                      </div>
                      <span
                        className={`badge ${
                          msg.status === 'sent'
                            ? 'badge-crimson'
                            : msg.status === 'cancelled'
                              ? 'badge-neutral'
                              : 'badge-amber'
                        }`}
                      >
                        {msg.status === 'queued_quiet_hours' ? 'held (quiet hrs)' : msg.status}
                      </span>
                    </div>
                  ))}
                  {state.purchaseOrders.map((po) => (
                    <div key={po.id} className="inspector-row">
                      <div>
                        <div className="inspector-title">
                          PO {po.vendor} &middot; {po.vials} vials ({po.unitsTotal}u)
                        </div>
                        <div className="muted-xs mono">{formatMoney(po.estimatedCostCents)}</div>
                      </div>
                      <span
                        className={`badge ${po.status === 'draft' ? 'badge-sage' : 'badge-neutral'}`}
                      >
                        {po.status}
                      </span>
                    </div>
                  ))}
                  {state.gfeRequests.map((gfe) => (
                    <div key={gfe.id} className="inspector-row">
                      <div>
                        <div className="inspector-title">
                          {gfe.partner} GFE &middot; {gfe.patientId}
                        </div>
                        <div className="muted-xs mono">{formatMoney(gfe.feeCents)}</div>
                      </div>
                      <span
                        className={`badge ${
                          gfe.status === 'requested' ? 'badge-sage' : 'badge-neutral'
                        }`}
                      >
                        {gfe.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {inspectorTab === 'audit' && (
                <div className="audit-feed">
                  {[...state.auditLog].reverse().slice(0, 14).map((entry) => (
                    <div key={entry.id} className="audit-item">
                      <div className="audit-top">
                        <span
                          className={`badge mono ${
                            entry.kind === 'APPLY'
                              ? 'badge-sage'
                              : entry.kind === 'STALE_REJECT' ||
                                  entry.kind === 'MCP_BLOCK' ||
                                  entry.kind === 'BUDGET_BLOCK'
                                ? 'badge-crimson'
                                : entry.kind === 'UNDO' || entry.kind === 'IDEMPOTENT_NOOP'
                                  ? 'badge-amber'
                                  : 'badge-neutral'
                          }`}
                        >
                          {entry.kind}
                        </span>
                        <span className="mono muted-xs">
                          v{entry.stateVersionBefore} &rarr; v{entry.stateVersionAfter}
                        </span>
                      </div>
                      <div className="audit-summary">{entry.summary}</div>
                      <div className="muted-xs">{entry.details}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
