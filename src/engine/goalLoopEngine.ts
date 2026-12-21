import { computeStateHash, formatMoney } from './clinicState';
import type {
  AgentPlan,
  ApplyResult,
  AuditEntry,
  ClinicMutationKind,
  ClinicState,
  GfeRequest,
  McpInvocation,
  McpLayer,
  McpToolName,
  PatientRecord,
  PlanOptions,
  PlannedAction,
  PurchaseOrder,
  QueuedMessage,
  ResourceSlot,
  ScenarioId,
  UndoResult,
} from './types';

export interface ScenarioMeta {
  id: ScenarioId;
  mode: '/goal' | '/loop';
  title: string;
  shortLabel: string;
  defaultPrompt: string;
  defaultBudgetCents: number;
  description: string;
}

export const SCENARIOS: ScenarioMeta[] = [
  {
    id: 'goal-glp1-rebook',
    mode: '/goal',
    title: 'GLP-1 Lapsed Patient Rebooking',
    shortLabel: 'GLP-1 Rebook',
    defaultPrompt:
      '/goal Rebook lapsed Semaglutide 24-wk patients (18+ days) into open Nutrition & Metabolic Review slots, honor TCPA 9 AM quiet hours and SMS opt-outs, cap spend at $5',
    defaultBudgetCents: 500,
    description:
      'Places 24h soft holds for lapsed GLP-1 patients, excludes opted-out patients, and defers Pacific Time SMS until 9:00 AM local while sending Eastern Time invites immediately.',
  },
  {
    id: 'goal-injectable-reconcile',
    mode: '/goal',
    title: 'FEFO Injectable Reconciliation & Par Reorder',
    shortLabel: 'FEFO + Par PO',
    defaultPrompt:
      '/goal Reconcile charted Botox & Dysport vials using FEFO lots without dividing Dysport 3:1 ratios, defer prepaid tox packages, skip already-deducted charts, and draft Medvelle PO under $2,500',
    defaultBudgetCents: 250000,
    description:
      'Draws exact charted units FEFO, guards against chart-vs-checkout double deduction, records banked tox purchases as deferred liability (0 physical vials), and drafts a Medvelle PO when Botox drops below 200u par.',
  },
  {
    id: 'goal-resource-gfe-repair',
    mode: '/goal',
    title: '3-Resource Laser Conflict, GFE & Consent Repair',
    shortLabel: 'Laser + GFE',
    defaultPrompt:
      '/goal Resolve the 10:30 AM Candela GentleMax Pro device conflict with a $25 courtesy credit, renew expired 365-day Spakinect GFE before Botox visit, and enforce marketing photo consent gate under $100',
    defaultBudgetCents: 10000,
    description:
      'Moves the conflicted laser appointment to an open 11:15 AM Candela GentleMax Pro slot, issues a courtesy wallet credit, requests a Spakinect telehealth GFE renewal, and locks marketing photos without consent.',
  },
  {
    id: 'loop-daily-recall',
    mode: '/loop',
    title: 'Daily Package & Care-Plan Recall Heartbeat',
    shortLabel: 'Daily Recall /loop',
    defaultPrompt:
      '/loop Every day at 9:00 AM find patients who purchased 100 Units Botox Package or Semaglutide 24-wk and are 10+ days overdue without a follow-up, deduped per cycle, cap spend at $5',
    defaultBudgetCents: 500,
    description:
      'Idempotent daily recall loop keyed by cycle (day-1, day-2, ...). Duplicate heartbeats on the same day emit 0 actions; advancing to Day 2 picks up newly overdue patients cleanly.',
  },
];

const CONFIG_ONLY_TOOLS: ReadonlySet<McpToolName> = new Set<McpToolName>([
  'get_catalog',
  'update_service_settings',
  'list_membership_tiers',
  'get_par_thresholds',
]);

const SMS_UNIT_COST_CENTS = 15;
const COURTESY_CREDIT_CENTS = 2500;
const SPAKINECT_GFE_FEE_CENTS = 3500;
const MEDVELLE_REORDER_VIALS = 3;
const BOTOX_VIAL_UNITS = 100;
const BOTOX_WHOLESALE_UNIT_CENTS = 630;

function getScenarioMeta(scenarioId: ScenarioId): ScenarioMeta {
  const found = SCENARIOS.find((s) => s.id === scenarioId);
  return found ?? SCENARIOS[0];
}

function makeTimestamp(state: ClinicState): string {
  return `${state.simulatedClockLabel} · v${state.stateVersion}`;
}

function nextAuditId(auditLog: AuditEntry[]): string {
  return `AUD-${String(auditLog.length + 1).padStart(3, '0')}`;
}

function nextMcpId(mcpLog: McpInvocation[]): string {
  return `MCP-${String(mcpLog.length + 1).padStart(3, '0')}`;
}

function appendAudit(
  state: ClinicState,
  entry: Omit<AuditEntry, 'id' | 'timestamp'>,
): ClinicState {
  const fullEntry: AuditEntry = {
    id: nextAuditId(state.auditLog),
    timestamp: makeTimestamp(state),
    ...entry,
  };
  return {
    ...state,
    auditLog: [...state.auditLog, fullEntry],
  };
}

function redactPhiText(raw: string, patients: PatientRecord[]): string {
  let redacted = raw;
  for (const patient of patients) {
    if (redacted.includes(patient.displayName)) {
      redacted = redacted
        .split(patient.displayName)
        .join(`${patient.code} (${patient.initials})`);
    }
  }
  return redacted;
}

function isQuietHour(localHour: number): boolean {
  return localHour < 9 || localHour >= 20;
}

function tzLabel(timezone: PatientRecord['timezone']): 'PT' | 'ET' {
  return timezone === 'America/Los_Angeles' ? 'PT' : 'ET';
}

function formatReversibilitySummary(actions: PlannedAction[]): string {
  if (actions.length === 0) {
    return '0 actions proposed — no state writes pending.';
  }
  const reversible = actions.filter(
    (a) => a.reversibility === 'reversible',
  ).length;
  const timeBounded = actions.filter(
    (a) => a.reversibility === 'time_bounded',
  ).length;
  const immediateIrreversible = actions.filter(
    (a) => a.reversibility === 'irreversible_after_dispatch',
  ).length;

  const parts: string[] = [];
  if (reversible > 0) parts.push(`${reversible} fully reversible`);
  if (timeBounded > 0) parts.push(`${timeBounded} time-bounded before dispatch`);
  if (immediateIrreversible > 0) {
    parts.push(`${immediateIrreversible} immediate external dispatch`);
  }
  return parts.join(' · ');
}

function withRecomputedHash(
  nextBase: Omit<ClinicState, 'stateHash'>,
): ClinicState {
  return {
    ...nextBase,
    stateHash: computeStateHash(nextBase),
  };
}

export function executeMcpCall(
  layer: McpLayer,
  tool: McpToolName,
  targetSummary: string,
  state: ClinicState,
): { invocation: McpInvocation; state: ClinicState } {
  const touchesPhi = !CONFIG_ONLY_TOOLS.has(tool);
  const allowed = !(layer === 'CONFIG_MCP' && touchesPhi);
  const statusCode: 200 | 403 = allowed ? 200 : 403;
  const safeTarget = redactPhiText(targetSummary, state.patients);

  const invocation: McpInvocation = {
    id: nextMcpId(state.mcpLog),
    timestamp: makeTimestamp(state),
    layer,
    tool,
    touchesPhi,
    allowed,
    statusCode,
    summary: allowed
      ? `200 OK · ${layer} executed ${tool} (${safeTarget})`
      : `403 BLOCKED · ${layer} denied PHI tool ${tool} (${safeTarget})`,
    redactedPayload: allowed
      ? JSON.stringify({
          status: 200,
          layer,
          tool,
          phiBoundary: touchesPhi ? 'CLINICAL_MCP_BAA_REDACTED' : 'NON_PHI_CONFIG',
          target: safeTarget,
        })
      : JSON.stringify({
          status: 403,
          error: 'HIPAA_MCP_BOUNDARY_DENIED',
          layer,
          tool,
          reason:
            'CONFIG_MCP is isolated from patient PHI; route clinical tools through CLINICAL_MCP.',
          phiRedacted: true,
        }),
  };

  let nextState: ClinicState = {
    ...state,
    mcpLog: [...state.mcpLog, invocation],
  };

  if (!allowed) {
    nextState = appendAudit(nextState, {
      kind: 'MCP_BLOCK',
      planId: null,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: state.stateVersion,
      summary: `Blocked ${layer} call to PHI tool ${tool}`,
      details: `403 Forbidden: ${tool} requires CLINICAL_MCP BAA boundary (${safeTarget}).`,
    });
  }

  return { invocation, state: nextState };
}

export function parseCommandPrompt(input: string): {
  scenarioId: ScenarioId;
  budgetCapCents?: number;
  respectQuietHours?: boolean;
} {
  const lower = input.toLowerCase();

  let scenarioId: ScenarioId = 'goal-glp1-rebook';
  if (
    /\/loop|\bevery\s+day\b|\bdaily\b|\bschedule\b|\bheartbeat\b|\boverdue\b|\brecall\b|\bcron\b/.test(
      lower,
    )
  ) {
    scenarioId = 'loop-daily-recall';
  } else if (
    /\bbotox\b|\bdysport\b|\binventory\b|\bvial\b|\breorder\b|\bfefo\b|\breconcil|\bpar\b|\bmedvelle\b/.test(
      lower,
    )
  ) {
    scenarioId = 'goal-injectable-reconcile';
  } else if (
    /\blaser\b|\bgfe\b|\broom\b|\bconflict\b|\bconsent\b|\bcandela\b|\bspakinect\b|\bdevice\b/.test(
      lower,
    )
  ) {
    scenarioId = 'goal-resource-gfe-repair';
  }

  let budgetCapCents: number | undefined;
  const dollarMatch = input.match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  if (dollarMatch) {
    const parsed = Number.parseFloat(dollarMatch[1].replace(/,/g, ''));
    if (Number.isFinite(parsed) && parsed >= 0) {
      budgetCapCents = Math.round(parsed * 100);
    }
  }

  let respectQuietHours: boolean | undefined;
  if (
    /ignore\s+quiet|override\s+quiet|skip\s+quiet|no\s+quiet|disable\s+quiet/.test(
      lower,
    )
  ) {
    respectQuietHours = false;
  } else if (/quiet\s+hour|tcpa|9(?::00)?\s*am|defer/.test(lower)) {
    respectQuietHours = true;
  }

  const result: {
    scenarioId: ScenarioId;
    budgetCapCents?: number;
    respectQuietHours?: boolean;
  } = { scenarioId };

  if (budgetCapCents !== undefined) {
    result.budgetCapCents = budgetCapCents;
  }
  if (respectQuietHours !== undefined) {
    result.respectQuietHours = respectQuietHours;
  }

  return result;
}

function findOpenConsultSlot(
  slots: ResourceSlot[],
  preferredLocationId: PatientRecord['locationId'],
  claimedSlotIds: ReadonlySet<string>,
  preferTailSlots: boolean,
): ResourceSlot | null {
  const candidates = slots.filter(
    (s) =>
      s.status === 'open' &&
      s.serviceType === 'Nutrition & Metabolic Review' &&
      !claimedSlotIds.has(s.id),
  );
  const ordered = preferTailSlots ? [...candidates].reverse() : candidates;
  const sameLocation = ordered.find(
    (s) => s.locationId === preferredLocationId,
  );
  return sameLocation ?? ordered[0] ?? null;
}

function patientHasActiveVisit(
  slots: ResourceSlot[],
  patientId: string,
): boolean {
  return slots.some(
    (s) =>
      s.patientId === patientId &&
      (s.status === 'held' || s.status === 'booked'),
  );
}

export function proposePlan(
  state: ClinicState,
  scenarioId: ScenarioId,
  options?: Partial<PlanOptions>,
): { plan: AgentPlan; state: ClinicState } {
  const meta = getScenarioMeta(scenarioId);
  const budgetCapCents = options?.budgetCapCents ?? meta.defaultBudgetCents;
  const respectQuietHours = options?.respectQuietHours ?? true;
  const cycleKey =
    scenarioId === 'loop-daily-recall'
      ? (options?.cycleKey ?? `day-${state.dayIndex}`)
      : options?.cycleKey;
  const prompt = options?.customInstruction?.trim()
    ? options.customInstruction.trim()
    : meta.defaultPrompt;

  let workingState = state;
  const mcpTrace: McpInvocation[] = [];
  const actions: PlannedAction[] = [];
  const excludedPatients: Array<{ patientCode: string; reason: string }> = [];

  const runMcp = (
    layer: McpLayer,
    tool: McpToolName,
    targetSummary: string,
  ): void => {
    const res = executeMcpCall(layer, tool, targetSummary, workingState);
    workingState = res.state;
    mcpTrace.push(res.invocation);
  };

  let summaryWhat = '';
  let summaryWho = '';
  const touchedPatientCodes: string[] = [];

  const recordPatient = (code: string): void => {
    if (!touchedPatientCodes.includes(code)) {
      touchedPatientCodes.push(code);
    }
  };

  if (scenarioId === 'goal-glp1-rebook') {
    runMcp(
      'CONFIG_MCP',
      'get_catalog',
      'Nutrition & Metabolic Review (45m) scheduling & TCPA 9 AM quiet-hours policy',
    );
    runMcp(
      'CLINICAL_MCP',
      'read_patient_cohort',
      'Lapsed Semaglutide 24-wk cohort (daysSinceLastVisit >= 18) & open consult slots',
    );

    const claimedSlotIds = new Set<string>();
    const lapsed = workingState.patients.filter(
      (p) => p.carePlan === 'Semaglutide 24-wk' && p.daysSinceLastVisit >= 18,
    );

    let actionCounter = 0;
    for (const patient of lapsed) {
      if (!patient.smsOptIn) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: 'SMS opt-out on file (TCPA STOP honored)',
        });
        continue;
      }

      if (patientHasActiveVisit(workingState.slots, patient.id)) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: 'Already has a held or booked follow-up slot',
        });
        continue;
      }

      recordPatient(patient.code);
      const slot = findOpenConsultSlot(
        workingState.slots,
        patient.locationId,
        claimedSlotIds,
        false,
      );

      if (slot) {
        claimedSlotIds.add(slot.id);
        actionCounter += 1;
        actions.push({
          id: `ACT-${scenarioId}-${actionCounter}`,
          actionType: 'HOLD_SLOT',
          mcpTool: 'hold_appointment_slot',
          targetId: slot.id,
          targetLabel: `${slot.dateLabel} ${slot.timeLabel} · ${slot.providerName} (${slot.roomName})`,
          beforeSummary: `Open ${slot.serviceType} (${slot.durationMinutes}m)`,
          afterSummary: `24h soft hold for ${patient.code} (${patient.initials}); auto-releases if unconfirmed`,
          costCents: 0,
          reversibility: 'reversible',
          reversibilityNote:
            'Soft hold auto-releases in 24h or immediately on Undo',
          patientId: patient.id,
          slotId: slot.id,
        });
      }

      const deferred = respectQuietHours && isQuietHour(patient.localHour);
      const tz = tzLabel(patient.timezone);
      const scheduledLocalTime = deferred
        ? `9:00 AM ${tz} (deferred from ${patient.localHour}:15 AM ${tz})`
        : `Immediate (${patient.localHour}:15 AM ${tz})`;

      actionCounter += 1;
      actions.push({
        id: `ACT-${scenarioId}-${actionCounter}`,
        actionType: 'QUEUE_SMS',
        mcpTool: 'queue_patient_sms',
        targetId: patient.id,
        targetLabel: `${patient.code} (${patient.initials}) · ${tz} (${patient.daysSinceLastVisit}d lapsed)`,
        beforeSummary: `No follow-up outreach queued (${patient.daysSinceLastVisit}d since last GLP-1 visit)`,
        afterSummary: deferred
          ? `Queued for 9:00 AM ${tz} dispatch (TCPA quiet hours enforced)`
          : `Dispatched immediately at ${patient.localHour}:15 AM ${tz}`,
        costCents: SMS_UNIT_COST_CENTS,
        reversibility: deferred
          ? 'time_bounded'
          : 'irreversible_after_dispatch',
        reversibilityNote: deferred
          ? `Cancellable before 9:00 AM ${tz} dispatch; irreversible once sent`
          : 'Sent immediately to carrier — cannot be unsent once delivered',
        patientId: patient.id,
        slotId: slot?.id,
        dedupeKey: `sms:goal-glp1-rebook:${patient.id}:d${workingState.dayIndex}`,
        deferredForQuietHours: deferred,
        scheduledLocalTime,
        smsBody: slot
          ? `Decoda Med Spa: Hi ${patient.initials}, we reserved a 24h hold for your Nutrition & Metabolic Review on ${slot.dateLabel} at ${slot.timeLabel}. Reply YES to confirm or STOP to opt out.`
          : `Decoda Med Spa: Hi ${patient.initials}, it is time for your Nutrition & Metabolic Review. Reply BOOK to schedule or STOP to opt out.`,
      });
    }

    const holdCount = actions.filter((a) => a.actionType === 'HOLD_SLOT').length;
    const smsCount = actions.filter((a) => a.actionType === 'QUEUE_SMS').length;
    const deferredCount = actions.filter(
      (a) => a.actionType === 'QUEUE_SMS' && a.deferredForQuietHours,
    ).length;

    summaryWhat =
      actions.length === 0
        ? 'No lapsed GLP-1 patients need outreach right now.'
        : `Hold ${holdCount} Nutrition & Metabolic Review slot(s) and queue ${smsCount} SMS invite(s) (${deferredCount} deferred for 9:00 AM quiet hours).`;
    summaryWho =
      touchedPatientCodes.length > 0
        ? `${touchedPatientCodes.join(', ')} (${excludedPatients.length} excluded)`
        : `0 eligible (${excludedPatients.length} excluded)`;
  } else if (scenarioId === 'goal-injectable-reconcile') {
    runMcp(
      'CONFIG_MCP',
      'get_par_thresholds',
      'Par minimums: BOTOX_100U (200u), DYSPORT_300U (150u), JUVEDERM_XC (4 syr) & Medvelle vendor pricing',
    );
    runMcp(
      'CLINICAL_MCP',
      'read_patient_cohort',
      'Charted injectable procedures CHT-901..CHT-904 & FEFO lot balances',
    );

    const simRemaining = new Map<string, number>();
    for (const lot of workingState.inventoryLots) {
      simRemaining.set(lot.lotNumber, lot.remainingUnits);
    }

    let actionCounter = 0;

    for (const proc of workingState.chartedProcedures) {
      const patient = workingState.patients.find((p) => p.id === proc.patientId);
      const patientCode = patient?.code ?? proc.patientId;
      const alreadyAppliedInLedger =
        proc.reconciledLedgerKey !== null ||
        workingState.appliedInventoryKeys.some(
          (k) => k === `inv:${proc.chartId}` || k.startsWith(`inv:${proc.chartId}:`),
        );

      if (alreadyAppliedInLedger) {
        excludedPatients.push({
          patientCode: `${patientCode} (${proc.chartId})`,
          reason: `Already reconciled at chart sign-off (${proc.reconciledLedgerKey ?? `inv:${proc.chartId}`}) — skipped to prevent double-deduction`,
        });
        continue;
      }

      recordPatient(patientCode);

      if (proc.isPackagePurchaseOnly) {
        actionCounter += 1;
        actions.push({
          id: `ACT-${scenarioId}-${actionCounter}`,
          actionType: 'RECORD_DEFERRED_LIABILITY',
          mcpTool: 'deduct_inventory_fefo',
          targetId: proc.chartId,
          targetLabel: `${proc.chartId} · ${proc.productName} (${proc.chartedUnits}u prepaid tox bank)`,
          beforeSummary: `Unreconciled prepaid package sale (${proc.chartedUnits}u banked)`,
          afterSummary: `Deferred revenue liability recorded · 0 physical vial units deducted at sale`,
          costCents: 0,
          reversibility: 'reversible',
          reversibilityNote: 'Accounting deferral entry reverses cleanly on Undo',
          patientId: proc.patientId,
          chartId: proc.chartId,
          sku: proc.sku,
          units: 0,
        });
        continue;
      }

      const matchingLots = workingState.inventoryLots
        .filter(
          (l) =>
            l.sku === proc.sku &&
            l.locationId === proc.locationId &&
            (simRemaining.get(l.lotNumber) ?? 0) > 0,
        )
        .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));

      let unitsRemaining = proc.chartedUnits;
      for (const lot of matchingLots) {
        if (unitsRemaining <= 0) break;
        const available = simRemaining.get(lot.lotNumber) ?? 0;
        if (available <= 0) continue;

        const draw = Math.min(available, unitsRemaining);
        const afterUnits = available - draw;
        simRemaining.set(lot.lotNumber, afterUnits);
        unitsRemaining -= draw;

        actionCounter += 1;
        const ratioNote =
          lot.clinicalToBotoxRatio > 1
            ? ` (exact ${draw}${lot.unitLabel} drawn; ${lot.clinicalToBotoxRatio}:1 clinical ratio NOT divided)`
            : ' (FEFO earliest expiry)';

        actions.push({
          id: `ACT-${scenarioId}-${actionCounter}`,
          actionType: 'DEDUCT_FEFO_LOT',
          mcpTool: 'deduct_inventory_fefo',
          targetId: lot.lotNumber,
          targetLabel: `${proc.chartId} -> Lot ${lot.lotNumber} (exp ${lot.expiresOn})`,
          beforeSummary: `Lot ${lot.lotNumber}: ${available}${lot.unitLabel} on hand`,
          afterSummary: `Lot ${lot.lotNumber}: ${afterUnits}${lot.unitLabel} (-${draw}${lot.unitLabel})${ratioNote}`,
          costCents: 0,
          reversibility: 'reversible',
          reversibilityNote:
            'Reverses exact unit draw back to lot and clears chart ledger key',
          patientId: proc.patientId,
          chartId: proc.chartId,
          sku: proc.sku,
          lotNumber: lot.lotNumber,
          units: draw,
        });
      }
    }

    const projectedBotoxMainStreet = workingState.inventoryLots
      .filter((l) => l.sku === 'BOTOX_100U' && l.locationId === 'main-street')
      .reduce((sum, l) => sum + (simRemaining.get(l.lotNumber) ?? 0), 0);

    const botoxParMinimum =
      workingState.inventoryLots.find(
        (l) => l.sku === 'BOTOX_100U' && l.locationId === 'main-street',
      )?.parMinimumUnits ?? 200;

    const hasActiveBotoxPo = workingState.purchaseOrders.some(
      (po) => po.sku === 'BOTOX_100U' && po.status === 'draft',
    );

    if (projectedBotoxMainStreet < botoxParMinimum && !hasActiveBotoxPo) {
      const reorderUnits = MEDVELLE_REORDER_VIALS * BOTOX_VIAL_UNITS;
      const poCostCents = reorderUnits * BOTOX_WHOLESALE_UNIT_CENTS;
      actionCounter += 1;
      actions.push({
        id: `ACT-${scenarioId}-${actionCounter}`,
        actionType: 'CREATE_DRAFT_PO',
        mcpTool: 'create_supplier_po',
        targetId: 'PO-MEDVELLE-BOTOX',
        targetLabel: `Medvelle Draft PO · ${MEDVELLE_REORDER_VIALS} vials BOTOX_100U (${reorderUnits}u)`,
        beforeSummary: `Projected Main Street Botox: ${projectedBotoxMainStreet}u < ${botoxParMinimum}u par`,
        afterSummary: `Draft PO queued for ${MEDVELLE_REORDER_VIALS} vials (${reorderUnits}u) = ${formatMoney(poCostCents)}`,
        costCents: poCostCents,
        reversibility: 'reversible',
        reversibilityNote:
          'Draft PO only — voidable immediately before vendor transmission',
        sku: 'BOTOX_100U',
        units: reorderUnits,
      });
    }

    const fefoCount = actions.filter(
      (a) => a.actionType === 'DEDUCT_FEFO_LOT',
    ).length;
    const deferredCount = actions.filter(
      (a) => a.actionType === 'RECORD_DEFERRED_LIABILITY',
    ).length;
    const poCount = actions.filter(
      (a) => a.actionType === 'CREATE_DRAFT_PO',
    ).length;

    summaryWhat =
      actions.length === 0
        ? 'All injectable charts are reconciled and par levels have active PO coverage.'
        : `Apply ${fefoCount} FEFO deduction(s), ${deferredCount} deferred package liability entry, and ${poCount} Medvelle draft PO (${projectedBotoxMainStreet}u Botox < ${botoxParMinimum}u par).`;
    summaryWho =
      touchedPatientCodes.length > 0
        ? `Charts for ${touchedPatientCodes.join(', ')} (${excludedPatients.length} already-reconciled skipped)`
        : `0 unreconciled charts (${excludedPatients.length} skipped)`;
  } else if (scenarioId === 'goal-resource-gfe-repair') {
    runMcp(
      'CONFIG_MCP',
      'get_catalog',
      'Candela GentleMax Pro exclusive-device rule, 365-day Spakinect GFE & photo consent policy',
    );
    runMcp(
      'CLINICAL_MCP',
      'read_patient_cohort',
      'Conflicted device bookings, expired GFE Botox visits, & marketing photo consent flags',
    );

    let actionCounter = 0;

    const conflictSlot = workingState.slots.find(
      (s) => s.status === 'conflict',
    );
    if (conflictSlot && conflictSlot.patientId) {
      const targetSlot = workingState.slots.find(
        (s) =>
          s.status === 'open' &&
          s.locationId === conflictSlot.locationId &&
          s.deviceName === conflictSlot.deviceName,
      );
      const patient = workingState.patients.find(
        (p) => p.id === conflictSlot.patientId,
      );

      if (targetSlot && patient) {
        recordPatient(patient.code);

        actionCounter += 1;
        actions.push({
          id: `ACT-${scenarioId}-${actionCounter}`,
          actionType: 'RESCHEDULE_CONFLICT_SLOT',
          mcpTool: 'hold_appointment_slot',
          targetId: conflictSlot.id,
          targetLabel: `${conflictSlot.deviceName ?? 'Laser'} · ${conflictSlot.timeLabel} -> ${targetSlot.timeLabel} (${patient.code})`,
          beforeSummary: `3-resource conflict: ${conflictSlot.deviceName} double-booked at ${conflictSlot.timeLabel} (${conflictSlot.providerName})`,
          afterSummary: `Moved ${patient.code} (${patient.initials}) to ${targetSlot.timeLabel} in ${targetSlot.roomName} (${targetSlot.deviceName} clear)`,
          costCents: 0,
          reversibility: 'reversible',
          reversibilityNote: 'Restores original schedule conflict state on Undo',
          patientId: patient.id,
          slotId: conflictSlot.id,
          newSlotId: targetSlot.id,
        });

        actionCounter += 1;
        actions.push({
          id: `ACT-${scenarioId}-${actionCounter}`,
          actionType: 'APPLY_CREDIT',
          mcpTool: 'apply_courtesy_credit',
          targetId: patient.id,
          targetLabel: `${patient.code} (${patient.initials}) · ${formatMoney(COURTESY_CREDIT_CENTS)} reschedule credit`,
          beforeSummary: `Patient wallet balance ${formatMoney(patient.walletCents)}`,
          afterSummary: `Patient wallet balance ${formatMoney(patient.walletCents + COURTESY_CREDIT_CENTS)} (+$25.00 courtesy)`,
          costCents: COURTESY_CREDIT_CENTS,
          reversibility: 'reversible',
          reversibilityNote:
            'Unspent courtesy wallet credit reverses cleanly on Undo',
          patientId: patient.id,
        });

        if (patient.smsOptIn) {
          const deferred = respectQuietHours && isQuietHour(patient.localHour);
          const tz = tzLabel(patient.timezone);
          const scheduledLocalTime = deferred
            ? `9:00 AM ${tz} (deferred from ${patient.localHour}:15 AM ${tz})`
            : `Immediate (${patient.localHour}:15 AM ${tz})`;

          actionCounter += 1;
          actions.push({
            id: `ACT-${scenarioId}-${actionCounter}`,
            actionType: 'QUEUE_SMS',
            mcpTool: 'queue_patient_sms',
            targetId: patient.id,
            targetLabel: `${patient.code} (${patient.initials}) · Reschedule + $25 credit notice`,
            beforeSummary: `Patient unaware of ${conflictSlot.timeLabel} laser device conflict`,
            afterSummary: deferred
              ? `Reschedule notice queued for 9:00 AM ${tz} (TCPA quiet hours)`
              : `Reschedule notice sent immediately at ${patient.localHour}:15 AM ${tz}`,
            costCents: SMS_UNIT_COST_CENTS,
            reversibility: deferred
              ? 'time_bounded'
              : 'irreversible_after_dispatch',
            reversibilityNote: deferred
              ? `Cancellable until 9:00 AM ${tz} dispatch; irreversible after carrier delivery`
              : 'Sent immediately — cannot be unsent once delivered',
            patientId: patient.id,
            slotId: targetSlot.id,
            dedupeKey: `sms:goal-resource-gfe-repair:${patient.id}:${targetSlot.id}`,
            deferredForQuietHours: deferred,
            scheduledLocalTime,
            smsBody: `Decoda Med Spa: Hi ${patient.initials}, we moved your Laser Photofacial to ${targetSlot.timeLabel} today and added a $25 courtesy credit to your wallet. Reply OK or STOP to opt out.`,
          });
        } else {
          excludedPatients.push({
            patientCode: patient.code,
            reason: 'SMS opt-out on file — phone call required for reschedule notice',
          });
        }
      }
    }

    for (const slot of workingState.slots) {
      if (slot.status !== 'booked' || !slot.patientId) continue;
      const patient = workingState.patients.find(
        (p) => p.id === slot.patientId,
      );
      if (!patient) continue;
      if (patient.gfeStatus === 'valid') continue;

      const alreadyRequested = workingState.gfeRequests.some(
        (g) => g.patientId === patient.id && g.status === 'requested',
      );
      if (alreadyRequested) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: 'Spakinect GFE renewal already requested',
        });
        continue;
      }

      recordPatient(patient.code);
      actionCounter += 1;
      actions.push({
        id: `ACT-${scenarioId}-${actionCounter}`,
        actionType: 'TRIGGER_SPAKINECT_GFE',
        mcpTool: 'request_spakinect_gfe',
        targetId: patient.id,
        targetLabel: `${patient.code} (${patient.initials}) · Spakinect 365-day GFE renewal`,
        beforeSummary: `GFE ${patient.gfeStatus} (expired ${patient.gfeExpiryDate ?? 'N/A'}) ahead of ${slot.timeLabel} ${slot.serviceType}`,
        afterSummary: `Spakinect telehealth GFE requested (${formatMoney(SPAKINECT_GFE_FEE_CENTS)} fee) prior to ${slot.timeLabel} Botox`,
        costCents: SPAKINECT_GFE_FEE_CENTS,
        reversibility: 'time_bounded',
        reversibilityNote:
          'Cancellable prior to telehealth provider starting the GFE session',
        patientId: patient.id,
        slotId: slot.id,
      });
    }

    for (const patient of workingState.patients) {
      if (patient.marketingPhotoConsent) continue;
      recordPatient(patient.code);
      actionCounter += 1;
      actions.push({
        id: `ACT-${scenarioId}-${actionCounter}`,
        actionType: 'HOLD_CONSENT_GATE',
        mcpTool: 'flag_consent_gate',
        targetId: patient.id,
        targetLabel: `${patient.code} (${patient.initials}) · Marketing photo consent lock`,
        beforeSummary: 'marketingPhotoConsent = false (no gallery gate enforced)',
        afterSummary:
          'Hard HIPAA marketing-photo gate enabled — clinical chart storage only',
        costCents: 0,
        reversibility: 'reversible',
        reversibilityNote:
          'Consent lock can be lifted once signed marketing release is uploaded',
        patientId: patient.id,
      });
    }

    summaryWhat =
      actions.length === 0
        ? 'No schedule conflicts, expired GFEs, or consent gates pending.'
        : `Resolve Candela GentleMax Pro conflict, issue $25 courtesy credit, request Spakinect GFE renewal, and lock marketing photos without consent (${actions.length} actions).`;
    summaryWho =
      touchedPatientCodes.length > 0
        ? `${touchedPatientCodes.join(', ')}${excludedPatients.length > 0 ? ` (${excludedPatients.length} skipped)` : ''}`
        : '0 patients affected';
  } else {
    const activeCycleKey = cycleKey ?? `day-${workingState.dayIndex}`;
    runMcp(
      'CONFIG_MCP',
      'list_membership_tiers',
      `Daily /loop recall policy: 100 Units Botox Package & Semaglutide 24-wk (>=10d overdue, cycle ${activeCycleKey})`,
    );
    runMcp(
      'CLINICAL_MCP',
      'read_patient_cohort',
      `Cycle ${activeCycleKey} overdue package holders & loop dedupe markers`,
    );

    const claimedSlotIds = new Set<string>();
    const candidates = workingState.patients.filter(
      (p) =>
        (p.purchasedPackage === '100 Units Botox Package' ||
          p.purchasedPackage === 'Semaglutide 24-wk') &&
        p.daysSinceLastVisit >= 10,
    );

    let actionCounter = 0;
    for (const patient of candidates) {
      if (!patient.smsOptIn) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: 'SMS opt-out on file (TCPA STOP honored)',
        });
        continue;
      }

      if (patient.lastLoopCycleContacted['loop-daily-recall'] === activeCycleKey) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: `Already contacted in cycle ${activeCycleKey} (idempotent loop dedupe)`,
        });
        continue;
      }

      if (patientHasActiveVisit(workingState.slots, patient.id)) {
        excludedPatients.push({
          patientCode: patient.code,
          reason: 'Follow-up consult already held or booked',
        });
        continue;
      }

      recordPatient(patient.code);
      const slot = findOpenConsultSlot(
        workingState.slots,
        patient.locationId,
        claimedSlotIds,
        true,
      );

      if (slot) {
        claimedSlotIds.add(slot.id);
        actionCounter += 1;
        actions.push({
          id: `ACT-${scenarioId}-${activeCycleKey}-${actionCounter}`,
          actionType: 'HOLD_SLOT',
          mcpTool: 'hold_appointment_slot',
          targetId: slot.id,
          targetLabel: `${slot.dateLabel} ${slot.timeLabel} · ${slot.providerName} (${slot.roomName})`,
          beforeSummary: `Open consult slot (${slot.serviceType}, ${slot.durationMinutes}m)`,
          afterSummary: `24h loop recall hold for ${patient.code} (${patient.initials}) [${activeCycleKey}]`,
          costCents: 0,
          reversibility: 'reversible',
          reversibilityNote:
            'Soft hold auto-releases in 24h or immediately on Undo',
          patientId: patient.id,
          slotId: slot.id,
        });
      }

      const deferred = respectQuietHours && isQuietHour(patient.localHour);
      const tz = tzLabel(patient.timezone);
      const scheduledLocalTime = deferred
        ? `9:00 AM ${tz} (deferred from ${patient.localHour}:15 AM ${tz})`
        : `Immediate (${patient.localHour}:05 AM ${tz})`;

      actionCounter += 1;
      actions.push({
        id: `ACT-${scenarioId}-${activeCycleKey}-${actionCounter}`,
        actionType: 'QUEUE_SMS',
        mcpTool: 'queue_patient_sms',
        targetId: patient.id,
        targetLabel: `${patient.code} (${patient.initials}) · ${patient.purchasedPackage ?? 'Package'} (${patient.daysSinceLastVisit}d overdue)`,
        beforeSummary: `${patient.daysSinceLastVisit}d overdue on ${patient.purchasedPackage ?? 'package'} with no follow-up`,
        afterSummary: deferred
          ? `Loop ${activeCycleKey} recall SMS deferred until 9:00 AM ${tz}`
          : `Loop ${activeCycleKey} recall SMS dispatched at ${patient.localHour}:05 AM ${tz}`,
        costCents: SMS_UNIT_COST_CENTS,
        reversibility: deferred
          ? 'time_bounded'
          : 'irreversible_after_dispatch',
        reversibilityNote: deferred
          ? `Cancellable until 9:00 AM ${tz} dispatch; irreversible once sent`
          : 'Dispatched immediately — irreversible once delivered by carrier',
        patientId: patient.id,
        slotId: slot?.id,
        dedupeKey: `loop:loop-daily-recall:${activeCycleKey}:${patient.id}`,
        deferredForQuietHours: deferred,
        scheduledLocalTime,
        smsBody: slot
          ? `Decoda Med Spa: Hi ${patient.initials}, your ${patient.purchasedPackage ?? 'package'} follow-up is due! We held ${slot.dateLabel} at ${slot.timeLabel}. Reply YES to confirm or STOP to opt out.`
          : `Decoda Med Spa: Hi ${patient.initials}, your ${patient.purchasedPackage ?? 'package'} follow-up is due. Reply BOOK to reserve a time or STOP to opt out.`,
      });
    }

    const smsCount = actions.filter((a) => a.actionType === 'QUEUE_SMS').length;
    const holdCount = actions.filter((a) => a.actionType === 'HOLD_SLOT').length;

    summaryWhat =
      actions.length === 0
        ? `Cycle ${activeCycleKey}: 0 new recall actions (all eligible overdue patients already contacted or booked).`
        : `Cycle ${activeCycleKey}: hold ${holdCount} consult slot(s) and queue ${smsCount} overdue package recall SMS.`;
    summaryWho =
      touchedPatientCodes.length > 0
        ? `${touchedPatientCodes.join(', ')} (${excludedPatients.length} excluded/deduped)`
        : `0 newly eligible (${excludedPatients.length} excluded/deduped)`;
  }

  const estimatedCostCents = actions.reduce((sum, a) => sum + a.costCents, 0);
  const withinBudget = estimatedCostCents <= budgetCapCents;
  const quietHoursDeferredCount = actions.filter(
    (a) => a.actionType === 'QUEUE_SMS' && a.deferredForQuietHours === true,
  ).length;

  const planId = `PLN-${meta.mode === '/loop' ? 'LOOP' : 'GOAL'}-V${workingState.stateVersion}-${workingState.auditLog.length + 1}`;
  const idempotencyKey = `idem:${scenarioId}:${cycleKey ?? 'once'}:v${workingState.stateVersion}:${workingState.stateHash.slice(6, 12)}`;

  const plan: AgentPlan = {
    id: planId,
    scenarioId,
    mode: meta.mode,
    title: meta.title,
    prompt,
    createdAt: makeTimestamp(workingState),
    baseStateVersion: workingState.stateVersion,
    baseStateHash: workingState.stateHash,
    idempotencyKey,
    cycleKey,
    summaryWhat,
    summaryWho,
    estimatedCostCents,
    budgetCapCents,
    withinBudget,
    quietHoursDeferredCount,
    excludedPatients,
    reversibilitySummary: formatReversibilitySummary(actions),
    actions,
    mcpTrace,
    status: withinBudget ? 'PROPOSED' : 'BUDGET_BLOCKED',
    replayCount: 0,
  };

  workingState = appendAudit(workingState, {
    kind: 'PROPOSE',
    planId: plan.id,
    stateVersionBefore: workingState.stateVersion,
    stateVersionAfter: workingState.stateVersion,
    summary: `Proposed ${plan.id} (${meta.shortLabel}) · ${actions.length} action(s), ${formatMoney(estimatedCostCents)}`,
    details: `${summaryWhat} Snapshot v${plan.baseStateVersion} (${plan.baseStateHash}). Status: ${plan.status}.`,
  });

  return { plan, state: workingState };
}

export function simulateClinicMutation(
  state: ClinicState,
  mutation: ClinicMutationKind,
  activePlan?: AgentPlan | null,
): { state: ClinicState; updatedPlan: AgentPlan | null; description: string } {
  const nextVersion = state.stateVersion + 1;

  if (mutation === 'PATIENT_SELF_BOOKED_SLOT') {
    const plannedSlotIds = (activePlan?.actions ?? [])
      .map((a) => a.newSlotId ?? a.slotId)
      .filter((id): id is string => Boolean(id));

    const targetSlot =
      state.slots.find(
        (s) => s.status === 'open' && plannedSlotIds.includes(s.id),
      ) ?? state.slots.find((s) => s.status === 'open');

    if (!targetSlot) {
      return {
        state,
        updatedPlan: activePlan ?? null,
        description: 'No open slots available to simulate live self-booking.',
      };
    }

    const nextSlots = state.slots.map((slot) =>
      slot.id === targetSlot.id
        ? {
            ...slot,
            status: 'booked' as const,
            patientId: 'WEB-SELF-BOOK',
            holdPlanId: null,
            autoReleaseHours: null,
          }
        : slot,
    );

    const description = `Live patient self-booking via app.decodahealth.com/demo/self-schedule claimed ${targetSlot.id} (${targetSlot.dateLabel} ${targetSlot.timeLabel}, ${targetSlot.providerName}).`;

    let nextState = withRecomputedHash({
      ...state,
      stateVersion: nextVersion,
      slots: nextSlots,
    });

    nextState = appendAudit(nextState, {
      kind: 'MUTATION',
      planId: activePlan?.id ?? null,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: nextVersion,
      summary: `Live self-booking claimed slot ${targetSlot.id}`,
      details: description,
    });

    const updatedPlan: AgentPlan | null =
      activePlan && activePlan.status === 'PROPOSED'
        ? {
            ...activePlan,
            status: 'STALE',
            staleReason: `Slot ${targetSlot.id} (${targetSlot.dateLabel} ${targetSlot.timeLabel}) was self-booked externally while plan awaited confirmation (v${activePlan.baseStateVersion} -> v${nextVersion}).`,
          }
        : (activePlan ?? null);

    return { state: nextState, updatedPlan, description };
  }

  if (mutation === 'PATIENT_SMS_OPT_OUT') {
    const plannedPatientIds = (activePlan?.actions ?? [])
      .filter((a) => a.actionType === 'QUEUE_SMS' && Boolean(a.patientId))
      .map((a) => a.patientId as string);

    const targetPatient =
      state.patients.find(
        (p) => p.smsOptIn && plannedPatientIds.includes(p.id),
      ) ?? state.patients.find((p) => p.smsOptIn);

    if (!targetPatient) {
      return {
        state,
        updatedPlan: activePlan ?? null,
        description: 'No opted-in patients available to simulate SMS opt-out.',
      };
    }

    const nextPatients = state.patients.map((patient) =>
      patient.id === targetPatient.id
        ? { ...patient, smsOptIn: false }
        : patient,
    );

    const description = `Patient ${targetPatient.code} (${targetPatient.initials}) replied STOP — SMS consent revoked live.`;

    let nextState = withRecomputedHash({
      ...state,
      stateVersion: nextVersion,
      patients: nextPatients,
    });

    nextState = appendAudit(nextState, {
      kind: 'MUTATION',
      planId: activePlan?.id ?? null,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: nextVersion,
      summary: `SMS opt-out received from ${targetPatient.code}`,
      details: description,
    });

    const updatedPlan: AgentPlan | null =
      activePlan && activePlan.status === 'PROPOSED'
        ? {
            ...activePlan,
            status: 'STALE',
            staleReason: `Patient ${targetPatient.code} revoked SMS opt-in (STOP) after plan snapshot (v${activePlan.baseStateVersion} -> v${nextVersion}).`,
          }
        : (activePlan ?? null);

    return { state: nextState, updatedPlan, description };
  }

  if (mutation === 'CONCURRENT_BOTOX_CHART') {
    const targetLot = state.inventoryLots.find(
      (l) => l.lotNumber === 'BTX-2609A',
    );
    if (!targetLot) {
      return {
        state,
        updatedPlan: activePlan ?? null,
        description: 'Lot BTX-2609A not found in inventory.',
      };
    }

    const deduction = Math.min(48, targetLot.remainingUnits);
    const nextRemaining = targetLot.remainingUnits - deduction;

    const nextLots = state.inventoryLots.map((lot) =>
      lot.lotNumber === targetLot.lotNumber
        ? { ...lot, remainingUnits: nextRemaining }
        : lot,
    );

    const description = `Concurrent provider signed a ${deduction}u Botox chart from lot BTX-2609A (${targetLot.remainingUnits}u -> ${nextRemaining}u).`;

    let nextState = withRecomputedHash({
      ...state,
      stateVersion: nextVersion,
      inventoryLots: nextLots,
    });

    nextState = appendAudit(nextState, {
      kind: 'MUTATION',
      planId: activePlan?.id ?? null,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: nextVersion,
      summary: `Concurrent Botox draw on BTX-2609A (-${deduction}u)`,
      details: description,
    });

    const updatedPlan: AgentPlan | null =
      activePlan && activePlan.status === 'PROPOSED'
        ? {
            ...activePlan,
            status: 'STALE',
            staleReason: `Lot BTX-2609A dropped from ${targetLot.remainingUnits}u to ${nextRemaining}u due to a concurrent chart sign-off (v${activePlan.baseStateVersion} -> v${nextVersion}).`,
          }
        : (activePlan ?? null);

    return { state: nextState, updatedPlan, description };
  }

  // DISPATCH_QUEUED_SMS
  let dispatchedCount = 0;
  const nextMessages: QueuedMessage[] = state.queuedMessages.map((msg) => {
    if (msg.status === 'queued_quiet_hours') {
      dispatchedCount += 1;
      return { ...msg, status: 'sent' };
    }
    return msg;
  });

  const nextPatients = state.patients.map((patient) => ({
    ...patient,
    localHour: patient.timezone === 'America/Los_Angeles' ? 9 : 12,
  }));

  const nextClockLabel = `Day ${state.dayIndex} · 9:05 AM PT`;
  const description = `Clock advanced past 9:00 AM PT quiet hours (${nextClockLabel}); ${dispatchedCount} deferred SMS message(s) dispatched to carrier.`;

  let nextState = withRecomputedHash({
    ...state,
    stateVersion: nextVersion,
    simulatedHourPT: 9,
    simulatedClockLabel: nextClockLabel,
    patients: nextPatients,
    queuedMessages: nextMessages,
  });

  nextState = appendAudit(nextState, {
    kind: 'CLOCK_ADVANCE',
    planId: activePlan?.id ?? null,
    stateVersionBefore: state.stateVersion,
    stateVersionAfter: nextVersion,
    summary: `Dispatched ${dispatchedCount} quiet-hours SMS at 9:05 AM PT`,
    details: description,
  });

  return {
    state: nextState,
    updatedPlan: activePlan ?? null,
    description,
  };
}

export function applyPlan(state: ClinicState, plan: AgentPlan): ApplyResult {
  // 1. Idempotency check (runs first so retries of already-applied plans never 409)
  if (state.appliedIdempotencyKeys.includes(plan.idempotencyKey)) {
    const replayedPlan: AgentPlan = {
      ...plan,
      replayCount: plan.replayCount + 1,
    };
    const nextState = appendAudit(state, {
      kind: 'IDEMPOTENT_NOOP',
      planId: plan.id,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: state.stateVersion,
      summary: `Idempotent replay #${replayedPlan.replayCount} absorbed for ${plan.id}`,
      details: `Idempotency key ${plan.idempotencyKey} already applied — 0 duplicate clinical writes executed.`,
    });

    return {
      ok: true,
      code: 200,
      idempotentReplay: true,
      message: `200 OK (Idempotent Replay #${replayedPlan.replayCount}): key ${plan.idempotencyKey} already applied — 0 duplicate mutations.`,
      state: nextState,
      plan: replayedPlan,
    };
  }

  // 2. Budget cap enforcement (422)
  if (!plan.withinBudget || plan.estimatedCostCents > plan.budgetCapCents) {
    const blockedPlan: AgentPlan = {
      ...plan,
      withinBudget: false,
      status: 'BUDGET_BLOCKED',
    };
    const nextState = appendAudit(state, {
      kind: 'BUDGET_BLOCK',
      planId: plan.id,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: state.stateVersion,
      summary: `422 Budget cap blocked ${plan.id}`,
      details: `Estimated spend ${formatMoney(plan.estimatedCostCents)} exceeds cap ${formatMoney(plan.budgetCapCents)}. 0 clinical writes executed.`,
    });

    return {
      ok: false,
      code: 422,
      idempotentReplay: false,
      message: `422 Unprocessable: estimated spend ${formatMoney(plan.estimatedCostCents)} exceeds budget cap ${formatMoney(plan.budgetCapCents)}.`,
      state: nextState,
      plan: blockedPlan,
    };
  }

  // 3. Stale-plan optimistic concurrency precondition (409)
  if (
    plan.baseStateVersion !== state.stateVersion ||
    plan.baseStateHash !== state.stateHash ||
    plan.status === 'STALE'
  ) {
    const staleReason =
      plan.staleReason ??
      `STALE_PLAN_PRECONDITION: plan snapshot v${plan.baseStateVersion} (${plan.baseStateHash}) does not match live clinic state v${state.stateVersion} (${state.stateHash}).`;

    const stalePlan: AgentPlan = {
      ...plan,
      status: 'STALE',
      staleReason,
    };

    const nextState = appendAudit(state, {
      kind: 'STALE_REJECT',
      planId: plan.id,
      stateVersionBefore: state.stateVersion,
      stateVersionAfter: state.stateVersion,
      summary: `409 STALE_PLAN_PRECONDITION rejected ${plan.id}`,
      details: `${staleReason} Re-propose against v${state.stateVersion} before applying.`,
    });

    return {
      ok: false,
      code: 409,
      idempotentReplay: false,
      message: `409 STALE_PLAN_PRECONDITION: ${staleReason}`,
      state: nextState,
      plan: stalePlan,
    };
  }

  // 4. Atomic Apply
  let workingState = state;
  const applyMcpInvocations: McpInvocation[] = [];
  for (const action of plan.actions) {
    const mcpResult = executeMcpCall(
      'CLINICAL_MCP',
      action.mcpTool,
      `APPLY ${plan.id}: ${action.targetLabel}`,
      workingState,
    );
    workingState = mcpResult.state;
    applyMcpInvocations.push(mcpResult.invocation);
  }

  const nextPatients = workingState.patients.map((p) => ({
    ...p,
    lastLoopCycleContacted: { ...p.lastLoopCycleContacted },
  }));
  const nextSlots = workingState.slots.map((s) => ({ ...s }));
  const nextLots = workingState.inventoryLots.map((l) => ({ ...l }));
  const nextCharts = workingState.chartedProcedures.map((c) => ({ ...c }));
  const nextMessages = workingState.queuedMessages.map((m) => ({ ...m }));
  const nextPurchaseOrders = workingState.purchaseOrders.map((po) => ({ ...po }));
  const nextGfeRequests = workingState.gfeRequests.map((g) => ({ ...g }));
  const nextInventoryKeys = [...workingState.appliedInventoryKeys];
  const nextIdempotencyKeys = [
    ...workingState.appliedIdempotencyKeys,
    plan.idempotencyKey,
  ];

  const loopTouchedPatientIds = new Set<string>();

  for (const action of plan.actions) {
    if (action.patientId) {
      loopTouchedPatientIds.add(action.patientId);
    }

    switch (action.actionType) {
      case 'HOLD_SLOT': {
        const slot = nextSlots.find((s) => s.id === action.slotId);
        if (slot && slot.status === 'open') {
          slot.status = 'held';
          slot.patientId = action.patientId ?? null;
          slot.holdPlanId = plan.id;
          slot.autoReleaseHours = 24;
        }
        break;
      }

      case 'QUEUE_SMS': {
        const dedupeKey =
          action.dedupeKey ?? `sms:${plan.id}:${action.targetId}`;
        const alreadyQueued = nextMessages.some(
          (m) => m.dedupeKey === dedupeKey && m.status !== 'cancelled',
        );
        if (!alreadyQueued) {
          const patient = nextPatients.find((p) => p.id === action.patientId);
          const msg: QueuedMessage = {
            id: `MSG-${String(nextMessages.length + 1).padStart(3, '0')}`,
            patientId: action.patientId ?? action.targetId,
            patientCode: patient?.code ?? action.targetId,
            planId: plan.id,
            dedupeKey,
            bodyPreview: action.smsBody ?? action.afterSummary,
            scheduledForLocal: action.scheduledLocalTime ?? 'Immediate',
            deferredForQuietHours: Boolean(action.deferredForQuietHours),
            costCents: action.costCents,
            status: action.deferredForQuietHours
              ? 'queued_quiet_hours'
              : 'sent',
          };
          nextMessages.push(msg);
        }
        break;
      }

      case 'DEDUCT_FEFO_LOT': {
        const chartId = action.chartId ?? action.targetId;
        const lotNumber = action.lotNumber ?? action.targetId;
        const units = action.units ?? 0;
        const invKey = `inv:${chartId}:${lotNumber}`;

        if (
          nextInventoryKeys.includes(`inv:${chartId}`) ||
          nextInventoryKeys.includes(invKey)
        ) {
          break;
        }

        const lot = nextLots.find((l) => l.lotNumber === lotNumber);
        if (lot && units > 0) {
          lot.remainingUnits = Math.max(0, lot.remainingUnits - units);
          nextInventoryKeys.push(invKey);
        }

        const chart = nextCharts.find((c) => c.chartId === chartId);
        if (chart) {
          chart.reconciledLedgerKey = `inv:${chartId}`;
        }
        break;
      }

      case 'RECORD_DEFERRED_LIABILITY': {
        const chartId = action.chartId ?? action.targetId;
        const chart = nextCharts.find((c) => c.chartId === chartId);
        if (chart) {
          chart.reconciledLedgerKey = `def:${chartId}`;
        }
        break;
      }

      case 'CREATE_DRAFT_PO': {
        const unitsTotal = action.units ?? MEDVELLE_REORDER_VIALS * BOTOX_VIAL_UNITS;
        const po: PurchaseOrder = {
          id: `PO-${String(nextPurchaseOrders.length + 1).padStart(3, '0')}`,
          planId: plan.id,
          vendor: 'Medvelle',
          sku: action.sku ?? 'BOTOX_100U',
          vials: Math.max(1, Math.round(unitsTotal / BOTOX_VIAL_UNITS)),
          unitsTotal,
          estimatedCostCents: action.costCents,
          status: 'draft',
        };
        nextPurchaseOrders.push(po);
        break;
      }

      case 'RESCHEDULE_CONFLICT_SLOT': {
        const oldSlot = nextSlots.find((s) => s.id === action.slotId);
        const newSlot = nextSlots.find((s) => s.id === action.newSlotId);
        if (oldSlot && newSlot) {
          oldSlot.status = 'open';
          oldSlot.patientId = null;
          oldSlot.holdPlanId = null;
          oldSlot.autoReleaseHours = null;

          newSlot.status = 'booked';
          newSlot.patientId = action.patientId ?? null;
          newSlot.holdPlanId = plan.id;
          newSlot.autoReleaseHours = null;
        }
        break;
      }

      case 'TRIGGER_SPAKINECT_GFE': {
        const gfe: GfeRequest = {
          id: `GFE-${String(nextGfeRequests.length + 1).padStart(3, '0')}`,
          planId: plan.id,
          patientId: action.patientId ?? action.targetId,
          partner: 'Spakinect',
          feeCents: action.costCents,
          status: 'requested',
        };
        nextGfeRequests.push(gfe);
        break;
      }

      case 'APPLY_CREDIT': {
        const patient = nextPatients.find((p) => p.id === action.patientId);
        if (patient) {
          patient.walletCents += action.costCents;
        }
        break;
      }

      case 'HOLD_CONSENT_GATE': {
        // Policy lock recorded via CLINICAL_MCP + audit trail; patient marketingPhotoConsent stays false.
        break;
      }
    }
  }

  if (plan.scenarioId === 'loop-daily-recall' && plan.cycleKey) {
    for (const patientId of loopTouchedPatientIds) {
      const patient = nextPatients.find((p) => p.id === patientId);
      if (patient) {
        patient.lastLoopCycleContacted['loop-daily-recall'] = plan.cycleKey;
      }
    }
  }

  const nextVersion = workingState.stateVersion + 1;
  let nextState = withRecomputedHash({
    ...workingState,
    stateVersion: nextVersion,
    patients: nextPatients,
    slots: nextSlots,
    inventoryLots: nextLots,
    chartedProcedures: nextCharts,
    queuedMessages: nextMessages,
    purchaseOrders: nextPurchaseOrders,
    gfeRequests: nextGfeRequests,
    appliedIdempotencyKeys: nextIdempotencyKeys,
    appliedInventoryKeys: nextInventoryKeys,
  });

  nextState = appendAudit(nextState, {
    kind: 'APPLY',
    planId: plan.id,
    stateVersionBefore: state.stateVersion,
    stateVersionAfter: nextVersion,
    summary: `Applied ${plan.id} · ${plan.actions.length} action(s), ${formatMoney(plan.estimatedCostCents)}`,
    details: `Atomic commit v${state.stateVersion} -> v${nextVersion} (${nextState.stateHash}). Idempotency key: ${plan.idempotencyKey}.`,
  });

  const appliedPlan: AgentPlan = {
    ...plan,
    status: 'APPLIED',
    appliedAt: makeTimestamp(nextState),
    mcpTrace: [...plan.mcpTrace, ...applyMcpInvocations],
  };

  return {
    ok: true,
    code: 200,
    idempotentReplay: false,
    message: `200 OK: applied ${plan.actions.length} action(s) atomically (v${state.stateVersion} -> v${nextVersion}).`,
    state: nextState,
    plan: appliedPlan,
  };
}

export function undoPlan(state: ClinicState, plan: AgentPlan): UndoResult {
  if (plan.status !== 'APPLIED') {
    return {
      ok: false,
      revertedCount: 0,
      irreversibleCount: 0,
      compensatingActions: [],
      message: `Plan ${plan.id} has status ${plan.status}; only APPLIED plans can be undone.`,
      state,
      plan,
    };
  }

  const nextPatients = state.patients.map((p) => ({
    ...p,
    lastLoopCycleContacted: { ...p.lastLoopCycleContacted },
  }));
  const nextSlots = state.slots.map((s) => ({ ...s }));
  const nextLots = state.inventoryLots.map((l) => ({ ...l }));
  const nextCharts = state.chartedProcedures.map((c) => ({ ...c }));
  const nextMessages = state.queuedMessages.map((m) => ({ ...m }));
  const nextPurchaseOrders = state.purchaseOrders.map((po) => ({ ...po }));
  const nextGfeRequests = state.gfeRequests.map((g) => ({ ...g }));
  let nextInventoryKeys = [...state.appliedInventoryKeys];

  let revertedCount = 0;
  let irreversibleCount = 0;
  const compensatingActions: string[] = [];
  const sentSmsPatientIds = new Set<string>();
  const loopTouchedPatientIds = new Set<string>();

  for (const action of plan.actions) {
    if (action.patientId) {
      loopTouchedPatientIds.add(action.patientId);
    }

    switch (action.actionType) {
      case 'HOLD_SLOT': {
        const slot = nextSlots.find((s) => s.id === action.slotId);
        if (slot && slot.holdPlanId === plan.id && slot.status === 'held') {
          slot.status = 'open';
          slot.patientId = null;
          slot.holdPlanId = null;
          slot.autoReleaseHours = null;
          revertedCount += 1;
        } else {
          irreversibleCount += 1;
          compensatingActions.push(
            `Slot ${action.slotId ?? action.targetId} is no longer held by ${plan.id} — coordinate manually with front desk.`,
          );
        }
        break;
      }

      case 'QUEUE_SMS': {
        const dedupeKey =
          action.dedupeKey ?? `sms:${plan.id}:${action.targetId}`;
        const msg = nextMessages.find(
          (m) => m.planId === plan.id && m.dedupeKey === dedupeKey,
        );
        if (msg && msg.status === 'queued_quiet_hours') {
          msg.status = 'cancelled';
          revertedCount += 1;
        } else if (msg && msg.status === 'sent') {
          irreversibleCount += 1;
          sentSmsPatientIds.add(msg.patientId);
          compensatingActions.push(
            `SMS already delivered to ${msg.patientCode} — draft apology / opt-out courtesy follow-up instead of silent delete`,
          );
        } else if (msg && msg.status === 'cancelled') {
          revertedCount += 1;
        }
        break;
      }

      case 'DEDUCT_FEFO_LOT': {
        const chartId = action.chartId ?? action.targetId;
        const lotNumber = action.lotNumber ?? action.targetId;
        const units = action.units ?? 0;
        const invKey = `inv:${chartId}:${lotNumber}`;

        const lot = nextLots.find((l) => l.lotNumber === lotNumber);
        if (lot && units > 0) {
          lot.remainingUnits += units;
        }
        const chart = nextCharts.find((c) => c.chartId === chartId);
        if (chart) {
          chart.reconciledLedgerKey = null;
        }
        nextInventoryKeys = nextInventoryKeys.filter(
          (k) => k !== invKey && k !== `inv:${chartId}`,
        );
        revertedCount += 1;
        break;
      }

      case 'RECORD_DEFERRED_LIABILITY': {
        const chartId = action.chartId ?? action.targetId;
        const chart = nextCharts.find((c) => c.chartId === chartId);
        if (chart) {
          chart.reconciledLedgerKey = null;
        }
        revertedCount += 1;
        break;
      }

      case 'CREATE_DRAFT_PO': {
        const po = nextPurchaseOrders.find(
          (p) => p.planId === plan.id && p.status === 'draft',
        );
        if (po) {
          po.status = 'voided';
        }
        revertedCount += 1;
        break;
      }

      case 'RESCHEDULE_CONFLICT_SLOT': {
        const oldSlot = nextSlots.find((s) => s.id === action.slotId);
        const newSlot = nextSlots.find((s) => s.id === action.newSlotId);
        if (oldSlot) {
          oldSlot.status = 'conflict';
          oldSlot.patientId = action.patientId ?? null;
          oldSlot.holdPlanId = null;
          oldSlot.autoReleaseHours = null;
        }
        if (newSlot) {
          newSlot.status = 'open';
          newSlot.patientId = null;
          newSlot.holdPlanId = null;
          newSlot.autoReleaseHours = null;
        }
        revertedCount += 1;
        break;
      }

      case 'TRIGGER_SPAKINECT_GFE': {
        const patientId = action.patientId ?? action.targetId;
        const gfe = nextGfeRequests.find(
          (g) =>
            g.planId === plan.id &&
            g.patientId === patientId &&
            g.status === 'requested',
        );
        if (gfe) {
          gfe.status = 'cancelled';
        }
        revertedCount += 1;
        break;
      }

      case 'APPLY_CREDIT': {
        const patient = nextPatients.find((p) => p.id === action.patientId);
        if (patient) {
          patient.walletCents = Math.max(
            0,
            patient.walletCents - action.costCents,
          );
        }
        revertedCount += 1;
        break;
      }

      case 'HOLD_CONSENT_GATE': {
        revertedCount += 1;
        break;
      }
    }
  }

  if (plan.scenarioId === 'loop-daily-recall' && plan.cycleKey) {
    for (const patientId of loopTouchedPatientIds) {
      if (sentSmsPatientIds.has(patientId)) continue;
      const patient = nextPatients.find((p) => p.id === patientId);
      if (
        patient &&
        patient.lastLoopCycleContacted['loop-daily-recall'] === plan.cycleKey
      ) {
        delete patient.lastLoopCycleContacted['loop-daily-recall'];
      }
    }
  }

  const nextVersion = state.stateVersion + 1;
  const nextStatus: AgentPlan['status'] =
    irreversibleCount === 0 ? 'REVERTED' : 'PARTIALLY_REVERTED';

  const revertedSummary =
    irreversibleCount === 0
      ? `Reverted all ${revertedCount} action(s) cleanly.`
      : `Reverted ${revertedCount} action(s); ${irreversibleCount} external action(s) already dispatched and require compensating follow-up.`;

  let nextState = withRecomputedHash({
    ...state,
    stateVersion: nextVersion,
    patients: nextPatients,
    slots: nextSlots,
    inventoryLots: nextLots,
    chartedProcedures: nextCharts,
    queuedMessages: nextMessages,
    purchaseOrders: nextPurchaseOrders,
    gfeRequests: nextGfeRequests,
    appliedInventoryKeys: nextInventoryKeys,
  });

  nextState = appendAudit(nextState, {
    kind: 'UNDO',
    planId: plan.id,
    stateVersionBefore: state.stateVersion,
    stateVersionAfter: nextVersion,
    summary: `${nextStatus}: ${plan.id} (${revertedCount} reverted, ${irreversibleCount} irreversible)`,
    details:
      compensatingActions.length > 0
        ? `${revertedSummary} Compensating: ${compensatingActions.join(' | ')}`
        : revertedSummary,
  });

  const updatedPlan: AgentPlan = {
    ...plan,
    status: nextStatus,
    revertedSummary,
  };

  return {
    ok: true,
    revertedCount,
    irreversibleCount,
    compensatingActions,
    message: revertedSummary,
    state: nextState,
    plan: updatedPlan,
  };
}

export function advanceLoopDay(state: ClinicState): ClinicState {
  const nextDayIndex = state.dayIndex + 1;
  const nextVersion = state.stateVersion + 1;
  const nextClockLabel = `Day ${nextDayIndex} · 9:05 AM PT`;

  const nextPatients = state.patients.map((patient) => ({
    ...patient,
    daysSinceLastVisit: patient.daysSinceLastVisit + 1,
    localHour: patient.timezone === 'America/Los_Angeles' ? 9 : 12,
    lastLoopCycleContacted: { ...patient.lastLoopCycleContacted },
  }));

  let nextState = withRecomputedHash({
    ...state,
    stateVersion: nextVersion,
    dayIndex: nextDayIndex,
    simulatedHourPT: 9,
    simulatedClockLabel: nextClockLabel,
    patients: nextPatients,
  });

  nextState = appendAudit(nextState, {
    kind: 'CLOCK_ADVANCE',
    planId: null,
    stateVersionBefore: state.stateVersion,
    stateVersionAfter: nextVersion,
    summary: `Advanced loop clock to ${nextClockLabel}`,
    details: `Incremented dayIndex (${state.dayIndex} -> ${nextDayIndex}) and aged all patient daysSinceLastVisit by +1 day for /loop evaluation.`,
  });

  return nextState;
}
