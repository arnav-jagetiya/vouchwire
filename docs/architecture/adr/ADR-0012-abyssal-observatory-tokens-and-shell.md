# ADR-0012: Adopt Abyssal Observatory identity, Obsidian Dark / Porcelain White tokens, and refined operational chrome

- **ADR ID:** ADR-0012
- **Date:** 2026-12-22
- **Status:** Accepted *(SL-2.1 tokens, theme init, and shared shell accepted scope; downstream SL-2.2–SL-2.4 surface implementations remain gated on separate Product Owner authorizations)*
- **Project Tier:** Tier 3 — Enterprise-Grade
- **Decision Owner(s):** Product Owner (SL-2.1 BUILD authorization, 2026-12-22)
- **Supersedes:** Supersedes [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md) (`SL-1`, 2026-12-22), preserving `ADR-0011` intact as historical record while keeping [ADR-0009](ADR-0009-public-surface-telemetry-and-design-system.md) backend telemetry, SSRF-pinned ping, and security contracts unchanged.

## 1. Context

Round 4, Round 4.1, and Round 4.2 art-direction evaluations established **Abyssal Observatory** as Vouchwire's canonical visual identity, pairing restrained spatial instrumentation with a neutral **Obsidian Dark (`#090D16`)** and **Porcelain White (`#FAFAF8`)** color foundation. `ADR-0011` previously consolidated theming onto `Night Chart` (`#0e121b`) and `Surveyor Linen` (`#f2efe9`) and introduced SignalLine shell labels (`SIGNALINE NAVIGATION`).

## 2. Decision

1. **Neutral Two-Layer Token Foundation (`Obsidian Dark` & `Porcelain White`):**
   - Replace `Night Chart` (`#0e121b`) with **Obsidian (`#090D16` canvas, `#111722` elevated surface, `#171E29` secondary surface, `#F4F6FA` / `#B2BDCC` / `#8592A5` ink)** and `Surveyor Linen` (`#f2efe9`) with **Porcelain White (`#FAFAF8` canvas, `#FFFFFF` elevated surface, `#F1F2F0` secondary surface, `#151A24` / `#505968` / `#5C677A` ink)** in `frontend/src/styles/tokens.css`.
   - Retain restrained semantic roles (`Cyan`, `Emerald`, `Amber`, `Crimson`, `Cobalt`) without ambient glow clutter or blue-washed backgrounds, preserving all Layer 2 CSS custom property names and adding `--role-cyan`, `--role-emerald`, `--role-amber`, `--role-crimson`, and `--role-cobalt`.
2. **Zero-Flash Theme Initialization & Persistence:**
   - Update `frontend/public/theme-init.js`, `frontend/src/lib/theme.tsx`, and `frontend/index.html` to initialize `#090D16` / `#FAFAF8` synchronously without flash, remove legacy `data-palette="abyssal"`, and preserve `vouchwire-theme` (`light | dark | system`) persistence.
3. **Shared Shell Refinement (`PublicLayout` & `AppShell`):**
   - Retire SignalLine-specific drawer copy (`SIGNALINE NAVIGATION`, `SignalLine`, `SIGNALINE / 001`) from `frontend/src/components/AppShell.tsx` and keep shared public/operational navigation free of unnecessary implementation-stack jargon while preserving all routes, `SkipLink`, `RouteAnnouncer`, `CommandPalette`, `ReadinessBadge`, `ThemeSwitcher`, `AccountMenu`, and keyboard/Escape focus restoration.
4. **Staged Downstream Rollout (`SL-2.2`–`SL-2.4`):**
   - Public surfaces (`SL-2.2`), Console & Workspaces (`SL-2.3`), and Forensic Chronology Inspector (`SL-2.4`) remain separate gated milestones.

## 3. Alternatives Considered

| Option | Summary | Why Not Chosen |
| :--- | :--- | :--- |
| **Amend `Night Chart` / `Surveyor Linen` in `ADR-0011`** | Edit `ADR-0011` in place | Breaks historical ADR immutability ("Accepted history changes only through supersession"). |
| **Big-Bang Rewrite of All Routes in `SL-2.1`** | Migrate tokens and all 6 pages simultaneously | Violates incremental PO gating (`SL-2.1` only) and increases regression risk. |

## 4. Consequences & Trade-Offs

- **Positive:** Clean neutral Obsidian/Porcelain polarity passing WCAG 2.2 AA (`scripts/contrast-audit.mjs`), zero flash on reload, and clean separation of shared foundation (`SL-2.1`) from per-surface evolution (`SL-2.2`–`SL-2.4`).
- **Negative:** Requires synchronized updates to expected canvas hexes in `theme.test.tsx` and `e2e/appearance.spec.ts`.
- **Security & Performance:** Zero new npm dependencies; zero changes to backend APIs, `HttpOnly` sessions (`ADR-0005`), SSRF pinning (`ADR-0006`), `EncryptionKeyRing` (`ADR-0010`), or lazy `Instrument Serif` loading.

## 5. Evidence & Provenance

- Verified against `scripts/contrast-audit.mjs`, `frontend/package.json` `npm run check` (`format:check`, `lint`, `typecheck`, `test`, `build`), and Playwright `appearance.spec.ts` / `accessibility.spec.ts`.

## 6. Revisit Triggers

Revisit if `SL-2.2`–`SL-2.4` surface builds uncover contrast failures under `forced-colors: active` or `200%` browser zoom, or if Vite bundle output exceeds `docs/quality/performance-budget.md` thresholds.

## M1 Addendum — Reset 06 Design Foundation

Under Product Owner authorization for Reset 06 (`M1–M4`), the shared neutral two-layer grounds are refined from `#090D16` / `#FAFAF8` to **Charcoal Slate (`#0D0E11`)** and **Warm Alabaster (`#F5F3EE`)** in `tokens.css`, `theme.tsx`, `theme-init.js`, and `scripts/contrast-audit.mjs`. Self-hosted `OFL-1.1` font families are updated to **Space Grotesk Variable** (`@fontsource-variable/space-grotesk`), **IBM Plex Mono** (`@fontsource/ibm-plex-mono`), and lazily loaded **Newsreader** italic (`@fontsource/newsreader` via `frontend/src/lib/editorial-fonts.ts`). Sharing these foundation tokens does not impose Landing's editorial composition onto authenticated operational surfaces (`Console`, `Inspector`).
