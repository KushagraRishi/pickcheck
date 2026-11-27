// The rank rule: a pair is confusable when one name is among the 10 nearest names of the other.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/core/config.ts";
import { TOP10, exactRanks, isConfusable, nearest, top10Of, universeIndex } from "../src/core/confusable.ts";
import { UNIVERSE, UNIVERSE_NAMES, neighbors, scorer } from "../src/core/confusability/index.ts";

describe("the table of top 10 names", () => {
  it("has one row of 10 for every universe name", () => {
    expect(TOP10.names).toBe(UNIVERSE.length);
    expect(TOP10.top).toHaveLength(UNIVERSE.length);
    expect(TOP10.z10).toHaveLength(UNIVERSE.length);
    for (const row of TOP10.top) expect(row).toHaveLength(10);
  });
  it("uses the K of the config", () => {
    expect(TOP10.k).toBe(CONFIG.confusionTopK);
  });
  it("never lists a name as its own neighbour", () => {
    TOP10.top.forEach((row, i) => expect(row).not.toContain(i));
  });
  it("lists each name once", () => {
    for (const row of TOP10.top) expect(new Set(row).size).toBe(10);
  });
  // A fixed sample of 260 names, spread over the whole universe.
  const sample = UNIVERSE_NAMES.filter((_, i) => i % 20 === 0);
  it("has a sample of at least 200 names", () => {
    expect(sample.length).toBeGreaterThanOrEqual(200);
  });
  it("equals a live neighbors() computation on that sample, names and order", () => {
    for (const name of sample) {
      const live = neighbors(name, UNIVERSE_NAMES, 10).map((n) => n.name);
      expect(top10Of(name), name).toEqual(live);
    }
  }, 60_000); // scores about 200 names against the whole list: slow on shared CI machines
  it("stores the log-odds of the 10th neighbour", () => {
    const s = scorer();
    for (const name of sample.slice(0, 40)) {
      const i = universeIndex(name);
      const tenth = UNIVERSE_NAMES[TOP10.top[i][9]];
      expect(TOP10.z10[i]).toBeCloseTo(s.logitPair(s.rep(name), s.rep(tenth)), 9);
    }
  });
  it("never lists another name of the same drug", () => {
    for (const name of sample) {
      const g = UNIVERSE[universeIndex(name)].generics.join("|");
      for (const nb of top10Of(name)!) if (g) expect(UNIVERSE[universeIndex(nb)].generics.join("|")).not.toBe(g);
    }
  });
});

describe("isConfusable", () => {
  it("flags prednisolone and prednisone, in both directions", () => {
    const c = isConfusable("prednisolone", "prednisone");
    expect(c.flag).toBe(true);
    expect(c.mutual).toBe(true);
    expect(c.rankBinA).toBeLessThanOrEqual(10);
    expect(c.rankAinB).toBeLessThanOrEqual(10);
  });
  it("is symmetric", () => {
    const x = isConfusable("rocuronium", "vecuronium");
    const y = isConfusable("vecuronium", "rocuronium");
    expect(y.flag).toBe(x.flag);
    expect(y.rankBinA).toBe(x.rankAinB);
    expect(y.rankAinB).toBe(x.rankBinA);
  });
  it("does not flag unrelated names", () => {
    const c = isConfusable("warfarin", "metformin");
    expect(c.flag).toBe(false);
    expect(c.rankAinB).toBeNull();
    expect(c.rankBinA).toBeNull();
  });
  it("does not flag midazolam and vecuronium: vecuronium is number 89 for midazolam", () => {
    const c = isConfusable("midazolam", "vecuronium");
    expect(c.flag).toBe(false);
  });
  it("flags Versed and vecuronium once Versed borrows the attributes of midazolam", () => {
    const c = isConfusable("versed", "vecuronium", { ingredientA: "midazolam" });
    expect(c.flag).toBe(true);
    expect(c.rankBinA).toBe(6);
    expect(c.attrs).toBe(true);
  });
  it("does not flag Versed and vecuronium on names alone", () => {
    expect(isConfusable("versed", "vecuronium").flag).toBe(false);
  });
  it("never flags a brand and its own generic", () => {
    expect(isConfusable("versed", "midazolam", { ingredientA: "midazolam" }).flag).toBe(false);
    expect(isConfusable("rituxan", "truxima").flag).toBe(false);
  });
  it("never flags a name with itself", () => {
    expect(isConfusable("heparin", "heparin").flag).toBe(false);
  });
  it("gives a score between 0 and 1 and the feature parts", () => {
    const c = isConfusable("prednisolone", "prednisone");
    expect(c.score).toBeGreaterThan(0.99);
    expect(c.score).toBeLessThanOrEqual(1);
    expect(Object.keys(c.parts).length).toBe(28);
  });
  it("gives plain reasons that are true of the pair", () => {
    const c = isConfusable("prednisolone", "prednisone");
    expect(c.reasons.join(" ")).toMatch(/same first 8 letters/);
  });
  it("sets a rank only inside the top 10", () => {
    for (const [a, b] of [["prednisolone", "prednisone"], ["warfarin", "heparin"], ["hydralazine", "hydroxyzine"]]) {
      const c = isConfusable(a, b);
      for (const r of [c.rankAinB, c.rankBinA]) if (r !== null) expect(r).toBeLessThanOrEqual(10);
    }
  });
  it("agrees with ranks taken from the table", () => {
    const list = top10Of("hydralazine")!;
    const k = list.indexOf("hydroxyzine");
    expect(k).toBeGreaterThanOrEqual(0);
    expect(isConfusable("hydralazine", "hydroxyzine").rankBinA).toBe(k + 1);
  });
  it("scores a pair with an unknown name on names only", () => {
    const c = isConfusable("zzyzxol", "prednisone");
    expect(c.attrs).toBe(false);
  });
  it("uses the top 10 for K, as the pre-registration fixed", () => {
    expect(CONFIG.confusionTopK).toBe(10);
  });
});

describe("the same rule as the locked 2025 test", () => {
  const R = "data/confusion/";
  const res = JSON.parse(readFileSync(R + "test_2025_results.json", "utf8")) as { rows: Record<string, { id: string; model_rank_ab: number; model_rank_ba: number }[]> };
  const files = [...JSON.parse(readFileSync(R + "faers_pairs_test_primary.json", "utf8")).pairs, ...JSON.parse(readFileSync(R + "faers_pairs_test_secondary.json", "utf8")).pairs] as { id: string; a: string; b: string; ing_a: string; ing_b: string }[];
  const byId = new Map(files.map((p) => [p.id, p]));
  const t1 = res.rows.T1.map((r) => ({ r, p: byId.get(r.id)! }));
  it("T1 has 21 pairs and the locked test found 14 at hit@10", () => {
    expect(t1).toHaveLength(21);
    expect(t1.filter(({ r }) => Math.min(r.model_rank_ab, r.model_rank_ba) <= 10)).toHaveLength(14);
  });
  it("isConfusable flags exactly those 14 of the 21", () => {
    for (const { r, p } of t1) {
      const frozen = Math.min(r.model_rank_ab, r.model_rank_ba) <= 10;
      expect(isConfusable(p.a, p.b, { ingredientA: p.ing_a, ingredientB: p.ing_b }).flag, p.id).toBe(frozen);
    }
  });
  it("exactRanks reproduces the locked ranks on T1", () => {
    for (const { r, p } of t1.slice(0, 8)) {
      const e = exactRanks(p.a, p.b, { ingredientA: p.ing_a, ingredientB: p.ing_b });
      expect(e.rankBinA, p.id).toBe(r.model_rank_ab);
      expect(e.rankAinB, p.id).toBe(r.model_rank_ba);
    }
  });
  it("the fast ranks agree with the exact ranks when the pair is a hit", () => {
    for (const { p } of t1) {
      const c = isConfusable(p.a, p.b, { ingredientA: p.ing_a, ingredientB: p.ing_b });
      const e = exactRanks(p.a, p.b, { ingredientA: p.ing_a, ingredientB: p.ing_b });
      if (c.rankBinA !== null) expect(Math.round(e.rankBinA), p.id).toBe(c.rankBinA);
      else expect(e.rankBinA, p.id).toBeGreaterThan(10);
    }
  });
});

describe("nearest", () => {
  it("gives 10 names for a universe name", () => {
    expect(nearest("heparin")).toHaveLength(10);
  });
  it("gives 10 names for a name outside the universe, on names alone", () => {
    expect(nearest("zzyzxol")).toHaveLength(10);
  });
});
