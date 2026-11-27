// The Vanderbilt scenario, end to end, on the synthetic patient that mirrors it.
// Facts of the real case used here are in ../research/sources.md: Versed
// (midazolam) was ordered before a scan; "VE" was typed in override; the
// cabinet showed generic names only; vecuronium, a paralytic, was pulled.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  catalog,
  checkScan,
  createAuditLog,
  createPackageIndex,
  drawerOpen,
  evaluatePick,
  isOnActiveOrders,
  overrideSearch,
  profileSearch,
  run,
  startHardStop,
  transition,
} from "../src/core/guard";
import { scanPatient } from "./helpers";

const ROOT = join(__dirname, "..");
const index = createPackageIndex(JSON.parse(readFileSync(join(ROOT, "data", "packages.json"), "utf8")));
const sheet = JSON.parse(readFileSync(join(ROOT, "data", "test-barcodes.json"), "utf8")).items as { id: string; text: string }[];
const barcode = (id: string) => sheet.find((i) => i.id === id)!.text;
const now = new Date("2026-11-26T12:00:00Z");

describe("today's cabinet", () => {
  const p = scanPatient();

  it("step 1, Profile: the nurse looks for Versed and finds nothing", () => {
    for (const typed of ["ve", "versed"]) expect(profileSearch(typed, p, "today", catalog).rows).toEqual([]);
  });

  it("step 2, Override: 've' lists vecuronium first and never shows midazolam", () => {
    const rows = overrideSearch("ve", p, "today", catalog).rows.map((r) => r.name);
    expect(rows[0]).toBe("vecuronium");
    expect(rows).not.toContain("midazolam");
  });

  it("step 3: nothing checks the pick. Vecuronium is not on the orders, and the drawer opens anyway", () => {
    // Today's cabinet has no check function at all: the only fact to state is that the drug was not ordered.
    expect(isOnActiveOrders("vecuronium", p, catalog)).toBe(false);
    expect(overrideSearch("ve", p, "today", catalog).rows[0].risk).toBeNull();
  });
});

describe("with PickCheck", () => {
  const p = scanPatient();

  it("step 1, Profile: it says the order exists but is waiting for a pharmacist", () => {
    expect(profileSearch("versed", p, "pickcheck", catalog).hint).toBe("Midazolam (Versed) is on the orders, but a pharmacist has not checked it yet.");
  });

  it("step 2, Override: 'versed' finds midazolam and says it is on the orders", () => {
    const out = overrideSearch("versed", p, "pickcheck", catalog);
    expect(out.rows[0].name).toBe("midazolam");
    expect(out.intent?.message).toBe("Did you mean midazolam (Versed)? It is on this patient's orders, waiting for pharmacist review.");
  });

  it("step 3: 've' ranks midazolam first and vecuronium last, locked", () => {
    const out = overrideSearch("ve", p, "pickcheck", catalog);
    expect(out.rows[0].name).toBe("midazolam");
    const vec = out.rows.findIndex((r) => r.name === "vecuronium");
    expect(out.rows[vec].group).toBe("locked");
    expect(out.rows.slice(0, vec).every((r) => r.name !== "vecuronium")).toBe(true);
    expect(out.rows.filter((r) => r.group !== "locked").length).toBeLessThanOrEqual(vec);
  });

  it("step 4: picking vecuronium anyway is a hard stop, and one tap cannot open the drawer", () => {
    const d = evaluatePick("vecuronium", p, catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "stop", hard: true });
    if (d.kind !== "stop") return;
    const s = startHardStop({ drug: d.drug, highAlertId: d.highAlert!.id, user: "RN" });
    for (const type of ["CONTINUE", "CONFIRM", "BACK"] as const) expect(drawerOpen(transition(s, { type }).state)).toBe(false);
    // The honest answer for this patient is "None of these": she is not intubated. The drawer stays shut.
    const end = run(s, [{ type: "CONTINUE" }, { type: "CHOOSE", id: "none" }]).at(-1)!.state;
    expect(end).toMatchObject({ name: "cancelled", cancelWhy: "no_indication" });
    expect(drawerOpen(end)).toBe(false);
  });

  it("step 5: scanning the vecuronium vial says so in plain words", () => {
    const v = checkScan(barcode("vecuronium-10mg"), { index, catalog, patient: p, expected: "midazolam", now });
    expect(v).toMatchObject({ kind: "mismatch", headline: "This vial is vecuronium, not midazolam." });
  });

  it("step 6: midazolam opens the drawer, and its scan matches with the dose fitting one vial", () => {
    const d = evaluatePick("midazolam", p, catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "open", notChecked: true });
    const v = checkScan(barcode("midazolam-2mg"), { index, catalog, patient: p, expected: "midazolam", now });
    expect(v).toMatchObject({ kind: "match", dose: { kind: "ok", units: 1 } });
  });

  it("the whole run leaves a log that can be exported", () => {
    const audit = createAuditLog({ now: () => now });
    audit.record({ kind: "search", text: 'Typed "ve".', typed: "ve", patientId: p.id });
    const d = evaluatePick("vecuronium", p, catalog, { typed: "ve" });
    if (d.kind === "stop") audit.record({ kind: "hard-stop", text: d.reasons.map((r) => r.text).join(" "), drug: d.drug, patientId: p.id });
    audit.record({ kind: "hard-stop-cancelled", text: "No reason fits.", drug: "vecuronium", patientId: p.id });
    audit.record({ kind: "pull-not-checked", text: "Pulled midazolam.", drug: "midazolam", patientId: p.id });
    audit.record({ kind: "scan-match", text: "Scan matches.", drug: "midazolam", patientId: p.id });
    expect(audit.events.map((e) => e.subtype[0].code)).toEqual(["search", "hard-stop", "hard-stop-cancelled", "pull-not-checked", "scan-match"]);
    expect(audit.toCsv().split("\n")[2]).toContain("High alert: paralytic.");
    expect(JSON.parse(audit.toJson()).entry).toHaveLength(5);
  });
});

describe("facts the product leans on", () => {
  it("neither drug is on the FDA or ISMP look-alike lists, so a name list alone would miss this", () => {
    expect(catalog.areLookalikes("midazolam", "vecuronium")).toBe(false);
    expect(catalog.areLookalikes("versed", "vecuronium")).toBe(false);
  });

  it("both drugs are on the ISMP high-alert list", () => {
    expect(catalog.isHighAlert("vecuronium")?.id).toBe("neuromuscular-blockers");
    expect(catalog.isHighAlert("midazolam")?.id).toBe("moderate-sedation-iv");
  });

  it("the FDA NDC directory no longer lists Versed as a brand, so a search built on it alone would not find it", () => {
    expect(catalog.searchNames("versed")[0]).toMatchObject({ legacy: true });
  });
});
