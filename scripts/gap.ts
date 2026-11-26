// Measures the gap in a first-letters cabinet search. Writes logs/gap.txt.
// Run: npm run gap

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { data, isHighAlert, search } from "../src/core/index.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const out: string[] = [];
const say = (s = "") => out.push(s);
const pct = (n: number, d: number) => `${((100 * n) / d).toFixed(1)}%`;

const drugs = data.drugs.drugs;
const known = new Set(drugs.map((d) => d.name));
const pairs = data.lookalikes.pairs;
const tall = new Map(data.lookalikes.names.map((n) => [n.name, n.tallMan]));

say("PickCheck gap report");
say(`Drugs: ${drugs.length} generic names from the FDA NDC directory (built ${data.drugs.source.built}).`);
say(`Look-alike list: ${pairs.length} pairs from ${data.lookalikes.source.title}.`);
say("");

// (a) Does typing the first k letters of one name bring up the other?
// A prefix search is symmetric: if both names start with the same k letters,
// typing those letters lists both.
say("(a) Look-alike pairs that a first-letters search lists together");
say("  Context: Omnicell allowed 1 letter by default (2022), BD raised Pyxis to a 3-letter default in 2019,");
say("  and ISMP has recommended at least the first 5 letters since 2019.");
for (const k of [2, 3, 4, 5]) {
  const together = pairs.filter((p) => p.a.slice(0, k) === p.b.slice(0, k));
  say(`  ${k} letters: ${together.length} of ${pairs.length} pairs (${pct(together.length, pairs.length)})`);
}
const bothKnown = pairs.filter((p) => known.has(p.a) && known.has(p.b));
say(`  Pairs where both names are generics in drugs.json: ${bothKnown.length} of ${pairs.length}. Checked with the real search:`);
for (const k of [2, 3, 4, 5]) {
  const together = bothKnown.filter((p) => {
    const hits = search(p.a.slice(0, k), { mode: "today" }).map((r) => r.name);
    return hits.includes(p.a) && hits.includes(p.b);
  });
  say(`  ${k} letters: ${together.length} of ${bothKnown.length} pairs (${pct(together.length, bothKnown.length)})`);
}
say("  Pairs still listed together at 5 letters:");
for (const p of pairs.filter((p) => p.a.slice(0, 5) === p.b.slice(0, 5))) {
  say(`    ${p.a.slice(0, 5)}: ${tall.get(p.a)} / ${tall.get(p.b)}`);
}
const names = new Set(data.lookalikes.names.map((n) => n.name));
say(`  Vanderbilt pair on the look-alike lists? vecuronium: ${names.has("vecuronium") ? "yes" : "no"}, midazolam: ${names.has("midazolam") ? "yes" : "no"}.`);
say("  Both are on the ISMP 2024 high-alert list (neuromuscular blocking agents; moderate sedation agents, IV),");
say("  but neither is on the FDA or ISMP look-alike lists. A name list alone misses this case,");
say("  which is why checkPick also compares the drug class.");
say("");

// (b) The Vanderbilt search.
say('(b) Typing "ve" (today\'s cabinet search, A to Z)');
const ve = search("ve", { mode: "today" });
ve.forEach((r, i) => {
  const ha = isHighAlert(r.name);
  say(`  ${String(i + 1).padStart(2)}. ${r.name}${ha ? `   [ISMP high alert: ${ha.label}]` : ""}`);
});
const vecPos = ve.findIndex((r) => r.name === "vecuronium");
const midPos = ve.findIndex((r) => r.name === "midazolam");
say(`  Results: ${ve.length}`);
say(`  vecuronium: position ${vecPos + 1} of ${ve.length}`);
say(`  midazolam: ${midPos < 0 ? "not in the results" : `position ${midPos + 1}`}. "Versed" is a brand name; the generic starts with "mi", so "ve" cannot find it.`);
say("");

// (c) How crowded is a 2-letter search?
say("(c) All 2-letter searches");
const prefixes = [...new Set(drugs.map((d) => d.name.slice(0, 2)))].filter((p) => /^[a-z]{2}$/.test(p)).sort();
const counts = prefixes.map((p) => ({ p, hits: search(p, { mode: "today" }) }));
const total = counts.reduce((s, c) => s + c.hits.length, 0);
const max = counts.reduce((m, c) => (c.hits.length > m.hits.length ? c : m));
const withHA = counts.filter((c) => c.hits.some((h) => isHighAlert(h.name)));
say(`  2-letter prefixes that match at least one generic: ${prefixes.length} (of 676 possible)`);
say(`  Average generics returned: ${(total / prefixes.length).toFixed(2)}`);
say(`  Maximum generics returned: ${max.hits.length} (for "${max.p}")`);
say(`  Prefixes that return at least one ISMP high-alert drug: ${withHA.length} of ${prefixes.length} (${pct(withHA.length, prefixes.length)})`);
const haGenerics = drugs.filter((d) => isHighAlert(d.name)).length;
say(`  High-alert generics in drugs.json: ${haGenerics}`);
say("  Busiest 10 prefixes:");
for (const c of [...counts].sort((a, b) => b.hits.length - a.hits.length || a.p.localeCompare(b.p)).slice(0, 10)) {
  say(`    ${c.p}: ${c.hits.length} generics, ${c.hits.filter((h) => isHighAlert(h.name)).length} high alert`);
}

say("");

// (d) Would 5 letters be enough for high-alert drugs?
say("(d) High-alert generics: other generics that share the first 5 letters");
const haList = drugs.filter((d) => isHighAlert(d.name));
const share = haList.map((h) => ({
  name: h.name,
  others: drugs.filter((d) => d.name !== h.name && d.name.slice(0, 5) === h.name.slice(0, 5)).map((d) => d.name),
}));
const crowded = share.filter((s) => s.others.length > 0);
const totalOthers = share.reduce((n, s) => n + s.others.length, 0);
const most = share.reduce((m, s) => (s.others.length > m.others.length ? s : m));
say(`  High-alert generics: ${haList.length}`);
say(`  With at least one other generic sharing the first 5 letters: ${crowded.length} of ${haList.length} (${pct(crowded.length, haList.length)})`);
say(`  Average other generics sharing the first 5 letters: ${(totalOthers / haList.length).toFixed(2)}`);
say(`  Most: ${most.others.length} (${most.name})`);
say("  Every high-alert generic with company at 5 letters:");
for (const s of crowded) say(`    ${s.name}: ${s.others.length} (${s.others.join(", ")})`);

mkdirSync(join(ROOT, "logs"), { recursive: true });
writeFileSync(join(ROOT, "logs", "gap.txt"), out.join("\n") + "\n");
console.log(out.join("\n"));
