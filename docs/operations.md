# Operations — draft
Run locally with `docker compose up --build`. Database and Redis are development-only and use demo credentials. Do not expose these services publicly. To scale a worker: `docker compose up --scale cards-worker=2 -d` (requires queue semantics to be hardened before claiming crash safety). For restart testing: `docker compose kill cards-worker` then `docker compose up -d cards-worker`.

No verified throughput numbers yet. The included load script tests `/health`, **not** the required result lookup path. Run and record real measurements only after the result read model exists.
