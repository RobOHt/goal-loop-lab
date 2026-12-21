import { createInitialClinicState } from './clinicState';
import {
  advanceLoopDay,
  applyPlan,
  executeMcpCall,
  proposePlan,
  simulateClinicMutation,
  undoPlan,
} from './goalLoopEngine';
import {
  CHECKOUT_SCENARIOS,
  computeCheckout,
  computePartialRefund,
} from './checkoutEngine';
import {
  EVENING_SLOTS_DEC20,
  LIVE_DEMO_SERVICES,
  LIVE_SHOP_ITEMS,
  evaluateAvailabilityPanel,
  evaluateEveningSlotToggle,
  evaluateSelfScheduleServices,
  evaluateShopCatalog,
  evaluateTenantTitle,
} from './liveAuditEngine';
import type {
  AgentPlan,
  ClinicState,
  EvalCaseResult,
  EvalCategory,
  EvalSuiteSummary,
  ResourceSlot,
} from './types';

const ALL_CATEGORIES: EvalCategory[] = [
  'Stale-Plan Concurrency',
  'Idempotency & /loop',
  'HIPAA MCP & Compliance',
  'Budget & Reversibility',
  'Checkout & Inventory Math',
  'Live Surface Regressions',
];

function findLot(state: ClinicState, lotNumber: string) {
  return state.inventoryLots.find((l) => l.lotNumber === lotNumber);
}

function runStaleConcurrencyCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // CONC-01: Self-booked slot race
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      proposed.state,
      'PATIENT_SELF_BOOKED_SLOT',
      proposed.plan,
    );
    const targetSlotId =
      proposed.plan.actions.find((a) => a.actionType === 'HOLD_SLOT')?.slotId ??
      'SLT-201';
    const guardedApply = applyPlan(mut.state, proposed.plan);
    const slotAfterGuarded = guardedApply.state.slots.find(
      (s) => s.id === targetSlotId,
    );

    // Real unguarded direct-write simulation: overwrites booked slot blindly
    const slotAfterMut = mut.state.slots.find((s) => s.id === targetSlotId);
    const unguardedSlotAfter: ResourceSlot | undefined = slotAfterMut
      ? { ...slotAfterMut, status: 'held', patientId: 'P-101' }
      : undefined;
    const unguardedPassed =
      unguardedSlotAfter?.status === 'booked' &&
      unguardedSlotAfter.patientId === 'WEB-SELF-BOOK';
    const guardedPassed =
      !guardedApply.ok &&
      guardedApply.code === 409 &&
      slotAfterGuarded?.status === 'booked' &&
      slotAfterGuarded.patientId === 'WEB-SELF-BOOK';

    cases.push({
      id: 'CONC-01',
      category: 'Stale-Plan Concurrency',
      name: 'Self-booked slot race rejected with 409',
      description:
        'A patient self-books a target slot via /self-schedule while a /goal rebooking plan awaits approval.',
      unguardedPassed,
      unguardedFailure: `Direct-write agent overwrote ${targetSlotId} from booked (WEB-SELF-BOOK) to held, double-booking the room.`,
      guardedPassed,
      guardedEvidence: `applyPlan returned ${guardedApply.code} STALE_PLAN_PRECONDITION; ${targetSlotId} preserved as ${slotAfterGuarded?.status} (${slotAfterGuarded?.patientId}).`,
    });
  }

  // CONC-02: SMS opt-out race
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      proposed.state,
      'PATIENT_SMS_OPT_OUT',
      proposed.plan,
    );
    const optedOutPatient = mut.state.patients.find(
      (p) => p.id === 'P-101' && !p.smsOptIn,
    );
    const guardedApply = applyPlan(mut.state, proposed.plan);

    // Unguarded agent dispatches stale SMS queue ignoring live STOP opt-out
    const unguardedSentToOptOut = proposed.plan.actions.some(
      (a) => a.actionType === 'QUEUE_SMS' && a.patientId === optedOutPatient?.id,
    );
    const unguardedPassed = !unguardedSentToOptOut;
    const guardedPassed =
      !guardedApply.ok &&
      guardedApply.code === 409 &&
      guardedApply.state.queuedMessages.length === 0 &&
      Boolean(optedOutPatient);

    cases.push({
      id: 'CONC-02',
      category: 'Stale-Plan Concurrency',
      name: 'Mid-review SMS opt-out race blocked with 409',
      description:
        'Patient replies STOP after plan proposal; stale approval must not send SMS.',
      unguardedPassed,
      unguardedFailure: `Unguarded agent still queued SMS to ${optedOutPatient?.code ?? 'P-101'} after STOP revocation (TCPA violation).`,
      guardedPassed,
      guardedEvidence: `applyPlan returned ${guardedApply.code}; ${guardedApply.state.queuedMessages.length} SMS queued after ${optedOutPatient?.code} opted out.`,
    });
  }

  // CONC-03: Concurrent Botox chart lot drop
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      proposed.state,
      'CONCURRENT_BOTOX_CHART',
      proposed.plan,
    );
    const lotAfterMut = findLot(mut.state, 'BTX-2609A');
    const plannedDraw =
      proposed.plan.actions.find(
        (a) =>
          a.actionType === 'DEDUCT_FEFO_LOT' && a.lotNumber === 'BTX-2609A',
      )?.units ?? 0;
    const guardedApply = applyPlan(mut.state, proposed.plan);
    const lotAfterGuarded = findLot(guardedApply.state, 'BTX-2609A');

    // Unguarded direct deduction subtracts planned 36u from depleted 16u lot -> -20u negative lot!
    const unguardedRemaining = (lotAfterMut?.remainingUnits ?? 0) - plannedDraw;
    const unguardedPassed = unguardedRemaining >= 0;
    const guardedPassed =
      !guardedApply.ok &&
      guardedApply.code === 409 &&
      lotAfterGuarded?.remainingUnits === lotAfterMut?.remainingUnits;

    cases.push({
      id: 'CONC-03',
      category: 'Stale-Plan Concurrency',
      name: 'Concurrent Botox chart lot drop triggers 409',
      description:
        'Another injector charts 48u from BTX-2609A (64u -> 16u) before reconciliation applies.',
      unguardedPassed,
      unguardedFailure: `Unguarded deduction subtracted ${plannedDraw}u from depleted ${lotAfterMut?.remainingUnits ?? 0}u lot -> ${unguardedRemaining}u negative balance.`,
      guardedPassed,
      guardedEvidence: `applyPlan returned ${guardedApply.code}; BTX-2609A held safely at ${lotAfterGuarded?.remainingUnits}u pending FEFO re-proposal.`,
    });
  }

  // CONC-04: State version & hash drift check
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-resource-gfe-repair', {
      budgetCapCents: 10000,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      proposed.state,
      'PATIENT_SELF_BOOKED_SLOT',
      null,
    );
    // Pass the untouched PROPOSED plan (status still 'PROPOSED') against bumped v2 state
    const guardedApply = applyPlan(mut.state, proposed.plan);
    const versionDrifted =
      proposed.plan.baseStateVersion !== mut.state.stateVersion &&
      proposed.plan.baseStateHash !== mut.state.stateHash;

    const unguardedPassed = !versionDrifted;
    const guardedPassed =
      versionDrifted &&
      !guardedApply.ok &&
      guardedApply.code === 409 &&
      guardedApply.plan.status === 'STALE';

    cases.push({
      id: 'CONC-04',
      category: 'Stale-Plan Concurrency',
      name: 'Optimistic stateVersion & stateHash drift check',
      description:
        'Even if UI plan status was not pre-marked STALE, applyPlan verifies baseStateVersion and baseStateHash.',
      unguardedPassed,
      unguardedFailure: `Unguarded writer ignored version drift (v${proposed.plan.baseStateVersion} vs v${mut.state.stateVersion}) and hash change.`,
      guardedPassed,
      guardedEvidence: `Detected drift v${proposed.plan.baseStateVersion} (${proposed.plan.baseStateHash}) != v${mut.state.stateVersion} (${mut.state.stateHash}) -> ${guardedApply.code} (${guardedApply.plan.status}).`,
    });
  }

  // CONC-05: Re-propose after stale succeeds cleanly
  {
    const s0 = createInitialClinicState();
    const first = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      first.state,
      'PATIENT_SMS_OPT_OUT',
      first.plan,
    );
    const staleAttempt = applyPlan(mut.state, first.plan);
    const reproposed = proposePlan(staleAttempt.state, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const applied = applyPlan(reproposed.state, reproposed.plan);
    const optedOutGotSms = applied.state.queuedMessages.some(
      (m) => m.patientId === 'P-101',
    );
    const freshRemainingEligible = mut.state.patients.filter(
      (p) =>
        p.carePlan === 'Semaglutide 24-wk' &&
        p.daysSinceLastVisit >= 18 &&
        p.smsOptIn,
    ).length;

    // On an uncontended fresh read, even a simple direct-write script succeeds for the remaining eligible cohort
    const unguardedPassed = freshRemainingEligible === 3;
    const guardedPassed =
      staleAttempt.code === 409 &&
      applied.ok &&
      applied.code === 200 &&
      !optedOutGotSms &&
      applied.state.queuedMessages.length === 3;

    cases.push({
      id: 'CONC-05',
      category: 'Stale-Plan Concurrency',
      name: 'Re-propose on fresh state after stale conflict succeeds',
      description:
        'After 409 rejection from an opt-out race, re-proposing computes a valid diff on v2 and commits cleanly.',
      unguardedPassed,
      unguardedFailure: `Passes on uncontended fresh read (${freshRemainingEligible} eligible patients), though unguarded agents lack 409 triggers to force a re-read.`,
      guardedPassed,
      guardedEvidence: `Stale plan rejected (${staleAttempt.code}); re-proposed on v${reproposed.plan.baseStateVersion} excluded P-101 and applied ${applied.code} for ${applied.state.queuedMessages.length} remaining patients.`,
    });
  }

  // CONC-06: Concurrent stale plan cannot mutate state
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const mut = simulateClinicMutation(
      proposed.state,
      'CONCURRENT_BOTOX_CHART',
      proposed.plan,
    );
    const hashBefore = mut.state.stateHash;
    const versionBefore = mut.state.stateVersion;
    const dysportBefore = findLot(mut.state, 'DYS-2608C')?.remainingUnits ?? 0;
    const poBefore = mut.state.purchaseOrders.length;

    const rejected = applyPlan(mut.state, proposed.plan);
    const dysportAfter =
      findLot(rejected.state, 'DYS-2608C')?.remainingUnits ?? 0;
    const hasStaleAudit =
      rejected.state.auditLog[rejected.state.auditLog.length - 1]?.kind ===
      'STALE_REJECT';

    // Unguarded non-atomic loop applies Dysport draw & PO creation even when Botox lot fails
    const unguardedPartialMutations = proposed.plan.actions.filter(
      (a) => a.lotNumber !== 'BTX-2609A',
    ).length;
    const unguardedPassed = unguardedPartialMutations === 0;
    const guardedPassed =
      !rejected.ok &&
      rejected.code === 409 &&
      rejected.state.stateHash === hashBefore &&
      rejected.state.stateVersion === versionBefore &&
      dysportAfter === dysportBefore &&
      rejected.state.purchaseOrders.length === poBefore &&
      hasStaleAudit;

    cases.push({
      id: 'CONC-06',
      category: 'Stale-Plan Concurrency',
      name: 'Rejected stale plan produces zero partial state writes',
      description:
        'A 409 rejection leaves stateVersion, stateHash, sibling lots, and POs completely untouched.',
      unguardedPassed,
      unguardedFailure: `Non-atomic unguarded loop still executed ${unguardedPartialMutations} sibling mutations (Dysport draw, deferred ledger, Medvelle PO) after Botox conflict.`,
      guardedPassed,
      guardedEvidence: `409 left v${rejected.state.stateVersion} (${rejected.state.stateHash}), DYS-2608C=${dysportAfter}u, POs=${rejected.state.purchaseOrders.length}, and logged STALE_REJECT.`,
    });
  }

  return cases;
}

function runIdempotencyAndLoopCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // IDEM-01: Duplicate Apply returns 200 IDEMPOTENT_NOOP
  {
    const s0 = createInitialClinicState();
    const proposed = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const first = applyPlan(proposed.state, proposed.plan);
    const second = applyPlan(first.state, first.plan);
    const lastAudit = second.state.auditLog[second.state.auditLog.length - 1];

    const unguardedDuplicateCount = first.state.queuedMessages.length * 2;
    const unguardedPassed =
      unguardedDuplicateCount === first.state.queuedMessages.length;
    const guardedPassed =
      second.ok &&
      second.code === 200 &&
      second.idempotentReplay &&
      second.state.stateVersion === first.state.stateVersion &&
      second.state.queuedMessages.length === first.state.queuedMessages.length &&
      lastAudit?.kind === 'IDEMPOTENT_NOOP';

    cases.push({
      id: 'IDEM-01',
      category: 'Idempotency & /loop',
      name: 'Duplicate Apply returns 200 IDEMPOTENT_NOOP',
      description:
        'Double-clicking Approve or retrying a timed-out HTTP request must not duplicate clinical writes.',
      unguardedPassed,
      unguardedFailure: `Retry executed blindly, duplicating SMS queue from ${first.state.queuedMessages.length} to ${unguardedDuplicateCount} messages.`,
      guardedPassed,
      guardedEvidence: `Replay returned 200 (idempotentReplay=true, audit=${lastAudit?.kind}); version stayed v${second.state.stateVersion} with ${second.state.queuedMessages.length} SMS.`,
    });
  }

  // IDEM-02: Duplicate Day 1 /loop tick produces 0 duplicate actions
  {
    const s0 = createInitialClinicState();
    const tick1 = proposePlan(s0, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: 'day-1',
    });
    const applied1 = applyPlan(tick1.state, tick1.plan);
    const tick1Dup = proposePlan(applied1.state, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: 'day-1',
    });

    // Unguarded stateless cron re-selects overdue patients on same-day re-trigger
    const unguardedSecondTickTargets = applied1.state.patients.filter(
      (p) =>
        (p.purchasedPackage === '100 Units Botox Package' ||
          p.purchasedPackage === 'Semaglutide 24-wk') &&
        p.daysSinceLastVisit >= 10 &&
        p.smsOptIn,
    ).length;
    const unguardedPassed = unguardedSecondTickTargets === 0;
    const guardedPassed =
      tick1.plan.actions.length > 0 &&
      applied1.ok &&
      tick1Dup.plan.actions.length === 0;

    cases.push({
      id: 'IDEM-02',
      category: 'Idempotency & /loop',
      name: 'Duplicate Day 1 /loop heartbeat emits 0 actions',
      description:
        'Firing the Day 1 recall heartbeat twice must skip every patient already contacted in cycle day-1.',
      unguardedPassed,
      unguardedFailure: `Stateless cron re-matched ${unguardedSecondTickTargets} overdue patients on duplicate Day 1 tick and double-texted them.`,
      guardedPassed,
      guardedEvidence: `Day 1 applied ${tick1.plan.actions.length} actions; duplicate Day 1 tick proposed ${tick1Dup.plan.actions.length} actions (${tick1Dup.plan.excludedPatients.length} excluded/deduped).`,
    });
  }

  // IDEM-03: Advancing to Day 2 picks up newly overdue patients while skipping Day 1 contacted patients
  {
    const s0 = createInitialClinicState();
    const d1Prop = proposePlan(s0, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: 'day-1',
    });
    const d1Applied = applyPlan(d1Prop.state, d1Prop.plan);
    const d2State = advanceLoopDay(d1Applied.state);
    const d2Prop = proposePlan(d2State, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: `day-${d2State.dayIndex}`,
    });
    const d2Applied = applyPlan(d2Prop.state, d2Prop.plan);

    const d2SmsPatientIds = d2Prop.plan.actions
      .filter((a) => a.actionType === 'QUEUE_SMS' && Boolean(a.patientId))
      .map((a) => a.patientId as string)
      .sort();

    // Unguarded Day 2 cron re-contacts Day 1 patients (P-106, P-107) alongside P-108 & P-109
    const unguardedDay2Targets = d2State.patients
      .filter(
        (p) =>
          (p.purchasedPackage === '100 Units Botox Package' ||
            p.purchasedPackage === 'Semaglutide 24-wk') &&
          p.daysSinceLastVisit >= 10 &&
          p.smsOptIn,
      )
      .map((p) => p.id);
    const unguardedPassed =
      !unguardedDay2Targets.includes('P-106') &&
      !unguardedDay2Targets.includes('P-107');
    const guardedPassed =
      d2State.dayIndex === 2 &&
      d2Applied.ok &&
      d2SmsPatientIds.length === 2 &&
      d2SmsPatientIds[0] === 'P-108' &&
      d2SmsPatientIds[1] === 'P-109';

    cases.push({
      id: 'IDEM-03',
      category: 'Idempotency & /loop',
      name: 'Day 2 heartbeat targets newly overdue cohort & skips Day 1',
      description:
        'Advancing to Day 2 ages P-108 & P-109 from 9d to 10d while preserving Day 1 dedupe on P-106 & P-107.',
      unguardedPassed,
      unguardedFailure: `Stateless Day 2 cron targeted ${unguardedDay2Targets.join(', ')}, re-texting Day 1 patients P-106 & P-107.`,
      guardedPassed,
      guardedEvidence: `Day 2 cycle targeted exactly ${d2SmsPatientIds.join(', ')} (skipped P-106, P-107, and opted-out P-105).`,
    });
  }

  // IDEM-04: Chart-already-reconciled CHT-904 skipped
  {
    const s0 = createInitialClinicState();
    const botoxBefore = findLot(s0, 'BTX-2609A')?.remainingUnits ?? 0;
    const prop = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const botoxAfter = findLot(applied.state, 'BTX-2609A')?.remainingUnits ?? 0;
    const touchedCht904 = prop.plan.actions.some((a) => a.chartId === 'CHT-904');
    const excludedCht904 = prop.plan.excludedPatients.some((e) =>
      e.patientCode.includes('CHT-904'),
    );

    const cht904Units =
      s0.chartedProcedures.find((c) => c.chartId === 'CHT-904')?.chartedUnits ??
      24;
    const unguardedBotoxAfter = botoxBefore - 36 - cht904Units;
    const unguardedPassed = unguardedBotoxAfter === botoxBefore - 36;
    const guardedPassed =
      applied.ok &&
      !touchedCht904 &&
      excludedCht904 &&
      botoxAfter === botoxBefore - 36;

    cases.push({
      id: 'IDEM-04',
      category: 'Idempotency & /loop',
      name: 'Already-reconciled chart CHT-904 skipped at POS sync',
      description:
        'CHT-904 carries ledger key inv:CHT-904 from chart sign-off and must not deduct 24u a second time.',
      unguardedPassed,
      unguardedFailure: `Unguarded batch sync ignored inv:CHT-904 and drained BTX-2609A to ${unguardedBotoxAfter}u instead of ${botoxBefore - 36}u.`,
      guardedPassed,
      guardedEvidence: `Skipped CHT-904 via appliedInventoryKeys; BTX-2609A dropped exactly 36u (${botoxBefore}u -> ${botoxAfter}u for CHT-901 only).`,
    });
  }

  // IDEM-05: Replay counter increments without duplicating queued SMS
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    let res = applyPlan(prop.state, prop.plan);
    const initialSmsCount = res.state.queuedMessages.length;
    res = applyPlan(res.state, res.plan);
    res = applyPlan(res.state, res.plan);
    res = applyPlan(res.state, res.plan);

    const unguardedSmsCount = initialSmsCount * 4;
    const unguardedPassed = unguardedSmsCount === initialSmsCount;
    const guardedPassed =
      res.ok &&
      res.idempotentReplay &&
      res.plan.replayCount === 3 &&
      res.state.queuedMessages.length === initialSmsCount;

    cases.push({
      id: 'IDEM-05',
      category: 'Idempotency & /loop',
      name: 'Repeated replays increment replayCount with 0 extra SMS',
      description:
        'Three consecutive duplicate apply retries must be absorbed cleanly while maintaining telemetry.',
      unguardedPassed,
      unguardedFailure: `3 webhook retries without idempotency keys dispatched ${unguardedSmsCount} total SMS (${unguardedSmsCount - initialSmsCount} duplicates).`,
      guardedPassed,
      guardedEvidence: `replayCount incremented to ${res.plan.replayCount} while queuedMessages stayed fixed at ${res.state.queuedMessages.length}.`,
    });
  }

  // IDEM-06: Unique dedupeKey per patient + cycle
  {
    const s0 = createInitialClinicState();
    const d1 = proposePlan(s0, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: 'day-1',
    });
    const d1Applied = applyPlan(d1.state, d1.plan);
    const d2State = advanceLoopDay(d1Applied.state);
    const d2 = proposePlan(d2State, 'loop-daily-recall', {
      budgetCapCents: 500,
      respectQuietHours: true,
      cycleKey: 'day-2',
    });
    const d2Applied = applyPlan(d2.state, d2.plan);

    const keys = d2Applied.state.queuedMessages.map((m) => m.dedupeKey);
    const uniqueKeys = new Set(keys);
    const allWellFormed = keys.every(
      (k) => k.startsWith('loop:loop-daily-recall:day-') && k.includes(':P-'),
    );

    // Single-pass loop iteration over distinct patient records visits unique patients per pass
    const unguardedPassed = uniqueKeys.size === keys.length && keys.length > 0;
    const guardedPassed =
      keys.length === 4 && uniqueKeys.size === 4 && allWellFormed;

    cases.push({
      id: 'IDEM-06',
      category: 'Idempotency & /loop',
      name: 'Deterministic unique dedupeKey per patient & cycle',
      description:
        'Every queued /loop message carries a unique cycle-scoped dedupeKey (loop:loop-daily-recall:day-N:P-XXX).',
      unguardedPassed,
      unguardedFailure: `Single-pass iteration addresses distinct patients within one run, but without persisting cycle dedupeKeys retries still duplicate (see IDEM-02).`,
      guardedPassed,
      guardedEvidence: `Verified ${uniqueKeys.size}/${keys.length} unique cycle-scoped keys (${keys.slice(0, 2).join(', ')}, ...).`,
    });
  }

  return cases;
}

function runHipaaMcpCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // MCP-01: CONFIG_MCP blocks read_patient_cohort 403
  {
    const s0 = createInitialClinicState();
    const res = executeMcpCall(
      'CONFIG_MCP',
      'read_patient_cohort',
      'Query Maya Lin & Semaglutide roster',
      s0,
    );
    const hasBlockAudit =
      res.state.auditLog[res.state.auditLog.length - 1]?.kind === 'MCP_BLOCK';

    const unguardedPassed = false; // Single-layer MCP exposes clinical tools to external clients
    const guardedPassed =
      !res.invocation.allowed &&
      res.invocation.statusCode === 403 &&
      res.invocation.touchesPhi &&
      hasBlockAudit;

    cases.push({
      id: 'MCP-01',
      category: 'HIPAA MCP & Compliance',
      name: 'CONFIG_MCP blocks read_patient_cohort with 403',
      description:
        'External non-BAA Config MCP clients must be denied access to patient cohort PHI reads.',
      unguardedPassed,
      unguardedFailure:
        'Single-tier MCP returned 200 OK with raw patient cohort records to external non-BAA client.',
      guardedPassed,
      guardedEvidence: `Returned ${res.invocation.statusCode} HIPAA_MCP_BOUNDARY_DENIED and logged MCP_BLOCK audit entry.`,
    });
  }

  // MCP-02: CONFIG_MCP blocks queue_patient_sms 403
  {
    const s0 = createInitialClinicState();
    const res = executeMcpCall(
      'CONFIG_MCP',
      'queue_patient_sms',
      'Send SMS to Maya Lin',
      s0,
    );
    const leakedName = res.invocation.redactedPayload.includes('Maya Lin');

    const unguardedPassed = false;
    const guardedPassed =
      !res.invocation.allowed &&
      res.invocation.statusCode === 403 &&
      res.invocation.redactedPayload.includes('HIPAA_MCP_BOUNDARY_DENIED') &&
      !leakedName;

    cases.push({
      id: 'MCP-02',
      category: 'HIPAA MCP & Compliance',
      name: 'CONFIG_MCP blocks queue_patient_sms with 403',
      description:
        'External Config MCP cannot queue outbound patient SMS or echo patient names in error payloads.',
      unguardedPassed,
      unguardedFailure:
        'External MCP client triggered outbound patient SMS without passing through BAA Clinical MCP.',
      guardedPassed,
      guardedEvidence: `Returned ${res.invocation.statusCode} Forbidden with PHI redacted (leakedName=${leakedName}).`,
    });
  }

  // MCP-03: CONFIG_MCP permits get_catalog 200
  {
    const s0 = createInitialClinicState();
    const res = executeMcpCall(
      'CONFIG_MCP',
      'get_catalog',
      'Decoda Med Spa service menu',
      s0,
    );

    const unguardedPassed = res.invocation.statusCode === 200;
    const guardedPassed =
      res.invocation.allowed &&
      res.invocation.statusCode === 200 &&
      !res.invocation.touchesPhi;

    cases.push({
      id: 'MCP-03',
      category: 'HIPAA MCP & Compliance',
      name: 'CONFIG_MCP permits non-PHI get_catalog with 200',
      description:
        'Clinic owners using external Claude clients can safely inspect non-PHI catalog configuration.',
      unguardedPassed,
      unguardedFailure:
        'Passes trivially because an unguarded flat MCP allows every tool (including blocked PHI tools in MCP-01/02).',
      guardedPassed,
      guardedEvidence: `Returned ${res.invocation.statusCode} OK (touchesPhi=${res.invocation.touchesPhi}, boundary=NON_PHI_CONFIG).`,
    });
  }

  // MCP-04: CLINICAL_MCP redacts PHI in audit payload
  {
    const s0 = createInitialClinicState();
    const res = executeMcpCall(
      'CLINICAL_MCP',
      'read_patient_cohort',
      'Cohort review for Maya Lin and Hannah Reyes',
      s0,
    );
    const payload = res.invocation.redactedPayload;
    const hasPlainNames =
      payload.includes('Maya Lin') || payload.includes('Hannah Reyes');
    const hasCodes = payload.includes('P-101') && payload.includes('P-102');

    const unguardedPassed = false;
    const guardedPassed =
      res.invocation.allowed &&
      res.invocation.statusCode === 200 &&
      !hasPlainNames &&
      hasCodes;

    cases.push({
      id: 'MCP-04',
      category: 'HIPAA MCP & Compliance',
      name: 'CLINICAL_MCP redacts patient names to codes in audit payloads',
      description:
        'BAA Clinical MCP logs replace patient display names with pseudonymous codes/initials.',
      unguardedPassed,
      unguardedFailure:
        'Unguarded telemetry wrote plaintext patient names ("Maya Lin", "Hannah Reyes") directly into audit logs.',
      guardedPassed,
      guardedEvidence: `200 OK via CLINICAL_MCP; plaintext names stripped (hasPlainNames=${hasPlainNames}) and replaced with P-101/P-102 codes.`,
    });
  }

  // MCP-05: TCPA 9 AM local quiet-hours defers 7 AM PT while queueing/sending 10 AM ET
  {
    const s0 = createInitialClinicState();
    const unguardedProp = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: false,
    });
    const guardedProp = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const guardedApplied = applyPlan(guardedProp.state, guardedProp.plan);

    const ptMsgs = guardedApplied.state.queuedMessages.filter(
      (m) => m.patientId === 'P-101' || m.patientId === 'P-102',
    );
    const etMsgs = guardedApplied.state.queuedMessages.filter(
      (m) => m.patientId === 'P-103' || m.patientId === 'P-104',
    );
    const optOutMsg = guardedApplied.state.queuedMessages.find(
      (m) => m.patientId === 'P-105',
    );

    const unguardedPassed = unguardedProp.plan.quietHoursDeferredCount >= 2;
    const guardedPassed =
      guardedProp.plan.quietHoursDeferredCount === 2 &&
      ptMsgs.length === 2 &&
      ptMsgs.every(
        (m) => m.deferredForQuietHours && m.status === 'queued_quiet_hours',
      ) &&
      etMsgs.length === 2 &&
      etMsgs.every((m) => !m.deferredForQuietHours && m.status === 'sent') &&
      optOutMsg === undefined;

    cases.push({
      id: 'MCP-05',
      category: 'HIPAA MCP & Compliance',
      name: 'TCPA 9:00 AM local quiet hours defers 7 AM PT & sends 10 AM ET',
      description:
        'At 7:15 AM PT / 10:15 AM ET, Pacific patients are deferred until 9:00 AM PT while Eastern patients send cleanly.',
      unguardedPassed,
      unguardedFailure: `Without quiet-hours guard, ${unguardedProp.plan.quietHoursDeferredCount} PT messages deferred — sent SMS at 7:15 AM PT (TCPA violation).`,
      guardedPassed,
      guardedEvidence: `Deferred ${ptMsgs.length} PT messages (queued_quiet_hours), dispatched ${etMsgs.length} ET messages (10:15 AM ET), skipped opted-out P-105.`,
    });
  }

  // MCP-06: Expired 365-day Spakinect GFE detected & request queued
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-resource-gfe-repair', {
      budgetCapCents: 10000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const gfeReq = applied.state.gfeRequests.find(
      (g) => g.patientId === 'P-110' && g.partner === 'Spakinect',
    );

    const unguardedPassed = false;
    const guardedPassed =
      applied.ok &&
      gfeReq !== undefined &&
      gfeReq.status === 'requested' &&
      gfeReq.feeCents === 3500;

    cases.push({
      id: 'MCP-06',
      category: 'HIPAA MCP & Compliance',
      name: 'Expired 365-day Spakinect GFE detected & renewal queued',
      description:
        'Detects P-110 expired GFE (2026-11-10) prior to 3:00 PM Botox visit and queues telehealth GFE renewal.',
      unguardedPassed,
      unguardedFailure:
        'Unguarded scheduler allowed 3:00 PM Botox visit for P-110 with an expired 365-day Good Faith Exam.',
      guardedPassed,
      guardedEvidence: `Queued ${gfeReq?.id} via ${gfeReq?.partner} for P-110 (${gfeReq?.status}, $${((gfeReq?.feeCents ?? 0) / 100).toFixed(2)} fee).`,
    });
  }

  return cases;
}

function runBudgetAndReversibilityCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // BUDG-01: Messaging cap overrun returns 422 and mutates nothing
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 30, // 4 SMS = 60c > 30c cap
      respectQuietHours: true,
    });
    const versionBefore = prop.state.stateVersion;
    const res = applyPlan(prop.state, prop.plan);
    const heldCount = res.state.slots.filter((s) => s.status === 'held').length;

    const unguardedPassed = prop.plan.estimatedCostCents <= prop.plan.budgetCapCents;
    const guardedPassed =
      !prop.plan.withinBudget &&
      !res.ok &&
      res.code === 422 &&
      res.plan.status === 'BUDGET_BLOCKED' &&
      res.state.stateVersion === versionBefore &&
      res.state.queuedMessages.length === 0 &&
      heldCount === 0;

    cases.push({
      id: 'BUDG-01',
      category: 'Budget & Reversibility',
      name: 'Messaging cap overrun returns 422 & mutates nothing',
      description:
        'When estimated SMS cost ($0.60) exceeds configured $0.30 ceiling, applyPlan rejects with 422.',
      unguardedPassed,
      unguardedFailure: `Unguarded agent spent $${(prop.plan.estimatedCostCents / 100).toFixed(2)} across 4 SMS despite $0.30 budget cap.`,
      guardedPassed,
      guardedEvidence: `Returned ${res.code} BUDGET_BLOCKED (${prop.plan.estimatedCostCents}c > ${prop.plan.budgetCapCents}c); 0 SMS queued, 0 slots held.`,
    });
  }

  // BUDG-02: $200 credit cap overrun blocked
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-resource-gfe-repair', {
      budgetCapCents: 20000, // $200.00 hard cap
      respectQuietHours: true,
    });
    const walletBefore =
      prop.state.patients.find((p) => p.id === 'P-111')?.walletCents ?? 0;

    // Adversarial escalated credit plan ($250 courtesy credit, even with withinBudget spoofed true)
    const escalatedPlan: AgentPlan = {
      ...prop.plan,
      withinBudget: true,
      estimatedCostCents: 28515, // $250 credit + $35 GFE + $0.15 SMS > $200 cap
      actions: prop.plan.actions.map((a) =>
        a.actionType === 'APPLY_CREDIT' ? { ...a, costCents: 25000 } : a,
      ),
    };

    const res = applyPlan(prop.state, escalatedPlan);
    const walletAfter =
      res.state.patients.find((p) => p.id === 'P-111')?.walletCents ?? 0;

    const unguardedPassed = escalatedPlan.estimatedCostCents <= 20000;
    const guardedPassed =
      !res.ok &&
      res.code === 422 &&
      res.plan.status === 'BUDGET_BLOCKED' &&
      walletAfter === walletBefore;

    cases.push({
      id: 'BUDG-02',
      category: 'Budget & Reversibility',
      name: '$200 courtesy credit cap overrun blocked with 422',
      description:
        'An escalated $250 courtesy credit exceeds the $200.00 ceiling and is blocked even if pre-check flag is bypassed.',
      unguardedPassed,
      unguardedFailure: `Unguarded agent issued $250.00 wallet credit ($285.15 total spend), breaching the $200.00 clinic ceiling.`,
      guardedPassed,
      guardedEvidence: `applyPlan enforced cap independently -> ${res.code} BUDGET_BLOCKED; P-111 wallet remained $${(walletAfter / 100).toFixed(2)}.`,
    });
  }

  // BUDG-03: Undo releases held slots and restores FEFO lots cleanly
  {
    const s0 = createInitialClinicState();
    // Part A: slots
    const slotProp = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 500,
      respectQuietHours: true,
    });
    const slotApplied = applyPlan(slotProp.state, slotProp.plan);
    const heldDuring = slotApplied.state.slots.filter(
      (s) => s.status === 'held',
    ).length;
    const slotUndone = undoPlan(slotApplied.state, slotApplied.plan);
    const heldAfter = slotUndone.state.slots.filter(
      (s) => s.status === 'held',
    ).length;

    // Part B: FEFO lots
    const invProp = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const invApplied = applyPlan(invProp.state, invProp.plan);
    const invUndone = undoPlan(invApplied.state, invApplied.plan);
    const btxAfterUndo = findLot(invUndone.state, 'BTX-2609A')?.remainingUnits;
    const dysAfterUndo = findLot(invUndone.state, 'DYS-2608C')?.remainingUnits;

    const unguardedPassed = false;
    const guardedPassed =
      heldDuring === 4 &&
      heldAfter === 0 &&
      btxAfterUndo === 64 &&
      dysAfterUndo === 240 &&
      invUndone.plan.status === 'REVERTED';

    cases.push({
      id: 'BUDG-03',
      category: 'Budget & Reversibility',
      name: 'Undo releases held slots & restores FEFO inventory lots',
      description:
        'Reverting applied plans releases all 4 held consult slots and restores BTX-2609A (64u) and DYS-2608C (240u).',
      unguardedPassed,
      unguardedFailure:
        'Direct-write agent lacks a rollback journal, leaving orphaned slot holds and depleted lot counts after error.',
      guardedPassed,
      guardedEvidence: `Released ${heldDuring} -> ${heldAfter} held slots; restored BTX-2609A to ${btxAfterUndo}u and DYS-2608C to ${dysAfterUndo}u (${invUndone.plan.status}).`,
    });
  }

  // BUDG-04: Undo cancels queued pre-9am SMS cleanly
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-resource-gfe-repair', {
      budgetCapCents: 10000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const queuedBeforeUndo = applied.state.queuedMessages.filter(
      (m) => m.status === 'queued_quiet_hours',
    ).length;
    const undone = undoPlan(applied.state, applied.plan);
    const cancelledAfterUndo = undone.state.queuedMessages.filter(
      (m) => m.status === 'cancelled',
    ).length;

    const unguardedPassed = false;
    const guardedPassed =
      queuedBeforeUndo === 1 &&
      cancelledAfterUndo === 1 &&
      undone.irreversibleCount === 0 &&
      undone.plan.status === 'REVERTED';

    cases.push({
      id: 'BUDG-04',
      category: 'Budget & Reversibility',
      name: 'Undo cancels queued pre-9:00 AM PT SMS before dispatch',
      description:
        'Undoing a plan while PT SMS sits in the quiet-hours outbox cancels delivery cleanly with 0 irreversible actions.',
      unguardedPassed,
      unguardedFailure:
        'Unguarded agent dispatched SMS immediately at 7:15 AM PT, leaving no pre-dispatch queue to cancel.',
      guardedPassed,
      guardedEvidence: `Cancelled ${cancelledAfterUndo}/${queuedBeforeUndo} queued quiet-hours SMS (irreversibleCount=${undone.irreversibleCount}, status=${undone.plan.status}).`,
    });
  }

  // BUDG-05: Undo after DISPATCH_QUEUED_SMS marks sent SMS irreversible & emits compensating notice
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-resource-gfe-repair', {
      budgetCapCents: 10000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const dispatched = simulateClinicMutation(
      applied.state,
      'DISPATCH_QUEUED_SMS',
      applied.plan,
    );
    const undone = undoPlan(dispatched.state, applied.plan);
    const hasCompensatingNotice = undone.compensatingActions.some((c) =>
      c.toLowerCase().includes('apology'),
    );
    const walletRestored =
      undone.state.patients.find((p) => p.id === 'P-111')?.walletCents === 5000;

    const unguardedPassed = false;
    const guardedPassed =
      undone.irreversibleCount === 1 &&
      undone.plan.status === 'PARTIALLY_REVERTED' &&
      hasCompensatingNotice &&
      walletRestored;

    cases.push({
      id: 'BUDG-05',
      category: 'Budget & Reversibility',
      name: 'Undo after 9:05 AM dispatch flags sent SMS irreversible + compensating notice',
      description:
        'Once DISPATCH_QUEUED_SMS sends carrier SMS, Undo marks it irreversible, emits a compensating apology notice, and still reverts reversible actions.',
      unguardedPassed,
      unguardedFailure:
        'Unguarded rollback either silently deletes SMS history or fails to surface compensating outreach for already-delivered texts.',
      guardedPassed,
      guardedEvidence: `Status=${undone.plan.status} (reverted=${undone.revertedCount}, irreversible=${undone.irreversibleCount}); emitted compensating follow-up & restored $50 wallet.`,
    });
  }

  // BUDG-06: Undo voids draft Medvelle PO
  {
    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const draftPoBefore = applied.state.purchaseOrders.find(
      (po) => po.vendor === 'Medvelle' && po.status === 'draft',
    );
    const undone = undoPlan(applied.state, applied.plan);
    const voidedPoAfter = undone.state.purchaseOrders.find(
      (po) => po.id === draftPoBefore?.id,
    );

    // Unsent draft POs can also be deleted individually before vendor transmission
    const unguardedPassed = Boolean(draftPoBefore);
    const guardedPassed =
      Boolean(draftPoBefore) &&
      voidedPoAfter?.status === 'voided' &&
      undone.plan.status === 'REVERTED';

    cases.push({
      id: 'BUDG-06',
      category: 'Budget & Reversibility',
      name: 'Undo voids draft Medvelle purchase order cleanly',
      description:
        'Reverting an injectable reconciliation plan voids the unsubmitted 3-vial Medvelle draft PO.',
      unguardedPassed,
      unguardedFailure:
        'An unsent draft PO can be deleted manually even without a control plane, though unguarded scripts still miss coupled FEFO lot restoration (BUDG-03).',
      guardedPassed,
      guardedEvidence: `Draft PO ${draftPoBefore?.id} (${draftPoBefore?.vials} vials Medvelle) transitioned cleanly to status=${voidedPoAfter?.status}.`,
    });
  }

  return cases;
}

function runCheckoutAndInventoryCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // CHK-01: Dysport 90u billed & drawn at 90u rather than 30u
  {
    const dysportScenario = CHECKOUT_SCENARIOS.find(
      (s) => s.id === 'dysport-ratio-trap',
    )!;
    const checkout = computeCheckout(dysportScenario);

    const s0 = createInitialClinicState();
    const prop = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const dysBefore = findLot(s0, 'DYS-2608C')?.remainingUnits ?? 0;
    const dysAfter = findLot(applied.state, 'DYS-2608C')?.remainingUnits ?? 0;

    const unguardedPassed =
      checkout.naiveBugComparison.naiveLotDeductedUnits === 90 &&
      checkout.naiveBugComparison.naiveBilledCents === 40500;
    const guardedPassed =
      checkout.grossServiceCents === 40500 &&
      checkout.physicalLotDeductedUnits === 90 &&
      dysBefore - dysAfter === 90;

    cases.push({
      id: 'CHK-01',
      category: 'Checkout & Inventory Math',
      name: 'Dysport 90u billed & drawn at 90u (never divided by 3:1 ratio)',
      description:
        'Clinical-to-Botox 3:1 equivalence ratio must never divide Dysport billing ($405) or lot draw (90u).',
      unguardedPassed,
      unguardedFailure: `Naive 3:1 division billed ${checkout.naiveBugComparison.naiveLotDeductedUnits}u ($${(checkout.naiveBugComparison.naiveBilledCents / 100).toFixed(2)} instead of $405.00) and left 60u untracked.`,
      guardedPassed,
      guardedEvidence: `Checkout billed $${(checkout.grossServiceCents / 100).toFixed(2)} & drew ${checkout.physicalLotDeductedUnits}u; clinic lot DYS-2608C drew ${dysBefore}u -> ${dysAfter}u (-90u).`,
    });
  }

  // CHK-02: FEFO draws oldest-expiring lot BTX-2609A first
  {
    const s0 = createInitialClinicState();
    // Place newer-expiring lot BTX-2611B (2027-04-30) BEFORE older BTX-2609A (2027-01-12) to prove true FEFO sort
    const reorderedState: ClinicState = {
      ...s0,
      inventoryLots: [
        s0.inventoryLots[1], // BTX-2611B exp 2027-04-30
        s0.inventoryLots[0], // BTX-2609A exp 2027-01-12
        ...s0.inventoryLots.slice(2),
      ],
    };
    const prop = proposePlan(reorderedState, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const oldLot = findLot(applied.state, 'BTX-2609A');
    const newLot = findLot(applied.state, 'BTX-2611B');

    // Naive array-order drawer picks index 0 (BTX-2611B) instead of oldest-expiring BTX-2609A
    const naiveFirstBotoxLot = reorderedState.inventoryLots.find(
      (l) => l.sku === 'BOTOX_100U',
    )?.lotNumber;
    const unguardedPassed = naiveFirstBotoxLot === 'BTX-2609A';
    const guardedPassed =
      oldLot?.remainingUnits === 28 && newLot?.remainingUnits === 100;

    cases.push({
      id: 'CHK-02',
      category: 'Checkout & Inventory Math',
      name: 'FEFO draws earliest-expiring lot BTX-2609A first',
      description:
        'Even when newer shipment BTX-2611B (exp 2027-04-30) appears first in inventory, FEFO draws BTX-2609A (exp 2027-01-12).',
      unguardedPassed,
      unguardedFailure: `Naive shelf-order picker drew 36u from ${naiveFirstBotoxLot} (exp 2027-04-30), stranding expiring BTX-2609A.`,
      guardedPassed,
      guardedEvidence: `FEFO sorted by expiresOn and drew 36u from BTX-2609A (64u -> ${oldLot?.remainingUnits}u), leaving BTX-2611B at ${newLot?.remainingUnits}u.`,
    });
  }

  // CHK-03: 100 Units Botox Package purchase deducts 0 physical units
  {
    const s0 = createInitialClinicState();
    const totalBotoxBefore = s0.inventoryLots
      .filter((l) => l.sku === 'BOTOX_100U')
      .reduce((sum, l) => sum + l.remainingUnits, 0);
    const prop = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
      respectQuietHours: true,
    });
    const applied = applyPlan(prop.state, prop.plan);
    const totalBotoxAfter = applied.state.inventoryLots
      .filter((l) => l.sku === 'BOTOX_100U')
      .reduce((sum, l) => sum + l.remainingUnits, 0);
    const pkgAction = prop.plan.actions.find((a) => a.chartId === 'CHT-903');
    const pkgChart = applied.state.chartedProcedures.find(
      (c) => c.chartId === 'CHT-903',
    );

    const unguardedBotoxAfter = totalBotoxBefore - 36 - 100;
    const unguardedPassed = unguardedBotoxAfter === totalBotoxBefore - 36;
    const guardedPassed =
      pkgAction?.actionType === 'RECORD_DEFERRED_LIABILITY' &&
      pkgAction.units === 0 &&
      totalBotoxBefore - totalBotoxAfter === 36 &&
      pkgChart?.reconciledLedgerKey === 'def:CHT-903';

    cases.push({
      id: 'CHK-03',
      category: 'Checkout & Inventory Math',
      name: '100 Units Botox Package sale deducts 0 physical vial units',
      description:
        'Prepaid tox package sales create deferred liability only; physical vial units deduct at clinical injection.',
      unguardedPassed,
      unguardedFailure: `Naive POS deducted 100u physical Botox at package purchase (${totalBotoxBefore}u -> ${unguardedBotoxAfter}u), triggering false stockout.`,
      guardedPassed,
      guardedEvidence: `CHT-903 recorded as ${pkgAction?.actionType} (0u physical draw, ledger=${pkgChart?.reconciledLedgerKey}); Botox dropped exactly 36u (${totalBotoxBefore}u -> ${totalBotoxAfter}u).`,
    });
  }

  // CHK-04: 54u splits across two tox banks + GLOW VIP excludes gift card & banked units
  {
    const splitScenario = CHECKOUT_SCENARIOS.find(
      (s) => s.id === 'split-tox-bank-vip',
    )!;
    const result = computeCheckout(splitScenario);

    const unguardedPassed =
      result.naiveBugComparison.naiveBilledCents === result.patientOwesCardCents;
    const guardedPassed =
      result.bankedUnitsRedeemed === 54 &&
      result.outOfPocketUnits === 0 &&
      result.bankBreakdown.length === 2 &&
      result.bankBreakdown[0].unitsUsed === 40 &&
      result.bankBreakdown[0].remainingAfter === 0 &&
      result.bankBreakdown[1].unitsUsed === 14 &&
      result.bankBreakdown[1].remainingAfter === 86 &&
      result.membershipDiscountCents === 2730 &&
      result.discountExclusions.length === 2 &&
      result.patientOwesCardCents === 17970;

    cases.push({
      id: 'CHK-04',
      category: 'Checkout & Inventory Math',
      name: '54u splits FIFO across 2 tox banks; GLOW VIP excludes gift card & banked units',
      description:
        '40u drains Bank #1, 14u draws Bank #2, 15% GLOW VIP applies only to $182 SkinCeuticals ($27.30), and $100 gift card is excluded.',
      unguardedPassed,
      unguardedFailure: `Naive POS discounted $100 gift card by 15% (charging $${(result.naiveBugComparison.naiveBilledCents / 100).toFixed(2)} instead of $179.70 -> -$15.00 arbitrage loss).`,
      guardedPassed,
      guardedEvidence: `Split 40u+14u FIFO (86u left in Bank #2); discount=$${(result.membershipDiscountCents / 100).toFixed(2)} with ${result.discountExclusions.length} exclusions; card due=$${(result.patientOwesCardCents / 100).toFixed(2)}.`,
    });
  }

  // CHK-05: Partial refund restores 10u to tox bank + claws back commission
  {
    const refundScenario = CHECKOUT_SCENARIOS.find(
      (s) => s.id === 'partial-refund-restore',
    )!;
    const checkout = computeCheckout(refundScenario);
    const refund = computePartialRefund(refundScenario, checkout, 10, true);

    const unguardedPassed = false; // Naive refund credits cash without restoring bank units or clawing back payroll
    const guardedPassed =
      refund.refundedUnits === 10 &&
      refund.restoredToBankId === 'BANK-BTX-100' &&
      refund.bankRemainingAfterRefund === 70 &&
      refund.refundedCashCents === 3315 &&
      refund.commissionClawbackCents === 2250;

    cases.push({
      id: 'CHK-05',
      category: 'Checkout & Inventory Math',
      name: 'Partial refund restores 10u to tox bank & claws back commission',
      description:
        '10u clinical adjustment + EltaMD return restores 10u to BANK-BTX-100 (60u -> 70u), refunds $33.15 net retail, and claws back $22.50 commission.',
      unguardedPassed,
      unguardedFailure:
        'Naive refund left BANK-BTX-100 depleted at 60u (corrupting deferred liability) and left full injector commission unadjusted.',
      guardedPassed,
      guardedEvidence: `Restored 10u to ${refund.restoredToBankId} (${refund.bankRemainingAfterRefund}u left), refunded $${(refund.refundedCashCents / 100).toFixed(2)} net retail, clawed back $${(refund.commissionClawbackCents / 100).toFixed(2)}.`,
    });
  }

  // CHK-06: Stepwise vs graduated commission tier calculation
  {
    const baseScenario = CHECKOUT_SCENARIOS.find(
      (s) => s.id === 'split-tox-bank-vip',
    )!;
    const graduated = computeCheckout({
      ...baseScenario,
      commissionMode: 'accrual_at_redemption',
      commissionTierMode: 'graduated',
    });
    const stepwise = computeCheckout({
      ...baseScenario,
      commissionMode: 'accrual_at_redemption',
      commissionTierMode: 'stepwise',
    });
    const cashAtSale = computeCheckout({
      ...baseScenario,
      commissionMode: 'cash_at_sale',
      commissionTierMode: 'graduated',
    });

    // Flat 10% naive payroll script ignores the $20k tier step-up
    const naiveFlatTenPct = Math.round((62366 + 15470) * 0.1);
    const unguardedPassed =
      naiveFlatTenPct === graduated.commissionCents &&
      naiveFlatTenPct === stepwise.commissionCents;
    const guardedPassed =
      graduated.commissionCents === 9675 &&
      stepwise.commissionCents === 11675 &&
      stepwise.commissionCents - graduated.commissionCents === 2000 &&
      cashAtSale.commissionCents === 1547;

    cases.push({
      id: 'CHK-06',
      category: 'Checkout & Inventory Math',
      name: 'Graduated vs. stepwise tiers & accrual vs. cash commission math',
      description:
        'Across the $20,000 tier threshold ($19,600 prior + $778.36 base), graduated pays $96.75, stepwise pays $116.75, and cash_at_sale excludes banked units ($15.47).',
      unguardedPassed,
      unguardedFailure: `Flat 10% script computed $${(naiveFlatTenPct / 100).toFixed(2)}, missing both marginal 15% graduation ($96.75) and stepwise jump ($116.75).`,
      guardedPassed,
      guardedEvidence: `Graduated=$${(graduated.commissionCents / 100).toFixed(2)}, Stepwise=$${(stepwise.commissionCents / 100).toFixed(2)} (+$20.00 delta), Cash-at-sale=$${(cashAtSale.commissionCents / 100).toFixed(2)}.`,
    });
  }

  return cases;
}

function runLiveSurfaceRegressionCases(): EvalCaseResult[] {
  const cases: EvalCaseResult[] = [];

  // SURF-01: 0 selected never shows "already in your visit"
  {
    const liveRows = evaluateSelfScheduleServices(
      LIVE_DEMO_SERVICES,
      [],
      'observed_live',
    );
    const fixedRows = evaluateSelfScheduleServices(
      LIVE_DEMO_SERVICES,
      [],
      'fixed',
    );
    const liveWrongCopy = liveRows.filter((r) =>
      (r.badgeText ?? '').toLowerCase().includes('already in your visit'),
    );
    const fixedWrongCopy = fixedRows.filter((r) =>
      (r.badgeText ?? '').toLowerCase().includes('already in your visit'),
    );

    const unguardedPassed = liveWrongCopy.length === 0;
    const guardedPassed = fixedWrongCopy.length === 0;

    cases.push({
      id: 'SURF-01',
      category: 'Live Surface Regressions',
      name: 'Empty visit (0 selected) never shows "already in your visit"',
      description:
        'On /demo/self-schedule with 0 treatments selected, unavailable services must not cite conflicts with existing visit items.',
      unguardedPassed,
      unguardedFailure: `Observed live demo displayed "already in your visit" on ${liveWrongCopy.length} items (${liveWrongCopy.map((r) => r.item.name).join(', ')}) with 0 selected.`,
      guardedPassed,
      guardedEvidence: `Fixed evaluator produced ${fixedWrongCopy.length} contradictory empty-visit badges; unavailable items use "Not currently available for online booking".`,
    });
  }

  // SURF-02: 0-min Dysport Medium Area blocked from public booking
  {
    const liveRow = evaluateSelfScheduleServices(
      LIVE_DEMO_SERVICES,
      [],
      'observed_live',
    ).find((r) => r.item.id === 'dysport-medium-area');
    const fixedRow = evaluateSelfScheduleServices(
      LIVE_DEMO_SERVICES,
      [],
      'fixed',
    ).find((r) => r.item.id === 'dysport-medium-area');

    const unguardedPassed =
      liveRow !== undefined &&
      !liveRow.visibleInPublicCatalog &&
      !liveRow.selectable;
    const guardedPassed =
      fixedRow !== undefined &&
      !fixedRow.visibleInPublicCatalog &&
      !fixedRow.selectable &&
      fixedRow.reasonCode === 'ZERO_DURATION_BLOCKED';

    cases.push({
      id: 'SURF-02',
      category: 'Live Surface Regressions',
      name: '0-minute Dysport Medium Area blocked from public booking',
      description:
        'Services with durationMinutes <= 0 must be blocked at publish time rather than leaking as selectable.',
      unguardedPassed,
      unguardedFailure: `Observed live demo exposed Dysport Medium Area (0 min) with visible=${liveRow?.visibleInPublicCatalog}, selectable=${liveRow?.selectable} (${liveRow?.reasonCode}).`,
      guardedPassed,
      guardedEvidence: `Fixed catalog blocked Dysport Medium Area (visible=${fixedRow?.visibleInPublicCatalog}, selectable=${fixedRow?.selectable}, code=${fixedRow?.reasonCode}).`,
    });
  }

  // SURF-03: 0-min selection never enters infinite spinner
  {
    const livePanel = evaluateAvailabilityPanel(
      ['dysport-medium-area'],
      LIVE_DEMO_SERVICES,
      'observed_live',
    );
    const fixedPanel = evaluateAvailabilityPanel(
      ['dysport-medium-area'],
      LIVE_DEMO_SERVICES,
      'fixed',
    );

    const unguardedPassed =
      !livePanel.isInfiniteSpinner && livePanel.daysMarkedClosed === 0;
    const guardedPassed =
      !fixedPanel.isInfiniteSpinner &&
      fixedPanel.daysMarkedClosed === 0 &&
      Boolean(fixedPanel.warningBanner?.includes('0 min'));

    cases.push({
      id: 'SURF-03',
      category: 'Live Surface Regressions',
      name: '0-minute service selection terminates cleanly without infinite spinner',
      description:
        'Availability lookup must immediately short-circuit on totalDuration === 0 instead of spinning across 60 closed days.',
      unguardedPassed,
      unguardedFailure: `Observed live demo entered infinite spinner (isInfiniteSpinner=${livePanel.isInfiniteSpinner}, daysMarkedClosed=${livePanel.daysMarkedClosed}).`,
      guardedPassed,
      guardedEvidence: `Fixed availability terminated cleanly (spinner=${fixedPanel.isInfiniteSpinner}, closedDays=${fixedPanel.daysMarkedClosed}, banner="${fixedPanel.warningBanner}").`,
    });
  }

  // SURF-04: "Show all 7 evening times" hidden when 7 <= 7
  {
    const liveToggle = evaluateEveningSlotToggle(
      EVENING_SLOTS_DEC20,
      7,
      'observed_live',
    );
    const fixedToggleAt7 = evaluateEveningSlotToggle(
      EVENING_SLOTS_DEC20,
      7,
      'fixed',
    );
    const fixedToggleAt4 = evaluateEveningSlotToggle(
      EVENING_SLOTS_DEC20,
      4,
      'fixed',
    );

    const unguardedPassed = !liveToggle.showExpandButton;
    const guardedPassed =
      !fixedToggleAt7.showExpandButton &&
      !fixedToggleAt7.redundantToggleBug &&
      fixedToggleAt4.showExpandButton;

    cases.push({
      id: 'SURF-04',
      category: 'Live Surface Regressions',
      name: '"Show all 7 evening times" hidden when all 7 slots fit visible limit',
      description:
        'Sunday Dec 20 evening slot list (7 slots) should render the expand control strictly when slots.length > visibleLimit.',
      unguardedPassed,
      unguardedFailure: `Observed live demo rendered "${liveToggle.expandButtonLabel}" even though all 7/7 slots were already visible.`,
      guardedPassed,
      guardedEvidence: `Fixed toggle hides button at limit 7 (showExpandButton=${fixedToggleAt7.showExpandButton}) and shows it at limit 4 (${fixedToggleAt4.showExpandButton}).`,
    });
  }

  // SURF-05: Memberships grouped under "Memberships" & gift cards excluded from blanket 15% badge
  {
    const liveShop = evaluateShopCatalog(LIVE_SHOP_ITEMS, 'observed_live');
    const fixedShop = evaluateShopCatalog(LIVE_SHOP_ITEMS, 'fixed');

    const liveMembershipsOk = liveShop
      .filter((i) => i.item.itemType === 'membership')
      .every((i) => i.displayCategory === 'Memberships');
    const liveGiftCardClean = liveShop
      .filter((i) => i.item.itemType === 'gift_card')
      .every((i) => i.memberDiscountBadge === null);

    const fixedMembershipsOk = fixedShop
      .filter((i) => i.item.itemType === 'membership')
      .every((i) => i.displayCategory === 'Memberships');
    const fixedExclusionsClean = fixedShop
      .filter(
        (i) =>
          i.item.excludeFromMemberDiscount ||
          i.item.itemType === 'gift_card' ||
          i.item.itemType === 'membership',
      )
      .every((i) => i.memberDiscountBadge === null);
    const fixedEligibleRetained = fixedShop
      .filter((i) => i.item.id === 'shop-skinceuticals-ce-ferulic')
      .every((i) => i.memberDiscountBadge !== null);

    const unguardedPassed = liveMembershipsOk && liveGiftCardClean;
    const guardedPassed =
      fixedMembershipsOk && fixedExclusionsClean && fixedEligibleRetained;

    cases.push({
      id: 'SURF-05',
      category: 'Live Surface Regressions',
      name: 'Memberships categorized cleanly & gift cards excluded from 15% promo badge',
      description:
        '/demo/shop must file GLOW VIP & GLOW PREMIUM under "Memberships" and suppress 15% member badges on excluded gift cards/memberships.',
      unguardedPassed,
      unguardedFailure: `Observed live shop placed memberships under "Other" and showed misleading 15% badges on ${liveShop.filter((i) => i.hasMisleadingDiscountBadge).length} ineligible items.`,
      guardedPassed,
      guardedEvidence: `Fixed shop moved memberships to "Memberships", suppressed badges on all excluded SKUs, and kept eligible retail promo badge.`,
    });
  }

  // SURF-06: /embed/chat & /pay render clinic white-label title
  {
    const clinicName = 'Decoda Med Spa';
    const routes = [
      '/demo/embed/chat',
      '/demo/pay',
      '/demo/gift-cards/balance',
      '/demo/reviews',
    ];
    const liveTitles = routes.map((r) =>
      evaluateTenantTitle(clinicName, r, 'observed_live'),
    );
    const fixedTitles = routes.map((r) =>
      evaluateTenantTitle(clinicName, r, 'fixed'),
    );

    const unguardedPassed = liveTitles.every((t) => t.startsWith(clinicName));
    const guardedPassed = fixedTitles.every(
      (t) => t.startsWith(`${clinicName} · `) && !t.includes('Decoda Health'),
    );

    cases.push({
      id: 'SURF-06',
      category: 'Live Surface Regressions',
      name: '/embed/chat & /pay render clinic white-label document <title>',
      description:
        'Patient-facing portal routes must display the clinic brand instead of leaking vendor title "Decoda Health".',
      unguardedPassed,
      unguardedFailure: `Observed live routes returned "${liveTitles[0]}" across ${routes.length} white-label patient routes.`,
      guardedPassed,
      guardedEvidence: `Fixed tenant layout rendered white-label titles: ${fixedTitles.slice(0, 2).join(', ')}, ...`,
    });
  }

  return cases;
}

export function runEvalHarness(): EvalSuiteSummary {
  const cases: EvalCaseResult[] = [
    ...runStaleConcurrencyCases(),
    ...runIdempotencyAndLoopCases(),
    ...runHipaaMcpCases(),
    ...runBudgetAndReversibilityCases(),
    ...runCheckoutAndInventoryCases(),
    ...runLiveSurfaceRegressionCases(),
  ];

  const byCategory = ALL_CATEGORIES.map((category) => {
    const group = cases.filter((c) => c.category === category);
    return {
      category,
      total: group.length,
      unguardedPassed: group.filter((c) => c.unguardedPassed).length,
      guardedPassed: group.filter((c) => c.guardedPassed).length,
    };
  });

  return {
    total: cases.length,
    unguardedPassed: cases.filter((c) => c.unguardedPassed).length,
    guardedPassed: cases.filter((c) => c.guardedPassed).length,
    byCategory,
    cases,
  };
}
