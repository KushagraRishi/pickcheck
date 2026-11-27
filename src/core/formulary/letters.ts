// How many typed letters a nurse needs before a drug is the only match.
//
// Two searches, as in src/core/catalog.ts:
//   generic: the typed letters match the start of a generic name (today's cabinet).
//   brands:  they also match the start of an ingredient of a combination and
//            the start of a brand name (the brand-aware search).
// The typed letters are the first letters of the drug's own generic name.
// ISMP has recommended at least 5 letters since 2019 (see docs/FORMULARY-AUDIT.md).

import type { LetterStats, LettersNeeded } from "./types.ts";

export interface LetterInput {
  /** Generic name, lowercase. */
  name: string;
  /** Brand names, lowercase. */
  brands: readonly string[];
}

interface Index {
  keys: string[];
  owner: number[];
}

function build(rows: { key: string; owner: number }[]): Index {
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.owner - b.owner));
  return { keys: rows.map((r) => r.key), owner: rows.map((r) => r.owner) };
}

function lowerBound(keys: readonly string[], prefix: string): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < prefix) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** True when `prefix` starts the key of exactly one drug (the drug `self`). */
function onlyMatch(ix: Index, prefix: string, self: number): boolean {
  for (let k = lowerBound(ix.keys, prefix); k < ix.keys.length && ix.keys[k].startsWith(prefix); k++) {
    if (ix.owner[k] !== self) return false;
  }
  return true;
}

/** The ingredients of a combination name; a single drug gives just itself. */
export function ingredientsOf(name: string): string[] {
  return name.split(" and ");
}

/** Fewest letters of `name` that match only drug `self`, or null when even the whole name matches another drug. */
function fewest(ix: Index, name: string, self: number): number | null {
  for (let n = 1; n <= name.length; n++) if (onlyMatch(ix, name.slice(0, n), self)) return n;
  return null;
}

/** Letters needed for every drug of a list. Same input, same output. */
export function lettersNeeded(drugs: readonly LetterInput[]): LettersNeeded[] {
  const generic = build(drugs.map((d, i) => ({ key: d.name, owner: i })));
  const withBrands = build(
    drugs.flatMap((d, i) => {
      const keys = new Set<string>([d.name, ...ingredientsOf(d.name), ...d.brands.map((b) => b.toLowerCase())]);
      return [...keys].map((key) => ({ key, owner: i }));
    }),
  );
  return drugs.map((d, i) => ({
    name: d.name,
    generic: fewest(generic, d.name, i),
    withBrands: fewest(withBrands, d.name, i),
  }));
}

/** How many drugs are not yet unique after k letters, for k = 2 to 5. */
export function letterStats(rows: readonly LettersNeeded[], ks: readonly number[] = [2, 3, 4, 5]): LetterStats {
  const generic: Record<number, number> = {};
  const withBrands: Record<number, number> = {};
  for (const k of ks) {
    generic[k] = rows.filter((r) => r.generic === null || r.generic > k).length;
    withBrands[k] = rows.filter((r) => r.withBrands === null || r.withBrands > k).length;
  }
  return { generic, withBrands, drugs: rows.length };
}

/** Histogram: how many drugs need exactly n letters, with the last bucket "n or more" and a separate count for never unique. */
export function letterHistogram(
  rows: readonly LettersNeeded[],
  field: "generic" | "withBrands",
  max = 12,
): { counts: number[]; never: number } {
  const counts = new Array<number>(max + 1).fill(0);
  let never = 0;
  for (const r of rows) {
    const n = r[field];
    if (n === null) never++;
    else counts[Math.min(n, max)]++;
  }
  return { counts, never };
}
