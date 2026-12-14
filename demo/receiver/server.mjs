import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const CERT_DIR = process.env.DEMO_CERT_DIR ?? '/certs';
const CERT_PATH = path.join(CERT_DIR, 'receiver-cert.pem');
const KEY_PATH = path.join(CERT_DIR, 'receiver-key.pem');
const HTTPS_PORT = Number(process.env.DEMO_RECEIVER_HTTPS_PORT ?? '443');
const HEALTH_PORT = Number(process.env.DEMO_RECEIVER_HEALTH_PORT ?? '8080');
const TIMEOUT_DELAY_MS = Number(process.env.DEMO_TIMEOUT_DELAY_MS ?? '30000');

function ensureEphemeralCertificate() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const openSslExt = `
[req]
distinguished_name = dn
x509_extensions = v3_ext
prompt = no

[dn]
CN = receiver.vouchwire.test
O = Vouchwire Demo Environment

[v3_ext]
subjectAltName = DNS:receiver.vouchwire.test
basicConstraints = critical, CA:TRUE
keyUsage = critical, digitalSignature, keyEncipherment, keyCertSign
extendedKeyUsage = serverAuth
`;
  const confPath = path.join(CERT_DIR, 'openssl-demo.cnf');
  fs.writeFileSync(confPath, openSslExt.trimStart(), 'utf8');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-days',
      '7',
      '-nodes',
      '-keyout',
      KEY_PATH,
      '-out',
      CERT_PATH,
      '-config',
      confPath,
    ],
    { stdio: 'inherit' },
  );
  fs.chmodSync(CERT_PATH, 0o644);
  fs.chmodSync(KEY_PATH, 0o600);
}

ensureEphemeralCertificate();

const capturedEvents = [];
const flakyAttemptsByWebhookId = new Map();
let flakyFallbackCount = 0;

function recordEvent(req, bodyBuf, statusReturned) {
  const sigHeader = req.headers['webhook-signature'];
  const entry = {
    path: req.url,
    webhookId: req.headers['webhook-id'] ?? null,
    webhookTimestamp: req.headers['webhook-timestamp'] ?? null,
    signatureCount:
      typeof sigHeader === 'string' && sigHeader.trim().length > 0
        ? sigHeader.trim().split(/\s+/).length
        : 0,
    eventType: req.headers['x-vouchwire-event-type'] ?? null,
    contentType: req.headers['content-type'] ?? null,
    bodyBytes: bodyBuf.length,
    bodySha256: crypto.createHash('sha256').update(bodyBuf).digest('hex'),
    statusReturned,
    receivedAt: new Date().toISOString(),
  };
  capturedEvents.unshift(entry);
  if (capturedEvents.length > 50) {
    capturedEvents.length = 50;
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

const httpsServer = https.createServer(
  {
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CERT_PATH),
  },
  (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && urlPath === '/__events') {
      sendJson(res, 200, { count: capturedEvents.length, events: capturedEvents });
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);

      if (req.method === 'POST' && urlPath === '/__reset') {
        capturedEvents.length = 0;
        flakyAttemptsByWebhookId.clear();
        flakyFallbackCount = 0;
        sendJson(res, 200, { reset: true });
        return;
      }

      if (req.method === 'POST' && urlPath === '/hooks/ok') {
        recordEvent(req, bodyBuf, 200);
        sendJson(res, 200, { status: 'accepted', scenario: 'ok' });
        return;
      }

      if (req.method === 'POST' && urlPath === '/hooks/flaky') {
        const key = String(req.headers['webhook-id'] ?? '');
        let attempt;
        if (key) {
          attempt = (flakyAttemptsByWebhookId.get(key) ?? 0) + 1;
          flakyAttemptsByWebhookId.set(key, attempt);
        } else {
          flakyFallbackCount += 1;
          attempt = ((flakyFallbackCount - 1) % 3) + 1;
        }
        if (attempt === 1) {
          recordEvent(req, bodyBuf, 503);
          sendJson(res, 503, { status: 'upstream_busy', attempt }, { 'Retry-After': '1' });
        } else if (attempt === 2) {
          recordEvent(req, bodyBuf, 429);
          sendJson(res, 429, { status: 'rate_limited', attempt }, { 'Retry-After': '1' });
        } else {
          recordEvent(req, bodyBuf, 200);
          sendJson(res, 200, { status: 'recovered', attempt });
        }
        return;
      }

      if (req.method === 'POST' && urlPath === '/hooks/gone') {
        recordEvent(req, bodyBuf, 410);
        sendJson(res, 410, { status: 'gone', reason: 'Endpoint permanently retired' });
        return;
      }

      if (req.method === 'POST' && urlPath === '/hooks/timeout') {
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            recordEvent(req, bodyBuf, 200);
            sendJson(res, 200, { status: 'late_after_timeout' });
          }
        }, TIMEOUT_DELAY_MS);
        req.on('close', () => clearTimeout(timer));
        return;
      }

      recordEvent(req, bodyBuf, 404);
      sendJson(res, 404, { status: 'not_found', path: urlPath });
    });
  },
);

const healthServer = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    sendJson(res, 200, { status: 'UP', receiverHost: 'receiver.vouchwire.test' });
    return;
  }
  if (req.method === 'POST' && req.url === '/__reset') {
    capturedEvents.length = 0;
    flakyAttemptsByWebhookId.clear();
    flakyFallbackCount = 0;
    sendJson(res, 200, { reset: true });
    return;
  }
  sendJson(res, 404, { status: 'not_found' });
});

httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
  console.log(`Vouchwire demo HTTPS receiver listening on port ${HTTPS_PORT} (receiver.vouchwire.test)`);
});

healthServer.listen(HEALTH_PORT, '127.0.0.1', () => {
  console.log(`Vouchwire demo receiver health probe listening on 127.0.0.1:${HEALTH_PORT}/healthz`);
});
