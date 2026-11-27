import { describe, expect, it } from "vitest";
import { CONFIG, catalog, explainIntent, inferIntent, oneEditApart, orderStateLine } from "../src/core/guard";
import { order, parse, patient, scanPatient } from "./helpers";

describe("oneEditApart", () => {
  it.each([
    ["versed", "versed"],
    ["versad", "versed"], // one letter changed
    ["versd", "versed"], // one letter missing
    ["verssed", "versed"], // one letter extra
    ["vresed", "versed"], // two neighbours swapped
    ["mdia", "mida"],
    ["a", ""],
  ])("%j and %j are one edit apart (or the same)", (a, b) => {
    expect(oneEditApart(a, b)).toBe(true);
    expect(oneEditApart(b, a)).toBe(true);
  });

  it.each([
    ["versed", "vecuro"],
    ["vrsaed", "versed"],
    ["ve", "versed"],
    ["versed", "vistaril"],
    ["abcd", "badc"],
    ["midaz", "mdiza"],
  ])("%j and %j are not", (a, b) => {
    expect(oneEditApart(a, b)).toBe(false);
  });
});

describe("intent on the scenario patient", () => {
  const p = scanPatient();

  it.each(["v", "ve", "ver", "vers", "verse", "versed", "VERSED", " versed "])("typing %j suggests midazolam, through the brand Versed", (typed) => {
    const i = inferIntent(typed, p, catalog);
    expect(i.best).toMatchObject({ drug: "midazolam", match: "brand", matchedName: "versed", brand: "versed" });
    expect(i.sure).toBe(true);
    expect(i.message).toBe("Did you mean midazolam (Versed)? It is on this patient's orders, waiting for pharmacist review.");
  });

  it.each(["m", "mi", "mid", "mida", "midaz", "midazolam"])("typing %j suggests midazolam, through the generic name", (typed) => {
    expect(inferIntent(typed, p, catalog).best).toMatchObject({ drug: "midazolam", match: "generic" });
  });

  it.each([
    ["versad", "typo"],
    ["vresed", "typo"],
    ["versd", "typo"],
    ["midazolan", "typo"],
    ["midzolam", "typo"],
  ])("typing %j (a slip) still suggests midazolam", (typed, match) => {
    expect(inferIntent(typed, p, catalog).best).toMatchObject({ drug: "midazolam", match });
  });

  it("explains the suggestion in one sentence", () => {
    expect(explainIntent(inferIntent("ve", p, catalog), catalog)).toBe('You typed "ve". Versed is a brand name of midazolam.');
    expect(explainIntent(inferIntent("mi", p, catalog), catalog)).toBe('You typed "mi". That is the start of midazolam.');
    expect(explainIntent(inferIntent("versad", p, catalog), catalog)).toBe('You typed "versad". That is one letter away from Versed.');
    expect(explainIntent(inferIntent("zz", p, catalog), catalog)).toBeNull();
    expect(explainIntent(null, catalog)).toBeNull();
  });

  it.each(["zz", "x", "vecur", "que", "morph"])("typing %j suggests nothing: no order matches", (typed) => {
    const i = inferIntent(typed, p, catalog);
    expect(i.best).toBeNull();
    expect(i.message).toBeNull();
    expect(i.candidates).toEqual([]);
  });

  it.each(["", "   "])("nothing typed (%j), nothing suggested", (typed) => {
    expect(inferIntent(typed, p, catalog).best).toBeNull();
  });

  it("no patient, nothing suggested", () => {
    expect(inferIntent("ve", null, catalog).best).toBeNull();
  });

  it("a checked order is suggested too, and the line says so", () => {
    const i = inferIntent("ond", p, catalog);
    expect(i.best?.drug).toBe("ondansetron");
    expect(i.message).toBe("Did you mean ondansetron (Zofran)? It is on this patient's orders.");
  });

  it("the points add up, and come from the config", () => {
    const c = inferIntent("ve", p, catalog).best!;
    expect(c.points.match).toBe(CONFIG.intent.points.brandPrefix);
    expect(c.points.status).toBe(CONFIG.intent.status.pending);
    expect(c.score).toBe(c.points.match + c.points.status + c.points.closeness);
    const longer = inferIntent("versed", p, catalog).best!;
    expect(longer.points.closeness).toBeGreaterThan(c.points.closeness);
  });
});

describe("intent with several orders in play", () => {
  it("prefers the order still waiting for review over a checked one", () => {
    // Ben has hydroxyzine waiting and hydromorphone checked. Both start with "hydr".
    const i = inferIntent("hydr", patient("pt-02-hip.json"), catalog);
    expect(i.candidates.map((c) => c.drug)).toEqual(["hydroxyzine", "hydromorphone"]);
    expect(i.best?.order.verified).toBe(false);
  });

  it("says it is unsure when two orders are equally likely", () => {
    // Two checked insulin orders: nothing tells them apart at "ins".
    const i = inferIntent("ins", patient("pt-05-sugar.json"), catalog);
    expect(i.candidates.length).toBe(2);
    expect(i.sure).toBe(false);
    expect(i.message).toMatch(/^Did you mean insulin .+ or insulin .+\? Both are on this patient's orders\.$/);
  });

  it("more letters settle it", () => {
    const i = inferIntent("insulin g", patient("pt-05-sugar.json"), catalog);
    expect(i.best).toMatchObject({ drug: "insulin glargine", match: "generic" });
    // "insulin g" is one letter away from "insulin l", so lispro stays on the list, well behind.
    expect(i.candidates.map((c) => c.match)).toEqual(["generic", "typo"]);
    expect(i.sure).toBe(true);
  });

  it("an order on hold can be suggested, and the line says it is on hold", () => {
    const i = inferIntent("warf", patient("pt-03-heart.json"), catalog);
    expect(i.best?.drug).toBe("warfarin");
    expect(i.message).toContain("but on hold");
    expect(orderStateLine(i.best!.order)).toBe("It is on this patient's orders, but on hold.");
  });

  it("a stopped order is never suggested", () => {
    expect(inferIntent("keto", patient("pt-02-hip.json"), catalog).best).toBeNull();
    expect(inferIntent("glip", patient("pt-05-sugar.json"), catalog).best).toBeNull();
  });

  it("an order that could not be named is never suggested", () => {
    expect(inferIntent("magic", patient("pt-06-child.json"), catalog).best).toBeNull();
  });

  it("finds a combination by its brand or by one ingredient", () => {
    const hip = patient("pt-02-hip.json");
    expect(inferIntent("perc", hip, catalog).best).toMatchObject({ drug: "acetaminophen and oxycodone", match: "brand" });
    expect(inferIntent("oxyc", hip, catalog).best).toMatchObject({ drug: "acetaminophen and oxycodone", match: "ingredient" });
    expect(explainIntent(inferIntent("oxyc", hip, catalog), catalog)).toBe('You typed "oxyc". Acetaminophen and oxyCODONE has oxycodone in it.');
  });

  it("the same drug ordered twice gives one suggestion, from its best order", () => {
    const p = parse([order({ id: "a", code: "6960", verified: true }), order({ id: "b", code: "6960", verified: false }, 2)]);
    const i = inferIntent("mid", p, catalog);
    expect(i.candidates).toHaveLength(1);
    expect(i.best?.order.id).toBe("b");
  });

  it("uses the brand written on the order even when the catalog does not list it for that drug", () => {
    const p = parse([order({ code: "6960", text: "Versed" })]);
    expect(inferIntent("vers", p, catalog).best?.brand).toBe("versed");
  });

  it("short text is never fuzzy matched", () => {
    // "mdi" is 3 letters: below the fuzzy length in the config.
    expect(CONFIG.intent.fuzzyMinLength).toBeGreaterThan(3);
    expect(inferIntent("mdi", scanPatient(), catalog).best).toBeNull();
  });
});
