import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import builtManifest from 'virtual:vouchwire-evidence';
import { SessionContext, type SessionValue } from '../session/session-context';
import { renderWithTheme } from '../../test/render';
import { EvidenceCentreView } from './EvidencePage';
import { selectLatestRecord, type EvidenceManifest, type EvidenceRecord } from './evidenceTypes';

const anonymousSession: SessionValue = {
  state: { kind: 'anonymous', expired: false },
  signInWith: async () => undefined,
  signUpWith: async () => undefined,
  signOut: async () => undefined,
  reportExpired: () => undefined,
  retry: () => undefined,
};

describe('EvidenceCentreView', () => {
  it('renders commit-pinned provenance, separates CI #11 from Batch A, and filters categories', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/evidence']}>
        <SessionContext.Provider value={anonymousSession}>
          <EvidenceCentreView manifest={builtManifest} />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Every verification claim pinned to its provenance/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('NOT_DEPLOYED').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /View CI Run #14 \(95facd9d\)/i })).toHaveAttribute(
      'href',
      'https://github.com/arnav-jagetiya/nexora/actions/runs/50047914209',
    );
    expect(
      screen.getByRole('heading', { name: 'Workstation & Testcontainers' }).closest('article'),
    ).toHaveTextContent('17bd3d03');
    expect(screen.getByRole('table', { name: 'Flyway migrations' })).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Architecture Decision Records' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Backend Maven' }));
    const ledger = screen.getByRole('region', { name: 'Verification execution ledger' });
    const batchATitle = within(ledger).getByText(
      'Full Backend Maven Reactor (Core, API, Delivery Worker)',
    );
    expect(batchATitle).toBeInTheDocument();
    const batchACard = batchATitle.closest('article');
    expect(batchACard).not.toBeNull();
    if (batchACard) {
      expect(within(batchACard).getByText('DIRTY_UNCOMMITTED_DELTA')).toBeInTheDocument();
      expect(
        within(batchACard).getByText('f199d630b24d737d7f876806076d5b16383e44ce'),
      ).toBeInTheDocument();
      expect(
        within(batchACard).getByText('1b514895ebdeca3cd3b42573a17949c8cd1218a0'),
      ).toBeInTheDocument();
    }
    const batchCTitle = within(ledger).getByText(
      'Full Backend Reactor Verification (Core, API & Delivery Worker)',
    );
    expect(batchCTitle).toBeInTheDocument();
    const batchCCard = batchCTitle.closest('article');
    expect(batchCCard).not.toBeNull();
    if (batchCCard) {
      expect(within(batchCCard).getByText('DIRTY_UNCOMMITTED_DELTA')).toBeInTheDocument();
      expect(
        within(batchCCard).getByText('d86e79e33bdb6e0485a2f820de3cbb1a5f139bca'),
      ).toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: 'Hosted CI' }));
    const ci11Title = within(ledger).getByText('Hosted GitHub Actions CI Run #11');
    expect(ci11Title).toBeInTheDocument();
    const ci11Card = ci11Title.closest('article');
    expect(ci11Card).not.toBeNull();
    if (ci11Card) {
      expect(within(ci11Card).getByText('CLEAN')).toBeInTheDocument();
    }
    const ci14Title = within(ledger).getByText(
      'Hosted GitHub Actions CI Run #14 (Batch C Publication)',
    );
    expect(ci14Title).toBeInTheDocument();
    const ci14Card = ci14Title.closest('article');
    expect(ci14Card).not.toBeNull();
    if (ci14Card) {
      expect(within(ci14Card).getByText('CLEAN')).toBeInTheDocument();
      expect(
        within(ci14Card).getByText('95facd9d86ddd8e37d83ccd1ffad5740612b219c'),
      ).toBeInTheDocument();
    }
    expect(
      within(ledger).queryByText('Full Backend Maven Reactor (Core, API, Delivery Worker)'),
    ).not.toBeInTheDocument();
  });

  it('renders missing Git metadata banner honestly when built without .git or build args', () => {
    const missingMetaManifest: EvidenceManifest = {
      ...builtManifest,
      provenance: {
        buildMode: 'docker-build',
        provenanceStatus: 'MISSING_GIT_METADATA',
        commitSha: null,
        commitShortSha: null,
        commitIso: null,
        workingTreeDirty: null,
        dirtyPathCount: null,
        ciBuildContext: null,
        notes: 'Built without .git directory or VOUCHWIRE_GIT_SHA build-arg.',
      },
      records: builtManifest.records.map((rec) => ({
        ...rec,
        freshness: {
          status: 'UNKNOWN_COMMIT',
          label: 'Commit provenance unavailable',
          matchesCurrentHead: false,
        },
      })),
    };

    renderWithTheme(
      <MemoryRouter initialEntries={['/evidence']}>
        <SessionContext.Provider value={anonymousSession}>
          <EvidenceCentreView manifest={missingMetaManifest} />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    expect(screen.getByText('Missing Git commit metadata in build container')).toBeInTheDocument();
    expect(screen.getByText('UNAVAILABLE')).toBeInTheDocument();
  });

  it('selects latest record chronologically and ignores missing or malformed verifiedAt timestamps', () => {
    const base = builtManifest.records[0]!;
    const outOfOrder: EvidenceRecord[] = [
      { ...base, id: 'invalid-date', verifiedAt: 'not-a-timestamp', category: 'backend' },
      { ...base, id: 'older', verifiedAt: '2026-12-16T10:00:00Z', category: 'backend' },
      { ...base, id: 'newest', verifiedAt: '2026-12-17T12:00:00Z', category: 'backend' },
      { ...base, id: 'middle', verifiedAt: '2026-12-16T22:00:00Z', category: 'backend' },
    ];
    expect(selectLatestRecord(outOfOrder, (r) => r.category === 'backend')?.id).toBe('newest');
    expect(selectLatestRecord([], (r) => r.category === 'backend')).toBeNull();
    expect(
      selectLatestRecord(
        [{ ...base, id: 'bad-only', verifiedAt: '' }],
        (r) => r.category === 'backend',
      ),
    ).toBeNull();
  });
});
