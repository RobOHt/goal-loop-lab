import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  Globe,
  Plus,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';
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
} from '../engine/liveAuditEngine';
import type { SurfaceProbeFinding } from '../engine/types';

type AuditMode = 'observed_live' | 'fixed';

const TENANT_TITLE_ROUTES = [
  '/demo/self-schedule',
  '/demo/shop',
  '/demo/embed/chat',
  '/demo/pay',
  '/demo/gift-cards/balance',
  '/demo/reviews',
] as const;

function getSeverityBadgeClass(severity: SurfaceProbeFinding['severity']): string {
  if (severity === 'high') return 'badge-crimson';
  if (severity === 'medium') return 'badge-amber';
  return 'badge-neutral';
}

export function LiveAuditTab() {
  const [mode, setMode] = useState<AuditMode>('observed_live');
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [visibleSlotLimit, setVisibleSlotLimit] = useState<number>(7);
  const [activeRoute, setActiveRoute] = useState<string>('/demo/embed/chat');

  const evaluatedServices = useMemo(
    () => evaluateSelfScheduleServices(LIVE_DEMO_SERVICES, selectedServiceIds, mode),
    [selectedServiceIds, mode],
  );

  const visibleServices = evaluatedServices.filter((row) => row.visibleInPublicCatalog);
  const hiddenServices = evaluatedServices.filter((row) => !row.visibleInPublicCatalog);

  const availability = useMemo(
    () => evaluateAvailabilityPanel(selectedServiceIds, LIVE_DEMO_SERVICES, mode),
    [selectedServiceIds, mode],
  );

  const eveningToggle = useMemo(
    () => evaluateEveningSlotToggle(EVENING_SLOTS_DEC20, visibleSlotLimit, mode),
    [visibleSlotLimit, mode],
  );

  const evaluatedShop = useMemo(() => evaluateShopCatalog(LIVE_SHOP_ITEMS, mode), [mode]);

  const activeTitle = useMemo(
    () => evaluateTenantTitle('Decoda Med Spa', activeRoute, mode),
    [activeRoute, mode],
  );

  function toggleService(serviceId: string, selectable: boolean) {
    setSelectedServiceIds((prev) => {
      if (prev.includes(serviceId)) {
        return prev.filter((id) => id !== serviceId);
      }
      if (!selectable || prev.length >= 2) {
        return prev;
      }
      return [...prev, serviceId];
    });
  }

  function handleReproZeroMin() {
    setSelectedServiceIds(['dysport-medium-area']);
  }

  function handleClearSelection() {
    setSelectedServiceIds([]);
  }

  const emptyVisitBugCount = evaluatedServices.filter(
    (r) => r.reasonCode === 'EMPTY_VISIT_WRONG_COPY',
  ).length;
  const shopDiscountLeakCount = evaluatedShop.filter((r) => r.hasMisleadingDiscountBadge).length;
  const shopMiscatCount = evaluatedShop.filter((r) => r.hasMiscategorizedMembership).length;

  return (
    <div className="stack-lg">
      <section className="hero-band">
        <div className="hero-band-row">
          <div className="hero-copy">
            <span className="section-eyebrow">
              <Globe size={14} />
              Live Surface Reproduction &amp; State Machine Fixes
            </span>
            <h1 className="hero-serif">
              Four reproducible live defects on app.decodahealth.com/demo, fixed interactively.
            </h1>
            <p className="hero-lead">
              Toggle between the exact behavior observed on live Decoda demo surfaces and the fixed
              state machine below. Every widget executes pure deterministic evaluators covering
              empty-visit conflict copy, 0-minute booking dead-ends, redundant slot expansion,
              storefront discount leaks, and white-label document titles.
            </p>
          </div>

          <div className="control-group">
            <span className="control-label">Global State Machine Mode</span>
            <div className="segmented-toggle" role="group" aria-label="Audit mode switch">
              <button
                type="button"
                className={`toggle-opt ${mode === 'observed_live' ? 'active tone-crimson' : ''}`}
                onClick={() => setMode('observed_live')}
              >
                <ShieldAlert size={13} />
                Observed Live Behavior (Bug)
              </button>
              <button
                type="button"
                className={`toggle-opt ${mode === 'fixed' ? 'active tone-sage' : ''}`}
                onClick={() => setMode('fixed')}
              >
                <ShieldCheck size={13} />
                Fixed State Machine
              </button>
            </div>
          </div>
        </div>

        <div className="callout callout-amber">
          <div className="callout-title">
            <AlertCircle size={15} />
            Read-Only Live Verification Notice (2026-12-20 / 2026-12-21)
          </div>
          <div className="callout-body">
            Every defect reproduced below was observed directly on live{' '}
            <span className="mono">app.decodahealth.com/demo</span> and{' '}
            <span className="mono">decodahealth.com</span> on December 20 and 21, 2026 using
            read-only browsing only. Zero bookings, form submissions, or writes were executed
            against any live tenant.
          </div>
        </div>
      </section>

      {/* WIDGET 1: /demo/self-schedule Service Picker & 0 min Dead-End Repro */}
      <section className="card">
        <div className="card-header">
          <div>
            <span className="section-eyebrow">Widget 1 &middot; /demo/self-schedule</span>
            <h2 className="section-title">
              Service Picker Empty-Visit Copy Bug &amp; 0 min Availability Dead-End
            </h2>
            <p className="card-subtitle">
              Select up to 2 treatments with <span className="mono">+</span>. Try selecting{' '}
              <strong>Dysport Medium Area (0 min)</strong> or inspecting the list with 0 items
              selected.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleClearSelection}
            >
              Empty Visit (0 Selected)
            </button>
            <button
              type="button"
              className="btn btn-accent-outline btn-sm"
              onClick={handleReproZeroMin}
            >
              Trigger 0 min Dead-End
            </button>
          </div>
        </div>

        <div className="card-body">
          <div className="split-layout">
            <div className="stack-sm">
              <div className="subhead-row">
                <span className="control-label">
                  Public Service Catalog ({visibleServices.length} visible)
                </span>
                <span className="mono muted-xs">{selectedServiceIds.length} / 2 selected</span>
              </div>

              {mode === 'observed_live' && emptyVisitBugCount > 0 && (
                <div className="callout callout-crimson">
                  <div className="callout-title">
                    <AlertTriangle size={14} />
                    Empty-Visit Copy Defect Active ({emptyVisitBugCount} treatments)
                  </div>
                  <div className="callout-body">
                    With 0 treatments selected, Total Look, Hydraplane, and Hydrafacial display
                    &ldquo;Can&rsquo;t be added to the treatments already in your visit.&rdquo;
                  </div>
                </div>
              )}

              <div className="service-list">
                {visibleServices.map((row) => {
                  const isSelected = selectedServiceIds.includes(row.item.id);
                  const isZeroLeak = row.reasonCode === 'ZERO_DURATION_LEAKED';
                  const rowClass = isSelected
                    ? 'service-row selected'
                    : isZeroLeak
                      ? 'service-row warning'
                      : !row.selectable
                        ? 'service-row disabled'
                        : 'service-row';

                  return (
                    <div key={row.item.id} className={rowClass}>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <strong>{row.item.name}</strong>
                          <span
                            className={`badge mono ${
                              row.item.durationMinutes <= 0 ? 'badge-crimson' : 'badge-neutral'
                            }`}
                          >
                            {row.item.durationMinutes} min
                          </span>
                          <span className="mono muted-xs">{row.item.priceLabel}</span>
                          {row.item.depositLabel && (
                            <span className="muted-xs">{row.item.depositLabel}</span>
                          )}
                        </div>
                        <div className="muted-xs" style={{ marginTop: 3 }}>
                          {row.item.subtitle}
                        </div>
                        {row.badgeText && (
                          <div style={{ marginTop: 6 }}>
                            <span
                              className={`badge ${
                                row.reasonCode === 'EMPTY_VISIT_WRONG_COPY'
                                  ? 'badge-crimson'
                                  : 'badge-neutral'
                              }`}
                            >
                              {row.badgeText}
                            </span>
                          </div>
                        )}
                        {isZeroLeak && (
                          <div style={{ marginTop: 6 }}>
                            <span className="badge badge-amber">
                              Leaked 0 min service: selectable in live demo
                            </span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        className={`btn btn-sm ${
                          isSelected ? 'btn-primary' : 'btn-secondary'
                        }`}
                        disabled={!isSelected && !row.selectable}
                        onClick={() => toggleService(row.item.id, row.selectable)}
                        aria-label={
                          isSelected
                            ? `Remove ${row.item.name}`
                            : `Add ${row.item.name}`
                        }
                      >
                        {isSelected ? <X size={14} /> : <Plus size={14} />}
                        <span>{isSelected ? 'Added' : 'Add'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>

              {hiddenServices.length > 0 && (
                <div className="callout callout-sage">
                  <div className="callout-title">
                    <EyeOff size={14} />
                    Blocked from Public Booking at Publish Time ({hiddenServices.length})
                  </div>
                  <div className="callout-body stack-sm" style={{ gap: 4 }}>
                    {hiddenServices.map((row) => (
                      <div key={row.item.id}>
                        <strong>{row.item.name}</strong> ({row.item.durationMinutes} min):{' '}
                        {row.badgeText}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Availability Panel */}
            <div className="stack-sm">
              <span className="control-label">Availability Engine Response</span>
              <div className="card card-elevated">
                <div className="card-body">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <strong>Date &amp; Time Lookup</strong>
                    <span
                      className={`badge ${
                        availability.isInfiniteSpinner
                          ? 'badge-crimson'
                          : availability.warningBanner
                            ? 'badge-amber'
                            : availability.openSlotsCount > 0
                              ? 'badge-sage'
                              : 'badge-neutral'
                      }`}
                    >
                      {availability.isInfiniteSpinner
                        ? '0-Min Dead-End'
                        : availability.warningBanner
                          ? 'Blocked Safely'
                          : availability.openSlotsCount > 0
                            ? `${availability.openSlotsCount} Open Slots`
                            : 'Idle'}
                    </span>
                  </div>

                  <p style={{ fontSize: 14, fontWeight: 500 }}>{availability.statusText}</p>

                  {availability.daysMarkedClosed > 0 && (
                    <div className="callout callout-crimson">
                      <div className="callout-title">
                        <AlertTriangle size={14} />
                        {availability.daysMarkedClosed} days Closed
                      </div>
                      <div className="callout-body">
                        Calendar marks every date in the next {availability.daysMarkedClosed} days
                        as Closed because a 0-minute duration query never resolves valid slot
                        intervals.
                      </div>
                    </div>
                  )}

                  {availability.isInfiniteSpinner && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--amber-bg)',
                        border: '1px solid var(--amber-border)',
                        color: 'var(--amber)',
                        fontSize: 13,
                        fontWeight: 500,
                      }}
                    >
                      <span className="spinner" aria-hidden="true" />
                      <span>
                        Finding open times... (observed transiently on Dec 20 before settling on all
                        days Closed through Feb 2027)
                      </span>
                    </div>
                  )}

                  {availability.warningBanner && (
                    <div className="callout callout-sage">
                      <div className="callout-title">
                        <CheckCircle2 size={14} />
                        Clean Termination Guardrail
                      </div>
                      <div className="callout-body">{availability.warningBanner}</div>
                    </div>
                  )}

                  {availability.openSlotsCount > 0 && (
                    <div className="slot-pills">
                      {EVENING_SLOTS_DEC20.slice(0, 5).map((slot) => (
                        <span key={slot} className="slot-pill">
                          {slot}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* WIDGET 2: Evening Slots + /demo/shop + White-Label <title> */}
      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <span className="section-eyebrow">
                <CalendarClock size={13} />
                Widget 2A &middot; Sunday Dec 20 Evening Slots
              </span>
              <h2 className="section-title">Redundant &ldquo;Show all 7&rdquo; Toggle</h2>
            </div>
            <div className="segmented-toggle" role="group" aria-label="Visible slot limit">
              <button
                type="button"
                className={`toggle-opt ${visibleSlotLimit === 7 ? 'active' : ''}`}
                onClick={() => setVisibleSlotLimit(7)}
              >
                Limit 7 (Live Default)
              </button>
              <button
                type="button"
                className={`toggle-opt ${visibleSlotLimit === 4 ? 'active' : ''}`}
                onClick={() => setVisibleSlotLimit(4)}
              >
                Limit 4
              </button>
            </div>
          </div>

          <div className="card-body">
            <div className="slot-pills">
              {eveningToggle.visibleSlots.map((slot) => (
                <span key={slot} className="slot-pill">
                  {slot}
                </span>
              ))}
            </div>

            {eveningToggle.showExpandButton ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setVisibleSlotLimit(EVENING_SLOTS_DEC20.length)}
                >
                  {eveningToggle.expandButtonLabel}
                </button>
                {eveningToggle.redundantToggleBug ? (
                  <span className="badge badge-crimson">
                    Bug: All {EVENING_SLOTS_DEC20.length} slots are already visible
                  </span>
                ) : (
                  <span className="badge badge-sage">
                    Valid: {EVENING_SLOTS_DEC20.length - eveningToggle.visibleSlots.length} more
                    slots hidden
                  </span>
                )}
              </div>
            ) : (
              <div className="callout callout-sage">
                <div className="callout-title">
                  <CheckCircle2 size={14} />
                  Redundant Expand Control Suppressed
                </div>
                <div className="callout-body">
                  All {EVENING_SLOTS_DEC20.length} evening times fit within the visible limit (
                  {visibleSlotLimit}), so the expand button is not rendered.
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <span className="section-eyebrow">
                <Globe size={13} />
                Widget 2C &middot; White-Label &lt;title&gt; Inspector
              </span>
              <h2 className="section-title">Tenant Brand Leak Across Routes</h2>
            </div>
            <span
              className={`badge ${
                mode === 'observed_live' && activeTitle === 'Decoda Health'
                  ? 'badge-crimson'
                  : 'badge-sage'
              }`}
            >
              {mode === 'observed_live' && activeTitle === 'Decoda Health'
                ? 'Vendor Brand Leak'
                : 'Clinic White-Labeled'}
            </span>
          </div>

          <div className="card-body">
            <div className="command-chips">
              {TENANT_TITLE_ROUTES.map((route) => (
                <button
                  key={route}
                  type="button"
                  className={`chip-btn mono ${activeRoute === route ? 'active' : ''}`}
                  onClick={() => setActiveRoute(route)}
                >
                  {route}
                </button>
              ))}
            </div>

            <div className="browser-chrome">
              <div className="browser-tabbar">
                <div className="browser-dots" aria-hidden="true">
                  <span className="browser-dot" />
                  <span className="browser-dot" />
                  <span className="browser-dot" />
                </div>
                <div className="browser-tab">&lt;title&gt; {activeTitle}</div>
              </div>
              <div className="browser-urlbar">https://app.decodahealth.com{activeRoute}</div>
              <div style={{ padding: '12px 14px' }}>
                <div className="inspector-list">
                  {TENANT_TITLE_ROUTES.map((route) => {
                    const renderedTitle = evaluateTenantTitle('Decoda Med Spa', route, mode);
                    const isLeak = renderedTitle === 'Decoda Health';
                    return (
                      <div key={route} className="inspector-row">
                        <span className="mono" style={{ fontSize: 12 }}>
                          {route}
                        </span>
                        <span
                          className={`badge mono ${isLeak ? 'badge-crimson' : 'badge-sage'}`}
                        >
                          {renderedTitle}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* WIDGET 2B: /demo/shop Categorization & Blanket 15% Discount Leak */}
      <section className="card">
        <div className="card-header">
          <div>
            <span className="section-eyebrow">
              <ShoppingBag size={13} />
              Widget 2B &middot; /demo/shop Storefront Audit
            </span>
            <h2 className="section-title">
              Membership Categorization &amp; Blanket 15% Discount Leak
            </h2>
            <p className="card-subtitle">
              Live storefront files recurring memberships under &ldquo;Other&rdquo; and displays
              15% member discount promos on gift cards, memberships, and prepaid packages.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {shopMiscatCount > 0 ? (
              <span className="badge badge-crimson">
                {shopMiscatCount} memberships in &ldquo;Other&rdquo;
              </span>
            ) : (
              <span className="badge badge-sage">Memberships categorized cleanly</span>
            )}
            {shopDiscountLeakCount > 0 ? (
              <span className="badge badge-crimson">
                {shopDiscountLeakCount} misleading 15% badges
              </span>
            ) : (
              <span className="badge badge-sage">0 discount leaks</span>
            )}
          </div>
        </div>

        <div className="card-body">
          <div className="shop-grid">
            {evaluatedShop.map((entry) => {
              const isFlagged =
                entry.hasMisleadingDiscountBadge || entry.hasMiscategorizedMembership;
              return (
                <div
                  key={entry.item.id}
                  className={`shop-item-card ${isFlagged ? 'flagged' : ''}`}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span
                      className={`badge ${
                        entry.hasMiscategorizedMembership ? 'badge-crimson' : 'badge-neutral'
                      }`}
                    >
                      {entry.displayCategory}
                    </span>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {entry.item.priceLabel}
                    </span>
                  </div>

                  <div style={{ fontWeight: 600, fontSize: 13 }}>{entry.item.name}</div>
                  {entry.item.billingLabel && (
                    <div className="muted-xs">{entry.item.billingLabel}</div>
                  )}

                  {entry.memberDiscountBadge ? (
                    <div style={{ marginTop: 'auto', paddingTop: 4 }}>
                      <span
                        className={`badge ${
                          entry.hasMisleadingDiscountBadge ? 'badge-crimson' : 'badge-sage'
                        }`}
                        style={{ whiteSpace: 'normal' }}
                      >
                        {entry.memberDiscountBadge}
                      </span>
                    </div>
                  ) : (
                    <div style={{ marginTop: 'auto', paddingTop: 4 }}>
                      <span className="badge badge-neutral">
                        Excluded from member discount (accurate)
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* WIDGET 3: Verified Public Surface Findings Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <span className="section-eyebrow">Widget 3 &middot; Verified Live Probes</span>
            <h2 className="section-title">Public Surface Findings Ledger</h2>
            <p className="card-subtitle">
              Direct HTTP and DOM observations recorded on 2026-12-20 and 2026-12-21 with root
              causes and concrete engineering fixes.
            </p>
          </div>
          <span className="badge badge-neutral mono">
            {SURFACE_PROBE_FINDINGS.length} verified findings
          </span>
        </div>

        <div className="card-body">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 96 }}>Severity</th>
                  <th style={{ width: 250 }}>URL &amp; Observed Status</th>
                  <th>Observed Live &amp; Root Cause</th>
                  <th style={{ width: 280 }}>Recommended Fix</th>
                </tr>
              </thead>
              <tbody>
                {SURFACE_PROBE_FINDINGS.map((finding) => (
                  <tr key={finding.id}>
                    <td>
                      <div className="stack-sm" style={{ gap: 6 }}>
                        <span
                          className={`badge ${getSeverityBadgeClass(finding.severity)}`}
                          style={{ width: 'fit-content', textTransform: 'uppercase' }}
                        >
                          {finding.severity}
                        </span>
                        <span className="mono muted-xs">{finding.verifiedDate}</span>
                      </div>
                    </td>
                    <td>
                      <div
                        className="mono"
                        style={{ fontSize: 12, wordBreak: 'break-all', fontWeight: 600 }}
                      >
                        {finding.url}
                      </div>
                      <div style={{ marginTop: 6 }}>
                        <span className="badge badge-neutral" style={{ whiteSpace: 'normal' }}>
                          {finding.observedStatus}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{finding.observedLive}</div>
                      <div className="text-secondary" style={{ fontSize: 12.5, marginTop: 6 }}>
                        <strong>Root cause:</strong> {finding.rootCause}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontSize: 12.5 }}>{finding.recommendedFix}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

export default LiveAuditTab;
