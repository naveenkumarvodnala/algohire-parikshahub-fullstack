# ParikshaHub

A local, scaled-down recruitment examination platform for the Algohire assessment. Use synthetic candidate data.

## Run

With Docker and Compose installed, run from this directory:

```sh
docker compose up --build -d --wait
```

- Candidate UI at http://localhost:5173
- Candidate API on port 3000, payment simulator on 3001, exam operations on 3002
- MinIO console at http://localhost:9001 with the local demo credentials in Compose
- Create an application in the UI and save the `PH-…` application reference and private access key. The portal accepts both the displayed reference and the original candidate UUID. API clients use the candidate UUID and bearer token.
- Choose **Try Sample Examination** to run the full workflow for a fee-waived candidate in a fresh exam. Results appear after the workers finish. Automated scenario 1 exercises payment separately.
- Use **Apply for Exam** or **My Application** to open a candidate form. **Demo Operator** separates exam preparation, sheet processing, and result release. Repeat an interrupted upload with the same examination ID, candidate reference, and answers to resume from the server-confirmed offset.
- The operator screen is a local demo without production role authentication. The key endpoint confirms acceptance and schedules release after scoring. Verify publication through candidate status because there is no operator endpoint for live scoring or publication status.

The SQL bootstrap runs only on an empty PostgreSQL volume. To keep an older volume, stop the older stack and start under a new Compose project name with `docker compose -p parikshahub-v2 up --build -d --wait`.

## Walkthrough

### Recorded demo video

[Watch the ParikshaHub walkthrough on Loom](https://www.loom.com/share/f04b8d17062642d9a526192154ef5ddd)

The video demonstrates the local frontend, examination centre allocation, admit-card generation, answer-sheet processing, results workflow, Postman API requests, and automated tests.

### One-click reviewer demo

Open the candidate portal and choose **Try Sample Examination**. Follow the progress as the app registers a synthetic candidate, assigns a seat, generates an admit-card PDF, uploads answers and publishes results. The completed dashboard shows the assigned centre, shift and seat, a PDF download, and the result with marks, normalized score and rank. The demo uses a fee waiver. Run scenario 1 separately to see the ₹500 payment timeout and callback checks.

### Manual candidate and operator walkthrough

1. **Apply.** Choose **Apply for Examination**. Use synthetic personal details, a fresh examination ID such as `manual-demo-01`, North as the first district preference, and **Apply fee waiver (demo)**. Save the application reference and private access key.
2. **Allocate a seat.** Open **Demo Operator** and enter the same examination ID. Under **Prepare Examination**, choose **Configure Centres**, select North and shift 1, set capacity for the candidate's accessibility requirements, and select **Save centre**. Choose **Allocate Seats**, then select **Allocate seats**.
3. **Generate and download the admit card.** Open **Generate Cards**, select **Queue admit cards**, and use **Refresh card progress** until the card is ready. Open **My Application**, enter both credentials, and select **Check status**. Confirm the centre, shift and seat, then select **Download Admit Card**. Results remain unpublished at this point.
4. **Upload the answers.** Return to **Demo Operator**, enter the same examination ID, and open **Process Answer Sheets → Upload Answer Sheets**. Enter the application reference and synthetic answers such as `ABCD`, then select **Upload Answer Sheets**. If interrupted, reuse the exact examination ID, reference and answers to resume.
5. **Score and release.** Open **Publish Answer Key**. Enter revision `1`, key `ABCD`, and a reason such as `Initial demo result`. Select **Submit key and start scoring**. The request schedules automatic publication after scoring.
6. **Check the result.** Under **Publish Results**, select **Open candidate status** and use both credentials to check the result. If it is pending, check again after scoring finishes. Open **View Detailed Marks** for question-level marks and the revision reason.
7. **Try a correction.** Submit revision `2` for the same exam with key `BC-A` and a reason. This changes three answers and drops question 3. Check candidate status again after scoring, then expand **Earlier revisions** to inspect the first result.

## Verify

```sh
docker compose exec -e LIVE_TESTS=1 api npm test
docker compose exec api npm run scenario -- all 42
docker compose exec api npm run scenario -- all 73
docker compose exec api npm run scenario -- 4 42
docker compose exec api npm run load
docker compose up -d --scale cards-worker=2 --scale scoring-worker=2
```

The runner supports `1`, `2`, `4`, `7`, `10` and `all`. Each invocation creates isolated demo data. A seed controls the allocation fixture while each run uses a fresh namespace. Scenario 4 sends SIGKILL to a demo worker in flight. Compose restarts it. The load command creates published sample results and then measures authenticated result lookups.

With Node installed locally, `npm ci`, `npm run build`, `npm run build:web`, and `npm test` run the builds and allocation invariant checks. Set `LIVE_TESTS=1` in the process environment to run the live tests against a running stack.

Payment intent creation requires the candidate access token as `Authorization: Bearer <token>`. The simulator callback and exam operations are local demo endpoints. The first answer-key revision closes applications and new payment intents for that exam.

## Documents

- [Solution and coverage](docs/solution.md)
- [Operations and observed measurements](docs/operations.md)
- [Events and queues](docs/events.md)
- [OpenAPI](docs/openapi.yaml)

Algohire's follow-up removed the public deployment requirement and asked for a local walkthrough. There is no public deployment; the recorded local walkthrough is linked above.
