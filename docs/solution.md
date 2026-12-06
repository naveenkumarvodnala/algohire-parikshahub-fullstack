# ParikshaHub solution

The core supports fee confirmation, accessible seat assignment, PDF issuance, resumable ingestion, and revisioned results. The 5 December assessment clarification calls for a scaled-down local demonstration.

```mermaid
flowchart LR
    Web[React candidate UI] --> API[Candidate API]
    Gateway[Payment simulator] --> Payments[Payment service]
    Hub[Hub runner] --> Exams[Exam service]
    Payments -->|Payment event| Queue[(PostgreSQL jobs)]
    Queue -->|Project eligibility| Exams
    Exams -->|Card and score jobs| Queue
    Queue --> Cards[Cards worker]
    Queue --> Score[Scoring worker]
    Exams --> MinIO[(MinIO)]
    Cards --> MinIO
    Cards --> PG[(PostgreSQL state)]
    Score --> PG
    PG --> API
    MinIO --> API
```

## Requirements and decisions

- **Fees.** An authenticated candidate can obtain one server-generated reference. The demo gateway stores one capture per reference. The callback requires a matching capture and locks the candidate row before inserting payment and its event in a transaction. Duplicate or delayed deliveries return the same payment ID. The first key closes new applications and new intents under the same exam lock used by allocation and key creation. Existing intents remain replayable. Waivers are demo inputs. Refunds or placement for a late payment after the roster freezes, and reconciliation with an external gateway, remain open.
- **Allocation.** The order is preference round, application timestamp, then candidate ID. Each district has explicit seat inventories by centre, shift and capability. Seat features use mask 1 for ground floor and 2 for scribe. General applicants use general inventory. Accessible candidates prefer the least capable compatible seat. Existing assignments remain fixed on reruns. An exam advisory lock serializes allocators and the database independently enforces one allocation per candidate and per physical seat. A greedy pass can leave a candidate pending even when reassignment could accommodate them. The exam team must provision enough compatible seats for the priority policy.
- **Queues.** PostgreSQL serves as the durable queue and transactional store. A worker claims one job with a row lock and acknowledges it in the same transaction as its database effects. A crash releases the lock and rolls back the acknowledgment. Card objects use a stable key and token so a replay overwrites the same object. A card becomes readable only after the card record commits. Rush reissues and photo updates are outside this slice. The services and workers share a database and therefore fall short of the brief's independent database boundary.
- **Uploads.** A session binds expected length and SHA-256. Every acknowledged chunk is stored before its offset advances. A matching chunk replay is safe, and a gap or changed replay is rejected. Completion validates the full digest and the roster, then deduplicates by candidate and canonical content across hubs. A conflicting sheet fails the batch. JSON fixtures stand in for scanned sheets. Partial and orphaned objects need an operational cleanup policy.
- **Scoring.** Accepted sheets and numbered keys are immutable. Each shift has 150 entries. Null key entries are dropped questions and answer arrays allow multiple accepted options. A revision transaction stores per-question mark contributions, raw marks, normalization statistics and merit rank, then marks the revision ready. Population standard deviation covers the entire supplied cohort. A shift with zero standard deviation receives the overall mean. Merit orders by normalized score, wrong answers, earlier DOB, then candidate ID. The key version also identifies the normalization run. The first key freezes roster and sheets, and requires a sheet for every allocated candidate. Attendance exceptions are outside this slice.
- **Publication and privacy.** Each revision has an optional release time checked against the PostgreSQL clock on lookup. Earlier revisions remain readable with their reason, marks and sheet digest. Only published and completed revisions are returned. Candidate bearer tokens are separate from candidate IDs, and only the token hash is stored. Operator endpoints and the simulated gateway are intended for the loopback-only demo. Production role authentication, simulated clock injection, and signed department webhooks remain open.

## Coverage

| Scenario | Automated assertion |
|---|---|
| 1 | Rejected anonymous and wrong-candidate intents, timed-out capture, concurrent and late success deliveries, one payment and eventual allocation eligibility |
| 2 | Twenty candidates, two populated centre shifts, immutable empty inventory, mixed capabilities, concurrent allocation and stable rerun |
| 4 | Eighteen jobs, Linux worker killed after object write, restart, every PDF readable, wrong-candidate download denied, and no new jobs on repeat |
| 7 | Interrupted byte upload, resumable offset, replay and conflict checks, checksum rejection, and cross-hub canonical deduplication |
| 10 | Six sheets across three shifts, three answers changed, one dropped, preserved score and rank history, future revision hidden after commit, and applications and new intents rejected after freeze |
| 3, 5, 6, 8, 9, 11–18 | No complete live scenario coverage. Some underlying mechanics are shared with the core tests. |

The implementation lacks real sheet images and OCR, candidate photos, card replacement, centre cancellation, attendance, review and objection workflows, notifications, department delivery, and final selection. Redis is available in Compose and remains unused. The database is bootstrapped with SQL and lacks an ORM-backed migration history. Scenario 1 simulates an hour-late delivery through replay without waiting an hour. Scenario 4 exercises the worker kill boundary on a small queue.

AI assisted with implementation, test fixtures, and documentation. The verification commands and observed results are recorded in the operations document.
