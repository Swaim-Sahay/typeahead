# justsearch

A high-throughput TypeAhead Search API built on Node.js, React (Vite), PostgreSQL, and a 3-node Redis cluster. The backend is designed to absorb tens of thousands of search events per second while keeping reads in the low-hundreds-of-milliseconds range.

## Features & Architecture

### 1. Consistent Hashing (Distributed Cache)
Instead of a single Redis node, this system routes every cached prefix through a **Consistent Hash Ring** spread across a 3-node Redis cluster (`redis-1`, `redis-2`, `redis-3`).
- A cryptographic MD5 hash distributes prefixes evenly across the ring; **100 virtual replicas per node** smooth out the load and prevent hot-spotting on any single instance.
- A wrapper client routes each `get` / `setEx` to the owning node, resolved by binary search in $O(\log n)$ time over the sorted replica array.
- On the live stack, a `GET /api/v2/cache/debug?prefix=apple` request returns the owning node for the prefix (e.g. `redis-3`), confirming the ring is actively partitioning traffic.

### 2. Write-Behind Batching
The ingestion path is decoupled from disk I/O so the API can sustain 8,000+ writes per second without overloading Postgres.
- Incoming `POST /api/v1/search` requests push onto an **In-Memory Queue** and return in ~120 ms; no Postgres round-trip is on the critical path.
- A **Background Aggregator Worker** drains the queue every 5 seconds (or sooner if it exceeds 1,000 items), aggregates duplicates, and commits the batch in a single `prisma.$transaction`.
- Live benchmark: **125,000 writes in 15 s → 8,310 RPS, 121 ms avg, 240 ms p99** against the running stack.
- *Tradeoff:* the queue is RAM-only. If the backend crashes, up to 5 seconds of search events are lost. Acceptable for trending analytics; not acceptable for anything financial or audit-grade.

### 3. Blended Trending Searches Algorithm
A Hacker News / Reddit style blended rank is used to compute "Trending" terms from the in-memory sorted set that the worker writes to after each flush.
- The score combines a logarithmic popularity boost with a linear time component, so the most common words stay reachable but fresh queries can still surface.
- The result is a smooth exponential decay rather than a hard recency cutoff, and is exposed at `GET /api/v2/trending` (top 10, descending).

### 4. 100k "Defensible" Dataset
Postgres is seeded with the top 100,000 entries from Peter Norvig's English unigram corpus, including exact Google Web frequencies.
- The seed runs automatically in the `setup` service the first time the stack comes up (`npx prisma generate && npx prisma db push && npx prisma db seed`).
- Word counts exceed 2 billion for the most common terms, so the `count` column is `BigInt` end-to-end — both in the schema and in the JSON serialization layer.
- The frontend surfaces this as a clean dark-mode search card with prefix-highlighted suggestions and `k` / `M` formatted counts.

## Running Locally

1. Start the cluster:
```bash
docker compose up --build -d
```
2. The `setup` service generates the Prisma client, pushes the schema, and seeds the 100k dataset. It exits successfully before the backend and frontend start.
3. Access the Frontend at `http://localhost:5173`.
4. Verify the cache distribution at `http://localhost:5000/api/v2/cache/debug?prefix=apple`.
