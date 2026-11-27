// Precomputes the top 10 neighbours of every universe name.   npm run neighbours
// Writes data/formulary/confusion-top10.json (indices into data/confusion/universe.json).
// About one minute. The table is checked against live neighbors() by tests/confusable.test.ts.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL, UNIVERSE, UNIVERSE_NAMES, scorer } from "../src/core/confusability/index.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const K = 10;
const s = scorer();
const index = new Map(UNIVERSE_NAMES.map((n, i) => [n, i]));
const top: number[][] = [];
const z10: number[] = [];
const t0 = performance.now();
for (const u of UNIVERSE) {
  const list = s.neighbors(u.name, UNIVERSE_NAMES, K);
  top.push(list.map((n) => index.get(n.name)!));
  const q = s.rep(u.name);
  z10.push(s.logitPair(q, s.rep(list[K - 1].name)));
}
const out = {
  source: `Top ${K} neighbours of every name of data/confusion/universe.json by Scorer.neighbors(), model trained ${MODEL.trained_utc}. Built by scripts/build-neighbours.ts. Same rule as hit@10 in docs/PREREG.md.`,
  k: K,
  names: UNIVERSE.length,
  z10,
  top,
};
mkdirSync(join(ROOT, "data", "formulary"), { recursive: true });
writeFileSync(join(ROOT, "data", "formulary", "confusion-top10.json"), JSON.stringify(out));
console.log(`${UNIVERSE.length} names in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
