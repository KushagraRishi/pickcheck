// Runs PickCheck on a fixed set of wrong and correct picks. Writes logs/eval.txt.
// Run: npm run eval

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPick, data, isHighAlert } from "../src/core/index.ts";
import type { ReasonCode } from "../src/core/types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const out: string[] = [];
const say = (s = "") => out.push(s);
const pct = (n: number, d: number) => `${((100 * n) / d).toFixed(1)}%`;

const drugs = data.drugs.drugs;
const tall = new Map(data.lookalikes.names.map((n) => [n.name, n.tallMan]));
type Case = { order: string; picked: string; source: string };

// Wrong picks, set 1: every look-alike pair, both directions.
const wrong = new Map<string, Case>();
const add = (c: Case) => {
  const k = `${c.order}|${c.picked}`;
  if (!wrong.has(k)) wrong.set(k, c);
};
for (const p of data.lookalikes.pairs) {
  add({ order: p.a, picked: p.b, source: "look-alike pair" });
  add({ order: p.b, picked: p.a, source: "look-alike pair" });
}
const fromPairs = wrong.size;

// Wrong picks, set 2: every high-alert generic against every generic that
// starts with the same 2 letters, both directions. This is the Vanderbilt
// shape: two letters typed, the wrong row pulled.
const highAlert = drugs.filter((d) => isHighAlert(d.name));
for (const h of highAlert) {
  for (const d of drugs) {
    if (d.name === h.name || d.name.slice(0, 2) !== h.name.slice(0, 2)) continue;
    add({ order: d.name, picked: h.name, source: "same 2 letters as a high-alert drug" });
    add({ order: h.name, picked: d.name, source: "same 2 letters as a high-alert drug" });
  }
}
const wrongCases = [...wrong.values()];

// Correct picks, same number: the ordered drug picked under the name a label
// or screen might use (salt form, tall man spelling, capitals).
const byName = new Map(drugs.map((d) => [d.name, d]));
const correctCases: Case[] = wrongCases.map((c, i) => {
  const d = byName.get(c.order);
  const forms: string[] = [];
  if (d?.aliases?.length) forms.push(...d.aliases);
  if (tall.has(c.order)) forms.push(tall.get(c.order)!);
  forms.push(c.order.toUpperCase(), c.order);
  return { order: c.order, picked: forms[i % forms.length], source: "correct pick" };
});

// Run.
const missed: Case[] = [];
type Tally = { total: number; stopped: number; reasons: Record<ReasonCode, number>; onlyGeneric: number; classOrHighAlert: number };
const tally = (): Tally => ({
  total: 0,
  stopped: 0,
  reasons: { not_ordered: 0, lookalike: 0, class: 0, high_alert: 0 },
  onlyGeneric: 0,
  classOrHighAlert: 0,
});
const bySet = new Map<string, Tally>([["look-alike pair", tally()], ["same 2 letters as a high-alert drug", tally()]]);
for (const c of wrongCases) {
  const r = checkPick(c.order, c.picked);
  const t = bySet.get(c.source)!;
  t.total++;
  if (r.verdict === "stop") t.stopped++;
  else missed.push(c);
  for (const x of r.reasons) t.reasons[x.code]++;
  if (r.reasons.length === 1) t.onlyGeneric++;
  if (r.reasons.some((x) => x.code === "class" || x.code === "high_alert")) t.classOrHighAlert++;
}
const falseAlarms: { c: Case; reasons: string[] }[] = [];
for (const c of correctCases) {
  const r = checkPick(c.order, c.picked);
  if (r.verdict !== "ok") falseAlarms.push({ c, reasons: r.reasons.map((x) => x.text) });
}
const stopped = wrongCases.length - missed.length;
const passed = correctCases.length - falseAlarms.length;

say("PickCheck evaluation");
say(`Data: ${drugs.length} generics, ${data.lookalikes.pairs.length} look-alike pairs, ${highAlert.length} high-alert generics.`);
say("");
say("Test cases");
say(`  Wrong picks from look-alike pairs (both directions): ${fromPairs}`);
say(`  Wrong picks sharing the first 2 letters with a high-alert drug (both directions, not already counted): ${wrongCases.length - fromPairs}`);
say(`  Wrong picks in total: ${wrongCases.length}`);
say(`  Correct picks (salt form, tall man spelling or capitals of the ordered drug): ${correctCases.length}`);
say("");
say("Results");
say(`  Wrong picks stopped, all sets: ${stopped} / ${wrongCases.length} (${pct(stopped, wrongCases.length)})`);
say(`  Correct picks passed: ${passed} / ${correctCases.length} (${pct(passed, correctCases.length)})`);
say(`  False alarms: ${falseAlarms.length} / ${correctCases.length}`);
say(`  Misses: ${missed.length ? missed.map((m) => `${m.order} -> ${m.picked}`).join(", ") : "none"}`);
for (const f of falseAlarms) say(`  False alarm: ordered ${f.c.order}, picked "${f.c.picked}": ${f.reasons.join(" ")}`);
say("");
for (const [name, t] of bySet) {
  const title = name === "look-alike pair" ? "Set A: look-alike pairs (FDA and ISMP lists)" : "Set B: high-alert 2-letter collisions (NOT from the look-alike lists)";
  say(title);
  say(`  Stopped: ${t.stopped} / ${t.total} (${pct(t.stopped, t.total)})`);
  say("  Reasons given (a stop can have several):");
  say(`    Not the drug ordered: ${t.reasons.not_ordered} / ${t.total}`);
  say(`    Known look-alike name: ${t.reasons.lookalike} / ${t.total}`);
  say(`    Different drug class: ${t.reasons.class} / ${t.total}`);
  say(`    High-alert drug that was not ordered: ${t.reasons.high_alert} / ${t.total}`);
  say(`    Only "not the drug ordered" (same class or no class data, not on either list): ${t.onlyGeneric} / ${t.total}`);
  say("");
}
const b = bySet.get("same 2 letters as a high-alert drug")!;
say(`A name list alone (look-alike reason only) would flag ${b.reasons.lookalike} of the ${b.total} Set B wrong picks.`);
say(`The class or high-alert reason fires on ${b.classOrHighAlert} of them (${pct(b.classOrHighAlert, b.total)}).`);
say("");
say("The Vanderbilt case (on neither look-alike list, and the names do not even share 2 letters)");
const v = checkPick({ drug: "midazolam", dose: "2 mg", route: "IV" }, "vecuronium");
say(`  Order midazolam, pick vecuronium: ${v.verdict.toUpperCase()}`);
for (const r of v.reasons) say(`    ${r.code}: ${r.text}`);
say("");
say("Note: the stop rule is \"a different generic name than ordered\", so every wrong pick that the data can name");
say("is stopped by design. The useful part of this test is the false alarm count, and how many stops come with a");
say("specific reason a nurse can act on.");

mkdirSync(join(ROOT, "logs"), { recursive: true });
writeFileSync(join(ROOT, "logs", "eval.txt"), out.join("\n") + "\n");
console.log(out.join("\n"));
