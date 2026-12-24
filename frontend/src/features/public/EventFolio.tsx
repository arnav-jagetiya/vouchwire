import { useId, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  ShieldAlert,
} from 'lucide-react';
import type { LandingScenario } from './landingScenarios';

function StatusIcon({ tone }: { tone: LandingScenario['tone'] }) {
  switch (tone) {
    case 'succeeded':
      return <CheckCircle2 size={14} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle size={14} aria-hidden="true" />;
    case 'danger':
      return <ShieldAlert size={14} aria-hidden="true" />;
    case 'replay':
      return <GitBranch size={14} aria-hidden="true" />;
  }
}

interface EventFolioProps {
  scenario: LandingScenario;
  panelId: string;
  tabId: string;
}

export function EventFolio({ scenario, panelId, tabId }: EventFolioProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerId = useId();

  return (
    <div id={panelId} role="tabpanel" aria-labelledby={tabId} className="r06-folio-band">
      <div className={`r06-folio-frame r06-folio-frame--${scenario.tone}`}>
        <div className="r06-folio-gutter mono">
          <span className={`r06-gutter-dot r06-gutter-dot--${scenario.tone}`} aria-hidden="true" />
          <span>{scenario.index}</span>
        </div>

        <div className="r06-folio-content">
          <div className="r06-folio-head">
            <h2 className="r06-folio-event">{scenario.title}</h2>
            <span className={`r06-folio-outcome r06-folio-outcome--${scenario.tone} mono`}>
              <StatusIcon tone={scenario.tone} />
              <span>{scenario.outcomeLabel}</span>
            </span>
          </div>

          <p className="r06-folio-summary">{scenario.summary}</p>

          <div className="r06-folio-bar">
            <span className="r06-folio-meta mono">{scenario.meta}</span>
            <button
              type="button"
              className="r06-detail-toggle"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              <span>
                {drawerOpen ? 'Hide claim & wire details' : 'Inspect claim & wire details'}
              </span>
              {drawerOpen ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
            </button>
          </div>

          <div id={drawerId} className="r06-folio-drawer" hidden={!drawerOpen}>
            <div>
              <h3 className="r06-drawer-heading">Worker Ownership</h3>
              <p className="r06-drawer-copy">{scenario.workerOwnership}</p>
            </div>
            <div>
              <h3 className="r06-drawer-heading">Signed Wire Contract</h3>
              <div className="r06-drawer-wire mono">
                {scenario.wireContractLines.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {scenario.recessed ? (
        <div className="r06-folio-subledge" aria-label="Recessed prior attempt record">
          <span>{scenario.recessed.left}</span>
          <span className="mono r06-subledge-status">{scenario.recessed.right}</span>
        </div>
      ) : null}
    </div>
  );
}
