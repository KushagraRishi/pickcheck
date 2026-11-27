// Matches the names in a drug list to the FDA generic names PickCheck knows.
//
// Steps, in order, for each distinct name:
//   1. Clean it (drop strengths, forms, "(OTC)"; spell out NA, K, SO4) and look it up as a generic.
//   2. Try a brand named in the text, or in a "(EQV-BRAND)" note.
//   3. Accept an FDA name that is the cleaned name plus one salt word, when only one fits.
//   4. Drop a biosimilar suffix (adalimumab-bwwd) and look up the base name.
// A name that none of these reach is reported as unmapped. Nothing is guessed.

import type { Catalog } from "../catalog.ts";
import { normalizeName } from "../normalize.ts";
import type { FormularyDrug, MapMethod, MapResult, Mapping, RawEntry } from "./types.ts";

const ABBREVIATIONS: Record<string, string> = {
  na: "sodium",
  k: "potassium",
  so4: "sulfate",
  cl: "chloride",
  hcl: "hydrochloride",
  dip: "dipropionate",
  af: "alafenamide",
  df: "disoproxil fumarate",
  ca: "calcium",
  mg: "mg",
};

// Words that say how a product is given or sold, not what it is.
const FORM_WORDS = new Set([
  "inj", "injection", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "oral", "top", "topical", "oph", "ophth",
  "soln", "solution", "liquid", "gel", "cream", "ointment", "otc", "pf", "sf", "adult", "dental", "otic", "nasal", "pens", "pen",
  "preservative", "free", "sustained", "action", "urh", "rescue", "intramuscular", "intranasal", "viscous",
]);

// "5mg", "0.05ml", "2%", "100 unit/ml": a strength, not part of the name. A bare number (dextran 70, polyethylene glycol 3350) stays.
const STRENGTH = /\b\d[\d.,]*\s*(?:mg|mcg|ug|gm|g|ml|u|iu|units?|meq|mmol|%)(?:\s*\/\s*(?:ml|g|gm|l|dose|actuation))?(?![a-z])|\d[\d.,]*%/g;
const NUMBER_ONLY = /^[\d.,:/-]*$/;

/** Words that show the name is not a drug name at all: used only with a drug-class hint. */
export const SUPPLY_GROUP = /^XA/i;

/** Brand names hidden in a name: "(EQV-BIKTARVY)", "(SHINGRIX)", "(EQV-ARISTADA/ARISTADA INITIO)". */
export function hints(raw: string): string[] {
  const out: string[] = [];
  for (const m of raw.toLowerCase().matchAll(/\(([^)]*)\)?/g)) {
    const inner = m[1]
      .replace(/^(eqv|equiv)[\s.-]*/i, "")
      .replace(/^\s*(and|or)\s+/i, "")
      .trim();
    for (const part of inner.split("/")) {
      const p = part.replace(/\s+only.*$/, "").trim();
      if (p && !/^(otc|pf|sf|\d.*)$/.test(p)) out.push(p);
    }
  }
  return out;
}

/** One part of a name (one ingredient) with forms, strengths and abbreviations dealt with. */
function cleanPart(part: string): string {
  const words = part
    .replace(/\([^)]*\)?/g, " ")
    .replace(STRENGTH, " ")
    .replace(/[,;]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept: string[] = [];
  for (const w of words) {
    if (FORM_WORDS.has(w)) continue;
    kept.push(ABBREVIATIONS[w] ?? w);
  }
  return kept.join(" ").trim();
}

/** The cleaned name: ingredients sorted and joined with " and ", salt words removed. */
export function cleanName(raw: string): string {
  const parts = raw
    .toLowerCase()
    .split(/\s*\/\s*|\s+and\s+/)
    .map(cleanPart)
    .filter((p) => p !== "" && !NUMBER_ONLY.test(p));
  return normalizeName(parts.join(" and "));
}

function single<T>(xs: T[]): T | null {
  return xs.length === 1 ? xs[0] : null;
}

/** Matches one name. `catalog` is the PickCheck catalog. */
export function mapName(raw: string, catalog: Catalog, opts: { supply?: boolean } = {}): Mapping {
  if (opts.supply) return { raw, fda: null, method: null, why: "supply" };
  const ok = (fda: string, method: MapMethod): Mapping => ({ raw, fda, method });
  const cleaned = cleanName(raw);
  // 1. exact, after cleaning
  const exact = cleaned ? catalog.get(cleaned) : undefined;
  if (exact) return ok(exact.name, "exact");
  // 2. brand
  for (const h of hints(raw)) {
    const g = single(catalog.lookup(h).filter((x) => x.via === "brand"));
    if (g) return ok(g.drug.name, "brand");
  }
  // 3. the FDA name is this name plus one word (a salt or ester), and only one single-ingredient drug fits
  if (cleaned && !cleaned.includes(" and ")) {
    const hit = single(
      catalog.drugs.filter((d) => d.name.startsWith(cleaned + " ") && !d.name.includes(" and ") && /^[a-z]+$/.test(d.name.slice(cleaned.length + 1))),
    );
    if (hit) return ok(hit.name, "salt-word");
  }
  // 4. biosimilar suffix
  const bio = /^(.+)-[a-z]{4}$/.exec(cleaned);
  if (bio) {
    const base = catalog.get(bio[1]);
    if (base) return ok(base.name, "biosimilar");
  }
  return { raw, fda: null, method: null, why: "no-match" };
}

/** Maps a whole list. Rows with the same FDA name become one drug. */
export function mapList(entries: readonly RawEntry[], catalog: Catalog, opts: { supplyGroup?: RegExp } = {}): MapResult {
  const supplyRe = opts.supplyGroup ?? SUPPLY_GROUP;
  // One decision per distinct name. A name is a supply only when every row of it is in a supply group.
  const byRaw = new Map<string, RawEntry[]>();
  for (const e of entries) {
    const list = byRaw.get(e.raw) ?? [];
    list.push(e);
    byRaw.set(e.raw, list);
  }
  const mappings: Mapping[] = [];
  const drugs = new Map<string, FormularyDrug>();
  for (const [raw, rows] of byRaw) {
    const supply = rows.every((r) => r.group !== undefined && supplyRe.test(r.group));
    const m = mapName(raw, catalog, { supply });
    mappings.push(m);
    if (!m.fda) continue;
    let d = drugs.get(m.fda);
    if (!d) {
      d = { name: m.fda, raws: [], forms: [], groups: [], brands: catalog.brandsOf(m.fda) };
      drugs.set(m.fda, d);
    }
    if (!d.raws.includes(raw)) d.raws.push(raw);
    for (const r of rows) {
      if (r.form && !d.forms.includes(r.form)) d.forms.push(r.form);
      if (r.group && !d.groups.includes(r.group)) d.groups.push(r.group);
    }
  }
  const byMethod: Record<MapMethod, number> = { exact: 0, brand: 0, "salt-word": 0, biosimilar: 0 };
  for (const m of mappings) if (m.method) byMethod[m.method]++;
  const unmapped = mappings.filter((m) => !m.fda && m.why !== "supply");
  return {
    drugs: [...drugs.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    mappings,
    distinct: byRaw.size,
    mapped: mappings.filter((m) => m.fda).length,
    supplies: mappings.filter((m) => m.why === "supply").length,
    unmapped,
    byMethod,
  };
}
