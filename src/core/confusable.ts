// Are two names easy to mix up? The rank rule.
//
// B is confusable with A when B is among the 10 nearest names to A, out of the
// 5,205 names of the FDA universe (data/confusion/universe.json), or A is among
// the 10 nearest to B. This is the definition of hit@10 in the pre-registered
// test (docs/PREREG.md section 4.3 and 4.4, model/evaluate.py):
//   - the query is one name of the pair, in each direction in turn;
//   - the candidates are every universe name except the query itself and the
//     other names of the very same drug (a brand and its own generic);
//   - the rank of the other name is 1 + (candidates scoring higher) + half the
//     candidates that tie with it; "in the top 10" means rank 10 or better;
//   - a name outside the universe takes the product attributes of its
//     ingredient when that is in the universe; if either name still has none,
//     the attribute features are set to zero for the pair and every candidate.
// A pair is a hit when the rank is 10 or better in either direction.
//
// For speed the top 10 of every universe name is precomputed in
// data/formulary/confusion-top10.json (npm run neighbours). A test checks the
// table against live neighbors() on a sample.

import top10Json from "../../data/formulary/confusion-top10.json";
import { CONFIG } from "./config.ts";
import { type Rep, type Scorer, UNIVERSE, UNIVERSE_NAMES, measures, scorer } from "./confusability/index.ts";
import type { Attrs, UniverseRow } from "./confusability/index.ts";

export interface Top10Table {
  source: string;
  k: number;
  /** Universe names in the order the other arrays use. */
  names: number;
  /** Log-odds of the 10th neighbour of each name. */
  z10: number[];
  /** Indices (into the universe) of the 10 nearest names of each name, nearest first. */
  top: number[][];
}

export const TOP10 = top10Json as unknown as Top10Table;
export const TOP_K = CONFIG.confusionTopK;

export interface Confusable {
  /** The pair is a hit: one name is in the other's top 10. */
  flag: boolean;
  /** Rank of A among the neighbours of B, or null when it is not in the top 10. */
  rankAinB: number | null;
  /** Rank of B among the neighbours of A, or null when it is not in the top 10. */
  rankBinA: number | null;
  /** Both names are in each other's top 10. */
  mutual: boolean;
  /** Model score of the pair, 0 to 1. A ranking aid, not a probability. */
  score: number;
  /** How much each feature pushes the score up (+) or down (-), in log-odds. */
  parts: Record<string, number>;
  /** Plain reasons from the model for this pair of names (true facts about the two names). */
  reasons: string[];
  /** False when a name has no product attributes, so the pair was scored on names only. */
  attrs: boolean;
}

export interface NameOpts {
  /** Ingredient (generic) of `a`, for a brand that is not in the universe. */
  ingredientA?: string;
  ingredientB?: string;
}

const rowByKey = new Map<string, UniverseRow>();
const indexByName = new Map<string, number>();
const indexByKey = new Map<string, number>();
UNIVERSE.forEach((u, i) => {
  const key = measures.nameKey(u.name);
  if (!rowByKey.has(key)) rowByKey.set(key, u);
  if (!indexByKey.has(key)) indexByKey.set(key, i);
  indexByName.set(u.name, i);
});

/** Index of a name in the universe, or -1. */
export function universeIndex(name: string): number {
  return indexByKey.get(measures.nameKey(name)) ?? -1;
}

/** The names of one name's top 10 from the table, nearest first. Null when the name is not in the universe. */
export function top10Of(name: string): string[] | null {
  const i = universeIndex(name);
  return i < 0 ? null : TOP10.top[i].map((j) => UNIVERSE_NAMES[j]);
}

/** The Rep of a name, borrowing the attributes of its ingredient when it is outside the universe. */
function repOf(s: Scorer, name: string, ingredient?: string): Rep {
  if (s.has(name)) return s.rep(name);
  const row = ingredient ? rowByKey.get(measures.nameKey(ingredient)) : undefined;
  return row ? s.makeRep(name, row) : s.rep(name);
}

function attrsOf(s: Scorer, name: string, ingredient?: string): Attrs | null {
  if (s.has(name)) return null; // the universe row is used
  const row = ingredient ? rowByKey.get(measures.nameKey(ingredient)) : undefined;
  if (!row) return null;
  return { ...row, generics: row.kind === "generic" ? [row.name] : row.generics };
}

/** Live top 10 of a name, cached. Used when the name is not in the table or the pair has no attributes. */
const liveCache = new Map<string, { names: string[]; z: number[] }>();
function liveTop(s: Scorer, name: string, ingredient: string | undefined, useAttrs: boolean): { names: string[]; z: number[] } {
  const id = `${useAttrs ? 1 : 0}|${name}|${ingredient ?? ""}`;
  let hit = liveCache.get(id);
  if (!hit) {
    const known = s.has(name);
    const queryAttrs = known ? undefined : attrsOf(s, name, ingredient);
    const list = s.neighbors(name, UNIVERSE_NAMES, TOP_K, { useAttrs, ...(queryAttrs !== undefined ? { queryAttrs } : {}) });
    const q = repOf(s, name, ingredient);
    hit = { names: list.map((n) => n.name), z: list.map((n) => s.logitPair(q, s.rep(n.name), useAttrs)) };
    liveCache.set(id, hit);
  }
  return hit;
}

const sameDrug = (x: Rep, y: Rep) => x.generics.length > 0 && x.generics.join("|") === y.generics.join("|");

/**
 * Rank of `t` among the 10 nearest names of `q`, or null when it is not in the top 10.
 * `tableOk` means the precomputed table can be used for `q` (q in the universe and attributes on).
 */
function rankIn(s: Scorer, qName: string, qIng: string | undefined, q: Rep, tName: string, t: Rep, useAttrs: boolean): number | null {
  if (sameDrug(q, t) || q.key === t.key) return null;
  const tableOk = useAttrs && s.has(qName) && universeIndex(qName) >= 0;
  let names: string[];
  let z10: number;
  let zs: number[] | null = null;
  if (tableOk) {
    const i = universeIndex(qName);
    names = TOP10.top[i].map((j) => UNIVERSE_NAMES[j]);
    z10 = TOP10.z10[i];
  } else {
    const live = liveTop(s, qName, qIng, useAttrs);
    names = live.names;
    zs = live.z;
    z10 = live.z[live.z.length - 1];
  }
  if (s.has(tName)) {
    const k = names.findIndex((n) => measures.nameKey(n) === t.key);
    return k >= 0 ? k + 1 : null;
  }
  // The other name is outside the universe: it is in the top 10 when it beats the 10th neighbour.
  const zt = s.logitPair(q, t, useAttrs);
  if (!(zt > z10)) return null;
  if (zs === null) zs = liveTop(s, qName, qIng, useAttrs).z;
  return 1 + zs.filter((z) => z > zt).length;
}

/**
 * Are `a` and `b` easy to mix up? True when either is among the 10 nearest names of the other.
 * Pass `ingredientA` or `ingredientB` for a brand outside the universe (Versed: midazolam).
 */
export function isConfusable(a: string, b: string, opts: NameOpts = {}): Confusable {
  const s = scorer();
  const ra = repOf(s, a, opts.ingredientA);
  const rb = repOf(s, b, opts.ingredientB);
  const useAttrs = ra.known && rb.known;
  const detail = s.explain(ra, rb, useAttrs);
  const rankBinA = rankIn(s, a, opts.ingredientA, ra, b, rb, useAttrs);
  const rankAinB = rankIn(s, b, opts.ingredientB, rb, a, ra, useAttrs);
  return {
    flag: rankBinA !== null || rankAinB !== null,
    rankAinB,
    rankBinA,
    mutual: rankBinA !== null && rankAinB !== null,
    score: detail.score,
    parts: detail.parts,
    reasons: detail.reasons,
    attrs: useAttrs,
  };
}

/**
 * The exact ranks of the pre-registered test, by scoring every candidate (slow, about 50 ms a direction).
 * Rank 1 is the nearest name. Ties share the middle rank. Used to check the fast rule.
 */
export function exactRanks(a: string, b: string, opts: NameOpts = {}): { rankBinA: number; rankAinB: number; attrs: boolean } {
  const s = scorer();
  const ra = repOf(s, a, opts.ingredientA);
  const rb = repOf(s, b, opts.ingredientB);
  const useAttrs = ra.known && rb.known;
  const one = (q: Rep, t: Rep): number => {
    const zt = s.logitPair(q, t, useAttrs);
    let greater = 0;
    let ties = 0;
    for (const u of UNIVERSE) {
      const c = s.rep(u.name);
      if (c.key === q.key || c.key === t.key || sameDrug(q, c)) continue;
      const z = s.logitPair(q, c, useAttrs);
      if (z > zt) greater++;
      else if (z === zt) ties++;
    }
    return 1 + greater + 0.5 * ties;
  };
  return { rankBinA: one(ra, rb), rankAinB: one(rb, ra), attrs: useAttrs };
}

/**
 * The 10 nearest names of `name` among the universe, nearest first. From the
 * table for a universe name; computed live, on names only, for any other name.
 */
export function nearest(name: string): string[] {
  const t = top10Of(name);
  if (t) return t;
  return liveTop(scorer(), name, undefined, false).names;
}
