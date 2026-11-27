// The cabinet audit: from a mapped drug list to ranked risky pairs, letters
// needed, tall man suggestions and storage advice. Pure and deterministic:
// the same list gives the same result.

import { CONFIG } from "../config.ts";
import { confusability, scorer } from "../confusability/index.ts";
import { lettersNeeded, letterStats } from "./letters.ts";
import type { Knowledge } from "./knowledge.ts";
import { type RankedPair, findRankedPairs } from "./pairs.ts";
import { explainPair, sharesIngredient } from "./reasons.ts";
import { suggestTallMan } from "./tallman.ts";
import type { Advice, AuditResult, FormularyDrug, ListStatus, RiskyPair } from "./types.ts";
import { ingredientsOf } from "./letters.ts";

const key2 = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/** Look-alike pairs from the FDA and ISMP lists, as name|name keys. */
export interface ListIndex {
  tall: Map<string, Set<string>>;
  confused: Set<string>;
}

export function listIndex(k: Knowledge): ListIndex {
  const tall = new Map<string, Set<string>>();
  for (const p of k.lookalikes.pairs) {
    const key = key2(p.a.toLowerCase(), p.b.toLowerCase());
    const set = tall.get(key) ?? new Set<string>();
    for (const l of p.lists) set.add(l);
    tall.set(key, set);
  }
  const confused = new Set<string>();
  for (const p of k.confused) confused.add(key2(p.a.toLowerCase(), p.b.toLowerCase()));
  return { tall, confused };
}

/** Every name a pair on a list may use for the drug: the generic, its ingredients, its brands. */
function variants(drug: Pick<FormularyDrug, "name" | "brands">): string[] {
  return [...new Set([drug.name, ...ingredientsOf(drug.name), ...drug.brands.map((b) => b.toLowerCase())])];
}

/** Is the pair on an FDA or ISMP list, and which? */
export function statusOf(a: Pick<FormularyDrug, "name" | "brands">, b: Pick<FormularyDrug, "name" | "brands">, ix: ListIndex): { status: ListStatus; tallList: boolean } {
  const va = variants(a);
  const vb = variants(b);
  const lists = new Set<string>();
  let confused = false;
  for (const x of va) {
    for (const y of vb) {
      if (x === y) continue;
      const key = key2(x, y);
      const t = ix.tall.get(key);
      if (t) for (const l of t) lists.add(l);
      if (ix.confused.has(key)) confused = true;
    }
  }
  if (lists.has("FDA") && lists.has("ISMP")) return { status: "FDA and ISMP lists", tallList: true };
  if (lists.has("FDA")) return { status: "FDA list", tallList: true };
  if (lists.has("ISMP")) return { status: "ISMP list", tallList: true };
  if (confused) return { status: "ISMP confused names", tallList: false };
  return { status: "new find", tallList: false };
}

/** Storage advice from the two risk facts a pharmacist can act on. */
export function adviceFor(highAlert: boolean, crossClass: boolean): Advice {
  if (highAlert && crossClass) return "separate";
  if (highAlert || crossClass) return "apart";
  return "watch";
}

/** Builds the full record of one risky pair. */
export function describePair(a: FormularyDrug, b: FormularyDrug, k: Knowledge, ix: ListIndex, ranks: Pick<RankedPair, "rankJinI" | "rankIinJ" | "mutual">): RiskyPair {
  const s = scorer();
  const detail = confusability(a.name, b.name);
  const { status, tallList } = statusOf(a, b, ix);
  const reasons = explainPair(a.name, b.name, { parts: detail.parts, features: detail.features ?? {} }, s);
  if (sharesIngredient(a.name, b.name)) reasons.unshift({ key: "spelling", text: "shares an ingredient" });
  const hiA = k.catalog.isHighAlert(a.name);
  const hiB = k.catalog.isHighAlert(b.name);
  const classA = k.catalog.get(a.name)?.epc ?? [];
  const classB = k.catalog.get(b.name)?.epc ?? [];
  const crossClass = classA.length > 0 && classB.length > 0 && !classA.some((c) => classB.includes(c));
  const highAlert = hiA !== null || hiB !== null;
  // A pair on the published lists keeps its published spelling. Any other pair gets the CD3 suggestion.
  const [sugA, sugB] = suggestTallMan(a.name, b.name);
  const tallA = tallList ? k.catalog.displayName(a.name) : sugA;
  const tallB = tallList ? k.catalog.displayName(b.name) : sugB;
  return {
    a: a.name,
    b: b.name,
    score: detail.score,
    rankBinA: ranks.rankJinI,
    rankAinB: ranks.rankIinJ,
    mutual: ranks.mutual,
    percentile: detail.percentile ?? 0,
    reasons,
    status,
    onList: status !== "new find",
    highAlertA: hiA?.label ?? null,
    highAlertB: hiB?.label ?? null,
    highAlert,
    classA,
    classB,
    crossClass,
    tallA,
    tallB,
    advice: adviceFor(highAlert, crossClass),
  };
}

/** Same drug in a pair: two entries that are one drug's names (never both in a drug list of FDA generics, but cheap to check). */
export function skipSameDrug(drugs: readonly FormularyDrug[]): (i: number, j: number) => boolean {
  return (i, j) => drugs[i].name === drugs[j].name;
}

/** Both ways first, then the pair whose worse rank is better, then the better rank, then the higher score, then names. */
export function byRiskRank(a: RiskyPair, b: RiskyPair): number {
  const worst = (p: RiskyPair) => Math.max(p.rankBinA ?? 99, p.rankAinB ?? 99);
  const best = (p: RiskyPair) => Math.min(p.rankBinA ?? 99, p.rankAinB ?? 99);
  return Number(b.mutual) - Number(a.mutual) || worst(a) - worst(b) || best(a) - best(b) || b.score - a.score || (a.a + a.b < b.a + b.b ? -1 : a.a + a.b > b.a + b.b ? 1 : 0);
}

/** Drugs in the order the audit uses: by name. Pair indices from a search refer to this order. */
export function sortDrugs(input: readonly FormularyDrug[]): FormularyDrug[] {
  return [...input].sort((p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0));
}

/** Runs the whole audit. Pairs are those where one drug is in the other's top 10 of the FDA universe. */
export function auditDrugs(
  input: readonly FormularyDrug[],
  k: Knowledge,
  opts: { pairs?: RankedPair[] } = {},
): AuditResult {
  const drugs = sortDrugs(input);
  const ix = listIndex(k);
  const found = opts.pairs ?? findRankedPairs(drugs);
  return finishAudit(drugs, found.map((p) => describePair(drugs[p.i], drugs[p.j], k, ix, p)));
}

/**
 * Sorts described pairs and adds the letters and the counts. `drugs` must be in
 * the order of `sortDrugs`. A page that describes pairs in slices (to stay
 * responsive) calls this at the end; auditDrugs does the same in one go.
 */
export function finishAudit(drugs: readonly FormularyDrug[], described: RiskyPair[]): AuditResult {
  const pairs = [...described].sort(byRiskRank);
  const letters = lettersNeeded(drugs.map((d) => ({ name: d.name, brands: d.brands })));
  const inPair = new Set<string>();
  for (const p of pairs) {
    inPair.add(p.a);
    inPair.add(p.b);
  }
  return {
    topK: CONFIG.confusionTopK,
    drugs: drugs.length,
    pairs,
    letters,
    letterStats: letterStats(letters),
    counts: {
      risky: pairs.length,
      mutual: pairs.filter((p) => p.mutual).length,
      onList: pairs.filter((p) => p.onList).length,
      newFind: pairs.filter((p) => !p.onList).length,
      highAlert: pairs.filter((p) => p.highAlert).length,
      crossClass: pairs.filter((p) => p.crossClass).length,
      separate: pairs.filter((p) => p.advice === "separate").length,
      drugsInRiskyPair: inPair.size,
    },
  };
}

/** Pairs the cabinet should keep apart: the ones that are not just "watch", worst first. */
export function storagePairs(r: AuditResult): RiskyPair[] {
  const rank: Record<Advice, number> = { separate: 0, apart: 1, watch: 2 };
  return r.pairs
    .filter((p) => p.advice !== "watch")
    .sort((p, q) => rank[p.advice] - rank[q.advice] || Number(q.mutual) - Number(p.mutual) || q.score - p.score || (p.a + p.b < q.a + q.b ? -1 : 1));
}
