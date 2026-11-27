// The cabinet audit on a drug list.
//
//   npm run audit                    the VA National Formulary (October 2026) in data/formulary/
//   npm run audit -- <file.csv>      any list: a CSV with a drug column, or one name per line
//
// Writes <file>.audit.md and <file>.audit.csv next to the input. For the VA list it
// also writes logs/formulary.txt, with every number used in docs/FORMULARY-AUDIT.md.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { universeIndex } from "../src/core/confusable.ts";
import {
  agreementWithLists,
  auditDrugs,
  defaultKnowledge,
  highAlertText,
  letterHistogram,
  mapList,
  markdownReport,
  pairsCsv,
  parseList,
  storagePairs,
  type AuditResult,
  type MapResult,
  type TallManRule,
} from "../src/core/formulary/index.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VA = join(ROOT, "data", "formulary", "va-national-formulary-2026-10.csv");

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const input = args[0] ? resolve(args[0]) : VA;
const isVa = input === VA;
const writeLog = isVa || process.argv.includes("--log");

const text = readFileSync(input, "utf8");
const parsed = parseList(text);
if (parsed.entries.length === 0) {
  console.error(`No drug names found in ${input}. Give a CSV with a column called drug, generic or name, or one name per line.`);
  process.exit(1);
}
const k = defaultKnowledge();
const mapped: MapResult = mapList(parsed.entries, k.catalog);
const t0 = performance.now();
const result: AuditResult = auditDrugs(mapped.drugs, k);
const secs = (performance.now() - t0) / 1000;

// Same input, same output: run again with the drugs in reverse order and compare.
const again = auditDrugs([...mapped.drugs].reverse(), k);
const hash = (r: AuditResult) => createHash("sha256").update(JSON.stringify(r)).digest("hex");
const identical = hash(result) === hash(again);

const title = isVa ? "VA National Formulary, October 2026" : basename(input);
const base = input.replace(/\.[^.]+$/, "");
writeFileSync(`${base}.audit.md`, markdownReport(result, { title, map: mapped }));
writeFileSync(`${base}.audit.csv`, pairsCsv(result));
console.log(`${mapped.drugs.length} drugs audited, ${result.pairs.length} risky pairs, ${secs.toFixed(1)} s. Wrote ${basename(base)}.audit.md and ${basename(base)}.audit.csv`);

if (writeLog) {
  const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);
  const L: string[] = [];
  const c = result.counts;
  L.push("PickCheck cabinet audit of the VA National Formulary");
  L.push("Run: npm run audit (scripts/audit-formulary.ts). Every number below is computed from the files in data/.");
  L.push("");
  L.push("THE LIST");
  L.push("  VA National Formulary, October 2026 (U.S. Department of Veterans Affairs, Pharmacy Benefits Management Services). See docs/FORMULARY-AUDIT.md for the source and dates.");
  L.push(`  Rows (one per drug and dosage form): ${parsed.entries.length}`);
  L.push(`  Distinct names: ${mapped.distinct}`);
  L.push(`  Supplies set aside (VA class XA: bags, dressings, gloves, tape and similar): ${mapped.supplies}`);
  L.push(`  Matched to an FDA name PickCheck knows: ${mapped.mapped} of ${mapped.distinct} (${pct(mapped.mapped, mapped.distinct)}); of the ${mapped.distinct - mapped.supplies} that are not supplies: ${pct(mapped.mapped, mapped.distinct - mapped.supplies)}`);
  L.push(`    by method: exact ${mapped.byMethod.exact}, brand note ${mapped.byMethod.brand}, FDA name has one more word ${mapped.byMethod["salt-word"]}, biosimilar suffix dropped ${mapped.byMethod.biosimilar}`);
  L.push(`  Not matched: ${mapped.unmapped.length}`);
  L.push(`  Different FDA drug names after matching (several list names can give one drug): ${mapped.drugs.length}`);
  L.push("");
  L.push("  Sample of names that did not match (every 12th of the unmapped, in list order):");
  mapped.unmapped.filter((_, i) => i % 12 === 0).forEach((m) => L.push(`    ${m.raw}`));
  L.push("");
  L.push("  Names that matched by a looser method (all of them, so they can be checked):");
  for (const m of mapped.mappings) if (m.method === "salt-word" || m.method === "brand") L.push(`    ${m.method.padEnd(9)} ${m.raw} -> ${m.fda}`);
  L.push("");
  L.push("THE AUDIT");
  L.push(`  Rule (CONFIG.confusionTopK = ${result.topK}, src/core/confusable.ts): two drugs are flagged when one is among the ${result.topK} nearest names of the other, out of the 5,205 names of the FDA universe.`);
  L.push("  This is the definition of hit@10 in the pre-registered test (docs/PREREG.md). Generic names of the list are paired with each other.");
  L.push(`  Drugs audited: ${result.drugs}`);
  L.push(`  Risky pairs, either drug in the other's top ${result.topK}: ${c.risky}, touching ${c.drugsInRiskyPair} drugs (${pct(c.drugsInRiskyPair, result.drugs)} of the list)`);
  L.push(`  Stricter, each drug in the other's top ${result.topK} ("both ways"): ${c.mutual} (${pct(c.mutual, c.risky)} of the either-way pairs)`);
  const notInUniverse = mapped.drugs.filter((d) => universeIndex(d.name) < 0).map((d) => d.name);
  L.push(`  Drugs not in the FDA universe, checked in one direction only: ${notInUniverse.length}${notInUniverse.length ? ` (${notInUniverse.join("; ")})` : ""}`);
  L.push(`    on an FDA or ISMP list: ${c.onList} (${pct(c.onList, c.risky)}); new finds: ${c.newFind} (${pct(c.newFind, c.risky)})`);
  const lists = new Map<string, number>();
  for (const p of result.pairs) lists.set(p.status, (lists.get(p.status) ?? 0) + 1);
  for (const [s, n] of [...lists].sort()) L.push(`      ${s}: ${n}`);
  L.push(`    with an ISMP high-alert drug: ${c.highAlert} (${pct(c.highAlert, c.risky)})`);
  L.push(`    new finds with an ISMP high-alert drug: ${result.pairs.filter((p) => !p.onList && p.highAlert).length}`);
  L.push(`    in different drug classes (both classes known): ${c.crossClass} (${pct(c.crossClass, c.risky)})`);
  L.push(`    high-alert and different classes ("keep apart"): ${c.separate}`);
  const keep = storagePairs(result);
  L.push(`    storage advice, pairs that should not share a drawer or a screen page: ${keep.length}`);
  L.push("");
  L.push("LETTERS NEEDED (typed letters until the drug is the only match in this list)");
  L.push("  Drugs still shared with another drug after k letters:");
  L.push("  letters | generic names only | with brand names and ingredients");
  for (const n of [2, 3, 4, 5]) {
    L.push(`  ${n}       | ${String(result.letterStats.generic[n]).padStart(4)} of ${result.drugs} (${pct(result.letterStats.generic[n], result.drugs).padStart(5)}) | ${String(result.letterStats.withBrands[n]).padStart(4)} of ${result.drugs} (${pct(result.letterStats.withBrands[n], result.drugs).padStart(5)})`);
  }
  L.push(`  ISMP has recommended at least 5 letters since 2019. After 5 letters, ${result.letterStats.generic[5]} drugs of this list are still ambiguous by generic name, and ${result.letterStats.withBrands[5]} with brand names.`);
  for (const f of ["generic", "withBrands"] as const) {
    const h = letterHistogram(result.letters, f, 12);
    L.push(`  ${f === "generic" ? "Generic names" : "With brands"}, drugs by letters needed: ${h.counts.map((n, i) => (i === 0 ? null : `${i}${i === 12 ? "+" : ""}:${n}`)).filter(Boolean).join(" ")} never unique:${h.never}`);
  }
  const worst = [...result.letters].filter((l) => l.generic === null || l.generic > 5).slice(0, 12);
  L.push(`  Examples still ambiguous after 5 letters (generic): ${worst.map((l) => l.name).join("; ")}`);
  L.push("");
  L.push("TALL MAN SUGGESTION AGAINST THE PUBLISHED FDA AND ISMP SPELLINGS (data/lookalike-pairs.json)");
  const lookalikes = k.lookalikes as unknown as { names: { name: string; tallMan: string }[]; pairs: { a: string; b: string }[] };
  const rules: TallManRule[] = ["cd3", "mid", "cd3-mid3"];
  for (const rule of rules) {
    const a = agreementWithLists(lookalikes, rule);
    L.push(`  rule ${rule}${rule === "cd3" ? " (the rule the audit uses: ISMP's description of CD3)" : " (for comparison only)"}:`);
    L.push(`    pair sides reproduced exactly: ${a.exact} of ${a.sides} (${pct(a.exact, a.sides)}); both names of a pair: ${a.bothExact} of ${a.pairs} (${pct(a.bothExact, a.pairs)}); letters with the right case: ${pct(a.lettersMatching, a.letters)}`);
    if (rule === "cd3") for (const e of a.examples) L.push(`      miss: ${e.name} next to ${e.partner}: suggested ${e.suggested}, published ${e.published}`);
  }
  L.push("  Only single-word names of listed pairs are compared. Pairs on the lists keep their published spelling in the audit; the rule is used for the other pairs.");
  L.push("");
  L.push("TOP 25 RISKY PAIRS (both ways first, then by rank)");
  result.pairs.slice(0, 25).forEach((p, i) => {
    L.push(`  ${String(i + 1).padStart(2)}. ${p.tallA} / ${p.tallB}  ${p.mutual ? "both ways" : "one way"}  ranks ${p.rankBinA ?? "-"} and ${p.rankAinB ?? "-"}  ${p.status}${p.highAlert ? "  HIGH-ALERT" : ""}${p.crossClass ? "  different classes" : ""}`);
    L.push(`      ${p.reasons.map((r) => r.text).join("; ")}`);
  });
  L.push("");
  L.push("TOP 25 NEW FINDS THAT INVOLVE A HIGH-ALERT DRUG (on no FDA or ISMP list)");
  result.pairs
    .filter((p) => !p.onList && p.highAlert)
    .slice(0, 25)
    .forEach((p, i) => {
      L.push(`  ${String(i + 1).padStart(2)}. ${p.tallA} / ${p.tallB}  ${p.mutual ? "both ways" : "one way"}  ranks ${p.rankBinA ?? "-"} and ${p.rankAinB ?? "-"}${p.crossClass ? "  different classes" : ""}  high-alert: ${highAlertText(p)}`);
      L.push(`      ${p.reasons.map((r) => r.text).join("; ")}`);
    });
  L.push("");
  L.push("DETERMINISM");
  L.push(`  Audit run twice, the second time with the drugs in reverse order: ${identical ? "identical output (same SHA-256 of the result)" : "DIFFERENT OUTPUT"}`);
  L.push(`  SHA-256 of the result: ${hash(result)}`);
  L.push("");
  L.push("TIMING (varies by machine and run; Node on the machine that built this log)");
  L.push(`  Pair search (table lookup), reasons and letters for ${result.drugs} drugs: ${secs.toFixed(2)} s`);
  L.push("");
  L.push("BROWSER TIMING (measured once with Puppeteer, text from data/formulary/browser-timing.txt)");
  try {
    L.push(readFileSync(join(ROOT, "data", "formulary", "browser-timing.txt"), "utf8").trimEnd());
  } catch {
    L.push("  not measured");
  }
  L.push("");
  writeFileSync(join(ROOT, "logs", "formulary.txt"), L.join("\n"));
  console.log("Wrote logs/formulary.txt");
}
