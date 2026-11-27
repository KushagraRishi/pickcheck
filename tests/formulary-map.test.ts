// Matching list names to FDA names.
import { describe, expect, it } from "vitest";
import { catalog } from "../src/core/guard.ts";
import { cleanName, hints, mapList, mapName } from "../src/core/formulary/map.ts";
import type { RawEntry } from "../src/core/formulary/types.ts";

const row = (raw: string, group?: string): RawEntry => ({ raw, group, line: 1 });

describe("cleanName", () => {
  it("lowercases and drops salt words", () => {
    expect(cleanName("AMITRIPTYLINE HCL")).toBe("amitriptyline");
  });
  it("drops forms and OTC marks", () => {
    expect(cleanName("ACETAMINOPHEN LIQUID,ORAL (OTC)")).toBe("acetaminophen");
  });
  it("sorts the ingredients of a combination", () => {
    expect(cleanName("LAMIVUDINE/ABACAVIR")).toBe("abacavir and lamivudine");
  });
  it("spells out NA as sodium and drops it", () => {
    expect(cleanName("AMPICILLIN NA")).toBe("ampicillin");
  });
  it("drops strengths", () => {
    expect(cleanName("FINASTERIDE 5MG")).toBe("finasteride");
    expect(cleanName("LIDOCAINE HCL 2%")).toBe("lidocaine");
  });
  it("keeps a bare number that is part of the name", () => {
    expect(cleanName("DEXTRAN 70")).toBe("dextran 70");
  });
  it("drops text in brackets", () => {
    expect(cleanName("ZOSTER VACCINE (SHINGRIX)")).toBe("zoster vaccine");
  });
  it("gives an empty string for nothing", () => {
    expect(cleanName("")).toBe("");
  });
});

describe("hints", () => {
  it("reads a brand from an EQV note", () => {
    expect(hints("ELTROMBOPAG (EQV-PROMACTA)")).toEqual(["promacta"]);
  });
  it("reads several brands", () => {
    expect(hints("ARIPIPRAZOLE (EQV-ARISTADA/ARISTADA INITIO)")).toEqual(["aristada", "aristada initio"]);
  });
  it("ignores OTC and PF notes", () => {
    expect(hints("ASPIRIN (OTC)")).toEqual([]);
    expect(hints("TRIAMCINOLONE (PF)")).toEqual([]);
  });
  it("gives nothing when there are no brackets", () => {
    expect(hints("HEPARIN")).toEqual([]);
  });
});

describe("mapName", () => {
  it("matches an exact generic name", () => {
    expect(mapName("HEPARIN", catalog)).toMatchObject({ fda: "heparin", method: "exact" });
  });
  it("matches a salt form through the catalog", () => {
    expect(mapName("MIDAZOLAM HCL", catalog)).toMatchObject({ fda: "midazolam", method: "exact" });
  });
  it("matches a combination in any order", () => {
    expect(mapName("LAMIVUDINE/ABACAVIR", catalog)).toMatchObject({ fda: "abacavir and lamivudine", method: "exact" });
  });
  it("matches by the brand in an EQV note", () => {
    expect(mapName("ELTROMBOPAG (EQV-PROMACTA)", catalog)).toMatchObject({ method: "brand" });
  });
  it("accepts an FDA name that is the list name plus one salt word", () => {
    expect(mapName("CANDESARTAN", catalog)).toMatchObject({ fda: "candesartan cilexetil", method: "salt-word" });
  });
  it("refuses when more than one FDA name fits", () => {
    expect(mapName("TRIAMCINOLONE", catalog).fda).toBeNull();
  });
  it("drops a biosimilar suffix", () => {
    expect(mapName("DENOSUMAB-BBDZ", catalog)).toMatchObject({ fda: "denosumab", method: "biosimilar" });
  });
  it("does not map a bare number to a different number", () => {
    expect(mapName("DEXTRAN 70", catalog).fda).toBeNull();
  });
  it("leaves a name it does not know unmapped, with a reason", () => {
    expect(mapName("QUUX WIDGET", catalog)).toEqual({ raw: "QUUX WIDGET", fda: null, method: null, why: "no-match" });
  });
  it("sets a supply aside without trying to match it", () => {
    expect(mapName("GLOVE LATEX", catalog, { supply: true })).toMatchObject({ fda: null, why: "supply" });
  });
});

describe("mapList", () => {
  const rows = [
    row("HEPARIN", "BL110"),
    row("HEPARIN", "BL110"),
    row("MIDAZOLAM HCL", "CN302"),
    row("GLOVE LATEX", "XA100"),
    row("QUUX WIDGET", "ZZ000"),
  ];
  const r = mapList(rows, catalog);
  it("counts distinct names once", () => {
    expect(r.distinct).toBe(4);
  });
  it("counts mapped, supplies and unmapped", () => {
    expect(r.mapped).toBe(2);
    expect(r.supplies).toBe(1);
    expect(r.unmapped.map((m) => m.raw)).toEqual(["QUUX WIDGET"]);
  });
  it("gives one drug per FDA name", () => {
    expect(r.drugs.map((d) => d.name)).toEqual(["heparin", "midazolam"]);
  });
  it("gives the brands a nurse may type", () => {
    expect(r.drugs.find((d) => d.name === "midazolam")!.brands).toContain("versed");
  });
  it("merges rows that map to the same drug", () => {
    const m = mapList([row("DENOSUMAB-BBDZ"), row("DENOSUMAB-ADET")], catalog);
    expect(m.drugs).toHaveLength(1);
    expect(m.drugs[0].raws).toHaveLength(2);
  });
  it("collects forms and classes", () => {
    const m = mapList([{ raw: "HEPARIN", form: "INJ", group: "BL110", line: 1 }, { raw: "HEPARIN", form: "SOLN", group: "BL110", line: 2 }], catalog);
    expect(m.drugs[0].forms).toEqual(["INJ", "SOLN"]);
    expect(m.drugs[0].groups).toEqual(["BL110"]);
  });
  it("sorts drugs by name", () => {
    const m = mapList([row("WARFARIN"), row("HEPARIN")], catalog);
    expect(m.drugs.map((d) => d.name)).toEqual(["heparin", "warfarin"]);
  });
  it("counts mappings by method", () => {
    const m = mapList([row("HEPARIN"), row("CANDESARTAN"), row("DENOSUMAB-BBDZ")], catalog);
    expect(m.byMethod).toEqual({ exact: 1, brand: 0, "salt-word": 1, biosimilar: 1 });
  });
  it("only treats a name as a supply when every row of it is in a supply class", () => {
    const m = mapList([row("HEPARIN", "XA100"), row("HEPARIN", "BL110")], catalog);
    expect(m.supplies).toBe(0);
    expect(m.drugs).toHaveLength(1);
  });
});
