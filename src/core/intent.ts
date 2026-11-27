// Intent inference: in override, which drug is the nurse most likely after?
//
// It combines two things: the letters typed (which may be a brand name, a
// generic name, or the start of one) and the patient's orders, checked by a
// pharmacist or not. The answer is a ranked list with a plain reason, never a
// silent guess.

import type { Catalog } from "./catalog";
import { brandCase } from "./catalog";
import { CONFIG } from "./config";
import { confusability } from "./confusability";
import type { MedOrder, PatientRecord } from "./fhir/types";

export type IntentMatch = "generic" | "ingredient" | "brand" | "typo" | "similar";

export interface IntentCandidate {
  order: MedOrder;
  /** Generic name of the ordered drug. */
  drug: string;
  score: number;
  match: IntentMatch;
  /** The name the typed text matched: a brand or a generic, lowercase. */
  matchedName: string;
  /** Set when the match was through a brand name. */
  brand?: string;
  /** How the points add up, for the "why" line and the tests. */
  points: { match: number; status: number; closeness: number };
}

export interface Intent {
  typed: string;
  best: IntentCandidate | null;
  candidates: IntentCandidate[];
  /** False when a second order is almost as likely as the first. */
  sure: boolean;
  /** One line for the screen, or null when there is nothing to suggest. */
  message: string | null;
}

/** One letter wrong, missing, extra or swapped. Used only for typed prefixes. */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    // One letter changed, or two neighbours swapped.
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  const [short, long] = la < lb ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

/** The state of an order, in words. */
export function orderState(o: MedOrder): "verified" | "pending" | "on-hold" | "inactive" {
  if (o.status === "active") return o.verified ? "verified" : "pending";
  if (o.status === "on-hold") return "on-hold";
  return "inactive";
}

export function inferIntent(typedRaw: string, patient: PatientRecord | null, catalog: Catalog): Intent {
  const typed = typedRaw.trim().toLowerCase().replace(/\s+/g, " ");
  const none: Intent = { typed, best: null, candidates: [], sure: false, message: null };
  if (!typed || !patient) return none;
  const C = CONFIG.intent;
  const candidates: IntentCandidate[] = [];

  for (const order of patient.orders) {
    if (!order.drug) continue;
    const state = orderState(order);
    if (state === "inactive") continue;
    const generic = order.drug;
    const brands = [...new Set([...(order.brand ? [order.brand] : []), ...catalog.brandsOf(generic)])];
    const ingredients = generic.includes(" and ") ? generic.split(" and ") : [];

    let match: IntentMatch | null = null;
    let matchedName = generic;
    let brand: string | undefined;
    let matchPoints = 0;
    const consider = (kind: IntentMatch, name: string, points: number, b?: string) => {
      if (points > matchPoints) {
        match = kind;
        matchedName = name;
        matchPoints = points;
        brand = b;
      }
    };
    if (generic.startsWith(typed)) consider("generic", generic, C.points.genericPrefix);
    for (const b of brands) if (b.startsWith(typed)) consider("brand", b, C.points.brandPrefix, b);
    for (const i of ingredients) if (i.startsWith(typed)) consider("ingredient", i, C.points.ingredientPrefix);
    if (!match && typed.length >= C.fuzzyMinLength) {
      // A slip of the finger: the typed letters are one edit away from the start of a name.
      for (const name of [generic, ...ingredients]) {
        if (oneEditApart(typed, name.slice(0, typed.length)) || oneEditApart(typed, name.slice(0, typed.length + 1))) consider("typo", name, C.points.fuzzy);
      }
      for (const b of brands) {
        if (oneEditApart(typed, b.slice(0, typed.length)) || oneEditApart(typed, b.slice(0, typed.length + 1))) consider("typo", b, C.points.fuzzy, b);
      }
      // A whole name that the confusion model says is close to the typed text.
      if (!match) {
        for (const name of [generic, ...brands]) {
          if (confusability(typed, name).score >= C.fuzzyMinScore) consider("similar", name, C.points.fuzzy, name === generic ? undefined : name);
        }
      }
    }
    if (!match) continue;
    const statusPoints = state === "pending" ? C.status.pending : state === "verified" ? C.status.verified : C.status.onHold;
    // Closer to the full name is better: "versed" for Versed beats "ve".
    const closeness = Math.round(10 * Math.min(1, typed.length / matchedName.length));
    candidates.push({
      order,
      drug: generic,
      score: matchPoints + statusPoints + closeness,
      match,
      matchedName,
      ...(brand ? { brand } : {}),
      points: { match: matchPoints, status: statusPoints, closeness },
    });
  }

  if (candidates.length === 0) return none;
  // One row per drug: keep its best order.
  candidates.sort((a, b) => b.score - a.score || a.drug.localeCompare(b.drug));
  const seen = new Set<string>();
  const unique = candidates.filter((c) => (seen.has(c.drug) ? false : (seen.add(c.drug), true)));
  const best = unique[0];
  const sure = unique.length === 1 || best.score - unique[1].score >= C.unsureGap;
  return { typed, best, candidates: unique, sure, message: intentMessage(best, unique, sure, catalog) };
}

/** "It is on this patient's orders, waiting for pharmacist review." */
export function orderStateLine(o: MedOrder): string {
  const s = orderState(o);
  if (s === "pending") return "It is on this patient's orders, waiting for pharmacist review.";
  if (s === "verified") return "It is on this patient's orders.";
  if (s === "on-hold") return "It is on this patient's orders, but on hold.";
  return "The order is not active.";
}

function intentMessage(best: IntentCandidate, all: IntentCandidate[], sure: boolean, catalog: Catalog): string {
  const name = (c: IntentCandidate) => catalog.label(c.drug, c.brand ?? c.order.brand ?? undefined);
  if (!sure && all.length > 1) {
    return `Did you mean ${name(best)} or ${name(all[1])}? Both are on this patient's orders.`;
  }
  return `Did you mean ${name(best)}? ${orderStateLine(best.order)}`;
}

/** Why a candidate was suggested, in one short sentence. */
export function intentWhy(c: IntentCandidate, typed: string, catalog: Catalog): string {
  const t = `"${typed}"`;
  const drug = catalog.displayName(c.drug);
  switch (c.match) {
    case "brand":
      return `You typed ${t}. ${brandCase(c.matchedName)} is a brand name of ${drug}.`;
    case "generic":
      return `You typed ${t}. That is the start of ${drug}.`;
    case "ingredient":
      // Capital first letter, unless the name starts with tall man letters.
      return `You typed ${t}. ${/^[a-z]+[A-Z]/.test(drug) ? drug : drug[0].toUpperCase() + drug.slice(1)} has ${c.matchedName} in it.`;
    case "typo":
      return `You typed ${t}. That is one letter away from ${c.brand ? brandCase(c.matchedName) : c.matchedName}.`;
    case "similar":
      return `You typed ${t}. That is close to ${c.brand ? brandCase(c.matchedName) : c.matchedName}.`;
  }
}
