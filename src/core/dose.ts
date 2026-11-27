// Dose check: does the ordered dose make sense with the product that was picked?
//
// It compares the dose on the order ("2 mg") with the strength of a real
// product from the FDA NDC directory ("5 mg/mL", "10 mg/1"). It flags a pick
// that would need too many units, or one that is ten times off. When the
// units cannot be compared (mg against units, a dose per kg, a rate), it
// refuses to guess and says so.

import { CONFIG } from "./config";

export type Dimension = "mass" | "unit" | "meq" | "mmol" | "volume" | "count";

interface UnitInfo {
  dim: Dimension;
  /** Multiplier to the base unit: mg, unit, mEq, mmol, mL, each. */
  factor: number;
  /** Plain name to show. */
  label: string;
}

const UNITS: Record<string, UnitInfo> = {
  kg: { dim: "mass", factor: 1e6, label: "kg" },
  g: { dim: "mass", factor: 1e3, label: "g" },
  gm: { dim: "mass", factor: 1e3, label: "g" },
  gram: { dim: "mass", factor: 1e3, label: "g" },
  grams: { dim: "mass", factor: 1e3, label: "g" },
  mg: { dim: "mass", factor: 1, label: "mg" },
  mcg: { dim: "mass", factor: 1e-3, label: "mcg" },
  ug: { dim: "mass", factor: 1e-3, label: "mcg" },
  "µg": { dim: "mass", factor: 1e-3, label: "mcg" },
  "μg": { dim: "mass", factor: 1e-3, label: "mcg" },
  microgram: { dim: "mass", factor: 1e-3, label: "mcg" },
  micrograms: { dim: "mass", factor: 1e-3, label: "mcg" },
  ng: { dim: "mass", factor: 1e-6, label: "ng" },
  unit: { dim: "unit", factor: 1, label: "units" },
  units: { dim: "unit", factor: 1, label: "units" },
  u: { dim: "unit", factor: 1, label: "units" },
  iu: { dim: "unit", factor: 1, label: "units" },
  "[iu]": { dim: "unit", factor: 1, label: "units" },
  "[usp'u]": { dim: "unit", factor: 1, label: "units" },
  meq: { dim: "meq", factor: 1, label: "mEq" },
  mmol: { dim: "mmol", factor: 1, label: "mmol" },
  mol: { dim: "mmol", factor: 1000, label: "mol" },
  l: { dim: "volume", factor: 1000, label: "L" },
  ml: { dim: "volume", factor: 1, label: "mL" },
  cc: { dim: "volume", factor: 1, label: "mL" },
  ul: { dim: "volume", factor: 1e-3, label: "mcL" },
  tablet: { dim: "count", factor: 1, label: "tablets" },
  tablets: { dim: "count", factor: 1, label: "tablets" },
  tab: { dim: "count", factor: 1, label: "tablets" },
  tabs: { dim: "count", factor: 1, label: "tablets" },
  capsule: { dim: "count", factor: 1, label: "capsules" },
  capsules: { dim: "count", factor: 1, label: "capsules" },
  cap: { dim: "count", factor: 1, label: "capsules" },
  caps: { dim: "count", factor: 1, label: "capsules" },
};

const DIM_WORD: Record<Dimension, string> = {
  mass: "weight (mg)",
  unit: "units",
  meq: "mEq",
  mmol: "mmol",
  volume: "volume (mL)",
  count: "a count",
};

export function unitInfo(unit: string): UnitInfo | null {
  return UNITS[unit.trim().toLowerCase()] ?? null;
}

/** Converts a value between two units of the same kind. Returns null when they are not the same kind. */
export function convert(value: number, from: string, to: string): number | null {
  const a = unitInfo(from);
  const b = unitInfo(to);
  if (!a || !b || a.dim !== b.dim) return null;
  return (value * a.factor) / b.factor;
}

export interface OrderDose {
  value: number;
  /** Upper end of a range ("1 to 2 mg"). */
  high?: number;
  unit: string;
  /** Dose per kg of body weight. */
  perKg?: boolean;
  /** A rate, such as mcg per minute or units per hour. */
  rate?: boolean;
}

export type DoseParse = { ok: true; dose: OrderDose } | { ok: false; error: string };

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?`;

function toNumber(s: string): number {
  return Number(s.replace(/,/g, ""));
}

/** Reads a dose as written: "2 mg", "5,000 units", "1-2 mg", "15 mg/kg", "50 mcg/hr". */
export function parseDose(text: string): DoseParse {
  const t = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return { ok: false, error: "No dose." };
  const m = t.match(new RegExp(`^(${NUM})(?:\\s*(?:-|to)\\s*(${NUM}))?\\s*([a-zµμ\\[\\]']+)((?:\\s*/\\s*[a-z0-9.]+)*)`));
  if (!m || m[1] === "") return { ok: false, error: `Cannot read the dose "${text.trim()}".` };
  const value = toNumber(m[1]);
  const high = m[2] ? toNumber(m[2]) : undefined;
  const unit = m[3];
  if (!unitInfo(unit)) return { ok: false, error: `Unknown dose unit "${unit}".` };
  if (!(value > 0) || (high !== undefined && !(high >= value))) return { ok: false, error: `Cannot read the dose "${text.trim()}".` };
  const per = m[4].split("/").map((s) => s.trim()).filter(Boolean);
  const dose: OrderDose = { value, unit: unitInfo(unit)!.label === "units" ? "units" : unit };
  if (high !== undefined && high !== value) dose.high = high;
  for (const p of per) {
    if (p === "kg") dose.perKg = true;
    else if (/^(\d+\s*)?(h|hr|hour|hours|min|minute|minutes|day|d)$/.test(p)) dose.rate = true;
    else if (p === "dose") continue;
    else return { ok: false, error: `Cannot read the dose "${text.trim()}".` };
  }
  return { ok: true, dose };
}

export interface Strength {
  /** Amount of drug in the numerator, in its base unit. */
  amount: number;
  dim: Dimension;
  /** Unit as printed, for messages. */
  unit: string;
  /** What the amount is in: one tablet or vial ("each"), a volume in mL, or something we do not handle. */
  per: "each" | "mL" | "other";
  /** Size of the denominator: 1 for "/1" and "/mL", 2 for "/2mL". */
  perValue: number;
  raw: string;
}

/** Reads an FDA strength: "5 mg/mL", "2 mg/2mL", "10 mg/1", "100 [iU]/mL", "5 mg/.1mL". */
export function parseStrength(raw: string): Strength | null {
  const s = raw.trim();
  if (!s || s.includes(";")) return null;
  const m = s.match(/^(\d*\.?\d+(?:e[+-]?\d+)?)\s*([^\s/]+)\s*\/\s*(\d*\.?\d+)?\s*([^\s]*)$/i);
  if (!m) return null;
  const info = unitInfo(m[2]);
  if (!info || info.dim === "count") return null;
  const value = Number(m[1]);
  if (!(value > 0)) return null;
  const denNumber = m[3] !== undefined ? Number(m[3]) : 1;
  const denUnit = m[4].toLowerCase();
  let per: Strength["per"];
  let perValue = denNumber;
  if (denUnit === "" && m[3] !== undefined) per = denNumber === 1 ? "each" : "other";
  else if (denUnit === "ml") per = "mL";
  else if (denUnit === "l") {
    per = "mL";
    perValue = denNumber * 1000;
  } else per = "other";
  if (!(perValue > 0)) return null;
  return { amount: value * info.factor, dim: info.dim, unit: info.label, per, perValue, raw: s };
}

export interface Product {
  /** FDA strength text. */
  strength: string;
  /** FDA dosage form, lowercase. */
  form: string;
  /** Volume of one container in mL, when the package says. */
  containerMl?: number | null;
}

export type DoseCode =
  | "fits"
  | "partial_container"
  | "many_doses_in_container"
  | "not_whole_or_half"
  | "too_many_units"
  | "tenfold_too_weak"
  | "tenfold_too_strong"
  | "less_than_half"
  | "tiny_volume";

export type RefuseCode =
  | "no_dose"
  | "bad_dose"
  | "per_kg"
  | "rate"
  | "combination"
  | "no_strength"
  | "form"
  | "unit_mismatch";

export type DoseResult =
  | {
      kind: "ok" | "caution" | "flag";
      code: DoseCode;
      /** Tablets, capsules or containers needed for the dose. */
      units?: number;
      /** Volume to draw up, in mL. */
      volumeMl?: number;
      text: string;
    }
  | { kind: "refuse"; code: RefuseCode; text: string };

const round = (n: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};
/** Number for a sentence: no long tails, no trailing zeros. */
export const fmt = (n: number) => (n >= 100 ? String(Math.round(n)) : String(round(n, n < 0.1 ? 3 : 2)));
const plural = (n: number, word: string) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function unitWord(form: string): "tablet" | "capsule" | "vial" | null {
  if (/^tablet/.test(form)) return "tablet";
  if (/^capsule/.test(form)) return "capsule";
  if (/^injection/.test(form) || /for (solution|suspension)/.test(form)) return "vial";
  return null;
}

/** Checks one dose against one product. Never guesses across unit kinds. */
export function checkDose(doseInput: OrderDose | string | null | undefined, product: Product): DoseResult {
  if (doseInput === null || doseInput === undefined || doseInput === "") {
    return { kind: "refuse", code: "no_dose", text: "The order has no dose, so the dose was not checked." };
  }
  let dose: OrderDose;
  if (typeof doseInput === "string") {
    const p = parseDose(doseInput);
    if (!p.ok) return { kind: "refuse", code: "bad_dose", text: `${p.error} The dose was not checked.` };
    dose = p.dose;
  } else dose = doseInput;
  if (dose.perKg) return { kind: "refuse", code: "per_kg", text: "The dose is per kg of body weight. Without the weight, the dose was not checked." };
  if (dose.rate) return { kind: "refuse", code: "rate", text: "The dose is a rate over time. The dose was not checked." };
  const dInfo = unitInfo(dose.unit);
  if (!dInfo || !(dose.value > 0)) return { kind: "refuse", code: "bad_dose", text: "Cannot read the dose. The dose was not checked." };

  if (product.strength.includes(";")) {
    return { kind: "refuse", code: "combination", text: "This product has more than one drug in it. The dose was not checked." };
  }
  const st = parseStrength(product.strength);
  if (!st) return { kind: "refuse", code: "no_strength", text: `Cannot read the strength "${product.strength}". The dose was not checked.` };
  if (st.per === "other") {
    return { kind: "refuse", code: "form", text: `The strength "${product.strength}" is not per tablet, vial or mL. The dose was not checked.` };
  }
  const word = unitWord(product.form);
  const C = CONFIG.dose;
  // A range is checked at its upper end, the largest amount that could be given.
  const amountValue = dose.high ?? dose.value;

  // A dose written as a count of tablets needs no math.
  if (dInfo.dim === "count") {
    if (st.per !== "each" || (word !== "tablet" && word !== "capsule")) {
      return { kind: "refuse", code: "unit_mismatch", text: "The order counts tablets or capsules. This product is not one. The dose was not checked." };
    }
    return solidResult(amountValue, word);
  }

  // A dose written as a volume can only be checked against a liquid.
  if (dInfo.dim === "volume") {
    if (st.per !== "mL") {
      return { kind: "refuse", code: "unit_mismatch", text: "The order is a volume in mL. This product is not a liquid measured in mL. The dose was not checked." };
    }
    return liquidResult(amountValue * dInfo.factor, product, st, word);
  }

  if (dInfo.dim !== st.dim) {
    return {
      kind: "refuse",
      code: "unit_mismatch",
      text: `The order is in ${DIM_WORD[dInfo.dim]}. This product is in ${DIM_WORD[st.dim]}. These cannot be compared, so the dose was not checked.`,
    };
  }
  const doseBase = amountValue * dInfo.factor;

  if (st.per === "each") {
    const units = doseBase / st.amount;
    if (word === "tablet" || word === "capsule") return solidResult(units, word);
    return containerResult(units, undefined, "vial");
  }
  // Liquid: amount per perValue mL.
  const volume = doseBase / (st.amount / st.perValue);
  return liquidResult(volume, product, st, word);

  function solidResult(units: number, w: "tablet" | "capsule"): DoseResult {
    if (units >= C.tenfold) {
      return { kind: "flag", code: "tenfold_too_weak", units, text: `This dose needs ${plural(round(units), w)}. That is 10 or more. Check for a ten times error.` };
    }
    if (units > C.maxUnits) return { kind: "flag", code: "too_many_units", units, text: `This dose needs ${plural(round(units), w)}. That is a lot for one dose.` };
    if (units <= 1 / C.tenfold + 1e-12) {
      return { kind: "flag", code: "tenfold_too_strong", units, text: `One ${w} is ${fmt(1 / units)} times the dose. Check for a ten times error.` };
    }
    if (units < C.smallestSolidFraction && !near(units, C.smallestSolidFraction)) {
      return { kind: "flag", code: "less_than_half", units, text: `The dose is less than half a ${w}. This strength is too high.` };
    }
    const halves = units / C.smallestSolidFraction;
    if (!near(halves, Math.round(halves))) {
      return { kind: "caution", code: "not_whole_or_half", units, text: `The dose is ${fmt(units)} ${w}s. That is not a whole or a half ${w}.` };
    }
    return { kind: "ok", code: "fits", units, text: near(units, 0.5) ? `Half a ${w}.` : `${plural(units, w)}.` };
  }

  function containerResult(units: number, volumeMl: number | undefined, w: string): DoseResult {
    const vol = volumeMl !== undefined ? ` Draw up ${fmt(volumeMl)} mL.` : "";
    if (units >= C.tenfold) {
      return { kind: "flag", code: "tenfold_too_weak", units, volumeMl, text: `This dose needs ${plural(round(units, 1), w)}. That is 10 or more. Check for a ten times error.` };
    }
    if (units > C.maxUnits) return { kind: "flag", code: "too_many_units", units, volumeMl, text: `This dose needs ${plural(round(units, 1), w)}. That is a lot for one dose.` };
    if (units <= 1 / C.manyDosesInContainer + 1e-12) {
      return {
        kind: "caution",
        code: "many_doses_in_container",
        units,
        volumeMl,
        text: `This ${w} holds ${fmt(1 / units)} times the dose.${vol || " Take only the dose."}`,
      };
    }
    if (near(units, Math.round(units))) return { kind: "ok", code: "fits", units, volumeMl, text: `${plural(Math.round(units), w)}.${vol}` };
    if (units < 1) return { kind: "ok", code: "partial_container", units, volumeMl, text: `Part of one ${w}.${vol}` };
    return { kind: "ok", code: "partial_container", units, volumeMl, text: `${plural(Math.ceil(units), w)}, with some left over.${vol}` };
  }

  function liquidResult(volume: number, p: Product, s: Strength, w: string | null): DoseResult {
    // Drugs measured in units (insulin, heparin) are drawn up in syringes marked in units,
    // so a small volume is normal for them and is not flagged.
    if (s.dim !== "unit" && volume < C.minVolumeMl && !near(volume, C.minVolumeMl)) {
      return {
        kind: "flag",
        code: "tiny_volume",
        volumeMl: volume,
        text: `The dose is ${fmt(volume)} mL. That is too small to draw up safely. This strength may be ten times too high.`,
      };
    }
    // Container size: from the package when known, else from a strength written per total volume ("2 mg/2mL").
    const container = p.containerMl ?? (s.perValue !== 1 ? s.perValue : null);
    if (container && w === "vial") return containerResult(volume / container, volume, "vial");
    return { kind: "ok", code: "fits", volumeMl: volume, text: `Draw up ${fmt(volume)} mL.` };
  }
}

const RANK: Record<DoseResult["kind"], number> = { ok: 0, caution: 1, flag: 2, refuse: 3 };

/** Of several products, the one the dose fits best. Whole units beat part units; fewer units beat more. */
export function bestFit(dose: OrderDose | string, products: Product[]): { product: Product; result: DoseResult } | null {
  let best: { product: Product; result: DoseResult; score: number } | null = null;
  for (const product of products) {
    const result = checkDose(dose, product);
    if (result.kind === "refuse") continue;
    const units = result.units ?? 1;
    const whole = Math.abs(units - Math.round(units)) < 1e-9 && units >= 1;
    // A product whose container size is known beats a bare concentration: "1 vial" is clearer than "2 mL".
    const sized = result.units !== undefined ? 0 : 50;
    const score = RANK[result.kind] * 1000 + (whole ? 0 : 100) + sized + Math.abs(Math.log(units));
    if (!best || score < best.score) best = { product, result, score };
  }
  return best ? { product: best.product, result: best.result } : null;
}

/** Splits a "strength|form" row from data/strengths.json. */
export function productFromRow(row: string): Product {
  const i = row.lastIndexOf("|");
  return { strength: row.slice(0, i), form: row.slice(i + 1) };
}

/** "5 mg/mL" for people: units spelled plainly, FDA brackets removed. */
export function strengthLabel(raw: string): string {
  return raw
    .replace(/\[iU\]|\[USP'U\]/g, "units")
    .replace(/\bug\b/g, "mcg")
    .replace(/\/1$/, "")
    .replace(/\/(\.\d)/g, "/0$1")
    .replace(/\/(\d*\.?\d+)mL/g, "/$1 mL")
    .replace(/\/mL/g, "/mL");
}
