export interface DocSection {
  id: string;
  heading: string;
  paragraphs: string[];
  codeTitle?: string;
  codeLanguage?: string;
  code?: string;
}

export interface DocGuide {
  slug: string;
  title: string;
  summary: string;
  category: string;
  sections: DocSection[];
}

export const DOC_GUIDES: DocGuide[] = [
  {
    slug: 'overview',
    title: 'Architecture & Delivery Lifecycle',
    summary:
      'How Vouchwire separates ingestion, transactional PostgreSQL fanout, leased worker claims, and signed HTTPS dispatch.',
    category: 'Foundations',
    sections: [
      {
        id: 'modular-monolith',
        heading: 'API + Independent Delivery Worker',
        paragraphs: [
          'Vouchwire runs as a Java 21 Spring Boot modular monolith paired with an independently executable delivery-worker process over a shared PostgreSQL 17 transactional boundary governed by forward-only Flyway migrations (V1–V13).',
          'Events accepted by the API are persisted alongside their initial delivery records inside one database transaction before returning 202 Accepted. Delivery is explicitly at-least-once—never exactly-once.',
        ],
      },
      {
        id: 'disabled-app-and-rbac',
        heading: 'Workspace RBAC & Application Lifecycle Gating',
        paragraphs: [
          'Workspace access is enforced per request against workspace_member with three roles: OWNER (full tenant, API key, and member control), MAINTAINER (application, endpoint, subscription, and delivery recovery control), and VIEWER (read-only visibility).',
          'Disabling an application rejects new event ingestion (APPLICATION_DISABLED), Test Ping, new worker claims, retry, and replay while letting already-claimed IN_FLIGHT deliveries finish and preserving pending rows until re-enabled.',
        ],
      },
      {
        id: 'fenced-claims',
        heading: 'Fenced Leases & Append-Only Attempt History',
        paragraphs: [
          'Workers claim due deliveries with FOR UPDATE SKIP LOCKED while atomically advancing claim_version and assigning lease_expires_at.',
          'If a slow receiver exceeds the lease window, the lease reaper marks an ABANDONED attempt and clears the lease. When the delayed worker finishes, fenced finalisation detects the version mismatch and records an immutable LATE_SEND without mutating delivery outcome.',
        ],
      },
    ],
  },
  {
    slug: 'ingestion',
    title: 'Event Ingestion & Idempotency',
    summary:
      'Submitting events with Idempotency-Key deduplication, SHA-256 request fingerprinting, Content-Type preservation, and bounded rate limits.',
    category: 'API Contract',
    sections: [
      {
        id: 'ingest-request',
        heading: 'Publishing Events via API Key & Wildcard Subscriptions',
        paragraphs: [
          'Authenticate machine producers with an OWNER-issued workspace API key (`vwk_live_...`, stored only as a SHA-256 hash) via Authorization: Bearer, specify X-Vouchwire-Event-Type, and provide an application-unique Idempotency-Key.',
          'Payloads up to 256 KB (262,144 bytes) are persisted with their validated Content-Type header (application/json by default) and fanned out to every active endpoint subscribed to the matching eventType or the wildcard `*` subscription (V13).',
        ],
        codeTitle: 'Publish webhook event',
        codeLanguage: 'bash',
        code: `curl -X POST https://vouchwire.example/api/v1/events \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer vwk_live_..." \\
  -H "X-Vouchwire-Event-Type: invoice.paid" \\
  -H "Idempotency-Key: evt_order_01JXYZ" \\
  -d '{ "invoiceId": "in_9042", "amountMinor": 4900 }'`,
      },
      {
        id: 'idempotency-conflicts',
        heading: 'Conflict Detection',
        paragraphs: [
          'Repeating an identical request with the same Idempotency-Key returns the originally persisted event identifier (`200 OK` duplicate).',
          'Reusing an Idempotency-Key with a different payload or eventType fails with `409 Conflict` (`IDEMPOTENCY_CONFLICT`).',
        ],
      },
    ],
  },
  {
    slug: 'signing',
    title: 'Standard Webhooks Signing & Rotation',
    summary:
      'Verifying webhook-id, webhook-timestamp, and multi-secret v1 HMAC-SHA256 signatures in consumer services.',
    category: 'Security',
    sections: [
      {
        id: 'signature-format',
        heading: 'Canonical Signed Payload & Multi-Version Secret Encryption',
        paragraphs: [
          'Each delivery attempt signs `<webhook-id>.<webhook-timestamp>.<raw-body-bytes>` with HMAC-SHA256 using every active (non-retired) endpoint signing secret. Endpoint secrets are encrypted at rest with AES-256-GCM using `EncryptionKeyRing` (V12), separating `encryption_key_version` from the per-endpoint `key_version` rotation sequence.',
          'During zero-downtime key rotation, Vouchwire sends space-separated `v1,<base64>` signatures so receivers accept either the primary or secondary secret until the older secret is retired.',
        ],
        codeTitle: 'Verify signature in Node.js',
        codeLanguage: 'javascript',
        code: `import crypto from 'node:crypto';

export function verifyVouchwire(headers, rawBody, whsecSecret) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  const sigHeader = headers['webhook-signature'];
  const key = Buffer.from(whsecSecret.replace(/^whsec_/, ''), 'base64');
  const expected = crypto
    .createHmac('sha256', key)
    .update(\`\${id}.\${ts}.\`)
    .update(rawBody)
    .digest('base64');

  return sigHeader.split(' ').some((entry) => {
    const [ver, sig] = entry.split(',');
    return ver === 'v1' && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  });
}`,
      },
    ],
  },
  {
    slug: 'ssrf-and-egress',
    title: 'SSRF Defense, IANA Policy & DNS Pinning',
    summary:
      'Two-stage positive IANA allocation checks, bounded non-blocking NIO DNS resolution, IP socket pinning, and strict redirect blocking.',
    category: 'Security',
    sections: [
      {
        id: 'iana-eligibility',
        heading: 'Positive IANA Allocation Checks',
        paragraphs: [
          'Vouchwire never relies on a naive private-IP denylist. Both API registration/editing/ping and delivery-worker dispatch verify every resolved A/AAAA address against bundled IANA IPv4 and IPv6 allocation snapshots plus special-purpose exclusions.',
          'Loopback (`127.0.0.0/8`, `::1`), RFC 1918 private blocks, link-local metadata (`169.254.169.254`), ULA (`fc00::/7`), transition prefixes, and unallocated ranges are blocked before opening any socket.',
        ],
      },
      {
        id: 'dns-pinning',
        heading: 'Connection-Time Pinning & Disablement',
        paragraphs: [
          'The Netty DNS resolver cancels pending queries on timeout without leaking threads and passes validated IPs directly to Apache HttpClient 5 while preserving the original HTTPS hostname for TLS 1.3/1.2 SNI and certificate validation.',
          'HTTP redirects (`3xx`) are rejected and connections are never pooled across attempts. Confirmed SSRF violations immediately disable the endpoint with reason `SECURITY` and record a `SYSTEM` audit event.',
        ],
      },
    ],
  },
  {
    slug: 'reliability-and-replay',
    title: 'Retry Policy, HTTP 410 & Replay Lineage',
    summary:
      'Understanding exponential retry horizons, single-child replay chains (D0 -> D1 -> D2), and bounded batch recovery.',
    category: 'Operations',
    sections: [
      {
        id: 'retry-and-410',
        heading: 'Retry Horizon & HTTP 410 Semantics',
        paragraphs: [
          'All non-410 4xx, 5xx, timeout, and network errors retry with bounded exponential backoff + jitter until `max_attempts` or the event `retry_horizon_at` expires.',
          'HTTP `410 Gone` immediately terminalises the delivery as `ENDPOINT_DISABLED_HTTP_410` and transitions the endpoint to `DISABLED` to stop wasted retries on decommissioned receivers.',
        ],
      },
      {
        id: 'replay-lineage',
        heading: 'Single-Child Replay Lineage & Reactivation',
        paragraphs: [
          'Replaying a `FAILED` delivery inside its original event retry horizon creates at most one child delivery (`replayed_from_delivery_id`), preventing concurrent double-replay amplification.',
          'Endpoints disabled for `SECURITY` undergo full SSRF and DNS revalidation inside Vouchwire before reactivation is allowed.',
        ],
      },
    ],
  },
];
