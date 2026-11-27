// Why an absolute score threshold was rejected, and the numbers of the rank rule
// that replaced it. Writes logs/threshold.txt.   npm run calibrate
//
// Part 1 sweeps score thresholds on data received before 2025-01-01 (alert burden
// and share of known pairs flagged). Part 2 measures the rank rule of
// src/core/confusable.ts (a pair is flagged when one name is in the other's top 10).
// K = 10 is fixed by the pre-registration and is not chosen here.
// Steps of part 1, in this order:
//   1. Known confusion pairs seen before 2025: the FDA and ISMP expert lists and
//      the FAERS name-confusion reports received up to 2024-12-31.
//   2. Score every pair of names in the FDA universe (5,205 names) and count,
//      for each threshold, the pairs at or above it. That is the alert burden.
//   3. Apply the rule and pick the threshold.
//   4. Only after the pick, read the 2025+ test pairs and count how many the
//      chosen threshold flags. This number is printed apart and is not used to
//      choose anything.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOP10, exactRanks, isConfusable } from "../src/core/confusable.ts";
import { UNIVERSE, scorer, measures, type Rep, type UniverseRow } from "../src/core/confusability/index.ts";
import { chooseThreshold, perName, thresholdGrid, type SweepRow } from "../src/core/formulary/calibrate.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), "utf8")) as T;
const RULE = { maxFlagsPerDrug: 1 };

const s = scorer();
const rowByKey = new Map<string, UniverseRow>();
for (const u of UNIVERSE) rowByKey.set(measures.nameKey(u.name), u);

/** The way the evaluation does it: a name outside the universe borrows the attributes of its ingredient. */
function repFor(name: string, ingredient?: string): Rep {
  if (s.has(name)) return s.rep(name);
  const row = ingredient ? rowByKey.get(measures.nameKey(ingredient)) : undefined;
  return row ? s.makeRep(name, row) : s.rep(name);
}
const idOf = (a: string, b: string) => [measures.nameKey(a), measures.nameKey(b)].sort().join("|");
const letters = (n: string) => measures.nameKey(n).length;

interface Pair { a: string; b: string; ia?: string; ib?: string; z: number }
interface FaersFile { pairs: { a: string; b: string; ing_a: string; ing_b: string; class: string; id: string }[] }

// 1. Known pairs received before 2025-01-01.
const look = read<{ pairs: { a: string; b: string }[] }>("data/lookalike-pairs.json");
const ismp = read<{ pairs: { a: string; b: string }[] }>("data/confusion/ismp_confused_pairs.json");
const devP = read<FaersFile>("data/confusion/faers_pairs_dev_primary.json");

const expert = new Map<string, Pair>();
for (const p of [...look.pairs, ...ismp.pairs]) {
  if (letters(p.a) < 3 || letters(p.b) < 3 || measures.nameKey(p.a) === measures.nameKey(p.b)) continue;
  const id = idOf(p.a, p.b);
  if (!expert.has(id)) expert.set(id, { a: p.a, b: p.b, z: 0 });
}
const faers = new Map<string, Pair>();
for (const p of devP.pairs) {
  if (p.class !== "distinct") continue;
  const id = idOf(p.a, p.b);
  if (!expert.has(id) && !faers.has(id)) faers.set(id, { a: p.a, b: p.b, ia: p.ing_a, ib: p.ing_b, z: 0 });
}
const known = [...expert.values(), ...faers.values()];
const nExpert = expert.size;
for (const p of known) p.z = s.logitPair(repFor(p.a, p.ia), repFor(p.b, p.ib));
const lacksAttrs = known.filter((p) => !repFor(p.a, p.ia).known || !repFor(p.b, p.ib).known).length;

// 2. Alert burden over the whole universe.
const grid = thresholdGrid();
const zs = grid.map((t) => Math.log(t / (1 - t)));
const K = grid.length;
const N = UNIVERSE.length;
const reps = UNIVERSE.map((u) => s.rep(u.name));
const isGeneric = UNIVERSE.map((u) => u.kind === "generic");
const nGeneric = isGeneric.filter(Boolean).length;
const pairsAll = new Array<number>(K).fill(0);
const pairsGen = new Array<number>(K).fill(0);
const flagged = Array.from({ length: K }, () => new Int32Array(N));
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  const a = reps[i];
  const sameKey = a.generics.length ? a.generics.join("|") : null;
  for (let j = i + 1; j < N; j++) {
    const b = reps[j];
    if (sameKey !== null && sameKey === b.generics.join("|")) continue; // a brand and its own generic
    const z = s.logitPair(a, b);
    if (z < zs[0]) continue;
    const both = isGeneric[i] && isGeneric[j];
    for (let k = 0; k < K && z >= zs[k]; k++) {
      pairsAll[k]++;
      if (both) pairsGen[k]++;
      flagged[k][i]++;
      flagged[k][j]++;
    }
  }
}
const secs = (performance.now() - t0) / 1000;

const rows: SweepRow[] = grid.map((t, k) => ({
  threshold: t,
  flaggedKnown: known.filter((p) => p.z >= zs[k]).length,
  totalKnown: known.length,
  flaggedPairsGeneric: pairsGen[k],
  flaggedPairsAll: pairsAll[k],
  perGenericName: perName(pairsGen[k], nGeneric),
  perAnyName: perName(pairsAll[k], N),
}));

// 3. The best an absolute threshold could do under the budget (rejected).
const chosen = chooseThreshold(rows, RULE);
if (!chosen) throw new Error("no threshold in the sweep meets the rule");
const ci = grid.indexOf(chosen.threshold);
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);
const knownWithAny = (k: number, set: Pair[]) => set.filter((p) => p.z >= zs[k]).length;
const namesWithAny = (k: number, generic: boolean) => {
  let c = 0;
  for (let i = 0; i < N; i++) if ((!generic || isGeneric[i]) && flagged[k][i] > 0) c++;
  return c;
};

// 4. The rank rule. K = 10 is fixed by docs/PREREG.md.
const TEST = "data/confusion/";
interface TestPair { a: string; b: string; ing_a?: string; ing_b?: string }
const testRes = read<{ rows: Record<string, { id: string; model_rank_ab: number; model_rank_ba: number }[]> }>(TEST + "test_2025_results.json");
const testFiles = [...read<FaersFile>(TEST + "faers_pairs_test_primary.json").pairs, ...read<FaersFile>(TEST + "faers_pairs_test_secondary.json").pairs];
const testById = new Map(testFiles.map((p) => [p.id, p]));
function ruleOn(pairs: TestPair[]): { product: number; exact: number } {
  let product = 0;
  let exact = 0;
  for (const p of pairs) {
    const o = { ingredientA: p.ing_a, ingredientB: p.ing_b };
    if (isConfusable(p.a, p.b, o).flag) product++;
    const e = exactRanks(p.a, p.b, o);
    if (Math.min(e.rankAinB, e.rankBinA) <= 10) exact++;
  }
  return { product, exact };
}
const knownRule = ruleOn(known.map((p) => ({ a: p.a, b: p.b, ing_a: p.ia, ing_b: p.ib })));
const knownExpert = ruleOn([...expert.values()].map((p) => ({ a: p.a, b: p.b })));
const knownFaers = ruleOn([...faers.values()].map((p) => ({ a: p.a, b: p.b, ing_a: p.ia, ing_b: p.ib })));
const setRes = (set: string) => {
  const pairs = testRes.rows[set].map((r) => {
    const p = testById.get(r.id);
    if (!p) throw new Error(`test pair ${r.id} not found`);
    return p;
  });
  const frozen = testRes.rows[set].filter((r) => Math.min(r.model_rank_ab, r.model_rank_ba) <= 10).length;
  return { n: pairs.length, frozen, ...ruleOn(pairs) };
};
const t1 = setRes("T1");
const t1all = setRes("T1all");
const t2 = setRes("T2");
// Alert burden of the rank rule, from the table.
const edge = new Map<string, number>();
TOP10.top.forEach((list, i) => list.forEach((j) => edge.set(i < j ? `${i}|${j}` : `${j}|${i}`, (edge.get(i < j ? `${i}|${j}` : `${j}|${i}`) ?? 0) + 1)));
let either = 0;
let mutual = 0;
let eitherGen = 0;
let mutualGen = 0;
for (const [key, n] of edge) {
  const [i, j] = key.split("|").map(Number);
  either++;
  if (n === 2) mutual++;
  if (isGeneric[i] && isGeneric[j]) {
    eitherGen++;
    if (n === 2) mutualGen++;
  }
}

const f = (x: number, d = 3) => x.toFixed(d);
const out: string[] = [];
out.push("PickCheck flag rule: why an absolute score threshold was rejected, and the rank rule that replaced it");
out.push("Run: npm run calibrate (scripts/calibrate-threshold.ts). Every number below is computed from the files in data/.");
out.push("");
out.push("SUMMARY");
out.push("  The model is a ranker: it was trained to put a true partner above random names, so its 0 to 1 score saturates near 1 and has no fixed meaning.");
out.push(`  At the old hand-set threshold 0.9, a generic name had ${f(rows.find((r) => r.threshold === 0.9)!.perGenericName, 1)} flagged neighbours on average. To get down to 1 per name the threshold must be ${chosen.threshold}, and it then flags only ${pct(chosen.flaggedKnown, known.length)} of the known pairs (in-sample).`);
out.push("  So the flag is now a RANK rule, the one the pre-registered test measured as hit@10 (see THE RANK RULE below).");
out.push("");
out.push("PART 1: THE ABSOLUTE THRESHOLD SWEEP (rejected)");
out.push("");
out.push("DATA USED (all received before 2025-01-01)");
out.push(`  Known confusion pairs: ${known.length}`);
out.push(`    ${nExpert} on the FDA and ISMP expert lists (tall man lists, ISMP List of Confused Drug Names June 2024), names of 3 or more letters, two spellings of one name left out`);
out.push(`    ${faers.size} more from FAERS name-confusion reports received up to 2024-12-31 that are on no expert list`);
out.push(`  ${lacksAttrs} of the ${known.length} pairs have a name with no product attributes, so they were scored on names only.`);
out.push(`  Name universe: ${N} names from the FDA NDC directory (${nGeneric} generic, ${N - nGeneric} brand).`);
out.push(`  Alert burden counts every pair of names in that universe (${secs.toFixed(0)} s to score), leaving out a brand and its own generic.`);
out.push("");
out.push("CAUTION ON THE RECALL COLUMN");
out.push("  The model was trained on these same pairs, so the share of them it flags is an in-sample number and reads a little high.");
out.push("  The alert burden does not depend on the known pairs. It is a property of the model and the name list.");
out.push("");
out.push("THE RULE TRIED");
out.push(`  Pick the highest share of known pairs flagged, with at most ${RULE.maxFlagsPerDrug} flagged neighbour per generic drug name on average`);
out.push(`  (2 x flagged generic pairs / ${nGeneric} generic names). Recall only falls as the threshold rises, so this is the lowest threshold that stays within the limit.`);
out.push("  The limit of 1 is a round review budget. It was picked after a first look at the burden column, which uses no known pair and no 2025+ data.");
out.push("");
out.push("SWEEP");
out.push("  threshold | known pairs flagged (all) | expert | FAERS-only | flags per generic name | flags per any name | flagged generic pairs");
for (let k = 0; k < K; k++) {
  const r = rows[k];
  const mark = k === ci ? "  <-- best under the budget" : r.threshold === 0.9 ? "  <-- old value" : "";
  out.push(
    `  ${String(r.threshold).padEnd(7)}   | ${String(r.flaggedKnown).padStart(4)} of ${known.length} (${pct(r.flaggedKnown, known.length).padStart(5)})` +
      `    | ${pct(knownWithAny(k, [...expert.values()]), nExpert).padStart(5)}  | ${pct(knownWithAny(k, [...faers.values()]), faers.size).padStart(5)}` +
      `      | ${f(r.perGenericName).padStart(8)}              | ${f(r.perAnyName).padStart(8)}           | ${r.flaggedPairsGeneric}${mark}`,
  );
}
out.push("");
out.push("RESULT OF PART 1");
out.push(`  Best threshold under the budget: ${chosen.threshold}, rejected`);
out.push(`  Known pre-2025 pairs flagged: ${chosen.flaggedKnown} of ${known.length} (${pct(chosen.flaggedKnown, known.length)}), in-sample`);
out.push(`  Flagged neighbours per generic name: ${f(chosen.perGenericName)} on average; per name of any kind: ${f(chosen.perAnyName)}`);
out.push(`  Generic names with at least one flagged neighbour: ${namesWithAny(ci, true)} of ${nGeneric} (${pct(namesWithAny(ci, true), nGeneric)})`);
const old = rows.find((r) => r.threshold === 0.9)!;
out.push(`  For comparison, the old hand-set 0.9 flagged ${pct(old.flaggedKnown, known.length)} of known pairs and ${f(old.perGenericName, 1)} neighbours per generic name.`);
out.push("  Why rejected: the score is not calibrated. A threshold either floods every drug with flags or misses most known pairs, and it has no link to a validated test.");
out.push("");
out.push("PART 2: THE RANK RULE (src/core/confusable.ts, CONFIG.confusionTopK = 10)");
out.push("");
out.push("DEFINITION, as the pre-registered test counted hit@10 (docs/PREREG.md 4.3 and 4.4, model/evaluate.py)");
out.push("  Two names A and B are confusable when B is among the 10 nearest names to A, or A is among the 10 nearest to B (either direction).");
out.push("  Nearest = highest model score. Candidates = all 5,205 names of data/confusion/universe.json except the query itself and the other names of the very same drug.");
out.push("  Rank = 1 + candidates scoring higher + half the ties. A name outside the universe takes the product attributes of its ingredient; if either name has none, attribute features are zero for the pair and all candidates.");
out.push("  K = 10 is fixed by the pre-registration. It was not tuned.");
out.push("");
out.push("ALERT BURDEN BY CONSTRUCTION");
out.push("  Every name has exactly 10 nearest names, so every name flags 10 others by construction, whatever the scores are.");
out.push(`  Pairs over the whole universe, either drug in the other's top 10: ${either} (${f((2 * either) / N, 2)} per name); both ways: ${mutual} (${f((2 * mutual) / N, 2)} per name)`);
out.push(`  Generic-vs-generic only: either way ${eitherGen} (${f((2 * eitherGen) / nGeneric, 2)} per generic name); both ways ${mutualGen} (${f((2 * mutualGen) / nGeneric, 2)} per generic name)`);
out.push("");
out.push("THE KNOWN PRE-2025 PAIRS CAUGHT AT TOP 10 (in-sample: the model was trained on them)");
out.push(`  All ${known.length}: ${knownRule.product} (${pct(knownRule.product, known.length)}) by the product function isConfusable(); ${knownRule.exact} by scoring every candidate, as the test did`);
out.push(`  Expert-list pairs ${nExpert}: ${knownExpert.product} (${pct(knownExpert.product, nExpert)}); FAERS-only pairs ${faers.size}: ${knownFaers.product} (${pct(knownFaers.product, faers.size)})`);
out.push('  isConfusable() leaves out a pair whose two names are names of one drug, as the product rule says; the locked test did not, so "product" can be lower than "exact" on the known pairs too.');
out.push("  For comparison, 5-fold cross-validation on the 360 FAERS pairs (logs/confusion-prereg-dev.txt) gave hit@10 of 46.9% when each pair was held out of training.");
out.push("");
out.push("AFTER THE FACT, ON THE UNSEEN 2025+ PAIRS (nothing was chosen from them: K = 10 is fixed by the pre-registration)");
out.push("  'frozen' = the ranks printed by the locked test (data/confusion/test_2025_results.json). 'product' = isConfusable(). 'exact' = exactRanks(), scoring every candidate.");
out.push(`  T1, unseen name-confusion pairs: frozen ${t1.frozen} of ${t1.n}, product ${t1.product}, exact ${t1.exact}`);
out.push(`  All name-confusion pairs of the test period, seen or not: frozen ${t1all.frozen} of ${t1all.n}, product ${t1all.product}, exact ${t1all.exact}`);
out.push(`  T2, unseen wrong-product pairs: frozen ${t2.frozen} of ${t2.n}, product ${t2.product}, exact ${t2.exact}`);
out.push("  isConfusable() leaves out a pair whose two names are names of one drug (a brand and its own generic cannot be a wrong-drug mix-up). The locked test did not, so 'product' can be lower than 'frozen' on pairs the FAERS data labelled as two drugs but the FDA file counts as one.");
out.push("");
writeFileSync(join(ROOT, "logs", "threshold.txt"), out.join("\n"));
console.log(out.join("\n"));
