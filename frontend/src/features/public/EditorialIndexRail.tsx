import { useRef, type KeyboardEvent } from 'react';
import type { LandingScenario, LandingScenarioId } from './landingScenarios';

interface EditorialIndexRailProps {
  scenarios: readonly LandingScenario[];
  activeId: LandingScenarioId;
  onSelect: (id: LandingScenarioId) => void;
  getTabId: (id: LandingScenarioId) => string;
  panelId: string;
}

export function EditorialIndexRail({
  scenarios,
  activeId,
  onSelect,
  getTabId,
  panelId,
}: EditorialIndexRailProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % scenarios.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + scenarios.length) % scenarios.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = scenarios.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    event.preventDefault();
    const target = scenarios[nextIndex];
    if (!target) {
      return;
    }
    onSelect(target.id);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="r06-index-rail" role="tablist" aria-label="Select webhook scenario">
      {scenarios.map((scenario, index) => {
        const selected = scenario.id === activeId;
        return (
          <button
            key={scenario.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={getTabId(scenario.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            className={`r06-idx-btn${selected ? ' r06-idx-btn--active' : ''}`}
            onClick={() => onSelect(scenario.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            <span className="r06-idx-num mono">{scenario.index}</span>
            <span>{scenario.railLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
