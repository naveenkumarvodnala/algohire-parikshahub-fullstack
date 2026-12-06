# ParikshaHub — initial engineering decisions

## Scope and honesty
This repository is a **starter scaffold**, not a complete assessment solution. The minimum scenarios (1, 2, 4, 7, 10) are NOT implemented or verified. No production-readiness claims.

## Derived priorities
1. Idempotent payment confirmation under duplicate callbacks.
2. Deterministic, capacity-safe, accessible seat allocation.
3. Durable card-generation jobs with restart recovery.
4. Resumable, deduplicated answer-sheet ingestion.
5. Versioned keys, repeatable re-scoring and result audit trail.

## Initial decisions
- PostgreSQL stores transactional state and a transactional outbox.
- Redis lists are used as a *temporary* queue scaffold. They do not yet provide safe acknowledgment, lease/reclaim, DLQ or exactly-once effects; replace with BullMQ or a broker with explicit acknowledgments.
- MinIO is present for object storage but not yet wired to the card/sheet workflows.
- Payment callback is a demo endpoint; concurrency/idempotency must be strengthened and tested.

## Known gaps
No React UI yet; no full scenario runner; no real scoring, allocation, object uploads, resumable transfers, publication gate, access controls, notification simulators, or load test of result lookups. Do not present the health-check load script as a result-day load test.
