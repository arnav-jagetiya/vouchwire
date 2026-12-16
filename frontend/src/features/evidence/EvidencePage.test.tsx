import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import builtManifest from 'virtual:vouchwire-evidence';
import { SessionContext, type SessionValue } from '../session/session-context';
import { renderWithTheme } from '../../test/render';
import { EvidenceCentreView } from './EvidencePage';
import type { EvidenceManifest } from './evidenceTypes';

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
    expect(screen.getByRole('link', { name: /View CI Run #11 \(f199d630\)/i })).toHaveAttribute(
      'href',
      'https://github.com/arnav-jagetiya/nexora/actions/runs/49766566644',
    );
    expect(screen.getByRole('table', { name: 'Flyway migrations' })).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Architecture Decision Records' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Backend Maven' }));
    const ledger = screen.getByRole('region', { name: 'Verification execution ledger' });
    expect(
      within(ledger).getByText('Full Backend Maven Reactor (Core, API, Delivery Worker)'),
    ).toBeInTheDocument();
    expect(within(ledger).getByText('DIRTY_UNCOMMITTED_DELTA')).toBeInTheDocument();
    expect(
      within(ledger).getByText('f199d630b24d737d7f876806076d5b16383e44ce'),
    ).toBeInTheDocument();
    expect(
      within(ledger).getByText('1b514895ebdeca3cd3b42573a17949c8cd1218a0'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hosted CI' }));
    expect(within(ledger).getByText('Hosted GitHub Actions CI Run #11')).toBeInTheDocument();
    expect(within(ledger).getByText('CLEAN')).toBeInTheDocument();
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
});
