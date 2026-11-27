import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildGs1, catalog, checkScan, containerWord, createPackageIndex, describePackage, gtin14FromNdc10, ndcReadings, resolveNdc10, upcaFromNdc10, type PackageIndex, type PackagesFile } from "../src/core/guard";
import { patient, scanPatient } from "./helpers";

const ROOT = join(__dirname, "..");
let file: PackagesFile;
let index: PackageIndex;
const sheet = JSON.parse(readFileSync(join(ROOT, "data", "test-barcodes.json"), "utf8")).items as { id: string; ndc: string; generic: string; text: string; strength: string }[];
const item = (id: string) => sheet.find((i) => i.id === id)!;
const now = new Date("2026-11-26T12:00:00Z");

beforeAll(() => {
  file = JSON.parse(readFileSync(join(ROOT, "data", "packages.json"), "utf8"));
  index = createPackageIndex(file);
});

describe("the package index", () => {
  it("holds about 100,000 packages, injectables and oral solids only", () => {
    expect(index.size).toBeGreaterThan(90_000);
    expect(index.size).toBe((file.source as any).packages);
    expect(file.forms.every((f) => /^(injection|tablet|capsule)/.test(f))).toBe(true);
  });

  it("every package has a real layout, and its hyphenated NDC has 10 digits", () => {
    let n = 0;
    const formats = new Set<string>();
    index.each((p) => {
      n++;
      formats.add(p.format);
      if (n % 97 === 0) {
        expect(p.ndc.replace(/-/g, "")).toHaveLength(10);
        expect(p.ndc.startsWith(p.product + "-")).toBe(true);
        expect(catalog.get(p.generic), p.ndc).toBeDefined();
      }
    });
    expect(n).toBe(index.size);
    expect([...formats].sort()).toEqual(["4-4-2", "5-3-2", "5-4-1"]);
  });

  it.each(sheet.map((i) => [i.ndc, i.generic, i.strength] as const))("looks up %s as %s %s", (ndc, generic, strength) => {
    const p = index.byNdc(ndc)!;
    expect(p).toMatchObject({ ndc, generic, strength });
  });

  it("resolves 10 digits to the one layout that is a real package", () => {
    for (const i of sheet) {
      const ten = i.ndc.replace(/-/g, "");
      const r = resolveNdc10(ten, index);
      expect(r.readings).toHaveLength(3);
      expect(r.matches.map((m) => m.ndc)).toEqual([i.ndc]);
      // The other two layouts of the same digits are not real packages.
      const others = ndcReadings(ten).filter((x) => x.ndc !== i.ndc);
      for (const o of others) expect(index.byNdc(o.ndc), o.ndc).toBeNull();
    }
  });

  it("knows nothing about digits that are not in the list", () => {
    expect(index.resolve("0000000000")).toEqual([]);
    expect(index.byNdc("0000-0000-00")).toBeNull();
    expect(index.byNdc("not an ndc")).toBeNull();
  });

  it("keeps the container volume for liquids", () => {
    expect(index.byNdc(item("midazolam-2mg").ndc)?.containerMl).toBe(2);
    expect(index.byNdc(item("midazolam-50mg").ndc)?.containerMl).toBe(10);
    expect(index.byNdc(item("hydroxyzine-25mg").ndc)?.containerMl).toBeNull();
  });

  it("lists packages of one generic", () => {
    const v = index.forGeneric("vecuronium", 500);
    expect(v.length).toBeGreaterThan(5);
    expect(v.every((p) => p.generic === "vecuronium")).toBe(true);
    expect(index.forGeneric("vecuronium", 3)).toHaveLength(3);
    expect(index.forGeneric("not a drug")).toEqual([]);
  });

  it("no two packages in the index share their 10 digits", () => {
    const seen = new Set<string>();
    let shared = 0;
    index.each((p) => {
      const ten = p.ndc.replace(/-/g, "");
      if (seen.has(ten)) shared++;
      seen.add(ten);
    });
    expect(shared).toBe(0);
  });
});

describe("checkScan on the scenario patient", () => {
  const ctx = () => ({ index, catalog, patient: scanPatient(), now });

  it("a midazolam vial matches the order, and the dose fits one vial", () => {
    const v = checkScan(item("midazolam-2mg").text, ctx());
    expect(v.kind).toBe("match");
    if (v.kind !== "match") return;
    expect(v.headline).toBe("Scan matches: midazolam");
    expect(v.order.drug).toBe("midazolam");
    expect(v.dose).toMatchObject({ kind: "ok", units: 1, volumeMl: 2 });
    expect(v.lines[0]).toBe(`midazolam 2 mg/2 mL. NDC ${item("midazolam-2mg").ndc}.`);
    expect(v.lines[1]).toBe("Lot TEST01, expires 2028-12-31.");
  });

  it("a vecuronium vial does not match: 'This vial is vecuronium, not midazolam.'", () => {
    const v = checkScan(item("vecuronium-10mg").text, { ...ctx(), expected: "midazolam" });
    expect(v.kind).toBe("mismatch");
    if (v.kind !== "mismatch") return;
    expect(v.headline).toBe("This vial is vecuronium, not midazolam.");
    expect(v.expected).toBe("midazolam");
    expect(v.reasons.map((r) => r.code)).toEqual(["no_order", "class", "high_alert"]);
    expect(v.reasons[1].text).toBe("The order is for a benzodiazepine. This is a neuromuscular blocker.");
  });

  it("with no drug expected, a vial that is not on the orders is still a mismatch", () => {
    const v = checkScan(item("vecuronium-10mg").text, ctx());
    expect(v).toMatchObject({ kind: "mismatch", headline: "This vial is vecuronium. It is not on the orders.", expected: null });
  });

  it("a UPC-A is read the same way as a DataMatrix", () => {
    const v = checkScan(item("vecuronium-20mg").text, { ...ctx(), expected: "midazolam" });
    expect(v).toMatchObject({ kind: "mismatch", headline: "This vial is vecuronium, not midazolam." });
  });

  it("the right drug in a much bigger vial matches, with a dose caution", () => {
    const v = checkScan(item("midazolam-50mg").text, { ...ctx(), expected: "midazolam" });
    expect(v.kind).toBe("match");
    if (v.kind === "match") {
      expect(v.dose).toMatchObject({ kind: "caution", code: "many_doses_in_container" });
      expect(v.dose.text).toBe("This vial holds 25 times the dose. Draw up 0.4 mL.");
    }
  });

  it("a drug on the orders, but not the one being pulled, is a mismatch", () => {
    const ond = index.forGeneric("ondansetron", 1)[0];
    const v = checkScan(ond.ndc, { ...ctx(), expected: "midazolam" });
    expect(v).toMatchObject({ kind: "mismatch", expected: "midazolam" });
    if (v.kind === "mismatch") expect(v.reasons.map((r) => r.code)).not.toContain("no_order");
  });

  it("an expired vial is refused even when the drug is right", () => {
    const ten = item("midazolam-2mg").ndc.replace(/-/g, "");
    const v = checkScan(buildGs1({ gtin: gtin14FromNdc10(ten), expiry: "251031", lot: "OLD1" }), ctx());
    expect(v).toMatchObject({ kind: "expired", headline: "This vial expired on 2025-10-31.", expiry: "2025-10-31" });
  });

  it("a vial that expires today is still good", () => {
    const ten = item("midazolam-2mg").ndc.replace(/-/g, "");
    expect(checkScan(buildGs1({ gtin: gtin14FromNdc10(ten), expiry: "261126" }), ctx()).kind).toBe("match");
  });

  it("a wrong check digit is refused, not guessed", () => {
    const text = item("midazolam-2mg").text;
    const bad = text.replace(/\(01\)(\d{13})(\d)/, (_m, body, c) => `(01)${body}${(Number(c) + 1) % 10}`);
    const v = checkScan(bad, ctx());
    expect(v).toMatchObject({ kind: "invalid", headline: "Cannot read this barcode" });
    if (v.kind === "invalid") expect(v.error).toContain("Check digit");
  });

  it("a code that is not in the list is called unknown, with the digits shown", () => {
    const v = checkScan(upcaFromNdc10("0000000000"), ctx());
    expect(v.kind).toBe("unknown");
    if (v.kind === "unknown") expect(v.lines[0]).toBe("NDC digits 0000000000.");
  });

  it.each(["", "hello", "036000291452", "12345"])("garbage (%j) is invalid, not a crash", (text) => {
    expect(checkScan(text, ctx()).kind).toBe("invalid");
  });

  it("an NDC typed by hand works too", () => {
    expect(checkScan(item("midazolam-2mg").ndc, ctx()).kind).toBe("match");
    expect(checkScan(item("midazolam-2mg").ndc.replace(/-/g, ""), ctx()).kind).toBe("match");
  });

  it("with no patient, nothing can match", () => {
    expect(checkScan(item("midazolam-2mg").text, { index, catalog, patient: null, now }).kind).toBe("mismatch");
  });
});

describe("checkScan on other patients", () => {
  it("look-alike pair: hydralazine scanned when hydroxyzine is being pulled", () => {
    const v = checkScan(item("hydralazine-25mg").text, { index, catalog, patient: patient("pt-02-hip.json"), expected: "hydroxyzine", now });
    expect(v).toMatchObject({ kind: "mismatch", headline: "This tablet is hydrALAZINE, not hydrOXYzine." });
  });

  it("the right tablet matches and the dose is one tablet", () => {
    const v = checkScan(item("hydroxyzine-25mg").text, { index, catalog, patient: patient("pt-02-hip.json"), expected: "hydroxyzine", now });
    expect(v.kind).toBe("match");
    if (v.kind === "match") expect(v.dose).toMatchObject({ kind: "ok", units: 1 });
  });

  it("prednisolone scanned for a prednisone order is a mismatch", () => {
    const v = checkScan(item("prednisolone-5mg").text, { index, catalog, patient: patient("pt-07-chemo.json"), expected: "prednisone", now });
    expect(v).toMatchObject({ kind: "mismatch", headline: "This tablet is prednisoLONE, not predniSONE." });
  });

  it("heparin: both strengths match the drug; the units are compared, never mixed with mg", () => {
    const heart = patient("pt-03-heart.json");
    for (const id of ["heparin-1000", "heparin-10000"]) {
      const v = checkScan(item(id).text, { index, catalog, patient: heart, expected: "heparin", now });
      expect(v.kind, id).toBe("match");
      if (v.kind === "match") expect(v.dose.kind, id).not.toBe("refuse");
    }
  });

  it("a scan against an order on hold is a mismatch", () => {
    const heart = patient("pt-03-heart.json");
    const w = index.forGeneric("warfarin", 1)[0];
    const v = checkScan(w.ndc, { index, catalog, patient: heart, now });
    expect(v.kind).toBe("mismatch");
    if (v.kind === "mismatch") expect(v.reasons[0].code).toBe("no_order");
  });
});

describe("words for packages", () => {
  it.each([
    ["injection, solution", "vial"],
    ["injection, powder, lyophilized, for solution", "vial"],
    ["tablet, film coated", "tablet"],
    ["capsule", "capsule"],
    ["cream", "package"],
  ])("%s is a %s", (form, word) => {
    expect(containerWord(form)).toBe(word);
  });

  it("describes a package in one short line", () => {
    expect(describePackage(index.byNdc(item("midazolam-50mg").ndc)!, catalog)).toBe("midazolam 5 mg/mL, 10 mL");
    expect(describePackage(index.byNdc(item("vecuronium-10mg").ndc)!, catalog)).toBe("vecuronium 10 mg");
    expect(describePackage(index.byNdc(item("heparin-1000").ndc)!, catalog)).toBe("heparin 1000 units/mL, 2 mL");
  });
});
