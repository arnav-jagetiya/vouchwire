# GitHub Repository Rename Checklist (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`)

> [!NOTE]
> **Completed:** Repository renamed in GitHub (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`), `origin` remote updated, and in-repository references updated on `main`. Historical CI run URLs and the internal `nexora` PostgreSQL schema remain preserved per ADR-0008.

## 1. GitHub Repository & Remotes (Completed)

1. [x] Confirm prior Batch C commit pushed and green on GitHub Actions CI.
2. [x] Rename repository in GitHub Settings -> General (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`).
3. [x] Confirm `https://github.com/arnav-jagetiya/vouchwire` is live with description and topics updated.
4. [x] Update local Git remote:
   ```bash
   git remote set-url origin https://github.com/arnav-jagetiya/vouchwire.git
   git remote -v
   ```
5. [x] Preserve visibility (`Private`), default branch (`main`), `MIT` license, and existing protections/Actions settings.

## 2. In-Repository Links & References Updated

1. [x] [`frontend/src/features/architecture/ArchitecturePage.tsx`](file:///c:/Users/arnav/Dev/Projects/Project%206/vouchwire/frontend/src/features/architecture/ArchitecturePage.tsx#L59): updated to `https://github.com/arnav-jagetiya/vouchwire`.
2. [x] [`docs/foundation/requirements.md`](file:///c:/Users/arnav/Dev/Projects/Project%206/vouchwire/docs/foundation/requirements.md#L6): updated to `https://github.com/arnav-jagetiya/vouchwire.git`.
3. [x] [`docs/quality/evidence-manifest.source.json`](file:///c:/Users/arnav/Dev/Projects/Project%206/vouchwire/docs/quality/evidence-manifest.source.json#L3): `"repository": "arnav-jagetiya/vouchwire"` (historical CI run URLs preserved).
4. [x] [`docs/README.md`](file:///c:/Users/arnav/Dev/Projects/Project%206/vouchwire/docs/README.md#L14): updated checklist index entry.

## 3. Items Explicitly Preserved Across Rename

- **PostgreSQL Schema (`nexora`) & Migrations `V1`–`V9`:** Retained unchanged per [ADR-0008](../architecture/adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md) (Option A).
- **Historical ADRs (`ADR-0001`–`ADR-0007`) & Historical Commits (`a3ae0d2` and prior):** Left accurate as historical records of pre-rebrand milestones.
