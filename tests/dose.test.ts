import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/core/config";
import { bestFit, checkDose, convert, fmt, parseDose, parseStrength, productFromRow, strengthLabel, unitInfo, type Product } from "../src/core/dose";

describe("units", () => {
  it.each([
    [1, "g", "mg", 1000],
    [500, "mcg", "mg", 0.5],
    [0.125, "mg", "mcg", 125],
    [2, "mg", "g", 0.002],
    [1, "kg", "g", 1000],
    [250, "ug", "mg", 0.25],
    [1, "L", "mL", 1000],
    [5000, "units", "unit", 5000],
    [1, "[iU]", "units", 1],
    [10, "[USP'U]", "units", 10],
    [20, "mEq", "meq", 20],
    [1, "mol", "mmol", 1000],
  ])("%d %s is %s in %d", (value, from, to, expected) => {
    expect(convert(value, from, to)).toBeCloseTo(expected, 9);
  });

  it.each([
    ["mg", "units"],
    ["mg", "mL"],
    ["mEq", "mg"],
    ["mmol", "mEq"],
    ["units", "mL"],
    ["tablet", "mg"],
    ["mg", "furlongs"],
  ])("never converts %s to %s", (from, to) => {
    expect(convert(1, from, to)).toBeNull();
  });

  it("knows nothing about made-up units", () => {
    expect(unitInfo("drops")).toBeNull();
    expect(unitInfo("%")).toBeNull();
  });
});

describe("parseDose", () => {
  it.each([
    ["2 mg", { value: 2, unit: "mg" }],
    ["0.5 mg", { value: 0.5, unit: "mg" }],
    [".5 mg", { value: 0.5, unit: "mg" }],
    ["650mg", { value: 650, unit: "mg" }],
    ["5,000 units", { value: 5000, unit: "units" }],
    ["5000 unit", { value: 5000, unit: "units" }],
    ["10 mEq", { value: 10, unit: "meq" }],
    ["50 mcg", { value: 50, unit: "mcg" }],
    ["2 g", { value: 2, unit: "g" }],
    ["1-2 mg", { value: 1, high: 2, unit: "mg" }],
    ["1 to 2 mg", { value: 1, high: 2, unit: "mg" }],
    ["15 mg/kg", { value: 15, unit: "mg", perKg: true }],
    ["50 mcg/hr", { value: 50, unit: "mcg", rate: true }],
    ["5 mcg/kg/min", { value: 5, unit: "mcg", perKg: true, rate: true }],
    ["0.4 mcg/kg/h", { value: 0.4, unit: "mcg", perKg: true, rate: true }],
    ["1 tablet", { value: 1, unit: "tablet" }],
    ["2 mg IV once", { value: 2, unit: "mg" }],
    ["  4   mg  ", { value: 4, unit: "mg" }],
  ])("reads %j", (text, dose) => {
    const r = parseDose(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.dose).toEqual(dose);
  });

  it.each(["", "   ", "mg", "two mg", "2", "2 puffs", "0 mg", "5-2 mg", "2 mg/banana", "-2 mg"])("refuses %j", (text) => {
    expect(parseDose(text).ok).toBe(false);
  });
});

describe("parseStrength", () => {
  it.each([
    ["5 mg/mL", { amount: 5, dim: "mass", per: "mL", perValue: 1 }],
    ["2 mg/2mL", { amount: 2, dim: "mass", per: "mL", perValue: 2 }],
    ["10 mg/1", { amount: 10, dim: "mass", per: "each", perValue: 1 }],
    ["5 mg/.1mL", { amount: 5, dim: "mass", per: "mL", perValue: 0.1 }],
    ["10 mg/.7mL", { amount: 10, dim: "mass", per: "mL", perValue: 0.7 }],
    ["125 ug/1", { amount: 0.125, dim: "mass", per: "each", perValue: 1 }],
    ["1 g/1", { amount: 1000, dim: "mass", per: "each", perValue: 1 }],
    ["100 [iU]/mL", { amount: 100, dim: "unit", per: "mL", perValue: 1 }],
    ["1000 [USP'U]/mL", { amount: 1000, dim: "unit", per: "mL", perValue: 1 }],
    ["5000 [USP'U]/.5mL", { amount: 5000, dim: "unit", per: "mL", perValue: 0.5 }],
    ["10 meq/1", { amount: 10, dim: "meq", per: "each", perValue: 1 }],
    ["1000 mg/100mL", { amount: 1000, dim: "mass", per: "mL", perValue: 100 }],
    ["1 g/L", { amount: 1000, dim: "mass", per: "mL", perValue: 1000 }],
    [".016 mg/mL", { amount: 0.016, dim: "mass", per: "mL", perValue: 1 }],
    ["25 ug/h", { amount: 0.025, dim: "mass", per: "other", perValue: 1 }],
    ["1 mg/g", { amount: 1, dim: "mass", per: "other", perValue: 1 }],
  ])("reads %s", (raw, want) => {
    expect(parseStrength(raw)).toMatchObject(want);
  });

  it.each(["", "5 mg", "5 mg/1; 325 mg/1", "1 g/100g; 2 g/100g", "abc", "5 [hp_C]/1", "0 mg/mL", "10 %/1", "5 mg/0mL"])("cannot read %j", (raw) => {
    expect(parseStrength(raw)).toBeNull();
  });
});

const tab = (strength: string): Product => ({ strength, form: "tablet" });
const cap = (strength: string): Product => ({ strength, form: "capsule, extended release" });
const inj = (strength: string, containerMl?: number): Product => ({ strength, form: "injection, solution", containerMl });
const powder = (strength: string): Product => ({ strength, form: "injection, powder, lyophilized, for solution" });

describe("checkDose on tablets and capsules", () => {
  it.each([
    ["25 mg", "25 mg/1", "ok", "fits", 1],
    ["50 mg", "25 mg/1", "ok", "fits", 2],
    ["12.5 mg", "25 mg/1", "ok", "fits", 0.5],
    ["100 mg", "25 mg/1", "ok", "fits", 4],
    ["37.5 mg", "25 mg/1", "ok", "fits", 1.5],
    ["0.125 mg", "125 ug/1", "ok", "fits", 1],
    ["250 mcg", ".125 mg/1", "ok", "fits", 2],
    ["1 g", "500 mg/1", "ok", "fits", 2],
    ["20 mEq", "10 meq/1", "ok", "fits", 2],
    ["30 mg", "25 mg/1", "caution", "not_whole_or_half", 1.2],
    ["125 mg", "25 mg/1", "flag", "too_many_units", 5],
    ["225 mg", "25 mg/1", "flag", "too_many_units", 9],
    ["250 mg", "25 mg/1", "flag", "tenfold_too_weak", 10],
    ["500 mg", "5 mg/1", "flag", "tenfold_too_weak", 100],
    ["2.5 mg", "25 mg/1", "flag", "tenfold_too_strong", 0.1],
    ["0.5 mg", "25 mg/1", "flag", "tenfold_too_strong", 0.02],
    ["5 mg", "25 mg/1", "flag", "less_than_half", 0.2],
    ["10 mg", "25 mg/1", "flag", "less_than_half", 0.4],
  ])("order %s, tablet %s: %s (%s)", (dose, strength, kind, code, units) => {
    const r = checkDose(dose, tab(strength));
    expect(r).toMatchObject({ kind, code });
    if (r.kind !== "refuse") expect(r.units).toBeCloseTo(units, 9);
  });

  it("names the form in the sentence", () => {
    expect((checkDose("50 mg", cap("25 mg/1")) as { text: string }).text).toBe("2 capsules.");
    expect((checkDose("25 mg", tab("25 mg/1")) as { text: string }).text).toBe("1 tablet.");
    expect((checkDose("12.5 mg", tab("25 mg/1")) as { text: string }).text).toBe("Half a tablet.");
  });

  it("says ten times in the ten-fold sentence", () => {
    expect((checkDose("250 mg", tab("25 mg/1")) as { text: string }).text).toContain("ten times");
    expect((checkDose("2.5 mg", tab("25 mg/1")) as { text: string }).text).toBe("One tablet is 10 times the dose. Check for a ten times error.");
  });

  it("checks a range at its upper end", () => {
    expect(checkDose({ value: 25, high: 50, unit: "mg" }, tab("25 mg/1"))).toMatchObject({ kind: "ok", units: 2 });
    expect(checkDose({ value: 25, high: 250, unit: "mg" }, tab("25 mg/1"))).toMatchObject({ kind: "flag", code: "tenfold_too_weak" });
  });

  it("a dose written as a count of tablets needs no math", () => {
    expect(checkDose("2 tablets", tab("25 mg/1"))).toMatchObject({ kind: "ok", units: 2 });
    expect(checkDose("12 tablets", tab("25 mg/1"))).toMatchObject({ kind: "flag", code: "tenfold_too_weak" });
  });

  it("the thresholds come from the config", () => {
    const edge = CONFIG.dose.maxUnits;
    expect(checkDose(`${25 * edge} mg`, tab("25 mg/1")).kind).toBe("ok");
    expect(checkDose(`${25 * (edge + 1)} mg`, tab("25 mg/1")).kind).toBe("flag");
    expect(checkDose(`${25 * CONFIG.dose.tenfold} mg`, tab("25 mg/1"))).toMatchObject({ code: "tenfold_too_weak" });
  });
});

describe("checkDose on vials and liquids", () => {
  it("one whole vial fits", () => {
    expect(checkDose("2 mg", inj("2 mg/2mL"))).toMatchObject({ kind: "ok", code: "fits", units: 1, volumeMl: 2 });
    expect(checkDose("10 mg", powder("10 mg/1"))).toMatchObject({ kind: "ok", code: "fits", units: 1 });
  });

  it("part of a vial is fine, and says how much to draw up", () => {
    const r = checkDose("2 mg", inj("5 mg/mL", 1));
    expect(r).toMatchObject({ kind: "ok", code: "partial_container", volumeMl: 0.4 });
    expect((r as { text: string }).text).toBe("Part of one vial. Draw up 0.4 mL.");
  });

  it("uses the package's container size when it is known", () => {
    // 5 mg/mL in a 10 mL vial holds 50 mg: 25 doses of 2 mg.
    const r = checkDose("2 mg", inj("5 mg/mL", 10));
    expect(r).toMatchObject({ kind: "caution", code: "many_doses_in_container" });
    expect((r as { text: string }).text).toBe("This vial holds 25 times the dose. Draw up 0.4 mL.");
  });

  it("with no container size, only the volume is checked", () => {
    expect(checkDose("2 mg", inj("5 mg/mL"))).toMatchObject({ kind: "ok", code: "fits", volumeMl: 0.4 });
  });

  it("flags a dose that needs many vials", () => {
    expect(checkDose("50 mg", powder("10 mg/1"))).toMatchObject({ kind: "flag", code: "too_many_units", units: 5 });
    expect(checkDose("100 mg", powder("10 mg/1"))).toMatchObject({ kind: "flag", code: "tenfold_too_weak", units: 10 });
    expect(checkDose("20 mg", inj("2 mg/2mL"))).toMatchObject({ kind: "flag", code: "tenfold_too_weak" });
  });

  it("flags a volume too small to draw up", () => {
    const r = checkDose("0.2 mg", inj("5 mg/mL"));
    expect(r).toMatchObject({ kind: "flag", code: "tiny_volume" });
    expect((r as { volumeMl: number }).volumeMl).toBeCloseTo(0.04, 9);
  });

  it("exactly the smallest volume is allowed", () => {
    expect(checkDose("0.5 mg", inj("5 mg/mL")).kind).toBe("ok");
  });

  it("does not flag a small volume for drugs measured in units", () => {
    // 6 units of U-100 insulin is 0.06 mL, drawn up in a syringe marked in units.
    expect(checkDose("6 units", inj("100 [iU]/mL"))).toMatchObject({ kind: "ok", volumeMl: 0.06 });
  });

  it("warns when a vial holds many doses of a unit-dosed drug", () => {
    expect(checkDose("5000 units", inj("10000 [USP'U]/mL", 10))).toMatchObject({ kind: "caution", code: "many_doses_in_container" });
    expect(checkDose("5000 units", inj("5000 [USP'U]/mL", 1))).toMatchObject({ kind: "ok", units: 1 });
  });

  it("a ten times stronger heparin vial gives half the volume, which a volume check alone cannot catch", () => {
    // Honest limit: 5000 units from 1000 units/mL is 5 mL; from 10000 units/mL it is 0.5 mL. Both are plausible volumes.
    expect(checkDose("5000 units", inj("1000 [USP'U]/mL")).kind).toBe("ok");
    expect(checkDose("5000 units", inj("10000 [USP'U]/mL")).kind).toBe("ok");
  });

  it("a dose in mL is checked against a liquid", () => {
    expect(checkDose("2 mL", inj("5 mg/mL", 2))).toMatchObject({ kind: "ok", units: 1 });
    expect(checkDose("30 mL", inj("5 mg/mL", 2))).toMatchObject({ kind: "flag", code: "tenfold_too_weak" });
  });

  it("an oral liquid reports the volume", () => {
    expect(checkDose("4 mg", { strength: "2 mg/mL", form: "syrup" })).toMatchObject({ kind: "ok", volumeMl: 2 });
  });
});

describe("checkDose refuses to guess", () => {
  it.each([
    [null, tab("25 mg/1"), "no_dose"],
    [undefined, tab("25 mg/1"), "no_dose"],
    ["", tab("25 mg/1"), "no_dose"],
    ["some", tab("25 mg/1"), "bad_dose"],
    ["2 puffs", tab("25 mg/1"), "bad_dose"],
    ["15 mg/kg", tab("325 mg/1"), "per_kg"],
    ["50 mcg/hr", inj("50 ug/mL"), "rate"],
    ["5 mcg/kg/min", inj("10 mg/mL"), "per_kg"],
    ["5 mg", tab("5 mg/1; 325 mg/1"), "combination"],
    ["5 mg", tab("5 [hp_C]/1"), "no_strength"],
    ["5 mg", { strength: "1 mg/g", form: "cream" }, "form"],
    ["25 mcg", { strength: "25 ug/h", form: "patch, extended release" }, "form"],
    ["2 mg", inj("100 [iU]/mL"), "unit_mismatch"],
    ["10 units", inj("5 mg/mL"), "unit_mismatch"],
    ["10 mEq", tab("750 mg/1"), "unit_mismatch"],
    ["5 mL", tab("25 mg/1"), "unit_mismatch"],
    ["1 tablet", inj("5 mg/mL"), "unit_mismatch"],
    ["10 mmol", inj("2 meq/mL"), "unit_mismatch"],
  ] as const)("order %j against %j: refused (%s)", (dose, product, code) => {
    const r = checkDose(dose, product);
    expect(r).toMatchObject({ kind: "refuse", code });
    expect(r.text).toContain("not checked");
  });

  it("says which kinds of unit could not be compared", () => {
    expect(checkDose("2 mg", inj("100 [iU]/mL")).text).toBe("The order is in weight (mg). This product is in units. These cannot be compared, so the dose was not checked.");
  });
});

describe("bestFit", () => {
  const midazolam = ["1 mg/mL|injection", "10 mg/2mL|injection, solution", "2 mg/2mL|injection, solution", "5 mg/5mL|injection, solution", "5 mg/mL|injection"].map(productFromRow);

  it("picks the product that gives the dose in one whole unit", () => {
    expect(bestFit("2 mg", midazolam)?.product.strength).toBe("2 mg/2mL");
    expect(bestFit("5 mg", midazolam)?.product.strength).toBe("5 mg/5mL");
    expect(bestFit("10 mg", midazolam)?.product.strength).toBe("10 mg/2mL");
  });

  it("prefers a fit over a flag", () => {
    const tabs = ["5 mg/1|tablet", "100 mg/1|tablet"].map(productFromRow);
    expect(bestFit("10 mg", tabs)?.product.strength).toBe("5 mg/1");
    expect(bestFit("100 mg", tabs)?.product.strength).toBe("100 mg/1");
  });

  it("returns null when nothing can be compared", () => {
    expect(bestFit("10 units", midazolam)).toBeNull();
    expect(bestFit("2 mg", [])).toBeNull();
    expect(bestFit("15 mg/kg", midazolam)).toBeNull();
  });
});

describe("labels", () => {
  it.each([
    ["5 mg/mL", "5 mg/mL"],
    ["10 mg/1", "10 mg"],
    ["2 mg/2mL", "2 mg/2 mL"],
    ["5 mg/.1mL", "5 mg/0.1 mL"],
    ["100 [iU]/mL", "100 units/mL"],
    ["1000 [USP'U]/mL", "1000 units/mL"],
    ["125 ug/1", "125 mcg"],
  ])("%s is shown as %s", (raw, label) => {
    expect(strengthLabel(raw)).toBe(label);
  });

  it("splits a strengths row on the last bar", () => {
    expect(productFromRow("5 mg/mL|injection, solution")).toEqual({ strength: "5 mg/mL", form: "injection, solution" });
    expect(productFromRow("5 mg/1; 325 mg/1|tablet")).toEqual({ strength: "5 mg/1; 325 mg/1", form: "tablet" });
  });

  it("numbers in sentences have no long tails", () => {
    expect(fmt(0.4)).toBe("0.4");
    expect(fmt(16.666666)).toBe("16.67");
    expect(fmt(0.0625)).toBe("0.063");
    expect(fmt(166.67)).toBe("167");
    expect(fmt(2)).toBe("2");
  });
});
