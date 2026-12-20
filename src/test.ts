import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allocate,
  people,
  centres,
  inventory,
  score,
  rank,
  initial,
  revised,
} from "./domain.ts";
test("500 seeded sequences preserve seat capacity, identity, accessibility and determinism", () => {
  for (let seed = 1; seed <= 500; seed++) {
    let state = seed;
    function next(n: number) {
      state = (1664525 * state + 1013904223) >>> 0;
      return state % n;
    }
    const n = 1 + next(80),
      ps = people(n, seed),
      halls = centres(n);
    for (let i = 0; i < 50; i++) {
      const p = ps[next(n)];
      switch (next(5)) {
        case 0:
          p.time = next(n);
          break;
        case 1:
          p.prefs.reverse();
          break;
        case 2:
          p.ground = !p.ground;
          break;
        case 3:
          if (halls.length > 5) halls.splice(next(halls.length), 1);
          break;
        case 4:
          ps.unshift(ps.pop()!);
          break;
      }
    }
    const seats = inventory(halls);
    const a = allocate(ps, seats);
    assert.deepEqual(a, allocate([...ps].reverse(), seats.reverse()));
    const occupied = new Set<string>();
    for (const p of ps) {
      const x = a[p.id];
      assert(x);
      assert(seats.includes(x));
      assert(!occupied.has(x.seat));
      occupied.add(x.seat);
      assert(!p.scribe || x.scribe);
      assert(!p.ground || x.ground);
    }
  }
});
test("no capacity fails closed", () =>
  assert.throws(() => allocate(people(4), [])));
test("application time breaks a tie within the first round", () => {
  const p = people(2);
  p[1].prefs = p[0].prefs;
  const seats = inventory(centres(2)).filter(
    (x) => (x.hall === "H1" && x.seat === "H1-1-1") || x.district === 1,
  );
  const a = allocate(p.reverse(), seats);
  assert.equal(a.C0001.hall, "H1");
});
test("scoring uses quarter units, multiple answers, blanks and dropped questions", () => {
  assert.equal(score(initial().join(""), initial()).raw, 150);
  assert.equal(score("-".repeat(150), revised()).raw, 1);
  const paper = initial()
    .map((_, i) => "BCDA"[i % 4])
    .join("");
  assert.equal(score(paper, initial()).raw, -37.5);
  for (const c of ["A", "C"])
    assert.equal(score("-".repeat(77) + c + "-".repeat(72), revised()).raw, 2);
  assert.equal(initial().filter((q, i) => q !== revised()[i]).length, 4);
});
test("normalisation uses population SD with known result and zero SD fallback", () => {
  const rows = [10, 30, 40, 40].map((raw, i) => ({
    id: String(i),
    raw,
    shift: i < 2 ? 1 : 2,
    dob: "2000",
    wrong: i,
  }));
  assert.deepEqual(
    rank(rows).map((r) => r.normalised),
    [42.25, 30, 30, 17.75],
  );
});
test("ranking breaks ties by wrong answers then age then ID", () => {
  const rows = ["a", "b", "c", "d"].map((id, i) => ({
    id,
    raw: 70,
    shift: 1,
    dob: i === 0 ? "2002" : "2001",
    wrong: i === 2 ? 3 : 1,
  }));
  assert.deepEqual(
    rank(rows).map((r) => r.id),
    ["b", "d", "a", "c"],
  );
});
