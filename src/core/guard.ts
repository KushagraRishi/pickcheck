// PickCheck v2: the override guard, ready to use with the data files in data/.
// The package index and the strengths list are large, so they are loaded on
// demand (see loadPackages and loadStrengths).

import brands from "../../data/brands.json";
import drugs from "../../data/drugs.json";
import highAlert from "../../data/high-alert.json";
import legacyBrands from "../../data/legacy-brands.json";
import lookalikes from "../../data/lookalike-pairs.json";
import rxnorm from "../../data/rxnorm.json";
import { createCatalog, type BrandsFile, type CatalogData, type LegacyBrandsFile } from "./catalog";
import { productFromRow, type Product } from "./dose";
import { createPackageIndex, type PackageIndex, type PackagesFile } from "./scan/packages";
import type { DrugsFile, HighAlertFile, LookalikeFile } from "./types";

export const catalogData: CatalogData = {
  drugs: drugs as DrugsFile,
  lookalikes: lookalikes as LookalikeFile,
  highAlert: highAlert as HighAlertFile,
  brands: brands as unknown as BrandsFile,
  legacyBrands: legacyBrands as LegacyBrandsFile,
  rxnorm: (rxnorm as { codes: Record<string, string> }).codes,
};

export const catalog = createCatalog(catalogData);

let packages: Promise<PackageIndex> | null = null;
/** Loads the package NDC index (about 1.5 MB) the first time a scan needs it. */
export function loadPackages(): Promise<PackageIndex> {
  packages ??= import("../../data/packages.json").then((m) => createPackageIndex((m.default ?? m) as unknown as PackagesFile));
  return packages;
}

export interface Strengths {
  /** Real products (strength and form) for a generic, from the FDA NDC directory. */
  for(generic: string): Product[];
  generics: number;
}

export function createStrengths(file: { strengths: Record<string, string[]> }): Strengths {
  return {
    for: (generic) => (file.strengths[generic] ?? []).map(productFromRow),
    generics: Object.keys(file.strengths).length,
  };
}

let strengths: Promise<Strengths> | null = null;
/** Loads the strengths list (about 0.3 MB) the first time a dose check needs it. */
export function loadStrengths(): Promise<Strengths> {
  strengths ??= import("../../data/strengths.json").then((m) => createStrengths((m.default ?? m) as unknown as { strengths: Record<string, string[]> }));
  return strengths;
}

export * from "./audit";
export * from "./cabinet";
export * from "./catalog";
export { CONFIG } from "./config";
export * from "./dose";
export * from "./fhir/load";
export * from "./fhir/parse";
export * from "./fhir/types";
export * from "./hardstop";
export * from "./intent";
export * from "./scan/check";
export * from "./scan/gs1";
export * from "./scan/ndc";
export * from "./scan/packages";
export * from "./scan/read";
