// The flag threshold: the rule, the grid, and the link between the log and the config.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/core/config.ts";
import { chooseThreshold, perName, recall, thresholdGrid, type SweepRow } from "../src/core/formulary/calibrate.ts";

const row = (threshold: number, flaggedKnown: number, perGenericName: number): SweepRow => ({
  threshold,
  flaggedKnown,
  totalKnown: 100,
  flaggedPairsGeneric: 0,
  flaggedPairsAll: 0,
  perGenericName,
  perAnyName: perGenericName,
});

describe("thresholdGrid", () => {
  const g = thresholdGrid();
  it("is sorted and has no repeats", () => {
    expect([...g].sort((a, b) => a - b)).toEqual(g);
    expect(new Set(g).size).toBe(g.length);
  });
  it("stays strictly between 0 and 1", () => {
    expect(g[0]).toBeGreaterThan(0);
    expect(g[g.length - 1]).toBeLessThan(1);
  });
  it("includes the old hand-set value 0.9", () => {
    expect(g).toContain(0.9);
  });
  it("is dense near 1, where the score saturates", () => {
    expect(g.filter((x) => x > 0.999).length).toBeGreaterThanOrEqual(10);
  });
  it("has no floating point noise in its values", () => {
    for (const x of g) expect(Number(x.toFixed(5))).toBe(x);
  });
});

describe("recall and perName", () => {
  it("is the share of known pairs flagged", () => {
    expect(recall({ flaggedKnown: 25, totalKnown: 100 })).toBe(0.25);
  });
  it("is 0 when there are no known pairs", () => {
    expect(recall({ flaggedKnown: 0, totalKnown: 0 })).toBe(0);
  });
  it("counts each flagged pair against two names", () => {
    expect(perName(50, 100)).toBe(1);
    expect(perName(0, 100)).toBe(0);
    expect(perName(5, 0)).toBe(0);
  });
});

describe("chooseThreshold", () => {
  const rows = [row(0.5, 90, 50), row(0.9, 70, 10), row(0.99, 40, 1.2), row(0.999, 25, 0.8), row(0.9999, 10, 0.2)];
  it("takes the highest recall inside the limit", () => {
    expect(chooseThreshold(rows, { maxFlagsPerDrug: 1 })!.threshold).toBe(0.999);
  });
  it("takes a lower threshold when the limit is looser", () => {
    expect(chooseThreshold(rows, { maxFlagsPerDrug: 2 })!.threshold).toBe(0.99);
  });
  it("accepts a row that sits exactly on the limit", () => {
    expect(chooseThreshold([row(0.9, 5, 1)], { maxFlagsPerDrug: 1 })!.threshold).toBe(0.9);
  });
  it("returns null when nothing meets the limit", () => {
    expect(chooseThreshold(rows, { maxFlagsPerDrug: 0.1 })).toBeNull();
  });
  it("breaks a tie in recall with the lower threshold", () => {
    expect(chooseThreshold([row(0.99, 10, 0.5), row(0.9, 10, 0.9)], { maxFlagsPerDrug: 1 })!.threshold).toBe(0.9);
  });
  it("does not depend on the order of the rows", () => {
    expect(chooseThreshold([...rows].reverse(), { maxFlagsPerDrug: 1 })!.threshold).toBe(0.999);
  });
});

describe("logs/threshold.txt", () => {
  const log = readFileSync("logs/threshold.txt", "utf8");
  it("explains why an absolute threshold was rejected", () => {
    expect(log).toMatch(/why an absolute score threshold was rejected/);
    expect(log).toMatch(/PART 1: THE ABSOLUTE THRESHOLD SWEEP \(rejected\)/);
  });
  it("keeps the sweep with the old value and the best row marked", () => {
    expect(log).toMatch(/<-- old value/);
    expect(log).toMatch(/<-- best under the budget/);
  });
  it("states the rank rule and that K is fixed by the pre-registration", () => {
    expect(log).toMatch(/PART 2: THE RANK RULE/);
    expect(log).toMatch(/K = 10 is fixed by the pre-registration/);
  });
  it("says the known-pair number is in-sample", () => {
    expect(log).toMatch(/in-sample/);
  });
  it("says every name flags 10 others by construction", () => {
    expect(log).toMatch(/every name flags 10 others by construction/);
  });
  it("labels the 2025+ numbers as after the fact and nothing was chosen from them", () => {
    expect(log).toMatch(/AFTER THE FACT, ON THE UNSEEN 2025\+ PAIRS \(nothing was chosen from them/);
  });
  it("reports the locked 14 of 21 and the same number through the product function", () => {
    expect(log).toMatch(/T1, unseen name-confusion pairs: frozen 14 of 21, product 14, exact 14/);
  });
  it("uses 879 known pre-2025 pairs, as the training data of the model", () => {
    expect(log).toContain("Known confusion pairs: 879");
  });
  it("sweeps thresholds before it reads any 2025+ file", () => {
    const src = readFileSync("scripts/calibrate-threshold.ts", "utf8");
    const chosen = src.indexOf("chooseThreshold(rows, RULE)");
    expect(chosen).toBeGreaterThan(0);
    expect(src.indexOf('TEST + "test_2025_results.json"')).toBeGreaterThan(chosen);
  });
  it("no longer has an absolute threshold in the config", () => {
    expect(Object.keys(CONFIG)).not.toContain("confusionFlag");
    expect(CONFIG.confusionTopK).toBe(10);
  });
});
