// Plain reasons why two names may be mixed up, from the model's own features.
// Each reason is a fact about the pair. They are ordered by how much the
// matching features push the score up.

import { type Rep, type ScoreDetail, type Scorer, scorer } from "../confusability/index.ts";
import { ingredientsOf } from "./letters.ts";
import type { Reason, ReasonKey } from "./types.ts";

// Which model features belong to which reason.
const FEATURES: Record<ReasonKey, string[]> = {
  "first-letters": ["prefix", "prefix_cap4", "first_match"],
  "last-letters": ["suffix", "suffix_cap4", "last_match"],
  sound: ["aline", "editex_sim", "soundex_sim", "metaphone_match", "metaphone_sim"],
  spelling: ["jaro_winkler", "bigram_dice", "trigram_2b", "trisim", "bisim", "edit_sim", "damerau_sim", "lcsr"],
  strength: ["strength_same", "strength_num_same"],
  form: ["form_same", "form_jaccard", "both_injectable"],
  route: ["route_same", "route_jaccard"],
  class: ["epc_same"],
};

function common(x: Set<string>, y: Set<string>): string[] {
  return [...x].filter((v) => y.has(v)).sort();
}

function prefixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function suffixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

/** True when the two names share an ingredient ("amoxicillin" and "amoxicillin and clavulanate"). */
export function sharesIngredient(a: string, b: string): boolean {
  const ib = new Set(ingredientsOf(b.toLowerCase()));
  return ingredientsOf(a.toLowerCase()).some((x) => ib.has(x));
}

/**
 * The reasons for a pair, strongest first. `detail` is the model's explanation
 * of the same pair (confusability(a, b) gives it).
 */
export function explainPair(a: string, b: string, detail: Pick<ScoreDetail, "parts" | "features">, s: Scorer = scorer()): Reason[] {
  const x: Rep = s.rep(a);
  const y: Rep = s.rep(b);
  const f = detail.features;
  const found: { key: ReasonKey; text: string }[] = [];
  const pre = prefixLen(x.key, y.key);
  const suf = suffixLen(x.key, y.key);
  if (pre >= 2) found.push({ key: "first-letters", text: `same first ${pre} letters` });
  else if (f.first_match === 1) found.push({ key: "first-letters", text: "same first letter" });
  if (suf >= 3) found.push({ key: "last-letters", text: `same last ${suf} letters` });
  if (f.metaphone_match === 1 || f.aline >= 0.6) found.push({ key: "sound", text: "sound alike" });
  if (f.bisim >= 0.6 || f.edit_sim >= 0.6 || f.jaro_winkler >= 0.85) found.push({ key: "spelling", text: "spelled alike" });
  if (x.known && y.known) {
    const st = common(x.strengths, y.strengths);
    if (st.length > 0) found.push({ key: "strength", text: `same strength (${st[0]})` });
    const fm = common(x.forms, y.forms);
    if (fm.length > 0) found.push({ key: "form", text: `same form (${fm[0]})` });
    const rt = common(x.routes, y.routes);
    if (rt.length > 0) found.push({ key: "route", text: `same route (${rt[0]})` });
    const ep = common(x.epc, y.epc);
    if (ep.length > 0) found.push({ key: "class", text: `same class (${ep[0]})` });
  }
  const weight = (k: ReasonKey) => FEATURES[k].reduce((t, name) => t + Math.max(0, detail.parts[name] ?? 0), 0);
  return found.sort((p, q) => weight(q.key) - weight(p.key) || (p.key < q.key ? -1 : 1));
}
