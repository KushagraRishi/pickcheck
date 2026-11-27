// The pair search must give exactly the pairs that scoring everything gives.
import { describe, expect, it } from "vitest";
import { UNIVERSE, scorer } from "../src/core/confusability/index.ts";
import { byRank, byScore, findRankedPairs, scanPairs, scanPairsBruteForce, sigmoid } from "../src/core/formulary/pairs.ts";
import { nearest } from "../src/core/confusable.ts";

const s = scorer();
// A fixed slice of real names: some that start alike, some that do not.
const names = UNIVERSE.filter((u) => u.kind === "generic")
  .map((u) => u.name)
  .filter((_, i) => i % 6 === 0)
  .slice(0, 260);
const reps = names.map((n) => s.rep(n));

describe("scanPairs", () => {
  for (const t of [0.9, 0.99, 0.9999]) {
    it(`gives the same pairs as brute force at ${t}`, () => {
      const fast = scanPairs(reps, t).sort(byScore);
      const slow = scanPairsBruteForce(reps, t).sort(byScore);
      expect(fast.map((p) => [p.i, p.j])).toEqual(slow.map((p) => [p.i, p.j]));
      for (let k = 0; k < fast.length; k++) expect(fast[k].z).toBeCloseTo(slow[k].z, 9);
    });
  }
  it("finds fewer pairs as the threshold rises", () => {
    const counts = [0.5, 0.9, 0.99, 0.9999].map((t) => scanPairs(reps, t).length);
    for (let k = 1; k < counts.length; k++) expect(counts[k]).toBeLessThanOrEqual(counts[k - 1]);
    expect(counts[0]).toBeGreaterThan(counts[3]);
  });
  it("only returns pairs at or above the threshold", () => {
    for (const p of scanPairs(reps, 0.99)) expect(p.score).toBeGreaterThanOrEqual(0.99);
  });
  it("returns each pair once, with i before j", () => {
    const seen = new Set<string>();
    for (const p of scanPairs(reps, 0.9)) {
      expect(p.i).toBeLessThan(p.j);
      const key = `${p.i}|${p.j}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });
  it("gives the same result when run in slices", () => {
    const whole = scanPairs(reps, 0.95).sort(byScore);
    const parts = [0, 50, 120, 260].slice(0, -1).flatMap((from, k) => scanPairs(reps, 0.95, { from, to: [50, 120, 260][k] }));
    expect(parts.sort(byScore).map((p) => [p.i, p.j])).toEqual(whole.map((p) => [p.i, p.j]));
  });
  it("can skip pairs", () => {
    const all = scanPairs(reps, 0.9);
    expect(all.length).toBeGreaterThan(0);
    expect(scanPairs(reps, 0.9, {}, () => true)).toEqual([]);
  });
  it("matches the model score of the same pair", () => {
    const p = scanPairs(reps, 0.99)[0];
    expect(p.score).toBeCloseTo(s.scoreReps(reps[p.i], reps[p.j]), 12);
  });
  it("finds the well known pair prednisolone and prednisone", () => {
    const list = ["prednisolone", "prednisone", "warfarin", "heparin"].map((n) => s.rep(n));
    const r = scanPairs(list, 0.9999);
    expect(r).toHaveLength(1);
    expect([r[0].i, r[0].j]).toEqual([0, 1]);
  });
  it("finds nothing in a list of one", () => {
    expect(scanPairs([s.rep("heparin")], 0.5)).toEqual([]);
  });
  it("finds nothing in an empty list", () => {
    expect(scanPairs([], 0.5)).toEqual([]);
  });
});

describe("byScore", () => {
  it("sorts the highest log-odds first and breaks ties by position", () => {
    const a = { i: 0, j: 2, z: 1, score: 0.7 };
    const b = { i: 0, j: 1, z: 1, score: 0.7 };
    const c = { i: 3, j: 4, z: 2, score: 0.9 };
    expect([a, b, c].sort(byScore)).toEqual([c, b, a]);
  });
});

describe("sigmoid", () => {
  it("is 0.5 at zero and symmetric", () => {
    expect(sigmoid(0)).toBe(0.5);
    expect(sigmoid(2) + sigmoid(-2)).toBeCloseTo(1, 12);
  });
});

describe("findRankedPairs", () => {
  const list = ["prednisolone", "prednisone", "warfarin", "heparin", "hydralazine", "hydroxyzine"].map((name) => ({ name }));
  const pairs = findRankedPairs(list);
  const names = (p: { i: number; j: number }) => [list[p.i].name, list[p.j].name].sort().join("|");
  it("finds pairs where one name is in the other's top 10", () => {
    expect(pairs.map(names)).toContain("prednisolone|prednisone");
    expect(pairs.map(names)).toContain("hydralazine|hydroxyzine");
  });
  it("does not pair unrelated names", () => {
    expect(pairs.map(names)).not.toContain("heparin|warfarin");
  });
  it("gives each pair once, with i before j", () => {
    expect(new Set(pairs.map(names)).size).toBe(pairs.length);
    for (const p of pairs) expect(p.i).toBeLessThan(p.j);
  });
  it("takes each rank from the other name's top 10", () => {
    for (const p of pairs) {
      if (p.rankJinI !== null) expect(nearest(list[p.i].name).indexOf(list[p.j].name) + 1).toBe(p.rankJinI);
      if (p.rankIinJ !== null) expect(nearest(list[p.j].name).indexOf(list[p.i].name) + 1).toBe(p.rankIinJ);
    }
  });
  it("marks a pair mutual only when both ranks exist", () => {
    for (const p of pairs) expect(p.mutual).toBe(p.rankJinI !== null && p.rankIinJ !== null);
  });
  it("finds nothing in a list of one", () => {
    expect(findRankedPairs([{ name: "heparin" }])).toEqual([]);
  });
  it("is the same for any order of the list, once names are compared", () => {
    const rev = findRankedPairs([...list].reverse());
    const rn = (p: { i: number; j: number }) => [[...list].reverse()[p.i].name, [...list].reverse()[p.j].name].sort().join("|");
    expect(rev.map(rn).sort()).toEqual(pairs.map(names).sort());
  });
});

describe("byRank", () => {
  const mk = (i: number, a: number | null, b: number | null) => ({ i, j: i + 1, rankJinI: a, rankIinJ: b, mutual: a !== null && b !== null });
  it("puts both-ways pairs first", () => {
    expect([mk(1, 1, null), mk(2, 5, 5)].sort(byRank)[0].i).toBe(2);
  });
  it("puts the pair with the better worse rank first", () => {
    expect([mk(1, 9, 2), mk(2, 4, 4)].sort(byRank)[0].i).toBe(2);
  });
});
