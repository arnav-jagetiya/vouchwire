import path from 'node:path';
import type { Plugin } from 'vite';
import { generateEvidenceManifest } from '../scripts/generate-evidence-manifest.mjs';

const VIRTUAL_MODULE_ID = 'virtual:vouchwire-evidence';
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_MODULE_ID}`;

export function vouchwireEvidencePlugin(): Plugin {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const watchTargets = [
    path.join(repoRoot, 'docs/quality/evidence-manifest.source.json'),
    path.join(repoRoot, 'docs/quality/verification.md'),
    path.join(repoRoot, 'docs/architecture/adr/README.md'),
    path.join(repoRoot, 'docs/security/threat-model.md'),
    path.join(repoRoot, '.github/workflows/ci.yml'),
    path.join(repoRoot, 'backend/api/src/main/resources/db/migration'),
  ];

  return {
    name: 'vouchwire-evidence-manifest',
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return undefined;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const manifest = generateEvidenceManifest(repoRoot);
        return `export default ${JSON.stringify(manifest)};`;
      }
      return undefined;
    },
    configureServer(server) {
      for (const target of watchTargets) {
        server.watcher.add(target);
      }
      const reloadIfWatched = (changedFile: string) => {
        const normalized = path.resolve(changedFile);
        if (watchTargets.some((target) => normalized.startsWith(path.resolve(target)))) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
          }
        }
      };
      server.watcher.on('change', reloadIfWatched);
      server.watcher.on('add', reloadIfWatched);
      server.watcher.on('unlink', reloadIfWatched);
    },
  };
}
