import { useRef, useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ContextualActionDrawer } from './ContextualActionDrawer';
import { renderWithTheme } from '../../test/render';

function DrawerHarness() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open action drawer
      </button>
      <ContextualActionDrawer
        open={open}
        onOpenChange={setOpen}
        title="Send Event"
        eyebrow="INGESTION ACTION"
        description="Submit a synthetic event payload."
        mobileTriggerLabel="Quick Action: Send Event"
        returnFocusRef={triggerRef}
      >
        <label htmlFor="event-type-input">Event Type</label>
        <input id="event-type-input" type="text" defaultValue="invoice.paid" />
      </ContextualActionDrawer>
    </div>
  );
}

describe('ContextualActionDrawer', () => {
  it('opens with accessible region semantics, moves focus inside, and restores focus on Escape', async () => {
    const user = userEvent.setup();
    renderWithTheme(<DrawerHarness />);

    const trigger = screen.getByRole('button', { name: 'Open action drawer' });
    await user.click(trigger);

    const region = screen.getByRole('region', { name: 'Send Event' });
    expect(region).toBeInTheDocument();
    expect(screen.getByText('INGESTION ACTION')).toBeInTheDocument();
    expect(screen.getByLabelText('Event Type')).toHaveValue('invoice.paid');

    const closeBtn = screen.getByRole('button', { name: 'Close Send Event' });
    expect(closeBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Send Event' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('exposes an inline top-anchored collapsible toggle for mobile disclosures', async () => {
    const user = userEvent.setup();
    renderWithTheme(<DrawerHarness />);

    const mobileToggle = screen.getByRole('button', { name: 'Quick Action: Send Event' });
    expect(mobileToggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(mobileToggle);
    expect(mobileToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Send Event' })).toBeInTheDocument();

    await user.click(mobileToggle);
    expect(mobileToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Send Event' })).not.toBeInTheDocument();
  });
});
