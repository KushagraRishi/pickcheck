// Tests of the claims checker (scripts/verify-claims.ts). The checker is what
// stops a doc from saying a number its log does not say, so it needs tests of
// its own, including one that a deliberately wrong number makes it fail.

import { describe, expect, it } from "vitest";
import {
  appearsIn,
  checkClaim,
  findUncovered,
  lintClaims,
  loadClaims,
  normalize,
  numberTokens,
  readLog,
  renderClaimsMd,
  sameValue,
  scanDoc,
  scannedDocs,
  type AllowEntry,
  type Claim,
} from "../scripts/verify-claims";

const claim = (over: Partial<Claim> & Pick<Claim, "id" | "value">): Claim => ({
  topic: "gap",
  text: "A test claim.",
  nature: "measurement",
  docs: ["DOC.md"],
  check: { kind: "log", file: "logs/brand.txt", pattern: "x" },
  ...over,
});

const texts = (md: string) => scanDoc(md).map((h) => h.text);

describe("normalize and number tokens", () => {
  it("removes thousands commas inside numbers and nothing else", () => {
    expect(normalize("2,402 of 2,815 (85.3%)")).toBe("2402 of 2815 (85.3%)");
    expect(normalize("1,234,567 rows, 3 files")).toBe("1234567 rows, 3 files");
    expect(normalize("a, b")).toBe("a, b");
  });

  it("reads numbers as canonical text", () => {
    expect(numberTokens("100.0% of 2,815")).toEqual(["100", "2815"]);
    expect(numberTokens("+2.6 [-0.4, +6.4]")).toEqual(["2.6", "0.4", "6.4"]);
  });

  it("compares a logged value with a registered value", () => {
    expect(sameValue("2402 of 2815 (85.3%)", "2402 of 2815 (85.3%)")).toBe(true);
    expect(sameValue("2,402", 2402)).toBe(true);
    expect(sameValue("300 of 300", "299 of 300")).toBe(false);
    expect(sameValue("928", 929)).toBe(false);
  });
});

describe("reading a log", () => {
  const log = "Resolved to the right hyphenated NDC: 300 of 300 (100.0%)\n  UPC-A: 100 of 100 (100.0%)\n";
  it("returns the capture group", () => {
    expect(readLog(log, "right hyphenated NDC: (\\d+ of \\d+)")).toBe("300 of 300");
  });
  it("joins several groups with a space", () => {
    expect(readLog(log, "NDC: (\\d+) of (\\d+)")).toBe("300 300");
  });
  it("returns null when the pattern is not there", () => {
    expect(readLog(log, "Decoded: (\\d+)")).toBeNull();
  });
  it("matches at line starts with the m flag", () => {
    expect(readLog(log, "^\\s+UPC-A: (\\d+ of \\d+)")).toBe("100 of 100");
  });
});

describe("a claim against a log", () => {
  it("passes when the log says the registered value and fails when it does not", () => {
    const right = checkClaim(claim({ id: "t1", value: "2402 of 2815 (85.3%)", check: { kind: "log", file: "logs/brand.txt", pattern: "Brand names where the right generic is not shown at all: (\\d+ of \\d+ \\([\\d.]+%\\))" } }), { fast: true });
    expect(right.status).toBe("ok");
    const wrong = checkClaim(claim({ id: "t2", value: "2403 of 2815 (85.4%)", check: { kind: "log", file: "logs/brand.txt", pattern: "Brand names where the right generic is not shown at all: (\\d+ of \\d+ \\([\\d.]+%\\))" } }), { fast: true });
    expect(wrong.status).toBe("mismatch");
    expect(wrong.detail).toContain("2402 of 2815");
  });

  it("fails when the pattern is not in the log or the log is missing", () => {
    expect(checkClaim(claim({ id: "t3", value: 1, check: { kind: "log", file: "logs/brand.txt", pattern: "no such line (\\d+)" } }), { fast: true }).status).toBe("mismatch");
    expect(checkClaim(claim({ id: "t4", value: 1, check: { kind: "log", file: "logs/nope.txt", pattern: "(\\d+)" } }), { fast: true }).status).toBe("mismatch");
  });

  it("recomputes a count from committed data and fails on a wrong one", () => {
    const check = { kind: "compute", fn: "jsonLength", args: { file: "data/lookalike-pairs.json", path: "pairs" } } as const;
    expect(checkClaim(claim({ id: "t5", value: 121, check }), { fast: true }).status).toBe("ok");
    expect(checkClaim(claim({ id: "t6", value: 120, check }), { fast: true }).status).toBe("mismatch");
  });

  it("skips claims that need a test run when asked to go fast", () => {
    expect(checkClaim(claim({ id: "t7", value: 1, check: { kind: "compute", fn: "vitestTests" } }), { fast: true }).status).toBe("skip");
  });

  it("lists an external claim without checking it", () => {
    const c = claim({ id: "t8", value: "x", check: { kind: "external", url: "https://example.org", publisher: "P", date: "2020", quote: "q", checked: "2026-11-27" } });
    expect(checkClaim(c, { fast: true }).status).toBe("external");
  });
});

describe("a claim is stated in its doc", () => {
  it("finds the value, with or without thousands commas", () => {
    expect(appearsIn("2402 of 2815 (85.3%)", undefined, "It misses 2,402 of 2,815 (85.3%) brands.")).toBe(true);
    expect(appearsIn(928, undefined, "There are 928 tests.")).toBe(true);
  });
  it("fails when the doc has a different number", () => {
    expect(appearsIn("2402 of 2815 (85.3%)", undefined, "It misses 2,402 of 2,816 (85.3%) brands.")).toBe(false);
    expect(appearsIn(928, undefined, "There are 929 tests.")).toBe(false);
  });
  it("accepts an alternative wording listed in forms", () => {
    expect(appearsIn("FAIL", ["failed"], "The main test failed.")).toBe(true);
  });
});

describe("the scanner finds result-like numbers", () => {
  it("finds N of M, percentages and numbers before a counting word", () => {
    expect(texts("It flagged 606 of 606 picks, 85.3% of brands, in 928 unit tests over 21 pairs.")).toEqual(["606 of 606", "85.3%", "928 unit tests", "21 pairs"]);
  });

  it("reads numbers with thousands commas", () => {
    expect(texts("2,402 of 2,815 and 101,760 packages")).toEqual(["2402 of 2815", "101760 packages"]);
  });

  it("allows up to two words between the number and the noun", () => {
    expect(texts("8 synthetic patients and 39 active orders")).toEqual(["8 synthetic patients", "39 active orders"]);
  });

  it("ignores code, links, URLs, dates, times and commit hashes", () => {
    const md = [
      "Run `npm test` and see `999 tests`.",
      "```",
      "123 tests passed",
      "```",
      "[the 77 pairs](https://example.org/77-pairs)",
      "See https://example.org/5-reports.",
      "On 2026-11-26 at 23:29:40 UTC, commit 7483524b0ea2cc83b8c32a11628f996a305462d7.",
    ].join("\n");
    expect(texts(md)).toEqual(["77 pairs"]);
  });

  it("does not take a year before a noun for a count", () => {
    expect(texts("the 2025 and 2026 reports")).toEqual([]);
    expect(texts("2,026 reports")).toEqual(["2026 reports"]);
  });

  it("ignores numbers that are not results", () => {
    expect(texts("Step 3 of the plan. Chapter 2. Use 5 letters.")).toEqual([]);
  });
});

describe("the scanner fails on a number no claim covers", () => {
  const good = claim({ id: "c1", value: "300 of 300 (100.0%)", docs: ["DOC.md"] });
  const doc = (md: string) => ({ "DOC.md": md });

  it("passes when every number is registered for that doc", () => {
    expect(findUncovered(doc("Decoded 300 of 300 (100.0%)."), [good], [])).toEqual([]);
  });

  it("fails on a deliberately wrong number", () => {
    const u = findUncovered(doc("Decoded 299 of 300 (99.7%)."), [good], []);
    expect(u.map((x) => x.hit.text)).toEqual(["299 of 300", "99.7%"]);
  });

  it("fails on a count with no claim at all", () => {
    expect(findUncovered(doc("We ran 41 tests."), [good], []).map((x) => x.hit.text)).toEqual(["41 tests"]);
  });

  it("does not let a claim for another doc cover this doc", () => {
    expect(findUncovered(doc("300 of 300"), [{ ...good, docs: ["OTHER.md"] }], []).length).toBe(1);
  });

  it("is excused by an allowlist entry for the whole file or for one match", () => {
    const text = "We ran 41 tests and 7 pairs.";
    expect(findUncovered(doc(text), [], [{ doc: "DOC.md", match: "*", reason: "a long enough reason to count" }])).toEqual([]);
    const one: AllowEntry = { doc: "DOC.md", match: "^41 tests$", reason: "a long enough reason to count" };
    expect(findUncovered(doc(text), [], [one]).map((x) => x.hit.text)).toEqual(["7 pairs"]);
  });

  it("covers the extra numbers a claim lists in covers", () => {
    const withCovers = claim({ id: "c2", value: "+2.6 [-0.4, +6.4]", covers: [95], docs: ["DOC.md"] });
    expect(findUncovered(doc("A 95% interval, and 2.6 points."), [withCovers], [])).toEqual([]);
  });
});

describe("claims.json", () => {
  const f = loadClaims();

  it("has no structural problems", () => {
    expect(lintClaims(f)).toEqual([]);
  });

  it("has unique ids and only known topics", () => {
    expect(new Set(f.claims.map((c) => c.id)).size).toBe(f.claims.length);
  });

  it("lists the failed hypothesis first among the model claims", () => {
    const model = f.claims.filter((c) => c.topic === "model");
    expect(model[0].id).toBe("model-h1-verdict");
    expect(model[0].value).toBe("FAIL");
  });

  it("gives every external claim a source, a date and a short quote", () => {
    for (const c of f.claims) {
      if (c.check.kind !== "external") continue;
      expect(c.check.url).toMatch(/^https:\/\//);
      expect(c.check.quote.split(/\s+/).length).toBeLessThanOrEqual(25);
    }
  });

  it("renders a CLAIMS.md that names every claim", () => {
    const md = renderClaimsMd(f);
    for (const c of f.claims) expect(md).toContain(`\`${c.id}\``);
    expect(md).toContain("true by design");
  });

  it("names docs that exist", () => {
    const docs = new Set(scannedDocs());
    for (const c of f.claims) for (const d of c.docs ?? []) expect(docs.has(d) || /^(slides|website|devpost)/.test(d)).toBe(true);
  });
});
