import type {
  CheckoutResult,
  CheckoutScenarioConfig,
  CommissionTierMode,
  RefundResult,
  TenderLine,
} from './types';

const TIER_1_CAP_CENTS = 2_000_000; // $20,000.00
const TIER_2_CAP_CENTS = 3_500_000; // $35,000.00
const TIER_1_RATE = 0.1;
const TIER_2_RATE = 0.15;
const TIER_3_RATE = 0.2;

function formatCurrency(cents: number): string {
  const abs = Math.abs(cents);
  const formatted = `$${(abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return cents < 0 ? `-${formatted}` : formatted;
}

function computeTieredCommission(
  priorSalesCents: number,
  baseCents: number,
  tierMode: CommissionTierMode,
): { commissionCents: number; tierBreakdown: string } {
  if (baseCents <= 0) {
    return {
      commissionCents: 0,
      tierBreakdown: '$0.00 commissionable base -> $0.00',
    };
  }

  const start = Math.max(0, priorSalesCents);
  const end = start + baseCents;

  if (tierMode === 'stepwise') {
    const rate =
      end > TIER_2_CAP_CENTS
        ? TIER_3_RATE
        : end > TIER_1_CAP_CENTS
          ? TIER_2_RATE
          : TIER_1_RATE;
    const pctLabel = `${Math.round(rate * 100)}%`;
    const commissionCents = Math.round(baseCents * rate);
    return {
      commissionCents,
      tierBreakdown: `Stepwise (${formatCurrency(start)} + ${formatCurrency(baseCents)} = ${formatCurrency(end)} -> ${pctLabel} on entire ${formatCurrency(baseCents)} = ${formatCurrency(commissionCents)})`,
    };
  }

  // Graduated marginal tiers: 10% up to $20k, 15% $20k-$35k, 20% >$35k
  const t1 = Math.max(0, Math.min(end, TIER_1_CAP_CENTS) - Math.min(start, TIER_1_CAP_CENTS));
  const t2 = Math.max(
    0,
    Math.min(end, TIER_2_CAP_CENTS) - Math.max(Math.min(start, TIER_2_CAP_CENTS), TIER_1_CAP_CENTS),
  );
  const t3 = Math.max(0, end - Math.max(start, TIER_2_CAP_CENTS));

  const commissionCents = Math.round(t1 * TIER_1_RATE + t2 * TIER_2_RATE + t3 * TIER_3_RATE);
  const parts: string[] = [];
  if (t1 > 0) parts.push(`10% × ${formatCurrency(t1)}`);
  if (t2 > 0) parts.push(`15% × ${formatCurrency(t2)}`);
  if (t3 > 0) parts.push(`20% × ${formatCurrency(t3)}`);

  return {
    commissionCents,
    tierBreakdown: `Graduated (${parts.join(' + ')} = ${formatCurrency(commissionCents)})`,
  };
}

export const CHECKOUT_SCENARIOS: CheckoutScenarioConfig[] = [
  {
    id: 'split-tox-bank-vip',
    title: '54u Botox Across Two Tox Banks + GLOW VIP + Retail + Gift Card',
    subtitle:
      'FIFO multi-bank redemption (40u + 14u), GLOW VIP 15% exclusion on banked units & gift cards, deposit + gift card tender waterfall',
    patientName: 'Maya Lin (GLOW VIP)',
    membershipTier: 'GLOW VIP',
    membershipDiscountPct: 15,
    productType: 'Botox',
    chartedUnits: 54,
    listUnitPriceCents: 1400,
    clinicalToBotoxRatio: 1,
    lotNumber: 'BTX-2609A',
    lotStartingUnits: 64,
    toxBanks: [
      {
        id: 'BANK-BTX-01',
        packageName: '50 Units Botox Pack',
        product: 'Botox',
        purchasedDate: '2026-06-14',
        initialUnits: 50,
        remainingUnits: 40,
        unitCostCents: 1150,
      },
      {
        id: 'BANK-BTX-02',
        packageName: '100 Units Botox Package',
        product: 'Botox',
        purchasedDate: '2026-10-02',
        initialUnits: 100,
        remainingUnits: 100,
        unitCostCents: 1169,
      },
    ],
    retailItemName: 'SkinCeuticals C E Ferulic',
    retailPriceCents: 18200,
    giftCardPurchaseCents: 10000,
    existingDepositCents: 2500,
    giftCardBalanceCents: 5000,
    walletBalanceCents: 0,
    alreadyDeductedAtChart: false,
    providerPriorMonthSalesCents: 1_960_000,
    commissionMode: 'accrual_at_redemption',
    commissionTierMode: 'graduated',
  },
  {
    id: 'dysport-ratio-trap',
    title: 'Dysport 90u Visit (3:1 Clinical Ratio Billing & Lot Trap)',
    subtitle:
      'Guards against dividing Dysport units by 3:1 clinical-to-Botox ratio — prevents $270 under-billing & 60u untracked shrinkage in DYS-2608C',
    patientName: 'Camila Reyes (GLOW PREMIUM)',
    membershipTier: 'GLOW PREMIUM',
    membershipDiscountPct: 10,
    productType: 'Dysport',
    chartedUnits: 90,
    listUnitPriceCents: 450,
    clinicalToBotoxRatio: 3,
    lotNumber: 'DYS-2608C',
    lotStartingUnits: 210,
    toxBanks: [],
    existingDepositCents: 5000,
    giftCardBalanceCents: 0,
    walletBalanceCents: 0,
    alreadyDeductedAtChart: false,
    providerPriorMonthSalesCents: 2_100_000,
    commissionMode: 'accrual_at_redemption',
    commissionTierMode: 'graduated',
  },
  {
    id: 'chart-checkout-dedupe',
    title: 'Chart-First vs. Checkout-First Idempotent Lot Deduction',
    subtitle:
      'Injector already signed 32u Botox chart (lot BTX-2609A at 68u) — POS sees chart ledger key and deducts 0u extra',
    patientName: 'Elena Alvarez (GLOW PREMIUM)',
    membershipTier: 'GLOW PREMIUM',
    membershipDiscountPct: 10,
    productType: 'Botox',
    chartedUnits: 32,
    listUnitPriceCents: 1400,
    clinicalToBotoxRatio: 1,
    lotNumber: 'BTX-2609A',
    lotStartingUnits: 68,
    toxBanks: [],
    existingDepositCents: 2500,
    giftCardBalanceCents: 0,
    walletBalanceCents: 0,
    alreadyDeductedAtChart: true,
    providerPriorMonthSalesCents: 1_850_000,
    commissionMode: 'accrual_at_redemption',
    commissionTierMode: 'graduated',
  },
  {
    id: 'partial-refund-restore',
    title: 'Multi-Tender Partial Refund + Tox Bank Restore & Clawback',
    subtitle:
      '40u redeemed from 100 Units Botox Package + EltaMD UV Clear SPF 46 ($39) — 10u adjustment restores units to bank & claws back commission',
    patientName: 'Jordan Park (GLOW VIP)',
    membershipTier: 'GLOW VIP',
    membershipDiscountPct: 15,
    productType: 'Botox',
    chartedUnits: 40,
    listUnitPriceCents: 1400,
    clinicalToBotoxRatio: 1,
    lotNumber: 'BTX-2609A',
    lotStartingUnits: 64,
    toxBanks: [
      {
        id: 'BANK-BTX-100',
        packageName: '100 Units Botox Package',
        product: 'Botox',
        purchasedDate: '2026-09-15',
        initialUnits: 100,
        remainingUnits: 100,
        unitCostCents: 1169,
      },
    ],
    retailItemName: 'EltaMD UV Clear SPF 46',
    retailPriceCents: 3900,
    existingDepositCents: 0,
    giftCardBalanceCents: 0,
    walletBalanceCents: 0,
    alreadyDeductedAtChart: false,
    providerPriorMonthSalesCents: 2_200_000,
    commissionMode: 'accrual_at_redemption',
    commissionTierMode: 'graduated',
  },
];

export function computeCheckout(config: CheckoutScenarioConfig): CheckoutResult {
  // 1. FIFO redemption across matching tox banks (oldest purchasedDate first)
  const matchingBanks = [...config.toxBanks]
    .filter((b) => b.product === config.productType && b.remainingUnits > 0)
    .sort((a, b) => a.purchasedDate.localeCompare(b.purchasedDate));

  let unitsRemainingToCover = Math.max(0, config.chartedUnits);
  const bankBreakdown: CheckoutResult['bankBreakdown'] = [];

  for (const bank of matchingBanks) {
    if (unitsRemainingToCover <= 0) break;
    const unitsUsed = Math.min(unitsRemainingToCover, bank.remainingUnits);
    if (unitsUsed <= 0) continue;
    bankBreakdown.push({
      bankId: bank.id,
      packageName: bank.packageName,
      unitsUsed,
      remainingAfter: bank.remainingUnits - unitsUsed,
      prepaidValueCents: unitsUsed * bank.unitCostCents,
    });
    unitsRemainingToCover -= unitsUsed;
  }

  const bankedUnitsRedeemed = bankBreakdown.reduce((sum, b) => sum + b.unitsUsed, 0);
  const totalBankPrepaidValueCents = bankBreakdown.reduce(
    (sum, b) => sum + b.prepaidValueCents,
    0,
  );
  const outOfPocketUnits = Math.max(0, config.chartedUnits - bankedUnitsRedeemed);

  // 2. Gross amounts — NEVER divide chartedUnits by clinicalToBotoxRatio
  const grossServiceCents = config.chartedUnits * config.listUnitPriceCents;
  const bankedListValueCents = bankedUnitsRedeemed * config.listUnitPriceCents;
  const outOfPocketServiceCents = outOfPocketUnits * config.listUnitPriceCents;
  const grossRetailCents = config.retailPriceCents ?? 0;
  const grossGiftCardCents = config.giftCardPurchaseCents ?? 0;

  // 3. Membership discount applies ONLY to outOfPocketServiceCents + grossRetailCents
  const discountExclusions: string[] = [];
  if (config.membershipDiscountPct > 0 && bankedUnitsRedeemed > 0) {
    discountExclusions.push(
      `${bankedUnitsRedeemed}u ${config.productType} redeemed from Tox Bank excluded from ${config.membershipTier} ${config.membershipDiscountPct}% discount (already prepaid at package rate).`,
    );
  }
  if (config.membershipDiscountPct > 0 && grossGiftCardCents > 0) {
    discountExclusions.push(
      `${formatCurrency(grossGiftCardCents)} Gift Card purchase excluded from ${config.membershipTier} ${config.membershipDiscountPct}% discount (stored-value liability cannot be discounted).`,
    );
  }

  const serviceDiscountCents =
    config.membershipDiscountPct > 0
      ? Math.round((outOfPocketServiceCents * config.membershipDiscountPct) / 100)
      : 0;
  const retailDiscountCents =
    config.membershipDiscountPct > 0
      ? Math.round((grossRetailCents * config.membershipDiscountPct) / 100)
      : 0;
  const membershipDiscountCents = serviceDiscountCents + retailDiscountCents;

  // 4. Deterministic tender waterfall:
  //    (1) Tox Bank -> (2) Membership discount -> (3) Deposit -> (4) Gift card -> (5) Wallet -> (6) Card on File
  const tenders: TenderLine[] = [];

  if (bankedUnitsRedeemed > 0) {
    const bankDetail = bankBreakdown
      .map(
        (b) =>
          `${b.unitsUsed}u from ${b.packageName} (${b.remainingAfter}u left, ${formatCurrency(b.prepaidValueCents)} prepaid)`,
      )
      .join(' + ');
    tenders.push({
      label: `Tox Bank Redemption (${bankedUnitsRedeemed}u ${config.productType})`,
      category: 'tox_bank',
      amountCents: bankedListValueCents,
      detail: `${bankDetail}; ${formatCurrency(totalBankPrepaidValueCents)} deferred revenue recognized vs. ${formatCurrency(bankedListValueCents)} list price`,
    });
  }

  if (membershipDiscountCents > 0) {
    const eligibleParts: string[] = [];
    if (outOfPocketServiceCents > 0) {
      eligibleParts.push(`${outOfPocketUnits}u OOP service (${formatCurrency(outOfPocketServiceCents)})`);
    }
    if (grossRetailCents > 0) {
      eligibleParts.push(`${config.retailItemName ?? 'Retail'} (${formatCurrency(grossRetailCents)})`);
    }
    tenders.push({
      label: `${config.membershipTier} (${config.membershipDiscountPct}% Member Savings)`,
      category: 'membership_discount',
      amountCents: membershipDiscountCents,
      detail: `Applied strictly to eligible items: ${eligibleParts.join(' + ')}`,
    });
  }

  let remainingDueCents = Math.max(
    0,
    outOfPocketServiceCents + grossRetailCents - membershipDiscountCents + grossGiftCardCents,
  );

  const depositAppliedCents = Math.min(remainingDueCents, Math.max(0, config.existingDepositCents));
  remainingDueCents -= depositAppliedCents;
  if (depositAppliedCents > 0) {
    tenders.push({
      label: 'Existing Booking Deposit',
      category: 'deposit',
      amountCents: depositAppliedCents,
      detail: `Pre-collected booking deposit released against today's invoice`,
    });
  }

  const giftCardAppliedCents = Math.min(
    remainingDueCents,
    Math.max(0, config.giftCardBalanceCents),
  );
  remainingDueCents -= giftCardAppliedCents;
  if (giftCardAppliedCents > 0) {
    tenders.push({
      label: 'Gift Card Balance',
      category: 'gift_card',
      amountCents: giftCardAppliedCents,
      detail: `Stored gift card balance applied (${formatCurrency(config.giftCardBalanceCents - giftCardAppliedCents)} remaining)`,
    });
  }

  const walletAppliedCents = Math.min(remainingDueCents, Math.max(0, config.walletBalanceCents));
  remainingDueCents -= walletAppliedCents;
  if (walletAppliedCents > 0) {
    tenders.push({
      label: 'Patient Wallet Balance',
      category: 'wallet',
      amountCents: walletAppliedCents,
      detail: `Account wallet credit applied (${formatCurrency(config.walletBalanceCents - walletAppliedCents)} remaining)`,
    });
  }

  const patientOwesCardCents = remainingDueCents;
  tenders.push({
    label: 'Card on File (Remaining Balance)',
    category: 'card_on_file',
    amountCents: patientOwesCardCents,
    detail:
      patientOwesCardCents === 0
        ? 'Fully covered by prepaid banks, membership savings, and credits'
        : `Final net balance charged to patient card on file`,
  });

  // 5. Physical lot deduction (idempotent with chart ledger key)
  const physicalLotDeductedUnits = config.alreadyDeductedAtChart ? 0 : config.chartedUnits;
  const lotRemainingAfter = Math.max(0, config.lotStartingUnits - physicalLotDeductedUnits);

  // 6. Naive bug comparison illustrating the exact failure mode
  let naiveBugComparison: CheckoutResult['naiveBugComparison'];
  if (config.clinicalToBotoxRatio > 1) {
    const naiveUnits = Math.round(config.chartedUnits / config.clinicalToBotoxRatio);
    const naiveBilledCents = naiveUnits * config.listUnitPriceCents;
    const lostRevenueCents = grossServiceCents - naiveBilledCents;
    const untrackedUnits = config.chartedUnits - naiveUnits;
    naiveBugComparison = {
      label: `3:1 Dysport Clinical-to-Billing Ratio Bug`,
      naiveLotDeductedUnits: naiveUnits,
      naiveBilledCents,
      errorSummary: `Divided ${config.chartedUnits}u ${config.productType} by ${config.clinicalToBotoxRatio}:1 ratio -> billed ${naiveUnits}u (${formatCurrency(naiveBilledCents)} instead of ${formatCurrency(grossServiceCents)}, losing ${formatCurrency(lostRevenueCents)} gross revenue) and deducted only ${naiveUnits}u from ${config.lotNumber} (${untrackedUnits}u untracked stock shrinkage).`,
    };
  } else if (config.alreadyDeductedAtChart) {
    const doubleDeductedRemaining = Math.max(0, config.lotStartingUnits - config.chartedUnits);
    naiveBugComparison = {
      label: `Chart + Checkout Double Lot Deduction Bug`,
      naiveLotDeductedUnits: config.chartedUnits,
      naiveBilledCents: patientOwesCardCents,
      errorSummary: `Ignored existing chart ledger deduction and deducted ${config.chartedUnits}u from ${config.lotNumber} a second time (${config.lotStartingUnits}u -> ${doubleDeductedRemaining}u instead of ${lotRemainingAfter}u), creating ${config.chartedUnits}u phantom shrinkage.`,
    };
  } else if (grossGiftCardCents > 0 && config.membershipDiscountPct > 0) {
    const giftCardOverDiscountCents = Math.round(
      (grossGiftCardCents * config.membershipDiscountPct) / 100,
    );
    naiveBugComparison = {
      label: `Gift Card ${config.membershipDiscountPct}% Membership Over-Discount Bug`,
      naiveLotDeductedUnits: physicalLotDeductedUnits,
      naiveBilledCents: Math.max(0, patientOwesCardCents - giftCardOverDiscountCents),
      errorSummary: `Blindly applied ${config.membershipTier} ${config.membershipDiscountPct}% discount to the ${formatCurrency(grossGiftCardCents)} gift card purchase (-${formatCurrency(giftCardOverDiscountCents)} immediate arbitrage loss) instead of scoping discounts to eligible service/retail.`,
    };
  } else {
    const lastBank = bankBreakdown.length > 0 ? bankBreakdown[bankBreakdown.length - 1] : null;
    const lastBankName = lastBank ? lastBank.packageName : 'prepaid tox bank';
    const sampleRefundUnits = Math.min(10, bankedUnitsRedeemed);
    const sampleUnitCost =
      lastBank && lastBank.unitsUsed > 0
        ? Math.round(lastBank.prepaidValueCents / lastBank.unitsUsed)
        : config.listUnitPriceCents;
    const unRestoredLiabilityCents = sampleRefundUnits * sampleUnitCost;
    naiveBugComparison = {
      label: `Un-Restored Bank Units on Partial Refund Bug`,
      naiveLotDeductedUnits: physicalLotDeductedUnits,
      naiveBilledCents: patientOwesCardCents + unRestoredLiabilityCents,
      errorSummary: `Naive refund path fails to restore ${sampleRefundUnits}u (${formatCurrency(unRestoredLiabilityCents)} deferred liability) back into ${lastBankName} and misses proportional injector commission clawback.`,
    };
  }

  // 7. Injector commission computation (accrual_at_redemption vs cash_at_sale; graduated vs stepwise)
  const netOutOfPocketServiceCents = outOfPocketServiceCents - serviceDiscountCents;
  const netRetailCents = grossRetailCents - retailDiscountCents;

  const commissionableBaseCents =
    config.commissionMode === 'accrual_at_redemption'
      ? totalBankPrepaidValueCents + netOutOfPocketServiceCents + netRetailCents
      : netOutOfPocketServiceCents + netRetailCents;

  const { commissionCents, tierBreakdown } = computeTieredCommission(
    config.providerPriorMonthSalesCents,
    commissionableBaseCents,
    config.commissionTierMode,
  );

  const modeDescription =
    config.commissionMode === 'accrual_at_redemption'
      ? `Accrual at redemption: ${formatCurrency(totalBankPrepaidValueCents)} redeemed bank value + ${formatCurrency(netOutOfPocketServiceCents)} net OOP service${netRetailCents > 0 ? ` + ${formatCurrency(netRetailCents)} net retail` : ''}`
      : `Cash at sale: ${formatCurrency(netOutOfPocketServiceCents)} net OOP service${netRetailCents > 0 ? ` + ${formatCurrency(netRetailCents)} net retail` : ''} (prior prepaid bank value excluded)`;

  const commissionFormula = `${modeDescription} = ${formatCurrency(commissionableBaseCents)} base | ${tierBreakdown}`;

  // 8. Front-desk plain-English checkout script
  const scriptParts: string[] = [];
  if (bankedUnitsRedeemed > 0) {
    const bankSummary = bankBreakdown
      .map((b) => `${b.unitsUsed}u from your ${b.packageName} (${b.remainingAfter}u remaining)`)
      .join(' and ');
    scriptParts.push(`We covered ${bankedUnitsRedeemed}u of ${config.productType} using ${bankSummary}.`);
  } else {
    scriptParts.push(
      `Today's ${config.chartedUnits}u ${config.productType} treatment is ${formatCurrency(grossServiceCents)}.`,
    );
  }
  if (membershipDiscountCents > 0) {
    scriptParts.push(
      `Your ${config.membershipTier} ${config.membershipDiscountPct}% discount saved ${formatCurrency(membershipDiscountCents)} on eligible items${grossGiftCardCents > 0 ? ' (gift cards are excluded)' : ''}.`,
    );
  }
  if (depositAppliedCents > 0) {
    scriptParts.push(`We applied your ${formatCurrency(depositAppliedCents)} booking deposit.`);
  }
  if (giftCardAppliedCents > 0) {
    scriptParts.push(`We applied ${formatCurrency(giftCardAppliedCents)} from your gift card balance.`);
  }
  if (walletAppliedCents > 0) {
    scriptParts.push(`We applied ${formatCurrency(walletAppliedCents)} from your wallet balance.`);
  }
  scriptParts.push(
    patientOwesCardCents > 0
      ? `Your remaining balance due on card on file is ${formatCurrency(patientOwesCardCents)}.`
      : `Your remaining balance today is $0.00.`,
  );

  return {
    grossServiceCents,
    grossRetailCents,
    grossGiftCardCents,
    bankedUnitsRedeemed,
    bankBreakdown,
    outOfPocketUnits,
    membershipDiscountCents,
    discountExclusions,
    tenders,
    patientOwesCardCents,
    physicalLotDeductedUnits,
    lotRemainingAfter,
    naiveBugComparison,
    commissionCents,
    commissionFormula,
    frontDeskScript: scriptParts.join(' '),
  };
}

export function computePartialRefund(
  config: CheckoutScenarioConfig,
  result: CheckoutResult,
  refundUnits: number,
  refundRetail: boolean,
): RefundResult {
  const clampedRefundUnits = Math.max(0, Math.min(refundUnits, config.chartedUnits));
  const restoredBankUnits = Math.min(clampedRefundUnits, result.bankedUnitsRedeemed);
  const lastBank =
    result.bankBreakdown.length > 0
      ? result.bankBreakdown[result.bankBreakdown.length - 1]
      : null;

  const restoredToBankId = restoredBankUnits > 0 && lastBank ? lastBank.bankId : null;
  const bankRemainingAfterRefund = lastBank
    ? lastBank.remainingAfter + restoredBankUnits
    : 0;

  // Compute prepaid deferred liability restored across redeemed banks (LIFO from last-used bank)
  let remainingBankUnitsToValue = restoredBankUnits;
  let restoredPrepaidValueCents = 0;
  for (let i = result.bankBreakdown.length - 1; i >= 0 && remainingBankUnitsToValue > 0; i--) {
    const bankLine = result.bankBreakdown[i];
    const unitsFromThisBank = Math.min(remainingBankUnitsToValue, bankLine.unitsUsed);
    const unitCostCents =
      bankLine.unitsUsed > 0 ? Math.round(bankLine.prepaidValueCents / bankLine.unitsUsed) : 0;
    restoredPrepaidValueCents += unitsFromThisBank * unitCostCents;
    remainingBankUnitsToValue -= unitsFromThisBank;
  }

  // Out-of-pocket units refund (net of membership discount)
  const refundedOopUnits = Math.max(0, clampedRefundUnits - restoredBankUnits);
  const grossOopRefundCents = refundedOopUnits * config.listUnitPriceCents;
  const oopDiscountCents =
    config.membershipDiscountPct > 0
      ? Math.round((grossOopRefundCents * config.membershipDiscountPct) / 100)
      : 0;
  const netOopRefundCents = grossOopRefundCents - oopDiscountCents;

  // Retail refund (net of membership discount)
  const retailDiscountCents =
    config.membershipDiscountPct > 0
      ? Math.round((result.grossRetailCents * config.membershipDiscountPct) / 100)
      : 0;
  const netRetailRefundCents = refundRetail ? result.grossRetailCents - retailDiscountCents : 0;

  const refundedCashCents = netOopRefundCents + netRetailRefundCents;

  // Proportional commission clawback
  const totalBankPrepaidValueCents = result.bankBreakdown.reduce(
    (sum, b) => sum + b.prepaidValueCents,
    0,
  );
  const originalOopGrossCents = result.outOfPocketUnits * config.listUnitPriceCents;
  const originalOopNetCents =
    originalOopGrossCents -
    (config.membershipDiscountPct > 0
      ? Math.round((originalOopGrossCents * config.membershipDiscountPct) / 100)
      : 0);
  const originalNetRetailCents = result.grossRetailCents - retailDiscountCents;

  const originalBaseCents =
    config.commissionMode === 'accrual_at_redemption'
      ? totalBankPrepaidValueCents + originalOopNetCents + originalNetRetailCents
      : originalOopNetCents + originalNetRetailCents;

  const reversedBaseCents =
    config.commissionMode === 'accrual_at_redemption'
      ? restoredPrepaidValueCents + netOopRefundCents + netRetailRefundCents
      : netOopRefundCents + netRetailRefundCents;

  const remainingBaseCents = Math.max(0, originalBaseCents - reversedBaseCents);
  const { commissionCents: commissionAfterRefund } = computeTieredCommission(
    config.providerPriorMonthSalesCents,
    remainingBaseCents,
    config.commissionTierMode,
  );
  const commissionClawbackCents = Math.max(0, result.commissionCents - commissionAfterRefund);

  const parts: string[] = [];
  if (restoredBankUnits > 0 && lastBank) {
    parts.push(
      `Restored ${restoredBankUnits}u (${formatCurrency(restoredPrepaidValueCents)} deferred liability) back into ${lastBank.packageName} (${lastBank.remainingAfter}u -> ${bankRemainingAfterRefund}u).`,
    );
  }
  if (refundedOopUnits > 0) {
    parts.push(
      `Refunded ${refundedOopUnits}u out-of-pocket service (${formatCurrency(netOopRefundCents)} net of discount) to card.`,
    );
  }
  if (refundRetail && result.grossRetailCents > 0) {
    parts.push(
      `Refunded ${config.retailItemName ?? 'retail item'} at ${formatCurrency(netRetailRefundCents)} net of ${config.membershipDiscountPct}% discount.`,
    );
  }
  parts.push(
    `Clawed back ${formatCurrency(commissionClawbackCents)} from injector commission (${config.commissionMode}, ${config.commissionTierMode}).`,
  );

  return {
    refundedUnits: clampedRefundUnits,
    restoredToBankId,
    bankRemainingAfterRefund,
    refundedCashCents,
    commissionClawbackCents,
    explanation: parts.join(' '),
  };
}
