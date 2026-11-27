import { describe, expect, it } from "vitest";
import { validateGtin } from "../src/core/scan/gs1";
import { gtin14FromNdc10, ndc10FromGtin, ndc10FromHyphenated, ndc11, ndcFormat, ndcReadings, upcaFromNdc10 } from "../src/core/scan/ndc";
import { readScan } from "../src/core/scan/read";

describe("NDC layouts", () => {
  it("splits 10 digits three ways", () => {
    expect(ndcReadings("0143923410").map((r) => r.ndc)).toEqual(["0143-9234-10", "01439-234-10", "01439-2341-0"]);
    expect(ndcReadings("7006981610").map((r) => r.ndc)).toEqual(["7006-9816-10", "70069-816-10", "70069-8161-0"]);
  });

  it("gives the product and package parts", () => {
    const [a, b, c] = ndcReadings("0143923410");
    expect(a).toMatchObject({ format: "4-4-2", product: "0143-9234", pack: "10" });
    expect(b).toMatchObject({ format: "5-3-2", product: "01439-234", pack: "10" });
    expect(c).toMatchObject({ format: "5-4-1", product: "01439-2341", pack: "0" });
  });

  it.each(["123456789", "12345678901", "12345abcde", ""])("refuses %j", (bad) => {
    expect(() => ndcReadings(bad)).toThrow();
  });

  it.each([
    ["0143-9234-10", "4-4-2", "0143923410", "00143923410"],
    ["70069-816-10", "5-3-2", "7006981610", "70069081610"],
    ["0409-1316-32", "4-4-2", "0409131632", "00409131632"],
    ["42658-160-05", "5-3-2", "4265816005", "42658016005"],
    ["12345-6789-0", "5-4-1", "1234567890", "12345678900"],
  ])("%s is %s, digits %s, 11-digit form %s", (ndc, format, ten, eleven) => {
    expect(ndcFormat(ndc)).toBe(format);
    expect(ndc10FromHyphenated(ndc)).toBe(ten);
    expect(ndc11(ndc)).toBe(eleven);
  });

  it.each(["0143-9234", "143-9234-10", "0143-92345-1", "01439-23-410", "0143923410", "0143-9234-100", "abcd-efgh-ij"])("%s is not a hyphenated NDC", (bad) => {
    expect(ndc10FromHyphenated(bad)).toBeNull();
    expect(ndcFormat(bad)).toBeNull();
    expect(ndc11(bad)).toBeNull();
  });
});

describe("NDC inside a GTIN", () => {
  it("builds a UPC-A: 3, the NDC, a check digit", () => {
    const upc = upcaFromNdc10("0143923410");
    expect(upc).toHaveLength(12);
    expect(upc.slice(0, 11)).toBe("30143923410");
    expect(validateGtin(upc).ok).toBe(true);
  });

  it("builds a GTIN-14: indicator, 03, the NDC, a check digit", () => {
    const g = gtin14FromNdc10("0143923410");
    expect(g).toHaveLength(14);
    expect(g.slice(0, 13)).toBe("0030143923410");
    expect(validateGtin(g).ok).toBe(true);
  });

  it("the UPC-A and the GTIN-14 of one NDC share a check digit", () => {
    for (const ten of ["0143923410", "7006981610", "0409131632", "0000000000", "9999999999"]) {
      expect(gtin14FromNdc10(ten).slice(-1)).toBe(upcaFromNdc10(ten).slice(-1));
    }
  });

  it.each(["0143923410", "7006981610", "0409131632", "1234567890", "0000000001"])("round-trips %s through UPC-A and GTIN-14", (ten) => {
    expect(ndc10FromGtin(upcaFromNdc10(ten))).toMatchObject({ ok: true, ndc10: ten, indicator: "0" });
    expect(ndc10FromGtin(gtin14FromNdc10(ten))).toMatchObject({ ok: true, ndc10: ten });
    // A decoder may report a UPC-A as an EAN-13 with a zero in front.
    expect(ndc10FromGtin("0" + upcaFromNdc10(ten))).toMatchObject({ ok: true, ndc10: ten });
  });

  it.each(["1", "3", "5"])("keeps the packaging indicator %s (a case, not a single vial)", (indicator) => {
    const g = gtin14FromNdc10("0143923410", indicator);
    expect(validateGtin(g).ok).toBe(true);
    expect(ndc10FromGtin(g)).toMatchObject({ ok: true, ndc10: "0143923410", indicator });
  });

  it("refuses a GTIN that is not a drug code", () => {
    expect(ndc10FromGtin("036000291452").ok).toBe(false); // a grocery UPC-A
    expect(ndc10FromGtin("4006381333931").ok).toBe(false); // an EAN-13 from Europe
    expect(ndc10FromGtin("96385074").ok).toBe(false); // too short
  });

  it("refuses a drug GTIN with a wrong check digit", () => {
    const g = gtin14FromNdc10("0143923410");
    const bad = g.slice(0, 13) + ((Number(g[13]) + 1) % 10);
    expect(ndc10FromGtin(bad).ok).toBe(false);
  });

  it("refuses bad input when building", () => {
    expect(() => gtin14FromNdc10("123")).toThrow();
    expect(() => upcaFromNdc10("123456789a")).toThrow();
    expect(() => gtin14FromNdc10("0143923410", "12")).toThrow();
  });
});

describe("readScan", () => {
  const today = new Date("2026-11-26T00:00:00Z");
  const ten = "0143923410";

  it("reads a UPC-A", () => {
    expect(readScan(upcaFromNdc10(ten), today)).toMatchObject({ ok: true, kind: "gtin", candidates: [ten] });
  });

  it("reads a GTIN-14", () => {
    expect(readScan(gtin14FromNdc10(ten), today)).toMatchObject({ ok: true, kind: "gtin", candidates: [ten], gtin14: gtin14FromNdc10(ten) });
  });

  it("reads a GS1 DataMatrix string with expiry and lot", () => {
    const r = readScan(`]d201${gtin14FromNdc10(ten)}17281231` + "10TEST02\u001d21PC1001", today);
    expect(r).toMatchObject({ ok: true, kind: "gs1", candidates: [ten], expiry: "2028-12-31", lot: "TEST02", serial: "PC1001" });
  });

  it("reads the bracket form", () => {
    expect(readScan(`(01)${gtin14FromNdc10(ten)}(10)A`, today)).toMatchObject({ ok: true, kind: "gs1", candidates: [ten], lot: "A" });
  });

  it("reads an NDC typed with hyphens", () => {
    expect(readScan("0143-9234-10", today)).toMatchObject({ ok: true, kind: "ndc", candidates: [ten] });
  });

  it("reads 10 digits typed with no hyphens", () => {
    expect(readScan(ten, today)).toMatchObject({ ok: true, kind: "ndc", candidates: [ten] });
  });

  it("an 11-digit NDC gives each way the padding zero could come out", () => {
    // 00143923410 can only lose its first zero.
    expect(readScan("00143923410", today)).toMatchObject({ ok: true, candidates: ["0143923410"] });
    // 70069081610 can only lose the zero in the product part.
    expect(readScan("70069081610", today)).toMatchObject({ ok: true, candidates: ["7006981610"] });
    // 00409013062 could lose the first zero or the one in the product part.
    const r = readScan("00409013062", today);
    expect(r.ok && r.candidates).toEqual(["0409013062", "0040913062"]);
  });

  it("refuses an 11-digit code with no zero to take out", () => {
    expect(readScan("12345678912", today).ok).toBe(false);
  });

  it.each([
    ["", "Nothing was scanned"],
    ["12345", "not a UPC-A"],
    ["0143-9234", "not an NDC"],
    ["036000291452", "does not carry an NDC"],
    ["301439234019", "Check digit"],
    ["hello world", "Unknown application identifier"],
  ])("refuses %j and says why", (text, why) => {
    const r = readScan(text, today);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(why);
  });

  it("refuses a GS1 string with no GTIN", () => {
    const r = readScan("10LOTONLY", today);
    expect(r.ok).toBe(false);
  });
});
