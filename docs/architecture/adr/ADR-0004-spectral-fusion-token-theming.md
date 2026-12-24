# ADR-0004: Implement Spectral Fusion with semantic tokens and System-default themes

- **ADR ID:** ADR-0004
- **Date:** 2026-12-09
- **Status:** Superseded by [ADR-0011](ADR-0011-signalline-shell-and-surveyor-tokens.md) *(2026-12-22: consolidated onto Surveyor Linen / Night Chart grounds with legacy palette cleanup)*
- **Project Tier:** Tier 3
- **Decision Owner(s):** Product Owner, through approved Spectral Fusion direction
- **Reviewers:** Product Owner (design baseline); independent accessibility/design review pending

## 1. Context

NEXORA needs a distinctive operational interface expressing Abyssal Aurora, Prismatic Precision, and Kinetic Voltage without sacrificing dense-data readability, responsiveness, performance, or WCAG 2.2 AA-oriented accessibility. Light, Dark, and System themes must share one maintainable implementation.

## 2. Decision

Use two-layer CSS custom properties: primitive palette/type/spacing values and semantic role tokens consumed by components. Support `light`, `dark`, and default `system`; validate persisted preferences, subscribe to OS changes, and apply the resolved theme before paint. Use locally hosted licensed fonts and a single tree-shaken icon family. Restrict motion to compositor-friendly, interruptible feedback with complete reduced-motion suppression.

## 3. Alternatives Considered

| Option | Summary | Pros | Cons / Why Not Chosen |
| --- | --- | --- | --- |
| **Semantic token architecture (Chosen)** | Theme semantic roles over shared primitives | Consistent themes, restrained identity, isolated contrast tuning | Token design and per-theme verification require upfront effort |
| **Component-level dark overrides** | Add per-component conditional colors | Quick for isolated components | Fragmented palette, drift, brittle contrast, difficult future rebranding |
| **Dark-only interface** | Optimize one operational theme | One contrast surface | Violates approved Light/Dark/System requirements and user preference |
| **Prebuilt SaaS theme/template** | Adopt a complete visual template | Fast conventional screens | Generic appearance, unnecessary dependencies, weak Spectral Fusion ownership |

## 4. Consequences & Trade-Offs

- **Positive:** One role system supports both themes; motion and typography remain consistent; visual identity is product-specific.
- **Negative:** Every semantic pair needs contrast evidence; locally hosted assets add bundle/provenance responsibilities; decorative effects need performance restraint.
- **Security/integrity/scale:** No secrets belong in client theme/storage values. Local preferences are untrusted input. Status cannot rely on color alone. Initial bundle budgets require lazy routes and selective icon/font imports.

## 5. Evidence & Provenance

- Approved NEXORA Spectral Fusion direction and Foundation v1.0.
- Engineering Playbook v1.1.0 modules 05, 08, and 12–17.
- External fonts/icons/research are tracked in `assets/external-resource-register.md`; contrast, responsive, keyboard, reduced-motion, and build evidence belongs in `docs/quality/verification.md` after execution.

## 6. Revisit Triggers

Revisit if a measured workflow cannot meet contrast or payload budgets with the token architecture, a new theme cannot be expressed semantically, or an adopted design system demonstrates better accessibility/maintenance value without erasing product identity.
