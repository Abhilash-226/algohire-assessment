import { randomUUID, createHmac } from "node:crypto";
import {
  allocate,
  centres,
  inventory,
  people,
  score,
  rank,
  hash,
  check,
  initial,
  revised,
} from "./domain.ts";
import { get, put, pdf } from "./files.ts";
import { owner, role, url, redis, type Emit, type Data } from "./bus.ts";
const values = (x: Data): Data[] => Object.values(x || {});
const count = (x: Data) => values(x).length;
async function vendor(run: string, op: string, b: Data) {
  const res = await fetch(url("sim") + "/" + run + "/" + op, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(4000),
  });
  check(res.ok, "Vendor failure");
  return res.json() as Promise<Data>;
}
async function crash(run: string, index: number) {
  const key = "crash:" + run + ":" + role;
  if ((await redis.get(key)) === String(index) && (await redis.del(key))) {
    await redis.set("killed:" + run + ":" + role, index);
    console.error("Fault injected: SIGKILL", role, run, index);
    process.kill(process.pid, "SIGKILL");
  }
}
function signature(payload: Data) {
  return createHmac("sha256", process.env.DEPARTMENT_KEY || "demo-signing-key")
    .update(JSON.stringify(payload))
    .digest("hex");
}
export async function command(
  run: string,
  s: Data,
  emit: Emit,
  op: string,
  b: Data,
): Promise<any> {
  const id = b.id;
  switch (owner + "." + op) {
    case "sim.charge":
    case "sim.refund": {
      const ledger = (s[op] ??= {});
      ledger[b.reference] ??= {
        reference: b.reference,
        amount: b.amount,
        status: "SUCCESS",
        txn: randomUUID(),
      };
      return ledger[b.reference];
    }
    case "sim.send": {
      const log = (s.messages ??= {});
      if (log[b.ref]) return log[b.ref];
      if (b.channel === "sms") {
        const limit = "sms:" + Math.floor(Date.now() / 1000);
        const n = await redis.incr(limit);
        await redis.expire(limit, 3);
        if (n > 100) throw Error("Rate limited");
      }
      return (log[b.ref] = {
        delivered:
          b.channel !== "sms" ||
          parseInt(hash(b.ref).slice(0, 6), 16) % 100 >= (s.drop ?? 2),
        channel: b.channel,
      });
    }
    case "sim.configure":
      Object.assign(s, {
        drop: b.drop ?? s.drop,
        offline: b.offline ?? s.offline,
      });
      return;
    case "sim.department": {
      check(
        b.signature === signature(b.payload),
        "Invalid department signature",
      );
      if (s.offline) return { accepted: false };
      const inbox = (s.department ??= {});
      inbox[b.payload.revision] ??= b.payload;
      return { accepted: true };
    }
    case "sim.advance": {
      s.clock = (s.clock || 0) + b.ms;
      if (s.clock >= 3600000 && s.charge?.["fee:C0001"] && !s.callbackSent) {
        s.callbackSent = true;
        emit("intake", "callback", { id: "C0001", at: s.clock });
      }
      return;
    }
    case "intake.start": {
      check(
        !s.people && Number.isInteger(b.n) && b.n >= 1 && b.n <= 1000,
        "Use a fresh run with 1–1000 candidates",
      );
      const list = people(b.n, b.seed ?? 42);
      if (b.name) list[0].name = String(b.name).slice(0, 50);
      if (b.prefs) {
        check(
          Array.isArray(b.prefs) &&
            b.prefs.length === 3 &&
            new Set(b.prefs).size === 3 &&
            b.prefs.every((x: number) => [0, 1, 2].includes(x)),
          "Select each district once",
        );
        list[0].prefs = b.prefs;
        list[0].ground = !!b.ground || !!b.scribe;
        list[0].scribe = !!b.scribe;
      }
      if (b.dob) {
        check(
          /^\d{4}-\d{2}-\d{2}$/.test(b.dob) &&
            Number.isFinite(Date.parse(b.dob)),
          "Invalid birth date",
        );
        list[0].dob = b.dob;
      }
      s.people = Object.fromEntries(list.map((p) => [p.id, p]));
      s.payments = {};
      s.refunds = {};
      for (const p of list.slice(1)) s.payments[p.id] = { status: "WAIVED" };
      emit("exam", "Roster", { list: list.slice(1), n: b.n });
      return;
    }
    case "intake.pay":
    case "intake.callback": {
      check(s.people?.[id] && id === "C0001", "Unknown payment");
      if (op === "callback") (s.callbackTimes ??= []).push(b.at ?? 0);
      const previous = s.payments[id];
      if (previous?.status === "SUCCESS") return previous;
      const receipt = await vendor(run, "charge", {
        reference: "fee:" + id,
        amount: 50000,
      });
      if (op === "pay" && b.timeout)
        return (s.payments[id] = { status: "UNKNOWN" });
      check(
        receipt.amount === 50000 && receipt.status === "SUCCESS",
        "Payment unresolved",
      );
      emit("exam", "Eligible", s.people[id]);
      return (s.payments[id] = receipt);
    }
    case "intake.object": {
      check(
        s.people?.[id] && Number.isInteger(b.q) && b.q >= 1 && b.q <= 150,
        "Invalid objection",
      );
      const reference = id + "-" + b.q;
      const entries = (s.objections ??= {});
      return (entries[reference] ??= await vendor(run, "charge", {
        reference,
        amount: 10000,
      }));
    }
    case "intake.uphold": {
      const reference = id + "-" + b.q;
      check(s.objections?.[reference], "Pay objection first");
      return (s.refunds[reference] ??= await vendor(run, "refund", {
        reference,
        amount: 10000,
      }));
    }
    case "exam.Roster":
    case "exam.Eligible": {
      s.people ??= {};
      if (op === "Roster") {
        s.n = b.n;
        s.halls = centres(b.n);
        for (const p of b.list) s.people[p.id] = p;
      } else s.people[b.id] = b;
      return;
    }
    case "exam.allocate": {
      check(s.n && count(s.people) === s.n, "Wait for eligibility");
      emit("allocation", "Assign");
      return;
    }
    case "exam.Assign": {
      if (s.seats) return;
      s.seats = allocate(Object.values(s.people), inventory(s.halls));
      s.cards = {};
      s.versions = {};
      emit("grading", "Expected", {
        list: values(s.people).map((p) => ({
          id: p.id,
          dob: p.dob,
          shift: s.seats[p.id].shift,
        })),
      });
      for (const p of values(s.people)) {
        s.versions[p.id] = 1;
        emit("cards", "Render", { id: p.id, v: 1 });
      }
      return;
    }
    case "exam.cancel": {
      check(
        s.seats && s.halls.some((x: Data) => x.id === b.hall),
        "Unknown centre",
      );
      const affected = values(s.people).filter(
        (p) => s.seats[p.id].hall === b.hall,
      );
      const used = new Set(values(s.seats).map((a) => a.seat));
      s.halls = s.halls.filter((x: Data) => x.id !== b.hall);
      const moves = allocate(
        affected as any,
        inventory(s.halls).filter((x) => !used.has(x.seat)),
      );
      Object.assign(s.seats, moves);
      for (const p of affected) {
        delete s.cards[p.id];
        emit("urgent", "Render", { id: p.id, v: ++s.versions[p.id] });
        emit("notify", "Notice", { id: p.id, reason: "move-" + b.hall });
      }
      emit("grading", "Expected", {
        list: values(s.people).map((p) => ({
          id: p.id,
          dob: p.dob,
          shift: s.seats[p.id].shift,
        })),
      });
      return;
    }
    case "exam.photo": {
      check(
        s.cards?.[id] && typeof b.photo === "string" && b.photo.length < 500000,
        "Missing card or invalid photo",
      );
      const bytes = Buffer.from(b.photo, "base64");
      check(
        bytes.subarray(0, 4).toString("hex") === "89504e47" ||
          bytes.subarray(0, 2).toString("hex") === "ffd8",
        "Use PNG or JPEG",
      );
      s.people[id].photo = b.photo;
      delete s.cards[id];
      emit("urgent", "Render", { id, v: ++s.versions[id] });
      return;
    }
    case "exam.Render": {
      if (s.versions[id] !== b.v || s.cards[id]) return;
      const token = run + "." + id + "." + randomUUID();
      const path = run + "/cards/" + id + "-" + b.v + ".pdf";
      const data = await pdf(s.people[id], s.seats[id], token, b.v);
      await put(path, data, "application/pdf");
      await crash(run, count(s.cards) + 1);
      s.cards[id] = { token, path, version: b.v, digest: hash(data) };
      return;
    }
    case "grading.attendance": {
      check(
        !s.key &&
          s.roster?.[id] &&
          Number.isSafeInteger(b.seq) &&
          typeof b.present === "boolean",
        "Invalid attendance or scoring locked",
      );
      const records = (s.attendance ??= {});
      if ((records[id]?.seq ?? -1) >= b.seq) return;
      records[id] = { seq: b.seq, present: b.present };
      if (!b.present) s.review[id] = "Marked absent";
      else if (s.review[id] === "Marked absent") delete s.review[id];
      return;
    }
    case "grading.Expected": {
      check(!s.key, "Already scored");
      s.roster = Object.fromEntries(b.list.map((p: Data) => [p.id, p]));
      s.uploads ??= {};
      s.sheets ??= {};
      s.review ??= {};
      s.runs ??= {};
      return;
    }
    case "grading.part": {
      check(
        s.roster &&
          /^[a-zA-Z0-9-]{1,60}$/.test(b.batch) &&
          Number.isInteger(b.total) &&
          b.total > 0 &&
          b.total <= 100 &&
          Number.isInteger(b.index) &&
          b.index >= 0 &&
          b.index < b.total &&
          typeof b.content === "string",
        "Bad part",
      );
      const up = (s.uploads[b.batch] ??= { total: b.total, parts: {} });
      const key = run + "/parts/" + b.batch + "/" + b.index,
        digest = hash(b.content);
      check(
        up.total === b.total &&
          (!up.parts[b.index] || up.parts[b.index].digest === digest),
        "Part conflict",
      );
      if (!up.parts[b.index]) {
        await put(key, Buffer.from(b.content), "application/octet-stream");
        up.parts[b.index] = { key, digest };
      }
      return Object.keys(up.parts);
    }
    case "grading.finish": {
      const up = s.uploads?.[b.batch];
      check(up && count(up.parts) === up.total, "Missing parts");
      if (up.done) return;
      const contents = await Promise.all(
        values(up.parts).map(async (p) => {
          const bytes = await get(p.key);
          check(hash(bytes) === p.digest, "Damaged part");
          return bytes.toString();
        }),
      );
      const rows = JSON.parse(contents.join(""));
      check(Array.isArray(rows) && rows.length <= 1000, "Invalid manifest");
      for (const row of rows) {
        check(Object.hasOwn(s.roster, row.id), "Unknown sheet");
        emit("scan", "Ingest", row);
      }
      up.done = true;
      return;
    }
    case "grading.Ingest":
    case "grading.resolve": {
      check(Object.hasOwn(s.roster, id), "Unknown candidate");
      if (!/^[ABCD-]{150}$/.test(b.answers)) {
        if (!s.sheets[id]) s.review[id] = "Unreadable sheet";
        return;
      }
      const digest = hash(b.answers);
      if (s.sheets[id]?.digest === digest) {
        if (op === "resolve") delete s.review[id];
        return;
      }
      if (s.sheets[id] && op !== "resolve") {
        s.review[id] = "Conflicting sheet";
        return;
      }
      check(!s.key, "Scoring already started");
      const path = run + "/sheets/" + id + "-" + digest + ".svg";
      const cells = [...b.answers]
        .map(
          (a, i) =>
            `<text x="${10 + (i % 10) * 85}" y="${25 + Math.floor(i / 10) * 30}">${i + 1}. ${a}</text>`,
        )
        .join("");
      await put(
        path,
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="480">${cells}</svg>`,
        ),
        "image/svg+xml",
      );
      s.sheets[id] = { answers: b.answers, path, digest };
      delete s.review[id];
      if (s.attendance?.[id]?.present === false) s.review[id] = "Marked absent";
      return;
    }
    case "grading.key": {
      check(
        s.roster &&
          count(s.roster) === count(s.sheets) &&
          !count(s.review) &&
          !values(s.attendance).some((x) => !x.present),
        "Missing or disputed sheets",
      );
      const v = b.v;
      check(v === 1 || v === 2, "Invalid key");
      if (s.runs[v]) return;
      check(v === 1 || s.runs[1]?.complete, "Wait for provisional scores");
      s.key = v;
      const key = b.key ?? (v === 1 ? initial() : revised());
      check(
        Array.isArray(key) &&
          key.length === 150 &&
          key.every((k) => /^(?:[ABCD]{1,4}|\*)$/.test(k)),
        "Invalid key",
      );
      s.runs[v] = { key, marks: {} };
      for (const id of Object.keys(s.roster)) emit("score", "Mark", { v, id });
      return;
    }
    case "grading.Mark": {
      const { v } = b,
        r = s.runs[v];
      if (r.marks[id]) return;
      const m = score(s.sheets[id].answers, r.key);
      const before = s.runs[1].marks[id];
      const changes = before
        ? m.points.flatMap((x, i) =>
            before.points[i] === x
              ? []
              : [{ q: i + 1, from: before.points[i] / 4, to: x / 4 }],
          )
        : [];
      r.marks[id] = {
        ...s.roster[id],
        ...m,
        changes,
        image: s.sheets[id].path,
        keyVersion: v,
        normalisationVersion: v,
      };
      if (v === 2) await crash(run, count(r.marks));
      if (count(r.marks) === count(s.roster)) {
        r.complete = true;
        const rows = rank(Object.values(r.marks) as any).map(
          ({ points, ...rest }: any) => rest,
        );
        emit("results", "Scored", { v, rows });
      }
      return;
    }
    case "results.Scored": {
      const history = (s.history ??= {});
      history[b.v] = b.rows;
      if (b.v === 2) s.rows = b.rows;
      return;
    }
    case "results.publish": {
      check(
        s.rows && !s.published,
        "Final scores required or already published",
      );
      s.at = b.at ?? s.clock ?? Date.now();
      check(Number.isSafeInteger(s.at), "Invalid release time");
      s.vacancies = b.vacancies ?? 5;
      return release(s, emit);
    }
    case "results.clock": {
      check(
        Number.isSafeInteger(b.now) && (!s.clock || b.now >= s.clock),
        "Clock must advance",
      );
      s.clock = b.now;
      return release(s, emit);
    }
    case "results.tick":
      return release(s, emit);
    case "results.correct": {
      check(
        s.published &&
          b.reason?.trim() &&
          Number.isFinite(b.offset) &&
          [1, 2, 3].includes(b.shift),
        "Invalid correction",
      );
      const prior = s.rows;
      s.revision++;
      s.rows = prior
        .map((r: Data) => ({
          ...r,
          normalised:
            Math.round(
              (r.normalised + (r.shift === b.shift ? b.offset : 0)) * 100,
            ) / 100,
          normalisationVersion: 1 + s.revision,
        }))
        .sort(
          (a: Data, c: Data) =>
            c.normalised - a.normalised ||
            a.wrong - c.wrong ||
            a.dob.localeCompare(c.dob) ||
            a.id.localeCompare(c.id),
        )
        .map((r: Data, i: number) => ({ ...r, rank: i + 1 }));
      s.revisions[s.revision] = { reason: b.reason, rows: s.rows };
      const payload = {
        revision: s.revision,
        reason: b.reason,
        selected: s.rows.slice(0, s.vacancies).map((r: Data) => r.id),
      };
      emit("notify", "Department", payload);
      for (const row of s.rows)
        emit("notify", "Notice", {
          id: row.id,
          reason: "result-" + s.revision,
        });
      return;
    }
    case "results.rebuild": {
      check(s.history?.[2], "Missing score history");
      check(s.revision === 1, "Only original revision can be regenerated");
      delete s.rows;
      const rows = rank(s.history[2]);
      check(
        rows.every(
          (r, i) =>
            r.id === s.history[2][i].id &&
            r.normalised === s.history[2][i].normalised,
        ),
        "Rebuild mismatch",
      );
      s.rows = rows;
      return;
    }
    case "notify.Department": {
      const backlog = (s.backlog ??= {});
      backlog[b.revision] = b;
      emit("delivery", "SendList", { revision: b.revision });
      return;
    }
    case "notify.retry": {
      for (const revision of Object.keys(s.backlog || {}))
        emit("delivery", "SendList", { revision });
      return;
    }
    case "notify.SendList": {
      const payload = s.backlog[b.revision];
      if (!payload) return;
      const result = await vendor(run, "department", {
        payload,
        signature: signature(payload),
      });
      if (result.accepted) delete s.backlog[b.revision];
      return;
    }
    case "notify.Notice":
      emit("delivery", "Deliver", b);
      return;
    case "notify.Deliver": {
      const ref = b.reason + "-" + id,
        log = (s.receipts ??= {});
      if (log[ref]) return;
      for (const channel of ["sms", "whatsapp"]) {
        const result = await vendor(run, "send", {
          ref: ref + channel,
          channel,
        });
        if (result.delivered) {
          log[ref] = result;
          return;
        }
      }
      throw Error("Pending receipt");
    }
    default:
      throw Object.assign(Error("Unknown command " + op), { status: 404 });
  }
}
function release(s: Data, emit: Emit) {
  if (s.at != null && !s.published && (s.clock ?? Date.now()) >= s.at) {
    s.published = true;
    s.revision = 1;
    s.revisions = { 1: { reason: "Initial publication", rows: s.rows } };
    for (const row of s.rows)
      emit("notify", "Notice", { id: row.id, reason: "result-1" });
  }
}
