import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { formatMoney } from '../engine/clinicState';
import {
  CHECKOUT_SCENARIOS,
  computeCheckout,
  computePartialRefund,
} from '../engine/checkoutEngine';
import type {
  CheckoutScenarioConfig,
  CheckoutScenarioId,
  CommissionMode,
  CommissionTierMode,
  RefundResult,
  TenderLine,
} from '../engine/types';

const SCENARIO_PILL_LABELS: Record<CheckoutScenarioId, string> = {
  'split-tox-bank-vip': '54u Split Tox Bank + VIP',
  'dysport-ratio-trap': 'Dysport 90u Ratio Guard',
  'chart-checkout-dedupe': 'Chart+Checkout Dedupe',
  'partial-refund-restore': 'Partial Refund Restore',
};

function getTenderBadgeTone(category: TenderLine['category']): string {
  switch (category) {
    case 'tox_bank':
      return 'badge-accent';
    case 'membership_discount':
      return 'badge-sage';
    case 'deposit':
    case 'gift_card':
    case 'wallet':
      return 'badge-neutral';
    case 'card_on_file':
      return 'badge-amber';
  }
}

function getTenderCategoryLabel(category: TenderLine['category']): string {
  switch (category) {
    case 'tox_bank':
      return 'Bank FIFO';
    case 'membership_discount':
      return 'Member Rule';
    case 'deposit':
      return 'Deposit';
    case 'gift_card':
      return 'Gift Card';
    case 'wallet':
      return 'Wallet';
    case 'card_on_file':
      return 'Card Balance';
  }
}

export function CheckoutTab() {
  const [scenarioId, setScenarioId] = useState<CheckoutScenarioId>(CHECKOUT_SCENARIOS[0].id);
  const baseScenario =
    CHECKOUT_SCENARIOS.find((s) => s.id === scenarioId) ?? CHECKOUT_SCENARIOS[0];

  const [chartedUnits, setChartedUnits] = useState<number>(baseScenario.chartedUnits);
  const [commissionMode, setCommissionMode] = useState<CommissionMode>(baseScenario.commissionMode);
  const [commissionTierMode, setCommissionTierMode] = useState<CommissionTierMode>(
    baseScenario.commissionTierMode,
  );
  const [alreadyDeductedAtChart, setAlreadyDeductedAtChart] = useState<boolean>(
    baseScenario.alreadyDeductedAtChart,
  );
  const [refundActive, setRefundActive] = useState<boolean>(false);
  const [copiedScript, setCopiedScript] = useState<boolean>(false);

  function selectScenario(nextId: CheckoutScenarioId) {
    const next = CHECKOUT_SCENARIOS.find((s) => s.id === nextId) ?? CHECKOUT_SCENARIOS[0];
    setScenarioId(next.id);
    setChartedUnits(next.chartedUnits);
    setCommissionMode(next.commissionMode);
    setCommissionTierMode(next.commissionTierMode);
    setAlreadyDeductedAtChart(next.alreadyDeductedAtChart);
    setRefundActive(false);
    setCopiedScript(false);
  }

  const effectiveConfig: CheckoutScenarioConfig = useMemo(
    () => ({
      ...baseScenario,
      chartedUnits,
      commissionMode,
      commissionTierMode,
      alreadyDeductedAtChart,
    }),
    [baseScenario, chartedUnits, commissionMode, commissionTierMode, alreadyDeductedAtChart],
  );

  const result = useMemo(() => computeCheckout(effectiveConfig), [effectiveConfig]);

  const refundUnitsToProcess = Math.min(10, effectiveConfig.chartedUnits);
  const hasRetailToRefund = Boolean(effectiveConfig.retailPriceCents && effectiveConfig.retailPriceCents > 0);

  const refundResult: RefundResult | null = useMemo(() => {
    if (!refundActive) return null;
    return computePartialRefund(
      effectiveConfig,
      result,
      refundUnitsToProcess,
      hasRetailToRefund,
    );
  }, [refundActive, effectiveConfig, result, refundUnitsToProcess, hasRetailToRefund]);

  const grossSubtotalCents =
    result.grossServiceCents + result.grossRetailCents + result.grossGiftCardCents;

  const lotDeltaUnits = Math.abs(
    result.physicalLotDeductedUnits - result.naiveBugComparison.naiveLotDeductedUnits,
  );
  const guardedComparableCents =
    effectiveConfig.clinicalToBotoxRatio > 1 || effectiveConfig.alreadyDeductedAtChart
      ? result.grossServiceCents
      : result.grossGiftCardCents > 0 && effectiveConfig.membershipDiscountPct > 0
        ? result.patientOwesCardCents
        : grossSubtotalCents;
  const billingDeltaCents = Math.abs(
    guardedComparableCents - result.naiveBugComparison.naiveBilledCents,
  );

  function handleStepUnits(delta: number) {
    setChartedUnits((prev) => Math.max(4, prev + delta));
  }

  async function handleCopyScript() {
    try {
      await navigator.clipboard.writeText(result.frontDeskScript);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      setCopiedScript(false);
    }
  }

  return (
    <div className="stack-lg">
      <section className="hero-band">
        <div className="hero-band-row">
          <div className="hero-copy">
            <span className="section-eyebrow">
              <Receipt size={14} />
              Deterministic POS &amp; Injectable Reconciliation
            </span>
            <h1 className="hero-serif">
              Multi-tender checkout waterfall, FEFO lot ledger, and injector payroll attribution.
            </h1>
            <p className="hero-lead">
              Validate FIFO tox bank consumption, membership discount exclusions on banked units
              and gift cards, Dysport 3:1 clinical-ratio guards, chart-versus-checkout lot
              idempotency, and partial refund restoration with proportional commission clawbacks.
            </p>
          </div>
        </div>

        <div className="command-chips" role="group" aria-label="Checkout scenarios">
          {CHECKOUT_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              className={`chip-btn ${scenarioId === sc.id ? 'active' : ''}`}
              onClick={() => selectScenario(sc.id)}
            >
              <span>{SCENARIO_PILL_LABELS[sc.id]}</span>
            </button>
          ))}
        </div>

        <div className="controls-strip">
          <div className="control-group">
            <span className="control-label">Commission Mode</span>
            <div className="segmented-toggle" role="group" aria-label="Commission mode">
              <button
                type="button"
                className={`toggle-opt ${commissionMode === 'accrual_at_redemption' ? 'active' : ''}`}
                onClick={() => setCommissionMode('accrual_at_redemption')}
              >
                Accrual at Redemption
              </button>
              <button
                type="button"
                className={`toggle-opt ${commissionMode === 'cash_at_sale' ? 'active' : ''}`}
                onClick={() => setCommissionMode('cash_at_sale')}
              >
                Cash at Sale
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Tier Mode</span>
            <div className="segmented-toggle" role="group" aria-label="Commission tier mode">
              <button
                type="button"
                className={`toggle-opt ${commissionTierMode === 'graduated' ? 'active' : ''}`}
                onClick={() => setCommissionTierMode('graduated')}
              >
                Graduated
              </button>
              <button
                type="button"
                className={`toggle-opt ${commissionTierMode === 'stepwise' ? 'active' : ''}`}
                onClick={() => setCommissionTierMode('stepwise')}
              >
                Stepwise
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Chart Ledger Status</span>
            <div className="segmented-toggle" role="group" aria-label="Already deducted at chart">
              <button
                type="button"
                className={`toggle-opt ${!alreadyDeductedAtChart ? 'active' : ''}`}
                onClick={() => setAlreadyDeductedAtChart(false)}
              >
                Deduct at POS
              </button>
              <button
                type="button"
                className={`toggle-opt ${alreadyDeductedAtChart ? 'active tone-sage' : ''}`}
                onClick={() => setAlreadyDeductedAtChart(true)}
              >
                Already Deducted at Chart
              </button>
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Charted Units</span>
            <div className="stepper">
              <button
                type="button"
                className="stepper-btn"
                onClick={() => handleStepUnits(-4)}
                disabled={chartedUnits <= 4}
                aria-label="Decrease charted units by 4"
              >
                <Minus size={14} />
              </button>
              <span className="stepper-val tabular">{chartedUnits}u</span>
              <button
                type="button"
                className="stepper-btn"
                onClick={() => handleStepUnits(4)}
                aria-label="Increase charted units by 4"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="control-group" style={{ marginLeft: 'auto' }}>
            <span className="control-label">Refund Simulator</span>
            <button
              type="button"
              className={`btn ${refundActive ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => setRefundActive((prev) => !prev)}
            >
              <RotateCcw size={14} />
              <span>
                {refundActive
                  ? 'Hide Partial Refund Result'
                  : 'Process Partial Refund (10u + Retail)'}
              </span>
            </button>
          </div>
        </div>
      </section>

      <div className="split-layout">
        {/* LEFT COLUMN: Tender & Benefit Waterfall + Partial Refund + Front-Desk Script */}
        <div className="stack-md">
          <section className="card">
            <div className="card-header">
              <div>
                <span className="section-eyebrow">
                  {effectiveConfig.patientName} &middot; {effectiveConfig.productType}
                </span>
                <h2 className="section-title">Tender &amp; Benefit Waterfall</h2>
                <p className="card-subtitle">{effectiveConfig.subtitle}</p>
              </div>
              <span className="badge badge-accent mono">
                {effectiveConfig.membershipTier} ({effectiveConfig.membershipDiscountPct}% off)
              </span>
            </div>

            <div className="card-body">
              <div className="waterfall-list">
                <div className="waterfall-row subtotal">
                  <div>
                    <div className="waterfall-label">
                      Clinical Service: {effectiveConfig.chartedUnits}u {effectiveConfig.productType}
                    </div>
                    <div className="waterfall-detail">
                      List rate {formatMoney(effectiveConfig.listUnitPriceCents)}/u
                      {effectiveConfig.clinicalToBotoxRatio > 1
                        ? ` (${effectiveConfig.clinicalToBotoxRatio}:1 clinical reference only, billed 1:1 per charted unit)`
                        : ''}
                    </div>
                  </div>
                  <div className="waterfall-amount">{formatMoney(result.grossServiceCents)}</div>
                </div>

                {result.grossRetailCents > 0 && (
                  <div className="waterfall-row subtotal">
                    <div>
                      <div className="waterfall-label">
                        Retail: {effectiveConfig.retailItemName ?? 'Skincare Retail'}
                      </div>
                      <div className="waterfall-detail">
                        Eligible for {effectiveConfig.membershipTier}{' '}
                        {effectiveConfig.membershipDiscountPct}% member discount
                      </div>
                    </div>
                    <div className="waterfall-amount">{formatMoney(result.grossRetailCents)}</div>
                  </div>
                )}

                {result.grossGiftCardCents > 0 && (
                  <div className="waterfall-row subtotal">
                    <div>
                      <div className="waterfall-label">Gift Card Purchase (Stored Value)</div>
                      <div className="waterfall-detail">
                        Deferred liability, strictly excluded from membership discounts
                      </div>
                    </div>
                    <div className="waterfall-amount">{formatMoney(result.grossGiftCardCents)}</div>
                  </div>
                )}

                <div className="waterfall-row subtotal">
                  <div>
                    <div className="waterfall-label">Gross Ticket Subtotal</div>
                    <div className="waterfall-detail">
                      {result.bankedUnitsRedeemed}u covered by tox banks, {result.outOfPocketUnits}u
                      out of pocket
                    </div>
                  </div>
                  <div className="waterfall-amount">{formatMoney(grossSubtotalCents)}</div>
                </div>

                {result.bankBreakdown.map((bank, idx) => (
                  <div key={bank.bankId} className="waterfall-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="badge badge-accent">Bank #{idx + 1} FIFO</span>
                        <span className="waterfall-label">
                          {bank.packageName} ({bank.unitsUsed}u redeemed)
                        </span>
                      </div>
                      <div className="waterfall-detail">
                        Ledger {bank.bankId}, {bank.remainingAfter}u remaining after visit,{' '}
                        {formatMoney(bank.prepaidValueCents)} prepaid deferred value recognized
                      </div>
                    </div>
                    <div className="waterfall-amount text-sage">
                      -{formatMoney(bank.unitsUsed * effectiveConfig.listUnitPriceCents)}
                    </div>
                  </div>
                ))}

                {result.tenders
                  .filter((t) => t.category !== 'tox_bank')
                  .map((line) => {
                    const isFinalCard = line.category === 'card_on_file';
                    return (
                      <div
                        key={`${line.category}-${line.label}`}
                        className={`waterfall-row ${isFinalCard ? 'total' : ''}`}
                      >
                        <div>
                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                          >
                            <span className={`badge ${getTenderBadgeTone(line.category)}`}>
                              {getTenderCategoryLabel(line.category)}
                            </span>
                            <span className="waterfall-label">{line.label}</span>
                          </div>
                          <div className="waterfall-detail">{line.detail}</div>
                        </div>
                        <div
                          className={`waterfall-amount ${
                            isFinalCard ? '' : 'text-sage'
                          }`}
                        >
                          {isFinalCard
                            ? formatMoney(line.amountCents)
                            : `-${formatMoney(line.amountCents)}`}
                        </div>
                      </div>
                    );
                  })}
              </div>

              {result.discountExclusions.length > 0 && (
                <div className="callout callout-amber">
                  <div className="callout-title">
                    <ShieldCheck size={15} />
                    Discount Exclusions Enforced ({result.discountExclusions.length})
                  </div>
                  <div className="callout-body stack-sm" style={{ gap: 4 }}>
                    {result.discountExclusions.map((note, idx) => (
                      <div key={idx}>{note}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>

          {refundResult && (
            <section className="card">
              <div className="card-header">
                <div>
                  <span className="section-eyebrow">
                    <RotateCcw size={13} />
                    Live Partial Refund Ledger
                  </span>
                  <h2 className="section-title">
                    Refund Adjustment ({refundResult.refundedUnits}u
                    {hasRetailToRefund ? ' + Retail' : ''})
                  </h2>
                </div>
                <span className="badge badge-sage">Bank &amp; Payroll Reconciled</span>
              </div>
              <div className="card-body">
                <div className="metric-grid">
                  <div className="metric-tile">
                    <span className="metric-label">Units Restored to Bank</span>
                    <span className="metric-value text-sage">
                      {refundResult.restoredToBankId ? `${Math.min(refundResult.refundedUnits, result.bankedUnitsRedeemed)}u` : '0u'}
                    </span>
                    <span className="metric-sub mono">
                      {refundResult.restoredToBankId
                        ? `${refundResult.restoredToBankId} -> ${refundResult.bankRemainingAfterRefund}u left`
                        : 'No tox bank used'}
                    </span>
                  </div>
                  <div className="metric-tile">
                    <span className="metric-label">Cash Refund to Card</span>
                    <span className="metric-value">
                      {formatMoney(refundResult.refundedCashCents)}
                    </span>
                    <span className="metric-sub">Net of member discount</span>
                  </div>
                  <div className="metric-tile">
                    <span className="metric-label">Commission Clawback</span>
                    <span className="metric-value text-crimson">
                      -{formatMoney(refundResult.commissionClawbackCents)}
                    </span>
                    <span className="metric-sub">
                      {commissionMode === 'accrual_at_redemption' ? 'Accrual' : 'Cash'} &middot;{' '}
                      {commissionTierMode}
                    </span>
                  </div>
                </div>
                <div className="callout callout-sage">
                  <div className="callout-title">Ledger Adjustment Summary</div>
                  <div className="callout-body">{refundResult.explanation}</div>
                </div>
              </div>
            </section>
          )}

          <section className="script-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <span className="section-eyebrow">
                  <Sparkles size={13} />
                  Front-Desk Plain-English Script
                </span>
                <h3 className="card-title-sm">Ready to read aloud at checkout</h3>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleCopyScript()}
              >
                {copiedScript ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedScript ? 'Copied' : 'Copy Script'}</span>
              </button>
            </div>
            <p className="script-quote">{result.frontDeskScript}</p>
          </section>
        </div>

        {/* RIGHT COLUMN: FEFO Lot Ledger + Naive Bug Comparison + Commission Attribution */}
        <div className="stack-md">
          <section className="card">
            <div className="card-header">
              <div>
                <span className="section-eyebrow">
                  <Layers size={13} />
                  FEFO Lot Ledger &amp; Bug Guard
                </span>
                <h2 className="section-title">Lot {effectiveConfig.lotNumber}</h2>
              </div>
              {effectiveConfig.alreadyDeductedAtChart ? (
                <span className="badge badge-sage">
                  <CheckCircle2 size={12} />
                  Chart Ledger Matched (0u extra)
                </span>
              ) : (
                <span className="badge badge-accent">
                  Physical Draw: {result.physicalLotDeductedUnits}u
                </span>
              )}
            </div>

            <div className="card-body">
              <div className="inspector-list">
                <div className="inspector-row">
                  <div>
                    <div className="inspector-title">Starting Vial Balance</div>
                    <div className="muted-xs">Lot {effectiveConfig.lotNumber} before POS commit</div>
                  </div>
                  <span className="badge badge-neutral mono">
                    {effectiveConfig.lotStartingUnits}u
                  </span>
                </div>
                <div className="inspector-row">
                  <div>
                    <div className="inspector-title">POS Physical Deduction</div>
                    <div className="muted-xs">
                      {effectiveConfig.alreadyDeductedAtChart
                        ? 'Skipped because chart signing already committed this ledger key'
                        : effectiveConfig.clinicalToBotoxRatio > 1
                          ? `Deducted 1:1 (${effectiveConfig.chartedUnits}u actual draw, not divided by ${effectiveConfig.clinicalToBotoxRatio})`
                          : 'Single atomic deduction against active FEFO lot'}
                    </div>
                  </div>
                  <span className="badge badge-sage mono">-{result.physicalLotDeductedUnits}u</span>
                </div>
                <div className="inspector-row">
                  <div>
                    <div className="inspector-title">Ending Vial Balance</div>
                    <div className="muted-xs">Post-checkout inventory count</div>
                  </div>
                  <span className="badge badge-accent mono">{result.lotRemainingAfter}u</span>
                </div>
              </div>

              <div className="stack-sm">
                <span className="section-eyebrow">
                  <AlertTriangle size={13} />
                  {result.naiveBugComparison.label}
                </span>
                <div className="compare-grid">
                  <div className="compare-box guarded">
                    <span className="control-label text-sage">Guarded Engine</span>
                    <div className="compare-value text-sage">
                      {result.physicalLotDeductedUnits}u lot / {formatMoney(guardedComparableCents)}
                    </div>
                    <span className="muted-xs">
                      Lot ending at {result.lotRemainingAfter}u with zero leakage
                    </span>
                  </div>

                  <div className="compare-box naive">
                    <span className="control-label text-crimson">Naive POS Bug</span>
                    <div className="compare-value text-crimson">
                      {result.naiveBugComparison.naiveLotDeductedUnits}u lot /{' '}
                      {formatMoney(result.naiveBugComparison.naiveBilledCents)}
                    </div>
                    <span className="muted-xs">
                      {lotDeltaUnits > 0 ? `${lotDeltaUnits}u lot drift` : '0u lot drift'}
                      {billingDeltaCents > 0
                        ? ` · ${formatMoney(billingDeltaCents)} billing error`
                        : ''}
                    </span>
                  </div>
                </div>

                <div className="callout callout-crimson">
                  <div className="callout-title">What the naive implementation gets wrong</div>
                  <div className="callout-body">{result.naiveBugComparison.errorSummary}</div>
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <span className="section-eyebrow">
                  <Award size={13} />
                  Injector Payroll Attribution
                </span>
                <h2 className="section-title">Commission Calculation</h2>
              </div>
              <span className="badge badge-sage mono">{formatMoney(result.commissionCents)}</span>
            </div>

            <div className="card-body">
              <div className="metric-grid">
                <div className="metric-tile">
                  <span className="metric-label">Attributed Commission</span>
                  <span className="metric-value text-sage">
                    {formatMoney(result.commissionCents)}
                  </span>
                  <span className="metric-sub">
                    {commissionMode === 'accrual_at_redemption'
                      ? 'Accrual at redemption'
                      : 'Cash at sale'}
                  </span>
                </div>
                <div className="metric-tile">
                  <span className="metric-label">Prior MTD Volume</span>
                  <span className="metric-value">
                    {formatMoney(effectiveConfig.providerPriorMonthSalesCents)}
                  </span>
                  <span className="metric-sub">
                    Curve: {commissionTierMode === 'graduated' ? 'Graduated' : 'Stepwise'} (10/15/20%)
                  </span>
                </div>
              </div>

              <div className="stack-sm" style={{ gap: 6 }}>
                <span className="control-label">Exact Attribution Formula</span>
                <div className="code-block">{result.commissionFormula}</div>
              </div>

              <div className="callout">
                <div className="callout-title">Tier Rule Note</div>
                <div className="callout-body">
                  Graduated tiers apply 10% up to $20,000, 15% from $20,000 to $35,000, and 20%
                  above $35,000 strictly to marginal dollars inside each bracket. Stepwise mode
                  applies the ending bracket rate to the full visit base.
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default CheckoutTab;
