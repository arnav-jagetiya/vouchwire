import { Fragment, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { DOC_GUIDES } from './docsData';

function OrthographicEgressChamber() {
  const [probeIp, setProbeIp] = useState<'169.254.169.254' | '93.184.216.34'>('169.254.169.254');
  const blocked = probeIp === '169.254.169.254';
  const roleColor = blocked ? 'var(--role-crimson)' : 'var(--role-emerald)';

  return (
    <section className="docs-chamber" aria-label="Interactive outbound boundary demonstration">
      <div className="docs-chamber-head">
        <div>
          <p className="page-eyebrow">INTERACTIVE BOUNDARY PROBE</p>
          <p style={{ color: roleColor }}>
            <MonospaceValue as="span">
              {blocked
                ? `VERDICT: SSRF_BLOCKED (${probeIp}) · 0 B SENT`
                : `VERDICT: PINNED PUBLIC IP (${probeIp}) · TLS 1.3 OK`}
            </MonospaceValue>
          </p>
        </div>
        <div className="docs-chamber-actions" role="group" aria-label="Select destination IP">
          <button
            type="button"
            className={`vw-button vw-button--sm${blocked ? '' : ' vw-button--ghost'}`}
            aria-pressed={blocked}
            onClick={() => setProbeIp('169.254.169.254')}
          >
            169.254.169.254
          </button>
          <button
            type="button"
            className={`vw-button vw-button--sm${!blocked ? '' : ' vw-button--ghost'}`}
            aria-pressed={!blocked}
            onClick={() => setProbeIp('93.184.216.34')}
          >
            93.184.216.34
          </button>
        </div>
      </div>

      <svg
        viewBox="0 0 600 220"
        className="docs-chamber-svg"
        role="img"
        aria-label={`Outbound egress wireframe diagram for ${probeIp}`}
      >
        <line
          x1="155"
          y1="96"
          x2={blocked ? 220 : 415}
          y2="96"
          stroke={roleColor}
          strokeWidth="2.5"
        />
        {blocked ? (
          <path
            d="M 290 140 L 290 178 L 415 178"
            fill="none"
            stroke="var(--role-crimson)"
            strokeWidth="2.2"
            strokeDasharray="5 4"
          />
        ) : null}
        <rect
          x="20"
          y="54"
          width="135"
          height="82"
          fill="var(--bg-surface)"
          stroke="var(--role-cyan)"
          strokeWidth="1.8"
        />
        <text
          x="87"
          y="91"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontFamily="monospace"
          fontSize="11"
          fontWeight="700"
        >
          01 DNS RESOLVE
        </text>
        <text
          x="87"
          y="109"
          textAnchor="middle"
          fill="var(--role-cyan)"
          fontFamily="monospace"
          fontSize="10"
        >
          {probeIp}
        </text>

        <rect
          x="215"
          y="54"
          width="150"
          height="82"
          fill="var(--bg-surface)"
          stroke={roleColor}
          strokeWidth="2"
        />
        <text
          x="290"
          y="91"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontFamily="monospace"
          fontSize="11"
          fontWeight="700"
        >
          02 IANA ALLOWLIST
        </text>
        <text
          x="290"
          y="109"
          textAnchor="middle"
          fill={roleColor}
          fontFamily="monospace"
          fontSize="10"
        >
          {blocked ? 'DENY LINK-LOCAL' : 'ALLOW PUBLIC'}
        </text>

        <rect
          x="415"
          y="54"
          width="150"
          height="82"
          fill="var(--bg-surface)"
          stroke={blocked ? 'var(--border-subtle)' : 'var(--role-emerald)'}
          strokeWidth="1.8"
        />
        <text
          x="490"
          y="91"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontFamily="monospace"
          fontSize="11"
          fontWeight="700"
        >
          03 PINNED TLS
        </text>
        <text
          x="490"
          y="109"
          textAnchor="middle"
          fill={blocked ? 'var(--text-faint)' : 'var(--role-emerald)'}
          fontFamily="monospace"
          fontSize="10"
        >
          {blocked ? 'NEVER OPENED' : 'SNI PINNED'}
        </text>

        <rect
          x="415"
          y="156"
          width="150"
          height="44"
          fill="var(--bg-surface)"
          stroke={blocked ? 'var(--role-crimson)' : 'var(--border-subtle)'}
          strokeWidth="1.6"
        />
        <text
          x="490"
          y="182"
          textAnchor="middle"
          fill={blocked ? 'var(--role-crimson)' : 'var(--text-faint)'}
          fontFamily="monospace"
          fontSize="10.5"
        >
          {blocked ? '0 B TRAP · DISABLED' : '0 B TRAP · STANDBY'}
        </text>
      </svg>
    </section>
  );
}

function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code key={index} className="docs-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export default function DocsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const [query, setQuery] = useState('');

  const filteredGuides = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return DOC_GUIDES;
    return DOC_GUIDES.filter(
      (guide) =>
        guide.title.toLowerCase().includes(term) ||
        guide.summary.toLowerCase().includes(term) ||
        guide.sections.some(
          (sec) =>
            sec.heading.toLowerCase().includes(term) ||
            sec.paragraphs.some((p) => p.toLowerCase().includes(term)),
        ),
    );
  }, [query]);

  const fallbackGuide = DOC_GUIDES[0] as (typeof DOC_GUIDES)[number];
  const requestedSlug = slug ?? fallbackGuide.slug;
  const currentIndex = DOC_GUIDES.findIndex((item) => item.slug === requestedSlug);
  const resolvedIndex = currentIndex >= 0 ? currentIndex : 0;
  const activeGuide = DOC_GUIDES[resolvedIndex] ?? fallbackGuide;
  const prevGuide = resolvedIndex > 0 ? (DOC_GUIDES[resolvedIndex - 1] ?? null) : null;
  const nextGuide =
    resolvedIndex < DOC_GUIDES.length - 1 ? (DOC_GUIDES[resolvedIndex + 1] ?? null) : null;

  return (
    <PublicLayout>
      <div className="docs-shell">
        <aside className="docs-sidebar" aria-label="Documentation guides">
          <label htmlFor="docs-search" className="sr-only">
            Filter documentation guides
          </label>
          <input
            id="docs-search"
            type="search"
            className="docs-search-input"
            placeholder="Filter guides…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <nav aria-label="Guide topics">
            <ul className="docs-nav-list">
              {filteredGuides.map((guide) => {
                const active = guide.slug === activeGuide.slug;
                return (
                  <li key={guide.slug}>
                    <Link
                      to={`/docs/${guide.slug}`}
                      aria-current={active ? 'page' : undefined}
                      className={`docs-nav-link${active ? ' docs-nav-link--active' : ''}`}
                    >
                      {guide.title}
                    </Link>
                  </li>
                );
              })}
              {filteredGuides.length === 0 ? (
                <li className="vw-note">No guides match “{query}”.</li>
              ) : null}
            </ul>
          </nav>
        </aside>

        <article className="docs-article">
          <header className="page-header-copy">
            <div className="panel-head-inline">
              <p className="page-eyebrow">{activeGuide.category}</p>
            </div>
            <h1 id="page-title" tabIndex={-1}>
              {activeGuide.title}
            </h1>
            <p className="page-subtitle">{activeGuide.summary}</p>
          </header>

          {activeGuide.slug === 'ssrf-egress' ? <OrthographicEgressChamber /> : null}

          {activeGuide.sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`heading-${section.id}`}>
              <h2 id={`heading-${section.id}`}>{section.heading}</h2>
              {section.paragraphs.map((paragraph, index) => (
                <p key={index} className="page-subtitle">
                  {renderInlineCode(paragraph)}
                </p>
              ))}
              {section.code && section.codeTitle ? (
                <CodeFrame
                  title={section.codeTitle}
                  language={section.codeLanguage}
                  code={section.code}
                />
              ) : null}
            </section>
          ))}

          <nav className="docs-pager" aria-label="Guide pagination">
            {prevGuide ? (
              <Link to={`/docs/${prevGuide.slug}`} className="vw-button vw-button--ghost">
                ← {prevGuide.title}
              </Link>
            ) : (
              <span />
            )}
            {nextGuide ? (
              <Link to={`/docs/${nextGuide.slug}`} className="vw-button vw-button--ghost">
                {nextGuide.title} →
              </Link>
            ) : null}
          </nav>
        </article>

        <aside className="docs-toc" aria-label="On this page">
          <p className="page-eyebrow">On this page</p>
          <ul className="docs-nav-list">
            {activeGuide.sections.map((section) => (
              <li key={section.id}>
                <a href={`#heading-${section.id}`} className="docs-toc-link">
                  {section.heading}
                </a>
              </li>
            ))}
          </ul>
          <Link to="/playground" className="text-link">
            Open Delivery Playground
          </Link>
          <p className="page-eyebrow" style={{ marginTop: 18 }}>
            Developer Resources
          </p>
          <ul className="docs-nav-list">
            <li>
              <Link to="/architecture" className="docs-toc-link">
                System Architecture
              </Link>
            </li>
            <li>
              <Link to="/evidence" className="docs-toc-link">
                Engineering Evidence
              </Link>
            </li>
          </ul>
        </aside>
      </div>
    </PublicLayout>
  );
}
