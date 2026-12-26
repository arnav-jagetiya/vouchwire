# Vouchwire Design System Consolidation

> **Canonical Standard:** Engineering Playbook v1.1.0 · Tier 3 · ADR-0014 (`data-theme` attribute)
> **Default Theme:** `solar-ember` (per Product Owner decision, regardless of OS preference unless `system` is explicitly selected).

---

## 1. Three-Theme Color & Semantic Token Architecture

Vouchwire preserves the existing CSS custom property architecture (`--bg-canvas`, `--bg-surface`, `--text-primary`, `--text-secondary`, `--text-faint`, `--border-subtle`, `--border-interactive`, `--accent`, `--brand-conduit-start`, `--brand-conduit-end`, `--status-succeeded`, `--status-warning`, `--status-danger`).

| Token Role | Solar Ember (`solar-ember`, Default) | Abyssal Aurora (`abyssal-aurora`) | Glacier (`glacier`) |
| :--- | :--- | :--- | :--- |
| **Canvas Ground (`--bg-canvas`)** | `#110D0B` (volcanic near-black) | `#070B12` (midnight navy) | `#F4F7FA` (porcelain ice) |
| **Elevated Surface (`--bg-surface`)** | Smoked bronze-charcoal (`#1C1512` @ 82% + blur) | Midnight glass (`#0E1624` @ 82% + blur) | Frosted quartz (`#FFFFFF` @ 90% + blur) |
| **Primary Accent (`--accent`)** | Copper / molten amber (`#E59852`, `#F59E0B`) | Aurora cyan / emerald (`#38BDF8`, `#34D399`) | Ocean blue / slate cyan (`#0284C7`, `#0EA5E9`) |
| **Secondary Optical Accent** | Restrained crimson (`#BE123C`, `#FB7185`) | Electric indigo (`#4F46E5`, `#6366F1`) | Restrained periwinkle (`#6366F1`, `#818CF8`) |
| **Status Semantic Tokens** | Emerald `200 OK`, Amber `PENDING/FENCED`, Crimson `DEAD_LETTER/LATE_SEND` | Same semantic hue polarity tuned to midnight contrast | Same semantic hue polarity tuned to light porcelain AA contrast |

---

## 2. Typography

- **UI & Headings:** `Space Grotesk` (clean geometric sans, tight tracking on `h1`/`h2`).
- **Editorial Display Emphasis:** `Newsreader` (italic display phrases on `/` hero and editorial callouts).
- **Technical & Telemetry Values (`MonospaceValue`):** `IBM Plex Mono` for event IDs (`evt_*`), delivery IDs (`dlv_*`), slugs, UTC timestamps, latencies (`51 ms`), `claimVersion`, and HMAC signatures (`X-Vouchwire-Signature`).

---

## 3. Spacing, Layout & Navigation Shells

- **Public Shell (`PublicLayout`):** Top horizontal navigation bar (`VouchwireMark` + `VOUCHWIRE`, `Playground`, `Documentation`, `Evidence`, `ThemeSwitcher`, `Sign in`), collapsing to a keyboard-accessible drawer on mobile (`<= 680px`).
- **Authenticated Shell (`AppShell`):** Left navigation rail (`Console`, `Workspaces`, `Inspector`, `Architecture`, `Settings`, `ThemeSwitcher`, session identity) with `SkipLink` targeting `#main-content` and `#page-title` focus management on route transitions.
- **Spacing Scale:** Generous negative space, `14px–24px` panel gaps, zero divider-heavy grids.

---

## 4. Surfaces, Borders & Elevation

- **Smoked / Frosted Glass Panels (`InstrumentSurface`):** `1px solid` hairline border blending `--border-interactive` with `--brand-conduit-start`, `backdrop-filter: blur(16px)`, and subtle `1px` top inset specular highlight.
- **No Unnecessary Chrome:** Avoid nested boxes, decorative gradients, or unrequested toolbar clutter.

---

## 5. Components & Interaction States

- **Core Primitives:** `PageHeader`, `InstrumentHeader`, `InstrumentSurface`, `MetricReadout`, `MonospaceValue`, `StatusBadge`, `SignalStatus`, `HairlineDivider`, `CodeFrame`, `ConfirmDialog`, `LoadingSkeleton`, `ContextualActionDrawer`.
- **RBAC-Honest Controls:** Destructive and mutation controls (`Delete`, `Disable`, `Rotate Secret`, `Grant Access`, `Retry Now`, `Replay Delivery`) are gated by `OWNER` / `MAINTAINER` roles and `ConfirmDialog`; `VIEWER` sees read-only views.
- **Explicit States:** Every data-fetching surface implements distinct `loading` (`LoadingSkeleton`), `empty` (onboarding CTA), `error` (safe message + correlation ID), and `ready` states without fabricating metrics.

---

## 6. Responsive Behavior

- **Desktop (`1440×900`):** Two-column hero/split layouts (`AppShell` left rail + multi-column workspace grids; `Delivery Inspector` split list + detail waterfall).
- **Tablet (`768×1024`):** Collapsible navigation, balanced 2-column or stacked cards with `<= 1px` horizontal overflow.
- **Mobile (`375×812`):** Single-column stacked panels, full-width primary actions, compact filter/control strips, and zero obscured content.

---

## 7. Motion & Reduced-Motion Support

- **Purposeful Motion:** Subtle 3D Attested Conduit rotation, pointer parallax on capable desktop mice, and pathway signal progression.
- **`prefers-reduced-motion: reduce`:** Automatically pauses continuous `requestAnimationFrame` loops, disables SVG `<animateMotion>` / CSS drift animations, and defaults prototype playback toggles to `aria-pressed="false"` without hiding content.

---

## 8. Accessibility & Contrast

- **Mandatory WCAG 2.2 AA:** Verified via `scripts/contrast-audit.mjs` (`174` checks, `0` failures) across all three themes.
- **Keyboard & Screen Readers:** Single `#main-content` landmark, `SkipLink`, visible `:focus-visible` outlines, Escape-dismissible drawers/dialogs with focus restoration, and polite live-region announcements.
