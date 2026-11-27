// The report text: CSV safety, Markdown, and the plain-language rules.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditDrugs, csvCell, defaultKnowledge, highAlertText, lettersCsv, markdownReport, pairsCsv, parseCsv, rankText } from "../src/core/formulary/index.ts";
import type { FormularyDrug } from "../src/core/formulary/index.ts";

const k = defaultKnowledge();
const drug = (name: string): FormularyDrug => ({ name, raws: [name], forms: [], groups: [], brands: k.catalog.brandsOf(name) });
const r = auditDrugs(["prednisolone", "prednisone", "vecuronium", "rocuronium", "warfarin"].map(drug), k);

describe("csvCell", () => {
  it("leaves plain text alone", () => {
    expect(csvCell("heparin")).toBe("heparin");
  });
  it("quotes a comma", () => {
    expect(csvCell("a, b")).toBe('"a, b"');
  });
  it("doubles a quote", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
  it("quotes a line break", () => {
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("writes numbers, booleans and nothing", () => {
    expect(csvCell(3)).toBe("3");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
});

describe("pairsCsv", () => {
  const rows = parseCsv(pairsCsv(r)).filter((x) => x.length > 1);
  it("has a header and one row per pair", () => {
    expect(rows[0][0]).toBe("rank");
    expect(rows).toHaveLength(r.pairs.length + 1);
  });
  it("has the same number of cells in every row", () => {
    for (const row of rows) expect(row).toHaveLength(rows[0].length);
  });
  it("ranks from 1 in order", () => {
    expect(rows.slice(1).map((x) => x[0])).toEqual(r.pairs.map((_, i) => String(i + 1)));
  });
  it("can be read back: the names, ranks and score survive", () => {
    const first = rows[1];
    const col = (n: string) => rows[0].indexOf(n);
    expect(first[1]).toBe(r.pairs[0].a);
    expect(first[col("rank_of_b_in_a")]).toBe(String(r.pairs[0].rankBinA ?? ""));
    expect(first[col("both_ways")]).toBe(r.pairs[0].mutual ? "yes" : "no");
    expect(Number(first[col("score")])).toBeCloseTo(r.pairs[0].score, 6);
  });
  it("is the same on every run", () => {
    expect(pairsCsv(r)).toBe(pairsCsv(r));
  });
});

describe("lettersCsv", () => {
  it("has one row per drug", () => {
    expect(lettersCsv(r).trim().split("\n")).toHaveLength(r.drugs + 1);
  });
});

describe("rankText", () => {
  it("says the rank in each direction", () => {
    expect(rankText({ a: "x", b: "y", rankBinA: 2, rankAinB: 5, mutual: true })).toBe("y is number 2 for x, x is number 5 for y");
  });
  it("says one direction only", () => {
    expect(rankText({ a: "x", b: "y", rankBinA: null, rankAinB: 3, mutual: false })).toBe("x is number 3 for y");
  });
});

describe("highAlertText", () => {
  it("shows a label once when both drugs share it", () => {
    expect(highAlertText({ highAlertA: "Paralytic", highAlertB: "Paralytic" })).toBe("Paralytic");
  });
  it("shows two different labels", () => {
    expect(highAlertText({ highAlertA: "Opioid", highAlertB: "Insulin" })).toBe("Opioid; Insulin");
  });
  it("shows nothing when neither is high-alert", () => {
    expect(highAlertText({ highAlertA: null, highAlertB: null })).toBe("");
  });
});

describe("markdownReport", () => {
  const md = markdownReport(r, { title: "Test list" });
  it("has a title and the sections", () => {
    expect(md).toContain("# Cabinet audit: Test list");
    expect(md).toContain("## Numbers");
    expect(md).toContain("## Letters needed");
    expect(md).toContain("## Storage advice");
  });
  it("states the rank rule", () => {
    expect(md).toMatch(/one drug is among the 10 nearest names of the other/);
  });
  it("says the score is a ranking, not a chance", () => {
    expect(md).toMatch(/ranking, not a chance of error/);
  });
  it("lists a row for 2, 3, 4 and 5 letters", () => {
    for (const n of [2, 3, 4, 5]) expect(md).toContain(`| ${n} |`);
  });
  it("has no em or en dashes", () => {
    expect(md).not.toMatch(/[–—]/);
  });
});

describe("no em or en dashes in the audit's own files", () => {
  const files = [
    ...readdirSync("src/core/formulary").map((f) => join("src/core/formulary", f)),
    "scripts/audit-formulary.ts",
    "scripts/calibrate-threshold.ts",
    "logs/formulary.txt",
    "logs/threshold.txt",
    "docs/FORMULARY-AUDIT.md",
    "audit.html",
    "src/web/audit.ts",
    "src/web/audit.css",
    "src/core/confusable.ts",
    "scripts/build-neighbours.ts",
    "tests/confusable.test.ts",
    "data/formulary/parse_va.py",
  ];
  for (const f of files) {
    it(f, () => {
      expect(readFileSync(f, "utf8")).not.toMatch(/[–—]/);
    });
  }
});
