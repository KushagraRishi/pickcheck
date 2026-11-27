// Tall man suggestions, and how they compare with the published FDA and ISMP spellings.
import { describe, expect, it } from "vitest";
import lookalikes from "../data/lookalike-pairs.json";
import { agreementWithLists, suggestTallMan, tallMan, tallManPair } from "../src/core/formulary/tallman.ts";

describe("tallMan (CD3 as ISMP describes it)", () => {
  it("leaves identical names alone", () => {
    expect(tallMan("heparin", "heparin")).toBe("heparin");
  });
  it("is case blind on input", () => {
    expect(tallMan("HEPARIN", "Hepatin")).toBe(tallMan("heparin", "hepatin"));
  });
  it("capitalises from the first pair of dissimilar letters up to the shared ending", () => {
    // "dobutamine" and "dopamine" share "do" at the start and "amine" at the end.
    expect(tallMan("dobutamine", "dopamine")).toBe("doBUTamine");
    expect(tallMan("dopamine", "dobutamine")).toBe("doPamine");
  });
  it("returns the same letters in a different case, never different letters", () => {
    for (const [x, y] of [["vinblastine", "vincristine"], ["hydralazine", "hydroxyzine"], ["fluoxetine", "fluvoxamine"]]) {
      expect(tallMan(x, y).toLowerCase()).toBe(x);
      expect(tallMan(y, x).toLowerCase()).toBe(y);
    }
  });
  it("keeps the shared first letters lowercase", () => {
    const t = tallMan("vinblastine", "vincristine");
    expect(t.startsWith("vin")).toBe(true);
  });
  it("returns shared two or more letters at the end to lowercase", () => {
    const t = tallMan("vinblastine", "vincristine");
    expect(t.endsWith("ine")).toBe(true);
  });
  it("raises the central part when the names share nothing on the right", () => {
    const t = tallMan("abcdefgh", "abxyzklm");
    expect(t).toMatch(/^ab[a-z]*[A-Z]+[a-z]*$/);
  });
  it("raises at most three letters when there is no shared ending", () => {
    const t = tallMan("abcdefghijkl", "abxyzklmnopq");
    expect([...t].filter((c) => c >= "A" && c <= "Z").length).toBeLessThanOrEqual(3);
  });
  it("shows a name that holds the other one by its extra letters", () => {
    expect(tallMan("cisatracurium", "atracurium")).not.toBe("cisatracurium");
  });
  it("does nothing to the shorter name when the longer one starts with it", () => {
    expect(tallMan("atracurium", "atracuriums")).toBe("atracurium");
  });
  it("is deterministic", () => {
    expect(tallMan("fentanyl", "sufentanil")).toBe(tallMan("fentanyl", "sufentanil"));
  });
  it("handles an empty name", () => {
    expect(tallMan("", "x")).toBe("");
  });
});

describe("other readings of the rule", () => {
  it("mid capitalises from the first to the last difference", () => {
    expect(tallMan("acetazolamide", "acetohexamide", "mid")).toBe("acetAZOLamide");
  });
  it("cd3-mid3 raises at most three letters", () => {
    const t = tallMan("acetazolamide", "acetohexamide", "cd3-mid3");
    expect([...t].filter((c) => c >= "A" && c <= "Z").length).toBeLessThanOrEqual(3);
  });
  it("mid and cd3-mid3 raise nothing when one name is inside the other", () => {
    expect(tallMan("atracurium", "atracuriums", "mid")).toBe("atracurium");
  });
});

describe("suggestTallMan", () => {
  it("handles single drugs as whole names", () => {
    expect(suggestTallMan("vinblastine", "vincristine")).toEqual(tallManPair("vinblastine", "vincristine"));
  });
  it("compares combinations on the one ingredient that differs", () => {
    const [a, b] = suggestTallMan("acetaminophen and codeine", "acetaminophen and oxycodone");
    expect(a.startsWith("acetaminophen and ")).toBe(true);
    expect(b.startsWith("acetaminophen and ")).toBe(true);
    expect(a).not.toBe("acetaminophen and codeine");
  });
  it("leaves combinations with several different ingredients as they are", () => {
    expect(suggestTallMan("buprenorphine and naloxone", "bupropion and naltrexone")).toEqual(["buprenorphine and naloxone", "bupropion and naltrexone"]);
  });
  it("leaves a combination next to its own part as it is", () => {
    expect(suggestTallMan("amoxicillin", "amoxicillin and clavulanate")).toEqual(["amoxicillin", "amoxicillin and clavulanate"]);
  });
  it("keeps the ingredient order", () => {
    const [a] = suggestTallMan("acetaminophen and codeine", "acetaminophen and oxycodone");
    expect(a.split(" and ")[0]).toBe("acetaminophen");
  });
});

describe("agreement with the published lists", () => {
  const file = lookalikes as unknown as Parameters<typeof agreementWithLists>[0];
  const cd3 = agreementWithLists(file, "cd3");
  it("compares every side of each single-word listed pair", () => {
    expect(cd3.sides).toBe(2 * cd3.pairs);
    expect(cd3.pairs).toBeGreaterThan(100);
  });
  it("reproduces some published spellings exactly, but not most of them", () => {
    expect(cd3.exact).toBeGreaterThan(0);
    expect(cd3.exact / cd3.sides).toBeLessThan(0.5);
  });
  it("matches the case of most letters", () => {
    expect(cd3.lettersMatching / cd3.letters).toBeGreaterThan(0.6);
  });
  it("counts a pair as exact only when both sides are", () => {
    expect(cd3.bothExact * 2).toBeLessThanOrEqual(cd3.exact);
  });
  it("is the same on a second run", () => {
    expect(agreementWithLists(file, "cd3")).toEqual(cd3);
  });
  it("gives numbers for the other readings too", () => {
    expect(agreementWithLists(file, "mid").sides).toBe(cd3.sides);
    expect(agreementWithLists(file, "cd3-mid3").sides).toBe(cd3.sides);
  });
  it("matches the numbers in logs/formulary.txt", async () => {
    const { readFileSync } = await import("node:fs");
    const log = readFileSync("logs/formulary.txt", "utf8");
    expect(log).toContain(`pair sides reproduced exactly: ${cd3.exact} of ${cd3.sides}`);
  });
});
