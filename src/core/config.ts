// Every tunable number in one place. Nothing else in src/core hard-codes a threshold.

export const CONFIG = {
  /**
   * Two names are "easy to mix up" when one is among the 10 nearest names of
   * the other, out of the 5,205 names of the FDA universe (src/core/confusable.ts).
   * That is the definition the pre-registered test measured as hit@10
   * (docs/PREREG.md, model/evaluate.py), so 10 is fixed by the pre-registration
   * and is not tuned. An absolute score threshold was tried and rejected,
   * because the score saturates near 1 (logs/threshold.txt).
   */
  confusionTopK: 10,

  /** Intent inference. */
  intent: {
    /** Typed text must be at least this long before fuzzy (not prefix) matching is tried. */
    fuzzyMinLength: 4,
    /**
     * Fuzzy match needs at least this confusion score between the typed text and a
     * whole name. With the trained model, real misspellings score 0.9 and up
     * ("lasicks" and Lasix: 0.99) and unrelated names stay under 0.85.
     */
    fuzzyMinScore: 0.9,
    /** Points for how the typed text matches an ordered drug. */
    points: { genericPrefix: 60, brandPrefix: 60, ingredientPrefix: 50, fuzzy: 30 },
    /** Points for the state of the order. In override, a drug that is not yet in the profile is the likely target. */
    status: { pending: 30, verified: 20, onHold: 5 },
    /** Extra points per typed letter, so a longer match beats a shorter one. */
    perLetter: 2,
    /** A second candidate within this many points of the first makes the guess "unsure". */
    unsureGap: 10,
  },

  /** Search. */
  search: {
    /** Most rows a search returns. */
    maxResults: 60,
  },

  /** Dose check. */
  dose: {
    /** More than this many tablets, capsules or vials for one dose is flagged. */
    maxUnits: 4,
    /** A dose that needs at least this many units, or this little of one, is a ten-fold flag. */
    tenfold: 10,
    /** Solid forms can be split in half at most. */
    smallestSolidFraction: 0.5,
    /** Smallest volume that can be drawn up with care, in mL. */
    minVolumeMl: 0.1,
    /** A container that holds at least this many doses gets a caution. */
    manyDosesInContainer: 10,
  },

  /** Hard stop. */
  hardStop: {
    /** Seconds before an unfinished hard stop locks again. */
    timeoutSeconds: 120,
  },
} as const;
