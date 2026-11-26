// The confusion engine in TypeScript: measures (checked against values
// printed in Kondrak and Dorr, COLING 2004, Tables 2 and 4), the scorer and
// the public API.
import { describe, expect, it } from "vitest";
import {
  MODEL,
  UNIVERSE,
  UNIVERSE_NAMES,
  confusability,
  measures as M,
  neighbors,
  reasons,
  scorer,
} from "../src/core/confusability/index.ts";

const P = MODEL.phonetics;
const editexT = M.editexTable(P.editex_groups);
const phonRules = M.compileRules(P.phoneme_rules);
const metaRules = M.compileRules(P.metaphone_rules);
const sdx = (w: string) => M.soundex(w, P.soundex_codes);
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const phonIdx = (w: string) => [...M.applyRules(w, phonRules)].map((c) => P.aline.phonemes.indexOf(c));

// pair, EDIT, NED, LCSR, BIGRAM, TRIGRAM-2B, SOUNDEX, EDITEX, BI-SIM, TRI-SIM
const TABLE2: [string, string, number, number, number, number, number, number, number, number, number][] = [
  ["zantac", "xanax", 3, 0.5, 0.5, 0.222, 0.0, 3, 5, 0.417, 0.333],
  ["zantac", "contac", 2, 0.333, 0.667, 0.6, 0.333, 1, 2, 0.583, 0.5],
  ["xanax", "contac", 4, 0.667, 0.333, 0.0, 0.0, 3, 7, 0.25, 0.167],
];

describe("measures match Kondrak and Dorr (2004), Table 2", () => {
  for (const [a, b, edit, ned, lcsr, bigram, tri2b, soundex, editex, bisim, trisim] of TABLE2) {
    it(`${a} / ${b}: EDIT ${edit}`, () => expect(M.levenshtein(a, b)).toBe(edit));
    it(`${a} / ${b}: NED ${ned}`, () => expect(round(M.levenshtein(a, b) / 6, 3)).toBe(ned));
    it(`${a} / ${b}: LCSR ${lcsr}`, () => expect(round(M.lcsLen(a, b) / 6, 3)).toBe(lcsr));
    it(`${a} / ${b}: BIGRAM ${bigram}`, () => expect(round(M.ngramDice(a, b, 2), 3)).toBe(bigram));
    it(`${a} / ${b}: TRIGRAM-2B ${tri2b}`, () => expect(round(M.ngramDice(a, b, 3, 2), 3)).toBe(tri2b));
    it(`${a} / ${b}: SOUNDEX ${soundex}`, () => expect(M.levenshtein(sdx(a), sdx(b))).toBe(soundex));
    it(`${a} / ${b}: EDITEX ${editex}`, () => expect(M.editex(a, b, editexT)).toBe(editex));
    it(`${a} / ${b}: BI-SIM ${bisim}`, () => expect(round(M.nsim(a, b, 2), 3)).toBe(bisim));
    it(`${a} / ${b}: TRI-SIM ${trisim}`, () => expect(round(M.nsim(a, b, 3), 3)).toBe(trisim));
  }
});

describe("BI-SIM matches Kondrak and Dorr (2004), Table 4 (neighbours of Toradol)", () => {
  const TABLE4: [string, number][] = [
    ["tramadol", 0.6875], ["tobradex", 0.625], ["torecan", 0.5714], ["stadol", 0.5714],
    ["torsemide", 0.5], ["theraflu", 0.5], ["tegretol", 0.5], ["taxol", 0.5],
  ];
  for (const [name, score] of TABLE4) {
    it(`toradol / ${name}: ${score}`, () => expect(round(M.nsim("toradol", name, 2), 4)).toBe(score));
  }
});

describe("spelling measures", () => {
  it("nameKey keeps letters only", () => {
    expect(M.nameKey("Toprol-XL 25")).toBe("toprolxl");
    expect(M.nameKey("hydrOXYzine")).toBe("hydroxyzine");
    expect(M.nameKey("68Ga-DOTATATE")).toBe("gadotatate");
  });
  it("levenshtein known values", () => {
    expect(M.levenshtein("kitten", "sitting")).toBe(3);
    expect(M.levenshtein("", "abc")).toBe(3);
    expect(M.levenshtein("abc", "abc")).toBe(0);
  });
  it("damerau counts a swap as one step", () => {
    expect(M.damerau("abcd", "acbd")).toBe(1);
    expect(M.damerau("ca", "abc")).toBe(3);
    expect(M.damerau("", "ab")).toBe(2);
  });
  it("longest common subsequence", () => {
    expect(M.lcsLen("abcbdab", "bdcaba")).toBe(4);
    expect(M.lcsLen("abc", "xyz")).toBe(0);
  });
  it("shared prefix and suffix", () => {
    expect(M.commonPrefix("hydroxyzine", "hydralazine")).toBe(4);
    expect(M.commonSuffix("hydroxyzine", "hydralazine")).toBe(4);
    expect(M.commonPrefix("", "abc")).toBe(0);
  });
  it("jaro-winkler matches Winkler's examples", () => {
    expect(round(M.jaroWinkler("martha", "marhta"), 4)).toBe(0.9611);
    expect(round(M.jaroWinkler("dixon", "dicksonx"), 4)).toBe(0.8133);
    expect(round(M.jaroWinkler("dwayne", "duane"), 4)).toBe(0.84);
    expect(M.jaro("", "")).toBe(1);
    expect(M.jaro("", "a")).toBe(0);
  });
  it("plain bigrams fail on Verelan and Virilon, BI-SIM does not", () => {
    expect(M.ngramDice("verelan", "virilon", 2)).toBe(0);
    expect(M.nsim("verelan", "virilon", 2)).toBeGreaterThan(0.5);
  });
  it("BI-SIM is 1 only for identical words", () => {
    expect(M.nsim("xanex", "xanex", 2)).toBe(1);
    expect(M.nsim("xanex", "nexan", 2)).toBeLessThan(1);
    expect(M.nsim("abc", "xyz", 2)).toBe(0);
    expect(M.nsim("", "abc", 2)).toBe(0);
  });
  it("n = 1 gives the LCS ratio", () => {
    expect(M.nsim("amaryl", "amikin", 1)).toBe(M.lcsLen("amaryl", "amikin") / 6);
  });
});

describe("sound measures", () => {
  it("soundex codes", () => {
    expect(sdx("zantac")).toBe("z532");
    expect(sdx("xanax")).toBe("x520");
    expect(sdx("robert")).toBe(sdx("rupert"));
    expect(sdx("")).toBe("0000");
  });
  it("editex: sound-alike letters cost 1, others 2, doubled letters 0", () => {
    expect(M.editex("b", "p", editexT)).toBe(1);
    expect(M.editex("b", "x", editexT)).toBe(2);
    expect(M.editex("celebrex", "cellebrex", editexT)).toBe(0);
  });
  it("letter-to-sound rules", () => {
    const cases: [string, string][] = [
      ["zantac", "zantak"], ["xanax", "zanaks"], ["phenytoin", "fenitoin"], ["celebrex", "selebreks"],
      ["chlorpromazine", "klorpromazin"], ["quinine", "kwinin"], ["morphine", "morfin"],
      ["cyclosporine", "siklosporin"], ["gemcitabine", "Jemsitabin"], ["thiamine", "Tiamin"],
    ];
    for (const [w, p] of cases) expect(M.applyRules(w, phonRules)).toBe(p);
  });
  it("metaphone-style keys", () => {
    expect(M.applyRules("knight", metaRules)).toBe("NT");
    expect(M.applyRules("xanax", metaRules)).toBe("SNKS");
    expect(M.applyRules("phenytoin", metaRules)).toBe(M.applyRules("fenitoin", metaRules));
  });
  it("rule engine: first match wins, unknown letters are skipped", () => {
    const rules = M.compileRules([["ab", "X"], ["a", "A"], ["b", "B"]]);
    expect(M.applyRules("abab", rules)).toBe("XX");
    expect(M.applyRules("ba?a", rules)).toBe("BAA");
  });
  it("ALINE: a word scores its self score against itself", () => {
    for (const w of ["zantac", "vecuronium", "midazolam"]) {
      const p = phonIdx(w);
      expect(M.alineScore(p, p, P.aline)).toBe(M.alineSelf(p, P.aline));
    }
    expect(M.alineSelf(phonIdx("zantac"), P.aline)).toBe(4 * 35 + 2 * 15);
  });
  it("ALINE: symmetric, never negative, sound-alikes beat unrelated names", () => {
    const z = phonIdx("zantac");
    const x = phonIdx("xanax");
    const m = phonIdx("morphine");
    expect(M.alineScore(z, x, P.aline)).toBe(M.alineScore(x, z, P.aline));
    expect(M.alineScore(z, x, P.aline)).toBeGreaterThan(M.alineScore(z, m, P.aline));
    expect(M.alineScore([], z, P.aline)).toBe(0);
  });
  it("ALINE feature table: voicing costs 10, zero on the diagonal", () => {
    const i = (c: string) => P.aline.phonemes.indexOf(c);
    expect(P.aline.delta[i("p")][i("b")]).toBe(10);
    expect(P.aline.delta[i("s")][i("s")]).toBe(0);
    expect(P.aline.delta[i("p")][i("k")]).toBeCloseTo(16, 9);
  });
});

describe("the bundled universe and model", () => {
  it("has more than 5,000 names, each with a kind and a generic", () => {
    expect(UNIVERSE.length).toBeGreaterThan(5000);
    expect(UNIVERSE_NAMES.length).toBe(UNIVERSE.length);
    expect(UNIVERSE.every((r) => (r.kind === "generic" || r.kind === "brand") && r.generics.length > 0)).toBe(true);
  });
  it("knows vecuronium and midazolam as injectables in different classes", () => {
    const v = UNIVERSE.find((r) => r.name === "vecuronium")!;
    const m = UNIVERSE.find((r) => r.name === "midazolam")!;
    expect(v.inj && m.inj).toBe(true);
    expect(v.epc).toContain("Nondepolarizing Neuromuscular Blocker");
    expect(v.epc.some((c) => m.epc.includes(c))).toBe(false);
  });
  it("the model lists every feature it uses, with one weight each", () => {
    expect(MODEL.feature_order.length).toBe(MODEL.name_features.length + MODEL.attr_features.length);
    for (const part of [MODEL.full, MODEL.name_only]) {
      expect(part.coef.length).toBe(part.features.length);
      expect(part.mean.length).toBe(part.features.length);
      expect(part.scale.every((s) => s > 0)).toBe(true);
      expect(part.features.every((f) => MODEL.feature_order.includes(f))).toBe(true);
    }
    expect(MODEL.name_only.features.every((f) => MODEL.name_features.includes(f))).toBe(true);
  });
});

describe("confusability(a, b)", () => {
  it("returns a score between 0 and 1 with parts", () => {
    const r = confusability("hydroxyzine", "hydralazine");
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThan(1);
    expect(Object.keys(r.parts).sort()).toEqual([...MODEL.full.features].sort());
  });
  it("is symmetric and ignores case, spaces and tall man letters", () => {
    const x = confusability("hydroxyzine", "hydralazine").score;
    expect(confusability("hydralazine", "hydroxyzine").score).toBe(x);
    expect(confusability("hydrOXYzine", "hydrALAZINE").score).toBe(x);
    expect(confusability(" Hydroxyzine ", "HYDRALAZINE").score).toBe(x);
  });
  it("the parts add up to the score", () => {
    const r = confusability("celecoxib", "citalopram");
    const z = MODEL.full.intercept + Object.values(r.parts).reduce((s, v) => s + v, 0);
    expect(1 / (1 + Math.exp(-z))).toBeCloseTo(r.score, 12);
  });
  it("known look-alike pairs score higher than unrelated pairs", () => {
    const alike: [string, string][] = [
      ["hydroxyzine", "hydralazine"], ["vinblastine", "vincristine"], ["cisplatin", "carboplatin"],
      ["clonidine", "clonazepam"], ["dopamine", "dobutamine"], ["glipizide", "glyburide"],
    ];
    const unrelated: [string, string][] = [
      ["hydroxyzine", "warfarin"], ["vinblastine", "metformin"], ["cisplatin", "lisinopril"],
      ["clonidine", "insulin glargine"], ["dopamine", "amoxicillin"], ["glipizide", "vancomycin"],
    ];
    const low = Math.min(...alike.map(([a, b]) => confusability(a, b).score));
    const high = Math.max(...unrelated.map(([a, b]) => confusability(a, b).score));
    expect(low).toBeGreaterThan(high);
  });
  it("places look-alikes in the top 1% of random pairs", () => {
    expect(confusability("hydroxyzine", "hydralazine").percentile).toBeGreaterThan(99);
    expect(confusability("vinblastine", "vincristine").percentile).toBeGreaterThan(99);
    expect(confusability("vinblastine", "metformin").percentile).toBeLessThan(80);
  });
  it("percentile rises with the score", () => {
    const s = scorer();
    expect(s.percentile(-1e9)).toBe(0);
    expect(s.percentile(1e9)).toBe(100);
    expect(s.percentile(0)).toBeLessThanOrEqual(s.percentile(1));
    expect(MODEL.random_pairs.logit_quantiles.length).toBe(1001);
  });
  it("does not crash on empty or odd input", () => {
    for (const [a, b] of [["", ""], ["", "abc"], ["123", "456"], ["a", "a"], ["   ", "x"]]) {
      const r = confusability(a, b);
      expect(Number.isFinite(r.score)).toBe(true);
    }
  });
  it("names outside the universe get no attribute features", () => {
    const r = confusability("versed", "vecuronium");
    for (const f of MODEL.attr_features) expect(r.features![f]).toBe(0);
  });
  it("names in the universe use their product attributes", () => {
    const r = confusability("midazolam", "vecuronium");
    expect(r.features!.both_injectable).toBe(1);
    expect(r.features!.route_same).toBe(1);
    expect(r.features!.epc_same).toBe(0);
  });
});

describe("reasons", () => {
  it("names the shared letters", () => {
    const why = reasons("hydroxyzine", "hydralazine");
    expect(why).toContain("same first 4 letters");
    expect(why).toContain("same last 4 letters");
  });
  it("names a shared strength and form when there is one", () => {
    const why = reasons("midazolam", "vecuronium");
    expect(why.some((w) => w.startsWith("both come as") && w.includes("injection"))).toBe(true);
    expect(why).toContain("both given intravenous");
  });
  it("names a shared drug class", () => {
    const why = reasons("vecuronium", "rocuronium");
    expect(why.some((w) => w.startsWith("same drug class"))).toBe(true);
  });
  it("says nothing false about names it has no data for", () => {
    const why = reasons("versed", "zzzzz");
    expect(why.some((w) => w.startsWith("both"))).toBe(false);
    expect(why.some((w) => w.startsWith("same first"))).toBe(false);
  });
});

describe("neighbors(name, universe, k)", () => {
  it("returns k names, best first, without the name itself", () => {
    const n = neighbors("hydroxyzine", UNIVERSE_NAMES, 10);
    expect(n.length).toBe(10);
    expect(n.map((x) => x.name)).not.toContain("hydroxyzine");
    for (let i = 1; i < n.length; i++) expect(n[i - 1].score).toBeGreaterThanOrEqual(n[i].score);
    expect(n.every((x) => x.score >= 0 && x.score <= 1)).toBe(true);
  });
  it("finds the classic partner of hydroxyzine", () => {
    expect(neighbors("hydroxyzine", UNIVERSE_NAMES, 10).map((x) => x.name)).toContain("hydralazine");
  });
  it("works on a small custom list and breaks ties by name", () => {
    const n = neighbors("abc", ["abd", "abd", "xyz", "abc"], 5);
    expect(n.map((x) => x.name)).toEqual(["abd", "abd", "xyz"]);
  });
  it("leaves out other names of the same drug unless asked to keep them", () => {
    const brand = UNIVERSE.find((r) => r.kind === "brand" && r.generics.length === 1 && UNIVERSE_NAMES.includes(r.generics[0]))!;
    const generic = brand.generics[0];
    expect(neighbors(brand.name, [generic, "warfarin"], 5).map((x) => x.name)).toEqual(["warfarin"]);
    expect(neighbors(brand.name, [generic, "warfarin"], 5, { keepSameDrug: true }).length).toBe(2);
  });
  it("uses the whole universe by default", () => {
    expect(neighbors("vecuronium").length).toBe(10);
  });
  it("accepts attributes for a name that is not in the universe", () => {
    const midazolam = UNIVERSE.find((r) => r.name === "midazolam")!;
    const plain = neighbors("versed", UNIVERSE_NAMES, 5);
    const withAttrs = neighbors("versed", UNIVERSE_NAMES, 5, { queryAttrs: midazolam });
    expect(plain.length).toBe(5);
    expect(withAttrs.length).toBe(5);
    expect(withAttrs.map((x) => x.name)).not.toContain("midazolam"); // same drug, left out
  });
  it("the fast search gives exactly the list of the brute-force search", () => {
    const s = scorer();
    const queries = ["vecuronium", "midazolam", "versed", "hydroxyzine", "insulin glargine", "zzzz", "a", "", "Toprol-XL",
      "acetaminophen and hydrocodone", "xanax", "celebrex", "68ga-dotatate"];
    for (let i = 0; i < UNIVERSE_NAMES.length; i += 131) queries.push(UNIVERSE_NAMES[i]);
    for (const q of queries) {
      const brute = s.neighborsBruteForce(q, UNIVERSE_NAMES, 37);
      expect(s.neighbors(q, UNIVERSE_NAMES, 37)).toEqual(brute);
      expect(s.neighbors(q, UNIVERSE_NAMES, 10)).toEqual(brute.slice(0, 10));
      expect(s.neighbors(q, UNIVERSE_NAMES, 1)).toEqual(brute.slice(0, 1));
    }
  }, 60_000);
  it("the fast search matches brute force with every option", () => {
    const s = scorer();
    const midazolam = UNIVERSE.find((r) => r.name === "midazolam")!;
    const optionSets = [{ keepSameDrug: true }, { useAttrs: false }, { queryAttrs: midazolam }, { queryAttrs: null }];
    for (const q of ["versed", "cardizem", "midazolam", "vecuronium"]) {
      for (const opts of optionSets) {
        expect(s.neighbors(q, UNIVERSE_NAMES, 10, opts)).toEqual(s.neighborsBruteForce(q, UNIVERSE_NAMES, 10, opts));
      }
    }
  });
  it("the fast search handles k of 0, k above the list size and repeated names", () => {
    const s = scorer();
    expect(s.neighbors("abc", UNIVERSE_NAMES, 0)).toEqual([]);
    const small = ["abd", "abd", "xyz", "abc", "abe"];
    expect(s.neighbors("abc", small, 99)).toEqual(s.neighborsBruteForce("abc", small, 99));
    expect(s.neighbors("abc", small, 2)).toEqual(s.neighborsBruteForce("abc", small, 2));
  });
  it("ranks one name against the whole universe in well under 100 ms", () => {
    const s = scorer();
    neighbors("warm up", UNIVERSE_NAMES, 1); // builds the per-name data once
    const queries = ["vecuronium", "midazolam", "hydroxyzine", "insulin glargine", "versed", "dexmedetomidine"];
    const t0 = performance.now();
    for (const q of queries) s.neighbors(q, UNIVERSE_NAMES, 10);
    const perQuery = (performance.now() - t0) / queries.length;
    expect(perQuery).toBeLessThan(100);
  });
});
