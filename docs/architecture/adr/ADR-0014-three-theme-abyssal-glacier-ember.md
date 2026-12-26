# ADR-0014: Three-Theme Design System (Abyssal Aurora, Glacier & Solar Ember) on Canonical `data-theme`

- **ADR ID:** ADR-0014
- **Date:** 2026-12-25
- **Status:** Accepted
- **Project Tier:** Tier 3 — Enterprise-Grade
- **Decision Owner(s):** Product Owner (Flagship Frontend Transformation authorization, 2026-12-25)
- **Supersedes:** Supersedes **only** the two-ground color/token decision (`Charcoal Slate` / `Warm Alabaster` and binary `light | dark` `data-theme` values) in [ADR-0012](ADR-0012-abyssal-observatory-tokens-and-shell.md) (including its M1 Addendum). Preserves `ADR-0012` shared shell (`PublicLayout` / `AppShell`), zero-flash initialization discipline, `Space Grotesk` / `Newsreader` / `IBM Plex Mono` typography, accessibility controls, and all backend/security ADRs (`ADR-0001`–`ADR-0010`, `ADR-0013`) intact.

## 1. Context

`ADR-0012` and its M1 Addendum established two neutral grounds (`Charcoal Slate` `#0D0E11` dark and `Warm Alabaster` `#F5F3EE` light) under binary `data-theme="light" | "dark"`. To elevate Vouchwire into a distinctive flagship developer SaaS while preserving strict two-layer token discipline and WCAG 2.2 AA accessibility, the brand adopts three curated themes led by **Solar Ember** as the official default, with **Abyssal Aurora** and **Glacier** as alternatives, without reintroducing dual-attribute (`data-theme` + `data-palette`) state drift.

## 2. Decision

1. **Single Canonical Theme Attribute (`data-theme`):**
   - Retire `data-palette` permanently; drive all theme switching exclusively through `document.documentElement.dataset.theme` with three canonical values:
     - `solar-ember` (Default dark: smoked basalt `#110D0B` ground, warm amber-copper `#F59E0B` / `#FB923C` signal accents).
     - `abyssal-aurora` (Alternative dark: deep abyssal obsidian `#070B12` ground, cyan-to-emerald `#22D3EE` / `#34D399` signal accents).
     - `glacier` (Alternative light: crisp glacial porcelain `#F4F7FA` ground, fjord cyan-cobalt `#0E7490` / `#1D4ED8` signal accents).
2. **System Preference Mapping & Storage (`vouchwire-theme`):**
   - `ThemePreference` accepts `'solar-ember' | 'abyssal-aurora' | 'glacier' | 'system'` (default `'solar-ember'` regardless of OS color scheme when no saved preference exists; persisted under `vouchwire-theme`, migrating any legacy `'dark'` -> `'abyssal-aurora'` and `'light'` -> `'glacier'`).
   - `system` remains available as an explicit selection and maps `prefers-color-scheme: dark` -> `abyssal-aurora` and `prefers-color-scheme: light` -> `glacier`.
   - `frontend/public/theme-init.js` resolves and applies `data-theme`, `color-scheme`, and `<meta name="theme-color">` synchronously before first paint.
3. **Strict Two-Layer Token & Contrast Governance:**
   - All three themes bind Layer 1 primitives to the existing Layer 2 semantic CSS custom properties in `frontend/src/styles/tokens.css`, keeping `scripts/contrast-audit.mjs` (`>= 4.5:1` text, `>= 3:1` UI/focus) and `scripts/class-audit.mjs` passing across all three themes.

## 3. Alternatives Considered

| Option | Summary | Why Not Chosen |
| :--- | :--- | :--- |
| **Dual attributes (`data-theme` + `data-palette`)** | Keep `light`/`dark` in `data-theme` and add `data-palette="aurora\|glacier\|ember"` | Allows invalid combinations (e.g. `light` + `solar-ember`), complicates CSS selectors, and reintroduces state drift previously removed in `ADR-0012`. |
| **Keep binary Reset 06 (`Charcoal Slate` / `Warm Alabaster`)** | Retain two neutral themes without `Abyssal Aurora` / `Glacier` / `Solar Ember` | Does not deliver the approved flagship brand identity or optional `Solar Ember` dark theme. |
| **CSS-only `prefers-color-scheme` without explicit override** | Drop manual theme persistence | Prevents explicit `Solar Ember` selection and breaks user-controlled theme testing. |

## 4. Consequences & Trade-Offs

- **Positive:** Single source of truth (`data-theme`), zero invalid theme-palette states, seamless migration for existing `light`/`dark` stored preferences, and full WCAG 2.2 AA auditability per theme.
- **Negative:** Requires updating `tokens.css`, `theme.tsx`, `theme-init.js`, `ThemeSwitcher.tsx`, `scripts/contrast-audit.mjs`, and theme E2E/unit assertions.
- **Security & Performance:** Zero backend or security-boundary impact; zero new runtime dependencies; hero imagery per theme remains lazy/responsive to stay within the `<= 150 kB` initial JS gzip budget.

## 5. Evidence & Provenance

- Informed by the Flagship Design Discovery & Frontend Audit (2026-12-25) of `tokens.css`, `theme.tsx`, `theme-init.js`, `AppShell.tsx`, `PublicLayout.tsx`, and `LandingPage.tsx`.
- Verified by `npm.cmd --prefix frontend run check`, `node scripts/contrast-audit.mjs` (all 3 themes), `node scripts/class-audit.mjs`, and Playwright `appearance.spec.ts` / `accessibility.spec.ts`.

## 6. Revisit Triggers

Revisit if any of the three themes fails WCAG 2.2 AA contrast (`scripts/contrast-audit.mjs`), causes `forced-colors: active` regressions, or exceeds the `<= 150 kB` initial JS gzip budget in `docs/quality/performance-budget.md`.
