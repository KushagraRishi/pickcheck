// GS1 barcodes: check digits and element strings.
//
// A medicine package in the US carries its NDC inside a GTIN. The GTIN is
// printed as a UPC-A (12 digits), or sits in a GS1 DataMatrix as application
// identifier (01), next to the expiry date (17), the lot (10) and the serial (21).
// Reference: GS1 General Specifications, sections 3 (application identifiers)
// and 7.9 (check digit).

/** Group separator. Stands in for FNC1 between variable-length fields. */
export const GS = "\u001d";

/** GS1 mod-10 check digit for the digits before it (any length). */
export function gs1CheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new Error("Check digit needs digits only");
  let sum = 0;
  // From the right: weights 3, 1, 3, 1 ...
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += (body.charCodeAt(i) - 48) * w;
  return (10 - (sum % 10)) % 10;
}

export type GtinKind = "GTIN-8" | "UPC-A" | "EAN-13" | "GTIN-14";

export type GtinCheck =
  | { ok: true; kind: GtinKind; digits: string; gtin14: string }
  | { ok: false; error: string; expected?: number };

const KIND: Record<number, GtinKind> = { 8: "GTIN-8", 12: "UPC-A", 13: "EAN-13", 14: "GTIN-14" };

/** Checks the length and the check digit of a GTIN (8, 12, 13 or 14 digits). */
export function validateGtin(input: string): GtinCheck {
  const digits = input.trim();
  if (!/^\d+$/.test(digits)) return { ok: false, error: "A GTIN has digits only." };
  const kind = KIND[digits.length];
  if (!kind) return { ok: false, error: `A GTIN has 8, 12, 13 or 14 digits. This has ${digits.length}.` };
  const expected = gs1CheckDigit(digits.slice(0, -1));
  if (expected !== Number(digits.slice(-1))) {
    return { ok: false, error: `Check digit is wrong: the last digit should be ${expected}.`, expected };
  }
  return { ok: true, kind, digits, gtin14: digits.padStart(14, "0") };
}

/** Adds the check digit to the first 7, 11, 12 or 13 digits of a GTIN. */
export function withCheckDigit(body: string): string {
  return body + gs1CheckDigit(body);
}

// Application identifiers we read, and the ones we only need to step over.
// fixed: total data length. max: longest data for a variable-length field,
// which ends at a group separator or at the end of the text.
interface AiSpec {
  fixed?: number;
  max?: number;
  numeric?: boolean;
}
const AI: Record<string, AiSpec> = {
  "00": { fixed: 18, numeric: true },
  "01": { fixed: 14, numeric: true },
  "02": { fixed: 14, numeric: true },
  "10": { max: 20 },
  "11": { fixed: 6, numeric: true },
  "12": { fixed: 6, numeric: true },
  "13": { fixed: 6, numeric: true },
  "15": { fixed: 6, numeric: true },
  "16": { fixed: 6, numeric: true },
  "17": { fixed: 6, numeric: true },
  "20": { fixed: 2, numeric: true },
  "21": { max: 20 },
  "22": { max: 20 },
  "30": { max: 8, numeric: true },
  "37": { max: 8, numeric: true },
  "240": { max: 30 },
  "241": { max: 30 },
  "250": { max: 30 },
  "400": { max: 30 },
  "410": { fixed: 13, numeric: true },
  "414": { fixed: 13, numeric: true },
  "710": { max: 20 },
  "711": { max: 20 },
  "712": { max: 20 },
  "713": { max: 20 },
  "714": { max: 20 },
  "7003": { fixed: 10, numeric: true },
  "8200": { max: 70 },
};

function aiAt(text: string, i: number): string | null {
  for (const len of [2, 3, 4]) {
    const ai = text.slice(i, i + len);
    if (AI[ai]) return ai;
  }
  return null;
}

export interface Gs1Element {
  ai: string;
  value: string;
}

export interface Gs1Parse {
  ok: boolean;
  elements: Gs1Element[];
  /** GTIN from (01), check digit already verified. */
  gtin?: string;
  /** Expiry from (17) as YYYY-MM-DD. Day 00 means the last day of the month. */
  expiry?: string;
  lot?: string;
  serial?: string;
  errors: string[];
}

/** YYMMDD to an ISO date, using the GS1 rule for the century (within 49 years back, 50 ahead). */
export function gs1Date(yymmdd: string, today: Date = new Date()): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  const nowYear = today.getUTCFullYear();
  const nowYY = nowYear % 100;
  let century = nowYear - nowYY;
  const diff = yy - nowYY;
  if (diff >= 51) century -= 100;
  else if (diff <= -50) century += 100;
  const year = century + yy;
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) dd = lastDay;
  if (dd > lastDay) return null;
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** Symbology identifiers a scanner may put in front of GS1 data. */
const SYMBOLOGY = /^\](d2|C1|e0|e1|e2|Q3|J1)/;

/**
 * Parses a GS1 element string. Accepts what scanners and decoders really give:
 * raw data with group separators, an optional symbology identifier ("]d2"),
 * a leading FNC1, or the human-readable form with brackets, "(01)...(17)...".
 */
export function parseGs1(input: string, today: Date = new Date()): Gs1Parse {
  const out: Gs1Parse = { ok: false, elements: [], errors: [] };
  let text = input.trim().replace(SYMBOLOGY, "");
  // Some decoders write the separator as text.
  text = text.replace(/<GS>|\{GS\}|\\x1d|\\u001d|è/gi, GS);

  if (/^\(\d{2,4}\)/.test(text)) {
    // Human-readable: the brackets mark each identifier.
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m: RegExpExecArray | null;
    let consumed = 0;
    while ((m = re.exec(text))) {
      out.elements.push({ ai: m[1], value: m[2].replace(new RegExp(GS, "g"), "").trim() });
      consumed = re.lastIndex;
    }
    if (consumed !== text.length) out.errors.push("Could not read all of the barcode text.");
    for (const e of out.elements) {
      const spec = AI[e.ai];
      if (!spec) out.errors.push(`Unknown application identifier (${e.ai}).`);
      else checkValue(e, spec, out.errors);
    }
  } else {
    let i = 0;
    while (i < text.length) {
      if (text[i] === GS) {
        i++;
        continue;
      }
      const ai = aiAt(text, i);
      if (!ai) {
        out.errors.push(`Unknown application identifier at position ${i + 1}: "${text.slice(i, i + 4)}".`);
        break;
      }
      const spec = AI[ai];
      i += ai.length;
      let value: string;
      if (spec.fixed !== undefined) {
        value = text.slice(i, i + spec.fixed);
        i += spec.fixed;
      } else {
        let end = text.indexOf(GS, i);
        if (end < 0) end = text.length;
        value = text.slice(i, end);
        i = end;
      }
      const e = { ai, value };
      out.elements.push(e);
      checkValue(e, spec, out.errors);
    }
  }

  for (const e of out.elements) {
    if (e.ai === "01" && out.gtin === undefined) {
      const g = validateGtin(e.value);
      if (g.ok) out.gtin = g.digits;
      else out.errors.push(`(01) ${g.error}`);
    } else if (e.ai === "17" && out.expiry === undefined) {
      const d = gs1Date(e.value, today);
      if (d) out.expiry = d;
      else out.errors.push(`(17) "${e.value}" is not a date.`);
    } else if (e.ai === "10" && out.lot === undefined) out.lot = e.value;
    else if (e.ai === "21" && out.serial === undefined) out.serial = e.value;
  }
  if (out.elements.length === 0 && out.errors.length === 0) out.errors.push("No GS1 data found.");
  out.ok = out.errors.length === 0;
  return out;
}

function checkValue(e: Gs1Element, spec: AiSpec, errors: string[]) {
  if (spec.fixed !== undefined && e.value.length !== spec.fixed) {
    errors.push(`(${e.ai}) needs ${spec.fixed} characters, found ${e.value.length}.`);
  }
  if (spec.max !== undefined && (e.value.length === 0 || e.value.length > spec.max)) {
    errors.push(`(${e.ai}) needs 1 to ${spec.max} characters, found ${e.value.length}.`);
  }
  if (spec.numeric && !/^\d*$/.test(e.value)) errors.push(`(${e.ai}) must be digits only.`);
}

/** Builds a raw element string with FNC1 separators, for tests and the test sheet. */
export function buildGs1(parts: { gtin: string; expiry?: string; lot?: string; serial?: string }): string {
  let s = `01${parts.gtin}`;
  if (parts.expiry) s += `17${parts.expiry}`;
  // Variable-length fields need a separator unless they are last.
  const variable: string[] = [];
  if (parts.lot) variable.push(`10${parts.lot}`);
  if (parts.serial) variable.push(`21${parts.serial}`);
  return s + variable.join(GS);
}

/** The same data in the bracket form that barcode generators take. */
export function buildGs1Hri(parts: { gtin: string; expiry?: string; lot?: string; serial?: string }): string {
  let s = `(01)${parts.gtin}`;
  if (parts.expiry) s += `(17)${parts.expiry}`;
  if (parts.lot) s += `(10)${parts.lot}`;
  if (parts.serial) s += `(21)${parts.serial}`;
  return s;
}
