// Builds data/rxnorm.json: RxNorm concept id (RxCUI) -> generic name in data/drugs.json.
// FHIR orders carry RxNorm codes; this map lets the parser read them.
//
// Source: RxNav REST API from the US National Library of Medicine, free, no key.
//   https://lhncbc.nlm.nih.gov/RxNav/APIs/api-RxNorm.findRxcuiByString.html
// Each generic name is looked up with a normalized string search. Combination
// names are asked the RxNorm way ("a / b"). Only ingredient-level concepts come
// back, so product-level codes in an order fall back to the order's text.
//
// Run: node scripts/build-rxnorm.mjs   (npm run data:rxnorm). Answers are cached in data/.cache.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://rxnav.nlm.nih.gov/REST/rxcui.json";
const CACHE_DIR = join(ROOT, "data", ".cache");
const CACHE = join(CACHE_DIR, "rxnorm-lookups.json");

const drugs = JSON.parse(readFileSync(join(ROOT, "data", "drugs.json"), "utf8")).drugs;
mkdirSync(CACHE_DIR, { recursive: true });
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};

async function lookup(name) {
  if (name in cache) return cache[name];
  const query = name.split(" and ").join(" / ");
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${API}?name=${encodeURIComponent(query)}&search=2`);
      if (!res.ok) throw new Error(`status ${res.status}`);
      const json = await res.json();
      cache[name] = json.idGroup?.rxnormId ?? [];
      return cache[name];
    } catch (e) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      if (attempt === 3) throw e;
    }
  }
}

// Kits are packs of other products, not something an order names.
const names = drugs.filter((d) => !(d.forms.length === 1 && d.forms[0] === "kit")).map((d) => d.name);
const WORKERS = 6;
let next = 0;
let done = 0;
await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    while (next < names.length) {
      const name = names[next++];
      await lookup(name);
      if (++done % 200 === 0) {
        writeFileSync(CACHE, JSON.stringify(cache));
        console.log(`${done} / ${names.length}`);
      }
    }
  }),
);
writeFileSync(CACHE, JSON.stringify(cache));

const codes = {};
let found = 0;
for (const name of names) {
  const ids = cache[name] ?? [];
  if (ids.length) found++;
  for (const id of ids) if (!(id in codes)) codes[id] = name;
}
const source = {
  name: "RxNorm, through the RxNav REST API (findRxcuiByString, normalized search)",
  publisher: "US National Library of Medicine",
  url: API,
  built: new Date().toISOString().slice(0, 10),
  note: "Ingredient-level RxNorm concepts for the generic names in drugs.json. Kits are left out.",
  genericsAsked: names.length,
  genericsFound: found,
  codes: Object.keys(codes).length,
};
const body = Object.keys(codes).sort((a, b) => Number(a) - Number(b)).map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(codes[id])}`).join(",\n");
writeFileSync(join(ROOT, "data", "rxnorm.json"), `{\n"source": ${JSON.stringify(source)},\n"codes": {\n${body}\n}\n}\n`);
console.log(`Wrote data/rxnorm.json: ${Object.keys(codes).length} RxNorm codes for ${found} of ${names.length} generics`);
