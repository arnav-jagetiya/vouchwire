/**
 * class-audit.mjs — Vouchwire stylesheet drift gate.
 * Extracts static className tokens from TypeScript/JSX files under frontend/src
 * and fails if any referenced CSS class lacks a matching selector in frontend/src/styles/.
 * Run from repository root: node scripts/class-audit.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

function walk(dir, extRe) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist' ? [] : walk(full, extRe);
    }
    return extRe.test(entry.name) ? [full] : [];
  });
}

const used = new Map();
for (const file of walk('frontend/src', /\.(tsx?|jsx?)$/)) {
  if (/\.test\./.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const attrRe = /className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{\s*"([^"]*)"\s*\})/g;
  let match;
  while ((match = attrRe.exec(text))) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').replace(/\$\{[^}]*\}/g, ' ');
    for (const token of raw.split(/\s+/)) {
      if (!token || !/^[a-z][a-z0-9_-]*$/.test(token) || token.endsWith('-') || token.endsWith('--')) {
        continue;
      }
      if (!used.has(token)) used.set(token, new Set());
      used.get(token).add(path.relative('frontend/src', file));
    }
  }
}

const cssFiles = walk('frontend/src/styles', /\.css$/);
const css = cssFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const defined = new Set([...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]));
const externalAllowed = new Set(['react-aria-ModalOverlay']);

const missing = [...used.keys()]
  .filter((cls) => !defined.has(cls) && !externalAllowed.has(cls))
  .sort();

console.log(
  `class-audit: ${used.size} classes used, ${defined.size} defined across ${cssFiles.length} stylesheets, ${missing.length} missing.`
);
if (missing.length > 0) {
  for (const cls of missing) {
    console.error(`  MISSING .${cls} <- ${[...used.get(cls)].slice(0, 3).join(', ')}`);
  }
  process.exit(1);
}
