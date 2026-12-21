import { useState } from 'react';
import {
  Activity,
  GitPullRequestDraft,
  Receipt,
  ShieldCheck,
  Stethoscope,
  RotateCcw,
} from 'lucide-react';
import { createInitialClinicState } from './engine/clinicState';
import type { ClinicState } from './engine/types';
import { ControlPlaneTab } from './components/ControlPlaneTab';
import { CheckoutTab } from './components/CheckoutTab';
import { LiveAuditTab } from './components/LiveAuditTab';
import { EvalHarnessTab } from './components/EvalHarnessTab';

type TabId = 'control-plane' | 'checkout' | 'live-audit' | 'eval-harness';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('control-plane');
  const [clinicState, setClinicState] = useState<ClinicState>(() => createInitialClinicState());
  const [resetEpoch, setResetEpoch] = useState(0);

  function handleResetClinic() {
    setClinicState(createInitialClinicState());
    setResetEpoch((n) => n + 1);
  }

  const totalBotox = clinicState.inventoryLots
    .filter((l) => l.sku === 'BOTOX_100U')
    .reduce((sum, l) => sum + l.remainingUnits, 0);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <GitPullRequestDraft size={18} />
            </div>
            <div>
              <div className="brand-title">GoalLoop Lab</div>
              <div className="brand-subtitle">
                Independent clinic /goal &amp; /loop control plane prototype inspired by Decoda Health
              </div>
            </div>
          </div>

          <div className="status-strip">
            <span className="state-pill">
              <Stethoscope size={13} />
              <span>{clinicState.tenantName}</span>
            </span>
            <span className="state-pill mono">
              <span>v{clinicState.stateVersion}</span>
              <span className="pill-sep">&middot;</span>
              <span>{clinicState.stateHash.slice(0, 12)}</span>
            </span>
            <span className="state-pill mono">
              <span>{clinicState.simulatedClockLabel}</span>
            </span>
            <span className={`state-pill mono ${totalBotox < 200 ? 'state-pill-warn' : ''}`}>
              <span>Botox {totalBotox}u</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleResetClinic}
              title="Reset simulated clinic state"
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <nav className="tab-nav" aria-label="Primary workspace sections">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'control-plane' ? 'active' : ''}`}
            onClick={() => setActiveTab('control-plane')}
          >
            <GitPullRequestDraft size={15} />
            <span>1. /goal &amp; /loop Diff Plane</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'checkout' ? 'active' : ''}`}
            onClick={() => setActiveTab('checkout')}
          >
            <Receipt size={15} />
            <span>2. Checkout &amp; Lot Ledger</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'live-audit' ? 'active' : ''}`}
            onClick={() => setActiveTab('live-audit')}
          >
            <Activity size={15} />
            <span>3. Live Product Audit (4 Fixes)</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'eval-harness' ? 'active' : ''}`}
            onClick={() => setActiveTab('eval-harness')}
          >
            <ShieldCheck size={15} />
            <span>4. 36-Case Safety Eval</span>
          </button>
        </nav>
      </header>

      <main className="main-container">
        {activeTab === 'control-plane' && (
          <ControlPlaneTab
            key={resetEpoch}
            state={clinicState}
            onStateChange={setClinicState}
          />
        )}
        {activeTab === 'checkout' && <CheckoutTab />}
        {activeTab === 'live-audit' && <LiveAuditTab />}
        {activeTab === 'eval-harness' && <EvalHarnessTab />}
      </main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <span>
            Independent engineering prototype built by Robin Zhong using fictional patient records only (no PHI).
          </span>
          <span className="mono">
            Propose &rarr; Confirm &rarr; Apply &middot; Two-Layer HIPAA MCP &middot; 36 Vitest Assertions
          </span>
        </div>
      </footer>
    </div>
  );
}
