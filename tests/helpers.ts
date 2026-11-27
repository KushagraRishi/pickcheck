// Shared by the tests: the synthetic patients, and small builders for FHIR resources.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { catalog, parseBundle, type PatientRecord } from "../src/core/guard";
import { RXNORM, VERIFICATION_EXT } from "../src/core/fhir/types";

export const NOW = () => new Date("2026-11-26T12:00:00Z");
const DIR = join(__dirname, "..", "data", "fhir");

export function bundleFiles(): string[] {
  return readdirSync(DIR).filter((f) => /^pt-.*\.json$/.test(f)).sort();
}

export function rawBundle(file: string): any {
  return JSON.parse(readFileSync(join(DIR, file), "utf8"));
}

export function patient(file: string): PatientRecord {
  const r = parseBundle(rawBundle(file), catalog, { now: NOW });
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r.patient;
}

export const scanPatient = () => patient("pt-01-scan.json");

export interface OrderSpec {
  id?: string;
  status?: string;
  /** RxNorm code. */
  code?: string;
  display?: string;
  text?: string;
  verified?: boolean | "missing" | string;
  dose?: { value: number; unit: string };
  route?: string;
  dosageText?: string;
  subject?: string;
  extra?: Record<string, unknown>;
}

export function order(spec: OrderSpec, n = 1): any {
  const coding = spec.code ? [{ system: RXNORM, code: spec.code, ...(spec.display ? { display: spec.display } : {}) }] : undefined;
  const mr: any = {
    resourceType: "MedicationRequest",
    id: spec.id ?? `rx-${n}`,
    status: spec.status ?? "active",
    intent: "order",
    subject: { reference: spec.subject ?? "Patient/p1" },
  };
  if (coding || spec.text !== undefined) mr.medicationCodeableConcept = { ...(coding ? { coding } : {}), ...(spec.text !== undefined ? { text: spec.text } : {}) };
  const dosage: any = {};
  if (spec.dose) dosage.doseAndRate = [{ doseQuantity: spec.dose }];
  if (spec.route) dosage.route = { text: spec.route };
  if (spec.dosageText) dosage.text = spec.dosageText;
  if (Object.keys(dosage).length) mr.dosageInstruction = [dosage];
  if (spec.verified !== "missing") {
    const v = spec.verified ?? true;
    mr.extension = [{ url: VERIFICATION_EXT, valueCode: typeof v === "string" ? v : v ? "verified" : "pending" }];
  }
  return { ...mr, ...(spec.extra ?? {}) };
}

export function bundle(orders: any[], more: any[] = [], patientOver: Record<string, unknown> = {}): any {
  const p = { resourceType: "Patient", id: "p1", name: [{ given: ["Pat"], family: "Example" }], gender: "female", birthDate: "1951-03-14", ...patientOver };
  return { resourceType: "Bundle", type: "collection", entry: [p, ...orders, ...more].map((resource) => ({ resource })) };
}

export function parse(orders: any[], more: any[] = [], patientOver: Record<string, unknown> = {}): PatientRecord {
  const r = parseBundle(bundle(orders, more, patientOver), catalog, { now: NOW });
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r.patient;
}
