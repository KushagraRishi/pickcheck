import { describe, expect, it } from "vitest";
import { catalog, checkUrl, loadBundleFromUrl, orderState, parseBundle, pendingList, profileList, type FetchLike } from "../src/core/guard";
import { TEST_TAG, VERIFICATION_EXT } from "../src/core/fhir/types";
import { NOW, bundle, bundleFiles, order, parse, patient, rawBundle } from "./helpers";

describe("the synthetic patients", () => {
  it("there are 8 of them", () => {
    expect(bundleFiles()).toHaveLength(8);
  });

  it.each(bundleFiles())("%s parses, is tagged as test data, and has orders", (file) => {
    const raw = rawBundle(file);
    expect(raw.meta.tag).toContainEqual(TEST_TAG);
    const p = patient(file);
    expect(p.synthetic).toBe(true);
    expect(p.name).toMatch(/ Test$/);
    expect(p.age).toBeGreaterThan(0);
    expect(p.location).toBeTruthy();
    expect(p.orders.length).toBeGreaterThanOrEqual(5);
    expect(profileList(p).length).toBeGreaterThan(0);
    expect(pendingList(p).length).toBeGreaterThan(0);
  });

  it.each(bundleFiles())("%s: every resource points at its own patient, and every order has the pharmacist check field", (file) => {
    const raw = rawBundle(file);
    const pid = raw.entry.find((e: any) => e.resource.resourceType === "Patient").resource.id;
    for (const e of raw.entry) {
      const r = e.resource;
      if (r.subject) expect(r.subject.reference).toBe(`Patient/${pid}`);
      if (r.resourceType === "MedicationRequest") {
        expect(r.intent).toBe("order");
        expect(r.extension.some((x: any) => x.url === VERIFICATION_EXT)).toBe(true);
      }
    }
  });

  it("no bundle holds anything that looks like real identity data", () => {
    for (const file of bundleFiles()) {
      const text = JSON.stringify(rawBundle(file));
      expect(text).not.toMatch(/"(address|telecom|ssn|photo|contact)"/i);
      expect(text).not.toMatch(/Murphey|Vaught|Vanderbilt/i);
    }
  });

  it("the scenario patient: 75 years old, midazolam for a scan, order not yet checked", () => {
    const p = patient("pt-01-scan.json");
    expect(p.age).toBe(75);
    const m = p.orders.find((o) => o.drug === "midazolam")!;
    expect(m).toMatchObject({ status: "active", verified: false, brand: "versed", source: "rxnorm", rxnorm: "6960", route: "IV", doseText: "2 mg IV" });
    expect(m.dose).toEqual({ value: 2, unit: "mg" });
    expect(m.reason).toBe("Anxiety before a scan");
    expect(orderState(m)).toBe("pending");
    expect(profileList(p).map((o) => o.drug)).toEqual(["acetaminophen", "levetiracetam", "ondansetron", "pantoprazole"]);
  });

  it("a product-level RxNorm code falls back to its text", () => {
    const o = patient("pt-01-scan.json").orders.find((x) => x.drug === "ondansetron")!;
    expect(o.source).toBe("text");
    expect(o.warnings[0]).toContain("RxNorm code 1740467 is not in our list");
  });

  it("reads a contained Medication and a Medication elsewhere in the bundle", () => {
    const glargine = patient("pt-05-sugar.json").orders.find((x) => x.drug === "insulin glargine")!;
    expect(glargine).toMatchObject({ brand: "lantus", verified: true, doseText: "20 units subcut" });
    const mag = patient("pt-08-birth.json").orders.find((x) => x.drug === "magnesium sulfate")!;
    expect(mag).toMatchObject({ source: "rxnorm", doseText: "4 g IV" });
  });

  it("reads a brand written as free text, with the dose inside the text", () => {
    const o = patient("pt-08-birth.json").orders.find((x) => x.drug === "methylergonovine")!;
    expect(o).toMatchObject({ brand: "methergine", source: "text", verified: false, doseText: "0.2 mg IM" });
  });

  it("reads a combination brand", () => {
    const o = patient("pt-02-hip.json").orders.find((x) => x.brand === "percocet")!;
    expect(o.drug).toBe("acetaminophen and oxycodone");
    expect(o.doseText).toBe("1 tablet oral");
  });

  it("keeps statuses apart", () => {
    const heart = patient("pt-03-heart.json");
    expect(orderState(heart.orders.find((o) => o.drug === "warfarin")!)).toBe("on-hold");
    const hip = patient("pt-02-hip.json");
    expect(orderState(hip.orders.find((o) => o.drug === "ketorolac")!)).toBe("inactive");
    expect(profileList(hip).some((o) => o.drug === "ketorolac")).toBe(false);
  });

  it("skips an order entered in error, and says so", () => {
    const p = patient("pt-06-child.json");
    expect(p.orders.some((o) => o.drug === "morphine")).toBe(false);
    expect(p.warnings.join(" ")).toContain("entered in error");
  });

  it("keeps an order it cannot name, without a drug", () => {
    const o = patient("pt-06-child.json").orders.find((x) => x.written === "Magic mouthwash")!;
    expect(o.drug).toBeNull();
    expect(o.warnings[0]).toContain("Could not match");
    expect(profileList(patient("pt-06-child.json")).includes(o)).toBe(false);
  });

  it("reads rates, ranges and doses per kg", () => {
    const icu = patient("pt-04-icu.json");
    expect(icu.orders.find((o) => o.drug === "propofol")).toMatchObject({ doseText: "20 mcg/kg/min IV", dose: { rate: true } });
    expect(patient("pt-07-chemo.json").orders.find((o) => o.drug === "morphine")!.dose).toEqual({ value: 1, high: 2, unit: "mg" });
    expect(patient("pt-06-child.json").orders.find((o) => o.drug === "acetaminophen")!.dose).toMatchObject({ value: 15, perKg: true });
  });
});

describe("parseBundle: what is not a usable bundle", () => {
  it.each([
    ["", "Nothing to read"],
    ["   ", "Nothing to read"],
    ["{ not json", "not valid JSON"],
    ["[1,2]", "Expected a FHIR Bundle"],
    ["42", "Expected a FHIR Bundle"],
    ['"text"', "Expected a FHIR Bundle"],
    ["{}", 'no "resourceType"'],
    ['{"resourceType":"Patient","id":"x"}', "This is a Patient"],
    ['{"resourceType":"Bundle"}', "no entries"],
    ['{"resourceType":"Bundle","entry":[]}', "no entries"],
    ['{"resourceType":"Bundle","entry":[{"resource":{"resourceType":"Observation"}}]}', "no Patient"],
  ])("%j gives the error %j", (text, error) => {
    const r = parseBundle(text, catalog);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toContain(error);
  });

  it("refuses two patients in one bundle", () => {
    const b = bundle([]);
    b.entry.push({ resource: { resourceType: "Patient", id: "p2" } });
    const r = parseBundle(b, catalog);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toBe("The Bundle has 2 patients. Load one patient at a time.");
  });

  it("shows what an OperationOutcome says", () => {
    const r = parseBundle({ resourceType: "OperationOutcome", issue: [{ severity: "error", diagnostics: "Patient 123 not found" }] }, catalog);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toBe("The server answered with an error: Patient 123 not found");
  });

  it("accepts null, numbers and arrays without throwing", () => {
    for (const bad of [null, undefined, 5, [], true]) expect(parseBundle(bad, catalog).ok).toBe(false);
  });

  it("ignores broken entries", () => {
    const b = bundle([order({ code: "6960" })]);
    b.entry.push(null, {}, { resource: null }, { resource: "text" }, { resource: { id: "no-type" } });
    const r = parseBundle(b, catalog);
    expect(r.ok && r.patient.orders).toHaveLength(1);
  });
});

describe("parseBundle: the patient", () => {
  it("builds the name from given and family, or uses text", () => {
    expect(parse([]).name).toBe("Pat Example");
    expect(parse([], [], { name: [{ text: "Sam Sample" }] }).name).toBe("Sam Sample");
    expect(parse([], [], { name: undefined }).name).toBe("Unnamed patient");
  });

  it("works out the age on the day of the encounter", () => {
    expect(parse([]).age).toBe(75);
    const enc = { resourceType: "Encounter", id: "e1", subject: { reference: "Patient/p1" }, period: { start: "2026-03-13T00:00:00Z" }, location: [{ location: { display: "Room 3" } }], reasonCode: [{ text: "Checkup" }] };
    const p = parse([], [enc]);
    expect(p.age).toBe(74); // the day before the birthday
    expect(p.location).toBe("Room 3");
    expect(p.visitReason).toBe("Checkup");
  });

  it("has no age without a birth date, or with a broken one", () => {
    expect(parse([], [], { birthDate: undefined }).age).toBeNull();
    expect(parse([], [], { birthDate: "sometime" }).age).toBeNull();
    expect(parse([], [], { birthDate: "1951" }).age).toBe(75);
  });

  it("is not marked synthetic without the test tag", () => {
    expect(parse([]).synthetic).toBe(false);
    expect(parse([], [], { meta: { tag: [TEST_TAG] } }).synthetic).toBe(true);
  });

  it("says when there are no orders", () => {
    expect(parse([]).warnings).toContain("The Bundle has no medication orders.");
  });
});

describe("parseBundle: naming the drug", () => {
  it.each([
    [{ code: "6960" }, "midazolam", "rxnorm"],
    [{ code: "71535" }, "vecuronium", "rxnorm"],
    [{ text: "midazolam" }, "midazolam", "text"],
    [{ text: "Midazolam Hydrochloride 2 mg IV" }, "midazolam", "text"],
    [{ text: "Versed 2 mg IV once" }, "midazolam", "text"],
    [{ text: "VERSED" }, "midazolam", "text"],
    [{ text: "midazolam 1 MG/ML Injectable Solution" }, "midazolam", "text"],
    [{ text: "2 ML midazolam 5 MG/ML Prefilled Syringe" }, "midazolam", "text"],
    [{ text: "midazolam 50 MG/ML Nasal Spray [Nayzilam]" }, "midazolam", "text"],
    [{ text: "Lasix 40 mg IV" }, "furosemide", "text"],
    [{ text: "acetaminophen 325 MG / oxycodone hydrochloride 5 MG Oral Tablet" }, "acetaminophen and oxycodone", "text"],
    [{ text: "oxycodone and acetaminophen" }, "acetaminophen and oxycodone", "text"],
    [{ text: "potassium chloride 20 mEq" }, "potassium chloride", "text"],
    [{ text: "heparin sodium 5,000 units" }, "heparin", "text"],
    [{ code: "999999999", display: "vecuronium bromide 10 MG Injection" }, "vecuronium", "text"],
  ] as const)("%j is %s (from %s)", (spec, drug, source) => {
    const o = parse([order(spec)]).orders[0];
    expect(o.drug).toBe(drug);
    expect(o.source).toBe(source);
  });

  it("marks an order written with a brand", () => {
    expect(parse([order({ text: "Versed 2 mg" })]).orders[0].brand).toBe("versed");
    expect(parse([order({ code: "6960", text: "Versed" })]).orders[0]).toMatchObject({ brand: "versed", source: "rxnorm" });
    expect(parse([order({ code: "6960" })]).orders[0].brand).toBeUndefined();
  });

  it("refuses to pick a drug when the code and the text disagree", () => {
    const o = parse([order({ code: "6960", text: "vecuronium 10 mg" })]).orders[0];
    expect(o.drug).toBeNull();
    expect(o.warnings[0]).toBe("The code says midazolam but the text says vecuronium. The order was not matched to a drug.");
  });

  it.each([{ text: "Magic mouthwash" }, { text: "" }, { code: "000", display: "something new" }, { text: "banana 5 mg" }])("cannot name %j", (spec) => {
    const o = parse([order(spec)]).orders[0];
    expect(o.drug).toBeNull();
    expect(o.source).toBe("none");
  });

  it("does not guess from one half of a combination it cannot name", () => {
    expect(parse([order({ text: "midazolam 1 MG / unobtainium 5 MG" })]).orders[0].drug).toBeNull();
  });

  it("an order with no medication at all is kept, with a warning", () => {
    const o = parse([order({})]).orders[0];
    expect(o.drug).toBeNull();
    expect(o.warnings).toContain("The order names no medication.");
    expect(o.written).toBe("Unnamed medication");
  });

  it("a reference to a medication that is not in the bundle is a warning", () => {
    const o = parse([order({ extra: { medicationReference: { reference: "Medication/missing" } } })]).orders[0];
    expect(o.drug).toBeNull();
    expect(o.warnings[0]).toContain("not in the Bundle");
  });

  it("a reference with only a display is read as text", () => {
    const o = parse([order({ extra: { medicationReference: { display: "Versed" } } })]).orders[0];
    expect(o).toMatchObject({ drug: "midazolam", brand: "versed" });
  });
});

describe("parseBundle: status, check, dose and route", () => {
  it.each([
    ["active", "active"],
    ["on-hold", "on-hold"],
    ["stopped", "stopped"],
    ["completed", "completed"],
    ["cancelled", "cancelled"],
    ["draft", "draft"],
    ["unknown", "unknown"],
  ])("status %s is kept as %s", (status, want) => {
    expect(parse([order({ code: "6960", status })]).orders[0].status).toBe(want);
  });

  it("a made-up or missing status becomes unknown, with a warning", () => {
    const a = parse([order({ code: "6960", status: "paused" })]).orders[0];
    expect(a.status).toBe("unknown");
    expect(a.warnings[0]).toContain('Unknown order status "paused"');
    const b = parse([order({ code: "6960", extra: { status: undefined } })]).orders[0];
    expect(b.warnings[0]).toBe("The order has no status.");
    expect(orderState(a)).toBe("inactive");
  });

  it("only an active order can be pending or verified", () => {
    for (const status of ["stopped", "completed", "cancelled", "draft", "unknown"]) {
      expect(orderState(parse([order({ code: "6960", status, verified: true })]).orders[0])).toBe("inactive");
    }
    expect(orderState(parse([order({ code: "6960", status: "on-hold" })]).orders[0])).toBe("on-hold");
  });

  it.each([
    [true, true],
    [false, false],
    ["missing", false],
    ["verified", true],
    ["pending", false],
  ] as const)("pharmacist check %j gives verified = %s", (v, want) => {
    expect(parse([order({ code: "6960", verified: v })]).orders[0].verified).toBe(want);
  });

  it("an unknown check value counts as not checked, with a warning", () => {
    const o = parse([order({ code: "6960", verified: "maybe" })]).orders[0];
    expect(o.verified).toBe(false);
    expect(o.warnings[0]).toContain("Treated as not checked");
  });

  it("accepts the check as a boolean too", () => {
    const o = order({ code: "6960", verified: "missing" });
    o.extension = [{ url: VERIFICATION_EXT, valueBoolean: true }];
    expect(parse([o]).orders[0].verified).toBe(true);
  });

  it.each([
    [{ dose: { value: 2, unit: "mg" }, route: "IV" }, "2 mg IV"],
    [{ dose: { value: 650, unit: "mg" }, route: "by mouth" }, "650 mg oral"],
    [{ dose: { value: 5000, unit: "units" }, route: "subcutaneous" }, "5000 units subcut"],
    [{ dose: { value: 0.125, unit: "mg" } }, "0.125 mg"],
    [{ dosageText: "2 mg IV once" }, "2 mg IV"],
    [{ dosageText: "1 tablet by mouth every 6 hours" }, "1 tablet oral"],
    [{ dosageText: "apply thinly" }, "apply thinly"],
    [{ route: "IM" }, "IM"],
    [{}, ""],
  ])("dosage %j reads as %j", (spec, line) => {
    expect(parse([order({ code: "6960", ...spec })]).orders[0].doseText).toBe(line);
  });

  it("reads the route from a SNOMED code", () => {
    const o = order({ code: "6960" });
    o.dosageInstruction = [{ route: { coding: [{ system: "http://snomed.info/sct", code: "78421000" }] } }];
    expect(parse([o]).orders[0].route).toBe("IM");
  });

  it("a dose unit it does not know is a warning, and no dose", () => {
    const o = parse([order({ code: "6960", dose: { value: 2, unit: "puffs" } })]).orders[0];
    expect(o.dose).toBeUndefined();
    expect(o.warnings.join(" ")).toContain('"puffs" is not one we know');
  });

  it("a zero or missing dose value is no dose", () => {
    expect(parse([order({ code: "6960", dose: { value: 0, unit: "mg" } })]).orders[0].dose).toBeUndefined();
  });

  it("marks as-needed orders", () => {
    const o = order({ code: "6960", dose: { value: 2, unit: "mg" } });
    o.dosageInstruction[0].asNeededBoolean = true;
    expect(parse([o]).orders[0].prn).toBe(true);
    expect(parse([order({ code: "6960" })]).orders[0].prn).toBe(false);
  });
});

describe("parseBundle: orders that do not belong", () => {
  it("skips an order for another patient", () => {
    const p = parse([order({ code: "6960" }), order({ id: "other", code: "71535", subject: "Patient/someone-else" }, 2)]);
    expect(p.orders.map((o) => o.drug)).toEqual(["midazolam"]);
    expect(p.warnings[0]).toBe("Order other is for another patient. It was skipped.");
  });

  it("skips a second copy of the same order", () => {
    const p = parse([order({ id: "a", code: "6960" }), order({ id: "a", code: "6960" })]);
    expect(p.orders).toHaveLength(1);
    expect(p.warnings[0]).toContain("appears twice");
  });

  it("gives an id to an order that has none", () => {
    const o = order({ code: "6960" });
    delete o.id;
    expect(parse([o]).orders[0].id).toBe("order-1");
  });

  it("an order with no subject is taken as this patient's", () => {
    const o = order({ code: "6960" });
    delete o.subject;
    expect(parse([o]).orders).toHaveLength(1);
  });
});

describe("loading from a FHIR server", () => {
  const ok = (body: string): FetchLike => async () => ({ ok: true, status: 200, text: async () => body });

  it.each([
    ["", "Type the address"],
    ["not a url", "not a web address"],
    ["ftp://example.org/fhir", "Only http and https"],
    ["file:///etc/passwd", "Only http and https"],
    ["javascript:alert(1)", "Only http and https"],
    ["https://user:secret@example.org/fhir", "user name or password"],
  ])("refuses the address %j", (url, why) => {
    const r = checkUrl(url);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(why);
  });

  it("accepts http and https", () => {
    expect(checkUrl(" https://example.org/fhir/Patient/1/$everything ")).toMatchObject({ ok: true });
    expect(checkUrl("http://localhost:8080/fhir")).toMatchObject({ ok: true });
  });

  it("loads and parses a bundle, asking for FHIR JSON", async () => {
    let asked: Record<string, string> | undefined;
    const fetchFn: FetchLike = async (_url, init) => {
      asked = init?.headers;
      return { ok: true, status: 200, text: async () => JSON.stringify(bundle([order({ code: "6960" })])) };
    };
    const r = await loadBundleFromUrl("https://example.org/fhir", catalog, fetchFn, { now: NOW });
    expect(r.ok && r.patient.orders[0].drug).toBe("midazolam");
    expect(asked?.Accept).toContain("application/fhir+json");
  });

  it("does not call the network for a bad address", async () => {
    let called = false;
    const r = await loadBundleFromUrl("nope", catalog, async () => {
      called = true;
      return { ok: true, status: 200, text: async () => "" };
    });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });

  it("explains a network failure", async () => {
    const r = await loadBundleFromUrl("https://example.org/fhir", catalog, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("Could not reach the server");
  });

  it("explains an HTTP error", async () => {
    const r = await loadBundleFromUrl("https://example.org/fhir", catalog, async () => ({ ok: false, status: 404, text: async () => "<html>Not found</html>" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toBe("The server answered with status 404.");
  });

  it("shows the server's own OperationOutcome on an HTTP error", async () => {
    const body = JSON.stringify({ resourceType: "OperationOutcome", issue: [{ diagnostics: "Unknown patient" }] });
    const r = await loadBundleFromUrl("https://example.org/fhir", catalog, async () => ({ ok: false, status: 404, text: async () => body }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toBe("The server answered with an error: Unknown patient");
  });

  it("explains a page that is not JSON", async () => {
    const r = await loadBundleFromUrl("https://example.org", catalog, ok("<!doctype html><html></html>"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("not valid JSON");
  });

  it("explains a body that cannot be read", async () => {
    const r = await loadBundleFromUrl("https://example.org", catalog, async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw new Error("stream closed");
      },
    }));
    expect(r.ok).toBe(false);
  });
});
