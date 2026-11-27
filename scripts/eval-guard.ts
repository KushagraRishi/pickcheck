// Measures the override guard. Writes one log per section to logs/.
//
//   npm run eval:brand     logs/brand.txt     brand search
//   npm run eval:intent    logs/intent.txt    intent inference on the synthetic patients
//   npm run eval:barcode   logs/barcode.txt   barcode round trip
//   npm run eval:dose      logs/dose.txt      dose check
//   npm run eval:guard     all four
//
// Every number here is computed from the data files in data/. Where a result
// is true by design, the log says so.

import bwipjs from "bwip-js/node";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBarcodes, prepareZXingModule } from "zxing-wasm/reader";
import { CONFIG } from "../src/core/config.ts";
import {
  catalog,
  catalogData,
  checkDose,
  createPackageIndex,
  createStrengths,
  buildGs1Hri,
  gtin14FromNdc10,
  ndcReadings,
  orderState,
  overrideSearch,
  parseBundle,
  parseStrength,
  readScan,
  upcaFromNdc10,
  validateGtin,
  type PackagesFile,
  type PatientRecord,
  type Product,
} from "../src/core/guard.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);
const frac = (n: number, d: number) => `${n} of ${d} (${pct(n, d)})`;

function writer(file: string) {
  const out: string[] = [];
  return {
    say: (s = "") => out.push(s),
    done() {
      mkdirSync(join(ROOT, "logs"), { recursive: true });
      writeFileSync(join(ROOT, "logs", file), out.join("\n") + "\n");
      console.log(out.join("\n"));
      console.log(`\n(wrote logs/${file})\n`);
    },
  };
}

const builtOn = String(catalogData.drugs.source.built);
const isHighAlert = (name: string) => Boolean(catalog.isHighAlert(name));
const classOf = (name: string) => catalog.get(name)?.epc ?? [];
const otherClass = (a: string, b: string) => {
  const A = classOf(a);
  const B = classOf(b);
  return A.length > 0 && B.length > 0 && !A.some((c) => B.includes(c));
};

// ---------------------------------------------------------------------------
// (a) Brand search
// ---------------------------------------------------------------------------
function brand() {
  const { say, done } = writer("brand.txt");
  const ndc = Object.entries(catalogData.brands.brands).map(([b, g]) => ({ brand: b, generics: Array.isArray(g) ? g : [g], legacy: false }));
  const legacyMap = new Map<string, string[]>();
  for (const e of catalogData.legacyBrands.brands) legacyMap.set(e.brand, [...(legacyMap.get(e.brand) ?? []), e.generic]);
  const legacy = [...legacyMap.entries()].map(([b, g]) => ({ brand: b, generics: g, legacy: true }));
  const all = [...ndc, ...legacy];

  say("PickCheck brand search report");
  say(`Data: ${catalog.drugs.length} generic names and ${ndc.length} brand names from the FDA NDC directory (built ${builtOn}),`);
  say(`plus ${legacy.length} old brand names checked against Drugs@FDA (for example Versed, which the NDC directory no longer lists).`);
  say("");
  say("Question: a nurse types the first letters of a BRAND name. Does the search show the right generic at all?");
  say("  Today's cabinet: first letters of the generic name only (the Vanderbilt cabinet showed generic names only).");
  say("  Brand-aware search: first letters of a generic, of an ingredient, or of a brand.");
  say("");
  say("  letters  today's search shows the right generic   brand-aware search shows it");
  for (const k of [2, 3, 4, 5]) {
    let today = 0;
    let aware = 0;
    for (const b of all) {
      const typed = b.brand.slice(0, k);
      if (catalog.searchToday(typed).some((d) => b.generics.includes(d.name))) today++;
      if (catalog.searchNames(typed).some((h) => b.generics.includes(h.drug.name))) aware++;
    }
    say(`  ${k}        ${frac(today, all.length).padEnd(40)} ${frac(aware, all.length)}`);
  }
  say("");
  // The 2-letter case in detail.
  let fail = 0;
  let failWithHighAlert = 0;
  let failWithHighAlertOtherClass = 0;
  let failEmpty = 0;
  const listLengths: number[] = [];
  for (const b of all) {
    const typed = b.brand.slice(0, 2);
    const hits = catalog.searchToday(typed);
    if (hits.some((d) => b.generics.includes(d.name))) continue;
    fail++;
    listLengths.push(hits.length);
    if (hits.length === 0) failEmpty++;
    if (hits.some((d) => isHighAlert(d.name))) failWithHighAlert++;
    if (hits.some((d) => isHighAlert(d.name) && b.generics.every((g) => otherClass(g, d.name)))) failWithHighAlertOtherClass++;
  }
  listLengths.sort((x, y) => x - y);
  say("Two letters, today's search, in detail");
  say(`  Brand names where the right generic is not shown at all: ${frac(fail, all.length)}`);
  say(`  Of those, the list is empty: ${frac(failEmpty, fail)}`);
  say(`  Of those, the list shows at least one ISMP high-alert drug: ${frac(failWithHighAlert, fail)}`);
  say(`  Of those, the list shows a high-alert drug from another drug class than the one wanted: ${frac(failWithHighAlertOtherClass, fail)}`);
  say(`  Median number of other generics shown instead: ${listLengths[Math.floor(listLengths.length / 2)] ?? 0}`);
  say("");
  say("The Vanderbilt search");
  const veToday = catalog.searchToday("ve").map((d) => d.name);
  const veAware = catalog.searchNames("ve");
  say(`  "ve", today's search: ${veToday.length} generics, first is ${veToday[0]}. midazolam shown: ${veToday.includes("midazolam") ? "yes" : "no"}.`);
  say(`  "ve", brand-aware: ${veAware.length} generics. midazolam shown: ${veAware.some((h) => h.drug.name === "midazolam") ? `yes, through the brand name ${veAware.find((h) => h.drug.name === "midazolam")!.brand}` : "no"}.`);
  const versed = catalog.searchNames("versed");
  say(`  "versed", today's search: ${catalog.searchToday("versed").length} results. Brand-aware: ${versed.map((h) => catalog.label(h.drug.name, h.brand)).join(", ")}.`);
  say("");
  say("Brands that name more than one generic (shown as separate rows, most products first)");
  const multi = all.filter((b) => b.generics.length > 1);
  say(`  ${multi.length} brand names. Examples: ${multi.slice(0, 4).map((b) => `${b.brand} -> ${b.generics.join(" | ")}`).join("; ")}`);
  const combos = all.filter((b) => b.generics.some((g) => g.includes(" and ")));
  say(`  Brand names of combination products: ${combos.length} (for example percocet -> ${catalogData.brands.brands["percocet"]}).`);
  say("");
  say("Note: the brand-aware column is 100% by design. It searches the same brand list the test is built from.");
  say("The measured part is the first column: how often a generic-only search cannot find the drug behind a brand name,");
  say("and how often a high-alert drug is on the screen instead.");
  done();
}

// ---------------------------------------------------------------------------
// (b) Intent inference
// ---------------------------------------------------------------------------
function loadPatients(): PatientRecord[] {
  const dir = join(ROOT, "data", "fhir");
  return readdirSync(dir)
    .filter((f) => /^pt-.*\.json$/.test(f))
    .sort()
    .map((f) => {
      const r = parseBundle(readFileSync(join(dir, f), "utf8"), catalog, { now: () => new Date("2026-11-26T12:00:00Z") });
      if (!r.ok) throw new Error(`${f}: ${r.errors.join(" ")}`);
      return r.patient;
    });
}

function intent() {
  const { say, done } = writer("intent.txt");
  const patients = loadPatients();
  interface Case {
    patient: PatientRecord;
    drug: string;
    state: "pending" | "verified";
    via: "generic" | "brand";
    typed: string;
    k: number;
  }
  const cases: Case[] = [];
  for (const p of patients) {
    for (const o of p.orders) {
      const s = orderState(o);
      if (!o.drug || (s !== "pending" && s !== "verified")) continue;
      const brand = o.brand ?? catalog.mainBrand(o.drug);
      for (const k of [2, 3, 4, 5]) {
        if (o.drug.length >= k) cases.push({ patient: p, drug: o.drug, state: s, via: "generic", typed: o.drug.slice(0, k), k });
        if (brand && brand.length >= k) cases.push({ patient: p, drug: o.drug, state: s, via: "brand", typed: brand.slice(0, k), k });
      }
    }
  }
  const orders = new Set(cases.map((c) => `${c.patient.id}|${c.drug}`)).size;

  interface Tally {
    n: number;
    first: number;
    shown: number;
    highAlertAbove: number;
  }
  const tally = (): Tally => ({ n: 0, first: 0, shown: 0, highAlertAbove: 0 });
  const run = (c: Case, system: "today" | "pickcheck", t: Tally) => {
    const rows = overrideSearch(c.typed, c.patient, system, catalog).rows.map((r) => r.name);
    const at = rows.indexOf(c.drug);
    const above = at < 0 ? rows : rows.slice(0, at);
    t.n++;
    if (at === 0) t.first++;
    if (at >= 0) t.shown++;
    if (above.some((n) => isHighAlert(n) && otherClass(c.drug, n))) t.highAlertAbove++;
  };

  say("PickCheck intent inference report");
  say(`Benchmark: ${patients.length} synthetic patients (data/fhir), ${orders} active orders that name a drug in the catalog.`);
  say("For each order, the simulated nurse types the first 2, 3, 4 and 5 letters of the generic name, and of the brand name");
  say("(the brand written on the order, else the most common brand in the FDA data), in Override mode.");
  say(`Cases: ${cases.length}. The intended drug is the ordered drug.`);
  say("  Today's search: first letters of the generic name, A to Z.");
  say("  PickCheck: brand-aware search, ranked with the patient's orders.");
  say(`  Lists are cut at ${CONFIG.search.maxResults} rows in both.`);
  say("");
  const row = (label: string, list: Case[]) => {
    const a = tally();
    const b = tally();
    for (const c of list) {
      run(c, "today", a);
      run(c, "pickcheck", b);
    }
    say(`  ${label}  (${list.length} cases)`);
    say(`    intended drug ranked first:        today ${frac(a.first, a.n)}   PickCheck ${frac(b.first, b.n)}`);
    say(`    intended drug shown at all:        today ${frac(a.shown, a.n)}   PickCheck ${frac(b.shown, b.n)}`);
    say(`    high-alert drug of another class`);
    say(`    ranked above it (or shown without it): today ${frac(a.highAlertAbove, a.n)}   PickCheck ${frac(b.highAlertAbove, b.n)}`);
  };
  say("All cases");
  row("all", cases);
  say("");
  say("By what was typed");
  row("generic name typed", cases.filter((c) => c.via === "generic"));
  row("brand name typed  ", cases.filter((c) => c.via === "brand"));
  say("");
  say("By number of letters");
  for (const k of [2, 3, 4, 5]) row(`${k} letters`, cases.filter((c) => c.k === k));
  say("");
  say("By the state of the order");
  row("waiting for pharmacist review (the real use of override)", cases.filter((c) => c.state === "pending"));
  row("already checked (also in the profile)                 ", cases.filter((c) => c.state === "verified"));
  say("");

  // Where PickCheck did not put the intended drug first.
  const misses = cases
    .map((c) => ({ c, rows: overrideSearch(c.typed, c.patient, "pickcheck", catalog).rows }))
    .filter(({ c, rows }) => rows[0]?.name !== c.drug);
  say(`PickCheck misses (intended drug not first): ${misses.length}`);
  for (const { c, rows } of misses.slice(0, 20)) {
    say(`  ${c.patient.name}: wanted ${c.drug} (${c.state}), typed "${c.typed}" -> first row ${rows[0]?.name ?? "none"}${rows[0]?.order ? " (also on this patient's orders)" : ""}`);
  }
  if (misses.length > 20) say(`  and ${misses.length - 20} more`);
  say("");

  // One slip of the finger: swap the 2nd and 3rd letters of a 5-letter start.
  const typos = cases.filter((c) => c.k === 5 && c.typed[1] !== c.typed[2]).map((c) => ({ ...c, typed: c.typed[0] + c.typed[2] + c.typed[1] + c.typed.slice(3) }));
  say("One typing slip: the 2nd and 3rd of 5 letters swapped");
  row("typo", typos);
  say("");
  say("The Vanderbilt shape, on the scenario patient");
  const p1 = patients[0];
  for (const typed of ["ve", "vers", "versed", "mi"]) {
    const t = overrideSearch(typed, p1, "today", catalog).rows.map((r) => r.name);
    const g = overrideSearch(typed, p1, "pickcheck", catalog);
    say(`  "${typed}": today first row = ${t[0] ?? "none"} (midazolam ${t.includes("midazolam") ? `at ${t.indexOf("midazolam") + 1}` : "not shown"}); PickCheck first row = ${g.rows[0]?.name ?? "none"}. ${g.intent?.message ?? ""}`);
  }
  say("");
  say("Read this with care:");
  say("  1. The patients are synthetic and few. This shows how the ranking behaves, not how often it is right in a hospital.");
  say("  2. The benchmark assumes the nurse wants a drug that is on the orders. Under that assumption a high first-rank");
  say("     rate for PickCheck is partly by design: it ranks ordered drugs first. The misses above are the honest part:");
  say("     two of the same patient's orders match the same letters, so only one can be first. PickCheck prefers an order");
  say("     that is still waiting for review, then the closer match.");
  say("  3. Today's numbers are a plain property of an A to Z prefix search over the FDA generic names.");
  done();
}

// ---------------------------------------------------------------------------
// (c) Barcode round trip
// ---------------------------------------------------------------------------
async function barcode() {
  const { say, done } = writer("barcode.txt");
  const file = JSON.parse(readFileSync(join(ROOT, "data", "packages.json"), "utf8")) as PackagesFile;
  const index = createPackageIndex(file);
  const wasm = readFileSync(join(ROOT, "node_modules", "zxing-wasm", "dist", "reader", "zxing_reader.wasm"));
  prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });

  // A fixed sample: every k-th package, so each run uses the same NDCs.
  const N = 300;
  const all: { ndc: string; format: string; generic: string }[] = [];
  index.each((p) => all.push({ ndc: p.ndc, format: p.format, generic: p.generic }));
  const stepSize = Math.floor(all.length / N);
  const sample = Array.from({ length: N }, (_, i) => all[i * stepSize]);
  const white = { backgroundcolor: "FFFFFF", paddingwidth: 10, paddingheight: 10 };

  const res = { made: 0, decoded: 0, textOk: 0, parsed: 0, resolvedOne: 0, resolvedRight: 0, lotOk: 0, expiryOk: 0 };
  const byKind: Record<string, { n: number; right: number }> = { "GS1 DataMatrix": { n: 0, right: 0 }, "UPC-A": { n: 0, right: 0 } };
  const byFormat: Record<string, { n: number; right: number }> = {};
  const failures: string[] = [];
  for (const [i, s] of sample.entries()) {
    const ten = s.ndc.replace(/-/g, "");
    const kind = i % 3 === 2 ? "UPC-A" : "GS1 DataMatrix";
    const lot = `L${1000 + i}`;
    const text = kind === "UPC-A" ? upcaFromNdc10(ten) : buildGs1Hri({ gtin: gtin14FromNdc10(ten), expiry: "281231", lot, serial: `S${i}` });
    const png = await bwipjs.toBuffer(kind === "UPC-A" ? { bcid: "upca", text, scale: 3, ...white } : { bcid: "gs1datamatrix", text, scale: 4, ...white });
    res.made++;
    byKind[kind].n++;
    byFormat[s.format] ??= { n: 0, right: 0 };
    byFormat[s.format].n++;
    const found = await readBarcodes(new Uint8Array(png), { formats: ["DataMatrix", "UPC-A", "EAN-13"], textMode: "Plain", tryHarder: true });
    if (!found[0]?.text) {
      failures.push(`${s.ndc}: not decoded`);
      continue;
    }
    res.decoded++;
    const read = readScan(found[0].text, new Date("2026-11-26T00:00:00Z"));
    if (!read.ok) {
      failures.push(`${s.ndc}: ${read.error}`);
      continue;
    }
    res.parsed++;
    if (read.candidates[0] === ten) res.textOk++;
    const matches = read.candidates.flatMap((c) => index.resolve(c));
    if (matches.length === 1) res.resolvedOne++;
    if (matches.length === 1 && matches[0].ndc === s.ndc) {
      res.resolvedRight++;
      byKind[kind].right++;
      byFormat[s.format].right++;
    } else failures.push(`${s.ndc}: resolved to ${matches.map((m) => m.ndc).join(", ") || "nothing"}`);
    if (kind !== "UPC-A") {
      if (read.lot === lot) res.lotOk++;
      if (read.expiry === "2028-12-31") res.expiryOk++;
    }
  }

  const src = file.source as Record<string, any>;
  const whole = src.wholeFile;
  say("PickCheck barcode report");
  say(`Package index: ${index.size} packages of ${src.products} products (${src.filter}).`);
  say(`Built ${src.built} from the FDA NDC directory. File size ${(readFileSync(join(ROOT, "data", "packages.json")).length / 1e6).toFixed(2)} MB.`);
  say("");
  say(`Round trip on ${N} real NDCs (every ${stepSize}th package in the index, the same ones each run)`);
  say("  Each NDC is put in a GTIN, drawn as a barcode (bwip-js), read back from the image (zxing-wasm),");
  say("  parsed (check digit, GS1 fields), and resolved to a hyphenated NDC by lookup in the index.");
  say(`  Barcodes made: ${res.made} (${byKind["GS1 DataMatrix"].n} GS1 DataMatrix with expiry, lot and serial; ${byKind["UPC-A"].n} UPC-A)`);
  say(`  Decoded from the image: ${frac(res.decoded, res.made)}`);
  say(`  Parsed with a valid check digit: ${frac(res.parsed, res.made)}`);
  say(`  10 NDC digits read back unchanged: ${frac(res.textOk, res.made)}`);
  say(`  Resolved to exactly one package: ${frac(res.resolvedOne, res.made)}`);
  say(`  Resolved to the right hyphenated NDC: ${frac(res.resolvedRight, res.made)}`);
  for (const [k, v] of Object.entries(byKind)) say(`    ${k}: ${frac(v.right, v.n)}`);
  for (const [k, v] of Object.entries(byFormat).sort()) say(`    NDC format ${k}: ${frac(v.right, v.n)}`);
  say(`  Lot read back (DataMatrix only): ${frac(res.lotOk, byKind["GS1 DataMatrix"].n)}`);
  say(`  Expiry read back (DataMatrix only): ${frac(res.expiryOk, byKind["GS1 DataMatrix"].n)}`);
  say(`  Failures: ${failures.length ? failures.join("; ") : "none"}`);
  say("");
  say("Why the lookup is needed");
  say("  A barcode holds 10 NDC digits with no hyphens. They can be split 4-4-2, 5-3-2 or 5-4-1.");
  // For the sample: how many of the three readings exist in the index?
  let oneReading = 0;
  for (const s of sample) {
    const ten = s.ndc.replace(/-/g, "");
    const real = ndcReadings(ten).filter((r) => index.byNdc(r.ndc)).length;
    if (real === 1) oneReading++;
  }
  say(`  Digits alone: every one of the ${N} codes has 3 possible readings. ${N} of ${N} are ambiguous.`);
  say(`  With the package list: ${frac(oneReading, N)} have exactly one reading that is a real package.`);
  say(`  Over the whole FDA package file (${whole.packages} packages; counted when the index was built):`);
  say(`    formats: ${Object.entries(whole.formats).map(([k, v]) => `${k}: ${v}`).join(", ")}`);
  say(`    distinct 10-digit codes: ${whole.distinctTenDigitCodes}`);
  say(`    10-digit codes shared by two different packages: ${whole.tenDigitCodesSharedByTwoPackages}`);
  const r = whole.readingsLeftWithOnlyALabelerList;
  say(`    with only a list of labeler codes (no package list): ${r["1"]} codes have one reading left, ${r["2"]} have two, ${r["3"]} have three`);
  say(`    so ${frac(r["2"] + r["3"], whole.distinctTenDigitCodes)} stay ambiguous until the package list is used.`);
  say("");

  // Damaged codes must be refused, not guessed.
  let badCheck = 0;
  let badCheckRefused = 0;
  let notDrug = 0;
  let notDrugRefused = 0;
  for (const s of sample) {
    const gtin = gtin14FromNdc10(s.ndc.replace(/-/g, ""));
    // Change one digit of the NDC part. A single wrong digit always breaks a mod-10 check.
    const pos = 5;
    const wrong = gtin.slice(0, pos) + String((Number(gtin[pos]) + 1) % 10) + gtin.slice(pos + 1);
    badCheck++;
    if (!validateGtin(wrong).ok && !readScan(`01${wrong}`).ok) badCheckRefused++;
    // A valid GTIN that is not a drug code (prefix 00 instead of 03).
    const body = `000${s.ndc.replace(/-/g, "")}`;
    const other = gtin14FromNdc10(s.ndc.replace(/-/g, "")).slice(0, 1) + "00" + body.slice(3);
    const fixed = other.slice(0, 13);
    let sum = 0;
    for (let i = fixed.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += Number(fixed[i]) * w;
    const valid = fixed + String((10 - (sum % 10)) % 10);
    notDrug++;
    if (validateGtin(valid).ok && !readScan(valid).ok) notDrugRefused++;
  }
  say("Codes that must be refused");
  say(`  One digit changed (check digit no longer fits): ${frac(badCheckRefused, badCheck)} refused`);
  say(`  Valid GTIN that is not a drug code (does not start with 03): ${frac(notDrugRefused, notDrug)} refused`);
  say("");
  say("Note: the barcodes are generated here, clean and straight. This tests the decoding, the GS1 parsing and the NDC");
  say("lookup. It does not test a camera, glare, a curved vial or a worn label.");
  done();
}

// ---------------------------------------------------------------------------
// (d) Dose check
// ---------------------------------------------------------------------------
function dose() {
  const { say, done } = writer("dose.txt");
  const file = JSON.parse(readFileSync(join(ROOT, "data", "strengths.json"), "utf8")) as { strengths: Record<string, string[]> };
  const strengths = createStrengths(file);
  const generics = Object.keys(file.strengths);
  const rows = generics.flatMap((g) => strengths.for(g).map((p) => ({ g, p })));
  const C = CONFIG.dose;

  say("PickCheck dose check report");
  say(`Data: ${rows.length} real strength and form rows for ${generics.length} generics, from the FDA NDC directory (built ${builtOn}).`);
  say(`Rules: flag more than ${C.maxUnits} units for one dose; flag ${C.tenfold} or more units, or a tablet ${C.tenfold} times the dose (ten-fold);`);
  say(`flag less than half a tablet; flag a volume under ${C.minVolumeMl} mL (not for drugs measured in units, such as insulin);`);
  say(`caution when one vial holds ${C.manyDosesInContainer} or more doses.`);
  say("");

  // 1. Refusals: what share of real products can the check compare with a dose at all?
  const refuse: Record<string, number> = {};
  let readable = 0;
  for (const { p } of rows) {
    const st = p.strength.includes(";") ? null : parseStrength(p.strength);
    // Ask with a dose in the product's own unit, so only the product's shape can cause a refusal.
    const unit = st ? st.unit : "mg";
    const r = checkDose({ value: 1, unit }, p);
    if (r.kind === "refuse") refuse[r.code] = (refuse[r.code] ?? 0) + 1;
    else readable++;
  }
  say("1. Refusals: can the product be compared with a dose at all? (dose asked in the product's own unit)");
  say(`  Comparable: ${frac(readable, rows.length)}`);
  const why: Record<string, string> = {
    combination: "more than one drug in the product",
    form: "strength is per gram, per hour or per something else, not per tablet, vial or mL",
    no_strength: "strength unit not understood (percent by weight, allergen units and so on)",
  };
  for (const [code, n] of Object.entries(refuse).sort((a, b) => b[1] - a[1])) say(`  Refused, ${why[code] ?? code}: ${frac(n, rows.length)}`);
  say("  These are counted apart from the results below. A refusal is shown to the nurse as 'the dose was not checked'.");
  say("");

  // 2. Generated cases on oral solids and on vials sold as one unit.
  const single = rows.filter(({ p }) => {
    const st = p.strength.includes(";") ? null : parseStrength(p.strength);
    return st && st.per === "each" && /^(tablet|capsule|injection)/.test(p.form);
  });
  const gen = (factor: number) => {
    const t = { n: 0, ok: 0, caution: 0, flag: 0, refuse: 0, tenfold: 0 };
    for (const { p } of single) {
      const st = parseStrength(p.strength)!;
      const r = checkDose({ value: (st.amount * factor) / 1, unit: st.dim === "mass" ? "mg" : st.unit }, p);
      t.n++;
      t[r.kind]++;
      if (r.kind === "flag" && (r.code === "tenfold_too_weak" || r.code === "tenfold_too_strong")) t.tenfold++;
    }
    return t;
  };
  say(`2. Generated doses against ${single.length} real products sold as single units (tablets, capsules, single vials)`);
  say("  Correct doses (dose = 1 unit, 2 units, half a unit of the product's own strength)");
  for (const f of [1, 2, 0.5]) {
    const t = gen(f);
    say(`    dose = ${f} x strength: passed ${frac(t.ok, t.n)}, caution ${t.caution}, flagged ${t.flag}, refused ${t.refuse}`);
  }
  say("  Ten-fold doses");
  for (const f of [10, 0.1]) {
    const t = gen(f);
    say(`    dose = ${f} x strength: flagged ${frac(t.flag, t.n)} (as ten-fold: ${t.tenfold}), caution ${frac(t.caution, t.n)}, passed ${t.ok}, refused ${t.refuse}`);
  }
  say("  By design: these doses are built from the product's own strength, so the pass and flag rates follow from the rules.");
  say("  For 0.1 x strength, tablets and capsules are flagged (ten-fold). Vials get a caution instead of a flag,");
  say("  because a vial that holds 10 doses is normal for some drugs (insulin, heparin).");
  say("");

  // 3. The measured part: two real products of the same drug, one ordered, the other picked.
  let pairs = 0;
  let far = 0;
  let farFlag = 0;
  let farCaution = 0;
  let farOk = 0;
  let near = 0;
  let nearOk = 0;
  let nearFlag = 0;
  let nearCaution = 0;
  const genericsWithFar = new Set<string>();
  const genericsWithPairs = new Set<string>();
  const examples: string[] = [];
  for (const g of generics) {
    const mine = strengths
      .for(g)
      .map((p) => ({ p, st: p.strength.includes(";") ? null : parseStrength(p.strength) }))
      .filter((x) => x.st && x.st.per === "each" && /^(tablet|capsule)/.test(x.p.form));
    // One row per distinct strength, tablets and capsules together.
    const distinct = new Map<number, Product>();
    for (const x of mine) if (!distinct.has(x.st!.amount)) distinct.set(x.st!.amount, x.p);
    const list = [...distinct.entries()];
    for (const [a] of list) {
      for (const [b, pb] of list) {
        if (a === b) continue;
        pairs++;
        genericsWithPairs.add(g);
        const stb = parseStrength(pb.strength)!;
        // The order is for one unit of strength a. The nurse picks strength b.
        const r = checkDose({ value: a, unit: stb.dim === "mass" ? "mg" : stb.unit }, pb);
        const ratio = Math.max(a / b, b / a);
        if (ratio >= 10 - 1e-9) {
          far++;
          genericsWithFar.add(g);
          if (r.kind === "flag") farFlag++;
          else if (r.kind === "caution") farCaution++;
          else farOk++;
          if (examples.length < 6 && r.kind === "flag" && !examples.some((e) => e.startsWith(g))) examples.push(`${g}: order ${a} ${stb.unit}, picked ${pb.strength} ${pb.form.split(",")[0]} -> ${r.text}`);
        } else {
          near++;
          if (r.kind === "ok") nearOk++;
          else if (r.kind === "flag") nearFlag++;
          else nearCaution++;
        }
      }
    }
  }
  say("3. Wrong strength of the right drug (real product pairs, tablets and capsules)");
  say("  For every generic with two or more real strengths: the order is for one unit of strength A, the pick is strength B.");
  say(`  Ordered pairs: ${pairs}, over ${genericsWithPairs.size} generics.`);
  say(`  Generics with two real strengths 10 times apart or more: ${frac(genericsWithFar.size, genericsWithPairs.size)}`);
  say(`  Pairs 10 times apart or more: ${far}. Flagged ${frac(farFlag, far)}, caution ${farCaution}, passed ${farOk}.`);
  say(`  Pairs less than 10 times apart: ${near}. Passed ${frac(nearOk, near)}, caution ${frac(nearCaution, near)}, flagged ${frac(nearFlag, near)}.`);
  say("    (A flag on a near pair is not a false alarm: it means the pick needs more than 4 units or less than half of one.)");
  say("  Examples of flagged picks:");
  for (const e of examples) say(`    ${e}`);
  say("");

  // 4. Unit handling on the synthetic orders.
  const patients = loadPatients();
  const t = { orders: 0, ok: 0, caution: 0, flag: 0, refuse: {} as Record<string, number>, noProduct: 0 };
  for (const p of patients) {
    for (const o of p.orders) {
      if (!o.drug || (orderState(o) !== "verified" && orderState(o) !== "pending")) continue;
      t.orders++;
      const inj = ["IV", "IM", "subcut"].includes(o.route ?? "");
      const products = strengths.for(o.drug).filter((x) => (inj ? /^injection/.test(x.form) : o.route === "oral" ? /^(tablet|capsule|solution|syrup|suspension)/.test(x.form) : true));
      if (products.length === 0) {
        t.noProduct++;
        continue;
      }
      // The best any real product can do for this order.
      const results = products.map((x) => checkDose(o.dose ?? null, x));
      const best = results.find((r) => r.kind === "ok") ?? results.find((r) => r.kind === "caution") ?? results.find((r) => r.kind === "flag") ?? results[0];
      if (best.kind === "refuse") t.refuse[best.code] = (t.refuse[best.code] ?? 0) + 1;
      else t[best.kind]++;
    }
  }
  say("4. The orders of the synthetic patients, against the real products for the ordered drug and route");
  say(`  Active orders with a known drug: ${t.orders}`);
  say(`  At least one real product fits the dose: ${t.ok}`);
  say(`  Best product gets a caution: ${t.caution}. Best product is flagged: ${t.flag}.`);
  say(`  Refused: ${Object.entries(t.refuse).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}. No product of that route in the data: ${t.noProduct}.`);
  say("  (per_kg: dose per kg and no weight. rate: a drip rate. combination: more than one drug. no_dose: free-text order.)");
  done();
}

const which = process.argv[2] ?? "all";
if (which === "brand" || which === "all") brand();
if (which === "intent" || which === "all") intent();
if (which === "barcode" || which === "all") await barcode();
if (which === "dose" || which === "all") dose();
