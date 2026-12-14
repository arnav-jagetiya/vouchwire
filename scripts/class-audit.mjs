/**
 * class-audit.mjs — Vouchwire stylesheet drift diagnostic.
 * Extracts className tokens from the TypeScript/JavaScript files under
 * frontend/src and reports tokens with no matching selector in
 * tokens.css, global.css, auth.css or operations.css.
 * Read-only; run from the repository root: node scripts/class-audit.mjs
 */
import fs from "node:fs";
import path from "node:path";

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === "node_modules" || e.name === "dist" ? [] : walk(p);
    }
    return /\.(tsx?|jsx?)$/.test(e.name) ? [p] : [];
  });
}

const used = new Map();
for (const f of walk("frontend/src")) {
  const text = fs.readFileSync(f, "utf8");
  const re =
    /className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{\s*"([^"]*)"\s*\}|\{\s*([^}]+?)\s*\})/g;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? "";
    for (const tok of raw.split(/[\s'"`]+/)) {
      const c = tok.replace(/\$\{[^}]*\}/g, "").trim();
      if (
        !c ||
        !/^[a-z][a-z0-9-]*$/.test(c) ||
        c.includes("(") ||
        c.includes("?")
      )
        continue;
      if (!used.has(c)) used.set(c, new Set());
      used.get(c).add(path.relative("frontend/src", f));
    }
  }
}

const css = [
  'frontend/src/styles/global.css',
  'frontend/src/styles/tokens.css',
  'frontend/src/styles/auth.css',
  'frontend/src/styles/shell.css',
  'frontend/src/styles/operations.css',
]
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");
const defined = new Set(
  [...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]),
);

const missing = [...used.keys()].filter((c) => !defined.has(c)).sort();
console.log("USED-IN-SRC:", used.size, " DEFINED-IN-CSS:", defined.size);
console.log("--- USED BUT NOT DEFINED IN src/styles ---");
for (const c of missing)
  console.log(c, "<-", [...used.get(c)].slice(0, 3).join(", "));
