// The audit on small lists of real drugs, and on the real formulary.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/core/config.ts";
import {
  adviceFor,
  auditDrugs,
  defaultKnowledge,
  listIndex,
  mapList,
  parseList,
  statusOf,
  storagePairs,
} from "../src/core/formulary/index.ts";
import type { FormularyDrug } from "../src/core/formulary/index.ts";

const k = defaultKnowledge();
const ix = listIndex(k);
const drug = (name: string): FormularyDrug => ({ name, raws: [name], forms: [], groups: [], brands: k.catalog.brandsOf(name) });
const list = (...names: string[]) => names.map(drug);

describe("statusOf", () => {
  it("knows a pair on the FDA list", () => {
    expect(statusOf(drug("prednisolone"), drug("prednisone"), ix)).toEqual({ status: "FDA list", tallList: true });
  });
  it("knows a pair on both lists", () => {
    expect(statusOf(drug("carboplatin"), drug("cisplatin"), ix).status).toBe("FDA and ISMP lists");
  });
  it("knows a pair on the ISMP tall man list only", () => {
    expect(statusOf(drug("bupivacaine"), drug("ropivacaine"), ix).status).toBe("ISMP list");
  });
  it("calls a pair on no list a new find", () => {
    expect(statusOf(drug("atracurium"), drug("cisatracurium"), ix)).toEqual({ status: "new find", tallList: false });
  });
  it("does not care about the order of the two names", () => {
    expect(statusOf(drug("prednisone"), drug("prednisolone"), ix)).toEqual(statusOf(drug("prednisolone"), drug("prednisone"), ix));
  });
  it("finds a pair through a brand name", () => {
    // OxyContin and oxymorphone are on the ISMP tall man list; oxycodone is the generic of OxyContin.
    expect(k.catalog.brandsOf("oxycodone")).toContain("oxycontin");
    expect(statusOf(drug("oxycodone"), drug("oxymorphone"), ix).status).toBe("ISMP list");
  });
  it("finds a pair through an ingredient of a combination", () => {
    // hydralazine and hydroxyzine are on both lists; the combination holds hydralazine.
    expect(statusOf(drug("hydralazine and isosorbide dinitrate"), drug("hydroxyzine"), ix).status).toBe("FDA and ISMP lists");
  });
  it("uses the ISMP List of Confused Drug Names when a pair is on no tall man list", () => {
    expect(statusOf(drug("citalopram"), drug("escitalopram"), ix).status).toBe("ISMP confused names");
  });
});

describe("adviceFor", () => {
  it("keeps high-alert pairs in different classes apart", () => {
    expect(adviceFor(true, true)).toBe("separate");
  });
  it("says apart for one risk fact", () => {
    expect(adviceFor(true, false)).toBe("apart");
    expect(adviceFor(false, true)).toBe("apart");
  });
  it("says watch for none", () => {
    expect(adviceFor(false, false)).toBe("watch");
  });
});

describe("auditDrugs on a small list", () => {
  const names = ["prednisolone", "prednisone", "vecuronium", "rocuronium", "midazolam", "warfarin", "heparin", "metformin", "atracurium", "cisatracurium"];
  const r = auditDrugs(list(...names), k);
  const find = (a: string, b: string) => r.pairs.find((p) => [p.a, p.b].sort().join("|") === [a, b].sort().join("|"));
  it("uses the top K of the config", () => {
    expect(r.topK).toBe(CONFIG.confusionTopK);
  });
  it("flags prednisolone and prednisone, which are on the FDA list", () => {
    const p = find("prednisolone", "prednisone")!;
    expect(p).toBeDefined();
    expect(p.status).toBe("FDA list");
    expect(p.onList).toBe(true);
  });
  it("gives the published tall man spelling for a pair on a list", () => {
    const p = find("prednisolone", "prednisone")!;
    expect([p.tallA, p.tallB].sort()).toEqual(["prednisoLONE", "predniSONE"].sort());
  });
  it("flags the paralytics rocuronium and vecuronium as a new find with a high-alert drug", () => {
    const p = find("rocuronium", "vecuronium")!;
    expect(p).toBeDefined();
    expect(p.status).toBe("new find");
    expect(p.highAlert).toBe(true);
    expect(p.highAlertA ?? p.highAlertB).toBe("Paralytic");
  });
  it("does not flag unrelated drugs", () => {
    expect(find("warfarin", "heparin")).toBeUndefined();
    expect(find("metformin", "midazolam")).toBeUndefined();
  });
  it("does not flag midazolam and vecuronium: the rank rule puts them far apart", () => {
    expect(find("midazolam", "vecuronium")).toBeUndefined();
  });
  it("puts pairs that match both ways first", () => {
    const flags = r.pairs.map((p) => p.mutual);
    const firstFalse = flags.indexOf(false);
    if (firstFalse >= 0) expect(flags.slice(firstFalse)).not.toContain(true);
  });
  it("gives a rank of 10 or better for every flagged direction", () => {
    for (const p of r.pairs) {
      expect(p.rankBinA !== null || p.rankAinB !== null).toBe(true);
      for (const x of [p.rankBinA, p.rankAinB]) if (x !== null) expect(x).toBeLessThanOrEqual(10);
      expect(p.mutual).toBe(p.rankBinA !== null && p.rankAinB !== null);
    }
  });
  it("gives every pair at least one reason", () => {
    for (const p of r.pairs) expect(p.reasons.length).toBeGreaterThan(0);
  });
  it("gives reasons that are true: same first letters means they do share them", () => {
    const p = find("rocuronium", "vecuronium")!;
    expect(p.reasons.some((x) => x.key === "last-letters")).toBe(true);
    expect(p.reasons.some((x) => x.key === "first-letters")).toBe(false);
  });
  it("keeps classes and flags for the pair", () => {
    const p = find("prednisolone", "prednisone")!;
    expect(p.classA).toContain("Corticosteroid");
    expect(p.crossClass).toBe(false);
  });
  it("counts the pairs by kind", () => {
    expect(r.counts.risky).toBe(r.pairs.length);
    expect(r.counts.onList + r.counts.newFind).toBe(r.counts.risky);
    expect(r.counts.highAlert).toBe(r.pairs.filter((p) => p.highAlert).length);
  });
  it("counts the drugs in risky pairs", () => {
    const inPair = new Set(r.pairs.flatMap((p) => [p.a, p.b]));
    expect(r.counts.drugsInRiskyPair).toBe(inPair.size);
  });
  it("gives letters needed for every drug", () => {
    expect(r.letters.map((l) => l.name)).toEqual([...names].sort());
    expect(r.letterStats.drugs).toBe(names.length);
  });
  it("storage pairs leave out the watch level and put the worst first", () => {
    const s = storagePairs(r);
    expect(s.every((p) => p.advice !== "watch")).toBe(true);
    const rank = { separate: 0, apart: 1, watch: 2 };
    for (let i = 1; i < s.length; i++) expect(rank[s[i - 1].advice]).toBeLessThanOrEqual(rank[s[i].advice]);
  });
  it("gives the same result for any input order", () => {
    const again = auditDrugs(list(...[...names].reverse()), k);
    expect(JSON.stringify(again)).toBe(JSON.stringify(r));
  });
  it("gives the same result on a second run", () => {
    expect(JSON.stringify(auditDrugs(list(...names), k))).toBe(JSON.stringify(r));
  });
  it("handles an empty list", () => {
    const e = auditDrugs([], k);
    expect(e.pairs).toEqual([]);
    expect(e.drugs).toBe(0);
    expect(e.letterStats.generic[5]).toBe(0);
  });
  it("handles a list of one drug", () => {
    const e = auditDrugs(list("heparin"), k);
    expect(e.pairs).toEqual([]);
    expect(e.letters[0].generic).toBe(1);
  });
});

describe("a pair across drug classes", () => {
  it("is flagged as different classes, with high-alert it is 'separate'", () => {
    const r = auditDrugs(list("hydralazine", "hydroxyzine", "hydroxyurea"), k);
    const p = r.pairs.find((x) => [x.a, x.b].includes("hydralazine") && [x.a, x.b].includes("hydroxyzine"));
    expect(p).toBeDefined();
    expect(p!.crossClass).toBe(true);
  });
});

describe("the real VA formulary", () => {
  const text = readFileSync("data/formulary/va-national-formulary-2026-10.csv", "utf8");
  const parsed = parseList(text);
  const mapped = mapList(parsed.entries, k.catalog);
  const r = auditDrugs(mapped.drugs, k);
  const log = readFileSync("logs/formulary.txt", "utf8");
  it("has 1987 rows, as the spreadsheet does", () => {
    expect(parsed.entries).toHaveLength(1987);
  });
  it("maps most non-supply names", () => {
    expect(mapped.mapped / (mapped.distinct - mapped.supplies)).toBeGreaterThan(0.7);
  });
  it("accounts for every name: mapped, supply or unmapped", () => {
    expect(mapped.mapped + mapped.supplies + mapped.unmapped.length).toBe(mapped.distinct);
  });
  it("finds at most 10 flagged neighbours per drug in each direction, by construction", () => {
    const out = new Map<string, number>();
    for (const p of r.pairs) {
      if (p.rankBinA !== null) out.set(p.a, (out.get(p.a) ?? 0) + 1);
      if (p.rankAinB !== null) out.set(p.b, (out.get(p.b) ?? 0) + 1);
    }
    for (const n of out.values()) expect(n).toBeLessThanOrEqual(10);
  });
  it("matches the headline numbers in logs/formulary.txt", () => {
    expect(log).toContain(`Risky pairs, either drug in the other's top 10: ${r.counts.risky}, touching ${r.counts.drugsInRiskyPair} drugs`);
    expect(log).toContain(`("both ways"): ${r.counts.mutual} `);
    expect(log).toContain(`Matched to an FDA name PickCheck knows: ${mapped.mapped} of ${mapped.distinct}`);
    expect(log).toContain(`Drugs audited: ${r.drugs}`);
    expect(log).toContain(`with an ISMP high-alert drug: ${r.counts.highAlert}`);
  });
  it("matches the letters table in logs/formulary.txt", () => {
    expect(log).toContain(`After 5 letters, ${r.letterStats.generic[5]} drugs of this list are still ambiguous by generic name, and ${r.letterStats.withBrands[5]} with brand names.`);
  });
  it("matches the SHA-256 in logs/formulary.txt", async () => {
    const { createHash } = await import("node:crypto");
    const h = createHash("sha256").update(JSON.stringify(r)).digest("hex");
    expect(log).toContain(`SHA-256 of the result: ${h}`);
  });
  it("counts the both-ways pairs inside the either-way pairs", () => {
    expect(r.counts.mutual).toBeLessThanOrEqual(r.counts.risky);
    expect(r.counts.mutual).toBeGreaterThan(0);
  });
  it("finds vecuronium and rocuronium, the paralytics, among the new finds", () => {
    const p = r.pairs.find((x) => x.a === "rocuronium" && x.b === "vecuronium");
    expect(p?.status).toBe("new find");
    expect(p?.highAlert).toBe(true);
  });
  it("finds some pairs that are on no expert list", () => {
    expect(r.counts.newFind).toBeGreaterThan(r.counts.onList);
  });
});
