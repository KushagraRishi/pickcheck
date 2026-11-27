// The claims checker. Every number the project states in public lives in
// claims.json. This script:
//
//   1. checks each claim against the repo (a log file, or a recomputation from
//      committed data, or a test count). External facts are listed, not checked.
//   2. checks that each claim's value really appears in the docs it names.
//   3. scans README.md, LIMITS.md, JUDGES.md and docs/*.md for numbers that look
//      like results and fails on any that no claim covers (or an allowlist
//      entry with a reason covers).
//   4. checks that CLAIMS.md is what claims.json produces.
//
//   npm run claims                 check everything (runs the test suites to count them)
//   npm run claims -- --fast       skip the claims that need a test run
//   npm run claims -- --write      rewrite CLAIMS.md from claims.json, then check
//
// Exit code 1 on any mismatch. Nothing here edits a claim: when a log moves,
// change claims.json and the prose by hand, to the logged value.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- types

export type Nature = "by_design" | "partly_by_design" | "could_fail" | "measurement" | "count" | "external";

export type Check =
  | { kind: "log"; file: string; pattern: string; group?: number }
  | { kind: "compute"; fn: string; args?: Record<string, unknown> }
  | { kind: "external"; url: string; publisher: string; date: string; quote: string; checked: string };

export interface Claim {
  id: string;
  topic: string;
  /** The plain sentence. */
  text: string;
  /** What the claim says the value is. */
  value: string | number;
  nature: Nature;
  /** Caveats, in plain words. */
  note?: string;
  /** Files that state this value. The checker looks for it there. */
  docs?: string[];
  /** Other ways the value is written in the docs (a number counts if it appears). */
  forms?: string[];
  /** Extra numbers that this claim covers in the docs. */
  covers?: (string | number)[];
  check: Check;
}

export interface AllowEntry {
  /** A doc path. */
  doc: string;
  /** "*" for the whole file, otherwise a regular expression tested against the matched text. */
  match: string;
  reason: string;
}

export interface ClaimsFile {
  topics: { id: string; title: string; intro?: string }[];
  claims: Claim[];
  allowlist: AllowEntry[];
}

export type Status = "ok" | "mismatch" | "skip" | "external";
export interface CheckResult {
  id: string;
  status: Status;
  actual: string;
  detail?: string;
}

// ---------------------------------------------------------------- text helpers

/** Removes thousands commas inside numbers and squeezes spaces. "2,402 of 2,815" becomes "2402 of 2815". */
export function normalize(s: string): string {
  let out = s;
  // Repeat: "1,234,567" needs two passes with a global regex on overlapping groups.
  for (let i = 0; i < 3; i++) out = out.replace(/(\d),(\d{3})(?!\d)/g, "$1$2");
  return out.replace(/[ \t ]+/g, " ").trim();
}

const NUM = String.raw`\d+(?:\.\d+)?`;

/** The numbers in a string, as canonical text ("100.0" becomes "100"). */
export function numberTokens(s: string): string[] {
  return (normalize(s).match(new RegExp(NUM, "g")) ?? []).map((t) => String(Number(t)));
}

/** True when `value` is stated in `docText`: as exact text, or with every number of it present. */
export function appearsIn(value: string | number, forms: string[] | undefined, docText: string): boolean {
  const doc = normalize(docText);
  const candidates = [String(value), ...(forms ?? [])].map(normalize);
  if (candidates.some((c) => doc.includes(c))) return true;
  const docNums = new Set(numberTokens(doc));
  const want = numberTokens(String(value));
  return want.length > 0 && want.every((n) => docNums.has(n));
}

// ---------------------------------------------------------------- scanning docs for result-like numbers

export interface Hit {
  /** What matched, as written. */
  text: string;
  kind: "of" | "percent" | "count";
  /** Canonical tokens that a claim must cover. */
  tokens: string[];
  line: number;
}

const COUNT_NOUNS = [
  "unit tests",
  "tests",
  "test files",
  "pairs",
  "reports",
  "patients",
  "names",
  "brands",
  "generics",
  "packages",
  "products",
  "rows",
  "features",
  "drugs",
  "barcodes",
  "codes",
  "orders",
  "cases",
  "searches",
  "NDCs",
  "claims",
  "hypotheses",
  "checks",
  "misses",
  "points",
  "pharmacies",
  "formularies",
  "drawers",
  "cabinets",
  "positives",
  "ms",
];

/** Blanks out what is not prose: code blocks, inline code, link targets, URLs, dates and times. */
export function stripNonProse(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length))
    .replace(/\]\([^)\n]*\)/g, (m) => "]" + " ".repeat(m.length - 1))
    .replace(/https?:\/\/\S+/g, (m) => " ".repeat(m.length))
    .replace(/<[^>\n]+>/g, (m) => " ".repeat(m.length))
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\s?UTC|Z)?)?/g, (m) => " ".repeat(m.length))
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, (m) => " ".repeat(m.length))
    .replace(/\b[0-9a-f]{7,40}\b/g, (m) => (/[a-f]/.test(m) && /\d/.test(m) ? " ".repeat(m.length) : m));
}

/** A number as written in prose: with or without thousands commas. */
const NUMC = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const canon = (s: string) => String(Number(s.replace(/,/g, "")));
/** A bare four-digit number from 1990 to 2100 is a year, not a count. */
const isYear = (s: string) => /^\d{4}$/.test(s) && Number(s) >= 1990 && Number(s) <= 2100;

/** Finds every result-like number in a markdown file: "N of M", percentages, and a number before a counting word. */
export function scanDoc(md: string): Hit[] {
  const hits: Hit[] = [];
  const prose = stripNonProse(md);
  const lines = prose.split("\n");
  const nounRe = COUNT_NOUNS.map((n) => n.replace(/ /g, "\\s+")).join("|");
  lines.forEach((line, i) => {
    const taken: [number, number][] = [];
    const overlaps = (a: number, b: number) => taken.some(([x, y]) => a < y && b > x);
    const push = (m: RegExpMatchArray, kind: Hit["kind"], tokens: string[]) => {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (overlaps(start, end) && kind !== "of") return;
      taken.push([start, end]);
      hits.push({ text: normalize(m[0]), kind, tokens, line: i + 1 });
    };
    for (const m of line.matchAll(new RegExp(String.raw`(?<![\w.,])(${NUMC}) of (${NUMC})(?![\w.])`, "g"))) {
      push(m, "of", [`${canon(m[1])} of ${canon(m[2])}`]);
    }
    for (const m of line.matchAll(new RegExp(String.raw`(?<![\w.,])(${NUMC})\s?%`, "g"))) {
      push(m, "percent", [canon(m[1])]);
    }
    for (const m of line.matchAll(new RegExp(String.raw`(?<![\w.,-])(${NUMC})\s+(?:[A-Za-z-]+\s+){0,2}?(?:${nounRe})\b`, "gi"))) {
      if (isYear(m[1])) continue;
      push(m, "count", [canon(m[1])]);
    }
  });
  return hits;
}

/** Numbers (canonical) that the claims for one doc cover. */
function coveredBy(claims: Claim[], doc: string): { nums: Set<string>; strings: string[] } {
  const nums = new Set<string>();
  const strings: string[] = [];
  for (const c of claims) {
    if (!c.docs?.includes(doc)) continue;
    for (const s of [String(c.value), ...(c.forms ?? []), ...(c.covers ?? []).map(String)]) {
      strings.push(normalize(s));
      for (const n of numberTokens(s)) nums.add(n);
    }
  }
  return { nums, strings };
}

export interface Uncovered {
  doc: string;
  hit: Hit;
}

/** Hits in `docs` that no claim covers and no allowlist entry excuses. */
export function findUncovered(docs: Record<string, string>, claims: Claim[], allowlist: AllowEntry[]): Uncovered[] {
  const out: Uncovered[] = [];
  for (const [doc, md] of Object.entries(docs)) {
    if (allowlist.some((a) => a.doc === doc && a.match === "*")) continue;
    const { nums, strings } = coveredBy(claims, doc);
    for (const hit of scanDoc(md)) {
      const excused = allowlist.some((a) => a.doc === doc && a.match !== "*" && new RegExp(a.match).test(hit.text));
      if (excused) continue;
      const ok = hit.kind === "of" ? strings.some((s) => s.includes(hit.tokens[0])) : nums.has(hit.tokens[0]);
      if (!ok) out.push({ doc, hit });
    }
  }
  return out;
}

// ---------------------------------------------------------------- checks

const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Reads the value of a log claim: the pattern's capture groups (or one group), joined by a space. */
export function readLog(text: string, pattern: string, group?: number): string | null {
  const m = new RegExp(pattern, "m").exec(text);
  if (!m) return null;
  const parts = group ? [m[group]] : m.slice(1);
  if (parts.some((p) => p === undefined)) return null;
  return parts.length ? parts.join(" ") : m[0];
}

export function sameValue(actual: string, value: string | number): boolean {
  return normalize(actual) === normalize(String(value)) || (isNum(actual) && isNum(String(value)) && Number(normalize(actual)) === Number(normalize(String(value))));
}
const isNum = (s: string) => /^[+-]?\d[\d,]*(\.\d+)?$/.test(s.trim());

function jsonAt(file: string, path: string): unknown {
  let cur: unknown = JSON.parse(read(file));
  for (const k of path.split(".").filter(Boolean)) cur = (cur as Record<string, unknown>)[k];
  return cur;
}

interface TestRun {
  /** Tests per file (relative path), passed or not. */
  perFile: Record<string, number>;
  failed: number;
  total: number;
  /** Names of failing tests, for the message. */
  failing: string[];
}

let vitestRun: TestRun | null | undefined;
function runVitest(): TestRun | null {
  if (vitestRun !== undefined) return vitestRun;
  const outDir = join(ROOT, ".vitest");
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, "claims-run.json");
  const r = spawnSync("npx", ["vitest", "run", "--reporter=json", `--outputFile=${out}`], { cwd: ROOT, encoding: "utf8" });
  if (!existsSync(out)) {
    vitestRun = null;
    return null;
  }
  void r;
  const j = JSON.parse(readFileSync(out, "utf8")) as { numFailedTests: number; numTotalTests: number; testResults: { name: string; assertionResults: { status: string; fullName: string }[] }[] };
  const perFile: Record<string, number> = {};
  for (const t of j.testResults) perFile[relative(ROOT, t.name)] = t.assertionResults.length;
  const failing = j.testResults.flatMap((t) => t.assertionResults.filter((a) => a.status === "failed").map((a) => `${relative(ROOT, t.name)}: ${a.fullName}`));
  vitestRun = { perFile, failed: j.numFailedTests, total: j.numTotalTests, failing };
  return vitestRun;
}

let pytestCount: number | null | undefined;
function countPytest(): number | null {
  if (pytestCount !== undefined) return pytestCount;
  const tries: [string, string[]][] = [
    [join(ROOT, "model/.venv/bin/pytest"), ["model", "--collect-only", "-q"]],
    ["pytest", ["model", "--collect-only", "-q"]],
    ["python3", ["-m", "pytest", "model", "--collect-only", "-q"]],
  ];
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
    const m = /(\d+) tests? collected/.exec((r.stdout ?? "") + (r.stderr ?? ""));
    if (r.status === 0 && m) {
      pytestCount = Number(m[1]);
      return pytestCount;
    }
  }
  pytestCount = null;
  return null;
}

type Fn = (args: Record<string, unknown>, ctx: { fast: boolean }) => string | { skip: string };

const FUNCTIONS: Record<string, Fn> = {
  /** Length of an array or number of keys at a path in a JSON file. */
  jsonLength: (a) => {
    const v = jsonAt(String(a.file), String(a.path ?? ""));
    return String(Array.isArray(v) ? v.length : Object.keys(v as object).length);
  },
  /** A plain value at a path in a JSON file. */
  jsonValue: (a) => String(jsonAt(String(a.file), String(a.path ?? ""))),
  /** Files in a folder whose names match a pattern. */
  countFiles: (a) => String(readdirSync(join(ROOT, String(a.dir))).filter((f) => new RegExp(String(a.pattern)).test(f)).length),
  /** Status or pair count of one hypothesis, from the saved results of the locked test. */
  verdict: (a) => {
    const v = (jsonAt("data/confusion/test_2025_results.json", "verdicts") as { hypothesis: string; status: string; n: number }[]).find((x) => x.hypothesis === a.hypothesis);
    if (!v) return "missing";
    return a.field === "n" ? String(v.n) : v.status;
  },
  /** How many hypotheses have a given status. */
  verdictCount: (a) => String((jsonAt("data/confusion/test_2025_results.json", "verdicts") as { status: string }[]).filter((x) => x.status === a.status).length),
  /** The commit a git tag points to. Skipped when there is no git history. */
  gitTag: (a) => {
    const r = spawnSync("git", ["rev-parse", `${String(a.tag)}^{commit}`], { cwd: ROOT, encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : { skip: "no git history or tag here (clone with tags)" };
  },
  /** Tests in the TypeScript suites. `files` are path prefixes; with none, all of them. */
  vitestTests: (a, ctx) => {
    if (ctx.fast) return { skip: "--fast" };
    const run = runVitest();
    if (!run) return { skip: "vitest did not run" };
    if (run.failed > 0) return `${run.failed} failing: ${run.failing.slice(0, 3).join("; ")}`;
    const files = (a.files as string[] | undefined) ?? [];
    const n = Object.entries(run.perFile)
      .filter(([f]) => files.length === 0 || files.some((p) => f.startsWith(p)))
      .reduce((s, [, c]) => s + c, 0);
    return String(n);
  },
  /** Tests in the Python suite, counted by pytest --collect-only. */
  pytestTests: (_a, ctx) => {
    if (ctx.fast) return { skip: "--fast" };
    const n = countPytest();
    return n === null ? { skip: "pytest not installed here" } : String(n);
  },
  /** "k of n" for a scorer's hit@10 in one section of the locked test log (from the printed percentage and pair count). */
  logHits: (a) => {
    const text = read(String(a.file));
    const sec = text.split(String(a.section))[1];
    if (!sec) return "section missing";
    const body = sec.split(/\n== /)[0];
    const n = /pairs: (\d+)/.exec(body);
    const row = new RegExp(`^${String(a.scorer)}\\s+(\\d+\\.\\d)%`, "m").exec(body);
    if (!n || !row) return "row missing";
    const total = Number(n[1]);
    const k = Math.round((Number(row[1]) * total) / 100);
    if (Math.abs((k / total) * 100 - Number(row[1])) > 0.06) return "percent does not match a whole number of pairs";
    return `${k} of ${total}`;
  },
};

export function checkClaim(c: Claim, ctx: { fast: boolean }): CheckResult {
  const k = c.check;
  if (k.kind === "external") return { id: c.id, status: "external", actual: String(c.value) };
  try {
    if (k.kind === "log") {
      if (!existsSync(join(ROOT, k.file))) return { id: c.id, status: "mismatch", actual: "", detail: `${k.file} does not exist` };
      const actual = readLog(read(k.file), k.pattern, k.group);
      if (actual === null) return { id: c.id, status: "mismatch", actual: "", detail: `pattern not found in ${k.file}` };
      return sameValue(actual, c.value) ? { id: c.id, status: "ok", actual } : { id: c.id, status: "mismatch", actual, detail: `log says ${actual}` };
    }
    const fn = FUNCTIONS[k.fn];
    if (!fn) return { id: c.id, status: "mismatch", actual: "", detail: `unknown function ${k.fn}` };
    const out = fn(k.args ?? {}, ctx);
    if (typeof out !== "string") return { id: c.id, status: "skip", actual: "", detail: out.skip };
    return sameValue(out, c.value) ? { id: c.id, status: "ok", actual: out } : { id: c.id, status: "mismatch", actual: out, detail: `computed ${out}` };
  } catch (e) {
    return { id: c.id, status: "mismatch", actual: "", detail: String((e as Error).message) };
  }
}

// ---------------------------------------------------------------- CLAIMS.md

const NATURE_WORDS: Record<Nature, string> = {
  by_design: "true by design",
  partly_by_design: "partly true by design",
  could_fail: "could have failed",
  measurement: "measured",
  count: "a count",
  external: "external fact",
};

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function sourceText(c: Claim): string {
  const k = c.check;
  if (k.kind === "log") return `log \`${k.file}\``;
  if (k.kind === "compute") {
    const a = k.args ?? {};
    const where = a.file ? ` of \`${String(a.file)}\`` : a.files ? ` over \`${(a.files as string[]).join(", ")}\`` : "";
    return `recomputed (\`${k.fn}\`${where})`;
  }
  return `[${k.publisher}](${k.url}), ${k.date}. "${k.quote}" Checked ${k.checked}.`;
}

export function renderClaimsMd(f: ClaimsFile): string {
  const lines: string[] = [];
  lines.push("# Claims");
  lines.push("");
  lines.push("<!-- Generated from claims.json by `npm run claims -- --write`. Do not edit by hand. -->");
  lines.push("");
  lines.push(
    "Every number the project states in public is in this list, with where it comes from. `npm run claims` re-checks each one against the logs and the data in this repo, checks that the docs say the same numbers, and fails when a doc has a result-like number that is not in the list.",
  );
  lines.push("");
  lines.push("How each result was produced (the column \"Kind\"):");
  lines.push("");
  lines.push("- **true by design**: follows from how the thing is built. It cannot fail, so it proves little.");
  lines.push("- **partly true by design**: the setup helps the result. The caveat is in the note.");
  lines.push("- **could have failed**: a test whose outcome was not fixed in advance. Includes the one that did fail.");
  lines.push("- **measured**: a number measured on public data. Not a pass or fail test.");
  lines.push("- **a count**: the size of a data set, or of the test suites.");
  lines.push("- **external fact**: something we did not measure. Source, date and quote are given. Not machine-checked.");
  lines.push("");
  const total = f.claims.length;
  const ext = f.claims.filter((c) => c.check.kind === "external").length;
  lines.push(`${total} claims: ${total - ext} machine-checked against this repo, ${ext} external facts.`);
  lines.push("");
  for (const t of f.topics) {
    const cs = f.claims.filter((c) => c.topic === t.id);
    lines.push(`## ${t.title}`);
    lines.push("");
    if (t.intro) {
      lines.push(t.intro);
      lines.push("");
    }
    if (cs.length === 0) {
      lines.push("_No claims yet._");
      lines.push("");
      continue;
    }
    lines.push("| ID | Claim | Value | Kind | Source |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const c of cs) {
      const note = c.note ? ` ${c.note}` : "";
      lines.push(`| \`${c.id}\` | ${cell(c.text + note)} | ${cell(String(c.value))} | ${NATURE_WORDS[c.nature]} | ${cell(sourceText(c))} |`);
    }
    lines.push("");
  }
  if (f.allowlist.length) {
    lines.push("## Numbers the scanner is told to ignore");
    lines.push("");
    lines.push("The scanner looks for result-like numbers in `README.md`, `LIMITS.md`, `JUDGES.md` and `docs/*.md`. These are the exceptions, each with its reason.");
    lines.push("");
    lines.push("| File | What | Why it is allowed |");
    lines.push("| --- | --- | --- |");
    for (const a of f.allowlist) lines.push(`| \`${a.doc}\` | ${a.match === "*" ? "the whole file" : `\`${cell(a.match)}\``} | ${cell(a.reason)} |`);
    lines.push("");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- main

export function loadClaims(): ClaimsFile {
  return JSON.parse(read("claims.json")) as ClaimsFile;
}

export function scannedDocs(): string[] {
  const docs = ["README.md", "LIMITS.md", "JUDGES.md"].filter((d) => existsSync(join(ROOT, d)));
  const dir = join(ROOT, "docs");
  if (existsSync(dir)) for (const f of readdirSync(dir).sort()) if (f.endsWith(".md")) docs.push(`docs/${f}`);
  return docs;
}

/** Structural problems in claims.json (duplicate ids, unknown topics, missing sources). */
export function lintClaims(f: ClaimsFile): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  const topics = new Set(f.topics.map((t) => t.id));
  for (const c of f.claims) {
    if (ids.has(c.id)) errs.push(`duplicate id ${c.id}`);
    ids.add(c.id);
    if (!topics.has(c.topic)) errs.push(`${c.id}: unknown topic ${c.topic}`);
    if (c.check.kind === "external" && !(c.check.url && c.check.quote && c.check.date && c.check.publisher && c.check.checked)) errs.push(`${c.id}: external claim needs url, publisher, date, quote and checked`);
    if (c.check.kind === "external" && c.check.quote.split(/\s+/).length > 25) errs.push(`${c.id}: quote is longer than 25 words`);
    if (c.check.kind === "compute" && !FUNCTIONS[c.check.fn]) errs.push(`${c.id}: unknown function ${c.check.fn}`);
  }
  for (const a of f.allowlist) if (!a.reason || a.reason.length < 15) errs.push(`allowlist ${a.doc}: needs a reason`);
  return errs;
}

function main(): number {
  const args = process.argv.slice(2);
  const fast = args.includes("--fast");
  const write = args.includes("--write");
  const f = loadClaims();
  let failures = 0;

  const lint = lintClaims(f);
  for (const e of lint) {
    console.log(`LINT  ${e}`);
    failures++;
  }

  // 1. Each claim against the repo.
  console.log("Claims");
  const rows: string[][] = [["id", "value", "status", "detail"]];
  const results = new Map<string, CheckResult>();
  for (const c of f.claims) {
    const r = checkClaim(c, { fast });
    results.set(c.id, r);
    if (r.status === "mismatch") failures++;
    rows.push([c.id, String(c.value), r.status, r.detail ?? (r.status === "ok" ? "" : "")]);
  }
  const w = rows[0].map((_, i) => Math.min(60, Math.max(...rows.map((r) => r[i].length))));
  for (const r of rows) console.log("  " + r.map((x, i) => (x.length > w[i] ? x.slice(0, w[i] - 1) + "~" : x.padEnd(w[i]))).join("  ").trimEnd());

  // 2. Each claim's value in the docs it names.
  const docText: Record<string, string> = {};
  for (const d of scannedDocs()) docText[d] = read(d);
  console.log("\nDocs state the registered values");
  let presenceFailures = 0;
  for (const c of f.claims) {
    for (const d of c.docs ?? []) {
      if (!(d in docText)) {
        if (existsSync(join(ROOT, d))) continue;
        console.log(`  MISSING FILE  ${c.id} names ${d}, which does not exist`);
        presenceFailures++;
        continue;
      }
      if (!appearsIn(c.value, c.forms, docText[d])) {
        console.log(`  NOT IN DOC  ${c.id}: ${d} does not state "${c.value}"`);
        presenceFailures++;
      }
    }
  }
  if (presenceFailures === 0) console.log("  every claim is stated as registered");
  failures += presenceFailures;

  // 3. Result-like numbers that no claim covers.
  console.log("\nScan of the docs for uncovered numbers");
  const unc = findUncovered(docText, f.claims, f.allowlist);
  for (const u of unc) console.log(`  UNCOVERED  ${u.doc}:${u.hit.line}  "${u.hit.text}"`);
  if (unc.length === 0) console.log(`  none (${Object.keys(docText).length} files scanned: ${Object.keys(docText).join(", ")})`);
  failures += unc.length;

  // 4. CLAIMS.md is up to date.
  const md = renderClaimsMd(f);
  const mdPath = join(ROOT, "CLAIMS.md");
  if (write) {
    writeFileSync(mdPath, md);
    console.log("\nCLAIMS.md written.");
  } else if (!existsSync(mdPath) || readFileSync(mdPath, "utf8") !== md) {
    console.log("\nCLAIMS.md is out of date. Run: npm run claims -- --write");
    failures++;
  } else {
    console.log("\nCLAIMS.md is up to date.");
  }

  const skipped = [...results.values()].filter((r) => r.status === "skip");
  const ok = [...results.values()].filter((r) => r.status === "ok").length;
  const ext = [...results.values()].filter((r) => r.status === "external").length;
  console.log(`\n${f.claims.length} claims: ${ok} checked and matching, ${ext} external (listed, not checked), ${skipped.length} skipped${skipped.length ? " (" + skipped.map((s) => `${s.id}: ${s.detail}`).join("; ") + ")" : ""}.`);
  console.log(failures === 0 ? "PASS" : `FAIL (${failures} problem${failures === 1 ? "" : "s"})`);
  return failures === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
