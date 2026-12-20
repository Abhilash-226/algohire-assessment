import express from "express";
import {
  role,
  services,
  url,
  owner,
  read,
  change,
  consume,
  relay,
  redis,
  migrate,
  trace,
} from "./bus.ts";
import { bucket, get } from "./files.ts";
import { command } from "./operations.ts";
import { check, hash } from "./domain.ts";
import { setTimeout as wait } from "node:timers/promises";
const app = express();
app.use(express.json({ limit: "3mb" }));
const port = process.env.COMPOSE_MODE
  ? 3000
  : role === "gateway"
    ? 5173
    : 3100 + services.indexOf(role);
const valid = (s: string) => /^[a-zA-Z0-9-]{1,64}$/.test(s);
const admin = process.env.DEMO_ADMIN || "board-demo";
const candidate = process.env.DEMO_CANDIDATE || "candidate-demo";
if (role === "gateway") {
  app.use(express.static("web/dist"));
  app.get("/verify/:token", async (req, res) => {
    const [run, id] = req.params.token.split(".");
    check(valid(run) && /^C\d+$/.test(id), "Bad token");
    const response = await fetch(
      url("exam") +
        "/" +
        run +
        "/verify?token=" +
        encodeURIComponent(req.params.token),
    );
    res.type("text").send(await response.text());
  });
  app.all("/api/:service/:run/:op", async (req, res) => {
    const { service, run, op } = req.params;
    const token = req.get("authorization")?.replace(/^Bearer /, "");
    if (
      token !== admin &&
      !(
        token === candidate &&
        run === "demo" &&
        req.method === "GET" &&
        ["results/me", "exam/card"].includes(service + "/" + op)
      )
    )
      return res.sendStatus(403);
    check(
      services.includes(service) && valid(run) && valid(op),
      "Invalid path",
    );
    if (op === "crash" && req.method === "POST") {
      const { worker, index } = req.body;
      check(
        ["score", "cards"].includes(worker) &&
          Number.isInteger(index) &&
          index > 0,
        "Bad fault",
      );
      await redis.set("crash:" + run + ":" + worker, index, "EX", 180);
      return res.json({ armed: true });
    }
    if (op === "killed")
      return res.json(
        await redis.mget(
          "killed:" + run + ":cards",
          "killed:" + run + ":score",
        ),
      );
    const response = await fetch(url(service) + "/" + run + "/" + op, {
      method: req.method,
      headers: { "content-type": "application/json" },
      body: req.method === "POST" ? JSON.stringify(req.body || {}) : undefined,
    });
    res
      .status(response.status)
      .type(response.headers.get("content-type") || "application/json")
      .send(Buffer.from(await response.arrayBuffer()));
  });
  app.get("/health", async (_, res) => {
    await Promise.all(
      services.map(async (name) =>
        check((await fetch(url(name) + "/health")).ok, "Service unavailable"),
      ),
    );
    res.json({ ok: true });
  });
} else {
  await migrate();
  if (["cards", "urgent", "scan", "grading", "exam"].includes(role)) {
    for (let i = 0; ; i++)
      try {
        await bucket();
        break;
      } catch (e) {
        if (i >= 15) throw e;
        await wait(1000);
      }
  }
  void consume(async (...args) => {
    await command(...args);
  });
  if (services.includes(role)) {
    void relay();
    app.get("/health", async (_, res) =>
      res.json({ role, redis: await redis.ping() }),
    );
    app.get("/:run/:op", async (req, res) => {
      const { run, op } = req.params;
      const s = await read(run);
      if (op === "state") return res.json(s);
      if (op === "trace") return res.json(await trace(run));
      if (owner === "exam" && op === "verify") {
        const token = String(req.query.token);
        return res.send(
          s.cards?.[token.split(".")[1]]?.token === token ? "VALID" : "INVALID",
        );
      }
      if (owner === "exam" && op === "audit") {
        const cards = Object.values(s.cards ?? {}) as {
          path: string;
          digest: string;
        }[];
        for (let i = 0; i < cards.length; i += 5) {
          await Promise.all(
            cards.slice(i, i + 5).map(async (card) => {
              const bytes = await get(card.path);
              check(
                bytes.subarray(0, 4).toString() === "%PDF" &&
                  hash(bytes) === card.digest,
                "Missing or corrupt PDF",
              );
            }),
          );
        }
        return res.json({ verified: cards.length });
      }
      if (owner === "exam" && op === "card") {
        const card = s.cards?.C0001;
        check(card, "Card pending");
        const data = await get(card.path);
        check(hash(data) === card.digest, "Bad PDF digest");
        return res.type("application/pdf").send(data);
      }
      if (owner === "results" && op === "me") {
        if (!s.published)
          return res.status(423).json({ error: "Results are sealed" });
        const cacheKey = "lookup:" + run + ":" + s.revision + ":C0001";
        const cached = await redis.get(cacheKey).catch(() => null);
        if (cached) return res.type("application/json").send(cached);
        const row = s.rows.find((r: any) => r.id === "C0001");
        const result = {
          ...row,
          revision: s.revision,
          reason: s.revisions?.[s.revision]?.reason,
          selected: row.rank <= s.vacancies,
        };
        await redis
          .set(cacheKey, JSON.stringify(result), "EX", 60)
          .catch(() => {});
        return res.json(result);
      }
      res.sendStatus(404);
    });
    const publicOps: Record<string, string[]> = {
      intake: ["start", "pay", "callback", "object", "uphold"],
      exam: ["allocate", "cancel", "photo"],
      grading: ["attendance", "part", "finish", "resolve", "key"],
      results: ["correct", "publish", "clock", "tick", "rebuild"],
      notify: ["retry"],
      sim: ["advance", "department", "charge", "refund", "configure", "send"],
    };
    app.post("/:run/:op", async (req, res) => {
      const { run, op } = req.params;
      check(publicOps[role].includes(op), "Invalid command");
      const data = await change(run, (s, emit) =>
        command(run, s, emit, op, req.body),
      );
      res.json(data ?? { ok: true });
    });
    if (role === "results") {
      const { pending } = await import("./bus.ts");
      setInterval(async () => {
        try {
          for (const run of await pending())
            await change(run, (s, e) => command(run, s, e, "tick", {}));
        } catch (e) {
          console.error(e);
        }
      }, 250);
    }
  }
}
app.use(((e: any, _req, res, _next) => {
  if (!e.status) console.error(e);
  res
    .status(e.status || 500)
    .json({ error: e.status ? e.message : "Service unavailable" });
}) as express.ErrorRequestHandler);
if (role === "gateway" || services.includes(role))
  app.listen(port, "0.0.0.0", () => console.log(role, port));
