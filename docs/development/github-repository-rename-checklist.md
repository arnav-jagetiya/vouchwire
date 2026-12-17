# GitHub Repository Rename Checklist (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`)

> [!IMPORTANT]
> **Deferred Post-Batch-C Action:** Product Owner has approved renaming `arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire` **only after** Batch C is committed, pushed with explicit authorization, and green on hosted GitHub Actions CI. Do not rename earlier.

## 1. GitHub Repository & Remotes (External Hosting Operations)

1. Confirm Batch C commit is pushed and all GitHub Actions CI jobs pass cleanly.
2. Rename repository in GitHub Settings -> General (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`).
3. Confirm GitHub redirect behavior from old `nexora` URL to `vouchwire` for temporary clone continuity.
4. Update local Git remotes on developer workstations:
   ```bash
   git remote set-url origin https://github.com/arnav-jagetiya/vouchwire.git
   git remote -v
   ```
5. Update GitHub branch protection rules, Actions secrets/variables (`DOCKER_*`, deployment tokens if any), and badges if added.

## 2. In-Repository Links & References to Update Alongside Rename

Only public repository URLs intentionally preserved until the actual GitHub rename need a single follow-up commit when the slug flips:

1. [`frontend/src/features/architecture/ArchitecturePage.tsx`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/frontend/src/features/architecture/ArchitecturePage.tsx#L60):
   - `href="https://github.com/arnav-jagetiya/nexora"` -> `https://github.com/arnav-jagetiya/vouchwire`
2. [`docs/foundation/requirements.md`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/docs/foundation/requirements.md#L6):
   - Repository URL field -> `https://github.com/arnav-jagetiya/vouchwire.git`
3. [`docs/quality/evidence-manifest.source.json`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/docs/quality/evidence-manifest.source.json#L3) & [`frontend/src/features/evidence/EvidencePage.test.tsx`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/frontend/src/features/evidence/EvidencePage.test.tsx#L40):
   - `"repository": "arnav-jagetiya/nexora"` -> `"arnav-jagetiya/vouchwire"` (review whether `hosted-ci-run-11` action run URL updates or records the historical slug/redirect explicitly)
4. [`docs/README.md`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/docs/README.md#L14) & root clone documentation (`README.md`, `CHANGELOG.md` historical note if desired):
   - Update checklist note / clone command examples (`git clone .../vouchwire.git`) once the GitHub slug exists.

## 3. Items Explicitly Preserved Across Rename

- **PostgreSQL Schema (`nexora`) & Migrations `V1`–`V9`:** Retained unchanged per [ADR-0008](../architecture/adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md) (Option A).
- **Historical ADRs (`ADR-0001`–`ADR-0007`) & Historical Commits (`a3ae0d2` and prior):** Left accurate as historical records of pre-rebrand milestones.
