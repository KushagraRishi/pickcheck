// Writes the synthetic patients in data/fhir/ as HL7 FHIR R4 Bundles.
// Every patient here is made up. Nothing comes from a real person.
// Each Bundle and each Patient carries the FHIR test-data tag (HTEST).
//
// RxNorm ingredient codes come from data/rxnorm.json (built from RxNav).
// The few product-level codes (SCD) below were looked up in RxNav on
// 2026-11-26 and are written with the RxNav name as their display.
//
// Run: node scripts/build-fhir.mjs   (npm run data:fhir)

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "fhir");
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const SNOMED = "http://snomed.info/sct";
const TEST_TAG = { system: "http://terminology.hl7.org/CodeSystem/v3-ActReason", code: "HTEST", display: "test health data" };
const VERIFICATION_EXT = "https://pickcheck.example/fhir/StructureDefinition/pharmacist-verification";

const codes = JSON.parse(readFileSync(join(ROOT, "data", "rxnorm.json"), "utf8")).codes;
const rxcuiOf = new Map(Object.entries(codes).map(([code, name]) => [name, code]));
const ingredient = (name) => {
  const code = rxcuiOf.get(name);
  if (!code) throw new Error(`No RxNorm code for ${name} in data/rxnorm.json`);
  return { system: RXNORM, code, display: name };
};

const ROUTES = {
  IV: { code: "47625008", display: "Intravenous route" },
  oral: { code: "26643006", display: "Oral route" },
  IM: { code: "78421000", display: "Intramuscular route" },
  subcut: { code: "34206005", display: "Subcutaneous route" },
  rectal: { code: "37161004", display: "Rectal route" },
};

// med: how the drug is written on the order.
//   { rx: "midazolam" }                     RxNorm ingredient code
//   { rx: "midazolam", text: "Versed ..." } code plus the prescriber's own text
//   { scd: ["1740467", "2 ML ondansetron 2 MG/ML Injection"] }  product-level RxNorm code
//   { text: "Percocet" }                    free text only
//   { contained: {...med} } / { bundled: {...med} }  a Medication resource the order points to
const PATIENTS = [
  {
    id: "pt-01-scan",
    name: ["Ana", "Test"], gender: "female", birth: "1951-03-14", room: "Room 12", why: "Head injury. Scan today.",
    orders: [
      { med: { rx: "midazolam", text: "Versed 2 mg IV once before the scan" }, dose: [2, "mg"], route: "IV", when: "once", reason: "Anxiety before a scan", verified: false },
      { med: { rx: "acetaminophen" }, dose: [650, "mg"], route: "oral", when: "every 6 hours as needed", prn: true, reason: "Pain", verified: true },
      { med: { rx: "levetiracetam" }, dose: [500, "mg"], route: "IV", when: "every 12 hours", reason: "Seizure prevention", verified: true },
      { med: { scd: ["1740467", "2 ML ondansetron 2 MG/ML Injection"] }, dose: [4, "mg"], route: "IV", when: "every 8 hours as needed", prn: true, reason: "Nausea", verified: true },
      { med: { rx: "pantoprazole" }, dose: [40, "mg"], route: "oral", when: "daily", verified: true },
    ],
  },
  {
    id: "pt-02-hip",
    name: ["Ben", "Test"], gender: "male", birth: "1958-07-02", room: "Room 4", why: "Hip replacement, day 1.",
    orders: [
      { med: { scd: ["1433251", "0.5 ML hydromorphone hydrochloride 1 MG/ML Prefilled Syringe"] }, dose: [0.5, "mg"], route: "IV", when: "every 3 hours as needed", prn: true, reason: "Severe pain", verified: true },
      { med: { rx: "enoxaparin" }, dose: [40, "mg"], route: "subcut", when: "daily", reason: "Clot prevention", verified: true },
      { med: { rx: "cefazolin" }, dose: [2, "g"], route: "IV", when: "every 8 hours", verified: true },
      { med: { text: "Percocet" }, doseText: "1 tablet by mouth every 6 hours as needed", prn: true, reason: "Pain", verified: true },
      { med: { rx: "hydroxyzine" }, dose: [25, "mg"], route: "oral", when: "every 6 hours as needed", prn: true, reason: "Itching", verified: false },
      { med: { rx: "ketorolac" }, dose: [15, "mg"], route: "IV", when: "every 6 hours", status: "stopped", verified: true },
    ],
  },
  {
    id: "pt-03-heart",
    name: ["Cora", "Test"], gender: "female", birth: "1945-11-20", room: "Room 7", why: "Heart failure.",
    orders: [
      { med: { rx: "furosemide" }, dose: [40, "mg"], route: "IV", when: "twice a day", verified: true },
      { med: { rx: "metoprolol", text: "metoprolol tartrate 25 mg tablet" }, dose: [25, "mg"], route: "oral", when: "twice a day", verified: true },
      { med: { rx: "potassium chloride" }, dose: [20, "mEq"], route: "oral", when: "daily", verified: true },
      { med: { rx: "heparin" }, dose: [5000, "units"], route: "subcut", when: "every 8 hours", reason: "Clot prevention", verified: true },
      { med: { rx: "digoxin" }, dose: [0.125, "mg"], route: "oral", when: "daily", verified: true },
      { med: { rx: "warfarin" }, dose: [5, "mg"], route: "oral", when: "daily", status: "on-hold", verified: true },
      { med: { rx: "hydralazine" }, dose: [10, "mg"], route: "IV", when: "every 6 hours as needed", prn: true, reason: "High blood pressure", verified: false },
    ],
  },
  {
    id: "pt-04-icu",
    name: ["Dev", "Test"], gender: "male", birth: "1972-01-09", room: "ICU 2", why: "Pneumonia. On a ventilator.",
    orders: [
      { med: { rx: "propofol" }, rate: [20, "mcg/kg/min"], route: "IV", when: "continuous", reason: "Sedation on the ventilator", verified: true },
      { med: { rx: "fentanyl" }, dose: [50, "mcg"], route: "IV", when: "every hour as needed", prn: true, reason: "Pain", verified: true },
      { med: { rx: "rocuronium" }, dose: [50, "mg"], route: "IV", when: "once", reason: "Intubation", verified: true },
      { med: { rx: "norepinephrine" }, rate: [5, "mcg/min"], route: "IV", when: "continuous", reason: "Low blood pressure", verified: true },
      { med: { rx: "piperacillin and tazobactam", text: "piperacillin / tazobactam (Zosyn)" }, dose: [4.5, "g"], route: "IV", when: "every 6 hours", verified: true },
      { med: { rx: "dexmedetomidine" }, rate: [0.4, "mcg/kg/h"], route: "IV", when: "continuous", reason: "Sedation", verified: false },
    ],
  },
  {
    id: "pt-05-sugar",
    name: ["Elle", "Test"], gender: "female", birth: "1979-05-27", room: "Room 9", why: "High blood sugar.",
    orders: [
      { med: { rx: "insulin lispro" }, dose: [6, "units"], route: "subcut", when: "with meals", verified: true },
      { med: { contained: { rx: "insulin glargine", text: "Lantus" } }, dose: [20, "units"], route: "subcut", when: "at bedtime", verified: true },
      { med: { rx: "lisinopril" }, dose: [10, "mg"], route: "oral", when: "daily", verified: true },
      { med: { rx: "metformin" }, dose: [500, "mg"], route: "oral", when: "twice a day", status: "on-hold", verified: true },
      { med: { rx: "glipizide" }, dose: [5, "mg"], route: "oral", when: "daily", status: "stopped", verified: true },
      { med: { rx: "glucagon" }, dose: [1, "mg"], route: "IM", when: "once as needed", prn: true, reason: "Very low blood sugar", verified: false },
    ],
  },
  {
    id: "pt-06-child",
    name: ["Finn", "Test"], gender: "male", birth: "2017-08-16", room: "Peds 3", why: "Seizure.",
    orders: [
      { med: { rx: "levetiracetam" }, dose: [250, "mg"], route: "oral", when: "twice a day", verified: true },
      { med: { scd: ["1665188", "1 ML lorazepam 2 MG/ML Injection"] }, dose: [1, "mg"], route: "IV", when: "once as needed", prn: true, reason: "Seizure longer than 5 minutes", verified: false },
      { med: { rx: "acetaminophen" }, dose: [15, "mg/kg"], route: "oral", when: "every 6 hours as needed", prn: true, reason: "Fever", verified: true },
      { med: { rx: "diazepam" }, dose: [5, "mg"], route: "rectal", when: "once as needed", prn: true, reason: "Seizure", verified: true },
      { med: { text: "Magic mouthwash" }, doseText: "5 mL swish and spit", verified: true },
      { med: { rx: "morphine" }, dose: [2, "mg"], route: "IV", when: "once", status: "entered-in-error", verified: false },
    ],
  },
  {
    id: "pt-07-chemo",
    name: ["Gia", "Test"], gender: "female", birth: "1964-02-11", room: "Room 15", why: "Side effects of chemotherapy.",
    orders: [
      { med: { rx: "ondansetron" }, dose: [8, "mg"], route: "oral", when: "every 8 hours", reason: "Nausea", verified: true },
      { med: { rx: "dexamethasone" }, dose: [4, "mg"], route: "IV", when: "daily", verified: true },
      { med: { rx: "morphine" }, range: [1, 2, "mg"], route: "IV", when: "every 2 hours as needed", prn: true, reason: "Pain", verified: true },
      { med: { rx: "lorazepam" }, dose: [0.5, "mg"], route: "oral", when: "every 8 hours as needed", prn: true, reason: "Anxiety", verified: true },
      { med: { rx: "prednisone" }, dose: [20, "mg"], route: "oral", when: "daily", verified: false },
      { med: { rx: "methotrexate" }, dose: [15, "mg"], route: "oral", when: "once a week", status: "on-hold", verified: true },
    ],
  },
  {
    id: "pt-08-birth",
    name: ["Hana", "Test"], gender: "female", birth: "1997-09-30", room: "Labor and delivery 1", why: "After delivery.",
    orders: [
      { med: { rx: "oxytocin" }, dose: [10, "units"], route: "IM", when: "once", reason: "Bleeding after delivery", verified: true },
      { med: { rx: "ibuprofen" }, dose: [600, "mg"], route: "oral", when: "every 6 hours", reason: "Pain", verified: true },
      { med: { bundled: { rx: "magnesium sulfate" } }, dose: [4, "g"], route: "IV", when: "once", reason: "High blood pressure in pregnancy", verified: true },
      { med: { text: "Methergine 0.2 mg IM once" }, verified: false, reason: "Bleeding after delivery" },
      { med: { text: "docusate sodium" }, dose: [100, "mg"], route: "oral", when: "twice a day", verified: true },
    ],
  },
];

function concept(m) {
  if (m.scd) return { coding: [{ system: RXNORM, code: m.scd[0], display: m.scd[1] }], text: m.scd[1] };
  if (m.rx) return { coding: [ingredient(m.rx)], text: m.text ?? m.rx };
  return { text: m.text };
}
const quantity = (value, unit) => ({ value, unit, ...(["mg", "g", "mL", "mcg", "meq"].includes(unit) ? { system: "http://unitsofmeasure.org", code: unit === "mcg" ? "ug" : unit } : {}) });

mkdirSync(OUT, { recursive: true });
const index = [];
for (const p of PATIENTS) {
  const patientRef = { reference: `Patient/${p.id}` };
  const encounterId = `${p.id}-enc`;
  const entries = [
    {
      resourceType: "Patient",
      id: p.id,
      meta: { tag: [TEST_TAG] },
      identifier: [{ system: "urn:pickcheck:synthetic-patient", value: p.id }],
      name: [{ use: "official", family: p.name[1], given: [p.name[0]], text: `${p.name[0]} ${p.name[1]}` }],
      gender: p.gender,
      birthDate: p.birth,
    },
    {
      resourceType: "Encounter",
      id: encounterId,
      status: "in-progress",
      class: { system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: "IMP", display: "inpatient encounter" },
      subject: patientRef,
      period: { start: "2026-11-25T08:00:00Z" },
      reasonCode: [{ text: p.why }],
      location: [{ location: { display: p.room } }],
    },
  ];
  const extra = [];
  p.orders.forEach((o, i) => {
    const id = `${p.id}-rx-${String(i + 1).padStart(2, "0")}`;
    const mr = { resourceType: "MedicationRequest", id, status: o.status ?? "active", intent: "order" };
    if (o.med.contained) {
      mr.contained = [{ resourceType: "Medication", id: "med", code: concept(o.med.contained) }];
      mr.medicationReference = { reference: "#med" };
    } else if (o.med.bundled) {
      const medId = `${id}-med`;
      extra.push({ resourceType: "Medication", id: medId, code: concept(o.med.bundled) });
      mr.medicationReference = { reference: `Medication/${medId}` };
    } else mr.medicationCodeableConcept = concept(o.med);
    mr.subject = patientRef;
    mr.encounter = { reference: `Encounter/${encounterId}` };
    mr.authoredOn = `2026-11-26T${String(8 + (i % 8)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}:00Z`;
    if (o.reason) mr.reasonCode = [{ text: o.reason }];
    const dosage = {};
    const amount = o.dose ? `${o.dose[0]} ${o.dose[1]}` : o.range ? `${o.range[0]} to ${o.range[1]} ${o.range[2]}` : o.rate ? `${o.rate[0]} ${o.rate[1]}` : "";
    const text = o.doseText ?? [amount, o.route, o.when].filter(Boolean).join(" ");
    if (text) dosage.text = text;
    if (o.prn) dosage.asNeededBoolean = true;
    if (o.route) dosage.route = { coding: [{ system: SNOMED, ...ROUTES[o.route] }], text: o.route };
    if (o.dose) dosage.doseAndRate = [{ doseQuantity: quantity(o.dose[0], o.dose[1]) }];
    if (o.range) dosage.doseAndRate = [{ doseRange: { low: quantity(o.range[0], o.range[2]), high: quantity(o.range[1], o.range[2]) } }];
    if (o.rate) dosage.doseAndRate = [{ rateQuantity: quantity(o.rate[0], o.rate[1]) }];
    if (Object.keys(dosage).length) mr.dosageInstruction = [dosage];
    mr.extension = [{ url: VERIFICATION_EXT, valueCode: o.verified ? "verified" : "pending" }];
    entries.push(mr);
  });
  const bundle = {
    resourceType: "Bundle",
    id: `${p.id}-bundle`,
    meta: { tag: [TEST_TAG] },
    type: "collection",
    timestamp: "2026-11-26T12:00:00Z",
    entry: [...entries, ...extra].map((resource) => ({ fullUrl: `urn:pickcheck:${resource.resourceType}/${resource.id}`, resource })),
  };
  writeFileSync(join(OUT, `${p.id}.json`), JSON.stringify(bundle, null, 2) + "\n");
  index.push({ id: p.id, file: `${p.id}.json`, name: `${p.name[0]} ${p.name[1]}`, room: p.room, orders: p.orders.length });
}
writeFileSync(
  join(OUT, "index.json"),
  JSON.stringify({ note: "Synthetic patients for the PickCheck demo. All made up. No real patient data.", patients: index }, null, 2) + "\n",
);
console.log(`Wrote ${PATIENTS.length} synthetic FHIR bundles to data/fhir/ (${PATIENTS.reduce((n, p) => n + p.orders.length, 0)} orders)`);
