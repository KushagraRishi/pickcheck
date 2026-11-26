import { describe, expect, it } from "vitest";
import { checkPick, classPhrase, createPickCheck, data, displayName, isHighAlert, normalizeName, search } from "../src/core";

const fixedClock = () => new Date("2026-11-26T12:00:00Z");
const fresh = () => createPickCheck(data, { now: fixedClock });
const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

describe("the Vanderbilt case", () => {
  it("is not on either look-alike list, so names alone would miss it", () => {
    const names = new Set(data.lookalikes.names.map((n) => n.name));
    expect(names.has("vecuronium")).toBe(false);
    expect(names.has("midazolam")).toBe(false);
  });

  it("both drugs are on the ISMP high-alert list", () => {
    expect(isHighAlert("vecuronium")?.id).toBe("neuromuscular-blockers");
    expect(isHighAlert("midazolam")?.id).toBe("moderate-sedation-iv");
  });

  // The dose is only an example for the demo, not a detail of the real case.
  const order = { drug: "midazolam", dose: "2 mg", route: "IV", reason: "anxiety before a scan" };

  it("stops vecuronium when midazolam was ordered", () => {
    const r = checkPick(order, "vecuronium");
    expect(r.verdict).toBe("stop");
    expect(codes(r)).toContain("class");
    expect(codes(r)).toContain("high_alert");
    expect(codes(r)).not.toContain("lookalike");
  });

  it("says why in plain words", () => {
    const r = checkPick(order, "vecuronium");
    const text = r.reasons.map((x) => x.text);
    expect(text).toContain("You ordered a benzodiazepine. This is a neuromuscular blocker.");
    expect(text).toContain("High alert: paralytic. Stops breathing. Only with a ventilator.");
  });

  it("passes midazolam, in any spelling the label uses", () => {
    expect(checkPick(order, "midazolam").verdict).toBe("ok");
    expect(checkPick(order, "Midazolam Hydrochloride").verdict).toBe("ok");
    expect(checkPick(order, "MIDAZOLAM").verdict).toBe("ok");
  });

  it("today's search for 've' returns vecuronium first and no midazolam", () => {
    const r = search("ve", { mode: "today" });
    expect(r[0].name).toBe("vecuronium");
    expect(r.some((x) => x.name === "midazolam")).toBe(false);
    expect(r.every((x) => x.highAlert === null && !x.ordered)).toBe(true);
  });

  it("PickCheck pins midazolam first and tags vecuronium as high alert", () => {
    const r = search("ve", { mode: "pickcheck", order });
    expect(r[0]).toMatchObject({ name: "midazolam", ordered: true });
    const vec = r.find((x) => x.name === "vecuronium");
    expect(vec?.highAlert?.id).toBe("neuromuscular-blockers");
  });
});

describe("search", () => {
  it("is case-insensitive and alphabetical in today mode", () => {
    const a = search("VE", { mode: "today" }).map((x) => x.name);
    const b = search("ve", { mode: "today" }).map((x) => x.name);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual(a);
  });

  it("returns nothing for an empty query", () => {
    expect(search("  ", { mode: "today" })).toEqual([]);
    expect(search("", { mode: "pickcheck", order: "midazolam" })).toEqual([]);
  });

  it("marks look-alikes of the ordered drug with tall man letters", () => {
    const r = search("hydr", { mode: "pickcheck", order: "hydroxyzine" });
    expect(r[0]).toMatchObject({ name: "hydroxyzine", display: "hydrOXYzine", ordered: true });
    const hyd = r.find((x) => x.name === "hydralazine");
    expect(hyd).toMatchObject({ display: "hydrALAZINE", lookalike: true });
    expect(r.find((x) => x.name === "hydrochlorothiazide")?.lookalike).toBe(true);
    const hm = r.find((x) => x.name === "hydromorphone");
    expect(hm?.lookalike).toBe(false);
    expect(hm?.highAlert?.id).toBe("opioids");
  });

  it("does not repeat the ordered drug when it also matches", () => {
    const r = search("mid", { mode: "pickcheck", order: "midazolam" });
    expect(r.filter((x) => x.name === "midazolam")).toHaveLength(1);
    expect(r[0].name).toBe("midazolam");
  });

  it("works with no order in PickCheck mode", () => {
    const r = search("ve", { mode: "pickcheck" });
    expect(r[0].name).toBe("vecuronium");
    expect(r[0].ordered).toBe(false);
  });
});

describe("checkPick", () => {
  it("stops a look-alike and names both with tall man letters", () => {
    const r = checkPick("hydroxyzine", "hydralazine");
    expect(r.verdict).toBe("stop");
    expect(r.reasons.find((x) => x.code === "lookalike")?.text).toBe(
      "These names look alike: hydrOXYzine and hydrALAZINE.",
    );
  });

  it("stops a look-alike in the same class without a class reason", () => {
    const r = checkPick("cefazolin", "cefoxitin");
    expect(r.verdict).toBe("stop");
    expect(codes(r)).toContain("lookalike");
    expect(codes(r)).not.toContain("class");
  });

  it("flags a high-alert pick even when the order is also high alert", () => {
    const r = checkPick("hydromorphone", "morphine");
    expect(codes(r)).toEqual(["not_ordered", "lookalike", "high_alert"]);
  });

  it("finds look-alikes inside a combination product", () => {
    const r = checkPick("oxycodone", "hydrocodone and acetaminophen");
    expect(codes(r)).toContain("lookalike");
  });

  it("always stops a different drug, even with no specific reason", () => {
    const r = checkPick("amoxicillin", "ampicillin");
    expect(r.verdict).toBe("stop");
    expect(r.reasons[0].code).toBe("not_ordered");
  });

  it("handles names that are not in the FDA data, like brand names", () => {
    const r = checkPick("Celebrex", "Celexa");
    expect(r.verdict).toBe("stop");
    expect(codes(r)).toContain("lookalike");
  });

  it("keeps reason text short", () => {
    for (const [o, p] of [["midazolam", "vecuronium"], ["hydroxyzine", "hydralazine"], ["heparin", "insulin human"]]) {
      for (const reason of checkPick(o, p).reasons) {
        expect(reason.text.split(" ").length).toBeLessThanOrEqual(16);
      }
    }
  });

  it("is deterministic", () => {
    expect(checkPick("midazolam", "vecuronium")).toEqual(checkPick("midazolam", "vecuronium"));
  });
});

describe("override", () => {
  it("needs a typed reason and a second person's initials", () => {
    const pc = fresh();
    const stop = pc.checkPick("midazolam", "vecuronium");
    expect(pc.override(stop, { reason: "", secondPerson: "AB" })).toMatchObject({ ok: false });
    expect(pc.override(stop, { reason: "Anesthesia asked for it", secondPerson: "" })).toMatchObject({ ok: false });
    expect(pc.override(stop, { reason: "Anesthesia asked for it", secondPerson: "A1" })).toMatchObject({ ok: false });
    expect(pc.audit).toHaveLength(0);
  });

  it("records an accepted override in the audit list", () => {
    const pc = fresh();
    const stop = pc.checkPick("midazolam", "vecuronium");
    const r = pc.override(stop, { reason: "Intubation in room 12", secondPerson: "jd" });
    expect(r.ok).toBe(true);
    expect(pc.audit).toEqual([
      {
        time: "2026-11-26T12:00:00.000Z",
        order: "midazolam",
        picked: "vecuronium",
        reasons: ["not_ordered", "class", "high_alert"],
        reason: "Intubation in room 12",
        secondPerson: "JD",
      },
    ]);
  });

  it("refuses to override a pick that already matches", () => {
    const pc = fresh();
    const ok = pc.checkPick("midazolam", "midazolam");
    expect(pc.override(ok, { reason: "no reason", secondPerson: "AB" })).toMatchObject({ ok: false });
  });
});

describe("data helpers", () => {
  it("normalizes salts but keeps salts that are the drug", () => {
    expect(normalizeName("Vecuronium Bromide")).toBe("vecuronium");
    expect(normalizeName("heparin sodium")).toBe("heparin");
    expect(normalizeName("potassium chloride")).toBe("potassium chloride");
    expect(normalizeName("magnesium sulfate heptahydrate")).toBe("magnesium sulfate");
    expect(normalizeName("acetaminophen and hydrocodone bitartrate")).toBe("acetaminophen and hydrocodone");
    expect(normalizeName("hydrocodone bitartrate and acetaminophen")).toBe("acetaminophen and hydrocodone");
  });

  it("knows the main high-alert classes", () => {
    expect(isHighAlert("vecuronium")?.id).toBe("neuromuscular-blockers");
    expect(isHighAlert("insulin glargine")?.id).toBe("insulin");
    expect(isHighAlert("heparin")?.id).toBe("anticoagulants");
    expect(isHighAlert("fentanyl")?.id).toBe("opioids");
    expect(isHighAlert("potassium chloride")).not.toBeNull();
    expect(isHighAlert("acetaminophen")).toBeNull();
    expect(isHighAlert("loperamide")).toBeNull();
    expect(isHighAlert("tranexamic acid")?.id).toBe("tranexamic-acid-injection");
  });

  it("only flags IV-only classes for drugs with an IV form", () => {
    // Oral benzodiazepines are not on the IV sedation line.
    expect(isHighAlert("alprazolam")).toBeNull();
    expect(isHighAlert("lorazepam")?.id).toBe("moderate-sedation-iv");
  });

  it("writes class names in plain words", () => {
    expect(classPhrase("Benzodiazepine")).toBe("a benzodiazepine");
    expect(classPhrase("Opioid Agonist")).toBe("an opioid agonist");
    expect(classPhrase("GLP-1 Receptor Agonist")).toBe("a GLP-1 receptor agonist");
  });

  it("shows tall man letters for combination products", () => {
    expect(displayName("acetaminophen and hydrocodone")).toBe("acetaminophen and HYDROcodone");
  });

  it("has no em or en dashes in any data file", () => {
    const all = JSON.stringify(data);
    expect(/[\u2013\u2014]/.test(all)).toBe(false);
  });
});
