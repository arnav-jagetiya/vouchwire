import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AuditEventDto, SecretMetadataDto } from '../../lib/api';
import { renderWithTheme } from '../../test/render';
import { SecretOverlapTimeline } from './SecretOverlapTimeline';

const formatMock = (iso: string | null | undefined) => (iso ? iso.slice(0, 19) + 'Z' : '—');

describe('SecretOverlapTimeline', () => {
  it('enforces LAST_ACTIVE_SECRET lock when only 1 active secret exists and never exposes hashes or fake expiry', () => {
    const secrets: SecretMetadataDto[] = [
      {
        id: 'sec-1',
        keyVersion: 1,
        createdAt: '2026-12-01T10:00:00Z',
        retiredAt: null,
        active: true,
      },
    ];

    const { container } = renderWithTheme(
      <SecretOverlapTimeline
        secrets={secrets}
        endpointId="ep-1"
        canManage
        onRetire={vi.fn()}
        formatDateTime={formatMock}
      />,
    );

    expect(screen.getByText('1 Active (Locked)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retire' })).toBeDisabled();
    expect(screen.getByText('Rotate first to retire')).toBeInTheDocument();
    expect(screen.getByText(/Unretired \(active until manually retired\)/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/whsec_|sha256|ciphertext/i);
  });

  it('visualizes dual-active co-signing oldest-first order, persisted retiredAt, and incomplete audit notice', () => {
    const onRetire = vi.fn();
    const secrets: SecretMetadataDto[] = [
      {
        id: 'sec-3',
        keyVersion: 3,
        createdAt: '2026-12-10T12:00:00Z',
        retiredAt: null,
        active: true,
      },
      {
        id: 'sec-2',
        keyVersion: 2,
        createdAt: '2026-12-05T10:00:00Z',
        retiredAt: null,
        active: true,
      },
      {
        id: 'sec-1',
        keyVersion: 1,
        createdAt: '2026-12-01T08:00:00Z',
        retiredAt: '2026-12-06T09:00:00Z',
        active: false,
      },
    ];
    const auditEvents: AuditEventDto[] = [
      {
        id: 'aud-2',
        actorKind: 'USER',
        actorId: 'u-1',
        actorUsername: 'alice',
        action: 'endpoint.secret.rotated',
        targetType: 'endpoint',
        targetId: 'ep-1',
        metadata: {},
        createdAt: '2026-12-10T12:00:00Z',
      },
    ];

    renderWithTheme(
      <SecretOverlapTimeline
        secrets={secrets}
        endpointId="ep-1"
        canManage
        auditEvents={auditEvents}
        auditIncomplete
        onRetire={onRetire}
        formatDateTime={formatMock}
      />,
    );

    expect(screen.getByText('2 Co-signing Overlap')).toBeInTheDocument();
    // Oldest-first co-signing order: v2 (#1) + v3 (#2), never marking v2 as retired
    expect(screen.getByText(/v2 \(Sign #1\)\s+\+\s+v3 \(Sign #2\)/)).toBeInTheDocument();
    expect(screen.getByText(/Sign #1 · Active \(Co-signing\)/)).toBeInTheDocument();
    expect(screen.getByText(/Sign #2 · Active \(Newest\)/)).toBeInTheDocument();
    expect(screen.getByText(/Retired 2026-12-06T09:00:00Z/)).toBeInTheDocument();
    expect(screen.getByText(/loaded workspace audit slice only/i)).toBeInTheDocument();
    expect(screen.getByText('endpoint.secret.rotated')).toBeInTheDocument();

    const retireButtons = screen.getAllByRole('button', { name: 'Retire' });
    expect(retireButtons).toHaveLength(2);
    expect(retireButtons[0]).toBeEnabled();
    expect(retireButtons[1]).toBeEnabled();
    fireEvent.click(retireButtons[1]!);
    expect(onRetire).toHaveBeenCalledWith('sec-2');
  });
});
