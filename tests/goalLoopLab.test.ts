import { describe, expect, it } from 'vitest';
import { computeStateHash, createInitialClinicState, formatMoney } from '../src/engine/clinicState';
import {
  advanceLoopDay,
  applyPlan,
  executeMcpCall,
  parseCommandPrompt,
  proposePlan,
  simulateClinicMutation,
  undoPlan,
} from '../src/engine/goalLoopEngine';
import {
  CHECKOUT_SCENARIOS,
  computeCheckout,
  computePartialRefund,
} from '../src/engine/checkoutEngine';
import {
  EVENING_SLOTS_DEC20,
  LIVE_DEMO_SERVICES,
  LIVE_SHOP_ITEMS,
  SURFACE_PROBE_FINDINGS,
  evaluateAvailabilityPanel,
  evaluateEveningSlotToggle,
  evaluateSelfScheduleServices,
  evaluateShopCatalog,
  evaluateTenantTitle,
} from '../src/engine/liveAuditEngine';
import { runEvalHarness } from '../src/engine/evalHarness';

describe('GoalLoop Lab — Core Clinical /goal & /loop Engine', () => {
  it('computes deterministic FNV-1a state hashes and keeps proposePlan read-only', () => {
    const s0 = createInitialClinicState();
    const hashBefore = s0.stateHash;
    expect(hashBefore).toMatch(/^fnv1a_[0-9a-f]{12}$/);

    const { plan, state: s1 } = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 1000,
      respectQuietHours: true,
    });
    expect(s1.stateVersion).toBe(s0.stateVersion);
    expect(s1.stateHash).toBe(hashBefore);
    expect(plan.status).toBe('PROPOSED');
    expect(plan.quietHoursDeferredCount).toBeGreaterThan(0);
    expect(plan.excludedPatients.some((e) => e.reason.toLowerCase().includes('opt'))).toBe(true);
  });

  it('blocks stale plans with 409 STALE_PLAN_PRECONDITION and succeeds after re-propose', () => {
    const s0 = createInitialClinicState();
    const { plan: p1, state: s1 } = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 1000,
      respectQuietHours: true,
    });

    const mutated = simulateClinicMutation(s1, 'PATIENT_SELF_BOOKED_SLOT', p1);
    expect(mutated.state.stateVersion).toBe(s1.stateVersion + 1);
    expect(mutated.state.stateHash).not.toBe(s1.stateHash);
    expect(mutated.updatedPlan?.status).toBe('STALE');

    const staleAttempt = applyPlan(mutated.state, p1);
    expect(staleAttempt.ok).toBe(false);
    expect(staleAttempt.code).toBe(409);

    const fresh = proposePlan(mutated.state, 'goal-glp1-rebook', {
      budgetCapCents: 1000,
      respectQuietHours: true,
    });
    const okAttempt = applyPlan(fresh.state, fresh.plan);
    expect(okAttempt.ok).toBe(true);
    expect(okAttempt.code).toBe(200);
    expect(okAttempt.idempotentReplay).toBe(false);
  });

  it('absorbs duplicate Apply retries idempotently without duplicating writes', () => {
    const s0 = createInitialClinicState();
    const { plan, state: s1 } = proposePlan(s0, 'goal-injectable-reconcile', {
      budgetCapCents: 250000,
    });
    const first = applyPlan(s1, plan);
    expect(first.ok).toBe(true);
    const botoxAfterFirst = first.state.inventoryLots.find((l) => l.lotNumber === 'BTX-2609A')!.remainingUnits;
    const dysportAfterFirst = first.state.inventoryLots.find((l) => l.lotNumber === 'DYS-2608C')!.remainingUnits;
    expect(botoxAfterFirst).toBe(28); // 64 - 36u
    expect(dysportAfterFirst).toBe(150); // 240 - 90u (never divided by 3!)

    const replay = applyPlan(first.state, first.plan);
    expect(replay.ok).toBe(true);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.plan.replayCount).toBe(1);
    expect(replay.state.inventoryLots.find((l) => l.lotNumber === 'BTX-2609A')!.remainingUnits).toBe(28);
    expect(replay.state.inventoryLots.find((l) => l.lotNumber === 'DYS-2608C')!.remainingUnits).toBe(150);
  });

  it('enforces two-layer HIPAA MCP isolation (CONFIG_MCP rejects PHI with 403)', () => {
    const s0 = createInitialClinicState();
    const allowedConfig = executeMcpCall('CONFIG_MCP', 'get_catalog', 'Catalog read', s0);
    expect(allowedConfig.invocation.allowed).toBe(true);
    expect(allowedConfig.invocation.statusCode).toBe(200);

    const blockedPhi = executeMcpCall('CONFIG_MCP', 'read_patient_cohort', 'PHI leak attempt', allowedConfig.state);
    expect(blockedPhi.invocation.allowed).toBe(false);
    expect(blockedPhi.invocation.statusCode).toBe(403);

    const allowedBaa = executeMcpCall('CLINICAL_MCP', 'read_patient_cohort', 'BAA clinical read', blockedPhi.state);
    expect(allowedBaa.invocation.allowed).toBe(true);
    expect(allowedBaa.invocation.statusCode).toBe(200);
  });

  it('reverts reversible actions cleanly and marks already-dispatched SMS as irreversible', () => {
    const s0 = createInitialClinicState();
    const { plan, state: s1 } = proposePlan(s0, 'goal-glp1-rebook', {
      budgetCapCents: 1000,
      respectQuietHours: true,
    });
    const applied = applyPlan(s1, plan);
    expect(applied.ok).toBe(true);

    // Advance clock to dispatch quiet-hours SMS
    const dispatched = simulateClinicMutation(applied.state, 'DISPATCH_QUEUED_SMS', applied.plan);
    const undone = undoPlan(dispatched.state, applied.plan);
    expect(undone.ok).toBe(true);
    expect(undone.revertedCount).toBeGreaterThan(0);
    expect(undone.irreversibleCount).toBeGreaterThan(0);
    expect(undone.compensatingActions.length).toBeGreaterThan(0);
    expect(undone.plan.status).toBe('PARTIALLY_REVERTED');
  });

  it('runs /loop daily heartbeat idempotently on Day 1 and picks up newly overdue patients on Day 2', () => {
    const s0 = createInitialClinicState();
    const day1 = proposePlan(s0, 'loop-daily-recall', { cycleKey: 'day-1', budgetCapCents: 2000 });
    expect(day1.plan.actions.length).toBeGreaterThan(0);

    const applied1 = applyPlan(day1.state, day1.plan);
    expect(applied1.ok).toBe(true);

    const dupTick = proposePlan(applied1.state, 'loop-daily-recall', { cycleKey: 'day-1', budgetCapCents: 2000 });
    expect(dupTick.plan.actions.length).toBe(0);

    const day2State = advanceLoopDay(applied1.state);
    expect(day2State.dayIndex).toBe(2);
    const day2Plan = proposePlan(day2State, 'loop-daily-recall', { cycleKey: 'day-2', budgetCapCents: 2000 });
    expect(day2Plan.plan.actions.length).toBeGreaterThan(0);
  });

  it('parses command bar prompts with budget caps and mode routing', () => {
    const parsed = parseCommandPrompt('/goal Reorder Botox under 200u with $150 cap');
    expect(parsed.scenarioId).toBe('goal-injectable-reconcile');
    expect(parsed.budgetCapCents).toBe(15000);
    expect(formatMoney(15000)).toBe('$150.00');
    const hashCheck = computeStateHash(createInitialClinicState());
    expect(hashCheck.startsWith('fnv1a_')).toBe(true);
  });
});

describe('GoalLoop Lab — Multi-Tender Checkout & Injectable Lot Engine', () => {
  it('splits 54u Botox across two banks, excludes gift cards from GLOW VIP discount, and balances tender math', () => {
    const sc = CHECKOUT_SCENARIOS.find((s) => s.id === 'split-tox-bank-vip')!;
    const res = computeCheckout(sc);
    expect(res.bankedUnitsRedeemed).toBe(54);
    expect(res.bankBreakdown).toHaveLength(2);
    expect(res.bankBreakdown[0].unitsUsed).toBe(40);
    expect(res.bankBreakdown[1].unitsUsed).toBe(14);
    expect(res.outOfPocketUnits).toBe(0);
    // 15% only on $182 SkinCeuticals = $27.30 (2730 cents), NOT on $100 gift card or banked Botox
    expect(res.membershipDiscountCents).toBe(2730);
    expect(res.discountExclusions.length).toBeGreaterThanOrEqual(2);
    // Remaining after $27.30 disc on $182 ($154.70) + $100 GC = $254.70 - $25 deposit - $50 GC bal = $179.70
    expect(res.patientOwesCardCents).toBe(17970);
  });

  it('prevents Dysport 3:1 billing/stock corruption and chart+checkout double deductions', () => {
    const dys = CHECKOUT_SCENARIOS.find((s) => s.id === 'dysport-ratio-trap')!;
    const dysRes = computeCheckout(dys);
    expect(dysRes.physicalLotDeductedUnits).toBe(90);
    expect(dysRes.grossServiceCents).toBe(40500);
    expect(dysRes.naiveBugComparison.naiveLotDeductedUnits).toBe(30);

    const dedupe = CHECKOUT_SCENARIOS.find((s) => s.id === 'chart-checkout-dedupe')!;
    const dedupeRes = computeCheckout(dedupe);
    expect(dedupeRes.physicalLotDeductedUnits).toBe(0);
    expect(dedupeRes.lotRemainingAfter).toBe(dedupe.lotStartingUnits);
  });

  it('restores exact banked units and claws back commission on partial refund', () => {
    const sc = CHECKOUT_SCENARIOS.find((s) => s.id === 'partial-refund-restore')!;
    const checkout = computeCheckout(sc);
    const refund = computePartialRefund(sc, checkout, 10, true);
    expect(refund.refundedUnits).toBe(10);
    expect(refund.restoredToBankId).toBeTruthy();
    expect(refund.bankRemainingAfterRefund).toBe(70); // 100 - 40 + 10
    expect(refund.refundedCashCents).toBeGreaterThan(0);
    expect(refund.commissionClawbackCents).toBeGreaterThan(0);
  });
});

describe('GoalLoop Lab — Live Product Audit Fixes & 36-Case Adversarial Eval Harness', () => {
  it('reproduces and fixes every verified live app.decodahealth.com/demo bug', () => {
    const liveRows = evaluateSelfScheduleServices(LIVE_DEMO_SERVICES, [], 'observed_live');
    const fixedRows = evaluateSelfScheduleServices(LIVE_DEMO_SERVICES, [], 'fixed');

    expect(liveRows.filter((r) => r.reasonCode === 'EMPTY_VISIT_WRONG_COPY')).toHaveLength(3);
    expect(fixedRows.filter((r) => r.reasonCode === 'EMPTY_VISIT_WRONG_COPY')).toHaveLength(0);

    const dysportLive = liveRows.find((r) => r.item.name === 'Dysport Medium Area')!;
    const dysportFixed = fixedRows.find((r) => r.item.name === 'Dysport Medium Area')!;
    expect(dysportLive.selectable).toBe(true);
    expect(dysportFixed.selectable).toBe(false);

    const availLive = evaluateAvailabilityPanel([dysportLive.item.id], LIVE_DEMO_SERVICES, 'observed_live');
    const availFixed = evaluateAvailabilityPanel([dysportLive.item.id], LIVE_DEMO_SERVICES, 'fixed');
    expect(availLive.isInfiniteSpinner).toBe(true);
    expect(availFixed.isInfiniteSpinner).toBe(false);

    expect(evaluateEveningSlotToggle(EVENING_SLOTS_DEC20, 7, 'observed_live').showExpandButton).toBe(true);
    expect(evaluateEveningSlotToggle(EVENING_SLOTS_DEC20, 7, 'fixed').showExpandButton).toBe(false);

    const shopFixed = evaluateShopCatalog(LIVE_SHOP_ITEMS, 'fixed');
    expect(shopFixed.some((g) => g.displayCategory === 'Memberships')).toBe(true);
    const gcRow = shopFixed.find((i) => i.item.itemType === 'gift_card')!;
    expect(gcRow.memberDiscountBadge).toBeNull();

    expect(evaluateTenantTitle('Decoda Med Spa', '/embed/chat', 'observed_live')).toBe('Decoda Health');
    expect(evaluateTenantTitle('Decoda Med Spa', '/embed/chat', 'fixed')).toContain('Decoda Med Spa');
    expect(SURFACE_PROBE_FINDINGS).toHaveLength(4);
  });

  it('passes 36/36 guarded cases in the deterministic adversarial eval harness', () => {
    const summary = runEvalHarness();
    expect(summary.total).toBe(36);
    expect(summary.guardedPassed).toBe(36);
    expect(summary.unguardedPassed).toBeLessThan(10);
    expect(summary.byCategory).toHaveLength(6);
    for (const cat of summary.byCategory) {
      expect(cat.total).toBe(6);
      expect(cat.guardedPassed).toBe(6);
    }
  });
});
