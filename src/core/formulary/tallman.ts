// Suggests tall man (mixed case) spellings for a pair of look-alike names.
//
// Source of the rule: the CD3 rule, from Gerrett D, Gale AG, Darker IT, Filik R,
// Purdy KJ. "Tall man lettering. Final report of the use of tall man lettering to
// minimise selection errors of medicine names in computer prescribing and
// dispensing systems." Loughborough University Enterprises Ltd, 2009. ISMP
// describes how it applies the rule in "FDA and ISMP Lists of Look-Alike Drug
// Names with Recommended Tall Man (Mixed Case) Letters" (2023 edition, page 1):
// https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf
//
// ISMP's words, in short: work from the left and capitalise everything to the
// right once two or more dissimilar letters are met; then work from the right and
// return two or more letters that both names share to lowercase; when the names
// share no letters on the right, capitalise the central part only.
//
// Two other readings of the same literature are kept for comparison:
//   "mid":      capitalise the letters that differ, from the first difference at
//               the left to the first difference at the right, and everything
//               between (the "mid tall man" format; New Zealand uses it, see
//               https://www.hqsc.govt.nz/assets/Our-work/System-safety/Reducing-harm/Medicines/Publications-resources/Aotearoa_New_Zealand_Tall_Man_lettering_list_review_report_April_2020.pdf).
//   "cd3-mid3": "mid", but at most three letters per name: the centre-most three.
//
// ISMP says the rule is used "whenever possible". The published lists contain
// choices the rule does not give, so this is a suggestion, not the official spelling.

export type TallManRule = "cd3" | "mid" | "cd3-mid3";

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function commonSuffix(a: string, b: string, limit: number): number {
  let i = 0;
  while (i < limit && i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

/** Upper-cases letters [from, to) of `s`. */
function caps(s: string, from: number, to: number): string {
  return s.slice(0, from) + s.slice(from, to).toUpperCase() + s.slice(to);
}

/** The centre-most `n` letters of the range [from, to). */
function centre(from: number, to: number, n: number): [number, number] {
  const len = to - from;
  if (len <= n) return [from, to];
  const start = from + Math.floor((len - n) / 2);
  return [start, start + n];
}

/**
 * The tall man spelling of `name` when it is shown next to `partner`.
 * Both are compared in lowercase. Returns the name in lowercase when the two
 * names are the same.
 */
export function tallMan(name: string, partner: string, rule: TallManRule = "cd3"): string {
  const a = name.toLowerCase();
  const b = partner.toLowerCase();
  if (a === b || a.length === 0) return a;
  const pre = commonPrefix(a, b);
  const sufMid = commonSuffix(a, b, Math.min(a.length, b.length) - pre);

  if (rule === "mid" || rule === "cd3-mid3") {
    let from = pre;
    let to = a.length - sufMid;
    if (from >= to) {
      // The name is inside the other one (one name starts or ends with the other): nothing to raise here.
      return a;
    }
    if (rule === "cd3-mid3") [from, to] = centre(from, to, 3);
    return caps(a, from, to);
  }

  // cd3, as ISMP describes it.
  // From the left: the first place where two dissimilar letters in a row are met.
  const n = Math.min(a.length, b.length);
  let start = -1;
  for (let i = pre; i < n; i++) {
    if (a[i] !== b[i] && (i + 1 >= n || a[i + 1] !== b[i + 1])) {
      start = i;
      break;
    }
  }
  if (start < 0) start = pre; // only one dissimilar letter, or one name ends first
  if (start >= a.length) return a; // nothing left of this name to raise
  // From the right: two or more letters both names share go back to lowercase.
  const suf = commonSuffix(a, b, a.length - start);
  if (suf >= 2) return caps(a, start, a.length - suf);
  if (suf === 0) {
    // No shared letters on the right: capitalise the central part only.
    const [from, to] = centre(start, a.length, 3);
    return caps(a, from, to);
  }
  return caps(a, start, a.length); // exactly one shared letter: leave it as is
}

/** Both spellings of a pair. */
export function tallManPair(a: string, b: string, rule: TallManRule = "cd3"): [string, string] {
  return [tallMan(a, b, rule), tallMan(b, a, rule)];
}

export interface TallManAgreement {
  rule: TallManRule;
  /** Names with one word of letters only, on both sides of a listed pair. */
  pairs: number;
  /** Pair sides (a next to b, b next to a) compared. */
  sides: number;
  /** Sides where the suggestion equals the published spelling, letter for letter. */
  exact: number;
  /** Pairs where both sides match. */
  bothExact: number;
  /** Letters compared and letters whose case matches. */
  letters: number;
  lettersMatching: number;
  /** A few misses, for the log. */
  examples: { name: string; partner: string; suggested: string; published: string }[];
}

/**
 * Compares a rule with the published FDA and ISMP spellings. Each side of each
 * listed pair is one comparison. Names with spaces, digits or hyphens are left out.
 */
export function agreementWithLists(
  file: { names: { name: string; tallMan: string }[]; pairs: { a: string; b: string }[] },
  rule: TallManRule,
  keepExamples = 8,
): TallManAgreement {
  const published = new Map(file.names.map((n) => [n.name, n.tallMan]));
  const out: TallManAgreement = { rule, pairs: 0, sides: 0, exact: 0, bothExact: 0, letters: 0, lettersMatching: 0, examples: [] };
  for (const p of file.pairs) {
    if (!/^[a-z]+$/.test(p.a) || !/^[a-z]+$/.test(p.b)) continue;
    const pa = published.get(p.a);
    const pb = published.get(p.b);
    if (!pa || !pb) continue;
    out.pairs++;
    let both = true;
    for (const [x, y, want] of [
      [p.a, p.b, pa],
      [p.b, p.a, pb],
    ] as const) {
      const got = tallMan(x, y, rule);
      out.sides++;
      if (got === want) out.exact++;
      else {
        both = false;
        if (out.examples.length < keepExamples) out.examples.push({ name: x, partner: y, suggested: got, published: want });
      }
      for (let i = 0; i < want.length; i++) {
        out.letters++;
        if (got[i] === want[i]) out.lettersMatching++;
      }
    }
    if (both) out.bothExact++;
  }
  return out;
}

/**
 * The suggestion for two drug names as the audit shows them. A single drug is
 * compared as a whole. Two combinations that share all their ingredients but
 * one are compared on that one ingredient. Other combinations are shown as
 * they are, because a rule made for one word does not fit them.
 */
export function suggestTallMan(a: string, b: string, rule: TallManRule = "cd3"): [string, string] {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (!x.includes(" and ") && !y.includes(" and ")) return tallManPair(x, y, rule);
  const ia = x.split(" and ");
  const ib = y.split(" and ");
  const onlyA = ia.filter((p) => !ib.includes(p));
  const onlyB = ib.filter((p) => !ia.includes(p));
  if (onlyA.length !== 1 || onlyB.length !== 1) return [x, y];
  const [ta, tb] = tallManPair(onlyA[0], onlyB[0], rule);
  const put = (parts: string[], from: string, to: string) => parts.map((p) => (p === from ? to : p)).join(" and ");
  return [put(ia, onlyA[0], ta), put(ib, onlyB[0], tb)];
}
