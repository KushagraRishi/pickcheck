// The cabinet, in its two modes.
//
//   Profile:  the nurse sees only the orders a pharmacist has checked.
//   Override: the nurse can search the whole cabinet.
//
// In override, today's cabinet does a plain search on the first letters, A to
// Z, and opens whatever is picked. PickCheck guards that step: it guesses the
// intended drug from the patient's orders, ranks the results, scores the risk
// of every row, and stops a pick that has no order behind it.

import type { Catalog, MatchVia } from "./catalog";
import { brandCase } from "./catalog";
import { CONFIG } from "./config";
import { confusability } from "./confusability";
import { isConfusable } from "./confusable";
import type { MedOrder, PatientRecord } from "./fhir/types";
import { indicationsFor, type Indication } from "./hardstop";
import { inferIntent, intentWhy, orderState, type Intent } from "./intent";
import { classPhrase } from "./pickcheck";
import type { Drug, HighAlertFlag } from "./types";

export type CabinetMode = "profile" | "override";
export type System = "today" | "pickcheck";

export type GuardReasonCode =
  | "no_order"
  | "wrong_drug"
  | "same_letters"
  | "lookalike"
  | "confusable"
  | "class"
  | "high_alert"
  | "on_hold"
  | "stopped"
  | "not_checked";

export interface GuardReason {
  code: GuardReasonCode;
  text: string;
}

const lowerFirst = (s: string) => s.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());

/** The patient's order for a drug that matters most: checked, then waiting, then on hold, then the rest. */
export function orderFor(patient: PatientRecord | null, drug: string): MedOrder | null {
  if (!patient) return null;
  const rank = { verified: 0, pending: 1, "on-hold": 2, inactive: 3 } as const;
  const mine = patient.orders.filter((o) => o.drug === drug);
  if (mine.length === 0) return null;
  return [...mine].sort((a, b) => rank[orderState(a)] - rank[orderState(b)])[0];
}

/** Orders a pharmacist has checked and that are active: what Profile mode shows. */
export function profileList(patient: PatientRecord | null): MedOrder[] {
  if (!patient) return [];
  return patient.orders.filter((o) => o.drug && orderState(o) === "verified");
}

/** Active orders that a pharmacist has not checked yet. */
export function pendingList(patient: PatientRecord | null): MedOrder[] {
  if (!patient) return [];
  return patient.orders.filter((o) => o.drug && orderState(o) === "pending");
}

export interface ProfileOutcome {
  rows: MedOrder[];
  /** PickCheck only: an order that matches the letters but is not in the profile yet. */
  waiting: MedOrder | null;
  /** One line to show when the list is empty or something is waiting. */
  hint: string | null;
}

/**
 * Search inside Profile mode. Today's cabinet matches the first letters of the
 * generic name only. PickCheck also matches brand names, and says so when the
 * drug is on the orders but not checked yet.
 */
export function profileSearch(query: string, patient: PatientRecord | null, system: System, catalog: Catalog): ProfileOutcome {
  const q = query.trim().toLowerCase();
  const all = profileList(patient);
  if (!q) return { rows: all, waiting: null, hint: null };
  if (system === "today") {
    return { rows: all.filter((o) => o.drug!.startsWith(q)), waiting: null, hint: null };
  }
  const matches = (o: MedOrder) => {
    const g = o.drug!;
    return g.startsWith(q) || g.split(" and ").some((p) => p.startsWith(q)) || catalog.brandsOf(g).some((b) => b.startsWith(q)) || Boolean(o.brand?.startsWith(q));
  };
  const rows = all.filter(matches);
  const waiting = pendingList(patient).find(matches) ?? null;
  const hint = waiting
    ? `${capital(catalog.label(waiting.drug!, waiting.brand))} is on the orders, but a pharmacist has not checked it yet.`
    : null;
  return { rows, waiting, hint };
}

const capital = (s: string) => (/^[a-z]/.test(s) && !/^[a-z]+[A-Z]/.test(s.split(" ")[0]) ? s[0].toUpperCase() + s.slice(1) : s);

export type RowGroup = "intended" | "ordered" | "other" | "locked";
export type RiskLevel = "match" | "none" | "caution" | "locked";

export interface Risk {
  level: RiskLevel;
  highAlert: HighAlertFlag | null;
  /** Name-confusion score against the intended drug (its generic and brand names), 0 to 1. Null when there is no intended drug. */
  confusionWithIntent: number | null;
  /** Name-confusion score against the typed text, 0 to 1. */
  confusionWithTyped: number;
  /** The FDA class differs from the intended drug's class. */
  classDiffers: boolean;
  /** On the FDA or ISMP look-alike list with the intended drug. */
  lookalike: boolean;
  /** A pick would be a hard stop: high alert, and no active order. */
  hardStop: boolean;
}

export interface ResultRow {
  name: string;
  /** Name with tall man letters. */
  display: string;
  /** Brand to show in brackets, when the row matched through a brand. */
  brand: string | null;
  via: MatchVia | "order";
  order: MedOrder | null;
  group: RowGroup;
  /** Why the row is where it is, in a few words. */
  why: string;
  risk: Risk | null;
}

export interface SearchOutcome {
  system: System;
  typed: string;
  intent: Intent | null;
  rows: ResultRow[];
  /** Rows left out because of the limit. */
  more: number;
}

const classOf = (d: Drug | undefined) => d?.epc ?? [];
function classesDiffer(a: Drug | undefined, b: Drug | undefined): boolean {
  const A = classOf(a);
  const B = classOf(b);
  return A.length > 0 && B.length > 0 && !A.some((c) => B.includes(c));
}

interface ConfusionHit {
  /** The rank rule says so: one name is among the 10 nearest names of the other (src/core/confusable.ts). */
  flag: boolean;
  score: number;
  /** The name of the intended drug that matched best: its generic or one of its brands. */
  against: string;
  /** Plain reasons from the scoring model for exactly that pair of names. */
  why: string[];
}

/**
 * Is the name easy to mix up with the intended drug? Each name of the intended
 * drug (its generic, up to 6 brands, the brand the nurse typed) is tested by the
 * rank rule on its own. A brand outside the FDA universe borrows the product
 * attributes of its generic. The best flagged name wins; the reasons are for that pair only.
 */
function confusionHit(name: string, intended: string, catalog: Catalog, extraBrand?: string): ConfusionHit {
  const names = [intended, ...catalog.brandsOf(intended).slice(0, 6), ...(extraBrand ? [extraBrand] : [])];
  let best: ConfusionHit = { flag: false, score: 0, against: intended, why: [] };
  let bestRank = Infinity;
  for (const n of names) {
    const c = isConfusable(name, n, n === intended ? {} : { ingredientB: intended });
    const rank = Math.min(c.rankAinB ?? Infinity, c.rankBinA ?? Infinity);
    const better = c.flag ? !best.flag || rank < bestRank : !best.flag && c.score > best.score;
    if (better) {
      best = { flag: c.flag, score: c.score, against: n, why: c.reasons };
      bestRank = rank;
    }
  }
  return best;
}
const confusionWith = (name: string, intended: string, catalog: Catalog, extraBrand?: string) => confusionHit(name, intended, catalog, extraBrand);

export function assessRisk(drugName: string, typed: string, intent: Intent | null, patient: PatientRecord | null, catalog: Catalog): Risk {
  const drug = catalog.get(drugName);
  const name = drug?.name ?? drugName;
  const order = orderFor(patient, name);
  const state = order ? orderState(order) : null;
  const active = state === "verified" || state === "pending";
  const highAlert = catalog.isHighAlert(name);
  const best = intent?.best ?? null;
  const isIntended = best?.drug === name;
  const intended = best && !isIntended ? catalog.get(best.drug) : undefined;
  const intentHit = intended ? confusionWith(name, intended.name, catalog, best?.brand) : null;
  const confusionWithIntent = intentHit ? intentHit.score : null;
  const confusionWithTyped = typed ? confusability(typed, name).score : 0;
  const classDiffers = intended ? classesDiffer(intended, drug) : false;
  const lookalike = intended ? catalog.areLookalikes(intended.name, name) : false;
  const hardStop = Boolean(highAlert) && !active;
  let level: RiskLevel = "none";
  if (active) level = "match";
  else if (hardStop) level = "locked";
  else if (intended && (lookalike || intentHit?.flag)) level = "caution";
  return { level, highAlert, confusionWithIntent, confusionWithTyped, classDiffers, lookalike, hardStop };
}

/**
 * Search in Override mode.
 * today:     first letters of the generic name, A to Z. No tags, no ranking.
 * pickcheck: brand-aware, with the intended drug first and every row scored.
 */
export function overrideSearch(query: string, patient: PatientRecord | null, system: System, catalog: Catalog): SearchOutcome {
  const typed = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!typed) return { system, typed, intent: null, rows: [], more: 0 };
  const limit = CONFIG.search.maxResults;

  if (system === "today") {
    const hits = catalog.searchToday(typed);
    return {
      system,
      typed,
      intent: null,
      rows: hits.slice(0, limit).map((d) => ({ name: d.name, display: d.name, brand: null, via: "generic" as const, order: null, group: "other" as const, why: "", risk: null })),
      more: Math.max(0, hits.length - limit),
    };
  }

  const intent = inferIntent(typed, patient, catalog);
  const hits = new Map(catalog.searchNames(typed).map((h) => [h.drug.name, h]));
  const rows: (ResultRow & { sort: [number, number, string] })[] = [];
  const quality: Record<string, number> = { generic: 0, brand: 1, ingredient: 2, order: 3 };

  const add = (name: string, via: ResultRow["via"], brand: string | null) => {
    const order = orderFor(patient, name);
    const state = order ? orderState(order) : null;
    const risk = assessRisk(name, typed, intent, patient, catalog);
    const candidate = intent.candidates.find((c) => c.drug === name);
    let group: RowGroup;
    let why: string;
    let score = 0;
    if (candidate && (state === "verified" || state === "pending" || state === "on-hold")) {
      group = "intended";
      score = -candidate.score;
      why = state === "pending" ? "On the orders, waiting for pharmacist review" : state === "on-hold" ? "On the orders, on hold" : "On the orders";
      brand = candidate.brand ?? order?.brand ?? brand;
    } else if (state === "verified" || state === "pending") {
      group = "ordered";
      why = state === "pending" ? "On the orders, waiting for pharmacist review" : "On the orders";
    } else if (risk.hardStop) {
      group = "locked";
      why = "High alert, no order. Shown last.";
    } else {
      group = "other";
      why = via === "brand" && brand ? `${brandCase(brand)} is a brand name` : via === "ingredient" ? "Has this drug in it" : "Matches the letters";
      if (state === "on-hold") why = "Order is on hold";
      else if (state === "inactive") why = "Order is not active";
    }
    const groupRank = { intended: 0, ordered: 1, other: 2, locked: 3 }[group];
    rows.push({ name, display: catalog.displayName(name), brand, via, order, group, why, risk, sort: [groupRank, score || quality[via], name] });
  };

  for (const h of hits.values()) add(h.drug.name, h.via, h.brand ?? null);
  // The intended drug is shown even when the letters did not find it by name (a typo, say).
  for (const c of intent.candidates) if (!hits.has(c.drug)) add(c.drug, "order", c.brand ?? null);

  rows.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2].localeCompare(b.sort[2]));
  return { system, typed, intent, rows: rows.slice(0, limit).map(({ sort: _s, ...r }) => r), more: Math.max(0, rows.length - limit) };
}

export type PickDecision =
  | {
      kind: "open";
      drug: string;
      order: MedOrder;
      /** The order has not been checked by a pharmacist: this is the override the mode is for. */
      notChecked: boolean;
      notes: GuardReason[];
    }
  | {
      kind: "stop";
      /** A hard stop needs a stated indication and a second person. A soft stop needs a reason. */
      hard: boolean;
      drug: string;
      /** The drug PickCheck thinks was meant, if any. */
      intended: { drug: string; order: MedOrder; brand: string | null } | null;
      highAlert: HighAlertFlag | null;
      reasons: GuardReason[];
      /** For a hard stop: the indications to choose from. */
      indications: Indication[];
    };

/**
 * Decides what happens when a drug is picked in override, with PickCheck on.
 * `typed` is the search text that led to the pick; it sharpens the reasons.
 */
export function evaluatePick(pickedName: string, patient: PatientRecord | null, catalog: Catalog, context: { typed?: string } = {}): PickDecision {
  const pDrug = catalog.get(pickedName);
  const picked = pDrug?.name ?? pickedName.trim().toLowerCase();
  const order = orderFor(patient, picked);
  const state = order ? orderState(order) : null;
  const show = (n: string) => catalog.displayName(n);

  if (order && (state === "verified" || state === "pending")) {
    const notes: GuardReason[] = [];
    if (state === "pending") notes.push({ code: "not_checked", text: "A pharmacist has not checked this order yet. The pull is logged as an override." });
    return { kind: "open", drug: picked, order, notChecked: state === "pending", notes };
  }

  const typed = (context.typed ?? "").trim().toLowerCase();
  const intent = typed ? inferIntent(typed, patient, catalog) : null;
  const best = intent?.best && intent.best.drug !== picked ? intent.best : null;
  const iDrug = best ? catalog.get(best.drug) : undefined;
  const reasons: GuardReason[] = [];

  if (order && state === "on-hold") reasons.push({ code: "on_hold", text: `The order for ${show(picked)} is on hold.` });
  else if (order) reasons.push({ code: "stopped", text: `The order for ${show(picked)} is not active.` });
  // "The order is for X. This is Y." already says there is no order for Y.
  else if (!(best && iDrug)) reasons.push({ code: "no_order", text: `This patient has no order for ${show(picked)}.` });

  if (best && iDrug) {
    const intendedLabel = catalog.label(best.drug, best.brand ?? best.order.brand ?? undefined);
    reasons.push({ code: "wrong_drug", text: `The order is for ${intendedLabel}. This is ${show(picked)}.` });
    // The Vanderbilt mechanism: the same first letters lead to two different drugs.
    const start = best.matchedName;
    if (typed && start.startsWith(typed) && picked.startsWith(typed) && start !== picked) {
      const a = best.brand ? brandCase(start) : show(start);
      reasons.push({ code: "same_letters", text: `${capital(a)} and ${show(picked)} both start with "${typed}".` });
    }
    if (catalog.areLookalikes(best.drug, picked)) {
      reasons.push({ code: "lookalike", text: `These names look alike: ${show(best.drug)} and ${show(picked)}.` });
    } else {
      const hit = confusionHit(picked, best.drug, catalog, best.brand);
      if (hit.flag) {
        const other = hit.against === best.drug ? show(best.drug) : brandCase(hit.against);
        const why = hit.why.slice(0, 2).join(", ");
        reasons.push({ code: "confusable", text: `${capital(other)} and ${show(picked)} are easy to mix up${why ? `: ${why}` : ""}.` });
      }
    }
    if (classesDiffer(iDrug, pDrug)) {
      reasons.push({ code: "class", text: `The order is for ${classPhrase(iDrug.epc[0])}. This is ${classPhrase(pDrug!.epc[0])}.` });
    }
  }
  const highAlert = catalog.isHighAlert(picked);
  if (highAlert) reasons.push({ code: "high_alert", text: `High alert: ${lowerFirst(highAlert.label)}. ${highAlert.danger}` });

  return {
    kind: "stop",
    hard: Boolean(highAlert),
    drug: picked,
    intended: best ? { drug: best.drug, order: best.order, brand: best.brand ?? best.order.brand ?? null } : null,
    highAlert,
    reasons,
    indications: highAlert ? indicationsFor(highAlert.id) : [],
  };
}

/** The "why" line under the intent suggestion. */
export function explainIntent(intent: Intent | null, catalog: Catalog): string | null {
  if (!intent?.best) return null;
  return intentWhy(intent.best, intent.typed, catalog);
}

/** For today's cabinet: was the pulled drug on the patient's active orders? */
export function isOnActiveOrders(drugName: string, patient: PatientRecord | null, catalog: Catalog): boolean {
  const name = catalog.get(drugName)?.name ?? drugName;
  const o = orderFor(patient, name);
  const s = o ? orderState(o) : null;
  return s === "verified" || s === "pending";
}
