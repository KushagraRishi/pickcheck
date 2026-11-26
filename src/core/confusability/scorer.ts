// The trained confusion model, running in the browser.
//
// It reads the weights exported by the Python training code
// (data/confusion/model.json), computes the same features as
// model/features.py and returns the same score. A parity test checks the
// two against each other on thousands of pairs.

import {
  type AlineTable,
  type CompiledRules,
  type EditexTable,
  type Rule,
  alineScore,
  alineSelf,
  applyRules,
  commonPrefixCodes,
  commonSuffixCodes,
  compileRules,
  damerauCodes,
  diceSorted,
  editexCodes,
  editexTable,
  jaroWinklerCodes,
  lcsLenCodes,
  letterCodes,
  levenshteinCodes,
  nameKey,
  ngramCodes,
  nsimCodes,
  soundex,
  toCodes,
} from "./measures.ts";

/** One fitted logistic regression. score = sigmoid(intercept + sum(coef * (x - mean) / scale)). */
export interface ModelPart {
  features: string[];
  mean: number[];
  scale: number[];
  coef: number[];
  intercept: number;
}

export interface ModelFile {
  version: number;
  trained_utc: string;
  feature_order: string[];
  name_features: string[];
  attr_features: string[];
  full: ModelPart;
  name_only: ModelPart;
  /** Log-odds of the full model on random pairs of different drugs: 1001 quantiles, 0% to 100%. */
  random_pairs: { n: number; logit_quantiles: number[] };
  phonetics: {
    phoneme_rules: Rule[];
    metaphone_rules: Rule[];
    soundex_codes: Record<string, string>;
    editex_groups: string[];
    aline: AlineTable;
  };
}

/** One row of data/confusion/universe.json. */
export interface UniverseRow {
  name: string;
  kind: "generic" | "brand";
  generics: string[];
  strengths: string[];
  forms: string[];
  routes: string[];
  epc: string[];
  inj: boolean;
  products?: number;
}

/** Product attributes of a name. Leave out for a name we know nothing about. */
export type Attrs = Pick<UniverseRow, "strengths" | "forms" | "routes" | "epc" | "inj"> & {
  generics?: string[];
  kind?: string;
};

/** Everything about one name that is computed once. */
export interface Rep {
  name: string;
  key: string;
  /** The key as letter codes 0 to 25. */
  codes: Uint8Array;
  /** Sorted letter bigrams, and trigrams after two leading spaces. */
  bigrams: Float64Array;
  trigrams: Float64Array;
  phon: Uint8Array;
  phonSelf: number;
  meta: string;
  metaCodes: Uint16Array;
  sdx: string;
  sdxCodes: Uint16Array;
  known: boolean;
  strengths: Set<string>;
  strengthNums: Set<string>;
  forms: Set<string>;
  routes: Set<string>;
  epc: Set<string>;
  inj: boolean;
  generics: string[];
  kind: string;
}

export interface ScoreDetail {
  /** 0 to 1. Higher means easier to mix up. */
  score: number;
  /** Share (0 to 100) of random pairs of different drugs that score lower than this pair. */
  percentile: number;
  /** How much each feature pushes the score up (+) or down (-), in log-odds. */
  parts: Record<string, number>;
  /** The raw feature values, in model order. */
  features: Record<string, number>;
  /** Plain-language reasons, strongest first. */
  reasons: string[];
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) return true;
  return false;
}

function shared(a: Set<string>, b: Set<string>): string[] {
  const out: string[] = [];
  for (const x of a) if (b.has(x)) out.push(x);
  return out.sort();
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export class Scorer {
  readonly model: ModelFile;
  readonly nName: number;
  private readonly phonRules: CompiledRules;
  private readonly metaRules: CompiledRules;
  private readonly editexT: EditexTable;
  private readonly phonIndex: Map<string, number>;
  private readonly fullCols: number[];
  private readonly nameCols: number[];
  /** Per feature (model order): does the full model give it a non-zero weight? */
  private readonly needFull: boolean[];
  /**
   * For the fast neighbour search, per feature in model order: weight, mean,
   * scale, the largest contribution the feature can make (its value is always
   * between 0 and 1), the slow features that carry weight, and the sum of
   * their largest contributions.
   */
  private readonly plan: { w: number[]; mu: number[]; sd: number[]; best: number[]; slow: number[]; slowBestTotal: number };
  private readonly byKey = new Map<string, Rep>();
  private readonly repCache = new Map<string, Rep>();

  constructor(model: ModelFile, universe: readonly UniverseRow[] = []) {
    this.model = model;
    this.nName = model.name_features.length;
    this.phonRules = compileRules(model.phonetics.phoneme_rules);
    this.metaRules = compileRules(model.phonetics.metaphone_rules);
    this.editexT = editexTable(model.phonetics.editex_groups);
    this.phonIndex = new Map([...model.phonetics.aline.phonemes].map((p, i) => [p, i]));
    this.fullCols = model.full.features.map((f) => model.feature_order.indexOf(f));
    this.nameCols = model.name_only.features.map((f) => model.feature_order.indexOf(f));
    this.needFull = model.feature_order.map((f) => {
      const i = model.full.features.indexOf(f);
      return i >= 0 && model.full.coef[i] !== 0;
    });
    const w = model.feature_order.map((f) => {
      const i = model.full.features.indexOf(f);
      return i >= 0 ? model.full.coef[i] : 0;
    });
    const mu = model.feature_order.map((f) => {
      const i = model.full.features.indexOf(f);
      return i >= 0 ? model.full.mean[i] : 0;
    });
    const sd = model.feature_order.map((f) => {
      const i = model.full.features.indexOf(f);
      return i >= 0 ? model.full.scale[i] : 1;
    });
    const best = w.map((wf, f) => Math.max(wf * ((0 - mu[f]) / sd[f]), wf * ((1 - mu[f]) / sd[f])));
    const slow = SLOW_ORDER.filter((f) => w[f] !== 0);
    this.plan = { w, mu, sd, best, slow, slowBestTotal: slow.reduce((t, f) => t + best[f], 0) };
    for (const row of universe) {
      const rep = this.makeRep(row.name, row);
      if (!this.byKey.has(rep.key)) this.byKey.set(rep.key, rep);
    }
  }

  /** Builds the per-name data. `attrs` are the product attributes, if known. */
  makeRep(name: string, attrs?: Attrs | null): Rep {
    const key = nameKey(name);
    const codes = letterCodes(key);
    const phon = Uint8Array.from([...applyRules(key, this.phonRules)].map((c) => this.phonIndex.get(c) ?? 0));
    const strengths = new Set(attrs?.strengths ?? []);
    const meta = applyRules(key, this.metaRules);
    const sdx = soundex(key, this.model.phonetics.soundex_codes);
    // n-grams are taken over the real characters, so that " " (the padding) sorts apart from letters
    const chars = toCodes(key);
    return {
      name,
      key,
      codes,
      bigrams: ngramCodes(chars, 2, 0),
      trigrams: ngramCodes(chars, 3, 2),
      phon,
      phonSelf: alineSelf(phon, this.model.phonetics.aline),
      meta,
      metaCodes: toCodes(meta),
      sdx,
      sdxCodes: toCodes(sdx),
      known: attrs != null,
      strengths,
      strengthNums: new Set([...strengths].map((s) => s.split(" ")[0])),
      forms: new Set(attrs?.forms ?? []),
      routes: new Set(attrs?.routes ?? []),
      epc: new Set(attrs?.epc ?? []),
      inj: Boolean(attrs?.inj),
      generics: attrs?.generics ?? [],
      kind: attrs?.kind ?? "",
    };
  }

  /** The Rep for any name: from the universe if it is there, else without attributes. */
  rep(name: string): Rep {
    const cached = this.repCache.get(name);
    if (cached) return cached;
    const known = this.byKey.get(nameKey(name));
    const rep = known ?? this.makeRep(name, null);
    this.repCache.set(name, rep);
    return rep;
  }

  /** True when the name is in the bundled universe (so its attributes are known). */
  has(name: string): boolean {
    return this.byKey.has(nameKey(name));
  }

  /**
   * The name features, in model order. With `need`, a feature whose entry is
   * false is not computed and left at 0. The ranking loop uses this to skip
   * features whose weight is zero; the result is the same score.
   */
  nameFeatures(x: Rep, y: Rep, need?: readonly boolean[]): number[] {
    // Alphabetical order first, so score(a, b) is exactly score(b, a).
    if (x.key > y.key) [x, y] = [y, x];
    const a = x.codes;
    const b = y.codes;
    const la = a.length;
    const lb = b.length;
    const longest = la > lb ? la : lb;
    const v = new Array<number>(this.nName).fill(0);
    if (la === 0 || lb === 0) return v;
    const all = need === undefined;
    const pre = commonPrefixCodes(a, b);
    const suf = commonSuffixCodes(a, b);
    if (all || need[0]) v[0] = 1.0 - levenshteinCodes(a, b) / longest;
    if (all || need[1]) v[1] = 1.0 - damerauCodes(a, b) / longest;
    if (all || need[2]) v[2] = jaroWinklerCodes(a, b);
    if (all || need[3]) v[3] = nsimCodes(a, b, 2);
    if (all || need[4]) v[4] = nsimCodes(a, b, 3);
    if (all || need[5]) v[5] = lcsLenCodes(a, b) / longest;
    v[6] = pre / longest;
    v[7] = (pre < 4 ? pre : 4) / 4.0;
    v[8] = suf / longest;
    v[9] = (suf < 4 ? suf : 4) / 4.0;
    v[10] = Math.abs(la - lb) / longest;
    v[11] = a[0] === b[0] ? 1.0 : 0.0;
    v[12] = a[la - 1] === b[lb - 1] ? 1.0 : 0.0;
    if (all || need[13]) v[13] = diceSorted(x.bigrams, y.bigrams);
    if (all || need[14]) v[14] = diceSorted(x.trigrams, y.trigrams);
    if (all || need[15]) {
      const top = x.phonSelf > y.phonSelf ? x.phonSelf : y.phonSelf;
      v[15] = top > 0 ? alineScore(x.phon, y.phon, this.model.phonetics.aline) / top : 0.0;
    }
    if (all || need[16]) v[16] = 1.0 - editexCodes(a, b, this.editexT) / (2.0 * longest);
    if (all || need[17]) v[17] = 1.0 - levenshteinCodes(x.sdxCodes, y.sdxCodes) / 4.0;
    v[18] = x.meta === y.meta && x.meta !== "" ? 1.0 : 0.0;
    if (all || need[19]) {
      const mlen = Math.max(x.meta.length, y.meta.length);
      v[19] = mlen > 0 ? 1.0 - levenshteinCodes(x.metaCodes, y.metaCodes) / mlen : 0.0;
    }
    return v;
  }

  /** Product attribute features. All zero unless both names have attributes. */
  attrFeatures(x: Rep, y: Rep, useAttrs = true): number[] {
    if (!(useAttrs && x.known && y.known)) return new Array<number>(this.model.attr_features.length).fill(0);
    return [
      intersects(x.strengths, y.strengths) ? 1.0 : 0.0,
      intersects(x.strengthNums, y.strengthNums) ? 1.0 : 0.0,
      intersects(x.forms, y.forms) ? 1.0 : 0.0,
      jaccard(x.forms, y.forms),
      intersects(x.routes, y.routes) ? 1.0 : 0.0,
      jaccard(x.routes, y.routes),
      intersects(x.epc, y.epc) ? 1.0 : 0.0,
      x.inj && y.inj ? 1.0 : 0.0,
    ];
  }

  features(x: Rep, y: Rep, useAttrs = true): number[] {
    return this.nameFeatures(x, y).concat(this.attrFeatures(x, y, useAttrs));
  }

  /**
   * Log-odds of the full model for a pair, computing only the features that
   * carry a weight. Same value as logitFull(features(x, y)).
   */
  logitPair(x: Rep, y: Rep, useAttrs = true): number {
    return this.logitFull(this.nameFeatures(x, y, this.needFull).concat(this.attrFeatures(x, y, useAttrs)));
  }

  private logit(v: number[], part: ModelPart, cols: number[]): number {
    let z = part.intercept;
    for (let i = 0; i < cols.length; i++) z += part.coef[i] * ((v[cols[i]] - part.mean[i]) / part.scale[i]);
    return z;
  }

  /** Log-odds of the full model for a feature vector. */
  logitFull(v: number[]): number {
    return this.logit(v, this.model.full, this.fullCols);
  }

  /** The model score, 0 to 1, for two Reps. */
  scoreReps(x: Rep, y: Rep, useAttrs = true): number {
    return 1.0 / (1.0 + Math.exp(-this.logitPair(x, y, useAttrs)));
  }

  /** Score of the name-only model (no product attributes). */
  scoreNameOnly(x: Rep, y: Rep): number {
    const z = this.logit(this.features(x, y, false), this.model.name_only, this.nameCols);
    return 1.0 / (1.0 + Math.exp(-z));
  }

  /** The published-measure baselines, on the same feature values. */
  baselines(x: Rep, y: Rep): { edit: number; pocaStyle: number; kdCombined: number; bisim: number } {
    const v = this.nameFeatures(x, y);
    const f = this.model.feature_order;
    const g = (name: string) => v[f.indexOf(name)];
    return {
      edit: g("edit_sim"),
      pocaStyle: 0.5 * (0.5 * (g("bisim") + g("trisim"))) + 0.5 * g("aline"),
      kdCombined: (g("prefix") + g("edit_sim") + g("bisim") + g("aline")) / 4.0,
      bisim: g("bisim"),
    };
  }

  /** Score with the per-feature contributions and plain-language reasons. */
  explain(x: Rep, y: Rep, useAttrs = true): ScoreDetail {
    const v = this.features(x, y, useAttrs);
    const part = this.model.full;
    const parts: Record<string, number> = {};
    const feats: Record<string, number> = {};
    let z = part.intercept;
    for (let i = 0; i < this.fullCols.length; i++) {
      const c = part.coef[i] * ((v[this.fullCols[i]] - part.mean[i]) / part.scale[i]);
      parts[part.features[i]] = c;
      feats[part.features[i]] = v[this.fullCols[i]];
      z += c;
    }
    return {
      score: 1.0 / (1.0 + Math.exp(-z)),
      percentile: this.percentile(z),
      parts,
      features: feats,
      reasons: this.reasons(x, y, feats),
    };
  }

  /** Share (0 to 100) of random pairs of different drugs whose log-odds are below `z`. */
  percentile(z: number): number {
    const q = this.model.random_pairs.logit_quantiles;
    let lo = 0;
    let hi = q.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (q[mid] < z) lo = mid + 1;
      else hi = mid;
    }
    return lo < q.length ? lo / 10.0 : 100.0;
  }

  /** Short reasons a person can read. Only facts that are true of the pair are listed. */
  reasons(x: Rep, y: Rep, f: Record<string, number>): string[] {
    const out: string[] = [];
    const pre = commonPrefixCodes(x.codes, y.codes);
    const suf = commonSuffixCodes(x.codes, y.codes);
    if (pre >= 2) out.push(`same first ${pre} letters`);
    else if (f.first_match === 1) out.push("same first letter");
    if (suf >= 3) out.push(`same last ${suf} letters`);
    if (f.bisim >= 0.6 || f.edit_sim >= 0.6) out.push("spelled alike");
    if (f.metaphone_match === 1 || f.aline >= 0.6) out.push("sound alike");
    if (x.known && y.known) {
      const strengths = shared(x.strengths, y.strengths);
      const forms = shared(x.forms, y.forms);
      if (strengths.length > 0 && forms.length > 0) out.push(`both come as ${strengths[0]} ${forms[0]}`);
      else if (strengths.length > 0) out.push(`both come as ${strengths[0]}`);
      else if (forms.length > 0) out.push(`both come as ${forms[0]}`);
      const routes = shared(x.routes, y.routes);
      if (routes.length > 0) out.push(`both given ${routes[0]}`);
      const epc = shared(x.epc, y.epc);
      if (epc.length > 0) out.push(`same drug class (${epc[0]})`);
    }
    return out;
  }

  /**
   * The k names in `candidates` that the model says are easiest to mix up
   * with `name`. The name itself is left out. Other names of the same drug
   * are left out too, unless `keepSameDrug` is set.
   *
   * It gives exactly the same list as scoring every candidate and sorting
   * (see `neighborsBruteForce`), but it is faster: the cheap features are
   * computed first, and a candidate is dropped as soon as even a perfect
   * value on the remaining features could not lift it into the top k.
   */
  neighbors(
    name: string,
    candidates: readonly string[],
    k = 10,
    opts: NeighborOptions = {},
  ): { name: string; score: number }[] {
    const q = opts.queryAttrs !== undefined ? this.makeRep(name, opts.queryAttrs) : this.rep(name);
    const sameDrug = q.generics.length > 0 ? q.generics.join("|") : null;
    const useAttrs = opts.useAttrs ?? true;
    if (k <= 0) return [];
    const { w, mu, sd, best, slow, slowBestTotal } = this.plan;
    const part = this.model.full;
    const top: { name: string; score: number }[] = []; // best first, at most k
    let kth = -Infinity;
    const EPS = 1e-9;

    const consider = (cand: string): void => {
      const c = this.rep(cand);
      if (c.key === q.key) return;
      if (!opts.keepSameDrug && sameDrug !== null && c.generics.join("|") === sameDrug) return;
      // 1. cheap features, and the most the slow ones could still add
      const v = this.nameFeatures(q, c, NONE_NEEDED).concat(this.attrFeatures(q, c, useAttrs));
      let x = q;
      let y = c;
      if (x.key > y.key) [x, y] = [y, x];
      const la = x.codes.length;
      const lb = y.codes.length;
      const full = top.length === k;
      if (la > 0 && lb > 0) {
        const need = this.needFull;
        if (need[13]) v[13] = diceSorted(x.bigrams, y.bigrams);
        if (need[14]) v[14] = diceSorted(x.trigrams, y.trigrams);
        let partial = part.intercept;
        for (let f = 0; f < v.length; f++) if (w[f] !== 0 && !slow.includes(f)) partial += w[f] * ((v[f] - mu[f]) / sd[f]);
        let rest = slowBestTotal;
        if (full && partial + rest + EPS < kth) return;
        // 2. slow features one by one, cheapest first, with a check after each
        const longest = la > lb ? la : lb;
        for (const f of slow) {
          if (f === 2) v[2] = jaroWinklerCodes(x.codes, y.codes);
          else if (f === 4) v[4] = nsimCodes(x.codes, y.codes, 3);
          else if (f === 16) v[16] = 1.0 - editexCodes(x.codes, y.codes, this.editexT) / (2.0 * longest);
          else if (f === 19) {
            const mlen = Math.max(x.meta.length, y.meta.length);
            v[19] = mlen > 0 ? 1.0 - levenshteinCodes(x.metaCodes, y.metaCodes) / mlen : 0.0;
          } else if (f === 15) {
            const self = x.phonSelf > y.phonSelf ? x.phonSelf : y.phonSelf;
            v[15] = self > 0 ? alineScore(x.phon, y.phon, this.model.phonetics.aline) / self : 0.0;
          } else if (f === 0) v[0] = 1.0 - levenshteinCodes(x.codes, y.codes) / longest;
          else if (f === 1) v[1] = 1.0 - damerauCodes(x.codes, y.codes) / longest;
          else if (f === 3) v[3] = nsimCodes(x.codes, y.codes, 2);
          else if (f === 5) v[5] = lcsLenCodes(x.codes, y.codes) / longest;
          else if (f === 17) v[17] = 1.0 - levenshteinCodes(x.sdxCodes, y.sdxCodes) / 4.0;
          partial += w[f] * ((v[f] - mu[f]) / sd[f]);
          rest -= best[f];
          if (full && partial + rest + EPS < kth) return;
        }
      }
      // 3. the exact score, summed the same way as everywhere else
      const z = this.logitFull(v);
      if (full) {
        const worst = top[k - 1];
        if (z < worst.score || (z === worst.score && cand >= worst.name)) return;
        top.pop();
      }
      let i = top.length;
      while (i > 0 && (top[i - 1].score < z || (top[i - 1].score === z && top[i - 1].name > cand))) i--;
      top.splice(i, 0, { name: cand, score: z });
      if (top.length === k) kth = top[k - 1].score;
    };

    // Names that start with the same letter go first: they fill the top k early,
    // so that most other names can be dropped after the cheap features.
    const first = q.key.charCodeAt(0);
    const later: string[] = [];
    for (const cand of candidates) {
      if (nameKeyFirst(cand) === first) consider(cand);
      else later.push(cand);
    }
    for (const cand of later) consider(cand);
    for (const t of top) t.score = 1.0 / (1.0 + Math.exp(-t.score));
    return top;
  }

  /** The same list as `neighbors`, by scoring every candidate and sorting. Slower. Used to check `neighbors`. */
  neighborsBruteForce(
    name: string,
    candidates: readonly string[],
    k = 10,
    opts: NeighborOptions = {},
  ): { name: string; score: number }[] {
    const q = opts.queryAttrs !== undefined ? this.makeRep(name, opts.queryAttrs) : this.rep(name);
    const sameDrug = q.generics.length > 0 ? q.generics.join("|") : null;
    const scored: { name: string; score: number }[] = [];
    for (const cand of candidates) {
      const c = this.rep(cand);
      if (c.key === q.key) continue;
      if (!opts.keepSameDrug && sameDrug !== null && c.generics.join("|") === sameDrug) continue;
      scored.push({ name: cand, score: this.logitFull(this.features(q, c, opts.useAttrs ?? true)) });
    }
    scored.sort((p, r) => r.score - p.score || (p.name < r.name ? -1 : p.name > r.name ? 1 : 0));
    const top = scored.slice(0, Math.max(0, k));
    for (const t of top) t.score = 1.0 / (1.0 + Math.exp(-t.score));
    return top;
  }
}

export interface NeighborOptions {
  /** Keep other names of the same drug in the list. */
  keepSameDrug?: boolean;
  /** Set to false to score on names only. */
  useAttrs?: boolean;
  /** Product attributes for a query name that is not in the universe. */
  queryAttrs?: Attrs | null;
}

// A mask that asks nameFeatures for the always-cheap features only.
const NONE_NEEDED: readonly boolean[] = new Array<boolean>(64).fill(false);
// Features that cost a dynamic program, in the order they are tried (cheapest first).
const SLOW_ORDER = [17, 19, 2, 0, 1, 5, 3, 4, 16, 15];

/** Char code of the first letter of a name's key, or NaN when it has none. */
function nameKeyFirst(name: string): number {
  for (let i = 0; i < name.length; i++) {
    let c = name.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    if (c >= 97 && c <= 122) return c;
  }
  return NaN;
}
