// Finds every pair of names in a list that the model scores at or above a threshold.
//
// Scoring all pairs of a 1,000 name list takes half a million model scores. To
// keep that fast, each pair gets its cheap features first. The slow features
// (the dynamic programs) are then bounded: every feature value lies between 0
// and 1, so the most they can add is known. If even that cannot reach the
// threshold, the pair is dropped without computing them. A pair that survives
// gets its exact score. The result is the same as scoring every pair
// (tests/formulary-pairs.test.ts checks that).

import { type Rep, type Scorer, measures, scorer } from "../confusability/index.ts";
import { nearest } from "../confusable.ts";

export interface ScoredPair {
  /** Index of the first name in the list given to the search (a < b). */
  i: number;
  j: number;
  /** Log-odds of the model. */
  z: number;
  /** Probability form of z, 0 to 1. */
  score: number;
}

/** Probability form of log-odds. */
export const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/** The most the model can add, per slow feature, and the data needed to bound a pair. */
interface Plan {
  w: number[];
  mu: number[];
  sd: number[];
  intercept: number;
  /** Features that carry a weight and are cheap (the pair is scored on these first). */
  cheap: number[];
  /** Mask for nameFeatures: compute only the two cheap n-gram features beyond the always-cheap ones. */
  mask: boolean[];
  slowBest: number;
}

// Features that cost a dynamic program, by model feature index.
const SLOW = new Set([0, 1, 2, 3, 4, 5, 15, 16, 17, 19]);

function makePlan(s: Scorer): Plan {
  const m = s.model;
  const order = m.feature_order;
  const w = order.map((f) => {
    const i = m.full.features.indexOf(f);
    return i >= 0 ? m.full.coef[i] : 0;
  });
  const mu = order.map((f) => {
    const i = m.full.features.indexOf(f);
    return i >= 0 ? m.full.mean[i] : 0;
  });
  const sd = order.map((f) => {
    const i = m.full.features.indexOf(f);
    return i >= 0 ? m.full.scale[i] : 1;
  });
  const cheap: number[] = [];
  let slowBest = 0;
  for (let f = 0; f < order.length; f++) {
    if (w[f] === 0) continue;
    if (SLOW.has(f)) slowBest += Math.max(w[f] * ((0 - mu[f]) / sd[f]), w[f] * ((1 - mu[f]) / sd[f]));
    else cheap.push(f);
  }
  const mask = new Array<boolean>(64).fill(false);
  mask[13] = true;
  mask[14] = true;
  return { w, mu, sd, intercept: m.full.intercept, cheap, mask, slowBest };
}

const plans = new WeakMap<Scorer, Plan>();
function planFor(s: Scorer): Plan {
  let p = plans.get(s);
  if (!p) {
    p = makePlan(s);
    plans.set(s, p);
  }
  return p;
}

/**
 * Pairs (i, j) with i in [from, to) and j > i whose score is at least `threshold`.
 * Call it in slices to keep a page responsive. `skip(i, j)` drops a pair (for example two names of one drug).
 */
export function scanPairs(
  reps: readonly Rep[],
  threshold: number,
  range: { from?: number; to?: number } = {},
  skip?: (i: number, j: number) => boolean,
  s: Scorer = scorer(),
): ScoredPair[] {
  const plan = planFor(s);
  const zMin = Math.log(threshold / (1 - threshold));
  const out: ScoredPair[] = [];
  const from = range.from ?? 0;
  const to = Math.min(range.to ?? reps.length, reps.length);
  const EPS = 1e-9;
  for (let i = from; i < to; i++) {
    const a = reps[i];
    for (let j = i + 1; j < reps.length; j++) {
      const b = reps[j];
      if (skip?.(i, j)) continue;
      if (a.key === b.key) continue;
      const v = s.nameFeatures(a, b, plan.mask).concat(s.attrFeatures(a, b));
      let z = plan.intercept;
      for (const f of plan.cheap) z += plan.w[f] * ((v[f] - plan.mu[f]) / plan.sd[f]);
      if (z + plan.slowBest + EPS < zMin) continue;
      const exact = s.logitPair(a, b);
      const score = sigmoid(exact);
      if (score >= threshold) out.push({ i, j, z: exact, score });
    }
  }
  return out;
}

/** The same result by scoring every pair. Slow. Used by the tests to check `scanPairs`. */
export function scanPairsBruteForce(
  reps: readonly Rep[],
  threshold: number,
  skip?: (i: number, j: number) => boolean,
  s: Scorer = scorer(),
): ScoredPair[] {
  const out: ScoredPair[] = [];
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      if (skip?.(i, j)) continue;
      if (reps[i].key === reps[j].key) continue;
      const z = s.logitPair(reps[i], reps[j]);
      const score = sigmoid(z);
      if (score >= threshold) out.push({ i, j, z, score });
    }
  }
  return out;
}

/** Sort order for pairs: highest score first, then by position, so the output never depends on the run. */
export function byScore(a: ScoredPair, b: ScoredPair): number {
  return b.z - a.z || a.i - b.i || a.j - b.j;
}

export interface RankedPair {
  /** Indices into the list given to `findRankedPairs` (i < j). */
  i: number;
  j: number;
  /** Rank of drug j among the 10 nearest names of drug i, or null. */
  rankJinI: number | null;
  rankIinJ: number | null;
  mutual: boolean;
}

/**
 * Pairs of drugs of a list where one is among the 10 nearest names of the
 * other, out of the whole FDA universe (the rank rule of src/core/confusable.ts).
 * Only generic names of the list are paired. A drug outside the FDA universe
 * is checked in one direction only (its own top 10).
 */
export function findRankedPairs(drugs: readonly { name: string }[]): RankedPair[] {
  const at = new Map<string, number>();
  drugs.forEach((d, i) => at.set(measures.nameKey(d.name), i));
  const directed = new Map<string, number>();
  drugs.forEach((d, i) => {
    nearest(d.name).forEach((nb, r) => {
      const j = at.get(measures.nameKey(nb));
      if (j !== undefined && j !== i) directed.set(`${i}>${j}`, r + 1);
    });
  });
  const out: RankedPair[] = [];
  for (const key of directed.keys()) {
    const [x, y] = key.split(">").map(Number);
    if (x > y && directed.has(`${y}>${x}`)) continue; // already made from the other side
    const i = Math.min(x, y);
    const j = Math.max(x, y);
    const rankJinI = directed.get(`${i}>${j}`) ?? null;
    const rankIinJ = directed.get(`${j}>${i}`) ?? null;
    out.push({ i, j, rankJinI, rankIinJ, mutual: rankJinI !== null && rankIinJ !== null });
  }
  return out.sort(byRank);
}

/** Mutual pairs first, then the pair whose worse rank is better, then the better rank, then position. */
export function byRank(a: RankedPair, b: RankedPair): number {
  const worst = (p: RankedPair) => Math.max(p.rankJinI ?? 99, p.rankIinJ ?? 99);
  const best = (p: RankedPair) => Math.min(p.rankJinI ?? 99, p.rankIinJ ?? 99);
  return Number(b.mutual) - Number(a.mutual) || worst(a) - worst(b) || best(a) - best(b) || a.i - b.i || a.j - b.j;
}
