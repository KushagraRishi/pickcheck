// The audit log. Every search, pick, stop, override and scan becomes one entry
// shaped like an HL7 FHIR R4 AuditEvent, so a hospital system could store it
// as is. The log can be exported as a FHIR Bundle (JSON) or as CSV.
// https://hl7.org/fhir/R4/auditevent.html

export type AuditKind =
  | "patient-opened"
  | "search"
  | "profile-pull"
  | "pull"
  | "pull-not-checked"
  | "pull-no-check"
  | "stop"
  | "hard-stop"
  | "hard-stop-step"
  | "hard-stop-cancelled"
  | "override"
  | "hard-stop-override"
  | "took-intended"
  | "scan-match"
  | "scan-mismatch"
  | "scan-unreadable"
  | "dose-flag";

/** FHIR outcome codes: 0 success, 4 minor failure, 8 serious failure. */
export type AuditOutcome = "0" | "4" | "8";

export interface AuditInput {
  kind: AuditKind;
  /** One plain sentence. */
  text: string;
  outcome?: AuditOutcome;
  patientId?: string | null;
  orderId?: string | null;
  /** Generic name of the drug this entry is about. */
  drug?: string | null;
  /** Letters typed into the search. */
  typed?: string;
  /** Cabinet mode and which system was on. */
  mode?: string;
  /** Initials of a second person. */
  witness?: string | null;
  /** Stated reason or indication. */
  reason?: string | null;
  /** Anything else worth keeping, as short name and value pairs. */
  detail?: Record<string, string | number | boolean | null | undefined>;
}

export interface AuditEvent {
  resourceType: "AuditEvent";
  id: string;
  type: { system: string; code: string; display: string };
  subtype: { system: string; code: string; display: string }[];
  action: "E" | "R";
  recorded: string;
  outcome: AuditOutcome;
  outcomeDesc: string;
  purposeOfEvent?: { text: string }[];
  agent: { type?: { text: string }; who: { display: string }; requestor: boolean }[];
  source: { observer: { display: string } };
  entity: {
    what?: { reference: string };
    type?: { system: string; code: string; display: string };
    name?: string;
    description?: string;
    detail?: { type: string; valueString: string }[];
  }[];
}

const SUBTYPE_SYSTEM = "https://pickcheck.example/fhir/CodeSystem/audit-kind";
const DISPLAY: Record<AuditKind, string> = {
  "patient-opened": "Patient opened",
  search: "Search",
  "profile-pull": "Pull from profile",
  pull: "Pull in override, order matched",
  "pull-not-checked": "Pull in override, order not yet checked by pharmacy",
  "pull-no-check": "Pull in override with no check (today's cabinet)",
  stop: "Stop",
  "hard-stop": "Hard stop",
  "hard-stop-step": "Hard stop step",
  "hard-stop-cancelled": "Hard stop closed, drawer stayed shut",
  override: "Override of a stop",
  "hard-stop-override": "Override of a hard stop",
  "took-intended": "Took the ordered drug instead",
  "scan-match": "Scan matched the order",
  "scan-mismatch": "Scan did not match",
  "scan-unreadable": "Scan could not be read",
  "dose-flag": "Dose flag",
};
// Searches read data; everything else is an action at the cabinet.
const READS = new Set<AuditKind>(["search", "patient-opened"]);
const DEFAULT_OUTCOME: Partial<Record<AuditKind, AuditOutcome>> = {
  stop: "4",
  "hard-stop": "4",
  "hard-stop-cancelled": "4",
  "scan-mismatch": "4",
  "scan-unreadable": "4",
  "dose-flag": "4",
  override: "4",
  "hard-stop-override": "8",
  "pull-no-check": "4",
};

export interface AuditLog {
  record(input: AuditInput): AuditEvent;
  events: AuditEvent[];
  clear(): void;
  /** A FHIR Bundle of AuditEvent resources, as JSON text. */
  toJson(): string;
  /** One row per entry. */
  toCsv(): string;
}

export interface AuditOptions {
  now?: () => Date;
  /** Who is at the cabinet. */
  user?: string;
  /** Name of the device or app writing the log. */
  observer?: string;
}

export function createAuditLog(options: AuditOptions = {}): AuditLog {
  const now = options.now ?? (() => new Date());
  const user = options.user ?? "Nurse (demo user)";
  const observer = options.observer ?? "PickCheck demo cabinet";
  const events: AuditEvent[] = [];
  let seq = 0;

  function record(input: AuditInput): AuditEvent {
    seq++;
    const entity: AuditEvent["entity"] = [];
    if (input.patientId) {
      entity.push({
        what: { reference: `Patient/${input.patientId}` },
        type: { system: "http://terminology.hl7.org/CodeSystem/audit-entity-type", code: "1", display: "Person" },
      });
    }
    if (input.orderId) entity.push({ what: { reference: `MedicationRequest/${input.orderId}` }, description: "Order" });
    const detail: { type: string; valueString: string }[] = [];
    if (input.typed !== undefined) detail.push({ type: "typed", valueString: input.typed });
    if (input.mode) detail.push({ type: "mode", valueString: input.mode });
    for (const [k, v] of Object.entries(input.detail ?? {})) if (v !== undefined && v !== null) detail.push({ type: k, valueString: String(v) });
    if (input.drug || detail.length) {
      entity.push({ ...(input.drug ? { name: input.drug, description: "Medication" } : { description: "Search" }), ...(detail.length ? { detail } : {}) });
    }
    const agent: AuditEvent["agent"] = [{ who: { display: user }, requestor: true }];
    if (input.witness) agent.push({ type: { text: "Second person" }, who: { display: input.witness }, requestor: false });
    const event: AuditEvent = {
      resourceType: "AuditEvent",
      id: `pickcheck-${String(seq).padStart(4, "0")}`,
      type: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "110100", display: "Application Activity" },
      subtype: [{ system: SUBTYPE_SYSTEM, code: input.kind, display: DISPLAY[input.kind] }],
      action: READS.has(input.kind) ? "R" : "E",
      recorded: now().toISOString(),
      outcome: input.outcome ?? DEFAULT_OUTCOME[input.kind] ?? "0",
      outcomeDesc: input.text,
      ...(input.reason ? { purposeOfEvent: [{ text: input.reason }] } : {}),
      agent,
      source: { observer: { display: observer } },
      entity,
    };
    events.push(event);
    return event;
  }

  function toJson(): string {
    return JSON.stringify(
      { resourceType: "Bundle", type: "collection", timestamp: now().toISOString(), entry: events.map((e) => ({ resource: e })) },
      null,
      2,
    );
  }

  function toCsv(): string {
    const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const head = ["id", "recorded", "kind", "outcome", "patient", "order", "drug", "typed", "mode", "reason", "second_person", "text"];
    const rows = events.map((e) => {
      const patient = e.entity.find((x) => x.what?.reference.startsWith("Patient/"))?.what?.reference ?? "";
      const order = e.entity.find((x) => x.what?.reference.startsWith("MedicationRequest/"))?.what?.reference ?? "";
      const med = e.entity.find((x) => x.detail || x.name);
      const get = (t: string) => med?.detail?.find((d) => d.type === t)?.valueString ?? "";
      return [
        e.id,
        e.recorded,
        e.subtype[0].code,
        e.outcome,
        patient,
        order,
        med?.name ?? "",
        get("typed"),
        get("mode"),
        e.purposeOfEvent?.[0]?.text ?? "",
        e.agent.find((a) => !a.requestor)?.who.display ?? "",
        e.outcomeDesc,
      ].map(cell).join(",");
    });
    return [head.join(","), ...rows].join("\n") + "\n";
  }

  return {
    record,
    events,
    clear() {
      events.length = 0;
    },
    toJson,
    toCsv,
  };
}
