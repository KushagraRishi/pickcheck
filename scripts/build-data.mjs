// Builds data/drugs.json from the FDA National Drug Code (NDC) directory.
//
// Source: FDA NDC directory, product file (ndctext.zip), free and public.
//   https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory
//   https://www.accessdata.fda.gov/cder/ndctext.zip
//
// Usage:
//   node scripts/build-data.mjs              download the zip, then build
//   node scripts/build-data.mjs --zip FILE   build from a zip you already have
//
// Output: one entry per distinct generic name (lowercase), with the FDA
// Established Pharmacologic Classes (EPC), dosage forms and routes.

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
  const res = await fetch(URL_NDC, { headers: { "User-Agent": "Mozilla/5.0 (pickcheck data build)" } });
  if (!res.ok) {
    if (existsSync(cached)) {
      console.log(`Download failed (${res.status}), using cached copy`);
      return readFileSync(cached);
    }
    throw new Error(`Download failed: ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(cached, buf);
  return buf;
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

const zip = await getZip();
const text = unzipEntry(zip, "product.txt").toString("utf8");
const lines = text.split(/\r?\n/);
const head = lines[0].split("\t");
const col = (name) => {
  const i = head.indexOf(name);
  if (i < 0) throw new Error(`Missing column ${name}`);
  return i;
};
const C = {
  type: col("PRODUCTTYPENAME"),
  nonprop: col("NONPROPRIETARYNAME"),
  form: col("DOSAGEFORMNAME"),
  route: col("ROUTENAME"),
  category: col("MARKETINGCATEGORYNAME"),
  substance: col("SUBSTANCENAME"),
  classes: col("PHARM_CLASSES"),
};

const byName = new Map();
let products = 0;
let skippedBig = 0;
for (const line of lines.slice(1)) {
  if (!line.trim()) continue;
  const c = line.split("\t");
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
  for (const r of c[C.route].split(/;\s*/)) if (r.trim()) d.routes.add(r.trim().toLowerCase());
  const alias = raw.join(" and ");
  if (alias !== name && d.aliases.size < 4) d.aliases.add(alias);
}

const drugs = [...byName.values()]
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  .map((d) => ({
    name: d.name,
    epc: [...d.epc].sort(),
    forms: [...d.forms].sort(),
    routes: [...d.routes].sort(),
    ...(d.aliases.size ? { aliases: [...d.aliases].sort() } : {}),
  }));

const out = {
  source: {
    name: "FDA National Drug Code Directory, product file",
    url: URL_NDC,
    filter: `PRODUCTTYPENAME = ${KEEP_TYPE}; not unapproved homeopathic or medical gas; at most ${MAX_INGREDIENTS} active ingredients`,
    built: new Date().toISOString().slice(0, 10),
    products,
  },
  drugs,
};
// One drug per line keeps the file small and easy to diff.
const body = drugs.map((d) => "  " + JSON.stringify(d)).join(",\n");
const json = `{\n"source": ${JSON.stringify(out.source)},\n"drugs": [\n${body}\n]\n}\n`;
writeFileSync(join(ROOT, "data", "drugs.json"), json);
console.log(`Wrote data/drugs.json: ${drugs.length} generics from ${products} products (${skippedBig} products with more than ${MAX_INGREDIENTS} ingredients left out)`);
