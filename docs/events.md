# Event catalogue — draft
| Event | Producer | Consumer | Payload | Status |
|---|---|---|---|---|
| payment.confirmed | payments | future outbox relay | candidateId, reference | Stored in outbox; relay not implemented |

Card and scoring queues currently use Redis lists and are not durable acknowledged event processing. Define versioned schemas, retry/backoff and dead-letter queues before assessment submission.
