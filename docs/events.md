# Event contracts

Redis stream `q:<target>` holds a field `data` containing JSON. Each target uses consumer group `workers` and an independent random consumer name. The envelope contains UUID `id`, exam correlation ID `run`, `source` role, `type`, integer `version`, optional incoming UUID `parent` and object `body`. The HTTP trace lists local sequence, destination, event ID, type, version and sent flag. Full envelopes remain in the producer history table.

| Producer | Type | Target | Body |
|---|---|---|---|
| sim | callback | intake | id, at in logical milliseconds |
| intake | Roster | exam | list of waived people, n including payer |
| intake | Eligible | exam | id, name, dob, time, prefs, ground, scribe |
| exam | Assign | allocation | empty object |
| allocation or exam | Expected | grading | list of id, dob and shift |
| allocation | Render | cards | id, v |
| exam | Render | urgent | id, v |
| grading | Ingest | scan | id, answers as 150 characters, dash for blank |
| grading | Mark | score | v1 carries id and v (key version). Envelope v2 also includes sheet.candidate, retaining id |
| score | Scored | results | v, rows with id, dob, shift, raw, wrong, changes, image, keyVersion, normalisationVersion, normalised and rank |
| exam or results | Notice | notify | id, reason unique to movement or result revision |
| notify | Deliver | delivery | id, reason |
| results | Department | notify | revision, reason, selected ID array |
| notify | SendList | delivery | revision |

All envelopes except the additional Mark shape are v1. The body field `v` is a domain version. Initial and final keys use 1 and 2. A card revision increments independently per candidate.

## Recovery

The producer polls committed history every 60 ms in batches up to 100. It retries unsent rows after publish errors. Consumers take one item at a time and acknowledge after SQL commit. Pending work idle for 2.5 seconds is reclaimable. A duplicate waits on the unique inbox event ID. Failures use 200, 400, 800 and 1600 ms backoff plus idle reclamation. The fifth failure copies the original payload and error to `q:<target>:dead`. A fresh event ID for a replay requires checking the business key first. No automatic dead-letter replay is provided.

The gateway's crash command places a one-use Redis marker for 180 seconds. The matching worker consumes it and issues SIGKILL against itself. The worker does not need access to the Docker socket.

## Department verification

POST to `/api/sim/{run}/department` with `payload` and `signature`. The sender uses Node crypto HMAC-SHA256 on UTF-8 `JSON.stringify(payload)` and encodes the digest in lowercase hex. The receiver reserialises the received payload in the original key order and checks the digest before storing by revision. The demo uses a public fixture key. A real receiver should use provisioned keys, authenticated transport, constant-time verification and a defined canonical byte representation. An offline simulator returns accepted=false. Its pending entry survives until the operator posts `/api/notify/{run}/retry` after restoring the endpoint.
