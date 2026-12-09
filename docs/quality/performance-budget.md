# Contextual performance budgets

These are Batch 1 planning targets from Engineering Playbook v1.1.0 module 08, calibrated for a responsive operational UI on a representative laptop and throttled mobile profile. **They are not measured results.**

| Surface | Starting target | Verification boundary |
| --- | --- | --- |
| LCP | ≤2.5 s on the agreed browser profile | Record browser/device/network, warm/cold state, tool, sample count, and limitation |
| INP | ≤200 ms for navigation/theme/menu interactions | Inspect real interactions; do not infer from unit tests |
| CLS | ≤0.1 | Reserve async status space and use font swap/fallback metrics |
| Initial JavaScript | Aim ≤200 KB compressed | Inspect actual Vite production output and compression method |
| Critical CSS | Aim ≤50 KB compressed | Inspect actual production CSS output |
| Simple indexed API read (future) | Contextual p95 ≤200 ms | Only after real endpoint/workload exists; no Batch 1 latency claim |
| Typical API read (future) | Contextual p95 ≤300 ms | Record dataset, concurrency, payload, p50/p95/p99/max |
| Normal API write (future) | Contextual p95 ≤500 ms | Includes authoritative DB behavior; exclude no costs silently |

## Measurement report requirements

Every reported result must include hardware/OS, local vs. remote, runtime versions, cold/warm state, dataset volume and payload, concurrency/request mix, tool, iterations, p50/p95/p99/max where applicable, and limitations. A single localhost request, production bundle size, or Lighthouse run does not establish production load behavior.

Batch 1 records bundle/build observations and any browser measurements actually executed. No load test, production benchmark, or multi-replica conclusion is implied.
