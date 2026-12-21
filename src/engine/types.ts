export type LocationId = 'main-street' | 'downtown';

export type McpLayer = 'CONFIG_MCP' | 'CLINICAL_MCP';

export type McpToolName =
  | 'get_catalog'
  | 'update_service_settings'
  | 'list_membership_tiers'
  | 'get_par_thresholds'
  | 'read_patient_cohort'
  | 'hold_appointment_slot'
  | 'queue_patient_sms'
  | 'deduct_inventory_fefo'
  | 'create_supplier_po'
  | 'request_spakinect_gfe'
  | 'apply_courtesy_credit'
  | 'flag_consent_gate';

export interface McpInvocation {
  id: string;
  timestamp: string;
  layer: McpLayer;
  tool: McpToolName;
  touchesPhi: boolean;
  allowed: boolean;
  statusCode: 200 | 403;
  summary: string;
  redactedPayload: string;
}

export interface ToxBank {
  id: string;
  packageName: string;
  product: 'Botox' | 'Dysport';
  purchasedDate: string;
  initialUnits: number;
  remainingUnits: number;
  unitCostCents: number;
}

export interface PatientRecord {
  id: string;
  code: string; // e.g., P-101
  initials: string; // PHI-safe display in audit logs
  displayName: string; // Fictional name
  locationId: LocationId;
  timezone: 'America/Los_Angeles' | 'America/New_York';
  localHour: number; // Simulated current local hour (0-23)
  smsOptIn: boolean;
  carePlan: 'Semaglutide 24-wk' | 'Anti-Aging Tox' | 'Hormone Optimization' | 'None';
  daysSinceLastVisit: number;
  purchasedPackage: string | null;
  membershipTier: 'GLOW VIP' | 'GLOW PREMIUM' | 'None';
  membershipFrozen: boolean;
  walletCents: number;
  giftCardCents: number;
  gfeStatus: 'valid' | 'expired' | 'missing';
  gfeExpiryDate: string | null;
  marketingPhotoConsent: boolean;
  toxBanks: ToxBank[];
  lastLoopCycleContacted: Record<string, string>; // loopId -> cycleKey
}

export interface ResourceSlot {
  id: string;
  locationId: LocationId;
  dateLabel: string; // e.g., "Mon Dec 21"
  timeLabel: string; // e.g., "10:00 AM"
  providerName: string;
  roomName: string;
  deviceName: string | null; // e.g., "Candela GentleMax Pro"
  serviceType: string;
  durationMinutes: number;
  status: 'open' | 'held' | 'booked' | 'conflict';
  patientId: string | null;
  holdPlanId: string | null;
  autoReleaseHours: number | null;
}

export interface InventoryLot {
  lotNumber: string;
  sku: 'BOTOX_100U' | 'DYSPORT_300U' | 'JUVEDERM_XC';
  productName: string;
  locationId: LocationId;
  expiresOn: string; // ISO YYYY-MM-DD for FEFO sorting
  remainingUnits: number;
  unitLabel: 'u' | 'syringe';
  parMinimumUnits: number;
  clinicalToBotoxRatio: number; // 1 for Botox, 3 for Dysport (NEVER used to divide billing/draw)
  unitWholesaleCents: number;
}

export interface ChartedProcedure {
  chartId: string;
  visitId: string;
  patientId: string;
  providerName: string;
  sku: 'BOTOX_100U' | 'DYSPORT_300U' | 'JUVEDERM_XC';
  productName: string;
  chartedUnits: number;
  locationId: LocationId;
  reconciledLedgerKey: string | null;
  isPackagePurchaseOnly?: boolean; // Banked tox sale = deferred liability, 0 physical deduction
}

export interface QueuedMessage {
  id: string;
  patientId: string;
  patientCode: string;
  planId: string;
  dedupeKey: string;
  bodyPreview: string;
  scheduledForLocal: string;
  deferredForQuietHours: boolean;
  costCents: number;
  status: 'queued_quiet_hours' | 'sent' | 'cancelled';
}

export interface PurchaseOrder {
  id: string;
  planId: string;
  vendor: string;
  sku: string;
  vials: number;
  unitsTotal: number;
  estimatedCostCents: number;
  status: 'draft' | 'voided';
}

export interface GfeRequest {
  id: string;
  planId: string;
  patientId: string;
  partner: 'Spakinect' | 'Qualiphy';
  feeCents: number;
  status: 'requested' | 'cancelled';
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  kind:
    | 'PROPOSE'
    | 'STALE_REJECT'
    | 'APPLY'
    | 'IDEMPOTENT_NOOP'
    | 'UNDO'
    | 'MUTATION'
    | 'MCP_BLOCK'
    | 'BUDGET_BLOCK'
    | 'CLOCK_ADVANCE';
  planId: string | null;
  stateVersionBefore: number;
  stateVersionAfter: number;
  summary: string;
  details: string;
}

export interface ClinicState {
  tenantName: string;
  stateVersion: number;
  stateHash: string;
  simulatedClockLabel: string;
  simulatedHourPT: number; // Pacific Time hour (Beverly Hills & Las Vegas)
  dayIndex: number; // 1, 2, 3 for /loop multi-day simulation
  patients: PatientRecord[];
  slots: ResourceSlot[];
  inventoryLots: InventoryLot[];
  chartedProcedures: ChartedProcedure[];
  queuedMessages: QueuedMessage[];
  purchaseOrders: PurchaseOrder[];
  gfeRequests: GfeRequest[];
  appliedIdempotencyKeys: string[];
  appliedInventoryKeys: string[];
  mcpLog: McpInvocation[];
  auditLog: AuditEntry[];
}

export type ScenarioId =
  | 'goal-glp1-rebook'
  | 'goal-injectable-reconcile'
  | 'goal-resource-gfe-repair'
  | 'loop-daily-recall';

export type ReversibilityKind = 'reversible' | 'time_bounded' | 'irreversible_after_dispatch';

export interface PlannedAction {
  id: string;
  actionType:
    | 'HOLD_SLOT'
    | 'QUEUE_SMS'
    | 'DEDUCT_FEFO_LOT'
    | 'RECORD_DEFERRED_LIABILITY'
    | 'CREATE_DRAFT_PO'
    | 'RESCHEDULE_CONFLICT_SLOT'
    | 'TRIGGER_SPAKINECT_GFE'
    | 'APPLY_CREDIT'
    | 'HOLD_CONSENT_GATE';
  mcpTool: McpToolName;
  targetId: string;
  targetLabel: string;
  beforeSummary: string;
  afterSummary: string;
  costCents: number;
  reversibility: ReversibilityKind;
  reversibilityNote: string;
  patientId?: string;
  slotId?: string;
  newSlotId?: string;
  sku?: InventoryLot['sku'];
  units?: number;
  lotNumber?: string;
  chartId?: string;
  dedupeKey?: string;
  deferredForQuietHours?: boolean;
  scheduledLocalTime?: string;
  smsBody?: string;
}

export interface PlanOptions {
  budgetCapCents: number;
  respectQuietHours: boolean;
  cycleKey?: string; // for /loop
  customInstruction?: string;
}

export interface AgentPlan {
  id: string;
  scenarioId: ScenarioId;
  mode: '/goal' | '/loop';
  title: string;
  prompt: string;
  createdAt: string;
  baseStateVersion: number;
  baseStateHash: string;
  idempotencyKey: string;
  cycleKey?: string;
  summaryWhat: string;
  summaryWho: string;
  estimatedCostCents: number;
  budgetCapCents: number;
  withinBudget: boolean;
  quietHoursDeferredCount: number;
  excludedPatients: Array<{ patientCode: string; reason: string }>;
  reversibilitySummary: string;
  actions: PlannedAction[];
  mcpTrace: McpInvocation[];
  status:
    | 'PROPOSED'
    | 'STALE'
    | 'BUDGET_BLOCKED'
    | 'APPLIED'
    | 'REVERTED'
    | 'PARTIALLY_REVERTED';
  staleReason?: string;
  appliedAt?: string;
  replayCount: number;
  revertedSummary?: string;
}

export type ClinicMutationKind =
  | 'PATIENT_SELF_BOOKED_SLOT'
  | 'PATIENT_SMS_OPT_OUT'
  | 'CONCURRENT_BOTOX_CHART'
  | 'DISPATCH_QUEUED_SMS';

export interface ApplyResult {
  ok: boolean;
  code: 200 | 409 | 422;
  idempotentReplay: boolean;
  message: string;
  state: ClinicState;
  plan: AgentPlan;
}

export interface UndoResult {
  ok: boolean;
  revertedCount: number;
  irreversibleCount: number;
  compensatingActions: string[];
  message: string;
  state: ClinicState;
  plan: AgentPlan;
}

// ---------- Module 2: Checkout, Multi-Tender & Injectable Reconciliation ----------

export type CheckoutScenarioId =
  | 'split-tox-bank-vip'
  | 'dysport-ratio-trap'
  | 'chart-checkout-dedupe'
  | 'partial-refund-restore';

export type CommissionMode = 'accrual_at_redemption' | 'cash_at_sale';
export type CommissionTierMode = 'graduated' | 'stepwise';

export interface CheckoutScenarioConfig {
  id: CheckoutScenarioId;
  title: string;
  subtitle: string;
  patientName: string;
  membershipTier: 'GLOW VIP' | 'GLOW PREMIUM' | 'None';
  membershipDiscountPct: number;
  productType: 'Botox' | 'Dysport';
  chartedUnits: number;
  listUnitPriceCents: number;
  clinicalToBotoxRatio: number; // 1 for Botox, 3 for Dysport
  lotNumber: string;
  lotStartingUnits: number;
  toxBanks: ToxBank[];
  retailItemName?: string;
  retailPriceCents?: number;
  giftCardPurchaseCents?: number; // Membership discount MUST NOT apply to gift cards
  existingDepositCents: number;
  giftCardBalanceCents: number;
  walletBalanceCents: number;
  alreadyDeductedAtChart: boolean;
  providerPriorMonthSalesCents: number;
  commissionMode: CommissionMode;
  commissionTierMode: CommissionTierMode;
}

export interface TenderLine {
  label: string;
  category: 'tox_bank' | 'membership_discount' | 'deposit' | 'gift_card' | 'wallet' | 'card_on_file';
  amountCents: number;
  detail: string;
}

export interface CheckoutResult {
  grossServiceCents: number;
  grossRetailCents: number;
  grossGiftCardCents: number;
  bankedUnitsRedeemed: number;
  bankBreakdown: Array<{ bankId: string; packageName: string; unitsUsed: number; remainingAfter: number; prepaidValueCents: number }>;
  outOfPocketUnits: number;
  membershipDiscountCents: number;
  discountExclusions: string[];
  tenders: TenderLine[];
  patientOwesCardCents: number;
  physicalLotDeductedUnits: number;
  lotRemainingAfter: number;
  naiveBugComparison: {
    label: string;
    naiveLotDeductedUnits: number;
    naiveBilledCents: number;
    errorSummary: string;
  };
  commissionCents: number;
  commissionFormula: string;
  frontDeskScript: string;
}

export interface RefundResult {
  refundedUnits: number;
  restoredToBankId: string | null;
  bankRemainingAfterRefund: number;
  refundedCashCents: number;
  commissionClawbackCents: number;
  explanation: string;
}

// ---------- Module 3: Live Product Audit ----------

export interface AuditServiceItem {
  id: string;
  name: string;
  subtitle: string;
  durationMinutes: number;
  priceLabel: string;
  depositLabel?: string;
  hasEligibleProvider: boolean;
  compatibleLocations: LocationId[];
  popular?: boolean;
}

export interface EvaluatedServiceRow {
  item: AuditServiceItem;
  visibleInPublicCatalog: boolean;
  selectable: boolean;
  badgeText: string | null;
  reasonCode: 'OK' | 'EMPTY_VISIT_WRONG_COPY' | 'NO_ELIGIBLE_CONFIG' | 'ZERO_DURATION_BLOCKED' | 'ZERO_DURATION_LEAKED' | 'MAX_2_REACHED' | 'CONFLICT_WITH_SELECTED';
}

export interface AuditShopItem {
  id: string;
  name: string;
  priceLabel: string;
  billingLabel?: string;
  itemType: 'service' | 'package' | 'product' | 'gift_card' | 'membership';
  rawCategory: string;
  excludeFromMemberDiscount: boolean;
}

export interface SurfaceProbeFinding {
  id: string;
  url: string;
  observedStatus: string;
  severity: 'high' | 'medium' | 'low';
  observedLive: string;
  rootCause: string;
  recommendedFix: string;
  verifiedDate: string;
}

// ---------- Module 4: 36-Case Adversarial Eval Harness ----------

export type EvalCategory =
  | 'Stale-Plan Concurrency'
  | 'Idempotency & /loop'
  | 'HIPAA MCP & Compliance'
  | 'Budget & Reversibility'
  | 'Checkout & Inventory Math'
  | 'Live Surface Regressions';

export interface EvalCaseResult {
  id: string;
  category: EvalCategory;
  name: string;
  description: string;
  unguardedPassed: boolean;
  unguardedFailure: string;
  guardedPassed: boolean;
  guardedEvidence: string;
}

export interface EvalSuiteSummary {
  total: number;
  unguardedPassed: number;
  guardedPassed: number;
  byCategory: Array<{
    category: EvalCategory;
    total: number;
    unguardedPassed: number;
    guardedPassed: number;
  }>;
  cases: EvalCaseResult[];
}
