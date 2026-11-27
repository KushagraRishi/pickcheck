import { describe, expect, it } from "vitest";
import { brandCase, catalog, catalogData } from "../src/core/guard";

describe("brand names", () => {
  it("Versed is not in the FDA NDC brand list, but is in the old-brand list from Drugs@FDA", () => {
    expect(catalogData.brands.brands["versed"]).toBeUndefined();
    const e = catalogData.legacyBrands.brands.find((b) => b.brand === "versed")!;
    expect(e.generic).toBe("midazolam");
    expect(e.applications).toContain("NDA018654");
  });

  it("every old brand has a Drugs@FDA application number as proof", () => {
    for (const b of catalogData.legacyBrands.brands) {
      expect(b.applications.length, b.brand).toBeGreaterThan(0);
      expect(b.applications[0]).toMatch(/^(NDA|ANDA|BLA)\d+$/);
      expect(catalog.get(b.generic), b.brand).toBeDefined();
    }
  });

  it("every brand points at a generic that exists", () => {
    for (const [brand, g] of Object.entries(catalogData.brands.brands)) {
      for (const generic of Array.isArray(g) ? g : [g]) expect(catalog.get(generic), brand).toBeDefined();
    }
  });

  it("no brand is itself a generic name", () => {
    for (const brand of Object.keys(catalogData.brands.brands)) expect(catalog.drugs.some((d) => d.name === brand), brand).toBe(false);
  });

  it.each([
    ["versed", "midazolam"],
    ["Versed", "midazolam"],
    ["VERSED ", "midazolam"],
    ["norcuron", "vecuronium"],
    ["zemuron", "rocuronium"],
    ["lasix", "furosemide"],
    ["zofran", "ondansetron"],
    ["dilaudid", "hydromorphone"],
    ["percocet", "acetaminophen and oxycodone"],
    ["zosyn", "piperacillin and tazobactam"],
    ["lovenox", "enoxaparin"],
    ["ms contin", "morphine"],
    ["solu-medrol", "methylprednisolone"],
  ])("looking up %j gives %s", (brand, generic) => {
    const hits = catalog.lookup(brand);
    expect(hits[0]?.drug.name).toBe(generic);
    expect(hits[0]?.via).toBe("brand");
  });

  it("a generic name, a salt form and a tall man spelling all find the generic", () => {
    for (const name of ["midazolam", "Midazolam Hydrochloride", "MIDAZOLAM", "vecuronium bromide", "hydrOXYzine"]) {
      expect(catalog.lookup(name)[0]?.via, name).toBe("generic");
    }
  });

  it("an unknown name finds nothing", () => {
    expect(catalog.lookup("notadrug")).toEqual([]);
    expect(catalog.lookup("")).toEqual([]);
  });

  it("a brand that names several generics gives them all", () => {
    const hits = catalog.lookup("xylocaine").map((h) => h.drug.name);
    expect(hits).toContain("lidocaine");
    expect(hits).toContain("epinephrine and lidocaine");
  });

  it("many brands can name one generic, old brand names first", () => {
    const m = catalog.brandsOf("midazolam");
    expect(m[0]).toBe("versed");
    expect(m).toContain("nayzilam");
    expect(catalog.brandsOf("morphine").length).toBeGreaterThan(2);
    expect(catalog.brandsOf("not a drug")).toEqual([]);
  });

  it.each([
    ["midazolam", "versed"],
    ["vecuronium", "norcuron"],
    ["furosemide", "lasix"],
    ["enoxaparin", "lovenox"],
  ])("the brand shown for %s is %s", (generic, brand) => {
    expect(catalog.mainBrand(generic)).toBe(brand);
  });

  it("a drug with no brand has no main brand", () => {
    const none = catalog.drugs.find((d) => catalog.brandsOf(d.name).length === 0)!;
    expect(catalog.mainBrand(none.name)).toBeNull();
    expect(catalog.label(none.name)).toBe(catalog.displayName(none.name));
  });

  it.each([
    ["midazolam", undefined, "midazolam (Versed)"],
    ["midazolam", "nayzilam", "midazolam (Nayzilam)"],
    ["midazolam", null, "midazolam"],
    ["hydroxyzine", "vistaril", "hydrOXYzine (Vistaril)"],
    ["morphine", "ms contin", "morphine (MS Contin)"],
  ] as const)("label(%s, %j) is %s", (generic, brand, label) => {
    expect(catalog.label(generic, brand)).toBe(label);
  });

  it.each([
    ["versed", "Versed"],
    ["ms contin", "MS Contin"],
    ["solu-medrol", "Solu-Medrol"],
    ["bactrim ds", "Bactrim DS"],
    ["k phos", "K Phos"],
  ])("brandCase(%s) is %s", (raw, shown) => {
    expect(brandCase(raw)).toBe(shown);
  });
});

describe("search: today's cabinet against brand-aware", () => {
  it("today: 've' gives vecuronium first, A to Z, and no midazolam", () => {
    const names = catalog.searchToday("ve").map((d) => d.name);
    expect(names[0]).toBe("vecuronium");
    expect([...names].sort()).toEqual(names);
    expect(names).not.toContain("midazolam");
  });

  it("today: 'versed' finds nothing at all", () => {
    expect(catalog.searchToday("versed")).toEqual([]);
    expect(catalog.searchToday("vers")).toEqual([]);
  });

  it("brand-aware: 'versed' finds midazolam, through the brand", () => {
    const hits = catalog.searchNames("versed");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ via: "brand", brand: "versed", legacy: true });
    expect(hits[0].drug.name).toBe("midazolam");
  });

  it("brand-aware: 've' finds both vecuronium and midazolam", () => {
    const names = catalog.searchNames("ve").map((h) => h.drug.name);
    expect(names).toContain("vecuronium");
    expect(names).toContain("midazolam");
  });

  it("brand-aware finds everything today's search finds", () => {
    for (const q of ["ve", "mi", "hydr", "pred", "in", "a", "zz"]) {
      const today = catalog.searchToday(q).map((d) => d.name);
      const aware = new Set(catalog.searchNames(q).map((h) => h.drug.name));
      for (const n of today) expect(aware.has(n), `${q}: ${n}`).toBe(true);
    }
  });

  it("brand-aware finds a combination by any of its ingredients", () => {
    const hits = catalog.searchNames("oxycod");
    expect(hits.find((h) => h.drug.name === "oxycodone")?.via).toBe("generic");
    expect(hits.find((h) => h.drug.name === "acetaminophen and oxycodone")?.via).toBe("ingredient");
    expect(catalog.searchToday("oxycod").map((d) => d.name)).not.toContain("acetaminophen and oxycodone");
  });

  it("a name match keeps the brand that also matched", () => {
    // "lev" starts levetiracetam, and nothing else is needed; "kep" only finds it through Keppra.
    expect(catalog.searchNames("kep").find((h) => h.drug.name === "levetiracetam")).toMatchObject({ via: "brand", brand: "keppra" });
    expect(catalog.searchNames("lev").find((h) => h.drug.name === "levetiracetam")?.via).toBe("generic");
  });

  it.each(["", "  ", "\t"])("an empty search (%j) finds nothing", (q) => {
    expect(catalog.searchToday(q)).toEqual([]);
    expect(catalog.searchNames(q)).toEqual([]);
  });

  it("search ignores capitals and extra spaces", () => {
    const a = catalog.searchNames("VERSED").map((h) => h.drug.name);
    const b = catalog.searchNames("  versed ").map((h) => h.drug.name);
    expect(a).toEqual(["midazolam"]);
    expect(b).toEqual(a);
  });

  it("each drug appears once, however many of its brands match", () => {
    const names = catalog.searchNames("in").map((h) => h.drug.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("free text", () => {
  it.each([
    ["Versed 2 mg IV", "midazolam", "brand"],
    ["midazolam 1 MG/ML Injectable Solution", "midazolam", "generic"],
    ["2 ML midazolam 5 MG/ML Prefilled Syringe", "midazolam", "generic"],
    ["midazolam 50 MG/ML Nasal Spray [Nayzilam]", "midazolam", "brand"],
    ["Midazolam HCl 2 mg/2 mL injection", "midazolam", "generic"],
    ["VECURONIUM BROMIDE 10 MG", "vecuronium", "generic"],
    ["heparin sodium 5000 units subcut", "heparin", "generic"],
    ["potassium chloride 20 mEq oral", "potassium chloride", "generic"],
    ["insulin glargine 20 units", "insulin glargine", "generic"],
    ["MS Contin 15 mg", "morphine", "brand"],
    ["Solu-Medrol 125 mg IV", "methylprednisolone", "brand"],
    ["acetaminophen 325 MG / oxycodone 5 MG Oral Tablet", "acetaminophen and oxycodone", "generic"],
    ["piperacillin / tazobactam (Zosyn)", "piperacillin and tazobactam", "generic"],
  ])("%j is %s (%s)", (text, generic, via) => {
    expect(catalog.resolveText(text)).toMatchObject({ drug: { name: generic }, via });
  });

  it.each(["", "5 mg IV", "banana", "take with food", "12345"])("%j names no drug", (text) => {
    expect(catalog.resolveText(text)).toBeNull();
  });

  it("a brand that names several generics is not guessed from text", () => {
    expect(catalog.resolveText("xylocaine 1%")).toBeNull();
  });
});

describe("RxNorm codes", () => {
  it.each([
    ["6960", "midazolam"],
    ["71535", "vecuronium"],
    ["7052", "morphine"],
    ["214183", "acetaminophen and oxycodone"],
  ])("RxCUI %s is %s", (code, generic) => {
    expect(catalog.fromRxnorm(code)?.name).toBe(generic);
  });

  it("an unknown code gives nothing", () => {
    expect(catalog.fromRxnorm("0")).toBeUndefined();
    expect(catalog.fromRxnorm("")).toBeUndefined();
  });

  it("every code in the file points at a generic that exists", () => {
    for (const [code, name] of Object.entries(catalogData.rxnorm!)) {
      expect(code).toMatch(/^\d+$/);
      expect(catalog.get(name), code).toBeDefined();
    }
  });
});
