// National Drug Codes inside barcodes.
//
// An NDC has 10 digits in three parts: labeler, product, package. The parts
// come in three layouts: 4-4-2, 5-3-2 and 5-4-1. A barcode carries the 10
// digits with no hyphens, so the digits alone do not say which layout it is.
// The answer comes from looking the code up in the FDA package list.
//
// In a UPC-A the NDC sits between a leading 3 and the check digit. In a
// GTIN-14 the same 12 digits follow a packaging indicator and a zero.

import { gs1CheckDigit, validateGtin, withCheckDigit } from "./gs1";

export type NdcFormat = "4-4-2" | "5-3-2" | "5-4-1";
export const NDC_FORMATS: NdcFormat[] = ["4-4-2", "5-3-2", "5-4-1"];

export interface NdcReading {
  format: NdcFormat;
  /** Hyphenated, as FDA prints it: "0143-9234-01". */
  ndc: string;
  /** Labeler and product: "0143-9234". */
  product: string;
  /** Package part: "01". */
  pack: string;
}

/** The three ways 10 digits can be split into an NDC. */
export function ndcReadings(ten: string): NdcReading[] {
  if (!/^\d{10}$/.test(ten)) throw new Error("An NDC has 10 digits");
  return NDC_FORMATS.map((format) => {
    const [a, b] = format.split("-").map(Number);
    const labeler = ten.slice(0, a);
    const prod = ten.slice(a, a + b);
    const pack = ten.slice(a + b);
    return { format, ndc: `${labeler}-${prod}-${pack}`, product: `${labeler}-${prod}`, pack };
  });
}

export type NdcFromGtin =
  | { ok: true; ndc10: string; indicator: string; gtin14: string }
  | { ok: false; error: string };

/** Takes the 10 NDC digits out of a UPC-A, EAN-13 or GTIN-14. */
export function ndc10FromGtin(input: string): NdcFromGtin {
  const g = validateGtin(input);
  if (!g.ok) return { ok: false, error: g.error };
  if (g.kind === "GTIN-8") return { ok: false, error: "A GTIN-8 is too short to hold an NDC." };
  const gtin14 = g.gtin14;
  // Layout: indicator, 0, 3, ten NDC digits, check digit. The 3 is the UPC
  // number system that GS1 US keeps for drugs.
  if (gtin14.slice(1, 3) !== "03") {
    return { ok: false, error: "This GTIN does not carry an NDC (it does not start with 03 after the packaging digit)." };
  }
  return { ok: true, ndc10: gtin14.slice(3, 13), indicator: gtin14[0], gtin14 };
}

/** Builds the GTIN-14 for 10 NDC digits. Indicator 0 is a single unit. */
export function gtin14FromNdc10(ten: string, indicator = "0"): string {
  if (!/^\d{10}$/.test(ten)) throw new Error("An NDC has 10 digits");
  if (!/^\d$/.test(indicator)) throw new Error("The packaging indicator is one digit");
  return withCheckDigit(`${indicator}03${ten}`);
}

/** Builds the UPC-A (12 digits) for 10 NDC digits. */
export function upcaFromNdc10(ten: string): string {
  if (!/^\d{10}$/.test(ten)) throw new Error("An NDC has 10 digits");
  return withCheckDigit(`3${ten}`);
}

/** "0143-9234-01" to its 10 digits. Returns null if the text is not a 10-digit hyphenated NDC. */
export function ndc10FromHyphenated(ndc: string): string | null {
  const m = ndc.trim().match(/^(\d{4,5})-(\d{3,4})-(\d{1,2})$/);
  if (!m) return null;
  const f = `${m[1].length}-${m[2].length}-${m[3].length}`;
  if (!(NDC_FORMATS as string[]).includes(f)) return null;
  return m[1] + m[2] + m[3];
}

/** The format of a hyphenated NDC, or null. */
export function ndcFormat(ndc: string): NdcFormat | null {
  const m = ndc.trim().match(/^(\d+)-(\d+)-(\d+)$/);
  if (!m) return null;
  const f = `${m[1].length}-${m[2].length}-${m[3].length}`;
  return (NDC_FORMATS as string[]).includes(f) ? (f as NdcFormat) : null;
}

/** The 11-digit 5-4-2 form used on claims: pad the short part with a zero. */
export function ndc11(ndc: string): string | null {
  const m = ndc.trim().match(/^(\d+)-(\d+)-(\d+)$/);
  if (!m || !ndcFormat(ndc)) return null;
  return m[1].padStart(5, "0") + m[2].padStart(4, "0") + m[3].padStart(2, "0");
}

export type ScanText =
  | { kind: "gtin"; ndc10: string; gtin14: string; source: "UPC-A" | "EAN-13" | "GTIN-14" | "GS1"; expiry?: string; lot?: string; serial?: string }
  | { kind: "ndc"; ndc10: string; hyphenated: string }
  | { kind: "error"; error: string };

export { gs1CheckDigit };
