// The hard stop: what it takes to open a drawer for a high-alert drug that has
// no matching order. One tap is never enough. The nurse must state why, a
// second person must sign, and every step is logged.
//
// This file is a small state machine with no side effects: transition(state,
// event) returns the next state. The tests walk every state and every event.

import { CONFIG } from "./config";

export interface Indication {
  id: string;
  text: string;
}

/** The last choice on every list. Choosing it closes the hard stop without opening the drawer. */
export const NONE_OF_THESE: Indication = { id: "none", text: "None of these" };

// Reasons a drug in each ISMP high-alert class could be needed with no order
// on the screen. These lists are examples for the demo. They were not written
// or reviewed by clinicians.
const INDICATIONS: Record<string, Indication[]> = {
  "neuromuscular-blockers": [
    { id: "intubation", text: "Patient is intubated or being intubated now" },
    { id: "ventilator", text: "Patient is on a ventilator" },
    { id: "anesthesia", text: "Anesthesia team is at the bedside" },
  ],
  opioids: [
    { id: "severe-pain", text: "Severe pain, prescriber at the bedside" },
    { id: "verbal-order", text: "Verbal order, read back to the prescriber" },
    { id: "code", text: "Code or rapid response" },
  ],
  insulin: [
    { id: "high-sugar", text: "Very high blood sugar, prescriber at the bedside" },
    { id: "verbal-order", text: "Verbal order, read back to the prescriber" },
    { id: "code", text: "Code or rapid response" },
  ],
  default: [
    { id: "emergency", text: "Emergency, prescriber at the bedside" },
    { id: "verbal-order", text: "Verbal order, read back to the prescriber" },
    { id: "code", text: "Code or rapid response" },
  ],
};

/** The indications to offer for a high-alert class, always ending with "None of these". */
export function indicationsFor(highAlertId: string): Indication[] {
  return [...(INDICATIONS[highAlertId] ?? INDICATIONS.default), NONE_OF_THESE];
}

export type HardStopName = "locked" | "indication" | "witness" | "ready" | "open" | "cancelled";
export type CancelWhy = "user" | "no_indication" | "took_intended" | "timeout";

export interface HardStopState {
  name: HardStopName;
  /** Generic name of the drug that was picked. */
  drug: string;
  highAlertId: string;
  /** Initials of the person at the cabinet. */
  user: string;
  indication: Indication | null;
  /** Initials of the second person. */
  witness: string | null;
  cancelWhy: CancelWhy | null;
}

export type HardStopEvent =
  | { type: "CONTINUE" }
  | { type: "CHOOSE"; id: string }
  | { type: "WITNESS"; initials: string }
  | { type: "CONFIRM" }
  | { type: "BACK" }
  | { type: "CANCEL" }
  | { type: "TAKE_INTENDED" }
  | { type: "TIMEOUT" };

export const HARD_STOP_EVENTS: HardStopEvent["type"][] = ["CONTINUE", "CHOOSE", "WITNESS", "CONFIRM", "BACK", "CANCEL", "TAKE_INTENDED", "TIMEOUT"];
export const HARD_STOP_STATES: HardStopName[] = ["locked", "indication", "witness", "ready", "open", "cancelled"];

export interface Transition {
  state: HardStopState;
  /** True when the event moved the machine. */
  changed: boolean;
  /** Why the event was refused, in plain words. */
  error?: string;
}

export function startHardStop(input: { drug: string; highAlertId: string; user: string }): HardStopState {
  return { name: "locked", drug: input.drug, highAlertId: input.highAlertId, user: cleanInitials(input.user), indication: null, witness: null, cancelWhy: null };
}

export function cleanInitials(s: string): string {
  return s.trim().toUpperCase();
}

/** Two or three letters. */
export function validInitials(s: string): boolean {
  return /^[A-Z]{2,3}$/.test(cleanInitials(s));
}

export const isTerminal = (s: HardStopState) => s.name === "open" || s.name === "cancelled";
/** The drawer is open only in the "open" state. */
export const drawerOpen = (s: HardStopState) => s.name === "open";

export function transition(state: HardStopState, event: HardStopEvent): Transition {
  const stay = (error: string): Transition => ({ state, changed: false, error });
  const go = (patch: Partial<HardStopState>): Transition => ({ state: { ...state, ...patch }, changed: true });

  if (isTerminal(state)) return stay(state.name === "open" ? "The drawer is already open." : "This stop is closed. Pick the drug again to start over.");

  // These three end the stop from any step, without opening the drawer.
  if (event.type === "CANCEL") return go({ name: "cancelled", cancelWhy: "user" });
  if (event.type === "TAKE_INTENDED") return go({ name: "cancelled", cancelWhy: "took_intended" });
  if (event.type === "TIMEOUT") return go({ name: "cancelled", cancelWhy: "timeout" });

  switch (state.name) {
    case "locked":
      if (event.type === "CONTINUE") return go({ name: "indication" });
      return stay("First say why this drug is needed.");

    case "indication":
      if (event.type === "CHOOSE") {
        const picked = indicationsFor(state.highAlertId).find((i) => i.id === event.id);
        if (!picked) return stay("Choose a reason from the list.");
        if (picked.id === NONE_OF_THESE.id) return go({ name: "cancelled", cancelWhy: "no_indication", indication: picked });
        return go({ name: "witness", indication: picked });
      }
      if (event.type === "BACK") return go({ name: "locked" });
      return stay("Choose a reason from the list.");

    case "witness":
      if (event.type === "WITNESS") {
        const initials = cleanInitials(event.initials);
        if (!validInitials(initials)) return stay("A second person must type 2 or 3 initials.");
        if (initials === state.user) return stay("The second person must be someone else.");
        return go({ name: "ready", witness: initials });
      }
      if (event.type === "BACK") return go({ name: "indication", indication: null });
      return stay("A second person must sign first.");

    case "ready":
      if (event.type === "CONFIRM") return go({ name: "open" });
      if (event.type === "BACK") return go({ name: "witness", witness: null });
      return stay("Tap Open drawer, or go back.");
  }
  return stay("Not allowed here.");
}

/** Runs a list of events and returns every step. Used by the tests and the audit log. */
export function run(start: HardStopState, events: HardStopEvent[]): Transition[] {
  const out: Transition[] = [];
  let s = start;
  for (const e of events) {
    const t = transition(s, e);
    out.push(t);
    s = t.state;
  }
  return out;
}

/** Seconds an unfinished hard stop stays open before it locks again. */
export const HARD_STOP_TIMEOUT_SECONDS = CONFIG.hardStop.timeoutSeconds;

/** Reasons offered for a soft stop (a drug with no order that is not high alert). */
export const SOFT_REASONS: Indication[] = [
  { id: "order-coming", text: "Prescriber is at the bedside, order is coming" },
  { id: "verbal-order", text: "Verbal order, read back to the prescriber" },
  { id: "pharmacy-called", text: "Pharmacy was called and said to go ahead" },
];
