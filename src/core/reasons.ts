// Small helpers for reason sentences shared by the pick check and the scan check.

import { classPhrase } from "./pickcheck";
import type { Drug } from "./types";

/** "The order is for a benzodiazepine. This is a neuromuscular blocker." or null when the classes do not differ. */
export function classesText(ordered: Drug | undefined, picked: Drug | undefined): string | null {
  const A = ordered?.epc ?? [];
  const B = picked?.epc ?? [];
  if (A.length === 0 || B.length === 0 || A.some((c) => B.includes(c))) return null;
  return `The order is for ${classPhrase(A[0])}. This is ${classPhrase(B[0])}.`;
}
