// The words on the screen: no long dashes anywhere, and short plain sentences.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONFIG, SOFT_REASONS, catalog, checkDose, evaluatePick, indicationsFor, overrideSearch } from "../src/core/guard";
import { bundleFiles, patient } from "./helpers";

const ROOT = join(__dirname, "..");
const LONG_DASH = /[–—]/;

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${name.name}`;
    if (name.isDirectory()) {
      // The trained name model is another team member's code and has its own tests.
      if (rel === "src/core/confusability") continue;
      filesUnder(rel, out);
    } else if (/\.(ts|css|html|mjs|md|json)$/.test(name.name)) out.push(rel);
  }
  return out;
}

describe("no em or en dashes", () => {
  const files = ["index.html", "README.md", "LIMITS.md", "public/test-barcodes.html", "data/SOURCES.md", ...filesUnder("src"), ...filesUnder("scripts"), ...filesUnder("data/fhir")];

  it.each(files)("%s", (file) => {
    const text = readFileSync(join(ROOT, file), "utf8");
    const line = text.split("\n").findIndex((l) => LONG_DASH.test(l));
    expect(line, line >= 0 ? `line ${line + 1}: ${text.split("\n")[line].trim().slice(0, 80)}` : "").toBe(-1);
  });

  it.each(["brand.txt", "intent.txt", "barcode.txt", "dose.txt"])("logs/%s", (file) => {
    expect(LONG_DASH.test(readFileSync(join(ROOT, "logs", file), "utf8"))).toBe(false);
  });
});

describe("every sentence the engine can say is short and plain", () => {
  const sentences = new Set<string>();
  for (const file of bundleFiles()) {
    const p = patient(file);
    for (const typed of ["ve", "mi", "hydr", "pred", "in", "mo", "he", "war"]) {
      const out = overrideSearch(typed, p, "pickcheck", catalog);
      if (out.intent?.message) sentences.add(out.intent.message);
      for (const r of out.rows.slice(0, 25)) {
        const d = evaluatePick(r.name, p, catalog, { typed });
        if (d.kind === "stop") for (const x of d.reasons) sentences.add(x.text);
        else for (const x of d.notes) sentences.add(x.text);
      }
    }
  }
  for (const id of ["neuromuscular-blockers", "opioids", "insulin", "other"]) for (const i of indicationsFor(id)) sentences.add(i.text);
  for (const r of SOFT_REASONS) sentences.add(r.text);
  for (const [dose, strength, form] of [["250 mg", "25 mg/1", "tablet"], ["2 mg", "5 mg/mL", "injection"], ["2 mg", "100 [iU]/mL", "injection"], ["0.2 mg", "5 mg/mL", "injection"]]) {
    sentences.add(checkDose(dose, { strength, form }).text);
  }
  const list = [...sentences];

  it("there are plenty of them to check", () => {
    expect(list.length).toBeGreaterThan(40);
  });

  it("none has a long dash, a semicolon or a double space", () => {
    for (const s of list) {
      expect(LONG_DASH.test(s), s).toBe(false);
      expect(s.includes(";"), s).toBe(false);
      expect(s.includes("  "), s).toBe(false);
    }
  });

  it("each is at most 30 words", () => {
    for (const s of list) expect(s.split(/\s+/).length, s).toBeLessThanOrEqual(30);
  });

  it("each ends with a full stop or a question mark, unless it is a choice on a list", () => {
    const choices = new Set([...["neuromuscular-blockers", "opioids", "insulin", "other"].flatMap((id) => indicationsFor(id).map((i) => i.text)), ...SOFT_REASONS.map((r) => r.text)]);
    for (const s of list) if (!choices.has(s)) expect(/[.?]$/.test(s), s).toBe(true);
  });
});

describe("the mix-up threshold is one number in the config", () => {
  it("a score at the threshold marks a row; a score under it does not", async () => {
    vi.resetModules();
    let score = 0;
    vi.doMock("../src/core/confusability", () => ({ confusability: () => ({ score, parts: {} }), neighbors: () => [] }));
    const g = await import("../src/core/guard");
    const helpers = await import("./helpers");
    const p = helpers.scanPatient();
    const level = () => g.overrideSearch("ve", p, "pickcheck", g.catalog).rows.find((r) => r.name === "venlafaxine")!.risk!.level;
    const reasons = () => {
      const d = g.evaluatePick("venlafaxine", p, g.catalog, { typed: "ve" });
      return d.kind === "stop" ? d.reasons.map((r) => r.code) : [];
    };
    score = g.CONFIG.confusionFlag;
    expect(level()).toBe("caution");
    expect(reasons()).toContain("confusable");
    score = g.CONFIG.confusionFlag - 0.01;
    expect(level()).toBe("none");
    expect(reasons()).not.toContain("confusable");
    vi.doUnmock("../src/core/confusability");
    vi.resetModules();
  });

  it("the config holds every threshold the engine uses", () => {
    expect(CONFIG.confusionFlag).toBeGreaterThan(0);
    expect(CONFIG.confusionFlag).toBeLessThanOrEqual(1);
    expect(CONFIG.intent.fuzzyMinScore).toBeLessThanOrEqual(1);
    expect(CONFIG.dose.tenfold).toBe(10);
    expect(CONFIG.hardStop.timeoutSeconds).toBeGreaterThan(0);
  });
});
