// The synthetic patients, read from the FHIR bundles in data/fhir/.

import { catalog, parseBundle, type PatientRecord } from "../core/guard";

const files = import.meta.glob("../../data/fhir/pt-*.json", { eager: true, import: "default" }) as Record<string, unknown>;

export const patients: PatientRecord[] = Object.keys(files)
  .sort()
  .map((path) => {
    const r = parseBundle(files[path], catalog);
    if (!r.ok) throw new Error(`${path}: ${r.errors.join(" ")}`);
    return r.patient;
  });
