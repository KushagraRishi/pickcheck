// Reading a drug list from text.
import { describe, expect, it } from "vitest";
import { parseCsv, parseList } from "../src/core/formulary/parse.ts";

describe("parseCsv", () => {
  it("splits plain rows and cells", () => {
    expect(parseCsv("a,b\nc,d\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
  it("keeps commas inside quotes", () => {
    expect(parseCsv('"SOLN,ORAL",x\n')).toEqual([["SOLN,ORAL", "x"]]);
  });
  it("reads doubled quotes as one quote", () => {
    expect(parseCsv('"say ""hi""",b')).toEqual([['say "hi"', "b"]]);
  });
  it("keeps a line break inside quotes", () => {
    expect(parseCsv('"a\nb",c\n')).toEqual([["a\nb", "c"]]);
  });
  it("handles Windows line endings", () => {
    expect(parseCsv("a,b\r\nc,d\r\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
  it("does not need a final newline", () => {
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
  });
  it("drops a byte order mark", () => {
    expect(parseCsv("﻿drug\nx")[0][0]).toBe("drug");
  });
  it("gives no rows for empty text", () => {
    expect(parseCsv("")).toEqual([]);
  });
});

describe("parseList", () => {
  it("finds the drug column by its header", () => {
    const r = parseList("va_class,drug,dosage_form\nAM800,ABACAVIR,TAB\n");
    expect(r.column).toBe("drug");
    expect(r.entries).toEqual([{ raw: "ABACAVIR", form: "TAB", group: "AM800", line: 2 }]);
  });
  it("accepts the headers generic, name and medication", () => {
    for (const h of ["Generic", "Drug Name", "NAME", "Medication"]) {
      expect(parseList(`${h}\nx drug\n`).entries[0].raw).toBe("x drug");
    }
  });
  it("reads one name per line when there is no header", () => {
    const r = parseList("heparin\nwarfarin\n");
    expect(r.column).toBeNull();
    expect(r.entries.map((e) => e.raw)).toEqual(["heparin", "warfarin"]);
  });
  it("takes the first column when there is no header", () => {
    expect(parseList("heparin,10\nwarfarin,5\n").entries.map((e) => e.raw)).toEqual(["heparin", "warfarin"]);
  });
  it("skips empty names and says so", () => {
    const r = parseList("drug\nheparin\n\n,x\n");
    expect(r.entries).toHaveLength(1);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0].why).toBe("no name");
  });
  it("trims and squeezes spaces", () => {
    expect(parseList("drug\n  heparin   sodium \n").entries[0].raw).toBe("heparin sodium");
  });
  it("gives no entries for an empty file", () => {
    expect(parseList("").entries).toEqual([]);
    expect(parseList("\n\n").entries).toEqual([]);
  });
  it("numbers lines like the file when there is a header", () => {
    expect(parseList("drug\na\nb\n").entries.map((e) => e.line)).toEqual([2, 3]);
  });
  it("numbers lines from 1 when there is no header", () => {
    expect(parseList("a\nb\n").entries.map((e) => e.line)).toEqual([1, 2]);
  });
  it("leaves out form and group when the columns are missing", () => {
    expect(parseList("drug\nheparin\n").entries[0]).toEqual({ raw: "heparin", line: 2 });
  });
  it("copes with a header row that has extra columns", () => {
    const r = parseList("id,generic,class\n1,Heparin,AN\n2,Warfarin,AN\n");
    expect(r.entries.map((e) => e.raw)).toEqual(["Heparin", "Warfarin"]);
    expect(r.entries[0].group).toBe("AN");
  });
});
