# Solution and review guide

## Scope

The smallest useful proof is an application that can survive redelivery, a worker death and an answer-key change while retaining evidence of its final marks. The local run keeps 150 questions, three shifts, three districts and six centres. Centre H1 through H6 are synthetic. The first candidate pays and the remaining demo applicants qualify for waivers. The first five positions are selected by default. Rank-only selection is an assumption because no post preferences, quotas or department allocation rules were given.

## Architecture

```mermaid
flowchart TD
 UI["React operator console"] --> G["Express gateway"]
 CLI["Seed, hub and scenario client"] --> G
 G --> I["Intake"]
 G --> E["Examination"]
 G --> A["Grading"]
 G --> R["Results"]
 G --> N["Notifications"]
 I --> S["Local provider simulators"]
 N --> S
 I <--> B["Redis Streams"]
 E <--> B
 A <--> B
 R <--> B
 N <--> B
 B --> W["Allocation, PDF, priority PDF, scan, score, delivery"]
 W --> F["S3 objects"]
```

Each API and worker is a separate process built from the same image. Five business schemas and one simulator schema share a PostgreSQL instance. A worker uses its owner's schema. No cross-service table query is needed. Schema search paths provide logical separation. A production installation needs distinct least-privilege database roles. The current Compose account is shared.

## Decisions and assumptions

1. **Atomicity.** Each owner locks one exam row for its mutation. Drizzle runs the inbox insert, state change and outgoing history inserts in one transaction. A crash after publishing and before the sent flag can duplicate events. The inbox suppresses repeated event IDs. Payment references, candidate keys and version checks handle repeated logical commands. The demo trades parallel write throughput for a small, auditable transaction boundary. An S3 write or provider call can outlive rollback. Card jobs overwrite a stable versioned object key. The simulator remembers charges by reference.
2. **Broker.** Redis Streams consumer groups provide independent workers, pending reclamation and a small local footprint. The same Redis instance caches result responses. PostgreSQL retains event payloads. Broker retention, automatic stream trimming, full replay tooling and failover remain operational work.
3. **Allocation.** Within each district preference round, sort by application time then ID. Reserve scribe and accessible seats for outstanding needs, using regular seats first. Every scribe seat is ground-floor. All applicants name the same three districts in different orders. This nested inventory makes the global reserve sufficient for the fixture. Arbitrary partial preference lists or other facility combinations may require matching. Reject shortages before committing. Cancellation fixes unaffected seats and removes the withdrawn hall. Arbitrary post-exam cancellation is outside the demo.
4. **Money.** Amounts use paise. A timeout records UNKNOWN after the simulated external charge. Reconciliation repeats the same provider reference. The logical one-hour callback tests late delivery. A real provider must support stable idempotency keys, status reconciliation and authenticated callbacks. No money changes hands here.
5. **Sheets.** A zero-based upload part has a digest. Completion reassembles JSON in part order. A second hub can use a new batch ID. One roster ID identifies a logical sheet within one run. Conflicting content goes to review. The hub supplies extracted A/B/C/D/blank answers, from which the service creates an SVG for traceability. There is no OCR. Attendance sequence numbers handle out-of-order reports before scoring. Missing attendance is assumed present. An explicit absence or review blocks the key run. This conservative barrier delays unaffected scoring.
6. **Marks.** Store integer quarter marks. A dropped question earns four units even if blank. V2 changes 12, 45 and 78 and drops 120. All shifts currently share the key template. Override `key` on the grading command with 150 strings if required. Recompute all candidates, population standard deviations and the candidate-weighted overall mean. For zero shift deviation use the overall mean. Round at two decimals. Tie breakers are fewer wrong answers, earlier birth date and stable ID. Every row has a sheet path and two version numbers. Candidate changes compare raw per-question points. The UI does not decompose the statistical adjustment.
7. **Publication.** Only a full v2 snapshot reaches the release gate. The test clock advances monotonically. Without a test clock, a 250 ms timer checks due schedules. Scheduling can be late under load. Candidate lookup uses the results schema and a revision-specific cache after the publication check. Card status and QR verification still depend on the examination API. The admin state endpoint intentionally exposes draft data.
8. **Delivery.** A vendor accepting 100 SMS/s can accept 180,000 in 30 minutes. At 2% loss the expectation is 176,400 delivered. Another channel would have to reach at least 723,600 people in that window, about 402/s, before retries and overhead. The demo simulates delivery outcomes immediately. Real silent drops require delivery status, timeouts and provider-side deduplication. Neither extra consumers nor database constraints can guarantee an external delivery without provider cooperation.

## Scenario evidence

‘Checked’ means the scaled assertion ran through the live HTTP path. ‘Partial’ identifies a narrower fixture. See `extended.txt` and `minimum.txt`. Runner PASS messages refer to individual checks, not full production guarantees.

| # | Evidence | Boundary |
|---|---|---|
| 1 | Checked timeout, concurrent callbacks and one-hour replay | One gateway ledger entry. Conflicting provider statuses not modelled |
| 2 | Checked unique seats, ground floor, scribe and reverse-order replay | 500 extra random input sequences in unit suite |
| 3 | Partial cancellation and stable unaffected seats | Move notices emitted. Full delivery timing not asserted |
| 4 | Checked real SIGKILL before commit, pending reclaim and 30 matching PDFs | Native supervisor restarted the process |
| 5 | Partial new photo, urgent job and old QR invalidation | Dedicated queue, no bounded latency proof |
| 6 | Partial 30 concurrent fetches plus separate download test | One candidate, success or pending |
| 7 | Checked broken multipart, resume, repeat completion and second hub | Synthetic JSON manifest |
| 8 | Partial unreadable sheet and operator resolution | Batch scoring waits for all reviews |
| 9 | Checked repeated approval with one provider refund | One objection, no expert portal |
| 10 | Checked key diff, every raw delta, final ranking and normalisation | Shared shift key template |
| 11 | Checked SIGKILL inside the v2 score transaction | Reclaimed and finished |
| 12 | Checked sealed lookup, release and load during suspended grading | Timer precision and multiple candidate accounts untested |
| 13 | Partial forced SMS loss with WhatsApp fallback | No real delayed receipts |
| 14 | Partial revision, simulated shift offset, signed delivery after manual retry | One department, no automatic day-long retry or full correction workflow |
| 15 | Partial reordered attendance and an absence blocking scoring | Only before the key run |
| 16 | Partial invalid data routed to review while valid rows ingest | No binary image decoder or external alert |
| 17 | Partial mixed v1/v2 scoring messages | One dual reader, no simultaneous deployments of separate binaries |
| 18 | Partial initial list regenerated from retained score rows | In-transaction replacement, no independent disaster recovery or corrected revision replay |

## Known failure boundaries

The API accepts a synthetic cohort instead of a full registration form. The operator console bundles a test token. The one candidate token is restricted to C0001 in demo. Do not expose this application publicly. The local design serialises each exam and holds its lock during some external calls. It has no general defence against an operator issuing incompatible commands mid-run. A provider outage can exhaust retries and require manual intervention. Reconstructing from retained rows requires the results database to survive. No fresh Docker engine was available here.

## AI use

Codex generated the implementation, test harness, documentation and captioned local recording. Verification included TypeScript checking, a production Vite build, seeded domain tests, HTTP journeys against native services, process termination, direct PDF digest checks, browser automation and short load runs. The submitter should personally repeat the local run, understand each decision, and update this disclosure with their own changes and verification.
