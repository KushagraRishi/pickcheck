// How many letters until a drug is the only match.
import { describe, expect, it } from "vitest";
import { letterHistogram, lettersNeeded, letterStats } from "../src/core/formulary/letters.ts";

const d = (name: string, ...brands: string[]) => ({ name, brands });

describe("lettersNeeded, generic names", () => {
  it("needs one letter when the first letter is unique", () => {
    const r = lettersNeeded([d("heparin"), d("warfarin")]);
    expect(r.map((x) => x.generic)).toEqual([1, 1]);
  });
  it("needs more letters when drugs share a start", () => {
    const r = lettersNeeded([d("vecuronium"), d("verapamil"), d("warfarin")]);
    expect(r[0].generic).toBe(3); // "vec"
    expect(r[1].generic).toBe(3); // "ver"
    expect(r[2].generic).toBe(1);
  });
  it("counts the letters, not the position of the first difference", () => {
    const r = lettersNeeded([d("prednisolone"), d("prednisone")]);
    expect(r[0].generic).toBe(9);
    expect(r[1].generic).toBe(9);
  });
  it("is never unique when the name starts another drug's name", () => {
    const r = lettersNeeded([d("morphine"), d("morphine and naltrexone")]);
    expect(r[0].generic).toBeNull();
    expect(r[1].generic).toBe(9); // "morphine " with the space
  });
  it("is the same for any input order", () => {
    const list = [d("heparin"), d("hep"), d("hydralazine")];
    const a = lettersNeeded(list);
    const b = lettersNeeded([...list].reverse());
    const by = (xs: typeof a) => Object.fromEntries(xs.map((x) => [x.name, x.generic]));
    expect(by(a)).toEqual(by(b));
  });
  it("handles a single drug", () => {
    expect(lettersNeeded([d("heparin")])[0].generic).toBe(1);
  });
  it("handles an empty list", () => {
    expect(lettersNeeded([])).toEqual([]);
  });
});

describe("lettersNeeded, with brands", () => {
  it("a brand name can make a drug ambiguous sooner", () => {
    // "mid" starts midazolam, and also the brand "midamor" of amiloride
    const r = lettersNeeded([d("midazolam"), d("amiloride", "midamor")]);
    expect(r[0].generic).toBe(1);
    expect(r[0].withBrands).toBe(5);
  });
  it("does not change drugs no brand gets in the way of", () => {
    const r = lettersNeeded([d("heparin", "hepflush"), d("warfarin", "coumadin")]);
    expect(r[1].withBrands).toBe(1);
  });
  it("matches the start of an ingredient of a combination", () => {
    // typing "nal" finds naloxone through the combination "buprenorphine and naloxone"
    const r = lettersNeeded([d("naltrexone"), d("buprenorphine and naloxone")]);
    expect(r[0].generic).toBe(1);
    expect(r[0].withBrands).toBe(4);
  });
  it("a drug's own brands never make it ambiguous with itself", () => {
    const r = lettersNeeded([d("midazolam", "midazolam hcl", "versed")]);
    expect(r[0].withBrands).toBe(1);
  });
  it("is never smaller than the generic count", () => {
    const list = [d("midazolam", "versed"), d("vecuronium", "norcuron"), d("verapamil", "calan"), d("amiloride", "midamor")];
    for (const r of lettersNeeded(list)) {
      if (r.generic !== null && r.withBrands !== null) expect(r.withBrands).toBeGreaterThanOrEqual(r.generic);
    }
  });
  it("ignores the case of brand names", () => {
    const r = lettersNeeded([d("midazolam"), d("amiloride", "MIDAMOR")]);
    expect(r[0].withBrands).toBe(5);
  });
});

describe("letterStats", () => {
  const rows = [
    { name: "a", generic: 1, withBrands: 1 },
    { name: "b", generic: 3, withBrands: 4 },
    { name: "c", generic: 6, withBrands: 6 },
    { name: "d", generic: null, withBrands: null },
  ];
  it("counts the drugs still shared after k letters", () => {
    const s = letterStats(rows);
    expect(s.generic).toEqual({ 2: 3, 3: 2, 4: 2, 5: 2 });
    expect(s.withBrands).toEqual({ 2: 3, 3: 3, 4: 2, 5: 2 });
    expect(s.drugs).toBe(4);
  });
  it("shows the counts fall as letters are added", () => {
    const s = letterStats([{ name: "a", generic: 2, withBrands: 2 }, { name: "b", generic: 4, withBrands: 4 }]);
    expect(s.generic[2]).toBe(1);
    expect(s.generic[3]).toBe(1);
    expect(s.generic[4]).toBe(0);
  });
  it("never goes up with more letters", () => {
    const s = letterStats(lettersNeeded([d("vecuronium"), d("verapamil"), d("vera"), d("warfarin")]));
    for (const k of [2, 3, 4]) expect(s.generic[k + 1]).toBeLessThanOrEqual(s.generic[k]);
  });
});

describe("letterHistogram", () => {
  it("buckets drugs by letters needed and counts the never unique", () => {
    const h = letterHistogram(
      [
        { name: "a", generic: 1, withBrands: 1 },
        { name: "b", generic: 1, withBrands: 2 },
        { name: "c", generic: 20, withBrands: 3 },
        { name: "d", generic: null, withBrands: null },
      ],
      "generic",
      12,
    );
    expect(h.counts[1]).toBe(2);
    expect(h.counts[12]).toBe(1);
    expect(h.never).toBe(1);
    expect(h.counts.reduce((x, y) => x + y, 0) + h.never).toBe(4);
  });
});
