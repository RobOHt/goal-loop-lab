import type {
  AuditServiceItem,
  AuditShopItem,
  EvaluatedServiceRow,
  SurfaceProbeFinding,
} from './types';

export interface AvailabilityPanelState {
  statusText: string;
  isInfiniteSpinner: boolean;
  openSlotsCount: number;
  daysMarkedClosed: number;
  warningBanner: string | null;
}

export interface EveningSlotToggleState {
  visibleSlots: string[];
  showExpandButton: boolean;
  expandButtonLabel: string | null;
  redundantToggleBug: boolean;
}

export interface EvaluatedShopItem {
  item: AuditShopItem;
  displayCategory: string;
  memberDiscountBadge: string | null;
  hasMisleadingDiscountBadge: boolean;
  hasMiscategorizedMembership: boolean;
}

export const LIVE_DEMO_SERVICES: AuditServiceItem[] = [
  {
    id: 'botox-treatment',
    name: 'Botox Treatment',
    subtitle: 'Neuromodulator wrinkle relaxer — billed per charted unit',
    durationMinutes: 30,
    priceLabel: '$14/u',
    hasEligibleProvider: true,
    compatibleLocations: ['main-street', 'downtown'],
    popular: true,
  },
  {
    id: 'dermal-filler-juvederm',
    name: 'Dermal Filler (Juvederm)',
    subtitle: 'Hyaluronic acid facial balancing and volume restoration',
    durationMinutes: 90,
    priceLabel: '$650.00',
    depositLabel: '$100.00 deposit due at booking',
    hasEligibleProvider: true,
    compatibleLocations: ['main-street', 'downtown'],
    popular: true,
  },
  {
    id: 'hydrafacial-signature',
    name: 'HydraFacial Signature',
    subtitle: 'Deep cleanse, exfoliation, extraction & antioxidant hydration',
    durationMinutes: 60,
    priceLabel: '$250.00',
    depositLabel: '$25.00 deposit due at booking',
    hasEligibleProvider: true,
    compatibleLocations: ['main-street', 'downtown'],
    popular: true,
  },
  {
    id: 'dysport-medium-area',
    name: 'Dysport Medium Area',
    subtitle: 'Published with 0 min duration — selectable dead-end on live self-schedule',
    durationMinutes: 0,
    priceLabel: '$400.00',
    hasEligibleProvider: true,
    compatibleLocations: ['main-street', 'downtown'],
    popular: false,
  },
  {
    id: 'total-look',
    name: 'Total Look',
    subtitle: '0 min duration & no eligible provider mapped — shows empty-visit conflict copy live',
    durationMinutes: 0,
    priceLabel: '$15.00+',
    depositLabel: '$50.00 deposit due at booking',
    hasEligibleProvider: false,
    compatibleLocations: ['downtown'],
    popular: false,
  },
  {
    id: 'hydraplane',
    name: 'Hydraplane',
    subtitle: 'No eligible provider assigned — shows empty-visit conflict copy live',
    durationMinutes: 30,
    priceLabel: '$175.00',
    hasEligibleProvider: false,
    compatibleLocations: ['downtown'],
    popular: false,
  },
  {
    id: 'hydrafacial-unassigned',
    name: 'Hydrafacial',
    subtitle: 'Duplicate service with no eligible provider — shows empty-visit conflict copy live',
    durationMinutes: 30,
    priceLabel: '$225.00',
    hasEligibleProvider: false,
    compatibleLocations: ['downtown'],
    popular: false,
  },
];

export const EVENING_SLOTS_DEC20: string[] = [
  '8:30 PM',
  '8:40 PM',
  '8:50 PM',
  '9:00 PM',
  '9:10 PM',
  '9:20 PM',
  '9:30 PM',
];

export function evaluateSelfScheduleServices(
  services: AuditServiceItem[],
  selectedIds: string[],
  mode: 'observed_live' | 'fixed',
): EvaluatedServiceRow[] {
  const selectedSet = new Set(selectedIds);
  const selectedServices = services.filter((s) => selectedSet.has(s.id));

  return services.map((item): EvaluatedServiceRow => {
    const isSelected = selectedSet.has(item.id);
    const maxReached = !isSelected && selectedIds.length >= 2;
    const sharesLocationWithSelected =
      selectedServices.length === 0 ||
      selectedServices.every((sel) =>
        sel.compatibleLocations.some((loc) => item.compatibleLocations.includes(loc)),
      );

    if (mode === 'observed_live') {
      // Observed live bug #1: ineligible items show "already in your visit" even when 0 items are selected
      if (!item.hasEligibleProvider) {
        return {
          item,
          visibleInPublicCatalog: true,
          selectable: false,
          badgeText: 'Can’t be added to the treatments already in your visit',
          reasonCode:
            selectedIds.length === 0 ? 'EMPTY_VISIT_WRONG_COPY' : 'CONFLICT_WITH_SELECTED',
        };
      }

      // Observed live bug #2: 0-minute items (Dysport Medium Area) remain visible and selectable!
      if (item.durationMinutes <= 0) {
        return {
          item,
          visibleInPublicCatalog: true,
          selectable: !maxReached,
          badgeText: maxReached ? 'Maximum 2 treatments per visit' : null,
          reasonCode: maxReached ? 'MAX_2_REACHED' : 'ZERO_DURATION_LEAKED',
        };
      }

      if (maxReached) {
        return {
          item,
          visibleInPublicCatalog: true,
          selectable: false,
          badgeText: 'Maximum 2 treatments per visit',
          reasonCode: 'MAX_2_REACHED',
        };
      }

      if (!isSelected && !sharesLocationWithSelected) {
        return {
          item,
          visibleInPublicCatalog: true,
          selectable: false,
          badgeText: 'Can’t be added to the treatments already in your visit',
          reasonCode: 'CONFLICT_WITH_SELECTED',
        };
      }

      return {
        item,
        visibleInPublicCatalog: true,
        selectable: true,
        badgeText: null,
        reasonCode: 'OK',
      };
    }

    // Fixed mode: publish-time & runtime guardrails
    if (item.durationMinutes <= 0) {
      return {
        item,
        visibleInPublicCatalog: false,
        selectable: false,
        badgeText: 'Hidden from public booking — duration must be > 0 min',
        reasonCode: 'ZERO_DURATION_BLOCKED',
      };
    }

    if (!item.hasEligibleProvider) {
      return {
        item,
        visibleInPublicCatalog: true,
        selectable: false,
        badgeText: 'Not currently available for online booking',
        reasonCode: 'NO_ELIGIBLE_CONFIG',
      };
    }

    if (maxReached) {
      return {
        item,
        visibleInPublicCatalog: true,
        selectable: false,
        badgeText: 'Maximum 2 treatments per visit reached',
        reasonCode: 'MAX_2_REACHED',
      };
    }

    if (!isSelected && !sharesLocationWithSelected) {
      return {
        item,
        visibleInPublicCatalog: true,
        selectable: false,
        badgeText: 'Not available at the same location as your selected treatment',
        reasonCode: 'CONFLICT_WITH_SELECTED',
      };
    }

    return {
      item,
      visibleInPublicCatalog: true,
      selectable: true,
      badgeText: null,
      reasonCode: 'OK',
    };
  });
}

export function evaluateAvailabilityPanel(
  selectedIds: string[],
  services: AuditServiceItem[],
  mode: 'observed_live' | 'fixed',
): AvailabilityPanelState {
  const selectedSet = new Set(selectedIds);
  const selected = services.filter((s) => selectedSet.has(s.id));

  if (selected.length === 0) {
    return {
      statusText: 'Select up to 2 treatments to view available appointment times.',
      isInfiniteSpinner: false,
      openSlotsCount: 0,
      daysMarkedClosed: 0,
      warningBanner: null,
    };
  }

  const totalDuration = selected.reduce((sum, item) => sum + item.durationMinutes, 0);
  const hasZeroDuration = selected.some((item) => item.durationMinutes <= 0);

  if (totalDuration <= 0 || hasZeroDuration) {
    if (mode === 'observed_live') {
      return {
        statusText: 'No appointments here right now.',
        isInfiniteSpinner: true,
        openSlotsCount: 0,
        daysMarkedClosed: 60,
        warningBanner: null,
      };
    }

    return {
      statusText: 'Appointment search blocked for misconfigured treatment duration.',
      isInfiniteSpinner: false,
      openSlotsCount: 0,
      daysMarkedClosed: 0,
      warningBanner:
        'Blocked: service duration is 0 min — contact clinic admin to configure duration before publishing.',
    };
  }

  const hasIneligible = selected.some((item) => !item.hasEligibleProvider);
  if (hasIneligible) {
    return {
      statusText: 'No providers currently available for online booking.',
      isInfiniteSpinner: false,
      openSlotsCount: 0,
      daysMarkedClosed: 0,
      warningBanner:
        mode === 'fixed'
          ? 'One or more selected services have no eligible provider assigned.'
          : null,
    };
  }

  const openSlotsCount = totalDuration <= 60 ? 12 : EVENING_SLOTS_DEC20.length;
  return {
    statusText: `${openSlotsCount} open appointment times found (${totalDuration} min total).`,
    isInfiniteSpinner: false,
    openSlotsCount,
    daysMarkedClosed: 0,
    warningBanner: null,
  };
}

export function evaluateEveningSlotToggle(
  slots: readonly string[],
  visibleLimit: number,
  mode: 'observed_live' | 'fixed',
): EveningSlotToggleState {
  const safeLimit = Math.max(0, visibleLimit);
  const visibleSlots = slots.slice(0, safeLimit);

  if (mode === 'observed_live') {
    // Reproduces Sunday Dec 20 bug: shows "Show all 7 evening times" even when all 7 are already visible
    const showExpandButton = slots.length > 0;
    return {
      visibleSlots,
      showExpandButton,
      expandButtonLabel: showExpandButton ? `Show all ${slots.length} evening times` : null,
      redundantToggleBug: showExpandButton && slots.length <= safeLimit,
    };
  }

  const showExpandButton = slots.length > safeLimit;
  return {
    visibleSlots,
    showExpandButton,
    expandButtonLabel: showExpandButton ? `Show all ${slots.length} evening times` : null,
    redundantToggleBug: false,
  };
}

export const LIVE_SHOP_ITEMS: AuditShopItem[] = [
  {
    id: 'shop-glow-premium',
    name: 'GLOW PREMIUM',
    priceLabel: '$199.00',
    billingLabel: '/month · 10% off eligible services & retail',
    itemType: 'membership',
    rawCategory: 'Other',
    excludeFromMemberDiscount: true,
  },
  {
    id: 'shop-glow-vip',
    name: 'GLOW VIP',
    priceLabel: '$349.00',
    billingLabel: 'monthly · $448.00 due now · includes $99.00 one-time setup fee',
    itemType: 'membership',
    rawCategory: 'Other',
    excludeFromMemberDiscount: true,
  },
  {
    id: 'shop-annual-gift-card-5000',
    name: 'ANNUAL SALE GIFT CARD $5,000',
    priceLabel: '$5,000.00',
    billingLabel: 'Annual Sale Gift Card',
    itemType: 'gift_card',
    rawCategory: 'Gift Cards',
    excludeFromMemberDiscount: true,
  },
  {
    id: 'shop-botox-100u-package',
    name: '100 UNITS BOTOX PACKAGE',
    priceLabel: '$1,169.10',
    billingLabel: 'Save $129.90 · 100 banked units',
    itemType: 'package',
    rawCategory: 'Other Packages',
    excludeFromMemberDiscount: true,
  },
  {
    id: 'shop-skinceuticals-ce-ferulic',
    name: 'SKINCEUTICALS C E FERULIC',
    priceLabel: '$182.00',
    billingLabel: '30 mL antioxidant serum',
    itemType: 'product',
    rawCategory: 'Products',
    excludeFromMemberDiscount: false,
  },
  {
    id: 'shop-hrt-initial-consult',
    name: 'HRT INITIAL CONSULTATION',
    priceLabel: '$175.00',
    billingLabel: 'Save $75.00 (reg. $250.00)',
    itemType: 'service',
    rawCategory: 'HRT / Hormone Optimization',
    excludeFromMemberDiscount: false,
  },
];

export function evaluateShopCatalog(
  items: AuditShopItem[],
  mode: 'observed_live' | 'fixed',
): EvaluatedShopItem[] {
  return items.map((item): EvaluatedShopItem => {
    const excludedFromMemberDiscount =
      item.excludeFromMemberDiscount ||
      item.itemType === 'gift_card' ||
      item.itemType === 'membership';

    if (mode === 'observed_live') {
      const displayCategory = item.itemType === 'membership' ? 'Other' : item.rawCategory;
      return {
        item,
        displayCategory,
        memberDiscountBadge: '15% off · Sign in or sign up to check eligibility',
        hasMisleadingDiscountBadge: excludedFromMemberDiscount,
        hasMiscategorizedMembership: item.itemType === 'membership' && displayCategory === 'Other',
      };
    }

    const displayCategory = item.itemType === 'membership' ? 'Memberships' : item.rawCategory;
    return {
      item,
      displayCategory,
      memberDiscountBadge: excludedFromMemberDiscount
        ? null
        : '15% off with GLOW VIP · Eligible at checkout',
      hasMisleadingDiscountBadge: false,
      hasMiscategorizedMembership: false,
    };
  });
}

function getRoutePageLabel(route: string): string {
  const normalized = route.toLowerCase();
  if (normalized.includes('/self-schedule')) return 'Self-Schedule';
  if (normalized.includes('/shop')) return 'Shop';
  if (normalized.includes('/embed/chat')) return 'Chat';
  if (normalized.includes('/pay')) return 'Pay Invoice';
  if (normalized.includes('/gift-cards/balance')) return 'Gift Card Balance';
  if (normalized.includes('/reviews')) return 'Reviews';
  return 'Patient Portal';
}

export function evaluateTenantTitle(
  clinicName: string,
  route: string,
  mode: 'observed_live' | 'fixed',
): string {
  const normalized = route.toLowerCase();
  if (mode === 'observed_live') {
    if (normalized.includes('/self-schedule') || normalized.includes('/shop')) {
      return clinicName;
    }
    return 'Decoda Health';
  }

  return `${clinicName} · ${getRoutePageLabel(route)}`;
}

export const SURFACE_PROBE_FINDINGS: SurfaceProbeFinding[] = [
  {
    id: 'probe-runtime-env-404',
    url: 'https://decodahealth.com/runtime-env.js',
    observedStatus: 'HTTP 404 Not Found',
    severity: 'low',
    observedLive:
      'Public marketing page loads cleanly but requests /runtime-env.js on initial navigation, returning HTTP 404 in browser devtools.',
    rootCause:
      'Runtime config script tag from the shared web template remained in the marketing site HTML without a corresponding static file on the marketing host.',
    recommendedFix:
      'Remove the unused <script src="/runtime-env.js"> tag from the marketing build or serve an explicit empty config asset with immutable cache headers.',
    verifiedDate: '2026-12-20',
  },
  {
    id: 'probe-tenant-subdomain-login-404',
    url: 'https://wellness-by-approxie.decodahealth.com -> /login',
    observedStatus: 'HTTP 307 -> /login (HTTP 404)',
    severity: 'high',
    observedLive:
      'Navigating to the live custom tenant subdomain redirects to /login and lands on a dead HTTP 404 page.',
    rootCause:
      'Tenant edge redirect sends unauthenticated root hits to /login where the custom-subdomain router has no mounted auth handler or SPA fallback.',
    recommendedFix:
      'Map tenant subdomain root cleanly to the clinic booking/portal landing route or live auth host and add synthetic HTTP health checks for every active custom subdomain.',
    verifiedDate: '2026-12-21',
  },
  {
    id: 'probe-whitelabel-title-and-embed-chat',
    url: 'https://app.decodahealth.com/demo/embed/chat (vs /room/embed/chat)',
    observedStatus: 'HTTP 200 (White-Label Title Leak + Auth-Wall Divergence)',
    severity: 'medium',
    observedLive:
      'Patient routes /embed/chat, /pay, /gift-cards/balance, and /reviews render <title>Decoda Health</title> instead of the clinic name; /demo/embed/chat enforces an account login wall while /room/embed/chat allows guest chat.',
    rootCause:
      'Tenant title injection is only wired on /self-schedule and /shop, and embed-chat guest-mode flags vary silently across demo tenants without validation.',
    recommendedFix:
      'Render "${clinicName} · ${pageLabel}" from the shared white-label tenant layout across all patient routes and surface an explicit guest-chat toggle in widget configuration.',
    verifiedDate: '2026-12-20',
  },
  {
    id: 'probe-api-docs-sso-gate',
    url: 'https://docs.decodahealth.com/api-reference/introduction',
    observedStatus: 'HTTP 302 -> docs-sso Login Redirect',
    severity: 'medium',
    observedLive:
      'Public API Reference URL redirects unauthenticated visitors to a docs-sso sign-in screen instead of exposing OpenAPI endpoints or webhook schemas.',
    rootCause:
      'The /api-reference section is gated behind internal docs-sso auth even though developer/integration surfaces link to it directly.',
    recommendedFix:
      'Publish a read-only public OpenAPI & webhook contract for clinic integration partners (keeping tenant tokens authenticated) or label partner-only links before redirect.',
    verifiedDate: '2026-12-21',
  },
];
