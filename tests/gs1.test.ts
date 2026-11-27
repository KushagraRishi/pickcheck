import { describe, expect, it } from "vitest";
import { GS, buildGs1, buildGs1Hri, gs1CheckDigit, gs1Date, parseGs1, validateGtin, withCheckDigit } from "../src/core/scan/gs1";

describe("GS1 check digit", () => {
  // Bodies and check digits of published example codes, plus cases worked by hand.
  it.each([
    ["03600029145", 2], // UPC-A 036000291452
    ["01234567890", 5], // UPC-A 012345678905
    ["400638133393", 1], // EAN-13 4006381333931
    ["629104150021", 3], // EAN-13 6291041500213
    ["9638507", 4], // GTIN-8 96385074
    ["0001234560001", 2], // GTIN-14 00012345600012
    ["1061414100073", 6], // worked by hand: weighted sum 64, so the check digit is 6
    ["0000000000000", 0],
    ["9999999999999", 7],
  ])("body %s has check digit %i", (body, check) => {
    expect(gs1CheckDigit(body)).toBe(check);
  });

  it("refuses anything that is not digits", () => {
    expect(() => gs1CheckDigit("12a4")).toThrow();
    expect(() => gs1CheckDigit("")).toThrow();
  });

  it("withCheckDigit appends it", () => {
    expect(withCheckDigit("03600029145")).toBe("036000291452");
  });

  it("catches every single wrong digit", () => {
    const good = "00301439234012";
    expect(validateGtin(good).ok).toBe(true);
    for (let i = 0; i < good.length; i++) {
      for (let d = 0; d < 10; d++) {
        if (String(d) === good[i]) continue;
        const bad = good.slice(0, i) + d + good.slice(i + 1);
        expect(validateGtin(bad).ok, bad).toBe(false);
      }
    }
  });
});

describe("validateGtin", () => {
  it.each([
    ["96385074", "GTIN-8"],
    ["036000291452", "UPC-A"],
    ["4006381333931", "EAN-13"],
    ["00012345600012", "GTIN-14"],
  ])("%s is a valid %s", (digits, kind) => {
    const r = validateGtin(digits);
    expect(r).toMatchObject({ ok: true, kind });
    if (r.ok) expect(r.gtin14).toBe(digits.padStart(14, "0"));
  });

  it("says what the last digit should have been", () => {
    const r = validateGtin("036000291453");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.expected).toBe(2);
      expect(r.error).toContain("should be 2");
    }
  });

  it.each(["", "12345", "1234567", "123456789", "1234567890", "12345678901", "123456789012345"])("refuses a wrong length: %s", (digits) => {
    expect(validateGtin(digits).ok).toBe(false);
  });

  it("refuses letters and spaces inside", () => {
    expect(validateGtin("03600029145X").ok).toBe(false);
    expect(validateGtin("0360 0029 1452").ok).toBe(false);
  });

  it("allows spaces around the code", () => {
    expect(validateGtin("  036000291452 ").ok).toBe(true);
  });
});

describe("gs1Date", () => {
  const today = new Date("2026-11-26T00:00:00Z");
  it.each([
    ["271231", "2027-12-31"],
    ["260101", "2026-01-01"],
    ["280229", "2028-02-29"], // leap year
    ["270200", "2027-02-28"], // day 00 means the last day of the month
    ["280200", "2028-02-29"],
    ["301100", "2030-11-30"],
    ["760101", "2076-01-01"], // 50 years ahead stays in this century
    ["770101", "1977-01-01"], // 51 years ahead means the last century
    ["000101", "2000-01-01"],
  ])("%s is %s", (yymmdd, iso) => {
    expect(gs1Date(yymmdd, today)).toBe(iso);
  });

  it.each(["271301", "270001", "270230", "2712", "27123a", "270431"])("refuses %s", (bad) => {
    expect(gs1Date(bad, today)).toBeNull();
  });

  it("moves the century window with the clock", () => {
    expect(gs1Date("990101", new Date("2051-01-01T00:00:00Z"))).toBe("2099-01-01");
    expect(gs1Date("000101", new Date("2051-01-01T00:00:00Z"))).toBe("2100-01-01");
  });
});

describe("parseGs1", () => {
  const today = new Date("2026-11-26T00:00:00Z");
  const gtin = "00301439234012";

  it("reads GTIN, expiry, lot and serial with a group separator", () => {
    const r = parseGs1(`01${gtin}1727123110LOT123${GS}21SER9`, today);
    expect(r).toMatchObject({ ok: true, gtin, expiry: "2027-12-31", lot: "LOT123", serial: "SER9" });
    expect(r.elements.map((e) => e.ai)).toEqual(["01", "17", "10", "21"]);
  });

  it("reads the bracket form", () => {
    const r = parseGs1(`(01)${gtin}(17)271231(10)LOT123(21)SER9`, today);
    expect(r).toMatchObject({ ok: true, gtin, expiry: "2027-12-31", lot: "LOT123", serial: "SER9" });
  });

  it.each(["]d2", "]C1", "]e0", "]Q3"])("drops the symbology identifier %s", (prefix) => {
    expect(parseGs1(`${prefix}01${gtin}10A1`, today)).toMatchObject({ ok: true, gtin, lot: "A1" });
  });

  it("accepts a leading FNC1 and a trailing separator", () => {
    expect(parseGs1(`${GS}01${gtin}10AB${GS}`, today)).toMatchObject({ ok: true, gtin, lot: "AB" });
  });

  it.each(["<GS>", "{GS}", "\\x1d"])("accepts the separator written as %s", (sep) => {
    expect(parseGs1(`01${gtin}10LOT1${sep}21S2`, today)).toMatchObject({ ok: true, lot: "LOT1", serial: "S2" });
  });

  it("a variable field at the end needs no separator", () => {
    expect(parseGs1(`01${gtin}21ONLYSERIAL`, today)).toMatchObject({ ok: true, serial: "ONLYSERIAL" });
  });

  it("fields can come in any order", () => {
    const r = parseGs1(`21S1${GS}10L1${GS}17271231` + `01${gtin}`, today);
    expect(r).toMatchObject({ ok: true, gtin, lot: "L1", serial: "S1", expiry: "2027-12-31" });
  });

  it("a lot that looks like an identifier is still the lot", () => {
    // "17" inside the lot must not be read as an expiry date.
    const r = parseGs1(`01${gtin}10AB17CD${GS}21X`, today);
    expect(r).toMatchObject({ ok: true, lot: "AB17CD", serial: "X" });
    expect(r.expiry).toBeUndefined();
  });

  it("steps over identifiers it does not use", () => {
    const r = parseGs1(`01${gtin}11250101` + `30${"12"}${GS}10L9`, today);
    expect(r).toMatchObject({ ok: true, gtin, lot: "L9" });
    expect(r.elements.map((e) => e.ai)).toEqual(["01", "11", "30", "10"]);
  });

  it("reports a bad check digit in (01)", () => {
    const r = parseGs1("0100301439234013", today);
    expect(r.ok).toBe(false);
    expect(r.gtin).toBeUndefined();
    expect(r.errors[0]).toContain("Check digit");
  });

  it("reports a GTIN that is cut short", () => {
    const r = parseGs1("01003014392340", today);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toContain("needs 14");
  });

  it("reports a date that cannot be", () => {
    const r = parseGs1(`01${gtin}17271340`, today);
    expect(r.ok).toBe(false);
    expect(r.gtin).toBe(gtin);
    expect(r.errors.join(" ")).toContain("not a date");
  });

  it("reports an unknown identifier and keeps what it had", () => {
    const r = parseGs1(`01${gtin}99ZZZ`, today);
    expect(r.ok).toBe(false);
    expect(r.gtin).toBe(gtin);
    expect(r.errors[0]).toContain("Unknown application identifier");
  });

  it("reports a lot that is too long", () => {
    const r = parseGs1(`01${gtin}10${"A".repeat(21)}`, today);
    expect(r.ok).toBe(false);
  });

  it("reports letters in a numeric field", () => {
    expect(parseGs1("01ABCDEFGHIJKLMN", today).ok).toBe(false);
    expect(parseGs1(`(01)${gtin}(17)27AB31`, today).ok).toBe(false);
  });

  it("reports an unknown identifier in the bracket form", () => {
    const r = parseGs1(`(01)${gtin}(99)X`, today);
    expect(r.ok).toBe(false);
    expect(r.gtin).toBe(gtin);
  });

  it.each(["", "   ", "hello", "(01)"])("gives an error, not a crash, for %j", (text) => {
    const r = parseGs1(text, today);
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("the first of two (01) fields wins", () => {
    const other = withCheckDigit("0030143923202");
    expect(parseGs1(`01${gtin}01${other}`, today).gtin).toBe(gtin);
  });
});

describe("buildGs1", () => {
  const today = new Date("2026-11-26T00:00:00Z");
  const parts = { gtin: "00301439234012", expiry: "281231", lot: "TEST01", serial: "PC1000" };

  it("round-trips through the parser", () => {
    expect(parseGs1(buildGs1(parts), today)).toMatchObject({ ok: true, gtin: parts.gtin, expiry: "2028-12-31", lot: "TEST01", serial: "PC1000" });
    expect(parseGs1(buildGs1Hri(parts), today)).toMatchObject({ ok: true, gtin: parts.gtin, expiry: "2028-12-31", lot: "TEST01", serial: "PC1000" });
  });

  it("puts a separator only between variable fields", () => {
    expect(buildGs1(parts)).toBe(`01003014392340121728123110TEST01${GS}21PC1000`);
    expect(buildGs1({ gtin: parts.gtin, lot: "L" })).toBe("010030143923401210L");
    expect(buildGs1({ gtin: parts.gtin })).toBe("0100301439234012");
  });
});
