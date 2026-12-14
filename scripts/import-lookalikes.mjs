// Builds the look-alike name lists from ../research/lookalike-pairs.json
// (transcribed from the FDA and ISMP sources), in the shape the check uses:
// a list of names and a list of pairs. It writes two files:
//   data/lookalike-fda.json    FDA's Name Differentiation Project list only.
//                              Public domain. Committed. The app uses this one.
//   data/lookalike-pairs.json  FDA plus ISMP Table 2. Local only (gitignored):
//                              ISMP allows copies only for internal use inside
//                              healthcare organizations, so it is not published.
//                              The model build and the locked test read it.
// Run: node scripts/import-lookalikes.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = JSON.parse(readFileSync(join(ROOT, "..", "research", "lookalike-pairs.json"), "utf8"));

function build(groups) {
  const names = new Map();
  const pairs = new Map();
  for (const g of groups) {
    const brands = new Set(g.brand_names ?? []);
    const gone = new Set(g.discontinued_in_us ?? []);
    g.names.forEach((name, i) => {
      const n = names.get(name) ?? { name, tallMan: g.tallman[i], brand: brands.has(name), lists: new Set() };
      n.lists.add(g.list);
      if (gone.has(name)) n.discontinuedInUS = true;
      names.set(name, n);
    });
    for (let i = 0; i < g.names.length; i++) {
      for (let j = i + 1; j < g.names.length; j++) {
        const [a, b] = [g.names[i], g.names[j]].sort();
        const p = pairs.get(`${a}|${b}`) ?? { a, b, lists: new Set() };
        p.lists.add(g.list);
        pairs.set(`${a}|${b}`, p);
      }
    }
  }
  const sortBy = (k) => (x, y) => (x[k] < y[k] ? -1 : x[k] > y[k] ? 1 : 0);
  const outNames = [...names.values()].sort(sortBy("name")).map((n) => ({ ...n, lists: [...n.lists].sort() }));
  const outPairs = [...pairs.values()]
    .map((p) => ({ ...p, lists: [...p.lists].sort(), key: `${p.a}|${p.b}` }))
    .sort(sortBy("key"))
    .map(({ key, ...p }) => p);
  return { outNames, outPairs };
}

function write(file, source, { outNames, outPairs }) {
  const lines = (arr) => arr.map((x) => "    " + JSON.stringify(x)).join(",\n");
  const json = `{\n  "source": ${JSON.stringify(source, null, 2).replace(/\n/g, "\n  ")},\n  "names": [\n${lines(outNames)}\n  ],\n  "pairs": [\n${lines(outPairs)}\n  ]\n}\n`;
  writeFileSync(join(ROOT, "data", file), json);
  console.log(`Wrote data/${file}: ${outNames.length} names, ${outPairs.length} pairs`);
}

// Full list, local only.
write("lookalike-pairs.json", {
  title: "FDA and ISMP Lists of Look-Alike Drug Names with Recommended Tall Man Letters",
  fda: { url: src.url.FDA, edition: src.edition.FDA },
  ismp: { url: src.url.ISMP, edition: src.edition.ISMP },
  accessed: src.accessed,
  note: "FDA groups are copied from FDA's Name Differentiation Project page. ISMP pairs come from Table 2 of the ISMP 2023 PDF: each row is paired with every name in its 'Confused With' column. Every group becomes one pair per two names in it. Brand names have brand: true. LOCAL ONLY: not for publication (ISMP terms).",
}, build(src.groups));

// FDA list only, published.
write("lookalike-fda.json", {
  title: "FDA Name Differentiation Project: look-alike drug names with recommended tall man letters",
  fda: { url: src.url.FDA, edition: src.edition.FDA },
  accessed: src.accessed,
  note: "Copied from FDA's Name Differentiation Project page (a US government work). Every group becomes one pair per two names in it. Brand names have brand: true. ISMP publishes a longer list of its own; ISMP allows copies of it only for internal use inside healthcare organizations, so it is not included here.",
}, build(src.groups.filter((g) => g.list === "FDA")));
