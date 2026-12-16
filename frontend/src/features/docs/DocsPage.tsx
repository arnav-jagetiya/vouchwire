import { Fragment, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DOC_GUIDES } from './docsData';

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
              <StatusBadge tone="neutral">B4 Reference</StatusBadge>
            </div>
            <h1 id="page-title" tabIndex={-1}>
              {activeGuide.title}
            </h1>
            <p className="page-subtitle">{activeGuide.summary}</p>
          </header>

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
        </aside>
      </div>
    </PublicLayout>
  );
}
