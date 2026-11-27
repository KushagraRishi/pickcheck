import { describe, expect, it } from "vitest";
import {
  CONFIG,
  assessRisk,
  catalog,
  evaluatePick,
  inferIntent,
  isOnActiveOrders,
  orderFor,
  overrideSearch,
  pendingList,
  profileList,
  profileSearch,
} from "../src/core/guard";
import { order, parse, patient, scanPatient } from "./helpers";

const codes = (d: ReturnType<typeof evaluatePick>) => (d.kind === "stop" ? d.reasons.map((r) => r.code) : []);

describe("profile mode", () => {
  const p = scanPatient();

  it("lists only orders a pharmacist has checked", () => {
    expect(profileList(p).every((o) => o.verified && o.status === "active")).toBe(true);
    expect(profileList(p).map((o) => o.drug)).not.toContain("midazolam");
    expect(pendingList(p).map((o) => o.drug)).toEqual(["midazolam"]);
  });

  it("no patient, empty lists", () => {
    expect(profileList(null)).toEqual([]);
    expect(pendingList(null)).toEqual([]);
    expect(profileSearch("ve", null, "pickcheck", catalog).rows).toEqual([]);
  });

  it("with nothing typed, both systems show the whole profile", () => {
    expect(profileSearch("", p, "today", catalog).rows).toHaveLength(4);
    expect(profileSearch("", p, "pickcheck", catalog).rows).toHaveLength(4);
  });

  it.each(["ve", "vers", "versed", "mi", "midazolam"])("today: typing %j finds nothing and says nothing", (q) => {
    expect(profileSearch(q, p, "today", catalog)).toEqual({ rows: [], waiting: null, hint: null });
  });

  it.each(["ve", "versed", "mi", "midaz"])("PickCheck: typing %j says the order is waiting for a pharmacist", (q) => {
    const out = profileSearch(q, p, "pickcheck", catalog);
    expect(out.rows).toEqual([]);
    expect(out.waiting?.drug).toBe("midazolam");
    expect(out.hint).toBe("Midazolam (Versed) is on the orders, but a pharmacist has not checked it yet.");
  });

  it("today matches the generic name only; PickCheck matches the brand too", () => {
    expect(profileSearch("zof", p, "today", catalog).rows).toEqual([]);
    expect(profileSearch("zof", p, "pickcheck", catalog).rows.map((o) => o.drug)).toEqual(["ondansetron"]);
    expect(profileSearch("ond", p, "today", catalog).rows.map((o) => o.drug)).toEqual(["ondansetron"]);
    expect(profileSearch("kep", p, "pickcheck", catalog).rows.map((o) => o.drug)).toEqual(["levetiracetam"]);
  });

  it("a stopped or on-hold order is in neither list", () => {
    const heart = patient("pt-03-heart.json");
    expect(profileList(heart).map((o) => o.drug)).not.toContain("warfarin");
    expect(pendingList(heart).map((o) => o.drug)).toEqual(["hydralazine"]);
    expect(profileSearch("warf", heart, "pickcheck", catalog)).toEqual({ rows: [], waiting: null, hint: null });
  });
});

describe("override search: today's cabinet", () => {
  const p = scanPatient();

  it("is the plain A to Z list of generics, with no ranking and no tags", () => {
    const out = overrideSearch("ve", p, "today", catalog);
    expect(out.intent).toBeNull();
    expect(out.rows[0].name).toBe("vecuronium");
    expect(out.rows.map((r) => r.name)).toEqual(catalog.searchToday("ve").map((d) => d.name));
    expect(out.rows.every((r) => r.risk === null && r.group === "other" && r.order === null && r.brand === null)).toBe(true);
  });

  it("does not care who the patient is", () => {
    expect(overrideSearch("ve", null, "today", catalog).rows).toEqual(overrideSearch("ve", p, "today", catalog).rows);
  });

  it("cannot find a brand name", () => {
    expect(overrideSearch("versed", p, "today", catalog).rows).toEqual([]);
  });
});

describe("override search: PickCheck", () => {
  const p = scanPatient();

  it("puts the intended drug first for 've'", () => {
    const out = overrideSearch("ve", p, "pickcheck", catalog);
    expect(out.rows[0]).toMatchObject({ name: "midazolam", group: "intended", brand: "versed", why: "On the orders, waiting for pharmacist review" });
    expect(out.rows[0].risk?.level).toBe("match");
  });

  it("puts vecuronium in the locked group, after every other row", () => {
    const out = overrideSearch("ve", p, "pickcheck", catalog);
    const groups = out.rows.map((r) => r.group);
    const vec = out.rows.find((r) => r.name === "vecuronium")!;
    expect(vec.group).toBe("locked");
    expect(vec.risk).toMatchObject({ level: "locked", hardStop: true, classDiffers: true, lookalike: false });
    expect(vec.risk?.highAlert?.id).toBe("neuromuscular-blockers");
    expect(groups.lastIndexOf("other")).toBeLessThan(groups.indexOf("locked"));
  });

  it("orders the groups: intended, on orders, others, locked", () => {
    for (const q of ["ve", "mi", "a", "le", "on", "p"]) {
      const rank = { intended: 0, ordered: 1, other: 2, locked: 3 };
      const seq = overrideSearch(q, p, "pickcheck", catalog).rows.map((r) => rank[r.group]);
      expect([...seq].sort((a, b) => a - b), q).toEqual(seq);
    }
  });

  it("every locked row is high alert with no active order, and nothing else is", () => {
    for (const q of ["ve", "mi", "mo", "in", "he"]) {
      for (const r of overrideSearch(q, p, "pickcheck", catalog).rows) {
        const locked = Boolean(catalog.isHighAlert(r.name)) && !isOnActiveOrders(r.name, p, catalog);
        expect(r.group === "locked", `${q}: ${r.name}`).toBe(locked);
      }
    }
  });

  it("finds midazolam by its brand name", () => {
    const out = overrideSearch("versed", p, "pickcheck", catalog);
    expect(out.rows.map((r) => r.name)).toEqual(["midazolam"]);
    expect(out.intent?.message).toContain("waiting for pharmacist review");
  });

  it("shows the intended drug even when only a misspelling was typed", () => {
    const out = overrideSearch("versad", p, "pickcheck", catalog);
    expect(out.rows[0]).toMatchObject({ name: "midazolam", group: "intended", via: "order" });
  });

  it("each drug is one row", () => {
    const names = overrideSearch("in", p, "pickcheck", catalog).rows.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("says why a brand row is there", () => {
    const out = overrideSearch("lip", p, "pickcheck", catalog);
    expect(out.rows.find((r) => r.name === "atorvastatin")).toMatchObject({ via: "brand", brand: "lipitor", why: "Lipitor is a brand name" });
  });

  it("with no patient there is no intent, and high-alert drugs are still locked", () => {
    const out = overrideSearch("ve", null, "pickcheck", catalog);
    expect(out.intent?.best).toBeNull();
    expect(out.rows.find((r) => r.name === "vecuronium")?.group).toBe("locked");
    expect(out.rows.find((r) => r.name === "midazolam")?.group).toBe("locked"); // IV sedative, no order
  });

  it("a high-alert drug with an active order is not locked", () => {
    const icu = patient("pt-04-icu.json");
    const roc = overrideSearch("roc", icu, "pickcheck", catalog).rows.find((r) => r.name === "rocuronium")!;
    expect(roc.group).toBe("intended");
    expect(roc.risk).toMatchObject({ level: "match", hardStop: false });
    expect(roc.risk?.highAlert?.id).toBe("neuromuscular-blockers");
  });

  it("an empty search gives nothing", () => {
    expect(overrideSearch("", p, "pickcheck", catalog)).toMatchObject({ rows: [], intent: null, more: 0 });
    expect(overrideSearch("   ", p, "today", catalog).rows).toEqual([]);
  });

  it("cuts long lists at the limit and says how many were left out", () => {
    const out = overrideSearch("a", p, "today", catalog);
    expect(out.rows).toHaveLength(CONFIG.search.maxResults);
    expect(out.more).toBe(catalog.searchToday("a").length - CONFIG.search.maxResults);
  });

  it("marks a look-alike of the intended drug", () => {
    const hip = patient("pt-02-hip.json");
    const out = overrideSearch("hydr", hip, "pickcheck", catalog);
    expect(out.rows[0].name).toBe("hydroxyzine");
    const hyd = out.rows.find((r) => r.name === "hydralazine")!;
    expect(hyd.risk).toMatchObject({ lookalike: true, level: "caution" });
    expect(hyd.display).toBe("hydrALAZINE");
  });

  it("risk scores are numbers between 0 and 1", () => {
    for (const r of overrideSearch("ve", p, "pickcheck", catalog).rows) {
      expect(r.risk!.confusionWithTyped).toBeGreaterThanOrEqual(0);
      expect(r.risk!.confusionWithTyped).toBeLessThanOrEqual(1);
      if (r.name !== "midazolam") {
        expect(r.risk!.confusionWithIntent).toBeGreaterThanOrEqual(0);
        expect(r.risk!.confusionWithIntent).toBeLessThanOrEqual(1);
      } else expect(r.risk!.confusionWithIntent).toBeNull();
    }
  });
});

describe("orderFor and assessRisk", () => {
  it("picks the order that matters most for a drug", () => {
    const p = parse([
      order({ id: "stopped", code: "6960", status: "stopped" }),
      order({ id: "hold", code: "6960", status: "on-hold" }, 2),
      order({ id: "pending", code: "6960", verified: false }, 3),
      order({ id: "checked", code: "6960", verified: true }, 4),
    ]);
    expect(orderFor(p, "midazolam")?.id).toBe("checked");
    expect(orderFor(p, "vecuronium")).toBeNull();
    expect(orderFor(null, "midazolam")).toBeNull();
  });

  it("an on-hold order does not unlock a high-alert drug", () => {
    const heart = patient("pt-03-heart.json");
    const r = assessRisk("warfarin", "warf", inferIntent("warf", heart, catalog), heart, catalog);
    expect(r.hardStop).toBe(true);
    expect(r.level).toBe("locked");
  });

  it("a drug that is not high alert and has no order is plain", () => {
    const p = scanPatient();
    const r = assessRisk("venlafaxine", "ve", inferIntent("ve", p, catalog), p, catalog);
    expect(r.highAlert).toBeNull();
    expect(r.hardStop).toBe(false);
    expect(["none", "caution"]).toContain(r.level);
  });
});

describe("evaluatePick", () => {
  const p = scanPatient();

  it("opens for a drug with a checked order", () => {
    const d = evaluatePick("ondansetron", p, catalog, { typed: "ond" });
    expect(d).toMatchObject({ kind: "open", drug: "ondansetron", notChecked: false, notes: [] });
  });

  it("opens for an order that is waiting for review, and notes that it was not checked", () => {
    const d = evaluatePick("midazolam", p, catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "open", drug: "midazolam", notChecked: true });
    if (d.kind === "open") expect(d.notes[0].code).toBe("not_checked");
  });

  it.each(["midazolam", "Midazolam Hydrochloride", "MIDAZOLAM", "midazolam hydrochloride"])("opens whatever spelling the label uses: %s", (name) => {
    expect(evaluatePick(name, p, catalog).kind).toBe("open");
  });

  it("hard stop: vecuronium for the scenario patient", () => {
    const d = evaluatePick("vecuronium", p, catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "stop", hard: true, drug: "vecuronium", intended: { drug: "midazolam", brand: "versed" } });
    expect(codes(d)).toEqual(expect.arrayContaining(["wrong_drug", "same_letters", "class", "high_alert"]));
    expect(codes(d)).not.toContain("lookalike");
    expect(codes(d)).not.toContain("no_order");
    if (d.kind === "stop") {
      const text = d.reasons.map((r) => r.text);
      expect(text).toContain("The order is for midazolam (Versed). This is vecuronium.");
      expect(text).toContain('Versed and vecuronium both start with "ve".');
      expect(text).toContain("The order is for a benzodiazepine. This is a neuromuscular blocker.");
      expect(text).toContain("High alert: paralytic. Stops breathing. Only with a ventilator.");
      expect(d.indications.map((i) => i.id)).toEqual(["intubation", "ventilator", "anesthesia", "none"]);
    }
  });

  it("with nothing typed there is no guess at the intended drug, only the plain facts", () => {
    const d = evaluatePick("vecuronium", p, catalog);
    expect(d).toMatchObject({ kind: "stop", hard: true, intended: null });
    expect(codes(d)).toEqual(["no_order", "high_alert"]);
    if (d.kind === "stop") expect(d.reasons[0].text).toBe("This patient has no order for vecuronium.");
  });

  it("the same-letters reason needs the letters to start both names", () => {
    // "mi" starts midazolam, and micafungin too.
    expect(codes(evaluatePick("micafungin", p, catalog, { typed: "mi" }))).toContain("same_letters");
    // "versed" does not start vecuronium.
    expect(codes(evaluatePick("vecuronium", p, catalog, { typed: "versed" }))).not.toContain("same_letters");
  });

  it("soft stop: a drug that is not high alert and has no order", () => {
    const d = evaluatePick("venlafaxine", p, catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "stop", hard: false, highAlert: null, indications: [] });
    expect(codes(d)).toContain("wrong_drug");
    expect(codes(d)).not.toContain("high_alert");
  });

  it("a known look-alike is named with tall man letters", () => {
    const hip = patient("pt-02-hip.json");
    const d = evaluatePick("hydralazine", hip, catalog, { typed: "hydr" });
    expect(d).toMatchObject({ kind: "stop", hard: false, intended: { drug: "hydroxyzine" } });
    expect(codes(d)).toContain("lookalike");
    if (d.kind === "stop") expect(d.reasons.find((r) => r.code === "lookalike")!.text).toBe("These names look alike: hydrOXYzine and hydrALAZINE.");
  });

  it("an order on hold is a stop, and the reason says on hold", () => {
    const heart = patient("pt-03-heart.json");
    const d = evaluatePick("warfarin", heart, catalog, { typed: "warf" });
    expect(d).toMatchObject({ kind: "stop", hard: true });
    expect(codes(d)[0]).toBe("on_hold");
    if (d.kind === "stop") expect(d.reasons[0].text).toBe("The order for warfarin is on hold.");
  });

  it("a stopped order is a stop, and the reason says not active", () => {
    const hip = patient("pt-02-hip.json");
    const d = evaluatePick("ketorolac", hip, catalog, { typed: "keto" });
    expect(d.kind).toBe("stop");
    expect(codes(d)[0]).toBe("stopped");
  });

  it("a paralytic with an active order opens without a hard stop", () => {
    expect(evaluatePick("rocuronium", patient("pt-04-icu.json"), catalog, { typed: "roc" })).toMatchObject({ kind: "open", notChecked: false });
  });

  it("another paralytic for the same patient is still a hard stop", () => {
    const d = evaluatePick("vecuronium", patient("pt-04-icu.json"), catalog, { typed: "ve" });
    expect(d).toMatchObject({ kind: "stop", hard: true });
  });

  it("with no patient, every pick is a stop", () => {
    expect(evaluatePick("acetaminophen", null, catalog).kind).toBe("stop");
    expect(evaluatePick("vecuronium", null, catalog)).toMatchObject({ kind: "stop", hard: true });
  });

  it("a name the catalog does not know is a soft stop, not a crash", () => {
    const d = evaluatePick("Notadrug", p, catalog, { typed: "nota" });
    expect(d).toMatchObject({ kind: "stop", hard: false, drug: "notadrug" });
  });

  it("every high-alert drug with no order is a hard stop; every other drug with no order is a soft stop", () => {
    let hard = 0;
    let soft = 0;
    for (const d of catalog.drugs) {
      if (orderFor(p, d.name)) continue;
      const r = evaluatePick(d.name, p, catalog);
      expect(r.kind, d.name).toBe("stop");
      if (r.kind !== "stop") continue;
      expect(r.hard, d.name).toBe(Boolean(catalog.isHighAlert(d.name)));
      if (r.hard) {
        hard++;
        expect(r.indications.length).toBeGreaterThanOrEqual(2);
      } else soft++;
    }
    expect(hard).toBeGreaterThan(200);
    expect(soft).toBeGreaterThan(1500);
  });

  it("every active order of every synthetic patient opens", () => {
    for (const file of ["pt-01-scan.json", "pt-02-hip.json", "pt-03-heart.json", "pt-04-icu.json", "pt-05-sugar.json", "pt-06-child.json", "pt-07-chemo.json", "pt-08-birth.json"]) {
      const pt = patient(file);
      for (const o of [...profileList(pt), ...pendingList(pt)]) {
        expect(evaluatePick(o.drug!, pt, catalog).kind, `${file} ${o.drug}`).toBe("open");
      }
    }
  });

  it("isOnActiveOrders agrees", () => {
    expect(isOnActiveOrders("midazolam", p, catalog)).toBe(true);
    expect(isOnActiveOrders("Midazolam Hydrochloride", p, catalog)).toBe(true);
    expect(isOnActiveOrders("vecuronium", p, catalog)).toBe(false);
    expect(isOnActiveOrders("vecuronium", null, catalog)).toBe(false);
  });
});
