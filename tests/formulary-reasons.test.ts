// The plain reasons behind a pair's score.
import { describe, expect, it } from "vitest";
import { confusability, scorer } from "../src/core/confusability/index.ts";
import { explainPair, sharesIngredient } from "../src/core/formulary/reasons.ts";

const why = (a: string, b: string) => {
  const d = confusability(a, b);
  return explainPair(a, b, { parts: d.parts, features: d.features ?? {} }, scorer());
};
const keys = (a: string, b: string) => why(a, b).map((r) => r.key);

describe("explainPair", () => {
  it("says same first letters for names that start alike", () => {
    expect(why("prednisolone", "prednisone").find((r) => r.key === "first-letters")!.text).toBe("same first 8 letters");
  });
  it("says same last letters for names that end alike", () => {
    expect(why("rocuronium", "vecuronium").find((r) => r.key === "last-letters")!.text).toBe("same last 8 letters");
  });
  it("does not say same first letters when they do not share any", () => {
    expect(keys("rocuronium", "vecuronium")).not.toContain("first-letters");
  });
  it("says same first letter for a single shared first letter", () => {
    const t = why("amoxicillin", "azithromycin").find((r) => r.key === "first-letters");
    expect(t?.text).toBe("same first letter");
  });
  it("names the shared strength, form and route when both drugs have them", () => {
    const texts = why("rocuronium", "vecuronium").map((r) => r.text).join(" | ");
    expect(texts).toMatch(/same form \(injection/);
    expect(texts).toMatch(/same route \(intravenous\)/);
  });
  it("names the shared drug class", () => {
    expect(why("prednisolone", "prednisone").some((r) => r.key === "class" && /Corticosteroid/.test(r.text))).toBe(true);
  });
  it("lists no product reasons when a drug has no product data", () => {
    const k = keys("zzyzxol", "zzyzxal");
    for (const bad of ["strength", "form", "route", "class"]) expect(k).not.toContain(bad);
  });
  it("lists nothing for names with nothing in common", () => {
    expect(why("warfarin", "metformin").filter((r) => r.key === "first-letters" || r.key === "last-letters")).toEqual([]);
  });
  it("gives each reason once", () => {
    const k = keys("prednisolone", "prednisone");
    expect(new Set(k).size).toBe(k.length);
  });
  it("is the same in both directions", () => {
    expect(why("rocuronium", "vecuronium").map((r) => r.text).sort()).toEqual(why("vecuronium", "rocuronium").map((r) => r.text).sort());
  });
  it("orders by how much each reason pushes the score", () => {
    const r = why("prednisolone", "prednisone");
    const d = confusability("prednisolone", "prednisone");
    const w = (key: string) => {
      const map: Record<string, string[]> = { "first-letters": ["prefix", "prefix_cap4", "first_match"], sound: ["aline", "editex_sim", "soundex_sim", "metaphone_match", "metaphone_sim"] };
      return (map[key] ?? []).reduce((t, f) => t + Math.max(0, d.parts[f] ?? 0), 0);
    };
    const i = r.findIndex((x) => x.key === "sound");
    const j = r.findIndex((x) => x.key === "first-letters");
    expect(w("sound") >= w("first-letters") ? i < j : j < i).toBe(true);
  });
});

describe("sharesIngredient", () => {
  it("is true for a drug and a combination that holds it", () => {
    expect(sharesIngredient("amoxicillin", "amoxicillin and clavulanate")).toBe(true);
  });
  it("is true for two combinations with one ingredient in common", () => {
    expect(sharesIngredient("acetaminophen and codeine", "acetaminophen and oxycodone")).toBe(true);
  });
  it("is false for different drugs", () => {
    expect(sharesIngredient("prednisolone", "prednisone")).toBe(false);
  });
  it("ignores case", () => {
    expect(sharesIngredient("Amoxicillin", "AMOXICILLIN and clavulanate")).toBe(true);
  });
});
