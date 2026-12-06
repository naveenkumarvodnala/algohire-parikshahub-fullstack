# Local operations

See [the README](../README.md) for startup, scenario runs and worker scaling. The Docker setup runs a local PostgreSQL database, MinIO, three Express services, two independently scalable workers, and the React preview server. PostgreSQL and the object bucket have named volumes. The MinIO default is a digest-pinned community image mirror because the scaffold's upstream image cannot be pulled. `MINIO_IMAGE` can point to another compatible MinIO image. All exposed ports bind to loopback.

## Jobs and release

- `docker compose logs -f cards-worker scoring-worker exams` shows worker errors and the crash simulator's restart. Query `jobs` for age, attempt count, terminal failures and the last error. A production deployment should alert on terminal jobs, rising oldest queued age, and database or object-store failures.
- Restarting a worker releases its outstanding database transaction. Retried uploads use the stored byte offset. Retries after an object write reuse the same content key. Keep the schema and MinIO data together when backing up the demo.
- Score work owns a transaction for one complete exam revision. A large round can use substantial PostgreSQL CPU and temporary storage. At higher scale, partition scoring by revision and cohort, then publish through a separate all-partitions barrier. Keep lookup capacity independent of scoring capacity.
- PDF work can scale across card worker replicas. At larger scale, serve eligible published PDFs from a private object origin with short-lived signed URLs. Track object-store latency, upload throughput, and candidate download errors.
- Result lookup currently reads PostgreSQL for authorization and revisions. The next scale test should use a representative distribution of candidate IDs and progressively increase concurrency on a fixed database size. Redis is provisioned for future caching. Release gating depends on the database clock.
- PostgreSQL, MinIO and the API are single instances in this setup. A capacity or hosting cost estimate requires a target environment, redundancy requirements, a representative dataset and measured traffic. The local walkthrough requires no paid infrastructure.

## Verification

`docker compose up --build -d --wait` succeeded with all nine services running. TypeScript and Vite built on Windows and in the Docker image. `LIVE_TESTS=1 npm test` passed all six tests against the built stack, including all five required scenarios at seed 42. The standalone runner passed all five again at seed 73. The card container's Docker restart count rose from zero to two across those runs, one restart per crash scenario. The runtime npm audit reported zero vulnerabilities in the installed npm dependency graph.

The first clean image build timed out at the npm registry. A temporary bind mount let the live suite run while the build was diagnosed. The standard build succeeded after limiting parallel npm fetches and warming the dependency cache.

A browser smoke check on the Compose UI passed application registration, authenticated seat lookup, and receipt of an admit-card PDF download. The OpenAPI file parsed as YAML with 20 paths.

The following load tests ran from the API container against authenticated result lookups on the same machine. Each run used a single published candidate with two visible revisions. Throughput is successful lookups per second.

| Requests | Concurrency | Elapsed | Throughput | p50 | p95 | p99 | Errors |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 25 | 3.84 s | 260.1/s | 84.5 ms | 157.0 ms | 302.5 ms | 0 |
| 4,000 | 100 | 7.28 s | 549.5/s | 176.1 ms | 266.7 ms | 386.0 ms | 0 |

Increasing concurrency from 25 to 100 more than doubled throughput while p95 latency rose about 70%. This run used a small dataset with one hot candidate. The component-level bottleneck and result-day capacity remain unmeasured.
