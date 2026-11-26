// Measures how long it takes to rank one name against the whole universe,
// and writes the numbers to logs/confusion-speed.txt.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MODEL, Scorer, UNIVERSE, UNIVERSE_NAMES } from "../src/core/confusability/index.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("speed of neighbors()", () => {
  it("ranks one name against every universe name in well under 100 ms", () => {
    const t0 = performance.now();
    const s = new Scorer(MODEL, UNIVERSE); // prepares every universe name once
    const setupMs = performance.now() - t0;

    const queries: string[] = ["vecuronium", "midazolam", "versed", "hydroxyzine", "insulin glargine"];
    for (let i = 0; i < UNIVERSE_NAMES.length && queries.length < 105; i += 52) queries.push(UNIVERSE_NAMES[i]);
    s.neighbors(queries[0], UNIVERSE_NAMES, 10); // first call fills the name cache

    const times: number[] = [];
    for (const q of queries) {
      const t = performance.now();
      const top = s.neighbors(q, UNIVERSE_NAMES, 10);
      times.push(performance.now() - t);
      expect(top.length).toBe(10);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const p95 = times[Math.floor(times.length * 0.95)];
    const max = times[times.length - 1];
    const mean = times.reduce((a, b) => a + b, 0) / times.length;

    const text = [
      "PickCheck confusion engine: speed of neighbors() in TypeScript",
      `written by tests/confusability-speed.test.ts on ${new Date().toISOString()}`,
      `runtime: Node ${process.version}, ${process.platform} ${process.arch}`,
      `universe: ${UNIVERSE_NAMES.length} names, ${MODEL.feature_order.length} features per pair`,
      `one-time setup (prepare every universe name): ${setupMs.toFixed(1)} ms`,
      `queries timed: ${times.length} (each ranks one name against all ${UNIVERSE_NAMES.length} names)`,
      `per query: median ${median.toFixed(1)} ms, mean ${mean.toFixed(1)} ms, 95th percentile ${p95.toFixed(1)} ms, slowest ${max.toFixed(1)} ms`,
      `per pair: ${((median * 1000) / UNIVERSE_NAMES.length).toFixed(2)} microseconds (median query)`,
      "target: well under 100 ms per query",
      "",
    ].join("\n");
    writeFileSync(join(ROOT, "logs", "confusion-speed.txt"), text);

    // Generous limits, so that a busy machine does not fail the test. The log has the real numbers.
    expect(median).toBeLessThan(50);
    expect(p95).toBeLessThan(100);
  });
});
