# ParikshaHub — Algohire Software Engineer assessment

> **Work in progress:** This is an initial scaffold, **not a completed submission**. See `docs/solution.md` for unimplemented scenarios and limitations.

## Stack
React/Vite (planned), Node.js/Express/TypeScript, PostgreSQL, Redis, MinIO, Docker Compose.

## One-command local startup
Requires Docker with Compose:
```bash
docker compose up --build
```
API: http://localhost:3000/health ; MinIO console: http://localhost:9001.

## Local validation
```bash
npm install
npm test
npm run scenario
npm run load
```
The scenario runner currently checks only API health. The load script checks health only and is **not** an assessment-compliant result-lookup load test.

## Architecture
`api` is the query/candidate entrypoint; `payments` handles callbacks; `exams` queues card/sheet work; `cards-worker` and `scoring-worker` consume Redis lists. PostgreSQL holds state and a transactional outbox. These are starter components and require substantial reliability hardening.

## Required work before submission
Implement and verify scenarios 1, 2, 4, 7, 10, deterministic allocation, durable jobs, resumable uploads, versioned re-scoring, simulator failures, scenario runner, property-based invariants, React UI, true result lookup load test, documented API/events and video.

## Documents
- [Solution and gaps](docs/solution.md)
- [Operations](docs/operations.md)
- [Events](docs/events.md)
- [OpenAPI](docs/openapi.yaml)

## Security
Development credentials in Docker Compose are intentionally local/demo only. Never commit real credentials or personal data.
