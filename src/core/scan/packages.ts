// The package NDC index: turns 10 digits from a barcode into the product they name.
// Built from data/packages.json (see scripts/build-data.mjs for the format).

import { ndcReadings, type NdcFormat } from "./ndc";

export interface PackagesFile {
  source: Record<string, unknown>;
  generics: string[];
  forms: string[];
  strengths: string[];
  brands: string[];
  /** "productNDC|generic|strength|form|brand|suffixes" with indexes into the lists above. */
  products: string[];
}

export interface PackageInfo {
  /** Hyphenated package NDC: "0143-9234-01". */
  ndc: string;
  /** Labeler and product: "0143-9234". */
  product: string;
  format: NdcFormat;
  generic: string;
  /** FDA strength text: "10 mg/1", "5 mg/mL". Combination products: "5 mg/1; 325 mg/1". */
  strength: string;
  /** FDA dosage form, lowercase. */
  form: string;
  /** Proprietary name when it is a real brand, else null. */
  brand: string | null;
  /** Volume of the innermost container in mL, for liquids. */
  containerMl: number | null;
}

export interface PackageIndex {
  /** Every package in the index whose 10 digits are these. Usually one. */
  resolve(ndc10: string): PackageInfo[];
  /** A package by its hyphenated NDC. */
  byNdc(ndc: string): PackageInfo | null;
  /** Packages of one generic (first `limit`). */
  forGeneric(generic: string, limit?: number): PackageInfo[];
  /** Number of packages. */
  size: number;
  /** Calls fn for every package. */
  each(fn: (p: PackageInfo) => void): void;
}

export function createPackageIndex(file: PackagesFile): PackageIndex {
  // 10 digits -> "lineIndex:suffixEntry", joined by ";" if two packages ever share the digits.
  const byTen = new Map<string, string>();
  const byGeneric = new Map<number, number[]>();
  let size = 0;
  file.products.forEach((line, i) => {
    const parts = line.split("|");
    const digits = parts[0].replace("-", "");
    const g = Number(parts[1]);
    if (!byGeneric.has(g)) byGeneric.set(g, []);
    byGeneric.get(g)!.push(i);
    for (const entry of parts[5].split(" ")) {
      const suffix = entry.split("=")[0];
      const key = digits + suffix;
      const ref = `${i}:${entry}`;
      byTen.set(key, byTen.has(key) ? `${byTen.get(key)};${ref}` : ref);
      size++;
    }
  });

  function info(lineIndex: number, entry: string): PackageInfo {
    const [product, g, s, f, b] = file.products[lineIndex].split("|");
    const [suffix, ml] = entry.split("=");
    const [labeler, prod] = product.split("-");
    return {
      ndc: `${product}-${suffix}`,
      product,
      format: `${labeler.length}-${prod.length}-${suffix.length}` as NdcFormat,
      generic: file.generics[Number(g)],
      strength: file.strengths[Number(s)],
      form: file.forms[Number(f)],
      brand: b === "" ? null : file.brands[Number(b)],
      containerMl: ml !== undefined ? Number(ml) : null,
    };
  }

  function resolve(ndc10: string): PackageInfo[] {
    const refs = byTen.get(ndc10);
    if (!refs) return [];
    return refs.split(";").map((ref) => {
      const at = ref.indexOf(":");
      return info(Number(ref.slice(0, at)), ref.slice(at + 1));
    });
  }

  function byNdc(ndc: string): PackageInfo | null {
    const ten = ndc.replace(/-/g, "");
    return resolve(ten).find((p) => p.ndc === ndc.trim()) ?? null;
  }

  function forGeneric(generic: string, limit = 50): PackageInfo[] {
    const g = file.generics.indexOf(generic);
    const out: PackageInfo[] = [];
    for (const i of byGeneric.get(g) ?? []) {
      for (const entry of file.products[i].split("|")[5].split(" ")) {
        out.push(info(i, entry));
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  function each(fn: (p: PackageInfo) => void) {
    file.products.forEach((line, i) => {
      for (const entry of line.split("|")[5].split(" ")) fn(info(i, entry));
    });
  }

  return { resolve, byNdc, forGeneric, size, each };
}

export interface NdcResolution {
  ndc10: string;
  /** The three ways the digits could be split. */
  readings: ReturnType<typeof ndcReadings>;
  /** The packages in the FDA list that match. One when all is well. */
  matches: PackageInfo[];
}

/** Resolves 10 digits to the right hyphenated NDC by looking them up. */
export function resolveNdc10(ndc10: string, index: PackageIndex): NdcResolution {
  return { ndc10, readings: ndcReadings(ndc10), matches: index.resolve(ndc10) };
}
