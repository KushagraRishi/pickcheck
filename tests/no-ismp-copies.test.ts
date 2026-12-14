// ISMP allows copies of its lists only for internal use inside healthcare
// organizations, so the app ships none of them (see LIMITS.md). These tests
// keep it that way.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import highAlert from "../data/high-alert.json";
import lookalikes from "../data/lookalike-fda.json";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("no ISMP list ships with the app", () => {
  it("the look-alike list holds FDA's pairs only, and the high-alert tags quote no ISMP text", () => {
    expect(lookalikes.pairs.every((p) => p.lists.length === 1 && p.lists[0] === "FDA")).toBe(true);
    expect(lookalikes.names.every((n) => n.lists.length === 1 && n.lists[0] === "FDA")).toBe(true);
    for (const e of [...highAlert.classes, ...highAlert.specific]) expect(Object.keys(e)).not.toContain("ismp");
  });

  it("no app source file reads an ISMP list", () => {
    for (const f of files("src")) {
      const s = readFileSync(f, "utf8");
      expect(s.includes("ismp_confused_pairs"), f).toBe(false);
      expect(s.includes("lookalike-pairs.json"), f).toBe(false);
    }
  });
});
