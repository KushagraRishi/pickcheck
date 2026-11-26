// How likely two drug names are to be mixed up.
//
// The score comes from a small model (logistic regression) trained in model/
// on expert look-alike lists and on real mix-up reports in FDA FAERS received
// up to 2024-12-31. The weights are in data/confusion/model.json. The names
// and their product attributes are in data/confusion/universe.json (FDA NDC
// directory). See docs/PREREG.md and docs/CONFUSION-RESULTS.md.
//
// `confusability(a, b)` and `neighbors(name, universe, k)` keep the
// signatures of the first version of this file.

import modelJson from "../../../data/confusion/model.json";
import universeJson from "../../../data/confusion/universe.json";
import { type Attrs, type ModelFile, type ScoreDetail, Scorer, type UniverseRow } from "./scorer.ts";

export { Scorer } from "./scorer.ts";
export type { Attrs, ModelFile, ModelPart, Rep, ScoreDetail, UniverseRow } from "./scorer.ts";
export * as measures from "./measures.ts";

export interface ConfusionScore {
  /** 0 to 1. Higher means easier to mix up. */
  score: number;
  /** The parts that make up the score, for showing a reason: how much each
   * feature pushes the score up (+) or down (-), in log-odds. */
  parts: Record<string, number>;
  /** Plain-language reasons, for example "same first 4 letters". */
  reasons?: string[];
  /** The raw feature values. */
  features?: Record<string, number>;
  /** Share (0 to 100) of random pairs of different drugs that score lower. 99.5 means "top 0.5%". */
  percentile?: number;
}

export interface Neighbor {
  name: string;
  score: number;
}

/** The model weights, as trained. */
export const MODEL = modelJson as unknown as ModelFile;
/** Every name the model knows product attributes for (FDA NDC directory). */
export const UNIVERSE = (universeJson as unknown as { names: UniverseRow[] }).names;
/** All names in the universe, in alphabetical order. */
export const UNIVERSE_NAMES: readonly string[] = UNIVERSE.map((r) => r.name);

let shared: Scorer | null = null;

/** The shared scorer, built on first use (it prepares all universe names once). */
export function scorer(): Scorer {
  if (!shared) shared = new Scorer(MODEL, UNIVERSE);
  return shared;
}

/**
 * How likely `a` and `b` are to be mixed up, 0 to 1. Names found in the FDA
 * universe also use their strengths, dosage forms, routes and drug class.
 */
export function confusability(a: string, b: string): ConfusionScore {
  const s = scorer();
  const d: ScoreDetail = s.explain(s.rep(a), s.rep(b));
  return { score: d.score, parts: d.parts, reasons: d.reasons, features: d.features, percentile: d.percentile };
}

/**
 * The k names in `universe` that are easiest to mix up with `name`.
 * The name itself and other names of the same drug are left out.
 */
export function neighbors(
  name: string,
  universe: readonly string[] = UNIVERSE_NAMES,
  k = 10,
  opts: { keepSameDrug?: boolean; useAttrs?: boolean; queryAttrs?: Attrs | null } = {},
): Neighbor[] {
  return scorer().neighbors(name, universe, k, opts);
}

/** Plain-language reasons why two names may be mixed up. */
export function reasons(a: string, b: string): string[] {
  return confusability(a, b).reasons ?? [];
}
