# Events and queues

PostgreSQL is the local durable queue. Version 1 domain events are recorded in `outbox` inside the transaction that changes state. The payment event also enters the `payment-confirmed` queue in that transaction. Other outbox records are audit history.

| Event | Producer | Payload beyond version 1 | Consumer |
|---|---|---|---|
| payment.confirmed | Payments | candidateId, reference | Exam service via payment-confirmed job |
| allocation.completed | Exams | exam, count | Audit |
| sheets.accepted | Exams | exam, uploadId, count | Audit |
| key.created | Exams | exam, keyVersion | Audit. The same transaction queues score work. |
| card.ready | Card worker | candidateId | Audit |
| results.scored | Scoring worker | exam, keyVersion | Audit |

| Queue | Job ID | Payload | Consumer |
|---|---|---|---|
| payment-confirmed | payment:<candidateId> | version, candidateId, reference | Exams |
| card | card:<candidateId> | candidateId, token | Card worker |
| score | score:<exam>:<version> | exam, version | Scoring worker |

Jobs are ordered by descending priority then availability and ID. Workers use `FOR UPDATE SKIP LOCKED` and commit acknowledgment with domain writes. Caught failures roll back work to a savepoint and retry after 1, 2, 4 and 8 seconds. The fifth failure is recorded as `failed` with its last error. A hard worker exit releases the job when PostgreSQL closes the connection. No automatic redrive or signed department integration is implemented.
