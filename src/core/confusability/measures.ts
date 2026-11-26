// String and sound measures for drug names. Every function here is the twin
// of a function in model/features.py or model/phonetics.py (Python), and
// returns the same number. tests/confusability-parity.test.ts checks that.
//
// Sources: Kondrak and Dorr (COLING 2004; Artificial Intelligence in Medicine
// 2006) for EDIT, LCSR, PREFIX, BIGRAM, TRIGRAM-2B, SOUNDEX, EDITEX, BI-SIM,
// TRI-SIM and ALINE; Kondrak (2000) for ALINE; Zobel and Dart (1996) for
// Editex; Winkler (1990) for Jaro-Winkler.
//
// Each measure has a fast form that works on arrays of character codes (the
// scorer ranks thousands of names per call, so nothing is allocated inside
// the loops) and a plain string form with the same name.

/** A word as numbers: one code per character. */
export type Codes = ArrayLike<number>;

/** The letters the measures compare: lower case a to z only. */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "");
}

/** Character codes of any string. */
export function toCodes(s: string): Uint16Array {
  const out = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Work rows shared by the dynamic programs. They grow when a longer word comes.
let rowA = new Float64Array(128);
let rowB = new Float64Array(128);
let rowC = new Float64Array(128);
let flagA = new Uint8Array(128);
let flagB = new Uint8Array(128);

function reserve(n: number): void {
  if (rowA.length < n + 2) {
    const size = 2 * (n + 2);
    rowA = new Float64Array(size);
    rowB = new Float64Array(size);
    rowC = new Float64Array(size);
    flagA = new Uint8Array(size);
    flagB = new Uint8Array(size);
  }
}

export function levenshteinCodes(a: Codes, b: Codes): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  reserve(lb);
  let prev = rowA;
  let cur = rowB;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      let x = prev[j] + 1;
      const y = cur[j - 1] + 1;
      const z = prev[j - 1] + (ca === b[j - 1] ? 0 : 1);
      if (y < x) x = y;
      if (z < x) x = z;
      cur[j] = x;
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  return prev[lb];
}

/** Optimal string alignment distance: a swap of two neighbouring letters is one step. */
export function damerauCodes(a: Codes, b: Codes): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  reserve(lb);
  let prev2 = rowC;
  let prev = rowA;
  let cur = rowB;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      const cb = b[j - 1];
      let x = prev[j] + 1;
      const y = cur[j - 1] + 1;
      const z = prev[j - 1] + (ca === cb ? 0 : 1);
      if (y < x) x = y;
      if (z < x) x = z;
      if (i > 1 && j > 1 && ca === b[j - 2] && a[i - 2] === cb) {
        const t = prev2[j - 2] + 1;
        if (t < x) x = t;
      }
      cur[j] = x;
    }
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return prev[lb];
}

export function lcsLenCodes(a: Codes, b: Codes): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;
  reserve(lb);
  let prev = rowA;
  let cur = rowB;
  for (let j = 0; j <= lb; j++) prev[j] = 0;
  for (let i = 1; i <= la; i++) {
    cur[0] = 0;
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      if (ca === b[j - 1]) cur[j] = prev[j - 1] + 1;
      else cur[j] = prev[j] > cur[j - 1] ? prev[j] : cur[j - 1];
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  return prev[lb];
}

export function commonPrefixCodes(a: Codes, b: Codes): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

export function commonSuffixCodes(a: Codes, b: Codes): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

export function jaroCodes(a: Codes, b: Codes): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0 && lb === 0) return 1;
  if (la === 0 || lb === 0) return 0;
  reserve(Math.max(la, lb));
  let window = Math.floor(Math.max(la, lb) / 2) - 1;
  if (window < 0) window = 0;
  for (let i = 0; i < la; i++) flagA[i] = 0;
  for (let j = 0; j < lb; j++) flagB[j] = 0;
  let matches = 0;
  for (let i = 0; i < la; i++) {
    const lo = i - window > 0 ? i - window : 0;
    const hi = i + window + 1 < lb ? i + window + 1 : lb;
    for (let j = lo; j < hi; j++) {
      if (!flagB[j] && a[i] === b[j]) {
        flagA[i] = 1;
        flagB[j] = 1;
        matches++;
        break;
      }
    }
  }
  if (matches === 0) return 0;
  let k = 0;
  let trans = 0;
  for (let i = 0; i < la; i++) {
    if (flagA[i]) {
      while (!flagB[k]) k++;
      if (a[i] !== b[k]) trans++;
      k++;
    }
  }
  const t = Math.floor(trans / 2);
  return (matches / la + matches / lb + (matches - t) / matches) / 3.0;
}

/** Jaro with Winkler's bonus for a shared prefix of up to 4 letters (applied above 0.7). */
export function jaroWinklerCodes(a: Codes, b: Codes): number {
  const j = jaroCodes(a, b);
  if (j <= 0.7) return j;
  let p = commonPrefixCodes(a, b);
  if (p > 4) p = 4;
  return j + p * 0.1 * (1.0 - j);
}

/**
 * Kondrak's n-gram similarity: BI-SIM for n = 2, TRI-SIM for n = 3.
 * Longest common subsequence over n-grams; two n-grams score the share of
 * positions with the same letter; the first letter is repeated in front as a
 * special symbol so that it counts more; divided by the longer length.
 */
export function nsimCodes(a: Codes, b: Codes, n: number): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;
  reserve(lb);
  const pad = n - 1;
  // The special first-letter symbols: equal only when the first letters are equal.
  const padA = a[0] + 100000;
  const padB = b[0] + 100000;
  let prev = rowA;
  let cur = rowB;
  for (let j = 0; j <= lb; j++) prev[j] = 0;
  for (let i = 1; i <= la; i++) {
    cur[0] = 0;
    for (let j = 1; j <= lb; j++) {
      let same = 0;
      for (let u = 0; u < n; u++) {
        const ia = i - 1 + u - pad;
        const ib = j - 1 + u - pad;
        if ((ia < 0 ? padA : a[ia]) === (ib < 0 ? padB : b[ib])) same++;
      }
      let x = prev[j - 1] + same / n;
      const y = prev[j];
      const z = cur[j - 1];
      if (y > x) x = y;
      if (z > x) x = z;
      cur[j] = x;
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  return prev[lb] / (la > lb ? la : lb);
}

/**
 * The n-grams of a word as sorted numbers, after putting `padBefore` spaces
 * in front. Two words share an n-gram when they share a number.
 */
export function ngramCodes(a: Codes, n: number, padBefore = 0): Float64Array {
  const len = a.length + padBefore;
  const count = len - n + 1;
  if (count <= 0) return new Float64Array(0);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let g = 0;
    for (let u = 0; u < n; u++) {
      const idx = i + u - padBefore;
      g = g * 65537 + (idx < 0 ? 32 : a[idx]);
    }
    out[i] = g;
  }
  return out.sort();
}

/** Dice coefficient of two sorted n-gram lists (multi-sets). */
export function diceSorted(ga: Float64Array, gb: Float64Array): number {
  const na = ga.length;
  const nb = gb.length;
  if (na === 0 || nb === 0) return 0;
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < na && j < nb) {
    const x = ga[i];
    const y = gb[j];
    if (x === y) {
      shared++;
      i++;
      j++;
    } else if (x < y) i++;
    else j++;
  }
  return (2.0 * shared) / (na + nb);
}

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

export type Rule = readonly [string, string];
export type CompiledRules = { rx: RegExp; out: string }[];

export function compileRules(rules: readonly Rule[]): CompiledRules {
  return rules.map(([pattern, out]) => ({ rx: new RegExp(pattern, "y"), out }));
}

/**
 * Walks the word left to right. At each position the first rule whose pattern
 * matches there wins; its output is appended and the position moves past the
 * match. A letter no rule matches is skipped.
 */
export function applyRules(word: string, rules: CompiledRules): string {
  let out = "";
  let pos = 0;
  const n = word.length;
  while (pos < n) {
    let matched = false;
    for (const r of rules) {
      r.rx.lastIndex = pos;
      const m = r.rx.exec(word);
      if (m) {
        out += r.out;
        const end = pos + m[0].length;
        pos = end > pos ? end : pos + 1;
        matched = true;
        break;
      }
    }
    if (!matched) pos++;
  }
  return out;
}

export function soundex(key: string, codes: Record<string, string>): string {
  if (!key) return "0000";
  let out = key[0];
  let prev = codes[key[0]] ?? "0";
  for (let i = 1; i < key.length; i++) {
    const code = codes[key[i]] ?? "0";
    if (code !== "0" && code !== prev) out += code;
    prev = code;
  }
  return (out + "000").substring(0, 4);
}

/**
 * Editex costs for every pair of characters. Index 0 to 25 are a to z, 26 is
 * "no letter" (the start of the word). `r` is the swap cost, `d` the drop cost.
 */
export interface EditexTable {
  r: Int8Array;
  d: Int8Array;
}

export function editexTable(groups: readonly string[]): EditexTable {
  const r = new Int8Array(27 * 27);
  const d = new Int8Array(27 * 27);
  const groupOf: number[][] = Array.from({ length: 27 }, () => []);
  groups.forEach((letters, gi) => {
    for (const ch of letters) groupOf[ch.charCodeAt(0) - 97].push(gi);
  });
  const H = "h".charCodeAt(0) - 97;
  const W = "w".charCodeAt(0) - 97;
  for (let a = 0; a < 27; a++) {
    for (let b = 0; b < 27; b++) {
      let cost = 2;
      if (a === b) cost = 0;
      else if (groupOf[a].some((g) => groupOf[b].includes(g))) cost = 1;
      r[a * 27 + b] = cost;
      d[a * 27 + b] = a !== b && (a === H || a === W) ? 1 : cost;
    }
  }
  return { r, d };
}

/** Letters as 0 to 25; anything else as 26. */
export function letterCodes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) - 97;
    out[i] = c >= 0 && c < 26 ? c : 26;
  }
  return out;
}

/** Editex distance (Zobel and Dart 1996) on letter codes (0 to 25). */
export function editexCodes(a: Codes, b: Codes, t: EditexTable): number {
  const la = a.length;
  const lb = b.length;
  reserve(lb);
  const { r, d } = t;
  let prev = rowA;
  let cur = rowB;
  prev[0] = 0;
  for (let j = 1; j <= lb; j++) prev[j] = prev[j - 1] + d[(j > 1 ? b[j - 2] : 26) * 27 + b[j - 1]];
  for (let i = 1; i <= la; i++) {
    const ai = a[i - 1];
    const da = d[(i > 1 ? a[i - 2] : 26) * 27 + ai];
    cur[0] = prev[0] + da;
    for (let j = 1; j <= lb; j++) {
      const bj = b[j - 1];
      let x = prev[j] + da;
      const y = cur[j - 1] + d[(j > 1 ? b[j - 2] : 26) * 27 + bj];
      const z = prev[j - 1] + r[ai * 27 + bj];
      if (y < x) x = y;
      if (z < x) x = z;
      cur[j] = x;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[lb];
}

export interface AlineTable {
  phonemes: string;
  vowel: number[];
  delta: number[][];
  c_skip: number;
  c_sub: number;
  c_exp: number;
  c_vwl: number;
}

/** ALINE similarity (Kondrak 2000) between two phoneme index lists. Local alignment. */
export function alineScore(p: Codes, q: Codes, t: AlineTable): number {
  const lp = p.length;
  const lq = q.length;
  if (lp === 0 || lq === 0) return 0;
  reserve(lq);
  const { delta, vowel, c_skip, c_sub, c_exp, c_vwl } = t;
  let best = 0;
  let prev2 = rowC;
  let prev = rowA;
  let cur = rowB;
  for (let j = 0; j <= lq; j++) prev[j] = 0;
  for (let i = 1; i <= lp; i++) {
    cur[0] = 0;
    const pi = p[i - 1];
    const vpi = vowel[pi] ? c_vwl : 0;
    const dpi = delta[pi];
    for (let j = 1; j <= lq; j++) {
      const qj = q[j - 1];
      const vqj = vowel[qj] ? c_vwl : 0;
      let s = prev[j - 1] + (c_sub - dpi[qj] - vpi - vqj);
      let u = prev[j] + c_skip;
      if (u > s) s = u;
      u = cur[j - 1] + c_skip;
      if (u > s) s = u;
      if (j > 1) {
        const q2 = q[j - 2];
        const vq2 = vowel[q2] ? c_vwl : 0;
        u = prev[j - 2] + (c_exp - dpi[q2] - dpi[qj] - vpi - (vq2 > vqj ? vq2 : vqj));
        if (u > s) s = u;
      }
      if (i > 1) {
        const p2 = p[i - 2];
        const vp2 = vowel[p2] ? c_vwl : 0;
        const dq = delta[qj];
        u = prev2[j - 1] + (c_exp - dq[p2] - dq[pi] - vqj - (vp2 > vpi ? vp2 : vpi));
        if (u > s) s = u;
      }
      if (s < 0) s = 0;
      cur[j] = s;
      if (s > best) best = s;
    }
    const tmp = prev2;
    prev2 = prev;
    prev = cur;
    cur = tmp;
  }
  return best;
}

/** Score of a word aligned with itself: the most it can score. */
export function alineSelf(p: Codes, t: AlineTable): number {
  let total = 0;
  for (let i = 0; i < p.length; i++) total += t.c_sub - (t.vowel[p[i]] ? 2.0 * t.c_vwl : 0);
  return total;
}

// ---------------------------------------------------------------------------
// The same measures on plain strings
// ---------------------------------------------------------------------------
export const levenshtein = (a: string, b: string): number => levenshteinCodes(toCodes(a), toCodes(b));
export const damerau = (a: string, b: string): number => damerauCodes(toCodes(a), toCodes(b));
export const lcsLen = (a: string, b: string): number => lcsLenCodes(toCodes(a), toCodes(b));
export const commonPrefix = (a: string, b: string): number => commonPrefixCodes(toCodes(a), toCodes(b));
export const commonSuffix = (a: string, b: string): number => commonSuffixCodes(toCodes(a), toCodes(b));
export const jaro = (a: string, b: string): number => jaroCodes(toCodes(a), toCodes(b));
export const jaroWinkler = (a: string, b: string): number => jaroWinklerCodes(toCodes(a), toCodes(b));
export const nsim = (a: string, b: string, n: number): number => nsimCodes(toCodes(a), toCodes(b), n);
/** Dice coefficient over letter n-grams. TRIGRAM-2B is n = 3 with padBefore = 2. */
export const ngramDice = (a: string, b: string, n: number, padBefore = 0): number =>
  diceSorted(ngramCodes(toCodes(a), n, padBefore), ngramCodes(toCodes(b), n, padBefore));
export const editex = (a: string, b: string, t: EditexTable): number => editexCodes(letterCodes(a), letterCodes(b), t);
