// The audit as Markdown and as CSV. Plain text, no dashes, no tricks.

import { storagePairs } from "./audit.ts";
import type { Advice, AuditResult, MapResult, RiskyPair } from "./types.ts";

export const ADVICE_TEXT: Record<Advice, string> = {
  separate: "Keep apart: different drawers and different screen pages.",
  apart: "Keep apart if you can.",
  watch: "Use tall man letters and a label check.",
};

/** One CSV cell. Quotes cells that hold a comma, a quote or a line break. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const PAIR_COLUMNS = [
  "rank",
  "drug_a",
  "drug_b",
  "rank_of_b_in_a",
  "rank_of_a_in_b",
  "both_ways",
  "score",
  "percentile",
  "reasons",
  "list",
  "high_alert",
  "different_classes",
  "storage_advice",
  "tall_man_a",
  "tall_man_b",
] as const;

/** The risky pairs as CSV, ranked. */
export function pairsCsv(r: AuditResult): string {
  const lines = [PAIR_COLUMNS.join(",")];
  r.pairs.forEach((p, i) => {
    lines.push(
      [
        i + 1,
        p.a,
        p.b,
        p.rankBinA ?? "",
        p.rankAinB ?? "",
        p.mutual ? "yes" : "no",
        p.score.toFixed(6),
        p.percentile.toFixed(1),
        p.reasons.map((x) => x.text).join("; "),
        p.status,
        p.highAlert ? highAlertText(p) : "",
        p.crossClass ? "yes" : "no",
        p.advice,
        p.tallA,
        p.tallB,
      ]
        .map(csvCell)
        .join(","),
    );
  });
  return lines.join("\n") + "\n";
}

/** Letters needed per drug as CSV. */
export function lettersCsv(r: AuditResult): string {
  const lines = ["drug,letters_generic,letters_with_brands"];
  for (const l of r.letters) lines.push([l.name, l.generic ?? "never", l.withBrands ?? "never"].map(csvCell).join(","));
  return lines.join("\n") + "\n";
}

/** The high-alert labels of a pair, each once. */
export function highAlertText(p: Pick<RiskyPair, "highAlertA" | "highAlertB">): string {
  return [...new Set([p.highAlertA, p.highAlertB].filter((x): x is string => x !== null))].join("; ");
}

const pct = (n: number, d: number) => (d === 0 ? "0%" : `${((100 * n) / d).toFixed(1)}%`);

/** "B is #3 for A, A is #7 for B" in few words. */
export function rankText(p: Pick<RiskyPair, "a" | "b" | "rankBinA" | "rankAinB" | "mutual">): string {
  const parts: string[] = [];
  if (p.rankBinA !== null) parts.push(`${p.b} is number ${p.rankBinA} for ${p.a}`);
  if (p.rankAinB !== null) parts.push(`${p.a} is number ${p.rankAinB} for ${p.b}`);
  return parts.join(", ");
}

function pairLine(p: RiskyPair, n: number): string {
  const flags = [p.highAlert ? "high-alert" : "", p.crossClass ? "different classes" : ""].filter(Boolean).join(", ");
  return `${n}. **${p.tallA}** and **${p.tallB}**, ${rankText(p)}. ${p.reasons.map((x) => x.text).join(", ")}. ${p.status}.${flags ? ` ${flags}.` : ""}`;
}

/** The audit as a Markdown report. `title` names the list. */
export function markdownReport(r: AuditResult, opts: { title: string; map?: MapResult; top?: number } = { title: "Drug list" }): string {
  const top = opts.top ?? 50;
  const L: string[] = [];
  L.push(`# Cabinet audit: ${opts.title}`, "");
  L.push("This report finds drug names on one list that are easy to mix up. The score is a ranking, not a chance of error.", "");
  L.push("## Numbers", "");
  if (opts.map) {
    const m = opts.map;
    L.push(`- List names: ${m.distinct} distinct. Matched to an FDA name: ${m.mapped}. Supplies set aside: ${m.supplies}. Not matched: ${m.unmapped.length}.`);
  }
  L.push(`- Drugs audited: ${r.drugs}`);
  L.push(`- Rule: a pair is flagged when one drug is among the ${r.topK} nearest names of the other, out of the 5,205 names of the FDA list`);
  L.push(`- Risky pairs: ${r.counts.risky}, touching ${r.counts.drugsInRiskyPair} drugs. Both ways: ${r.counts.mutual}`);
  L.push(`- On an FDA or ISMP list: ${r.counts.onList}. New finds: ${r.counts.newFind}`);
  L.push(`- With an ISMP high-alert drug: ${r.counts.highAlert}`);
  L.push(`- Drugs in different classes: ${r.counts.crossClass}`);
  L.push(`- Keep apart (high-alert and different classes): ${r.counts.separate}`);
  L.push("");
  L.push("## Letters needed", "");
  L.push("Drugs that are still not the only match after this many typed letters.", "");
  L.push("| Letters | Generic names | With brands |", "| --- | --- | --- |");
  for (const k of [2, 3, 4, 5]) {
    L.push(`| ${k} | ${r.letterStats.generic[k]} (${pct(r.letterStats.generic[k], r.drugs)}) | ${r.letterStats.withBrands[k]} (${pct(r.letterStats.withBrands[k], r.drugs)}) |`);
  }
  L.push("");
  L.push(`## Top ${Math.min(top, r.pairs.length)} risky pairs`, "");
  r.pairs.slice(0, top).forEach((p, i) => L.push(pairLine(p, i + 1)));
  L.push("");
  const keep = storagePairs(r);
  L.push("## Storage advice", "");
  L.push(`${keep.length} pairs should not share a drawer or a screen page. Pairs with a high-alert drug and different classes come first.`, "");
  keep.slice(0, top).forEach((p, i) => L.push(`${i + 1}. ${p.tallA} and ${p.tallB}: ${ADVICE_TEXT[p.advice]}`));
  L.push("");
  if (opts.map && opts.map.unmapped.length > 0) {
    L.push("## Names that did not match", "");
    L.push(opts.map.unmapped.slice(0, 40).map((m) => m.raw).join("; "), "");
  }
  return L.join("\n");
}
