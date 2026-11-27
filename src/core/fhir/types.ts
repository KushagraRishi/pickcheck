// The parts of HL7 FHIR R4 that PickCheck reads, and what it turns them into.
// Only the fields we use are typed. https://hl7.org/fhir/R4/

export const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
export const SNOMED = "http://snomed.info/sct";
/** Standard FHIR tag for test data: v3-ActReason HTEST. */
export const TEST_TAG = { system: "http://terminology.hl7.org/CodeSystem/v3-ActReason", code: "HTEST", display: "test health data" };
/**
 * FHIR R4 has no standard field for "a pharmacist has checked this order".
 * PickCheck reads it from this extension: valueCode "verified" or "pending".
 * A real install would map it from the hospital's own system.
 */
export const VERIFICATION_EXT = "https://pickcheck.example/fhir/StructureDefinition/pharmacist-verification";

export interface Coding {
  system?: string;
  code?: string;
  display?: string;
}
export interface CodeableConcept {
  coding?: Coding[];
  text?: string;
}
export interface Reference {
  reference?: string;
  display?: string;
}
export interface Quantity {
  value?: number;
  unit?: string;
  code?: string;
  system?: string;
}
export interface Extension {
  url: string;
  valueCode?: string;
  valueBoolean?: boolean;
  valueString?: string;
}
export interface Dosage {
  text?: string;
  asNeededBoolean?: boolean;
  route?: CodeableConcept;
  timing?: { code?: CodeableConcept; repeat?: { frequency?: number; period?: number; periodUnit?: string } };
  doseAndRate?: {
    doseQuantity?: Quantity;
    doseRange?: { low?: Quantity; high?: Quantity };
    rateQuantity?: Quantity;
    rateRatio?: { numerator?: Quantity; denominator?: Quantity };
  }[];
}
export interface Resource {
  resourceType: string;
  id?: string;
  meta?: { tag?: Coding[] };
  [key: string]: unknown;
}
export interface Medication extends Resource {
  resourceType: "Medication";
  code?: CodeableConcept;
}
export interface MedicationRequest extends Resource {
  resourceType: "MedicationRequest";
  status?: string;
  intent?: string;
  medicationCodeableConcept?: CodeableConcept;
  medicationReference?: Reference;
  subject?: Reference;
  encounter?: Reference;
  authoredOn?: string;
  reasonCode?: CodeableConcept[];
  dosageInstruction?: Dosage[];
  extension?: Extension[];
  contained?: Resource[];
}
export interface Patient extends Resource {
  resourceType: "Patient";
  name?: { text?: string; family?: string; given?: string[] }[];
  gender?: string;
  birthDate?: string;
  identifier?: { system?: string; value?: string }[];
}
export interface Encounter extends Resource {
  resourceType: "Encounter";
  status?: string;
  class?: Coding;
  subject?: Reference;
  period?: { start?: string; end?: string };
  location?: { location?: Reference }[];
  reasonCode?: CodeableConcept[];
}
export interface Bundle extends Resource {
  resourceType: "Bundle";
  type?: string;
  entry?: { fullUrl?: string; resource?: Resource }[];
}

// ---- What the parser returns ----

export type OrderStatus = "active" | "on-hold" | "stopped" | "completed" | "cancelled" | "draft" | "unknown";

export interface OrderDoseInfo {
  value: number;
  high?: number;
  unit: string;
  perKg?: boolean;
  rate?: boolean;
}

export interface MedOrder {
  /** MedicationRequest id. */
  id: string;
  /** Generic name in the catalog, or null when the drug could not be named. */
  drug: string | null;
  /** The name as written on the order. */
  written: string;
  /** Set when the order was written with a brand name. */
  brand?: string;
  rxnorm?: string;
  /** Where the drug name came from. */
  source: "rxnorm" | "text" | "none";
  status: OrderStatus;
  /** True once a pharmacist has checked the order. */
  verified: boolean;
  dose?: OrderDoseInfo;
  /** Dose and route as a short line: "2 mg IV". */
  doseText: string;
  route?: string;
  prn: boolean;
  reason?: string;
  authoredOn?: string;
  /** Things the parser could not be sure about. */
  warnings: string[];
}

export interface PatientRecord {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  /** Room or unit, from the encounter. */
  location: string | null;
  /** Why the patient is here, from the encounter. */
  visitReason: string | null;
  /** True when the bundle or the patient carries the FHIR test-data tag. */
  synthetic: boolean;
  orders: MedOrder[];
  /** Orders and resources that were skipped, and why. */
  warnings: string[];
}

export type ParseResult = { ok: true; patient: PatientRecord } | { ok: false; errors: string[] };
