import { createHash } from "node:crypto";
export const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
export function check(value: unknown, reason: string): asserts value {
  if (!value) throw Object.assign(new Error(reason), { status: 409 });
}
export type Person = {
  id: string;
  name: string;
  dob: string;
  time: number;
  prefs: number[];
  ground: boolean;
  scribe: boolean;
  photo?: string;
};
export function people(n: number, seed = 42): Person[] {
  return Array.from({ length: n }, (_, i) => {
    const d = (i + seed) % 3;
    return {
      id: "C" + String(i + 1).padStart(4, "0"),
      name: ["Asha", "Ravi", "Leela", "Kiran"][i % 4] + " Rao " + (i + 1),
      dob: "2001-04-" + String(1 + (i % 28)).padStart(2, "0"),
      time: i,
      prefs: [d, (d + 1) % 3, (d + 2) % 3],
      ground: i % 7 === 0,
      scribe: i % 13 === 0,
    };
  });
}
export function centres(n: number) {
  return Array.from({ length: 6 }, (_, i) => ({
    id: "H" + (i + 1),
    district: i % 3,
    capacity: Math.ceil(n / 12) + 1,
  }));
}
export function inventory(halls: ReturnType<typeof centres>) {
  return halls.flatMap((h) =>
    [1, 2, 3].flatMap((shift) =>
      Array.from({ length: h.capacity }, (_, i) => ({
        seat: h.id + "-" + shift + "-" + (i + 1),
        hall: h.id,
        district: h.district,
        shift,
        ground: i % 2 === 0,
        scribe: i % 4 === 0,
      })),
    ),
  );
}
type Seat = ReturnType<typeof inventory>[number];
export function allocate(input: Person[], seats: Seat[]) {
  const sorted = [...input].sort(
    (a, b) => a.time - b.time || a.id.localeCompare(b.id),
  );
  const free = [...seats].sort(
    (a, b) =>
      Number(a.scribe) - Number(b.scribe) ||
      Number(a.ground) - Number(b.ground) ||
      a.seat.localeCompare(b.seat),
  );
  const result: Record<string, Seat> = {};
  // Preserve scarce seat types globally while assigning each preference round.
  let scribes = sorted.filter((p) => p.scribe).length,
    accessible = sorted.filter((p) => p.scribe || p.ground).length;
  let s = free.filter((x) => x.scribe).length,
    g = free.filter((x) => x.ground).length;
  for (let round = 0; round < 3; round++)
    for (const p of sorted) {
      if (result[p.id]) continue;
      const i = free.findIndex(
        (x) =>
          x.district === p.prefs[round] &&
          (!p.scribe || x.scribe) &&
          (!p.ground || x.ground) &&
          (!x.scribe || p.scribe || s > scribes) &&
          (!x.ground || p.scribe || p.ground || g > accessible),
      );
      if (i < 0) continue;
      const [seat] = free.splice(i, 1);
      result[p.id] = seat;
      s -= +seat.scribe;
      g -= +seat.ground;
      scribes -= +p.scribe;
      accessible -= +(p.ground || p.scribe);
    }
  check(
    Object.keys(result).length === input.length,
    "Insufficient suitable seats. No allocations committed",
  );
  return result;
}
export const initial = () =>
  Array.from({ length: 150 }, (_, i) => "ABCD"[i % 4]);
export function revised() {
  const key = initial();
  key[11] = "A";
  key[44] = "B";
  key[77] = "AC";
  key[119] = "*";
  return key;
}
export function answers(id: string, seed = 42) {
  const bytes = Buffer.from(hash(id + "-" + seed), "hex");
  return initial()
    .map((v, i) =>
      bytes[i % 32] % 3 === 0 ? v : "ABCD-"[bytes[(i * 7 + 1) % 32] % 5],
    )
    .join("");
}
export function score(sheet: string, key: string[]) {
  check(
    /^[ABCD-]{150}$/.test(sheet) && key.length === 150,
    "Invalid sheet or key",
  );
  const points = key.map((k, i) =>
    k === "*" || k.includes(sheet[i]) ? 4 : sheet[i] === "-" ? 0 : -1,
  );
  return {
    points,
    raw: points.reduce<number>((a, b) => a + b, 0) / 4,
    wrong: points.filter((x) => x === -1).length,
  };
}
type Mark = {
  id: string;
  dob: string;
  shift: number;
  raw: number;
  wrong: number;
};
export function rank<T extends Mark>(rows: T[]) {
  function stats(group: T[]) {
    const mean = group.reduce((n, r) => n + r.raw, 0) / group.length;
    const sd = Math.sqrt(
      group.reduce((n, r) => n + (r.raw - mean) ** 2, 0) / group.length,
    );
    return { mean, sd };
  }
  const overall = stats(rows);
  const shifts = Object.fromEntries(
    [1, 2, 3].map((i) => [i, stats(rows.filter((r) => r.shift === i))]),
  );
  return rows
    .map((r) => {
      const { mean, sd } = shifts[r.shift];
      const value =
        overall.mean + (sd ? ((r.raw - mean) * overall.sd) / sd : 0);
      return { ...r, normalised: Math.round(value * 100) / 100 };
    })
    .sort(
      (a, b) =>
        b.normalised - a.normalised ||
        a.wrong - b.wrong ||
        a.dob.localeCompare(b.dob) ||
        a.id.localeCompare(b.id),
    )
    .map((r, i) => ({ ...r, rank: i + 1 }));
}
