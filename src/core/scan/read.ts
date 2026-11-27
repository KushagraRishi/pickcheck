// Turns the text a barcode reader gives into NDC digits.
// Handles a UPC-A, an EAN-13, a GTIN-14, a GS1 element string (DataMatrix or
// GS1-128), and an NDC typed by hand with or without hyphens.

import { parseGs1 } from "./gs1";
import { ndc10FromGtin, ndc10FromHyphenated } from "./ndc";

export type ScanRead =
  | {
      ok: true;
      kind: "gs1" | "gtin" | "ndc";
      /** The 10 NDC digits. More than one only for an 11-digit NDC typed by hand. */
      candidates: string[];
      gtin14?: string;
      /** Expiry as YYYY-MM-DD, from (17). */
      expiry?: string;
      lot?: string;
      serial?: string;
      raw: string;
    }
  | { ok: false; error: string; raw: string };

export function readScan(input: string, today: Date = new Date()): ScanRead {
  const raw = input;
  const text = input.trim();
  if (!text) return { ok: false, error: "Nothing was scanned.", raw };

  // An NDC with hyphens, as printed on the label.
  if (/^\d+(-\d+)+$/.test(text)) {
    const ten = ndc10FromHyphenated(text);
    if (!ten) return { ok: false, error: "This is not an NDC. An NDC has 10 digits as 4-4-2, 5-3-2 or 5-4-1.", raw };
    return { ok: true, kind: "ndc", candidates: [ten], raw };
  }

  if (/^\d+$/.test(text)) {
    if (text.length === 10) return { ok: true, kind: "ndc", candidates: [text], raw };
    if (text.length === 11) {
      // The 11-digit claims form pads one part with a zero. Take the zero back out, each way it could be.
      const out = new Set<string>();
      if (text[0] === "0") out.add(text.slice(1));
      if (text[5] === "0") out.add(text.slice(0, 5) + text.slice(6));
      if (text[9] === "0") out.add(text.slice(0, 9) + text.slice(10));
      if (out.size === 0) return { ok: false, error: "This 11-digit code has no padding zero, so it is not an NDC.", raw };
      return { ok: true, kind: "ndc", candidates: [...out], raw };
    }
    if (text.length === 12 || text.length === 13 || text.length === 14) {
      const n = ndc10FromGtin(text);
      if (!n.ok) return { ok: false, error: n.error, raw };
      return { ok: true, kind: "gtin", candidates: [n.ndc10], gtin14: n.gtin14, raw };
    }
    // Longer digit strings can still be a GS1 element string: fall through.
    if (text.length < 16) return { ok: false, error: `A barcode with ${text.length} digits is not a UPC-A, a GTIN or an NDC.`, raw };
  }

  const g = parseGs1(text, today);
  if (!g.gtin) return { ok: false, error: g.errors[0] ?? "No GTIN (01) in this barcode.", raw };
  const n = ndc10FromGtin(g.gtin);
  if (!n.ok) return { ok: false, error: n.error, raw };
  return {
    ok: true,
    kind: "gs1",
    candidates: [n.ndc10],
    gtin14: n.gtin14,
    ...(g.expiry ? { expiry: g.expiry } : {}),
    ...(g.lot ? { lot: g.lot } : {}),
    ...(g.serial ? { serial: g.serial } : {}),
    raw,
  };
}
