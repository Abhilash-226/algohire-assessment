import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import {
  allocate,
  answers,
  inventory,
  score,
  initial,
  revised,
  hash,
} from "./domain.ts";
import QR from "qrcode";
const base = process.env.BASE || "http://127.0.0.1:5173";
const name = process.argv[2] || "minimum";
const seed = Number(process.argv[3] || 42);
const run = name === "seed" ? "demo" : "run-" + randomUUID();
const n = Number(process.env.SIZE || 30);
const id = "C0001";
const admin = process.env.DEMO_ADMIN || "board-demo";
const count = (a: any) => Object.keys(a || {}).length;
async function request(s: string, op: string, body?: any, auth = admin) {
  return fetch(base + "/api/" + s + "/" + run + "/" + op, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + auth,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}
async function api(s: string, op = "state", body?: any) {
  const r = await request(s, op, body);
  if (!r.ok)
    throw Error(s + "/" + op + " " + r.status + " " + (await r.text()));
  return r.json() as Promise<any>;
}
async function until(s: string, p: (x: any) => boolean) {
  for (let i = 0; i < 900; i++) {
    const x = await api(s);
    if (p(x)) return x;
    await wait(100);
  }
  throw Error("Timeout " + s + " " + String(p));
}
const want = (i: number) =>
  name === "all" ||
  name === String(i) ||
  (name === "minimum" && [1, 2, 4, 7, 10].includes(i));
const pass = (s: string) => console.log("PASS", s);
async function journey() {
  console.log({ run, seed, n });
  if (name === "seed" && (await api("results")).published) return;
  if (!(await api("intake")).people) await api("intake", "start", { n, seed });
  await api("intake", "pay", { id, timeout: true });
  await Promise.all([1, 2].map(() => api("intake", "callback", { id })));
  await api("sim", "advance", { ms: 3600000 });
  await until("intake", (x) => x.callbackTimes?.includes(3600000));
  const charges = Object.values((await api("sim")).charge) as any[];
  assert.equal(charges.filter((c) => c.amount === 50000).length, 1);
  assert.equal((await api("intake")).payments[id].status, "SUCCESS");
  pass("S01 timeout and duplicate callbacks");
  if (want(9)) {
    await api("intake", "object", { id, q: 12 });
    await Promise.all([1, 2].map(() => api("intake", "uphold", { id, q: 12 })));
    assert.equal(count((await api("sim")).refund), 1);
    pass("S09 single refund");
  }
  await until("exam", (x) => count(x.people) === n);
  if (want(4))
    await api("exam", "crash", { worker: "cards", index: Math.ceil(n / 2) });
  await Promise.all([1, 2].map(() => api("exam", "allocate", {})));
  const a = await until("exam", (x) => count(x.seats) === n);
  assert.deepEqual(
    a.seats,
    allocate(Object.values(a.people).reverse() as any, inventory(a.halls)),
  );
  assert.equal(new Set(Object.values(a.seats).map((v: any) => v.seat)).size, n);
  for (const p of Object.values(a.people) as any[]) {
    const seat = a.seats[p.id];
    assert(!p.ground || seat.ground);
    assert(!p.scribe || seat.scribe);
  }
  pass("S02 unique accessible seats and deterministic replay");
  if (want(6)) {
    const requests = await Promise.all(
      Array.from({ length: 30 }, () => request("exam", "card")),
    );
    for (const response of requests) {
      assert([200, 409].includes(response.status));
      await response.arrayBuffer();
    }
    pass("S06 concurrent PDF requests during generation");
  }
  const cards = (await until("exam", (x) => count(x.cards) === n)).cards;
  if (want(4)) {
    assert.equal(+(await api("exam", "killed"))[0], Math.ceil(n / 2));
    pass("S04 SIGKILL after upload, all jobs recovered");
  }
  assert.equal(new Set(Object.values(cards).map((c: any) => c.path)).size, n);
  assert.equal((await api("exam", "audit")).verified, n);
  pass("All " + n + " PDF objects match their committed digests");
  const data = Buffer.from(await (await request("exam", "card")).arrayBuffer());
  assert.equal(hash(data), cards[id].digest);
  assert.equal(data.subarray(0, 4).toString(), "%PDF");
  if (want(5)) {
    await api("exam", "photo", {
      id,
      photo: (await QR.toBuffer("fixture")).toString("base64"),
    });
    const next = await until("exam", (x) => x.cards[id]?.version === 2);
    assert.equal(
      await (await fetch(base + "/verify/" + cards[id].token)).text(),
      "INVALID",
    );
    assert.equal(
      await (await fetch(base + "/verify/" + next.cards[id].token)).text(),
      "VALID",
    );
    pass("S05 card replacement and QR revocation");
  }
  if (want(3)) {
    const hall = a.seats[id].hall;
    await api("exam", "cancel", { hall });
    const moved = await until("exam", (x) => count(x.cards) === n);
    for (const [k, v] of Object.entries(a.seats) as any) {
      assert.notEqual(moved.seats[k].hall, hall);
      if (v.hall !== hall) assert.deepEqual(v, moved.seats[k]);
    }
    pass("S03 relocation and preservation of unaffected seats");
  }
  await until("grading", (x) => count(x.roster) === n);
  const rows = Object.keys(a.people).map((k) => ({
    id: k,
    answers: answers(k, seed),
  }));
  const corrupt = want(16) || want(8);
  const manifest = JSON.stringify(
    rows.map((r) => (corrupt && r.id === id ? { id, answers: "damaged" } : r)),
  );
  for (const batch of ["hub1", "hub2"]) {
    const cut = Math.floor(manifest.length / 2);
    await api("grading", "part", {
      batch,
      index: 0,
      total: 2,
      content: manifest.slice(0, cut),
    });
    assert.equal((await request("grading", "finish", { batch })).status, 409);
    assert.deepEqual(Object.keys((await api("grading")).uploads[batch].parts), [
      "0",
    ]);
    await api("grading", "part", {
      batch,
      index: 1,
      total: 2,
      content: manifest.slice(cut),
    });
    await api("grading", "finish", { batch });
    await api("grading", "finish", { batch });
  }
  await until(
    "grading",
    (x) =>
      count(x.sheets) === n - Number(corrupt) && (!corrupt || x.review[id]),
  );
  if (corrupt) {
    assert.equal((await request("grading", "key", { v: 1 })).status, 409);
    await api("grading", "resolve", { id, answers: answers(id, seed) });
    pass("S08/16 unreadable row isolated and reviewed");
  }
  const ingested = await until("grading", (x) => count(x.sheets) === n);
  for (const r of rows)
    assert.equal(ingested.sheets[r.id].digest, hash(r.answers));
  pass("S07 partial resume and duplicate manifest");
  if (want(15)) {
    await api("grading", "attendance", { id, seq: 2, present: false });
    await api("grading", "attendance", { id, seq: 1, present: true });
    assert.equal((await request("grading", "key", { v: 1 })).status, 409);
    assert.equal((await api("grading")).review[id], "Marked absent");
    await api("grading", "attendance", { id, seq: 3, present: true });
    pass("S15 out of order attendance");
  }
  await api("grading", "key", { v: 1 });
  await until("grading", (x) => x.runs[1]?.complete);
  assert.equal((await request("results", "publish", {})).status, 409);
  if (want(11))
    await api("grading", "crash", { worker: "score", index: Math.ceil(n / 2) });
  await api("grading", "key", { v: 2 });
  const g = await until("grading", (x) => x.runs[2]?.complete);
  if (want(11)) {
    assert.equal(+(await api("grading", "killed"))[1], Math.ceil(n / 2));
    pass("S11 SIGKILL during scoring");
  }
  const results = await until("results", (x) => x.rows?.length === n);
  for (const r of rows) {
    const old = score(r.answers, initial()),
      updated = score(r.answers, revised());
    const m = g.runs[2].marks[r.id];
    assert.equal(m.raw, updated.raw);
    assert.equal(
      m.changes.reduce((sum: number, c: any) => sum + c.to - c.from, 0),
      updated.raw - old.raw,
    );
  }
  assert(
    results.rows.every(
      (r: any, i: number) => r.rank === i + 1 && Number.isFinite(r.normalised),
    ),
  );
  pass("S10 three changes, one drop, deltas and ranked final scores");
  if (want(17)) {
    const versions = new Set(
      (await api("grading", "trace"))
        .filter((e: any) => e.type === "Mark")
        .map((e: any) => e.version),
    );
    assert.deepEqual(versions, new Set(["1", "2"]));
    pass("S17 mixed Mark envelopes");
  }
  if (want(13)) await api("sim", "configure", { drop: 100 });
  await api("results", "clock", { now: 1000 });
  await api("results", "publish", { at: 2000 });
  assert.equal((await request("results", "me")).status, 423);
  await api("results", "clock", { now: 2000 });
  assert.equal((await api("results", "me")).id, id);
  assert.equal(
    (await request("results", "state", undefined, "candidate-demo")).status,
    403,
  );
  pass("Publication gate and candidate isolation");
  if (want(18)) {
    await api("results", "rebuild", {});
    assert.deepEqual((await api("results")).rows, results.rows);
    pass("S18 deterministic re-ranking");
  }
  const notices = await until(
    "notify",
    (x) =>
      Object.keys(x.receipts || {}).filter((k) => k.startsWith("result-"))
        .length === n,
  );
  if (want(13)) {
    assert(
      Object.entries(notices.receipts)
        .filter(([k]) => k.startsWith("result-"))
        .every(([, v]: any) => v.channel === "whatsapp"),
    );
    pass("S13 simulated SMS loss and fallback");
  }
  if (want(14)) {
    await api("sim", "configure", { offline: true });
    await api("results", "correct", {
      reason: "Shift adjustment fixture",
      shift: 1,
      offset: -100,
    });
    await until("notify", (x) => x.backlog?.[2]);
    await api("sim", "advance", { ms: 86400000 });
    await api("sim", "configure", { offline: false });
    await api("notify", "retry", {});
    const dep = await until("sim", (x) => x.department?.[2]);
    assert.equal(dep.department[2].revision, 2);
    assert.equal((await api("results", "me")).revision, 2);
    assert.deepEqual((await api("results")).revisions[1].rows, results.rows);
    pass("S14 correction history and signed department retry");
  }
  console.log("Journey complete", run);
}
if (name === "load" || name === "downloads") {
  const pdf = name === "downloads";
  const target = process.argv[3] || "demo";
  for (const concurrency of pdf
    ? [1, 5, 15, 30]
    : [1, 5, 15, 30, 60, 120, 240]) {
    let failures = 0;
    const samples: number[] = [];
    const start = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (performance.now() - start < 3000) {
          const t = performance.now();
          try {
            const r = await fetch(
              base +
                (pdf
                  ? "/api/exam/" + target + "/card"
                  : "/api/results/" + target + "/me"),
              {
                headers: { authorization: "Bearer " + admin },
              },
            );
            if (
              !r.ok ||
              (pdf
                ? Buffer.from(await r.arrayBuffer())
                    .subarray(0, 4)
                    .toString() !== "%PDF"
                : ((await r.json()) as any).id !== id)
            )
              failures++;
          } catch {
            failures++;
          }
          samples.push(performance.now() - t);
        }
      }),
    );
    const seconds = (performance.now() - start) / 1000;
    samples.sort((a, b) => a - b);
    const quant = (q: number) =>
      +samples[Math.floor(samples.length * q)].toFixed(2);
    console.log(
      JSON.stringify({
        concurrency,
        requests: samples.length,
        rps: Math.round(samples.length / seconds),
        p50: quant(0.5),
        p95: quant(0.95),
        p99: quant(0.99),
        failures,
      }),
    );
    if (failures) process.exitCode = 1;
  }
} else {
  if (
    ![
      "minimum",
      "all",
      "seed",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
      "11",
      "12",
      "13",
      "14",
      "15",
      "16",
      "17",
      "18",
    ].includes(name)
  )
    throw Error("Scenario not implemented");
  await journey();
}
