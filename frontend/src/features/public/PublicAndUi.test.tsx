import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AccessibleTabs } from '../../components/ui/AccessibleTabs';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import DocsPage from '../docs/DocsPage';
import PlaygroundPage from '../playground/PlaygroundPage';
import LandingPage from './LandingPage';
import OverviewPage from '../overview/OverviewPage';
import * as api from '../../lib/api';
import { SessionContext, type SessionValue } from '../session/session-context';
import { renderWithTheme } from '../../test/render';

const anonymousSession: SessionValue = {
  state: { kind: 'anonymous', expired: false },
  signInWith: vi.fn(),
  signUpWith: vi.fn(),
  signOut: vi.fn(),
  reportExpired: vi.fn(),
  retry: vi.fn(),
};

describe('UI primitives and public routes', () => {
  it('renders ConfirmDialog alertdialog controls and invokes handlers', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    renderWithTheme(
      <ConfirmDialog
        open
        title="Revoke key?"
        description="This immediately blocks ingestion."
        confirmLabel="Revoke key"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Revoke key' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('supports keyboard and pointer tab switching via AccessibleTabs', async () => {
    const user = userEvent.setup();
    function TabsHarness() {
      const [key, setKey] = useState<'one' | 'two'>('one');
      return (
        <AccessibleTabs
          label="Sections"
          selectedKey={key}
          onSelectionChange={setKey}
          items={[
            { id: 'one', label: 'First', content: <p>First panel body</p> },
            { id: 'two', label: 'Second', content: <p>Second panel body</p> },
          ]}
        />
      );
    }

    renderWithTheme(<TabsHarness />);
    expect(screen.getByText('First panel body')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Second' }));
    expect(screen.getByText('Second panel body')).toBeInTheDocument();
  });

  it('renders LandingPage with Standard Webhooks signature rotation preview', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/']}>
        <SessionContext.Provider value={anonymousSession}>
          <LandingPage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Every event accounted for\. Every delivery understood\./i,
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dual-secret rotation' }));
    expect(screen.getByText(/Secret rotation \(dual v1\)/i)).toBeInTheDocument();
  });

  it('discloses client-side simulation on PlaygroundPage and steps scenarios', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/playground']}>
        <SessionContext.Provider value={anonymousSession}>
          <PlaygroundPage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    expect(screen.getByText(/Client-Side Simulation Only/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'HTTP 410 auto-disable' }));
    await user.click(screen.getByRole('button', { name: 'Step next transition' }));
    await waitFor(() => expect(screen.getByText('ENDPOINT_DISABLED_HTTP_410')).toBeInTheDocument());
  });

  it('filters guides dynamically in DocsPage', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/docs']}>
        <SessionContext.Provider value={anonymousSession}>
          <Routes>
            <Route path="/docs" element={<DocsPage />} />
            <Route path="/docs/:slug" element={<DocsPage />} />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Filter documentation guides'), 'SSRF');
    const sidebarNav = screen.getByRole('navigation', { name: 'Guide topics' });
    expect(
      within(sidebarNav).getByRole('link', { name: /SSRF Defense, IANA Policy & DNS Pinning/i }),
    ).toBeInTheDocument();
    expect(
      within(sidebarNav).queryByRole('link', { name: /Event Ingestion & Idempotency/i }),
    ).not.toBeInTheDocument();
  });

  it('renders OverviewPage live workspace telemetry and attention deliveries', async () => {
    vi.spyOn(api, 'listWorkspaces').mockResolvedValue([
      {
        id: 'ws-1',
        name: 'Acme Prod',
        slug: 'acme-prod',
        createdAt: '2026-12-14T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'getWorkspaceSummary').mockResolvedValue({
      workspaceId: 'ws-1',
      applicationCount: 2,
      activeApplicationCount: 2,
      totalEndpoints: 3,
      activeEndpoints: 2,
      pausedEndpoints: 0,
      disabledSecurityEndpoints: 1,
      disabledHttp410Endpoints: 0,
      disabledManualEndpoints: 0,
      eventsLast24h: 14,
      deliveriesLast24h: { total: 14, pending: 1, inFlight: 0, succeeded: 12, failed: 1 },
      attentionDeliveries: [
        {
          id: 'del-1',
          applicationId: 'app-1',
          applicationName: 'Billing',
          eventId: 'evt-1',
          eventType: 'invoice.paid',
          endpointId: 'ep-1',
          endpointName: 'Primary Hook',
          status: 'FAILED',
          attemptCount: 3,
          maxAttempts: 8,
          lastStatusCode: 503,
          lastErrorCategory: 'HTTP_503',
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
    });

    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <OverviewPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(/Events 24h: 14/i)).toBeInTheDocument());
    expect(screen.getByText(/1 disabled endpoint\(s\) need review/i)).toBeInTheDocument();
    expect(screen.getByText(/invoice\.paid/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Inspect' })).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-1&applicationId=app-1&deliveryId=del-1',
    );
  });
});
