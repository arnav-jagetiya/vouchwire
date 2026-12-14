import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationPage } from './ApplicationPage';
import { SessionContext, type SessionValue } from '../session/session-context';
import * as api from '../../lib/api';
import { renderWithTheme } from '../../test/render';

function makeSession(username = 'alice'): SessionValue {
  return {
    state: {
      kind: 'authenticated',
      user: {
        id: 'u-1',
        username,
        displayName: 'Alice',
        createdAt: '2026-12-01T00:00:00Z',
      },
    },
    signInWith: vi.fn(),
    signUpWith: vi.fn(),
    signOut: vi.fn(),
    reportExpired: vi.fn(),
    retry: vi.fn(),
  };
}

const APPLICATION: api.ApplicationDto = {
  id: 'app-1',
  name: 'Orders API',
  slug: 'orders-api',
  enabled: true,
  createdAt: '2026-12-01T00:00:00Z',
};

const SECURITY_DISABLED_ENDPOINT: api.EndpointDto = {
  id: 'ep-1',
  name: 'Internal hook',
  url: 'https://hooks.example.com/orders',
  status: 'DISABLED',
  disabledReason: 'SECURITY',
  deleted: false,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
};

const TEST_USER: api.UserDto = {
  id: 'u-1',
  username: 'alice',
  displayName: 'Alice',
  createdAt: '2026-12-01T00:00:00Z',
};

function renderConsole() {
  return renderWithTheme(
    <MemoryRouter initialEntries={['/workspaces/ws-1/applications/app-1']}>
      <SessionContext.Provider value={makeSession()}>
        <Routes>
          <Route
            path="/workspaces/:workspaceId/applications/:applicationId"
            element={<ApplicationPage user={TEST_USER} />}
          />
        </Routes>
      </SessionContext.Provider>
    </MemoryRouter>,
  );
}

describe('ApplicationPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'listApplications').mockResolvedValue([APPLICATION]);
    vi.spyOn(api, 'listEndpoints').mockResolvedValue([SECURITY_DISABLED_ENDPOINT]);
    vi.spyOn(api, 'listApiKeys').mockResolvedValue([]);
    vi.spyOn(api, 'listAuditEvents').mockResolvedValue({
      items: [
        {
          id: 'aud-1',
          actorKind: 'USER',
          actorId: 'u-1',
          actorUsername: 'alice',
          action: 'endpoint.created',
          targetType: 'endpoint',
          targetId: 'ep-1',
          metadata: {},
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      nextCursor: 'cur-2',
      hasMore: true,
    });
  });

  it('prevents last-active secret retirement and reveals rotated secret once for OWNER', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'listMembers').mockResolvedValue([
      {
        userId: 'u-1',
        username: 'alice',
        displayName: 'Alice',
        role: 'OWNER',
        joinedAt: '2026-12-01T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'listSubscriptions').mockResolvedValue([]);
    vi.spyOn(api, 'listEndpointSecrets').mockResolvedValue([
      {
        id: 'sec-1',
        keyVersion: 1,
        active: true,
        createdAt: '2026-12-01T00:00:00Z',
        retiredAt: null,
      },
    ]);
    vi.spyOn(api, 'rotateEndpointSecret').mockResolvedValue({
      signingSecret: 'whsec_rotated_secret_v2',
    });

    renderConsole();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Orders API/i })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /Revalidate & Activate/i })).toBeInTheDocument();

    expect(screen.getByRole('tab', { name: 'Audit Log (1+)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Secrets & subs' }));
    const retireBtn = await screen.findByRole('button', { name: 'Retire' });
    expect(retireBtn).toBeDisabled();
    expect(screen.getByText('Rotate first to retire')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rotate secret' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(screen.getByText('whsec_rotated_secret_v2')).toBeInTheDocument();
  });

  it('hides endpoint, secret, and API key mutations for VIEWER members', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'listMembers').mockResolvedValue([
      {
        userId: 'u-1',
        username: 'alice',
        displayName: 'Alice',
        role: 'VIEWER',
        joinedAt: '2026-12-01T00:00:00Z',
      },
    ]);

    renderConsole();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Orders API/i })).toBeInTheDocument(),
    );
    expect(screen.getByText(/Role: VIEWER/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Revalidate & Activate/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Register endpoint/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /API Keys/i }));
    expect(
      screen.getByText(/API key issuance, rotation, and revocation require workspace/i),
    ).toBeInTheDocument();
  });
});
