# ADR-0011: Adopt SignalLine unified shell, consolidated Surveyor Linen / Night Chart tokens, and ContextualActionDrawer

- **ADR ID:** ADR-0011
- **Date:** 2026-12-22
- **Status:** Superseded by [ADR-0012](ADR-0012-abyssal-observatory-tokens-and-shell.md) _(historical SL-1 record preserved; downstream UI tokens and shell evolved through `ADR-0012` and the Reset 06 `M1–M5` design system)_
- **Project Tier:** Tier 3 — Enterprise-Grade
- **Decision Owner(s):** Product Owner (SL-1 BUILD authorization, 2026-12-22)
- **Supersedes / Amends:** Supersedes [ADR-0004](ADR-0004-spectral-fusion-token-theming.md) (`Accepted`, 2026-12-09); amends UI shell (`AppShell`) and token palette provisions of [ADR-0009](ADR-0009-public-surface-telemetry-and-design-system.md) while keeping `ADR-0009` telemetry (`hourlyBuckets24h`), SSRF-pinned `POST .../ping`, fail-fast key defaults, and security contracts unchanged.

## 1. Context

`ADR-0004` established Spectral Fusion two-layer theming across four ground matrices (`abyssal | glacier` × `light | dark` via `data-palette` and `data-theme`). `ADR-0009` introduced the smart public root router, two-layer CSS discipline, and the `AppShell` (`256px` fixed `<aside className="sidebar">`) layout.

Visual and usability evaluation showed two structural bottlenecks:

1. The fixed vertical sidebar reduced available horizontal space for dense telemetry strips, execution waterfalls, and overlap timelines, and encouraged boxed multi-column layouts across unrelated surfaces.
2. Maintaining four palette × theme combinations (`abyssal | glacier` × `light | dark`) doubled token and E2E verification matrices without proportional clarity value.

Backend inspection simultaneously verified that `Role.java` / PostgreSQL `nexora.workspace_member` (`OWNER`, `MAINTAINER`, `VIEWER`) and workspace-scoped application routes (`/workspaces/:workspaceId`, `/workspaces/:workspaceId/applications/:applicationId`) plus standalone `/architecture` remain authoritative and unchanged.

## 2. Decision

1. **Consolidated Two-Layer Token Grounds (`SL-1`):**
   - Consolidate onto **Surveyor Linen (`data-theme="light"`, `#f2efe9`)** and **Night Chart (`data-theme="dark"`, `#0e121b`)** in `frontend/src/styles/tokens.css`, preserving all semantic CSS custom property names consumed across downstream features (`--bg-canvas`, `--bg-surface`, `--surface-plane`, `--surface-rail`, `--border-strong`, `--text-*`, `--accent*`, `--signal*`, `--status-*`, `--chart-*`).
   - Enforce `--border-strong: #68738a` on Night Chart dark (`>= 3.50:1` across canvas/surface/rail) and `#6a6e78` on Surveyor Linen light (`>= 3.91:1` across canvas/surface/rail).
   - Preserve `ThemePreference` (`light | dark | system`), `ResolvedTheme` (`light | dark`), `vouchwire-theme` localStorage persistence, OS `matchMedia` synchronization, `@media (prefers-reduced-motion: reduce)`, and `@media (forced-colors: active)`.
   - Retire `abyssal` / `glacier` palette selection (`Palette`, `ThemeSwitcher` palette dropdown, `:root[data-palette='glacier']`).

2. **Zero-Flash Legacy Palette Migration (`SL-1`):**
   - `frontend/public/theme-init.js` runs synchronously in `<head>` (`script-src 'self'`), reads only `vouchwire-theme`, sets `data-theme`, `colorScheme`, and `<meta name="theme-color">` (`#f2efe9` / `#0e121b`), removes any stale `data-palette` DOM attribute, and clears `localStorage.getItem('vouchwire-palette')` inside a guarded `try/catch` without touching `vouchwire-theme`.
   - `frontend/src/lib/theme.tsx` performs idempotent legacy `vouchwire-palette` cleanup on mount inside `try/catch` so restricted browser storage modes never fail.

3. **Unified `SignalShell` & Responsive `ContextualActionDrawer` (`SL-1`):**
   - Replace the fixed vertical `.sidebar` in `frontend/src/components/AppShell.tsx` (exported as both `AppShell` and `SignalShell`) with a unified horizontal masthead (`signal-masthead`) + context subbar (`signal-subbar`), retaining `SkipLink`, `RouteAnnouncer`, `navigation[name="Primary navigation"]`, `<main id="main-content" tabIndex={-1}>`, `WorkspaceSwitcher`, `CommandPalette`, `ReadinessBadge`, `ThemeSwitcher`, `AccountMenu`, and all workspace-scoped & standalone `/architecture` routes.
   - Below `<= 1024px` (`820px` tablet and `375px` mobile), `.signal-nav-panel` transitions into an accessible slide-over navigation drawer with `Escape` closing and focus restoration to the menu trigger.
   - Add `ContextualActionDrawer` (`frontend/src/components/ui/ContextualActionDrawer.tsx`): renders as a right-hand contextual panel on desktop (`>= 901px`) and as an **inline, top-anchored collapsible disclosure** above operational content on tablet/mobile (`<= 900px`), with `Escape` closing and deterministic trigger focus restoration.

4. **Downstream Surface Roadmap (Not Yet Implemented in `SL-1`):**
   - Tailored per-surface visual evolutions (`SL-2` Landing & 5-scenario Playground, `SL-3` Operations Console & Workspace/Application Patchbay, `SL-4` Inspector `L1->L2`, Docs, Architecture, Evidence) remain governed by separate Product Owner BUILD authorizations and must preserve all existing backend, RBAC (`OWNER`, `MAINTAINER`, `VIEWER`), 5 Playground scenarios, and ADR-0006 `0 B` contracts.

## 3. Alternatives Considered

| Option                                                      | Summary                                                                                                                        | Pros                                                                                                                         | Cons / Why Not Chosen                                                                                        |
| :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| **Unified `SignalShell` + 2-Ground Consolidation (Chosen)** | Horizontal masthead on desktop + mobile drawer, `ContextualActionDrawer` with mobile inline top disclosure, 2 semantic grounds | Reclaims ~256px horizontal workspace width, halves theme verification matrix, preserves Light/Dark/System & workspace routes | Requires updating `tokens.css`, `theme.tsx`, `theme-init.js`, `contrast-audit.mjs`, and `appearance.spec.ts` |
| **Keep `256px` Fixed Sidebar with Rethemed Colors**         | Change hex values in `tokens.css` only                                                                                         | Minimal diff                                                                                                                 | Retains horizontal crowding on waterfalls/timelines and keeps four-ground maintenance complexity             |
| **Retain `abyssal` + `glacier` Dual Palettes**              | Support 4 theme matrices (`2 × 2`)                                                                                             | Zero removal from `ThemeSwitcher`                                                                                            | Doubles token checks and E2E test matrix with little differentiation value                                   |

## 4. Consequences & Trade-Offs

- **Positive:** Full horizontal workspace width for upcoming `SL-2`–`SL-4` surface refinements; simplified 2-ground contrast maintenance; inline top-anchored mobile disclosures prevent virtual-keyboard occlusion; clean preservation of `vouchwire-theme` user preferences.
- **Negative / Maintenance:** Retires the `Color palette` control from `ThemeSwitcher` and updates `appearance.spec.ts` expected canvas hexes (`#0e121b` / `#f2efe9`).
- **Security & Performance:** Zero external font/CDN dependencies (`font-src 'self'`, `script-src 'self'`); zero changes to `HttpOnly` cookies (`ADR-0005`), SSRF IP pinning / `0 B` non-disclosure (`ADR-0006`), `EncryptionKeyRing` (`ADR-0010`), or `WorkspaceRole` RBAC.

## 5. Evidence & Provenance

- Verified against backend `Role.java`, PostgreSQL Flyway `workspace_member` constraint, and `frontend/src/App.tsx`.
- Verified via WCAG 2.2 luminance gate (`scripts/contrast-audit.mjs`), CSS selector audit (`scripts/class-audit.mjs`), `npm run check` (`prettier`, `eslint`, `tsc`, `vitest`, `vite build`), Playwright accessibility & appearance specs, and live multi-viewport inspection (`1440px`, `1280px`, `820px`, `375px`).

## 6. Revisit Triggers

Revisit if:

1. Live Playwright accessibility, `200%` browser zoom, or native screen-reader walkthroughs uncover navigation or `ContextualActionDrawer` usability issues.
2. Bundle output exceeds `<= 200 KB` gzip JS or `<= 50 KB` gzip CSS (`docs/quality/performance-budget.md`).
3. Downstream `SL-2`–`SL-4` milestones require new semantic roles not expressible via current Layer-2 tokens.
