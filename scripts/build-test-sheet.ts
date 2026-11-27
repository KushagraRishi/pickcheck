// Makes the barcode test sheet, so the scan check can be tried with a phone
// camera or by dropping in an image.
//
// The NDCs are real: each one is picked from data/packages.json (FDA NDC
// directory). Lot numbers, serial numbers and dates are made up.
//
// Output:
//   public/test-barcodes.html   a page to print or to show on a screen
//   public/vials/*.png          the same barcodes as images (used by the demo and the tests)
//   data/test-barcodes.json     what each barcode holds
//
// Run: npm run sheet

import bwipjs from "bwip-js/node";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strengthLabel } from "../src/core/dose.ts";
import { buildGs1Hri } from "../src/core/scan/gs1.ts";
import { gtin14FromNdc10, upcaFromNdc10 } from "../src/core/scan/ndc.ts";
import { createPackageIndex, type PackageInfo, type PackagesFile } from "../src/core/scan/packages.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const index = createPackageIndex(JSON.parse(readFileSync(join(ROOT, "data", "packages.json"), "utf8")) as PackagesFile);

interface Want {
  id: string;
  generic: string;
  strength: string;
  form: RegExp;
  /** Container volume to prefer, in mL. */
  ml?: number;
  symbology: "gs1datamatrix" | "upca";
  group: string;
  note: string;
}

const WANT: Want[] = [
  { id: "midazolam-2mg", generic: "midazolam", strength: "2 mg/2mL", form: /^injection/, symbology: "gs1datamatrix", group: "The Vanderbilt pair", note: "Sedative. The drug that was ordered." },
  { id: "vecuronium-10mg", generic: "vecuronium", strength: "10 mg/1", form: /^injection/, symbology: "gs1datamatrix", group: "The Vanderbilt pair", note: "Paralytic. The drug that was pulled." },
  { id: "midazolam-50mg", generic: "midazolam", strength: "5 mg/mL", form: /^injection/, ml: 10, symbology: "gs1datamatrix", group: "Same drug, bigger vial", note: "Holds many doses. The dose check warns." },
  { id: "vecuronium-20mg", generic: "vecuronium", strength: "20 mg/1", form: /^injection/, symbology: "upca", group: "Same drug, bigger vial", note: "A UPC-A, the older kind of barcode." },
  { id: "hydroxyzine-25mg", generic: "hydroxyzine", strength: "25 mg/1", form: /^tablet/, symbology: "gs1datamatrix", group: "Look-alike pair", note: "For itching and anxiety." },
  { id: "hydralazine-25mg", generic: "hydralazine", strength: "25 mg/1", form: /^tablet/, symbology: "gs1datamatrix", group: "Look-alike pair", note: "For high blood pressure." },
  { id: "prednisone-20mg", generic: "prednisone", strength: "20 mg/1", form: /^tablet/, symbology: "gs1datamatrix", group: "Look-alike pair", note: "A steroid." },
  { id: "prednisolone-5mg", generic: "prednisolone", strength: "5 mg/1", form: /^tablet/, symbology: "gs1datamatrix", group: "Look-alike pair", note: "A different steroid." },
  { id: "heparin-1000", generic: "heparin", strength: "1000 [USP'U]/mL", form: /^injection/, symbology: "gs1datamatrix", group: "Ten times apart", note: "1,000 units in each mL." },
  { id: "heparin-10000", generic: "heparin", strength: "10000 [USP'U]/mL", form: /^injection/, symbology: "gs1datamatrix", group: "Ten times apart", note: "10,000 units in each mL. Ten times stronger." },
];

function pick(w: Want): PackageInfo {
  const all = index.forGeneric(w.generic, 5000).filter((p) => p.strength === w.strength && w.form.test(p.form) && (w.ml === undefined || p.containerMl === w.ml));
  if (all.length === 0) throw new Error(`No package for ${w.id}`);
  // The same one every run: lowest NDC.
  return all.sort((a, b) => (a.ndc < b.ndc ? -1 : 1))[0];
}

const white = { backgroundcolor: "FFFFFF", paddingwidth: 10, paddingheight: 10 };
mkdirSync(join(ROOT, "public", "vials"), { recursive: true });
const items: Record<string, unknown>[] = [];
const cards: string[] = [];
let lastGroup = "";
for (const [i, w] of WANT.entries()) {
  const p = pick(w);
  const ten = p.ndc.replace(/-/g, "");
  const lot = `TEST${String(i + 1).padStart(2, "0")}`;
  const gtin = gtin14FromNdc10(ten);
  const text = w.symbology === "upca" ? upcaFromNdc10(ten) : buildGs1Hri({ gtin, expiry: "281231", lot, serial: `PC${1000 + i}` });
  const opts = w.symbology === "upca" ? { bcid: "upca", text, includetext: true, textxalign: "center" as const } : { bcid: "gs1datamatrix", text };
  const svg = bwipjs.toSVG({ ...opts, scale: w.symbology === "upca" ? 2 : 4, ...white });
  const png = await bwipjs.toBuffer({ ...opts, scale: w.symbology === "upca" ? 3 : 6, ...white });
  writeFileSync(join(ROOT, "public", "vials", `${w.id}.png`), png);
  const label = `${p.generic} ${strengthLabel(p.strength)}${p.containerMl && /\/mL$/.test(p.strength) ? `, ${p.containerMl} mL` : ""}`;
  items.push({ id: w.id, generic: p.generic, label, ndc: p.ndc, format: p.format, strength: p.strength, form: p.form, containerMl: p.containerMl, symbology: w.symbology === "upca" ? "UPC-A" : "GS1 DataMatrix", text, image: `vials/${w.id}.png`, group: w.group });
  if (w.group !== lastGroup) {
    if (lastGroup) cards.push("</div>");
    cards.push(`<h2>${w.group}</h2><div class="row">`);
    lastGroup = w.group;
  }
  cards.push(`<figure><div class="code">${svg}</div><figcaption><strong>${label}</strong><span>${p.form}</span><span>NDC ${p.ndc} (${p.format})</span><span>${w.symbology === "upca" ? "UPC-A" : "GS1 DataMatrix"}: ${text}</span><em>${w.note}</em></figcaption></figure>`);
}
cards.push("</div>");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>PickCheck barcode test sheet</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #17262a; margin: 2rem auto; max-width: 60rem; padding: 0 1.25rem; }
  h1 { font-family: Georgia, serif; font-weight: 400; font-size: 2rem; margin: 0 0 0.4rem; }
  h2 { font-family: Georgia, serif; font-weight: 400; font-size: 1.3rem; margin: 2rem 0 0.75rem; }
  p { color: #61727a; margin: 0.2rem 0; max-width: 46rem; line-height: 1.45; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 1rem; }
  figure { margin: 0; border: 1px solid #e2e8ea; border-radius: 1rem; padding: 1rem; display: flex; gap: 1rem; align-items: center; break-inside: avoid; background: #fff; }
  .code { flex: none; width: 8.5rem; display: grid; place-items: center; }
  .code svg { width: 100%; height: auto; }
  figcaption { display: grid; gap: 0.2rem; font-size: 0.85rem; min-width: 0; overflow-wrap: anywhere; }
  figcaption strong { font-size: 1.05rem; }
  figcaption span { color: #61727a; }
  figcaption em { font-style: normal; color: #0b7d6c; }
  @media print { body { margin: 0.5cm auto; } }
</style>
</head>
<body>
<h1>PickCheck barcode test sheet</h1>
<p>Open PickCheck, choose Scan, and point the camera at a code. Or save a code as an image and drop it in.</p>
<p>The NDC in each code is real. It comes from the FDA NDC directory. The lot numbers, serial numbers and dates are made up. This sheet is for testing only. Do not put these labels on real medicine.</p>
${cards.join("\n")}
</body>
</html>
`;
writeFileSync(join(ROOT, "public", "test-barcodes.html"), html);
writeFileSync(
  join(ROOT, "data", "test-barcodes.json"),
  JSON.stringify({ note: "Barcodes on the test sheet. Real NDCs from the FDA NDC directory. Lot, serial and expiry are made up.", items }, null, 2) + "\n",
);
console.log(`Wrote public/test-barcodes.html, ${items.length} images in public/vials/ and data/test-barcodes.json`);
for (const it of items) console.log(`  ${it.id}: ${it.label}, NDC ${it.ndc} (${it.format}), ${it.symbology}`);
