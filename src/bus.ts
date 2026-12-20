import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
export const services = [
  "intake",
  "exam",
  "grading",
  "results",
  "notify",
  "sim",
];
export const workers: Record<string, string> = {
  allocation: "exam",
  cards: "exam",
  urgent: "exam",
  scan: "grading",
  score: "grading",
  delivery: "notify",
};
export const role = process.argv[2];
export const owner = workers[role] || role;
const local = !process.env.COMPOSE_MODE;
export const url = (name: string) =>
  local
    ? "http://127.0.0.1:" + (3100 + services.indexOf(name))
    : "http://" + name + ":3000";
export const redis = new Redis(
  process.env.REDIS_URL || "redis://127.0.0.1:6379",
);
const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL || "postgres://postgres@127.0.0.1/postgres",
  options: "-c search_path=" + owner,
});
const db = drizzle(pool);
export async function migrate() {
  if (!services.includes(owner)) throw Error("Unknown owner");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
    await tx.execute(sql.raw("CREATE SCHEMA IF NOT EXISTS " + owner));
    await tx.execute(
      sql.raw(readFileSync(new URL("./001.sql", import.meta.url), "utf8")),
    );
  });
}
export type Data = Record<string, any>;
export type Emit = (target: string, type: string, body?: Data) => void;
export async function read(run: string): Promise<Data> {
  return (
    ((await db.execute(sql`select data from exams where id=${run}`)).rows[0]
      ?.data as Data) || {}
  );
}
export async function trace(run: string) {
  return (
    await db.execute(
      sql`select seq,target,event,payload->>'type' as type,payload->>'version' as version,sent from history where run=${run} order by seq desc limit 100`,
    )
  ).rows;
}
export async function change(
  run: string,
  handler: (state: Data, emit: Emit) => Promise<any>,
  event?: string,
) {
  return db.transaction(async (tx) => {
    if (
      event &&
      !(
        await tx.execute(
          sql`insert into inbox(event) values (${event}) on conflict do nothing returning event`,
        )
      ).rowCount
    )
      return;
    await tx.execute(
      sql`insert into exams values (${run},'{}') on conflict do nothing`,
    );
    const state = (
      await tx.execute(sql`select data from exams where id=${run} for update`)
    ).rows[0].data as Data;
    const batch: ReturnType<typeof sql>[] = [];
    const result = await handler(state, (target, type, body = {}) => {
      const id = randomUUID();
      // Add a nested sheet reference in v2 while retaining v1 fields for older consumers.
      const modern = type === "Mark" && Number(body.id.slice(1)) % 2 === 0;
      const msg = {
        id,
        run,
        type,
        version: modern ? 2 : 1,
        source: role,
        parent: event,
        body: modern ? { ...body, sheet: { candidate: body.id } } : body,
      };
      batch.push(sql`(${run},${target},${id},${JSON.stringify(msg)}::jsonb)`);
    });
    if (batch.length)
      await tx.execute(
        sql`insert into history(run,target,event,payload) values ${sql.join(batch, sql`,`)}`,
      );
    await tx.execute(
      sql`update exams set data=${JSON.stringify(state)}::jsonb where id=${run}`,
    );
    return result;
  });
}
export async function relay() {
  while (true) {
    try {
      const rows = (
        await db.execute(
          sql`select seq,target,payload from history where not sent order by seq limit 100`,
        )
      ).rows;
      if (rows.length) {
        const pipe = redis.pipeline();
        for (const r of rows)
          pipe.xadd("q:" + r.target, "*", "data", JSON.stringify(r.payload));
        const sent = await pipe.exec();
        if (!sent || sent.some(([err]) => err)) throw Error("Publish failed");
        await db.execute(
          sql`update history set sent=true where seq in (${sql.join(
            rows.map((r) => sql`${r.seq}`),
            sql`,`,
          )})`,
        );
      }
    } catch (e) {
      console.error(e);
    }
    await wait(60);
  }
}
export async function consume(
  handle: (
    run: string,
    s: Data,
    emit: Emit,
    type: string,
    b: Data,
  ) => Promise<void>,
) {
  const q = "q:" + role,
    client = redis.duplicate(),
    name = randomUUID();
  try {
    await client.xgroup("CREATE", q, "workers", "0", "MKSTREAM");
  } catch (e) {
    if (!String(e).includes("BUSYGROUP")) throw e;
  }
  while (true) {
    try {
      const stale: any = await client.xautoclaim(
        q,
        "workers",
        name,
        2500,
        "0-0",
        "COUNT",
        1,
      );
      const item =
        stale[1][0] ||
        (
          (await client.xreadgroup(
            "GROUP",
            "workers",
            name,
            "COUNT",
            1,
            "BLOCK",
            300,
            "STREAMS",
            q,
            ">",
          )) as any
        )?.[0][1][0];
      if (!item) continue;
      const [offset, [, raw]] = item,
        msg = JSON.parse(raw);
      try {
        await change(
          msg.run,
          async (s, emit) => {
            const payload =
              msg.type === "Mark" && msg.version === 2
                ? { ...msg.body, id: msg.body.sheet.candidate }
                : msg.body;
            await handle(msg.run, s, emit, msg.type, payload);
          },
          msg.id,
        );
        console.log(
          JSON.stringify({ role, run: msg.run, type: msg.type, event: msg.id }),
        );
      } catch (e) {
        const n = await redis.incr("tries:" + msg.id);
        console.error(msg.id, String(e));
        if (n < 5) {
          await wait(100 * 2 ** n);
          continue;
        }
        await redis.xadd(q + ":dead", "*", "data", raw, "error", String(e));
      }
      await client.xack(q, "workers", offset);
    } catch (e) {
      console.error(e);
      await wait(1000);
    }
  }
}
export async function pending() {
  return (
    await db.execute(
      sql`select id from exams where data ? 'at' and not (data ? 'published') and not (data ? 'clock') and (data->>'at')::bigint <= extract(epoch from now())*1000`,
    )
  ).rows.map((r) => String(r.id));
}
