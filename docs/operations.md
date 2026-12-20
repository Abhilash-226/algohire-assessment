# Local operations and scale

## Reproduce

Use the README launch command. Inspect `docker compose ps -a` and `docker compose logs gateway seed`. Expect a zero exit code from seed. Use `docker compose run --rm tools all 73` for the integrated suite. The load driver is Node fetch with fixed concurrency and no think time. Each stage starts requests for three seconds and then waits for outstanding work. Times are milliseconds. Failed HTTP status, wrong response identity, invalid PDF header or network errors count as failures.

The local measurements below used Linux x64 on a shared AMD EPYC 9V45 host, about 9.7 GiB visible memory, Node 24.24, PostgreSQL 19 native binary, Redis 7.4.2 and S3rver. The client ran on the same host. The Docker target uses PostgreSQL 17, persistent Redis and MinIO. These are short native measurements. Docker throughput is unknown.

### Published result lookup

Both the grading API and scoring worker were suspended with SIGSTOP throughout this run and resumed afterward. The single C0001 result came from the corrected 30-person run in `scenarios.txt`. For a comparable container experiment stop grading and score after seeding, then run `docker compose run --rm tools load`. To target a particular run, append its ID.

| Clients | Requests/s | p50 | p95 | p99 | Failures |
|---:|---:|---:|---:|---:|---:|
|1|209|2.25|15.14|28.69|0|
|5|647|3.51|27.92|67.27|0|
|15|885|9.91|43.61|146.70|0|
|30|1139|17.38|56.23|256.49|0|
|60|1318|32.51|100.11|391.72|0|
|120|1327|82.72|134.10|501.48|0|
|240|1525|128.06|333.08|676.82|0|

21,527 completed lookups. The throughput gain from 60 to 120 clients was under 1% while median latency more than doubled. By 240 clients p95 exceeded 300 ms. This is a latency warning. The test did not establish a hard saturation ceiling. All calls check one cached identity after reading the results aggregate. Different candidates and cold data will behave differently. Raw measurements are in `benchmark.jsonl`.

### Admit card release

`docker compose run --rm tools downloads` fetches a completed PDF through the gateway, which verifies its digest after object retrieval. Raw data is in `downloads.jsonl`.

| Clients | Requests/s | p50 | p95 | p99 | Failures |
|---:|---:|---:|---:|---:|---:|
|1|63|12.30|37.36|88.65|0|
|5|337|10.48|36.65|55.64|0|
|15|450|21.34|77.64|316.79|0|
|30|572|32.14|129.52|384.91|0|

This measures repeated access to the same local object. It excludes internet bandwidth and PDF generation. The separate scenario tests concurrent fetches during generation.

## Growth plan

- 900,000 cards over 48 hours average 5.21 downloads/s. 2 million result lookups over one hour average 556/s. Test skewed release bursts separately. Use private object delivery with short-lived authorised URLs, immutable version keys and an online revocation check. Never cache private documents globally by URL alone.
- The first write bottleneck is the per-exam lock and repeated JSON serialisation. Split candidates, seats, payment intents and score records into indexed rows with unique business keys. Reserve inventory in a transaction. Move object calls outside the locked region with conditional completion on the expected version. For reads, replace whole-run snapshots with per-candidate rows behind a single version gate.
- Measure service rate per worker. For backlog B, arrival rate A and total processing rate R, estimated drain seconds are B/(R−A) only when R exceeds A. Increase scan, card and scoring replicas independently after partitioning writes. Keep urgent capacity separate. Bound prefetch and vendor traffic. Partition computation by shift and aggregate only after reconciling expected sheet IDs. Reconcile ambiguous money by original provider reference.
- Watch oldest unsent history record, pending/idle stream entries, dead letters, outstanding reviews, duplicate payment references, unfilled seats, snapshot completeness, clock skew, publication lag and latency percentiles. Alert on any dead letter or integrity mismatch. For inspection run `docker compose exec redis redis-cli XPENDING q:cards workers` or `docker compose exec redis redis-cli XLEN q:score:dead`. Trace a run through the console, correlate service logs, fix the underlying fault and inspect committed state before replaying anything.
- For production, isolate database credentials, add backups and restore drills, implement real login, partition cache and durable jobs, add independent QR projections, provision redundant brokers and measure provider delivery capacity. Do not make the operator sandbox internet-facing.

## Cost assumptions

No paid resources were provisioned. Local incremental hosting cost is ₹0 excluding existing hardware and electricity. For a rough planning example only, assume three compute instances at ₹3,000 each, managed database ₹8,000, broker/cache ₹4,000, storage and backup ₹2,000 and monitoring ₹2,000 per month. That totals ₹25,000/month before burst capacity, egress, taxes and messaging. These are illustrative inputs, not vendor quotes. Add provider unit rates multiplied by actual attempts by channel and validate capacity before budgeting a live examination.
