// Choosing the flag threshold from data received before 2025-01-01.
//
// These are the pure parts: the grid of thresholds, the rule, and the row
// that the sweep fills in. scripts/calibrate-threshold.ts does the heavy work
// (scoring all pairs of names) and writes logs/threshold.txt.

/** Thresholds the sweep tries, low to high. Dense near 1, because the score saturates. */
export function thresholdGrid(): number[] {
  const g: number[] = [];
  const push = (from: number, to: number, step: number, digits: number) => {
    for (let x = from; x <= to + 1e-12; x += step) g.push(Number(x.toFixed(digits)));
  };
  push(0.5, 0.95, 0.05, 2);
  push(0.96, 0.99, 0.01, 2);
  push(0.991, 0.999, 0.001, 3);
  push(0.9991, 0.9999, 0.0001, 4);
  g.push(0.99995, 0.99999);
  return [...new Set(g)].sort((a, b) => a - b);
}

export interface SweepRow {
  threshold: number;
  /** Known pre-2025 confusion pairs with score at or above the threshold. */
  flaggedKnown: number;
  totalKnown: number;
  /** Flagged pairs among all generic-vs-generic pairs of the name universe. */
  flaggedPairsGeneric: number;
  /** Flagged pairs among all pairs of the whole name universe. */
  flaggedPairsAll: number;
  /** Average number of flagged neighbours per generic name (2 x pairs / names). */
  perGenericName: number;
  perAnyName: number;
}

export interface Rule {
  /** At most this many flagged neighbours per generic name, on average. */
  maxFlagsPerDrug: number;
}

/** Share of known pairs flagged, 0 to 1. */
export function recall(row: Pick<SweepRow, "flaggedKnown" | "totalKnown">): number {
  return row.totalKnown === 0 ? 0 : row.flaggedKnown / row.totalKnown;
}

/**
 * The rule: the highest recall with at most `maxFlagsPerDrug` flagged
 * neighbours per generic name on average. Recall only falls as the threshold
 * rises, so this is the lowest threshold that keeps the burden within the
 * limit. Returns null when no threshold in the sweep meets the limit.
 */
export function chooseThreshold(rows: readonly SweepRow[], rule: Rule): SweepRow | null {
  let best: SweepRow | null = null;
  for (const r of rows) {
    if (r.perGenericName > rule.maxFlagsPerDrug) continue;
    if (best === null || recall(r) > recall(best) || (recall(r) === recall(best) && r.threshold < best.threshold)) best = r;
  }
  return best;
}

/** Average flagged neighbours per name: every pair flags two names. */
export function perName(flaggedPairs: number, names: number): number {
  return names === 0 ? 0 : (2 * flaggedPairs) / names;
}
