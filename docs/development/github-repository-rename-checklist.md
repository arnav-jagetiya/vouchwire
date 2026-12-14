# GitHub Repository Rename Checklist (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`)

> [!IMPORTANT]
> **Deferred Manual / Authorized Action:** Per B3 governance boundaries, the live GitHub repository slug and Git remotes remain `arnav-jagetiya/nexora` until explicit Product Owner authorization is granted to execute the rename and push.

## 1. GitHub Repository & Remotes (External Hosting Operations)

1. Rename repository in GitHub Settings -> General (`arnav-jagetiya/nexora` -> `arnav-jagetiya/vouchwire`).
2. Confirm GitHub redirect behavior from old `nexora` URL to `vouchwire` for temporary clone continuity.
3. Update local Git remotes on developer workstations:
   ```bash
   git remote set-url origin https://github.com/arnav-jagetiya/vouchwire.git
   git remote -v
   ```
4. Update GitHub branch protection rules, Actions secrets/variables (`DOCKER_*`, deployment tokens if any), and badges if added.

## 2. In-Repository Links & References to Update Alongside Rename

Only public repository URLs intentionally preserved until the actual GitHub rename need a single follow-up commit when the slug flips:

1. [`frontend/src/features/architecture/ArchitecturePage.tsx`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/frontend/src/features/architecture/ArchitecturePage.tsx#L60):
   - `href="https://github.com/arnav-jagetiya/nexora"` -> `https://github.com/arnav-jagetiya/vouchwire`
2. [`docs/foundation/requirements.md`](file:///c:/Users/arnav/Dev/Projects/Project%206/nexora/docs/foundation/requirements.md):
   - Repository URL field -> `https://github.com/arnav-jagetiya/vouchwire.git`
3. Root project directory & clone documentation (`README.md`, `CHANGELOG.md` historical note if desired):
   - Replace clone command examples (`git clone .../vouchwire.git`) once the GitHub slug exists.

## 3. Items Explicitly Preserved Across Rename

- **PostgreSQL Schema (`nexora`) & Migrations `V1`–`V9`:** Retained unchanged per [ADR-0008](../architecture/adr/ADR-0008-vouchwire-rebrand-and-isolated-demo.md) (Option A).
- **Historical ADRs (`ADR-0001`–`ADR-0007`) & Historical Commits (`a3ae0d2` and prior):** Left accurate as historical records of pre-rebrand milestones.
