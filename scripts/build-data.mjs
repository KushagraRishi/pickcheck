// Builds the data files from the FDA National Drug Code (NDC) directory.
//
// Source: FDA NDC directory text files (ndctext.zip), free and public.
//   https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory
//   https://www.accessdata.fda.gov/cder/ndctext.zip  (product.txt and package.txt inside)
//
// Usage:
//   node scripts/build-data.mjs              download the zip, then build
//   node scripts/build-data.mjs --zip FILE   build from a zip you already have
//
// Output:
//   data/drugs.json      one entry per generic name, with FDA class, forms and routes
//   data/brands.json     brand (proprietary) name -> generic name(s)
//   data/strengths.json  real strengths and forms for each generic, for the dose check
//   data/packages.json   package NDC index for the scan check (injectables and oral solids)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { normalizeSubstance } from "../src/core/normalize.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const URL_NDC = "https://www.accessdata.fda.gov/cder/ndctext.zip";
const CACHE = join(ROOT, "data", ".cache");

// Only drugs a hospital cabinet would hold: prescription human drugs.
const KEEP_TYPE = "HUMAN PRESCRIPTION DRUG";
const SKIP_CATEGORY = new Set(["UNAPPROVED HOMEOPATHIC", "UNAPPROVED MEDICAL GAS"]);
// Products with more than this many active ingredients (vitamin mixes,
// multi-salt solutions) are left out: they flood a search with long names.
const MAX_INGREDIENTS = 3;

async function getZip() {
  const i = process.argv.indexOf("--zip");
  if (i > 0) return readFileSync(process.argv[i + 1]);
  mkdirSync(CACHE, { recursive: true });
  const cached = join(CACHE, "ndctext.zip");
  console.log(`Downloading ${URL_NDC}`);
  try {
    const res = await fetch(URL_NDC, { headers: { "User-Agent": "Mozilla/5.0 (pickcheck data build)" } });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(cached, buf);
    return buf;
  } catch (e) {
    if (existsSync(cached)) {
      console.log(`Download failed (${e.message}), using cached copy`);
      return readFileSync(cached);
    }
    throw new Error(`Download failed: ${e.message}`);
  }
}

// Small zip reader: finds one file by name using the central directory.
function unzipEntry(zip, wanted) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("Not a zip file");
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    const method = zip.readUInt16LE(p + 10);
    const csize = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === wanted) {
      const lName = zip.readUInt16LE(local + 26);
      const lExtra = zip.readUInt16LE(local + 28);
      const start = local + 30 + lName + lExtra;
      const data = zip.subarray(start, start + csize);
      return method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${wanted} not found in zip`);
}

function table(text) {
  const lines = text.split(/\r?\n/);
  const head = lines[0].split("\t");
  const col = (name) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`Missing column ${name}`);
    return i;
  };
  return { rows: lines.slice(1).filter((l) => l.trim()).map((l) => l.split("\t")), col };
}

const zip = await getZip();
const product = table(unzipEntry(zip, "product.txt").toString("utf8"));
const C = {
  id: product.col("PRODUCTID"),
  ndc: product.col("PRODUCTNDC"),
  type: product.col("PRODUCTTYPENAME"),
  prop: product.col("PROPRIETARYNAME"),
  nonprop: product.col("NONPROPRIETARYNAME"),
  form: product.col("DOSAGEFORMNAME"),
  route: product.col("ROUTENAME"),
  category: product.col("MARKETINGCATEGORYNAME"),
  substance: product.col("SUBSTANCENAME"),
  strength: product.col("ACTIVE_NUMERATOR_STRENGTH"),
  unit: product.col("ACTIVE_INGRED_UNIT"),
  classes: product.col("PHARM_CLASSES"),
};

const today = new Date().toISOString().slice(0, 10);
const byNameAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------
// 1. drugs.json (same rules as v1), and one kept record per product row.
// ---------------------------------------------------------------------------
const byName = new Map();
const kept = []; // { id, ndc, name, prop, nonprop, form, routes, strength }
let products = 0;
let skippedBig = 0;
for (const c of product.rows) {
  if (c[C.type] !== KEEP_TYPE || SKIP_CATEGORY.has(c[C.category])) continue;
  // SUBSTANCENAME lists active ingredients split by ";". A few rows leave it
  // empty, so fall back to the label name, split on commas and "and".
  const source = c[C.substance] ? c[C.substance].split(/;\s*/) : c[C.nonprop].split(/;\s*|,\s*|\s+and\s+/i);
  const raw = source.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (raw.length === 0) continue;
  const parts = [...new Set(raw.map(normalizeSubstance).filter(Boolean))];
  if (parts.length > MAX_INGREDIENTS) {
    skippedBig++;
    continue;
  }
  products++;
  const name = [...parts].sort().join(" and "); // same combo, same name, whatever the label order
  let d = byName.get(name);
  if (!d) {
    d = { name, epc: new Set(), forms: new Set(), routes: new Set(), aliases: new Set() };
    byName.set(name, d);
  }
  for (const pc of c[C.classes].split(/,\s*(?=[^\]]*(?:\[|$))/)) {
    const m = pc.trim().match(/^(.*)\s\[EPC\]$/);
    if (m) d.epc.add(m[1].trim());
  }
  if (c[C.form]) d.forms.add(c[C.form].toLowerCase());
  const routes = c[C.route].split(/;\s*/).map((r) => r.trim().toLowerCase()).filter(Boolean);
  for (const r of routes) d.routes.add(r);
  const alias = raw.join(" and ");
  if (alias !== name && d.aliases.size < 4) d.aliases.add(alias);

  // Strength as printed: "5" + "mg/mL" -> "5 mg/mL". Combination products
  // list one strength per ingredient, split by ";", in SUBSTANCENAME order.
  const nums = c[C.strength].split(/;\s*/).map((s) => s.trim());
  const units = c[C.unit].split(/;\s*/).map((s) => s.trim());
  const strength = nums.map((n, i) => (n && units[i] ? `${n} ${units[i]}` : "")).filter(Boolean).join("; ");
  kept.push({
    id: c[C.id],
    ndc: c[C.ndc],
    name,
    parts,
    prop: c[C.prop].trim(),
    nonprop: c[C.nonprop].trim(),
    form: c[C.form].toLowerCase(),
    routes,
    strength,
    single: parts.length === 1 && nums.length === 1,
  });
}

const drugs = [...byName.values()]
  .sort((a, b) => byNameAsc(a.name, b.name))
  .map((d) => ({
    name: d.name,
    epc: [...d.epc].sort(),
    forms: [...d.forms].sort(),
    routes: [...d.routes].sort(),
    ...(d.aliases.size ? { aliases: [...d.aliases].sort() } : {}),
  }));

{
  const source = {
    name: "FDA National Drug Code Directory, product file",
    url: URL_NDC,
    filter: `PRODUCTTYPENAME = ${KEEP_TYPE}; not unapproved homeopathic or medical gas; at most ${MAX_INGREDIENTS} active ingredients`,
    built: today,
    products,
  };
  // One drug per line keeps the file small and easy to diff.
  const body = drugs.map((d) => "  " + JSON.stringify(d)).join(",\n");
  writeFileSync(join(ROOT, "data", "drugs.json"), `{\n"source": ${JSON.stringify(source)},\n"drugs": [\n${body}\n]\n}\n`);
  console.log(`Wrote data/drugs.json: ${drugs.length} generics from ${products} products (${skippedBig} products with more than ${MAX_INGREDIENTS} ingredients left out)`);
}

// ---------------------------------------------------------------------------
// 2. brands.json: proprietary name -> generic name(s).
// ---------------------------------------------------------------------------
// A proprietary name counts as a brand only when it is not just the generic
// name again. Labelers often put "Midazolam" or "Heparin Sodium in Dextrose"
// in the proprietary column.
const genericWords = new Set();
for (const d of drugs) {
  // Kits are named after the brand products inside them ("kenalog and lidocaine"), so skip them here.
  if (d.forms.length === 1 && d.forms[0] === "kit") continue;
  for (const part of d.name.split(" and ")) for (const w of part.split(/[\s-]+/)) if (w.length > 3) genericWords.add(w);
}
const NOT_BRAND_WORDS = new Set([
  "injection", "tablets", "tablet", "capsules", "capsule", "solution", "sterile", "water", "saline", "dextrose",
  "sodium", "potassium", "chloride", "oral", "topical", "cream", "ointment", "extended", "release", "kit", "with",
  "and", "in", "for", "plus", "hcl", "usp", "n/a", "pack", "gel", "lotion", "spray", "suspension", "syrup",
  "non-proprietary", "name", "proprietary", "none", "unknown",
]);

/** The brand part of a proprietary name: leading words, lowercase, no strengths. */
function brandKey(prop) {
  let s = prop.toLowerCase().replace(/[®™]/g, "").replace(/\s+/g, " ").trim();
  // Cut at the first digit, slash, comma, bracket or percent: "Humulin 70/30" -> "humulin".
  s = s.replace(/[\d/,(%[].*$/, "").trim();
  s = s.replace(/[\s.-]+$/, "");
  return s;
}

const brandMap = new Map(); // brand -> Map(generic -> product count)
for (const k of kept) {
  const key = brandKey(k.prop);
  if (key.length < 3 || key.length > 30) continue;
  if (!/^[a-z][a-z' .-]*$/.test(key)) continue;
  const words = key.split(/[\s.-]+/).filter(Boolean);
  if (words.length > 3) continue;
  // Not a brand if any word is a generic ingredient word (of any drug) or a
  // plain packaging word, or the name equals the label's generic name.
  if (words.some((w) => genericWords.has(w) || NOT_BRAND_WORDS.has(w))) continue;
  if (normalizeSubstance(key) === k.name || key === k.nonprop.toLowerCase()) continue;
  // Not a brand if it is the generic name of some other drug ("Air", "Oxygen").
  if (byName.has(key) || byName.has(normalizeSubstance(key))) continue;
  // A word that also starts the label's generic name is the generic, shortened.
  const nonpropFirst = k.nonprop.toLowerCase().split(/[\s,;-]+/)[0];
  if (nonpropFirst && words[0] === nonpropFirst) continue;
  if (!brandMap.has(key)) brandMap.set(key, new Map());
  const g = brandMap.get(key);
  g.set(k.name, (g.get(k.name) ?? 0) + 1);
}
const MAX_GENERICS_PER_BRAND = 4;
const brandEntries = [...brandMap.entries()]
  .map(([brand, g]) => [brand, [...g.entries()].sort((a, b) => b[1] - a[1] || byNameAsc(a[0], b[0])).slice(0, MAX_GENERICS_PER_BRAND).map((x) => x[0])])
  .sort((a, b) => byNameAsc(a[0], b[0]));
// For each generic, the brand on the most products: the one to show as "generic (Brand)".
const mainBrand = new Map(); // generic -> [brand, count]
for (const [brand, g] of brandMap) {
  for (const [generic, n] of g) {
    const cur = mainBrand.get(generic);
    if (!cur || n > cur[1] || (n === cur[1] && (brand.length < cur[0].length || (brand.length === cur[0].length && brand < cur[0])))) mainBrand.set(generic, [brand, n]);
  }
}
{
  const multi = brandEntries.filter((e) => e[1].length > 1).length;
  const generics = new Set(brandEntries.flatMap((e) => e[1]));
  const source = {
    name: "FDA National Drug Code Directory, product file, PROPRIETARYNAME column",
    url: URL_NDC,
    built: today,
    rule: "A proprietary name is kept as a brand when it has no generic ingredient word in it and is not the label's generic name. Text after the first digit is cut (Humulin 70/30 becomes humulin). A brand can point to several generics, most products first, at most " + MAX_GENERICS_PER_BRAND + ".",
    brands: brandEntries.length,
    brandsWithSeveralGenerics: multi,
    genericsWithABrand: generics.size,
  };
  const body = brandEntries.map(([b, g]) => `  ${JSON.stringify(b)}: ${JSON.stringify(g.length === 1 ? g[0] : g)}`).join(",\n");
  const main = [...mainBrand.entries()].sort((a, b) => byNameAsc(a[0], b[0])).map(([g, [b]]) => `  ${JSON.stringify(g)}: ${JSON.stringify(b)}`).join(",\n");
  writeFileSync(join(ROOT, "data", "brands.json"), `{\n"source": ${JSON.stringify(source)},\n"brands": {\n${body}\n},\n"main": {\n${main}\n}\n}\n`);
  console.log(`Wrote data/brands.json: ${brandEntries.length} brand names for ${generics.size} generics (${multi} brands point to more than one generic)`);
}
const isBrand = (prop) => brandMap.has(brandKey(prop));

// ---------------------------------------------------------------------------
// 3. strengths.json: real strengths for each generic, by dosage form.
// ---------------------------------------------------------------------------
{
  const byGeneric = new Map(); // name -> Map("strength|form" -> count)
  for (const k of kept) {
    if (!k.strength) continue;
    if (!byGeneric.has(k.name)) byGeneric.set(k.name, new Map());
    const key = `${k.strength}|${k.form}`;
    const m = byGeneric.get(k.name);
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  const names = [...byGeneric.keys()].sort(byNameAsc);
  let rows = 0;
  const body = names
    .map((n) => {
      const list = [...byGeneric.get(n).keys()].sort(byNameAsc);
      rows += list.length;
      return `  ${JSON.stringify(n)}: ${JSON.stringify(list)}`;
    })
    .join(",\n");
  const source = {
    name: "FDA National Drug Code Directory, product file, ACTIVE_NUMERATOR_STRENGTH and ACTIVE_INGRED_UNIT columns",
    url: URL_NDC,
    built: today,
    format: "generic name -> list of 'strength|dosage form'. Combination products list one strength per ingredient, split by '; '.",
    generics: names.length,
    rows,
  };
  writeFileSync(join(ROOT, "data", "strengths.json"), `{\n"source": ${JSON.stringify(source)},\n"strengths": {\n${body}\n}\n}\n`);
  console.log(`Wrote data/strengths.json: ${rows} strength and form rows for ${names.length} generics`);
}

// ---------------------------------------------------------------------------
// 4. packages.json: package NDC index for the scan check.
// ---------------------------------------------------------------------------
{
  const pkg = table(unzipEntry(zip, "package.txt").toString("utf8"));
  const P = { id: pkg.col("PRODUCTID"), code: pkg.col("NDCPACKAGECODE"), desc: pkg.col("PACKAGEDESCRIPTION") };

  // Size limit: injectables and oral solids only. These are what a cabinet
  // pocket holds as single vials, syringes, tablets and capsules.
  const inIndex = (form) => /^(injection|tablet|capsule)/.test(form);

  // Whole-file facts, for the report: how often the 10 digits alone are not enough.
  const all10 = new Map(); // 10 digits -> Set(hyphenated)
  const formats = { "4-4-2": 0, "5-3-2": 0, "5-4-1": 0 };
  const labelers = new Set();
  for (const r of pkg.rows) {
    const code = r[P.code];
    const [a, b, c] = code.split("-");
    const f = `${a.length}-${b.length}-${c.length}`;
    if (!(f in formats)) continue;
    formats[f]++;
    labelers.add(a);
    const ten = a + b + c;
    if (!all10.has(ten)) all10.set(ten, new Set());
    all10.get(ten).add(code);
  }
  const collisions = [...all10.entries()].filter(([, s]) => s.size > 1);
  // A weaker lookup: knowing only which labeler codes exist. A 10-digit code
  // can start with a 4-digit or a 5-digit labeler; count how many could be both.
  // 5-3-2 and 5-4-1 share the labeler, so a labeler list can never tell those two apart.
  const readings = { 1: 0, 2: 0, 3: 0 };
  for (const ten of all10.keys()) {
    const n = (labelers.has(ten.slice(0, 4)) ? 1 : 0) + (labelers.has(ten.slice(0, 5)) ? 2 : 0);
    readings[n]++;
  }

  const productById = new Map(kept.filter((k) => inIndex(k.form)).map((k) => [k.id, k]));
  const rowsByProduct = new Map();
  for (const r of pkg.rows) {
    const k = productById.get(r[P.id]);
    if (!k) continue;
    const suffix = r[P.code].split("-")[2];
    // Volume of the innermost container, for liquids: "... / 2 mL in 1 VIAL".
    const inner = r[P.desc].split(" / ").pop();
    const m = inner.match(/^\s*(\d*\.?\d+)\s*mL in 1 /i);
    const entry = m ? `${suffix}=${parseFloat(m[1])}` : suffix;
    if (!rowsByProduct.has(k.id)) rowsByProduct.set(k.id, []);
    rowsByProduct.get(k.id).push(entry);
  }

  const index = (list) => {
    const m = new Map();
    return { of: (v) => (m.has(v) ? m.get(v) : (m.set(v, list.push(v) - 1), list.length - 1)) };
  };
  const generics = [];
  const forms = [];
  const strengths = [];
  const brands = [];
  const gi = index(generics);
  const fi = index(forms);
  const si = index(strengths);
  const bi = index(brands);
  const lines = [];
  let packages = 0;
  for (const [id, list] of rowsByProduct) {
    const k = productById.get(id);
    const unique = [...new Set(list)];
    packages += unique.length;
    const brand = isBrand(k.prop) ? bi.of(k.prop) : "";
    lines.push([k.ndc, gi.of(k.name), si.of(k.strength), fi.of(k.form), brand, unique.join(" ")].join("|"));
  }
  lines.sort(byNameAsc);
  const source = {
    name: "FDA National Drug Code Directory, package file joined to the product file",
    url: URL_NDC,
    built: today,
    filter: "Prescription products whose dosage form starts with INJECTION, TABLET or CAPSULE (injectables and oral solids)",
    format: "products: 'productNDC|generic index|strength index|form index|brand index or empty|package suffixes'. A suffix like '01=2' means the innermost container holds 2 mL.",
    products: lines.length,
    packages,
    wholeFile: {
      note: "Counted over every package in the FDA package file, not just the ones kept here",
      packages: pkg.rows.length,
      formats,
      distinctTenDigitCodes: all10.size,
      tenDigitCodesSharedByTwoPackages: collisions.length,
      sharedExamples: collisions.slice(0, 5).map(([ten, s]) => ({ digits: ten, packages: [...s] })),
      readingsLeftWithOnlyALabelerList: readings,
    },
  };
  const json = `{\n"source": ${JSON.stringify(source)},\n"generics": ${JSON.stringify(generics)},\n"forms": ${JSON.stringify(forms)},\n"strengths": ${JSON.stringify(strengths)},\n"brands": ${JSON.stringify(brands)},\n"products": [\n${lines.map((l) => JSON.stringify(l)).join(",\n")}\n]\n}\n`;
  writeFileSync(join(ROOT, "data", "packages.json"), json);
  console.log(`Wrote data/packages.json: ${packages} packages of ${lines.length} products (${(json.length / 1e6).toFixed(2)} MB)`);
  console.log(`  Whole FDA package file: ${pkg.rows.length} packages; ${collisions.length} ten-digit codes are shared by two packages; readings left with only a labeler list: ${JSON.stringify(readings)}`);
}
