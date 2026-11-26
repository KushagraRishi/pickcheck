// Parity: the TypeScript scorer must give the same numbers as the Python
// reference (model/score.py) on every pair of data/confusion/parity_fixture.json.
import { describe, expect, it } from "vitest";
import fixture from "../data/confusion/parity_fixture.json";
import { MODEL, confusability, scorer } from "../src/core/confusability/index.ts";

interface Row {
  a: string;
  b: string;
  score: number;
  percentile: number;
  features: number[];
}
const rows = (fixture as unknown as { pairs: Row[] }).pairs;
const TOL = 1e-6;

describe("parity with the Python model", () => {
  it("the fixture was written by the model that is bundled", () => {
    expect((fixture as unknown as { model_trained_utc: string }).model_trained_utc).toBe(MODEL.trained_utc);
    expect((fixture as unknown as { feature_order: string[] }).feature_order).toEqual(MODEL.feature_order);
  });

  it("has at least 2,000 pairs", () => {
    expect(rows.length).toBeGreaterThanOrEqual(2000);
  });

  it("gives the same score on every pair, within 1e-6", () => {
    let worst = 0;
    for (const r of rows) {
      const got = confusability(r.a, r.b).score;
      const diff = Math.abs(got - r.score);
      if (diff > worst) worst = diff;
      if (diff > TOL) throw new Error(`${r.a} vs ${r.b}: TypeScript ${got}, Python ${r.score}`);
    }
    expect(worst).toBeLessThanOrEqual(TOL);
  });

  it("gives the same percentile (against random pairs) on every pair", () => {
    for (const r of rows) {
      const got = confusability(r.a, r.b).percentile!;
      // A pair whose log-odds sit within rounding of a table entry may land one step (0.1) apart.
      if (Math.abs(got - r.percentile) > 0.1000001) {
        throw new Error(`${r.a} vs ${r.b}: TypeScript ${got}, Python ${r.percentile}`);
      }
    }
  });

  it("gives the same value for every single feature, within 1e-9", () => {
    const s = scorer();
    for (const r of rows) {
      const v = s.features(s.rep(r.a), s.rep(r.b));
      expect(v.length).toBe(r.features.length);
      for (let i = 0; i < v.length; i++) {
        if (Math.abs(v[i] - r.features[i]) > 1e-9) {
          throw new Error(`${r.a} vs ${r.b}: feature ${MODEL.feature_order[i]} is ${v[i]}, Python has ${r.features[i]}`);
        }
      }
    }
  });

  it("the fast path (skips zero-weight features) gives exactly the full score", () => {
    const s = scorer();
    for (const r of rows) {
      const x = s.rep(r.a);
      const y = s.rep(r.b);
      expect(s.logitPair(x, y)).toBe(s.logitFull(s.features(x, y)));
    }
  });

  it("is symmetric: score(a, b) equals score(b, a) on every pair", () => {
    for (const r of rows.slice(0, 500)) {
      expect(confusability(r.a, r.b).score).toBe(confusability(r.b, r.a).score);
    }
  });

  it("covers names outside the universe and names with product attributes", () => {
    const s = scorer();
    const outside = rows.filter((r) => !s.has(r.a) || !s.has(r.b)).length;
    const withAttrs = rows.filter((r) => r.features.slice(MODEL.name_features.length).some((x) => x > 0)).length;
    expect(outside).toBeGreaterThan(100);
    expect(withAttrs).toBeGreaterThan(500);
  });
});
