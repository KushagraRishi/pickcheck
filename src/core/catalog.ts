// The drug catalog: generic names, brand names, FDA classes and the ISMP
// high-alert list, with the two kinds of search a cabinet can do.
//
//   searchToday(): what a cabinet does now. First letters of the generic name, A to Z.
//   searchNames(): brand-aware. First letters of a generic, of any ingredient
//                  in a combination, or of a brand name.

import { normalizeName, normalizeSubstance } from "./normalize";
import type { Drug, DrugsFile, HighAlertEntry, HighAlertFile, HighAlertFlag, LookalikeFile } from "./types";

export interface BrandsFile {
  source: Record<string, unknown>;
  /** brand (lowercase) -> generic name, or several. */
  brands: Record<string, string | string[]>;
  /** generic -> the brand on the most products. */
  main: Record<string, string>;
}

export interface LegacyBrandsFile {
  source: Record<string, unknown>;
  brands: { brand: string; generic: string; applications: string[]; status: string[] }[];
}

export interface CatalogData {
  drugs: DrugsFile;
  lookalikes: LookalikeFile;
  highAlert: HighAlertFile;
  brands: BrandsFile;
  legacyBrands: LegacyBrandsFile;
  /** RxNorm concept id -> generic name. */
  rxnorm?: Record<string, string>;
}

export type MatchVia = "generic" | "ingredient" | "brand";

export interface NameHit {
  drug: Drug;
  via: MatchVia;
  /** For a brand match, the brand that matched (lowercase). */
  brand?: string;
  /** True when the brand is no longer sold under that name (from Drugs@FDA). */
  legacy?: boolean;
}

export interface TextMatch {
  drug: Drug;
  via: "generic" | "brand";
  brand?: string;
}

export interface Catalog {
  drugs: Drug[];
  get(name: string): Drug | undefined;
  /** Exact name: generic, salt form or brand. A brand can name several generics. */
  lookup(name: string): NameHit[];
  /** Brand names of a generic, lowercase. Old brand names first. */
  brandsOf(generic: string): string[];
  /** The brand to show next to the generic, or null. */
  mainBrand(generic: string): string | null;
  /** "midazolam (Versed)". Uses the given brand, or the main one. */
  label(generic: string, brand?: string | null): string;
  /** Name to show: tall man letters when the name is on the look-alike list. */
  displayName(name: string): string;
  isHighAlert(name: string): HighAlertFlag | null;
  areLookalikes(a: string, b: string): boolean;
  /** Today's cabinet: first letters of the generic name, A to Z. */
  searchToday(query: string): Drug[];
  /** Brand-aware search: generic, ingredient or brand starts with the text. */
  searchNames(query: string): NameHit[];
  /** Finds the drug in free text such as "Versed 2 mg IV" or "midazolam 1 MG/ML Injectable Solution". */
  resolveText(text: string): TextMatch | null;
  /** RxNorm concept id to drug. */
  fromRxnorm(code: string): Drug | undefined;
  /** How many brand names the catalog knows. */
  brandCount: number;
}

/** "ms contin" becomes "MS Contin", "versed" becomes "Versed". */
export function brandCase(brand: string): string {
  return brand
    .split(" ")
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w.replace(/(^|-)([a-z])/g, (_, p, c) => p + c.toUpperCase())))
    .join(" ");
}

// Words in an order's text that are not part of the drug name.
const NOT_NAME =
  /^(\d[\d.,/]*|mg|mcg|ug|g|gm|ml|l|unit|units|meq|mmol|hr|h|iv|im|po|pr|sl|subq|subcut|sc|prn|once|daily|bid|tid|qid|q\d+h|every|hours?|oral|injectable|injection|solution|tablet|tablets|capsule|capsules|prefilled|syringe|cartridge|vial|extended|release|delayed|suspension|for|in|of|per|the|a|as|needed|now|stat|push|infusion|drip|nasal|spray|topical|cream|patch|er|xr|sr|dr|ec|hcl|usp|actuat|disintegrating|chewable|film|coated)$/;

export function createCatalog(data: CatalogData): Catalog {
  const drugs = data.drugs.drugs;
  const byName = new Map<string, Drug>();
  for (const d of drugs) byName.set(d.name, d);
  // Labels sometimes use a salt form; map those to the generic too.
  for (const d of drugs) for (const a of d.aliases ?? []) if (!byName.has(a)) byName.set(a, d);

  // Brand name -> generics, and the reverse.
  const brandTo = new Map<string, { generics: string[]; legacy: boolean }>();
  const brandsBy = new Map<string, string[]>();
  const addBrand = (brand: string, generic: string, legacy: boolean, front: boolean) => {
    if (!byName.has(generic)) return;
    const b = brandTo.get(brand) ?? { generics: [], legacy };
    if (!b.generics.includes(generic)) b.generics.push(generic);
    brandTo.set(brand, b);
    const list = brandsBy.get(generic) ?? [];
    if (!list.includes(brand)) front ? list.unshift(brand) : list.push(brand);
    brandsBy.set(generic, list);
  };
  for (const [brand, g] of Object.entries(data.brands.brands)) {
    for (const generic of Array.isArray(g) ? g : [g]) addBrand(brand, generic, false, false);
  }
  // Old brand names go first: they are the ones people still say.
  for (const e of [...data.legacyBrands.brands].reverse()) addBrand(e.brand, e.generic, true, true);
  const brandNames = [...brandTo.keys()].sort();

  const tallMan = new Map<string, string>();
  for (const n of data.lookalikes.names) tallMan.set(n.name, n.tallMan);
  const pairs = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!pairs.has(a)) pairs.set(a, new Set());
    pairs.get(a)!.add(b);
  };
  for (const p of data.lookalikes.pairs) {
    link(p.a, p.b);
    link(p.b, p.a);
  }
  const highAlertEntries: HighAlertEntry[] = [...data.highAlert.classes, ...data.highAlert.specific].filter((e) => e.mapped);

  const ingredients = (name: string) => name.split(" and ");

  function get(name: string): Drug | undefined {
    const key = normalizeName(name);
    return byName.get(key) ?? byName.get(name.toLowerCase().trim());
  }

  function lookup(name: string): NameHit[] {
    const d = get(name);
    if (d) return [{ drug: d, via: "generic" }];
    const key = name.toLowerCase().trim().replace(/\s+/g, " ");
    const b = brandTo.get(key);
    if (!b) return [];
    return b.generics.map((g) => ({ drug: byName.get(g)!, via: "brand" as const, brand: key, legacy: b.legacy }));
  }

  const brandsOf = (generic: string) => brandsBy.get(get(generic)?.name ?? generic) ?? [];

  function mainBrand(generic: string): string | null {
    const name = get(generic)?.name ?? generic;
    const list = brandsBy.get(name);
    if (!list || list.length === 0) return null;
    // An old brand name (listed first) wins; else the brand on the most products.
    if (brandTo.get(list[0])?.legacy) return list[0];
    return data.brands.main[name] ?? list[0];
  }

  function displayName(name: string): string {
    const key = normalizeName(name) || name.toLowerCase();
    if (tallMan.has(key)) return tallMan.get(key)!;
    return ingredients(key)
      .map((part) => tallMan.get(part) ?? part)
      .join(" and ");
  }

  function label(generic: string, brand?: string | null): string {
    const name = get(generic)?.name ?? generic;
    const b = brand === undefined ? mainBrand(name) : brand;
    return b ? `${displayName(name)} (${brandCase(b)})` : displayName(name);
  }

  function isHighAlert(name: string): HighAlertFlag | null {
    const d = get(name);
    const key = d?.name ?? normalizeName(name);
    for (const e of highAlertEntries) {
      const routeOk = e.routes.length === 0 || (d?.routes ?? []).some((r) => e.routes.includes(r));
      if (!routeOk || e.exclude?.includes(key)) continue;
      const byClass = d ? d.epc.some((c) => e.epc.includes(c)) : false;
      if (byClass || e.names.includes(key)) return { id: e.id, label: e.label, danger: e.danger };
    }
    return null;
  }

  function areLookalikes(a: string, b: string): boolean {
    const A = ingredients(normalizeName(a));
    const B = ingredients(normalizeName(b));
    // Brand names on the list are not split into ingredients.
    A.push(a.toLowerCase().trim());
    B.push(b.toLowerCase().trim());
    return A.some((x) => B.some((y) => x !== y && pairs.get(x)?.has(y)));
  }

  function searchToday(query: string): Drug[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return drugs.filter((d) => d.name.startsWith(q));
  }

  function searchNames(query: string): NameHit[] {
    const q = query.trim().toLowerCase().replace(/\s+/g, " ");
    if (!q) return [];
    const hits = new Map<string, NameHit>();
    for (const d of drugs) {
      if (d.name.startsWith(q)) hits.set(d.name, { drug: d, via: "generic" });
      else if (d.name.includes(" and ") && ingredients(d.name).some((p) => p.startsWith(q))) hits.set(d.name, { drug: d, via: "ingredient" });
    }
    for (const brand of brandNames) {
      if (!brand.startsWith(q)) continue;
      const b = brandTo.get(brand)!;
      for (const g of b.generics) {
        if (!hits.has(g)) hits.set(g, { drug: byName.get(g)!, via: "brand", brand, legacy: b.legacy });
        else {
          // Keep the name match, but remember the brand so the row can show it.
          const h = hits.get(g)!;
          if (!h.brand) hits.set(g, { ...h, brand, legacy: b.legacy });
        }
      }
    }
    return [...hits.values()];
  }

  function resolveText(text: string): TextMatch | null {
    const lower = text.toLowerCase();
    // RxNorm writes the brand in square brackets: "... [Nayzilam]".
    const bracket = lower.match(/\[([^\]]+)\]/);
    if (bracket) {
      const hit = lookup(bracket[1]).find((h) => h.via === "brand");
      if (hit) return { drug: hit.drug, via: "brand", brand: hit.brand };
    }
    const clean = lower.replace(/\[[^\]]*\]/g, " ").replace(/\([^)]*\)/g, " ");
    // Split a combination on " / ", "-" between words is kept (brand names use it).
    const parts = clean.split(/\s+\/\s+|\s+and\s+|;\s*/).map((part) =>
      part
        .split(/[\s,]+/)
        .filter((w) => w && !NOT_NAME.test(w) && !/^\d/.test(w))
        .join(" "),
    ).filter(Boolean);
    if (parts.length === 0) return null;

    const one = (words: string): TextMatch | null => {
      const tokens = words.split(" ");
      // Longest run of leading words that names something we know.
      for (let n = Math.min(tokens.length, 5); n >= 1; n--) {
        const candidate = tokens.slice(0, n).join(" ");
        const generic = byName.get(normalizeSubstance(candidate)) ?? byName.get(candidate);
        if (generic) return { drug: generic, via: "generic" };
        const b = brandTo.get(candidate);
        if (b && b.generics.length === 1) return { drug: byName.get(b.generics[0])!, via: "brand", brand: candidate };
      }
      return null;
    };

    if (parts.length > 1) {
      const combo = byName.get(normalizeName(parts.join(" and ")));
      if (combo) return { drug: combo, via: "generic" };
      const each = parts.map(one);
      if (each.every(Boolean)) {
        const joined = byName.get([...new Set(each.map((m) => m!.drug.name))].sort().join(" and "));
        if (joined) return { drug: joined, via: "generic" };
      }
      // A combination we cannot name fully: do not guess from one part.
      return null;
    }
    return one(parts[0]);
  }

  function fromRxnorm(code: string): Drug | undefined {
    const name = data.rxnorm?.[code];
    return name ? byName.get(name) : undefined;
  }

  return {
    drugs,
    get,
    lookup,
    brandsOf,
    mainBrand,
    label,
    displayName,
    isHighAlert,
    areLookalikes,
    searchToday,
    searchNames,
    resolveText,
    fromRxnorm,
    brandCount: brandNames.length,
  };
}
