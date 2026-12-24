# Task execution and storage

```mermaid
flowchart LR
  UI[React dashboard] -->|HTTP| API[Spring Boot API]
  API --> DB[(PostgreSQL)]
  S[Dispatcher in API process] -->|Reserve due IDs| DB
  S -->|Task IDs| Q[RabbitMQ]
  Q --> A[Worker alpha]
  Q --> B[Worker beta]
  A & B -->|Claim and finish| DB
  A & B -->|Heartbeat| R[(Redis)]
  API -->|Active names| R
```

A single Java artifact runs as the combined local app, the API and dispatcher, or a headless worker. [Engine](../src/main/java/dev/taskforge/Engine.java) runs each loop with a 500 ms delay after the last iteration. [Bus](../src/main/java/dev/taskforge/Bus.java) switches between in-process data structures and RabbitMQ plus Redis. [Store](../src/main/java/dev/taskforge/Store.java) owns SQL transactions in both modes.

## Relational model

[The schema](../src/main/resources/schema.sql) initializes an empty database. Times use epoch milliseconds from the application nodes. Keep clocks synchronized.

```mermaid
erDiagram
  TASKS ||--o{ EVENTS : records
  TASKS {
    varchar id PK
    varchar kind
    text payload
    varchar status
    bigint due_at
    bigint published_until
    int attempts
    int max_attempts
    int repeat_seconds
    varchar lease
    bigint lease_until
    varchar worker
    text result
  }
  EVENTS {
    bigint seq PK
    varchar task_id FK
    bigint at_ms
    int attempt
    varchar state
    text detail
  }
  SETTINGS {
    int id PK
    boolean paused
  }
```

- **tasks** holds one mutable row per submitted task, including recurring jobs. Check constraints bound attempts, states and handler names. A running row requires a lease. Indexes support due work, lease recovery and recent creation order.
- **events** stores each transition in the same transaction as the state change. A generated sequence orders events even when timestamps tie. The task history and activity indexes support the two dashboard queries. Deleting a task cascades to its events.
- **settings** stores the global pause flag in a singleton row. The flag survives restarts.

## Delivery and failure semantics

1. Creation persists the task and its first event together. Each scheduler pass checks expired leases, then reserves up to 12 due rows if at most six reservations are outstanding. A conditional update grants a 15-second publication window.
2. After commit, the dispatcher publishes task IDs to `taskforge.ready.v1`. The durable queue holds at most 96 messages with a 15-second TTL. A lost notification, broker outage or crash before claim leaves a due task eligible for republication after the reservation expires.
3. A consumer removes a notification and conditionally updates a due queued or retrying row. A successful claim increments the attempt count and sets a random lease token valid for 20 seconds. Duplicate notifications cannot claim the same running row.
4. Completion requires a matching token, running status and unexpired lease. A late result cannot overwrite a replacement attempt. Cancellation invalidates the token. An already executing computation may finish, but its result is discarded.
5. A failed attempt or expired lease waits 2, 4, 8 or 16 seconds before another attempt. Exhaustion puts the database row in `DEAD`. Dead letters remain searchable in the recent history window and can also be retrieved by ID. A redrive resets the attempt count, removes simulated failures and retains the audit history.
6. A successful recurring job records success and returns to `QUEUED` with a new due time and zero attempts. Runs do not overlap under a valid lease. Each new cycle applies the configured simulated failures again.

This is **at-least-once execution within a finite retry budget**. Delivery can repeat. The built-in tasks are pure computations. External side effects would require idempotency at the destination, a durable run identifier and a longer or renewable lease for long jobs.

## Operational boundaries

Redis holds a sorted set of worker names and heartbeat times. The overview removes scores older than ten seconds. The set expires after 30 seconds without updates. A heartbeat is sent before work, so a blocked worker may disappear before its lease expires. Loss of Redis interrupts heartbeat-dependent work and overview requests. SQL retains jobs.

Pause affects subsequent polls. A claim already in flight can race a pause. The dashboard polls every 2.5 seconds and keeps the latest 500 created jobs in view, including for filters and totals. Older jobs can still run. The activity graph uses one hour of attempt outcomes across all jobs. The SQL event log has no automatic retention policy. For larger installations, add server-side pagination, aggregate activity in SQL and plan archival of completed work.
