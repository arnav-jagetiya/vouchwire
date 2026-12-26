const RECOVERY_STEPS = [
  {
    timestamp: '14:00:00.000Z',
    tone: 'succeeded' as const,
    title: 'Admitted atomically',
    detail:
      'Event evt_invoice_9921 and matching subscriber delivery dlv_01JFM99210 commit together in durable storage before your producer receives 202 Accepted.',
  },
  {
    timestamp: '14:01:00.000Z',
    tone: 'warning' as const,
    title: 'Lease reclaimed',
    detail:
      'Worker A stalls past its 60-second lease. The reaper resets the delivery for a fresh claim while Worker A’s claim_version v1 expires.',
  },
  {
    timestamp: '14:02:00.051Z',
    tone: 'succeeded' as const,
    title: 'Completed and fenced',
    detail:
      'Worker B claims v2 at 14:02:00.000Z and completes HTTP 200 in 51 ms. Worker A’s late response (65,000 ms) is recorded as LATE_SEND and fenced from overwriting the win.',
  },
] as const;

export function RecoveryChronology() {
  return (
    <section id="recovery" className="r06-sec-band" aria-labelledby="recovery-heading">
      <h2 id="recovery-heading" className="r06-sec-h2">
        How fenced recovery prevents stale delivery writes.
      </h2>
      <p className="r06-sec-lede">
        Vouchwire provides at-least-once delivery—downstream consumers should remain idempotent.
        Claim-version fencing prevents stale workers from overwriting newer delivery outcomes in
        Vouchwire’s own ledger.
      </p>

      <ol className="r06-causal-rows">
        {RECOVERY_STEPS.map((step) => (
          <li key={step.timestamp} className="r06-causal-row">
            <span className={`r06-causal-time r06-causal-time--${step.tone} mono`}>
              {step.timestamp}
            </span>
            <strong className="r06-causal-title">{step.title}</strong>
            <p className="r06-causal-copy">{step.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
