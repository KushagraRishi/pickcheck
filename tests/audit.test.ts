import { describe, expect, it } from "vitest";
import { createAuditLog } from "../src/core/guard";

function log() {
  let t = Date.parse("2026-11-26T12:00:00Z");
  return createAuditLog({ now: () => new Date((t += 1000)), user: "Nurse A", observer: "Cabinet 7" });
}

describe("audit log", () => {
  it("each entry is shaped like a FHIR AuditEvent", () => {
    const a = log();
    const e = a.record({ kind: "hard-stop", text: "Hard stop on vecuronium.", patientId: "pt-01", drug: "vecuronium", typed: "ve", mode: "override, PickCheck" });
    expect(e).toMatchObject({
      resourceType: "AuditEvent",
      id: "pickcheck-0001",
      action: "E",
      outcome: "4",
      outcomeDesc: "Hard stop on vecuronium.",
      recorded: "2026-11-26T12:00:01.000Z",
      source: { observer: { display: "Cabinet 7" } },
    });
    expect(e.type.code).toBe("110100");
    expect(e.subtype[0]).toMatchObject({ code: "hard-stop", display: "Hard stop" });
    expect(e.agent).toEqual([{ who: { display: "Nurse A" }, requestor: true }]);
    expect(e.entity[0].what?.reference).toBe("Patient/pt-01");
    expect(e.entity[1]).toMatchObject({ name: "vecuronium", detail: [{ type: "typed", valueString: "ve" }, { type: "mode", valueString: "override, PickCheck" }] });
  });

  it("a search is a read; everything else is an action", () => {
    const a = log();
    expect(a.record({ kind: "search", text: "x", typed: "ve" }).action).toBe("R");
    expect(a.record({ kind: "patient-opened", text: "x" }).action).toBe("R");
    expect(a.record({ kind: "pull", text: "x" }).action).toBe("E");
    expect(a.record({ kind: "scan-match", text: "x" }).action).toBe("E");
  });

  it.each([
    ["search", "0"],
    ["pull", "0"],
    ["profile-pull", "0"],
    ["pull-not-checked", "0"],
    ["scan-match", "0"],
    ["took-intended", "0"],
    ["stop", "4"],
    ["hard-stop", "4"],
    ["hard-stop-cancelled", "4"],
    ["scan-mismatch", "4"],
    ["scan-unreadable", "4"],
    ["dose-flag", "4"],
    ["override", "4"],
    ["pull-no-check", "4"],
    ["hard-stop-override", "8"],
  ] as const)("%s has outcome %s unless told otherwise", (kind, outcome) => {
    expect(log().record({ kind, text: "x" }).outcome).toBe(outcome);
  });

  it("the outcome can be set", () => {
    expect(log().record({ kind: "pull-no-check", text: "x", outcome: "8" }).outcome).toBe("8");
  });

  it("an override keeps the stated reason and the second person", () => {
    const e = log().record({ kind: "hard-stop-override", text: "Drawer opened for vecuronium.", drug: "vecuronium", reason: "Patient is on a ventilator", witness: "JB", orderId: "rx-9" });
    expect(e.purposeOfEvent).toEqual([{ text: "Patient is on a ventilator" }]);
    expect(e.agent[1]).toEqual({ type: { text: "Second person" }, who: { display: "JB" }, requestor: false });
    expect(e.entity.some((x) => x.what?.reference === "MedicationRequest/rx-9")).toBe(true);
  });

  it("ids count up, and times come from the clock", () => {
    const a = log();
    const ids = [1, 2, 3].map(() => a.record({ kind: "search", text: "x" }));
    expect(ids.map((e) => e.id)).toEqual(["pickcheck-0001", "pickcheck-0002", "pickcheck-0003"]);
    expect(ids[2].recorded > ids[0].recorded).toBe(true);
    expect(a.events).toHaveLength(3);
  });

  it("leaves out details that are empty", () => {
    const e = log().record({ kind: "scan-match", text: "x", drug: "midazolam", detail: { ndc: "0409-2305-17", lot: undefined, expiry: null, ok: true, count: 0 } });
    expect(e.entity[0].detail).toEqual([
      { type: "ndc", valueString: "0409-2305-17" },
      { type: "ok", valueString: "true" },
      { type: "count", valueString: "0" },
    ]);
  });

  it("exports a FHIR Bundle as JSON", () => {
    const a = log();
    a.record({ kind: "search", text: "Typed ve.", typed: "ve" });
    a.record({ kind: "hard-stop", text: "Stop.", drug: "vecuronium" });
    const b = JSON.parse(a.toJson());
    expect(b.resourceType).toBe("Bundle");
    expect(b.type).toBe("collection");
    expect(b.entry).toHaveLength(2);
    expect(b.entry.every((x: any) => x.resource.resourceType === "AuditEvent")).toBe(true);
  });

  it("exports CSV with a header and one row per entry", () => {
    const a = log();
    a.record({ kind: "search", text: "Typed ve.", typed: "ve", patientId: "pt-01", mode: "override, PickCheck" });
    a.record({ kind: "hard-stop-override", text: "Opened.", drug: "vecuronium", reason: "On a ventilator", witness: "JB", orderId: "rx-1" });
    const rows = a.toCsv().trim().split("\n");
    expect(rows[0]).toBe("id,recorded,kind,outcome,patient,order,drug,typed,mode,reason,second_person,text");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toBe('pickcheck-0001,2026-11-26T12:00:01.000Z,search,0,Patient/pt-01,,,ve,"override, PickCheck",,,Typed ve.');
    expect(rows[2]).toBe("pickcheck-0002,2026-11-26T12:00:02.000Z,hard-stop-override,8,,MedicationRequest/rx-1,vecuronium,,,On a ventilator,JB,Opened.");
  });

  it("CSV quotes commas, quotes and new lines", () => {
    const a = log();
    a.record({ kind: "stop", text: 'He said "stop", twice.\nThen left.' });
    expect(a.toCsv()).toContain('"He said ""stop"", twice.\nThen left."');
  });

  it("an empty log exports cleanly, and clear empties it", () => {
    const a = log();
    expect(JSON.parse(a.toJson()).entry).toEqual([]);
    expect(a.toCsv().trim().split("\n")).toHaveLength(1);
    a.record({ kind: "search", text: "x" });
    a.clear();
    expect(a.events).toHaveLength(0);
  });

  it("works with the default clock and names", () => {
    const e = createAuditLog().record({ kind: "search", text: "x" });
    expect(e.agent[0].who.display).toBe("Nurse (demo user)");
    expect(new Date(e.recorded).getTime()).toBeGreaterThan(0);
  });
});
