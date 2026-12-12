# Class-audit evidence — remediation 88799b5

## Why the audit was performed

During the frontend styling remediation, the login and registration screens rendered
unstyled in production. The cause was a class-name divergence: `AuthPage.tsx` rendered
`nex-*` classes while `auth.css` defined `.auth-*` / `.session-*` selectors, and no
stylesheet defined the `nex-*` names the components actually used.

To quantify the problem instead of inspecting screens by eye, `scripts/class-audit.mjs`
was written. It walks every `.ts`/`.tsx`/`.js`/`.jsx` file under `frontend/src`, extracts
the tokens used in `className` attributes, and compares them with the selectors defined
in `tokens.css`, `global.css` and `auth.css`.

## What the snapshots represent

- `class-audit-before.txt` — output against the pre-remediation working tree.
  175 class tokens used, 153 defined, **45 missing**. Each missing token is listed with
  up to three source files that use it. This is the evidence of the divergence.
- `class-audit-after.txt` — the same audit after the CSS/component reconciliation.
  175 used, 174 defined. The remaining rows are explained below.

These files are historical evidence only. They are not build inputs and are not read by
the application or by CI.

## Qualifications and false positives (after-audit)

The after-audit overstates the remaining gaps:

- `nex-badge` and `nex-badge--on` **are** styled in `global.css`; that snapshot predates
  the final stylesheet edit.
- `layer-` and `principle-` are not classes. They are the literal prefixes of template
  strings such as `` `layer-${...}` `` and `` `principle-${tone}` ``, which the audit's
  tokenizer cannot expand.
- `icon-button` has no standalone rule, but the element that uses it is styled through
  `.menu-button` in `global.css`.
- `page`, `page-architecture`, `page-inspector`, `page-not-found` and `page-overview`
  are layout hooks with no rules today. The pages are styled through their inner
  elements; these rows are not a proven defect.

## Relationship to commit 88799b5

Both snapshots were produced while fixing the styling defects that shipped in commit
`88799b5` — `fix: close NEXORA accessibility and frontend styling remediation`. They
document the before/after state of that work and should be read together with it.

## Regenerating

From the repository root:

```bash
node scripts/class-audit.mjs
```

The script is read-only and prints the same USED / DEFINED / missing report to stdout.
