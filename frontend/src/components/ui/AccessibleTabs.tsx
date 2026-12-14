import type { ReactNode } from 'react';
import { Tab, TabList, TabPanel, Tabs } from 'react-aria-components';

export interface AccessibleTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number | undefined;
  content: ReactNode;
}

export interface AccessibleTabsProps<T extends string = string> {
  label: string;
  selectedKey: T;
  onSelectionChange: (key: T) => void;
  items: AccessibleTabItem<T>[];
}

/** WAI-ARIA compliant tab list using roving focus and keyboard arrow navigation via React Aria. */
export function AccessibleTabs<T extends string = string>({
  label,
  selectedKey,
  onSelectionChange,
  items,
}: AccessibleTabsProps<T>) {
  return (
    <Tabs
      selectedKey={selectedKey}
      onSelectionChange={(key) => onSelectionChange(String(key) as T)}
      className="page"
    >
      <TabList aria-label={label} className="tabs-list console-tabs">
        {items.map((item) => (
          <Tab
            key={item.id}
            id={item.id}
            className={({ isSelected }) =>
              `tabs-trigger console-tab${isSelected ? ' console-tab--active' : ''}`
            }
          >
            {item.label}
            {item.badge !== undefined && item.badge !== null ? (
              <span className="meta-pill tabular-nums" style={{ marginLeft: 8 }}>
                {item.badge}
              </span>
            ) : null}
          </Tab>
        ))}
      </TabList>
      {items.map((item) => (
        <TabPanel key={item.id} id={item.id} className="tabs-panel">
          {item.content}
        </TabPanel>
      ))}
    </Tabs>
  );
}
