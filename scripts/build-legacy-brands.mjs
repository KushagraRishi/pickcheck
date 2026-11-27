// Builds data/legacy-brands.json: old brand names that nurses still say but
// that are no longer sold under that name, so the FDA NDC directory (which
// lists what is marketed now) does not have them. "Versed" is one.
//
// Each name on the candidate list below is checked against Drugs@FDA through
// the openFDA API. A name is kept only when Drugs@FDA has a product with that
// exact brand name and its active ingredient is a generic in data/drugs.json.
// Names that data/brands.json already has are skipped.
//
// Source: openFDA Drugs@FDA endpoint, free, no key.  https://open.fda.gov/apis/drug/drugsfda/
// Run: node scripts/build-legacy-brands.mjs   (npm run data:legacy)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeName } from "../src/core/normalize.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.fda.gov/drug/drugsfda.json";

// Brand names common in hospital speech. This list only says what to look up;
// what goes in the file is what Drugs@FDA answers.
const CANDIDATES = [
  "versed", "norcuron", "pavulon", "zemuron", "nimbex", "tracrium", "mivacron", "anectine", "sublimaze", "demerol",
  "dilaudid", "ativan", "valium", "haldol", "lasix", "coumadin", "toradol", "phenergan", "compazine", "vistaril",
  "levophed", "neo-synephrine", "pitocin", "narcan", "romazicon", "diprivan", "amidate", "ketalar", "precedex",
  "inapsine", "robinul", "zofran", "reglan", "lopressor", "cardizem", "apresoline", "catapres", "xylocaine",
  "marcaine", "duramorph", "astramorph pf", "nembutal", "dilantin", "cerebyx", "keppra", "decadron", "ancef",
  "kefzol", "rocephin", "vancocin", "plavix", "protonix", "pepcid", "zantac", "glucophage", "methergine",
  "brevibloc", "nipride", "pronestyl", "isuprel", "adenocard", "cordarone", "lanoxin", "inderal", "tenormin",
  "vasotec", "zestril", "norvasc", "zocor", "prilosec", "tylenol", "motrin", "benadryl", "restoril", "ambien",
  "klonopin", "librium", "thorazine", "elavil", "prozac", "zoloft", "paxil", "desyrel", "ultram", "vicodin",
  "norco", "percocet", "oxycontin", "ms contin", "roxanol", "stadol", "nubain", "talwin", "darvocet-n",
  "unasyn", "zosyn", "cleocin", "flagyl", "bactrim", "cipro", "levaquin", "zithromax", "diflucan", "zovirax",
  "humulin", "novolin", "lantus", "humalog", "novolog", "glucotrol", "micronase", "diabeta", "amaryl",
  "solu-medrol", "solu-cortef", "deltasone", "medrol", "kenalog", "synthroid", "levoxyl", "lovenox", "fragmin",
  "activase", "integrilin", "angiomax", "kcentra", "mucomyst", "proventil", "atrovent",
];

const drugs = JSON.parse(readFileSync(join(ROOT, "data", "drugs.json"), "utf8")).drugs;
const known = new Set(drugs.map((d) => d.name));
const aliasOf = new Map();
for (const d of drugs) for (const a of d.aliases ?? []) if (!aliasOf.has(a)) aliasOf.set(a, d.name);
const ndcBrands = JSON.parse(readFileSync(join(ROOT, "data", "brands.json"), "utf8")).brands;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
const skipped = { inNdc: [], notFound: [], noGeneric: [] };
for (const brand of CANDIDATES) {
  if (ndcBrands[brand]) {
    skipped.inNdc.push(brand);
    continue;
  }
  const url = `${API}?search=products.brand_name.exact:%22${encodeURIComponent(brand.toUpperCase())}%22&limit=20`;
  const res = await fetch(url);
  await sleep(350); // stay well under the openFDA rate limit
  if (res.status === 404) {
    skipped.notFound.push(brand);
    continue;
  }
  if (!res.ok) throw new Error(`openFDA answered ${res.status} for ${brand}`);
  const json = await res.json();
  const generics = new Map(); // generic -> { applications, statuses }
  for (const app of json.results ?? []) {
    for (const p of app.products ?? []) {
      if ((p.brand_name ?? "").toLowerCase() !== brand) continue;
      const raw = (p.active_ingredients ?? []).map((a) => a.name.toLowerCase()).join(" and ");
      const name = normalizeName(raw);
      const generic = known.has(name) ? name : aliasOf.get(raw) ?? null;
      if (!generic) continue;
      const g = generics.get(generic) ?? { applications: new Set(), statuses: new Set() };
      g.applications.add(app.application_number);
      g.statuses.add(p.marketing_status);
      generics.set(generic, g);
    }
  }
  if (generics.size === 0) {
    skipped.noGeneric.push(brand);
    continue;
  }
  for (const [generic, g] of generics) {
    out.push({ brand, generic, applications: [...g.applications].sort(), status: [...g.statuses].sort() });
  }
  console.log(`${brand} -> ${[...generics.keys()].join(", ")}`);
}

const source = {
  name: "Drugs@FDA through the openFDA API (drug/drugsfda endpoint)",
  url: API,
  checked: new Date().toISOString().slice(0, 10),
  why: "The NDC directory lists products marketed now. Brand names that are no longer sold under that name are missing from it, but people still say them. Each entry here was looked up by exact brand name in Drugs@FDA; the application numbers are the proof.",
  candidates: CANDIDATES.length,
  kept: out.length,
  alreadyInNdcBrands: skipped.inNdc,
  notInDrugsAtFda: skipped.notFound,
  noMatchingGeneric: skipped.noGeneric,
};
const body = out.map((e) => "  " + JSON.stringify(e)).join(",\n");
writeFileSync(join(ROOT, "data", "legacy-brands.json"), `{\n"source": ${JSON.stringify(source, null, 1).replace(/\n\s*/g, " ")},\n"brands": [\n${body}\n]\n}\n`);
console.log(`Wrote data/legacy-brands.json: ${out.length} entries. Already in NDC brands: ${skipped.inNdc.length}. Not in Drugs@FDA: ${skipped.notFound.length}. No matching generic: ${skipped.noGeneric.length}.`);
