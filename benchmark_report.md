# Backend performance benchmark

`autocannon` was used to load-test the three read/write paths of the justsearch backend at high concurrency. The goal was to verify that the cache + write-behind architecture holds up under sustained traffic, and to measure the gap between cached and uncached reads.

## Test setup

- **Tool:** `autocannon`
- **Target:** backend running in Docker on the same host
- **Connections:** 100 concurrent
- **Pipelining:** 10
- **Duration:** 15 seconds per run

## 1. Search ingestion — `POST /api/v1/search`

This path enqueues an event into the in-memory write-behind buffer. The handler returns as soon as the push succeeds; the background worker is responsible for flushing to Postgres.

| Metric | Result |
| :--- | :--- |
| **Total requests** | 125,000 |
| **Throughput** | 8,310 req/s |
| **Avg latency** | 121 ms |

**Analysis.** Sustaining ~8.3k req/s on a single-node backend means the request path is essentially "queue + return." No Postgres round-trip is on the critical path. Average latency stays low because the worker batches asynchronously; the per-request cost is bounded by the queue push, not by disk I/O. Compared to the previous run of this report (~7k req/s), this stack has more headroom on the host — Redis and Postgres are not competing for CPU under load.

## 2. Uncached reads — `GET /api/v1/suggest`

This path goes straight to Postgres with a `startsWith` query and **bypasses Redis entirely**. It's the baseline.

| Metric | Result |
| :--- | :--- |
| **Total requests** | 12,000 |
| **Throughput** | 759 req/s |
| **Avg latency** | 1,286 ms |
| **p99 latency** | 2,428 ms |

**Analysis.** Postgres does not handle 100 concurrent `LIKE 'prefix%'` queries well — connection pool contention and per-query work pile up, p99 latency crosses 2.4 seconds, and throughput collapses by an order of magnitude vs. the cached path. This is the exact failure mode the cache layer exists to prevent; if you ever disable the cache or warm a cold cache under load, expect this curve.

## 3. Cached reads — `GET /api/v2/suggest`

This path uses the 3-node Redis cluster via the consistent-hash ring (cache-aside, 60s TTL).

| Metric | Result |
| :--- | :--- |
| **Total requests** | 97,000 |
| **Throughput** | 6,376 req/s |
| **Avg latency** | 156 ms |
| **p99 latency** | 631 ms |

**Analysis.** Cached reads are **~8.4× higher throughput** (6,376 vs 759 req/s) and **~8.2× lower avg latency** (156 ms vs 1,286 ms) than the uncached path. The hash ring spreads load roughly evenly across the three Redis nodes, so no single instance becomes a bottleneck. 97k queries in 15 seconds is well within the design target.

## Summary

| Path | RPS | Avg latency | p99 latency |
| :--- | ---: | ---: | ---: |
| `POST /api/v1/search` (write) | **8,310** | 121 ms | 240 ms |
| `GET /api/v1/suggest` (no cache) | 759 | 1,286 ms | 2,428 ms |
| `GET /api/v2/suggest` (cached) | **6,376** | 156 ms | 631 ms |

- The write path's bottleneck is the in-memory queue, not Postgres. That's the design intent.
- The read path's bottleneck under load is Postgres; caching eliminates that bottleneck almost entirely.
- The cache layer is doing the heavy lifting on reads — uncached reads at this concurrency are not viable for production.

