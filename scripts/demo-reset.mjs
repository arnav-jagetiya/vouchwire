import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const envFile = process.argv[2] ?? '.env.demo';
if (!fs.existsSync(envFile)) {
  throw new Error(
    `Demo env file '${envFile}' not found. Copy .env.demo.example to ${envFile} and populate explicit demo credentials.`,
  );
}

const envMap = {};
for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const idx = line.indexOf('=');
  if (idx > 0) {
    envMap[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
}

if (envMap.VOUCHWIRE_DEMO_ENABLED !== 'true') {
  throw new Error(`Refusing demo reset: VOUCHWIRE_DEMO_ENABLED must be 'true' in ${envFile}.`);
}
if (!envMap.DEMO_POSTGRES_DB || !envMap.DEMO_POSTGRES_DB.endsWith('_demo')) {
  throw new Error("Refusing demo reset: DEMO_POSTGRES_DB must end with '_demo'.");
}
if (!envMap.DEMO_USER_PASSWORD || envMap.DEMO_USER_PASSWORD.length < 12) {
  throw new Error(
    'Refusing demo reset: DEMO_USER_PASSWORD must be explicitly configured (min 12 characters).',
  );
}

console.log(`Resetting isolated demo receiver and database '${envMap.DEMO_POSTGRES_DB}'...`);
try {
  execFileSync(
    'docker',
    [
      'compose',
      '-f',
      'compose.demo.yaml',
      '--env-file',
      envFile,
      'exec',
      '-T',
      'demo-receiver',
      'node',
      '-e',
      "fetch('http://127.0.0.1:8080/__reset',{method:'POST'}).catch(()=>{})",
    ],
    { stdio: 'inherit' },
  );
} catch {
  // Mock receiver may not be started yet during cold rebuilds.
}

execFileSync(
  'docker',
  [
    'compose',
    '-f',
    'compose.demo.yaml',
    '--env-file',
    envFile,
    'run',
    '--rm',
    '-e',
    'DEMO_RESET=true',
    '-e',
    'vouchwire.demo.reset=true',
    'demo-seeder',
  ],
  { stdio: 'inherit' },
);
console.log('Vouchwire isolated demo environment reset complete.');
