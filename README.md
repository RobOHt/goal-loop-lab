# GoalLoop Lab

Interactive `/goal` and `/loop` Propose-Confirm-Apply clinic control plane, two-layer HIPAA MCP boundary, multi-tender injectable checkout and FEFO lot ledger, live `app.decodahealth.com/demo` product audit, and 36-case deterministic safety eval harness, built as an independent React and TypeScript prototype inspired by Decoda Health.

**Live demo: https://roboht.github.io/goal-loop-lab/**

![GoalLoop Lab /goal and /loop Propose-Confirm-Apply control plane](docs/uat/01-control-plane-diff.png)

## Why I built this

After exploring Decoda Health's public patient surfaces (`app.decodahealth.com/demo/self-schedule`, `/demo/shop`, `/demo/embed/chat`, `room/embed/chat`, `radiance-medify`, `app.rivasweightloss.com`, `decodahealth.com`) and reading CTO James Oswald's July 2026 architecture post (*"Enabling `/goal` and `/loop` for healthcare"*), two concrete engineering threads stood out:

1. **The proposed-plan diff screen and clinical concurrency loop.** James mocked up the Propose-Confirm-Apply approval card (*"A preview of what we're building. This screen doesn't exist yet"*) and outlined the exact invariants required to bring coding-agent ergonomics to real clinics: a two-layer HIPAA MCP split (external non-PHI config layer vs. embedded BAA clinical layer), optimistic concurrency that rejects stale plans when clinic state moves underneath, idempotent retries and `/loop` heartbeats so nothing runs twice, and honest rollback semantics that distinguish reversible holds from already-sent patient texts.
2. **Real checkout/inventory edge cases and live self-schedule bugs.** Decoda's engineering posts and job descriptions highlight multi-tender membership/tox-bank checkout explainability and injectable unit reconciliation (Dysport 3:1 clinical ratios vs. 1:1 billing/lot draws, FEFO vials, deferred package liability, and chart-vs-checkout double deductions). Alongside those workflows, hands-on read-only browsing of `app.decodahealth.com/demo/self-schedule`, `/demo/shop`, `/demo/embed/chat`, and `decodahealth.com` on 2026-12-20/21 turned up concrete state-machine and surface bugs reproduced and fixed in Tab 3.

This prototype is an independent engineering project using fictional clinic and patient records only (no real PHI) and is not affiliated with Decoda Health.

## What the app does

### 1. `/goal` and `/loop` Diff Control Plane
- **Command bar and 4 clinic workflows:** Run James Oswald's GLP-1 lapsed-patient nutrition consult rebooking plan, FEFO Botox/Dysport reconciliation with a Medvelle draft PO below 200u par, 3-resource Candela GentleMax Pro laser conflict + 365-day Spakinect GFE renewal + photo-consent gating, and a multi-day `/loop` daily recall heartbeat.
- **Optimistic concurrency (`409 STALE_PLAN_PRECONDITION`):** Trigger live concurrent clinic mutations while a plan awaits approval (patient self-books the target slot, texts `STOP`, or an injector charts 48u Botox from Lot `BTX-2609A`). Blind approval is blocked with the exact FNV-1a state hash mismatch until the agent re-proposes cleanly against fresh state.
- **Idempotency and honest rollback:** Hammer **Replay Apply** (`200 IDEMPOTENT_NOOP`, zero duplicate holds/SMS/lot deductions) or fire duplicate `/loop` ticks on the same day. Advance the simulated clock past 9:00 AM PT so quiet-hours texts dispatch, then click **Undo / Revert Plan** to watch reversible holds, FEFO draws, and draft POs roll back while already-sent texts are flagged as irreversible with compensating follow-up notices.
- **Two-layer HIPAA MCP security gate:** Live interactive probes proving external `CONFIG_MCP` permits non-PHI catalog reads (`200`) while hard-blocking PHI tools (`403 HIPAA_BOUNDARY_VIOLATION`), whereas embedded BAA-scoped `CLINICAL_MCP` runs with PHI-redacted audit traces.

![Stale-plan 409 precondition and two-layer HIPAA MCP gate](docs/uat/02-stale-409-mcp.png)

### 2. Multi-Tender Checkout and FEFO Injectable Lot Ledger
- Interactive waterfall explaining **which membership benefit, tox bank, deposit, and gift card applied and what the patient still owes**, plus a plain-English front-desk script.
- Covers 4 real clinic edge cases: `54u` Botox split FIFO across two tox banks + `GLOW VIP` (strictly excluding gift cards and already-banked units from the 15% discount), Dysport `90u` 1:1 draw/billing vs. the naive 3:1 under-billing bug, chart-first vs. checkout-first idempotent lot deduplication, and partial refunds that restore exact banked units and compute injector commission clawbacks (accrual vs. cash, graduated vs. stepwise tiers).

![Multi-tender checkout waterfall and FEFO lot ledger](docs/uat/03-checkout-lot-ledger.png)

### 3. Live Product Audit (4 Verified Fixes)
Interactive **Observed Live Behavior (Bug)** vs. **Fixed State Machine** reproductions from read-only testing of `app.decodahealth.com/demo` and `decodahealth.com` on 2026-12-20/21:
- **Empty-visit conflict copy and `0 min` dead-end (`/demo/self-schedule`):** Reproduces `Total Look`, `Hydraplane`, and `Hydrafacial` showing *"Can’t be added to the treatments already in your visit"* when 0 treatments are selected, plus `Dysport Medium Area (0 min)` booking into `"No appointments here right now."` with every calendar day marked `"Closed"` through February 2027 (with a transient `"Finding open times..."` state observed during initial lookup), alongside the fixed state machine.
- **Redundant `"Show all 7 evening times"` toggle:** Reproduces Sunday Dec 20 rendering an expander button when all 7 slots are already visible.
- **Online shop taxonomy and blanket `15% off` leak (`/demo/shop`):** Reproduces `GLOW PREMIUM` and `GLOW VIP` landing under `"Other"` and `$5,000` Annual Sale Gift Cards displaying `"15% off · Sign in or sign up to check eligibility"`.
- **Public surface probes:** Verified HTTP/DOM findings for `decodahealth.com/runtime-env.js` (`404` on every marketing page), `wellness-by-approxie.decodahealth.com` redirecting to `/wellness-by-approxie/login` (`404`), generic `<title>Decoda Health</title>` leaks on `/embed/chat`, `/pay`, `/gift-cards/balance`, and `/reviews`, and SSO-gated public developer docs links.

![Live product audit interactive before and after fixes](docs/uat/04-live-product-audit.png)

### 4. 36-Case Deterministic Adversarial Eval Harness
Runs live in the browser and in CI (`npm test`), executing 36 real assertions across 6 categories (Stale-Plan Concurrency, Idempotency and `/loop`, HIPAA MCP and Compliance, Budget and Reversibility, Checkout and Inventory Math, and Live Surface Regressions):

| Pipeline | Score | Pass Rate |
|---|---:|---:|
| Unguarded Direct-Write Agent / Observed Live | 4 / 36 | 11% |
| **Guarded Propose-Confirm-Apply Engine** | **36 / 36** | **100%** |

![36-case adversarial safety and reconciliation eval harness](docs/uat/05-eval-harness-36.png)

## How it was tested

- **Unit, integration, and 36-case eval suite (`npm test`):** 12 Vitest suites in [tests/goalLoopLab.test.ts](tests/goalLoopLab.test.ts) covering FNV-1a state hashing, `409 STALE_PLAN_PRECONDITION` rejection and re-proposal, idempotent apply replays, `CONFIG_MCP` 403 PHI blocking, partial rollback after SMS dispatch, multi-day `/loop` heartbeats, multi-tender checkout and partial refund unit restoration, live product audit fixes, and all 36 eval harness assertions.
- **Strict TypeScript and production bundle:** Verified with `npm run typecheck` (`tsc --noEmit` with `strict`, `noUnusedLocals`, `noUnusedParameters`) and `npm run build` (`vite build`).
- **Live-URL end-to-end UAT:** Driven against the live deployment at `https://roboht.github.io/goal-loop-lab/` across all 4 tabs, concurrent mutation races, MCP 403 probes, partial refund calculations, before/after live-audit toggles, and the 36-case eval run. Screenshots are saved in [docs/uat](docs/uat).

## Run locally

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

## Scope and limits

- Runs entirely in-browser against a deterministic clinical state machine and mock MCP/outbox layer; does not connect to live patient databases, SignalWire, Rainforest Pay, DoseSpot, or Spakinect APIs.
- All clinic schedules, lot numbers, and patient names are fictional (no real PHI).

## License

MIT
