# ParikshaHub

A local recruitment examination sandbox. One application pays a simulated ₹500. The other 29 receive fee waivers. Follow C0001 from intake to a published result, then kill a worker and verify every stored PDF.

**Deployment** — Not deployed, per the revised brief. **[82-second captioned walkthrough](docs/walkthrough.mp4)** · [Design and scenario matrix](docs/solution.md) · [Operations and measurements](docs/operations.md) · [OpenAPI](docs/openapi.yaml) · [Event contracts](docs/events.md).

## Run on a development machine

Use Docker Desktop with Linux containers or Docker Engine with Compose v2. Run from the directory containing compose.yaml. The initial build needs internet access for images and npm packages.

```sh
docker compose up --build -d
```

Open [localhost:5173](http://localhost:5173) after `docker compose logs -f seed` prints `Journey complete demo`. The seed process exits normally. A second start preserves volumes and skips a completed demo. If opened during startup, reload once the gateway is healthy.

Choose **New examination** for preset data or **Application** to enter fictional details, then confirm the simulated payment, tick the worker kill option, then start allocation. Wait for 30 cards. Upload sheets, score, revise, publish and open the candidate record. A new exam is independent of the seeded demo. The UI is an operator console with a candidate preview. It polls every 1.8 seconds.

**Demo access** — The console uses `board-demo` automatically. The restricted token `candidate-demo` permits only GET requests for `/api/results/demo/me` and `/api/exam/demo/card`. Use `Authorization: Bearer candidate-demo`. The two values are public test fixtures. The operator can read all synthetic records and trigger worker termination. Keep the port on loopback. Never put real applicant data here.

## Review commands

```sh
docker compose run --rm tests
docker compose run --rm tools minimum 42
docker compose run --rm tools all 73
docker compose run --rm tools 4 42
docker compose run --rm tools load
docker compose run --rm tools downloads
docker compose up -d --scale cards=3
docker compose logs -f cards exam
```

Use any scenario number 1–18 in place of 4. Each run creates an isolated exam and follows the shared journey. The number selects extra faults along that path. The optional second number seeds the roster and responses. Run IDs and event IDs remain unique. Default size is 30. For a larger trial use `docker compose run --rm -e SIZE=60 tools minimum 42`. Run fault tests individually because they deliberately terminate a process. The worker's restart policy brings it back. To stop and resume manually use `docker compose stop cards` and `docker compose start cards`. To check read isolation use `docker compose stop grading score`, run `tools load` through Compose with the existing gateway running, then `docker compose start grading score`.

To stop the stack while keeping exam data use `docker compose down`. Only for a deliberate full reset, `docker compose down -v` deletes all local exam, broker and object volumes.

## What was verified

The build, unit tests, two seeded journeys, PDF checks, browser controls and local load drivers ran on native Node, PostgreSQL, Redis and S3-compatible storage. Docker was unavailable in the authoring environment. The Compose launch, image pulls and MinIO interoperability still need a clean-machine check. [Required run](docs/minimum.txt) · [Extended run](docs/extended.txt) · [Raw result samples](docs/benchmark.jsonl) · [PDF samples](docs/downloads.jsonl).

## Source map

- `src/domain.ts` contains pure allocation, scoring and ranking functions.
- `src/operations.ts` handles commands and events by owner. `src/server.ts` runs one HTTP or worker role per process.
- `src/bus.ts` and `src/001.sql` implement schema setup, persistence, outbox and consumer groups. `src/files.ts` handles S3 and PDF generation.
- `src/run.ts` is the hub simulator, fault runner and load generator. `src/test.ts` covers the domain rules. `web/src` contains the React console.

For development with Node 24, run `npm ci`, `npm test` and `npm run build`. Node runs the TypeScript directly. The build type-checks the entire project and bundles the console.
