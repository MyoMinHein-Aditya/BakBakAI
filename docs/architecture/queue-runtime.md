# BakBak.ai — Phase 1 Queue & Worker Runtime

> **Scope:** Phase 1 Queue & Worker Foundation (`src/infrastructure/cache/redis.ts`, `src/infrastructure/queue/queues.ts`, `src/workers/health.ts`, `src/workers/index.ts`)
> **Runtime Target:** Node.js `>=22.0.0` external worker process (outside Vercel Serverless)

---

## 1. Runtime Separation Boundary

- **Vercel Serverless (`src/app/api/**`)** is **producer-only**: API handlers enqueue lightweight job references using `getQueue()` from `src/infrastructure/queue/queues.ts`. They must never instantiate BullMQ `Worker` instances.
- **External Worker Service (`src/workers/index.ts`)** owns BullMQ `Worker` execution, bounded concurrency, and graceful `SIGTERM`/`SIGINT` draining.
- **Lazy Initialization:** Neither `src/infrastructure/cache/redis.ts` nor `src/infrastructure/queue/queues.ts` opens Redis sockets or validates unrelated environment secrets at module import time, so `next build` and unit tests remain safe when `REDIS_URL` is absent.

---

## 2. Redis Connection Management (`src/infrastructure/cache/redis.ts`)

| Export                                 | Purpose                                                                                                                                                                                                                  |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createRedisConnection(options?)`      | Factory creating a tracked `ioredis` client with `maxRetriesPerRequest: null`, `enableReadyCheck: false`, `lazyConnect: true`, capped `retryStrategy`, and an attached `error` listener so outages do not crash Node.js. |
| `getRedisConnection()`                 | Returns the process-wide shared `ioredis` singleton for lightweight commands (`PING`, rate-limit checks).                                                                                                                |
| `pingRedis(client?, timeoutMs = 2000)` | Non-throwing health check returning `{ ok, latencyMs?, error? }` with a bounded timeout.                                                                                                                                 |
| `closeRedisConnections()`              | Gracefully quits (or disconnects if unready) all tracked `ioredis` connections during shutdown.                                                                                                                          |

---

## 3. BullMQ Queue Registry (`src/infrastructure/queue/queues.ts`)

### 3.1 Registered Queues & Defaults

Key prefix: `bakbak:{NODE_ENV}:bull` (via `getQueuePrefix()`).

| Queue Name              | Role                                              | Default `attempts` | Backoff                |
| :---------------------- | :------------------------------------------------ | :----------------: | :--------------------- |
| `campaign-dispatch`     | Expand active campaigns into `CallJob`s           |         3          | Exponential (`2000ms`) |
| `call-execution`        | Pre-dial compliance + outbound call initiation    |         3          | Exponential (`2000ms`) |
| `webhook-processing`    | Monotonic call-state updates from `WebhookEvent`s |         5          | Exponential (`1000ms`) |
| `transcript-processing` | Audio/transcript fetch & Sarvam AI processing     |         3          | Exponential (`2000ms`) |
| `rsvp-processing`       | RSVP classification & persistence                 |         3          | Exponential (`2000ms`) |
| `export-processing`     | Campaign/RSVP export compilation                  |         2          | Exponential (`2000ms`) |
| `dead-letter`           | Passive DLQ for exhausted/poison jobs (no worker) |         1          | None                   |

### 3.2 Deterministic ID & Idempotency Helpers

- `buildJobId(...parts)`: Joins non-empty parts with `-` and normalizes `:` and whitespace to `_` (BullMQ forbids `:` in custom `jobId` values).
- `buildIdempotencyKey(...parts)`: Produces `bakbak:{part1}:{part2}...` for PostgreSQL/provider deduplication (e.g., `bakbak:{callJobId}:{attemptNo}`).
- `getQueuesHealth()`: Checks `pingRedis()` first; if Redis is unavailable, returns `{ ok: false, redisOk: false, ... }` gracefully without throwing.
- `closeQueues()`: Closes all instantiated `Queue` instances and the dedicated queue Redis connection.

---

## 4. Worker Bootstrap & Health Server (`src/workers/index.ts`, `src/workers/health.ts`)

### 4.1 Bounded Concurrency Defaults

| Queue                   | Default Concurrency |
| :---------------------- | :-----------------: |
| `campaign-dispatch`     |          2          |
| `call-execution`        |          5          |
| `webhook-processing`    |         10          |
| `transcript-processing` |          3          |
| `rsvp-processing`       |          5          |
| `export-processing`     |          2          |

`dead-letter` has no automatic consumer worker.

### 4.2 Health & Readiness Endpoints (`port 4000`)

Configured via `WORKER_HEALTH_PORT` (or `PORT`, defaulting to `4000`):

- `GET /health` — Liveness probe. Returns `200 OK` while running, `503 Service Unavailable` (`status: "draining"`) during shutdown.
- `GET /ready` — Readiness probe. Returns `200 OK` only when workers are initialized, not draining, and `pingRedis()` succeeds; otherwise `503 Service Unavailable`.

### 4.3 Graceful Shutdown (`SIGTERM` / `SIGINT`)

1. Marks health server as draining (`/health` and `/ready` return `503`).
2. Calls `worker.close()` on all 6 BullMQ workers (bounded by a `25s` timeout).
3. Calls `closeQueues()` and `closeRedisConnections()`.
4. Closes the HTTP health server.

---

## 5. Required Runtime Environment Variables

- `REDIS_URL` (required at runtime when connecting to Redis / starting workers)
- `NODE_ENV` (`development` | `test` | `production`, defaults to `development` for queue prefixing)
- `WORKER_HEALTH_PORT` (optional, defaults to `4000`)

---

## 6. Live Redis Runtime Notes

Verified against live Redis (`redis://localhost:6379`) via `tests/queue-live.test.ts`:

- `createRedisConnection()` (`maxRetriesPerRequest: null`, `enableReadyCheck: false`, `lazyConnect: true`) is compatible with both BullMQ `Queue` and `Worker` instances.
- Custom `jobId` deduplication via `buildJobId(...)` prevents duplicate enqueues while a job is waiting.
- Exponential backoff retries execute as configured on transient worker errors.
- `worker.close()` drains in-flight jobs before resolving, and `ioredis` `quit()` returns `"OK"` while the socket's `"end"` event/status transition completes asynchronously right after.
