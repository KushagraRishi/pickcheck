import "./audit.css";
import vaCsv from "../../data/formulary/va-national-formulary-2026-10.csv?raw";
import {
  ADVICE_TEXT,
  type AuditResult,
  type MapResult,
  type RiskyPair,
  describePair,
  findRankedPairs,
  finishAudit,
  listIndex,
  defaultKnowledge,
  letterHistogram,
  mapList,
  markdownReport,
  pairsCsv,
  parseList,
  sortDrugs,
  storagePairs,
} from "../core/formulary";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const k = defaultKnowledge();

interface Timing {
  drugs: number;
  /** Matching names, finding pairs, writing the report: the whole run. */
  totalMs: number;
  /** The longest time the page was blocked in one go. */
  longestBlockMs: number;
}

const state: { result: AuditResult | null; map: MapResult | null; title: string; filter: Filter; shown: number; fileName: string } = {
  result: null,
  map: null,
  title: "",
  filter: "all",
  shown: 25,
  fileName: "va-national-formulary-2026-10",
};
type Filter = "all" | "both" | "new" | "alert" | "class";
const PAGE = 25;

const num = (n: number) => n.toLocaleString("en-US");
const pct = (n: number, d: number) => (d === 0 ? "0%" : `${Math.round((100 * n) / d)}%`);

/** Builds an element. Text is always set as text, never as HTML. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** "prednisoLONE" with the capital run in bold. */
function tallMan(name: string): DocumentFragment {
  const f = document.createDocumentFragment();
  for (const part of name.split(/([A-Z]+)/)) {
    if (part === "") continue;
    if (/^[A-Z]+$/.test(part)) f.append(el("b", undefined, part));
    else f.append(part);
  }
  return f;
}

const frame = () => new Promise<void>((r) => setTimeout(r, 0));

function showProgress(text: string, fraction: number): void {
  $("#progress").hidden = false;
  $("#progress-text").textContent = text;
  $("#bar-fill").style.width = `${Math.round(fraction * 100)}%`;
  $(".bar").setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
}

function notice(text: string | null): void {
  const n = $("#notice");
  n.hidden = text === null;
  if (text !== null) n.textContent = text;
}

/**
 * Runs the audit. The pair search is the heavy part, so it works in slices of
 * about 10 ms and lets the page breathe between them.
 */
async function run(text: string, title: string, fileName: string): Promise<void> {
  notice(null);
  $("#results").hidden = true;
  const parsed = parseList(text);
  if (parsed.entries.length === 0) {
    $("#progress").hidden = true;
    notice("No drug names found. Use a CSV with a column called drug, generic or name, or one name per line.");
    return;
  }
  showProgress("Matching names", 0.02);
  await frame();
  const map = mapList(parsed.entries, k.catalog);
  if (map.drugs.length === 0) {
    $("#progress").hidden = true;
    notice("None of the names matched a drug PickCheck knows. Check that the first column holds drug names.");
    return;
  }
  const t0 = performance.now();
  const drugs = sortDrugs(map.drugs);
  showProgress("Looking up the 10 nearest names of each drug", 0.3);
  await frame();
  let longest = 0;
  let block = performance.now();
  const found = findRankedPairs(drugs);
  longest = Math.max(longest, performance.now() - block);
  const ix = listIndex(k);
  const described: RiskyPair[] = [];
  let n = 0;
  while (n < found.length) {
    block = performance.now();
    while (n < found.length && performance.now() - block < 10) {
      const p = found[n++];
      described.push(describePair(drugs[p.i], drugs[p.j], k, ix, p));
    }
    longest = Math.max(longest, performance.now() - block);
    showProgress(`Writing the report: ${num(n)} of ${num(found.length)} pairs`, 0.3 + 0.65 * (n / Math.max(1, found.length)));
    await frame();
  }
  block = performance.now();
  const result = finishAudit(drugs, described);
  longest = Math.max(longest, performance.now() - block);
  const totalMs = performance.now() - t0;
  state.result = result;
  state.map = map;
  state.title = title;
  state.fileName = fileName;
  state.filter = "all";
  state.shown = PAGE;
  const timing: Timing = { drugs: drugs.length, totalMs, longestBlockMs: longest };
  (window as unknown as Record<string, unknown>).__audit = { result, timing };
  $("#progress").hidden = true;
  render();
}

function renderSource(): void {
  const m = state.map!;
  $("#source-name").textContent = state.title;
  const nonSupply = m.distinct - m.supplies;
  $("#source-sub").textContent = `${num(m.mapped)} of ${num(nonSupply)} names matched to an FDA drug name. ${num(m.drugs.length)} drugs checked.`;
  $("#reset").hidden = state.title.startsWith("VA National");
}

function stat(n: string, label: string, sub?: string): HTMLElement {
  const d = el("div", "stat");
  d.append(el("div", "stat-n", n), el("p", "stat-label", label));
  if (sub) d.append(el("p", "stat-sub", sub));
  return d;
}

function renderStats(r: AuditResult): void {
  const box = $("#stats");
  box.replaceChildren(
    stat(num(r.drugs), "drugs checked"),
    stat(num(r.counts.risky), "pairs easy to mix up", `${num(r.counts.mutual)} both ways`),
    stat(num(r.counts.newFind), "pairs not on FDA's look-alike list", `${num(r.counts.highAlert)} involve a high-alert drug`),
    stat(num(r.letterStats.generic[5]), "drugs still shared after 5 letters", `${pct(r.letterStats.generic[5], r.drugs)} of the list`),
  );
}

function matches(p: RiskyPair, f: Filter): boolean {
  if (f === "both") return p.mutual;
  if (f === "new") return !p.onList;
  if (f === "alert") return p.highAlert;
  if (f === "class") return p.crossClass;
  return true;
}

function pairItem(p: RiskyPair, n: number, advice: boolean): HTMLLIElement {
  const li = el("li", "pair");
  li.append(el("span", "rank", String(n)));
  const body = el("div");
  const names = el("div", "names");
  names.append(tallMan(p.tallA), el("span", "and", "and"), tallMan(p.tallB));
  const meta = el("div", "meta");
  meta.append(el("span", p.onList ? "pill" : "pill pill-new", p.onList ? p.status : "New find"));
  if (p.highAlert) meta.append(el("span", "pill pill-danger", "High-alert"));
  if (p.crossClass) meta.append(el("span", "pill pill-amber", "Different classes"));
  const score = el("span", "score", p.mutual ? `both ways, ranks ${p.rankBinA} and ${p.rankAinB}` : `one way, rank ${p.rankBinA ?? p.rankAinB}`);
  score.title = "Rank among the 10 nearest names. Not the chance of an error.";
  meta.append(score);
  body.append(names, meta);
  li.append(body);
  if (advice) li.append(el("p", "advice", ADVICE_TEXT[p.advice]));
  else li.append(el("p", "why", p.reasons.slice(0, 4).map((x) => x.text).join(", ")));
  return li;
}

function renderPairs(r: AuditResult): void {
  const chips = $("#chips");
  const counts: Record<Filter, number> = {
    all: r.pairs.length,
    both: r.pairs.filter((p) => matches(p, "both")).length,
    new: r.pairs.filter((p) => matches(p, "new")).length,
    alert: r.pairs.filter((p) => matches(p, "alert")).length,
    class: r.pairs.filter((p) => matches(p, "class")).length,
  };
  const labels: [Filter, string][] = [
    ["all", "Either way"],
    ["both", "Both ways"],
    ["new", "New finds"],
    ["alert", "High-alert"],
    ["class", "Different classes"],
  ];
  chips.replaceChildren(
    ...labels.map(([f, label]) => {
      const b = el("button", "chip", `${label} ${num(counts[f])}`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.filter === f));
      b.addEventListener("click", () => {
        state.filter = f;
        state.shown = PAGE;
        renderPairs(r);
      });
      return b;
    }),
  );
  const list = r.pairs.map((p, i) => ({ p, rank: i + 1 })).filter((x) => matches(x.p, state.filter));
  const ol = $("#pairs");
  ol.replaceChildren(...list.slice(0, state.shown).map((x) => pairItem(x.p, x.rank, false)));
  if (list.length === 0) ol.replaceChildren(el("li", "empty", "No pairs in this group."));
  const more = $<HTMLButtonElement>("#more");
  more.hidden = list.length <= state.shown;
  more.textContent = `Show ${Math.min(PAGE, list.length - state.shown)} more`;
}

function renderLetters(r: AuditResult): void {
  const g = letterHistogram(r.letters, "generic", 12);
  const b = letterHistogram(r.letters, "withBrands", 12);
  const peak = Math.max(1, ...g.counts, ...b.counts, g.never, b.never);
  $("#letters-lede").textContent = `The fewest typed letters that leave a drug as the only match. ISMP has recommended at least 5 letters since 2019. After 5, ${num(r.letterStats.generic[5])} of ${num(r.drugs)} drugs (${pct(r.letterStats.generic[5], r.drugs)}) are still shared with another.`;
  const chart = $("#chart");
  const cols: HTMLElement[] = [];
  for (let n = 1; n <= 13; n++) {
    const col = el("div", n === 5 ? "col five" : "col");
    const isNever = n === 13;
    const gv = isNever ? g.never : g.counts[n];
    const bv = isNever ? b.never : b.counts[n];
    const b1 = el("span", "b");
    b1.style.height = `${(100 * gv) / peak}%`;
    b1.title = `${num(gv)} drugs, generic names`;
    const b2 = el("span", "b b2");
    b2.style.height = `${(100 * bv) / peak}%`;
    b2.title = `${num(bv)} drugs, with brands`;
    col.append(b1, b2, el("span", "tick", isNever ? "never" : n === 12 ? "12+" : String(n)));
    cols.push(col);
  }
  chart.replaceChildren(...cols);
  const legend = $("#legend");
  const l1 = el("span");
  l1.append(el("i"), "Generic names");
  const l2 = el("span");
  l2.append(el("i", "l2"), "With brand names");
  legend.replaceChildren(l1, l2);
  $("#legend").append(el("span", undefined, "Bars: drugs by letters needed. Never means the full name also starts another drug."));
  const ladder = $("#ladder");
  ladder.replaceChildren(
    ...[2, 3, 4, 5].map((n) => {
      const li = el("li", n === 5 ? "five" : undefined);
      li.append(el("b", undefined, num(r.letterStats.generic[n])), el("span", undefined, `still shared after ${n} letters`));
      return li;
    }),
  );
}

function renderStorage(r: AuditResult): void {
  const keep = storagePairs(r);
  $("#storage-lede").textContent =
    keep.length === 0
      ? "No pair on this list needs to be kept apart on these two rules."
      : `${num(keep.length)} pairs should not share a drawer or a screen page. High-alert pairs in different classes come first.`;
  const ol = $("#storage");
  ol.replaceChildren(...keep.slice(0, 8).map((p, i) => pairItem(p, i + 1, true)));
}

function render(): void {
  const r = state.result!;
  renderSource();
  renderStats(r);
  renderPairs(r);
  renderLetters(r);
  renderStorage(r);
  $("#results").hidden = false;
}

function download(name: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = el("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadFile(file: File): Promise<void> {
  const text = await file.text();
  await run(text, file.name, file.name.replace(/\.[^.]+$/, ""));
}

function wire(): void {
  const input = $<HTMLInputElement>("#file");
  input.addEventListener("change", () => {
    const f = input.files?.[0];
    if (f) void loadFile(f);
    input.value = "";
  });
  const drop = $("#drop");
  for (const t of ["dragenter", "dragover"]) {
    drop.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.add("is-over");
    });
  }
  for (const t of ["dragleave", "drop"]) drop.addEventListener(t, () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = (e as DragEvent).dataTransfer?.files?.[0];
    if (f) void loadFile(f);
  });
  // A file dropped anywhere on the page works too.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void loadFile(f);
  });
  $("#more").addEventListener("click", () => {
    state.shown += PAGE;
    renderPairs(state.result!);
  });
  $("#reset").addEventListener("click", () => void run(vaCsv, "VA National Formulary, October 2026", "va-national-formulary-2026-10"));
  $("#export-csv").addEventListener("click", () => download(`${state.fileName}-risky-pairs.csv`, "text/csv", pairsCsv(state.result!)));
  $("#export-md").addEventListener("click", () => download(`${state.fileName}-audit.md`, "text/markdown", markdownReport(state.result!, { title: state.title, map: state.map ?? undefined })));
}

wire();
void run(vaCsv, "VA National Formulary, October 2026", "va-national-formulary-2026-10");
