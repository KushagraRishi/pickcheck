// Reads one patient's orders from an HL7 FHIR R4 Bundle.
//
// Takes: a Bundle with one Patient, optional Encounter, and MedicationRequest
// resources (with medicationCodeableConcept, or medicationReference to a
// Medication in the bundle or contained in the request).
// Gives: a PatientRecord with every order named against the catalog, or a
// list of plain errors. It never throws on bad input.

import type { Catalog } from "../catalog";
import { parseDose, unitInfo } from "../dose";
import {
  RXNORM,
  TEST_TAG,
  VERIFICATION_EXT,
  type Bundle,
  type CodeableConcept,
  type Dosage,
  type Encounter,
  type Medication,
  type MedicationRequest,
  type MedOrder,
  type OrderDoseInfo,
  type OrderStatus,
  type ParseResult,
  type Patient,
  type PatientRecord,
  type Quantity,
  type Resource,
} from "./types";

const STATUS: Record<string, OrderStatus> = {
  active: "active",
  "on-hold": "on-hold",
  stopped: "stopped",
  completed: "completed",
  cancelled: "cancelled",
  draft: "draft",
  unknown: "unknown",
};

// Routes by SNOMED CT code and by common words.
const ROUTE_CODES: Record<string, string> = {
  "47625008": "IV",
  "26643006": "oral",
  "78421000": "IM",
  "34206005": "subcut",
  "46713006": "nasal",
  "37161004": "rectal",
  "6064005": "topical",
  "37839007": "under the tongue",
  "447694001": "inhaled",
};
const ROUTE_WORDS: [RegExp, string][] = [
  [/\b(iv|intravenous)\b/i, "IV"],
  [/\b(po|oral|by mouth)\b/i, "oral"],
  [/\b(im|intramuscular)\b/i, "IM"],
  [/\b(subq|subcut|sc|sq|subcutaneous)\b/i, "subcut"],
  [/\b(nasal|intranasal)\b/i, "nasal"],
  [/\b(pr|rectal)\b/i, "rectal"],
  [/\b(sl|sublingual)\b/i, "under the tongue"],
  [/\btopical\b/i, "topical"],
  [/\b(inh|inhaled|inhalation)\b/i, "inhaled"],
];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const refId = (ref: string | undefined) => (ref ? ref.split("/").pop() ?? "" : "");

function ageOn(birthDate: string, on: Date): number | null {
  const m = birthDate.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 1;
  const d = m[3] ? Number(m[3]) : 1;
  let age = on.getUTCFullYear() - y;
  if (on.getUTCMonth() + 1 < mo || (on.getUTCMonth() + 1 === mo && on.getUTCDate() < d)) age--;
  return age >= 0 && age < 130 ? age : null;
}

function patientName(p: Patient): string {
  const n = p.name?.[0];
  if (!n) return "Unnamed patient";
  if (n.text) return n.text;
  return [...(n.given ?? []), n.family ?? ""].filter(Boolean).join(" ") || "Unnamed patient";
}

function doseFromQuantity(q: Quantity | undefined): { value: number; unit: string } | null {
  if (!q || typeof q.value !== "number" || !(q.value > 0)) return null;
  const unit = (q.unit ?? q.code ?? "").trim();
  if (!unit) return null;
  return { value: q.value, unit };
}

function readDose(d: Dosage | undefined, warnings: string[]): OrderDoseInfo | undefined {
  if (!d) return undefined;
  const dr = d.doseAndRate?.[0];
  if (dr) {
    const isRate = Boolean(dr.rateQuantity || dr.rateRatio);
    const q = doseFromQuantity(dr.doseQuantity);
    const low = doseFromQuantity(dr.doseRange?.low);
    const high = doseFromQuantity(dr.doseRange?.high);
    const base = q ?? low ?? high;
    if (base) {
      // Units like "mg/kg" and "mcg/min" carry the per-kg or rate part.
      const parsed = parseDose(`${base.value} ${base.unit}`);
      if (parsed.ok) {
        const dose: OrderDoseInfo = { ...parsed.dose };
        if (!q && low && high && high.value > low.value) {
          const same = unitInfo(low.unit)?.label === unitInfo(high.unit)?.label;
          if (same) dose.high = high.value;
          else warnings.push("The dose range mixes units. Only the low end was read.");
        }
        if (isRate) dose.rate = true;
        return dose;
      }
      warnings.push(`Dose unit "${base.unit}" is not one we know.`);
      return undefined;
    }
    if (isRate) {
      const r = doseFromQuantity(dr.rateQuantity) ?? doseFromQuantity(dr.rateRatio?.numerator);
      const parsed = r ? parseDose(`${r.value} ${r.unit.split("/")[0]}`) : null;
      if (parsed?.ok) return { ...parsed.dose, rate: true };
    }
  }
  // No structured dose: try the free text, "2 mg IV once".
  if (d.text) {
    const m = d.text.match(/(\d[\d.,]*(?:\s*(?:-|to)\s*\d[\d.,]*)?\s*[a-zA-Zµμ]+(?:\s*\/\s*[a-zA-Z0-9.]+)*)/);
    if (m) {
      const parsed = parseDose(m[1]);
      if (parsed.ok) return parsed.dose;
    }
  }
  return undefined;
}

function readRoute(d: Dosage | undefined): string | undefined {
  if (!d) return undefined;
  for (const c of d.route?.coding ?? []) if (c.code && ROUTE_CODES[c.code]) return ROUTE_CODES[c.code];
  const text = [d.route?.text, ...(d.route?.coding ?? []).map((c) => c.display), d.text].filter(Boolean).join(" ");
  for (const [re, name] of ROUTE_WORDS) if (re.test(text)) return name;
  return undefined;
}

function doseLine(dose: OrderDoseInfo | undefined, route: string | undefined, d: Dosage | undefined): string {
  if (!dose) return d?.text?.trim() || (route ?? "");
  const tail = route ? ` ${route}` : "";
  // A rate keeps the unit as the prescriber wrote it: "20 mcg/kg/min".
  const rq = d?.doseAndRate?.[0]?.rateQuantity;
  if (dose.rate && rq?.value !== undefined && rq.unit) return `${rq.value} ${rq.unit}${tail}`;
  const amount = dose.high ? `${dose.value} to ${dose.high}` : String(dose.value);
  const info = unitInfo(dose.unit);
  let unit = info?.label ?? dose.unit;
  if (info?.dim === "count" && dose.value === 1 && !dose.high) unit = unit.replace(/s$/, "");
  return `${amount} ${unit}${dose.perKg ? "/kg" : ""}${tail}`;
}

export interface ParseOptions {
  /** Clock for ages. Tests pass a fixed one. */
  now?: () => Date;
}

/** Parses JSON text or an already-parsed object into one patient's orders. */
export function parseBundle(input: unknown, catalog: Catalog, options: ParseOptions = {}): ParseResult {
  const now = options.now ?? (() => new Date());
  let json: unknown = input;
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) return { ok: false, errors: ["Nothing to read. Paste a FHIR Bundle as JSON."] };
    try {
      json = JSON.parse(text);
    } catch (e) {
      const detail = e instanceof Error ? e.message : "";
      return { ok: false, errors: [`This is not valid JSON. ${detail}`.trim()] };
    }
  }
  if (!isObject(json)) return { ok: false, errors: ["Expected a FHIR Bundle (a JSON object)."] };
  const type = json.resourceType;
  if (typeof type !== "string") return { ok: false, errors: ['This JSON has no "resourceType". Expected a FHIR Bundle.'] };
  if (type === "OperationOutcome") {
    const issues = Array.isArray(json.issue) ? (json.issue as Record<string, unknown>[]) : [];
    const said = issues.map((i) => i.diagnostics ?? (isObject(i.details) ? i.details.text : undefined)).filter((s) => typeof s === "string");
    return { ok: false, errors: [`The server answered with an error${said.length ? `: ${said.join(" ")}` : "."}`] };
  }
  if (type !== "Bundle") return { ok: false, errors: [`Expected a FHIR Bundle. This is a ${type}.`] };
  const bundle = json as unknown as Bundle;
  if (!Array.isArray(bundle.entry) || bundle.entry.length === 0) return { ok: false, errors: ["The Bundle has no entries."] };

  const resources: Resource[] = [];
  const byRef = new Map<string, Resource>();
  for (const e of bundle.entry) {
    const r = e?.resource;
    if (!isObject(r) || typeof r.resourceType !== "string") continue;
    resources.push(r as Resource);
    if (r.id) byRef.set(`${r.resourceType}/${r.id}`, r as Resource);
    if (e.fullUrl) byRef.set(e.fullUrl, r as Resource);
  }
  const patients = resources.filter((r): r is Patient => r.resourceType === "Patient");
  if (patients.length === 0) return { ok: false, errors: ["The Bundle has no Patient."] };
  if (patients.length > 1) return { ok: false, errors: [`The Bundle has ${patients.length} patients. Load one patient at a time.`] };
  const p = patients[0];
  const patientId = p.id ?? "patient";
  const warnings: string[] = [];

  const encounter = resources.find((r): r is Encounter => r.resourceType === "Encounter" && (!isObject(r.subject) || refId((r as Encounter).subject?.reference) === patientId || !(r as Encounter).subject?.reference));
  const asOf = encounter?.period?.start ? new Date(encounter.period.start) : now();
  const hasTestTag = (r: Resource) => (r.meta?.tag ?? []).some((t) => t.system === TEST_TAG.system && t.code === TEST_TAG.code);

  const orders: MedOrder[] = [];
  const seen = new Set<string>();
  let n = 0;
  for (const r of resources) {
    if (r.resourceType !== "MedicationRequest") continue;
    n++;
    const mr = r as MedicationRequest;
    const id = mr.id ?? `order-${n}`;
    if (seen.has(id)) {
      warnings.push(`Order ${id} appears twice. The second copy was skipped.`);
      continue;
    }
    seen.add(id);
    const subject = mr.subject?.reference;
    if (subject && refId(subject) !== patientId && byRef.get(subject) !== p) {
      warnings.push(`Order ${id} is for another patient. It was skipped.`);
      continue;
    }
    const rawStatus = typeof mr.status === "string" ? mr.status : "";
    if (rawStatus === "entered-in-error") {
      warnings.push(`Order ${id} was entered in error. It was skipped.`);
      continue;
    }
    const ow: string[] = [];
    let status = STATUS[rawStatus];
    if (!status) {
      status = "unknown";
      ow.push(rawStatus ? `Unknown order status "${rawStatus}".` : "The order has no status.");
    }

    // Which drug? A coded concept on the request, or a Medication it points to.
    let concept: CodeableConcept | undefined = mr.medicationCodeableConcept;
    if (!concept && mr.medicationReference) {
      const ref = mr.medicationReference.reference ?? "";
      let med: Resource | undefined;
      if (ref.startsWith("#")) med = (mr.contained ?? []).find((c) => c.id === ref.slice(1));
      else med = byRef.get(ref) ?? byRef.get(`Medication/${refId(ref)}`);
      if (med && med.resourceType === "Medication") concept = (med as Medication).code;
      else if (mr.medicationReference.display) concept = { text: mr.medicationReference.display };
      else ow.push(`The order points to ${ref || "a medication"} that is not in the Bundle.`);
    }

    let drug: string | null = null;
    let source: MedOrder["source"] = "none";
    let brand: string | undefined;
    let rxnorm: string | undefined;
    let written = "";
    if (concept) {
      const rx = (concept.coding ?? []).find((c) => c.system === RXNORM && c.code);
      rxnorm = rx?.code;
      written = (concept.text ?? rx?.display ?? concept.coding?.find((c) => c.display)?.display ?? "").trim();
      const byCode = rxnorm ? catalog.fromRxnorm(rxnorm) : undefined;
      // Free text: the order text first, then any coding's display.
      const texts = [concept.text, ...(concept.coding ?? []).map((c) => c.display)].filter((t): t is string => Boolean(t));
      let byText = null as ReturnType<Catalog["resolveText"]>;
      for (const t of texts) {
        byText = catalog.resolveText(t);
        if (byText) break;
      }
      if (byCode && byText && byCode.name !== byText.drug.name) {
        ow.push(`The code says ${byCode.name} but the text says ${byText.drug.name}. The order was not matched to a drug.`);
      } else if (byCode) {
        drug = byCode.name;
        source = "rxnorm";
        if (byText?.via === "brand") brand = byText.brand;
      } else if (byText) {
        drug = byText.drug.name;
        source = "text";
        if (byText.via === "brand") brand = byText.brand;
        if (rxnorm) ow.push(`RxNorm code ${rxnorm} is not in our list. The drug was read from the text.`);
      } else if (written || rxnorm) {
        ow.push(`Could not match "${written || rxnorm}" to a drug we know.`);
      }
      if (!written) written = drug ?? (rxnorm ? `RxNorm ${rxnorm}` : "");
    } else if (!mr.medicationReference) {
      ow.push("The order names no medication.");
    }
    if (!written) written = "Unnamed medication";

    // With no dosage block, the prescriber's own text may still say the dose: "Methergine 0.2 mg IM once".
    const dosage: Dosage | undefined = mr.dosageInstruction?.[0] ?? (concept?.text && /\d/.test(concept.text) ? { text: concept.text.replace(/^[^\d]*/, "") } : undefined);
    const dose = readDose(dosage, ow);
    const route = readRoute(dosage);
    const ext = (mr.extension ?? []).find((x) => x.url === VERIFICATION_EXT);
    let verified = false;
    if (ext) {
      if (ext.valueCode === "verified" || ext.valueBoolean === true) verified = true;
      else if (ext.valueCode !== "pending" && ext.valueBoolean !== false) ow.push(`Unknown pharmacist check value "${ext.valueCode ?? ""}". Treated as not checked.`);
    }
    const reason = mr.reasonCode?.[0]?.text ?? mr.reasonCode?.[0]?.coding?.[0]?.display;

    orders.push({
      id,
      drug,
      written,
      ...(brand ? { brand } : {}),
      ...(rxnorm ? { rxnorm } : {}),
      source,
      status,
      verified,
      ...(dose ? { dose } : {}),
      doseText: doseLine(dose, route, mr.dosageInstruction?.[0] ?? dosage),
      ...(route ? { route } : {}),
      prn: dosage?.asNeededBoolean === true,
      ...(reason ? { reason } : {}),
      ...(mr.authoredOn ? { authoredOn: mr.authoredOn } : {}),
      warnings: ow,
    });
  }

  const record: PatientRecord = {
    id: patientId,
    name: patientName(p),
    age: p.birthDate ? ageOn(p.birthDate, asOf) : null,
    sex: p.gender ?? null,
    location: encounter?.location?.[0]?.location?.display ?? null,
    visitReason: encounter?.reasonCode?.[0]?.text ?? null,
    synthetic: hasTestTag(bundle) || hasTestTag(p),
    orders,
    warnings,
  };
  if (n === 0) record.warnings.push("The Bundle has no medication orders.");
  return { ok: true, patient: record };
}
