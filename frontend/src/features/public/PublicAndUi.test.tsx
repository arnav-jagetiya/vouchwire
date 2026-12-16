import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AccessibleTabs } from '../../components/ui/AccessibleTabs';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PublicLayout } from '../../components/PublicLayout';
import DocsPage from '../docs/DocsPage';
import PlaygroundPage from '../playground/PlaygroundPage';
import LandingPage from './LandingPage';
import OverviewPage from '../overview/OverviewPage';
import type { HourlyDeliveryBucketDto } from '../../lib/api';
import {
  PREVIEW_FIXTURE_CAPTURED_AT,
  PREVIEW_HOURLY_BUCKETS_24H,
  SANDBOX_ACTIVE_SECRET,
  SANDBOX_PREVIOUS_SECRET,
  computeSimulatedSignatureHeader,
  computeSimulatedSignatureSet,
  decodeWebhookSecret,
} from './signalWorkbenchData';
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

  it('renders LandingPage Signal Workbench, Reliability Ledger, and Preview Fixtures without network calls', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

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

    // Hero optical signal region toggles canonical evt_invoice_9921 and isolated SSRF paths cleanly
    const heroSignalRegion = screen.getByRole('region', {
      name: /Simulated Fixture/i,
    });
    expect(
      within(heroSignalRegion).getByText(/evt_invoice_9921 -> dlv_01JFM99210/),
    ).toBeInTheDocument();
    await user.click(
      within(heroSignalRegion).getByRole('button', { name: /169\.254 · SSRF Gate/i }),
    );
    expect(
      within(heroSignalRegion).getByText(/evt_ssrf_probe_09 -> dlv_01JFMS009/),
    ).toBeInTheDocument();
    await user.click(within(heroSignalRegion).getByRole('button', { name: /200 · Pinned TLS/i }));

    // Signal Workbench scenarios update pipeline, explanation, and wire cleanly without fetch()
    const workbench = screen.getByRole('region', { name: 'Public Live Signal Workbench' });
    expect(within(workbench).getByText(/Client-Side Simulation Only/i)).toBeInTheDocument();
    expect(within(workbench).getByText(/msg_01JFM99210/)).toBeInTheDocument();
    await user.click(within(workbench).getByRole('button', { name: '169.254.169.254 SSRF Block' }));
    expect(within(workbench).getByText(/SSRF_BLOCKED/)).toBeInTheDocument();
    expect(within(workbench).getByText(/REVALIDATION_REQUIRED/)).toBeInTheDocument();

    await user.click(within(workbench).getByRole('button', { name: 'Lease Reaper -> LATE_SEND' }));
    expect(within(workbench).getByText(/LATE_SEND \(fenced\)/)).toBeInTheDocument();
    expect(within(workbench).getAllByText(/14:02:00\.000Z/).length).toBeGreaterThanOrEqual(1);
    expect(within(workbench).getAllByText(/14:02:00\.051Z/).length).toBeGreaterThanOrEqual(1);
    expect(within(workbench).getByText(/seeded LATE_SEND latency 65,000 ms/i)).toBeInTheDocument();

    await user.click(within(workbench).getByRole('button', { name: 'Dual-secret rotation' }));
    expect(within(workbench).getByText(/Secret rotation \(dual v1\)/i)).toBeInTheDocument();

    // Editorial Reliability Ledger chapter selection switches diagram caption/stage
    await user.click(
      screen.getByRole('button', { name: /Positive IANA Allocation \+ TLS Pinning/i }),
    );
    expect(
      screen.getByRole('img', { name: /Positive IANA Allocation and TLS Pinning diagram/i }),
    ).toBeInTheDocument();

    // Product Previews explicitly disclose Preview Fixture, distinguish Claim v2 from completion, and render all 24 chronological UTC buckets
    expect(screen.getByText('14:02:00.000Z')).toBeInTheDocument();
    expect(screen.getByText('14:02:00.051Z')).toBeInTheDocument();
    expect(screen.getByText(/Worker B Claim v2 \(CLAIM_RESULT\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Claim v2 SUCCEEDED HTTP 200 \(seeded 51 ms\)/i)).toBeInTheDocument();
    const expectedFixtureTotal = PREVIEW_HOURLY_BUCKETS_24H.reduce(
      (sum, b) => sum + b.succeeded + b.pending + b.inFlight + b.failed,
      0,
    ).toLocaleString('en-US');
    expect(screen.getAllByText('Preview Fixture').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(expectedFixtureTotal)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Inspect data table' }));
    const table = screen.getByRole('table', { name: 'Preview Fixture 24h UTC sample buckets' });
    expect(table).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(25); // 1 header + 24 UTC hour rows
    expect(within(table).getByText('2026-12-14T14:00:00Z')).toBeInTheDocument();
    expect(within(table).getByText('2026-12-15T13:00:00Z')).toBeInTheDocument();

    // Live Workbench wire panel renders real WebCrypto space-delimited dual v1 signatures without dispatch
    await waitFor(() =>
      expect(
        within(workbench).getByText(/webhook-signature:\s+v1,[A-Za-z0-9+/]+ v1,[A-Za-z0-9+/]+/),
      ).toBeInTheDocument(),
    );
    expect(
      within(workbench).getByText(/Simulated browser signature only \(no webhook is dispatched\)/i),
    ).toBeInTheDocument();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('orders PREVIEW_HOURLY_BUCKETS_24H chronologically at 1h spacing ending on or before capture time', () => {
    expect(PREVIEW_HOURLY_BUCKETS_24H).toHaveLength(24);
    const captureMs = Date.parse(PREVIEW_FIXTURE_CAPTURED_AT);
    const truncatedCaptureMs = captureMs - (captureMs % 3_600_000);

    for (let i = 0; i < PREVIEW_HOURLY_BUCKETS_24H.length; i += 1) {
      const bucket = PREVIEW_HOURLY_BUCKETS_24H[i]!;
      expect(bucket.bucketStart).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/);
      const currentMs = Date.parse(bucket.bucketStart);
      if (i > 0) {
        const prevMs = Date.parse(PREVIEW_HOURLY_BUCKETS_24H[i - 1]!.bucketStart);
        expect(currentMs - prevMs).toBe(3_600_000);
      }
    }

    const lastMs = Date.parse(PREVIEW_HOURLY_BUCKETS_24H[23]!.bucketStart);
    expect(lastMs).toBeLessThanOrEqual(captureMs);
    expect(lastMs).toBe(truncatedCaptureMs);
  });

  it('signs Standard Webhooks v1 headers accurately over Base64 whsec_ secrets for single and rotation modes', async () => {
    const payload = '{"eventType":"invoice.paid"}';
    const webhookId = 'msg_test_01JFM';
    const timestamp = '1771072200';

    const verifyWithSecret = async (secret: string, sigToken: string, input: string) => {
      expect(sigToken.startsWith('v1,')).toBe(true);
      const b64 = sigToken.slice('v1,'.length);
      expect(b64.endsWith('=')).toBe(false);
      const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
      const bin = atob(padded);
      const sigBytes = new Uint8Array(new ArrayBuffer(bin.length));
      for (let i = 0; i < bin.length; i += 1) sigBytes[i] = bin.charCodeAt(i);

      const rawKey = decodeWebhookSecret(secret);
      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        rawKey,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      return crypto.subtle.verify('HMAC', cryptoKey, sigBytes, new TextEncoder().encode(input));
    };

    const single = await computeSimulatedSignatureHeader(
      SANDBOX_ACTIVE_SECRET,
      payload,
      webhookId,
      timestamp,
    );
    const canonicalInput = `${webhookId}.${timestamp}.${payload}`;
    expect(await verifyWithSecret(SANDBOX_ACTIVE_SECRET, single, canonicalInput)).toBe(true);
    expect(
      await verifyWithSecret(SANDBOX_ACTIVE_SECRET, single, `wrong_id.${timestamp}.${payload}`),
    ).toBe(false);
    expect(
      await verifyWithSecret(SANDBOX_ACTIVE_SECRET, single, `${webhookId}.9999999999.${payload}`),
    ).toBe(false);
    expect(decodeWebhookSecret(SANDBOX_ACTIVE_SECRET).length).toBeGreaterThan(16);

    const dual = await computeSimulatedSignatureSet(
      [SANDBOX_ACTIVE_SECRET, SANDBOX_PREVIOUS_SECRET],
      payload,
      webhookId,
      timestamp,
    );
    const parts = dual.split(' ');
    expect(parts).toHaveLength(2);
    expect(await verifyWithSecret(SANDBOX_ACTIVE_SECRET, parts[0]!, canonicalInput)).toBe(true);
    expect(await verifyWithSecret(SANDBOX_PREVIOUS_SECRET, parts[0]!, canonicalInput)).toBe(false);
    expect(await verifyWithSecret(SANDBOX_PREVIOUS_SECRET, parts[1]!, canonicalInput)).toBe(true);
    expect(await verifyWithSecret(SANDBOX_ACTIVE_SECRET, parts[1]!, canonicalInput)).toBe(false);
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

  const sample24hBuckets: HourlyDeliveryBucketDto[] = Array.from({ length: 24 }, (_, idx) => ({
    bucketStart: new Date(Date.parse('2026-12-13T01:00:00Z') + idx * 3_600_000)
      .toISOString()
      .replace('.000Z', 'Z'),
    pending: idx === 23 ? 1 : 0,
    inFlight: 0,
    succeeded: idx >= 12 ? 1 : 0,
    failed: idx === 23 ? 1 : 0,
  }));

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
      hourlyBuckets24h: sample24hBuckets,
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

    await waitFor(() => expect(screen.getByText('Events (24h)')).toBeInTheDocument());
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText(/Rolling exact 24h count:\s*14/i)).toBeInTheDocument();
    expect(screen.getByText(/1 disabled endpoint\(s\) need review/i)).toBeInTheDocument();
    expect(screen.getByText(/invoice\.paid/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Inspect' })).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-1&applicationId=app-1&deliveryId=del-1',
    );
  });

  it('renders honest zero-activity Overview telemetry when all 24 buckets are zero', async () => {
    vi.spyOn(api, 'listWorkspaces').mockResolvedValue([
      {
        id: 'ws-zero',
        name: 'Fresh Tenant',
        slug: 'fresh-tenant',
        createdAt: '2026-12-15T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'getWorkspaceSummary').mockResolvedValue({
      workspaceId: 'ws-zero',
      applicationCount: 1,
      activeApplicationCount: 1,
      totalEndpoints: 1,
      activeEndpoints: 1,
      pausedEndpoints: 0,
      disabledSecurityEndpoints: 0,
      disabledHttp410Endpoints: 0,
      disabledManualEndpoints: 0,
      eventsLast24h: 0,
      deliveriesLast24h: { total: 0, pending: 0, inFlight: 0, succeeded: 0, failed: 0 },
      hourlyBuckets24h: sample24hBuckets.map((b) => ({
        bucketStart: b.bucketStart,
        pending: 0,
        inFlight: 0,
        succeeded: 0,
        failed: 0,
      })),
      attentionDeliveries: [],
    });

    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <OverviewPage />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(
        screen.getByText('No deliveries recorded in this 24-hour UTC window'),
      ).toBeInTheDocument(),
    );
  });

  it('surfaces explicit telemetry error rather than fake zeros when Overview hourlyBuckets24h is malformed', async () => {
    vi.spyOn(api, 'listWorkspaces').mockResolvedValue([
      {
        id: 'ws-bad',
        name: 'Corrupt Tenant',
        slug: 'corrupt-tenant',
        createdAt: '2026-12-15T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'getWorkspaceSummary').mockResolvedValue({
      workspaceId: 'ws-bad',
      applicationCount: 1,
      activeApplicationCount: 1,
      totalEndpoints: 1,
      activeEndpoints: 1,
      pausedEndpoints: 0,
      disabledSecurityEndpoints: 0,
      disabledHttp410Endpoints: 0,
      disabledManualEndpoints: 0,
      eventsLast24h: 0,
      deliveriesLast24h: { total: 0, pending: 0, inFlight: 0, succeeded: 0, failed: 0 },
      hourlyBuckets24h: [],
      attentionDeliveries: [],
    });

    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <OverviewPage />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(
        screen.getByText(/expected 24 contiguous UTC-hour buckets/i).closest('[role="alert"]'),
      ).toBeInTheDocument(),
    );
  });

  it('toggles PublicLayout compact navigation menu, preserves theme and account controls, and restores focus on Escape', async () => {
    const user = userEvent.setup();

    renderWithTheme(
      <MemoryRouter initialEntries={['/']}>
        <SessionContext.Provider value={anonymousSession}>
          <PublicLayout>
            <h1 id="page-title">Public smoke heading</h1>
          </PublicLayout>
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    // Emulate <=900px responsive toggle visibility before querying accessible role
    const toggleNode = document.querySelector<HTMLButtonElement>('.public-mobile-toggle');
    expect(toggleNode).not.toBeNull();
    toggleNode!.style.display = 'inline-flex';

    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'public-header-menu');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Close navigation menu');

    const collapse = document.getElementById('public-header-menu')!;
    expect(collapse).toHaveClass('public-header-collapse--open');
    const nav = within(collapse).getByRole('navigation', { name: 'Public navigation' });
    expect(within(nav).getByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Playground' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Docs' })).toBeInTheDocument();
    expect(within(collapse).getByLabelText('Color theme')).toBeInTheDocument();
    expect(within(collapse).getByLabelText('Color palette')).toBeInTheDocument();
    expect(within(collapse).getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(within(collapse).getByRole('link', { name: 'Create account' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
  });
});
