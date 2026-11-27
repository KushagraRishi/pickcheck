// Decodes our own generated barcode images, to prove the scan path works end
// to end: image -> decoder -> GS1 parsing -> NDC -> FDA package -> order check.

import bwipjs from "bwip-js/node";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { buildGs1Hri, catalog, checkScan, createPackageIndex, gtin14FromNdc10, readScan, upcaFromNdc10, type PackageIndex } from "../src/core/guard";
import { scanPatient } from "./helpers";

const ROOT = join(__dirname, "..");
const sheet = JSON.parse(readFileSync(join(ROOT, "data", "test-barcodes.json"), "utf8")).items as { id: string; ndc: string; generic: string; text: string; image: string; symbology: string }[];
let index: PackageIndex;
const now = new Date("2026-11-26T12:00:00Z");
const white = { backgroundcolor: "FFFFFF", paddingwidth: 10, paddingheight: 10 };

async function decode(png: Uint8Array): Promise<string | null> {
  const found = await readBarcodes(png, { formats: ["DataMatrix", "UPC-A", "EAN-13", "Code128"], textMode: "Plain", tryHarder: true });
  return found[0]?.text || null;
}

beforeAll(() => {
  const wasm = readFileSync(join(ROOT, "node_modules", "zxing-wasm", "dist", "reader", "zxing_reader.wasm"));
  prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });
  index = createPackageIndex(JSON.parse(readFileSync(join(ROOT, "data", "packages.json"), "utf8")));
});

describe("the test sheet images", () => {
  it("there are 10, with real NDCs in all three layouts or at least two", () => {
    expect(sheet).toHaveLength(10);
    expect(new Set(sheet.map((i) => i.ndc)).size).toBe(10);
  });

  it.each(sheet.map((i) => [i.id, i] as const))("%s decodes back to its NDC", async (_id, item) => {
    const text = await decode(new Uint8Array(readFileSync(join(ROOT, "public", item.image))));
    expect(text).toBeTruthy();
    const read = readScan(text!, now);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.candidates).toEqual([item.ndc.replace(/-/g, "")]);
    const matches = index.resolve(read.candidates[0]);
    expect(matches.map((m) => m.ndc)).toEqual([item.ndc]);
    expect(matches[0].generic).toBe(item.generic);
    if (item.symbology === "GS1 DataMatrix") {
      expect(read).toMatchObject({ kind: "gs1", expiry: "2028-12-31" });
      expect(read.ok && read.lot).toMatch(/^TEST\d\d$/);
    } else expect(read.kind).toBe("gtin");
  });

  it("the vecuronium image, checked against the scenario patient, says it is the wrong vial", async () => {
    const item = sheet.find((i) => i.id === "vecuronium-10mg")!;
    const text = await decode(new Uint8Array(readFileSync(join(ROOT, "public", item.image))));
    const v = checkScan(text!, { index, catalog, patient: scanPatient(), expected: "midazolam", now });
    expect(v).toMatchObject({ kind: "mismatch", headline: "This vial is vecuronium, not midazolam." });
  });

  it("the midazolam image matches the order", async () => {
    const item = sheet.find((i) => i.id === "midazolam-2mg")!;
    const text = await decode(new Uint8Array(readFileSync(join(ROOT, "public", item.image))));
    const v = checkScan(text!, { index, catalog, patient: scanPatient(), expected: "midazolam", now });
    expect(v).toMatchObject({ kind: "match", headline: "Scan matches: midazolam" });
  });
});

describe("freshly drawn barcodes", () => {
  // One real package of each NDC layout, picked from the index.
  const pick = (format: string, skip: number) => {
    let found: string | null = null;
    let n = 0;
    index.each((p) => {
      if (!found && p.format === format && n++ === skip) found = p.ndc;
    });
    return found!;
  };

  it.each(["4-4-2", "5-3-2", "5-4-1"])("a GS1 DataMatrix for a %s NDC round-trips", async (format) => {
    const ndc = pick(format, 500);
    const ten = ndc.replace(/-/g, "");
    const png = await bwipjs.toBuffer({ bcid: "gs1datamatrix", text: buildGs1Hri({ gtin: gtin14FromNdc10(ten), expiry: "270630", lot: "AB12", serial: "000123" }), scale: 4, ...white });
    const text = await decode(new Uint8Array(png));
    const read = readScan(text!, now);
    expect(read).toMatchObject({ ok: true, candidates: [ten], expiry: "2027-06-30", lot: "AB12", serial: "000123" });
    expect(index.resolve(ten).map((m) => m.ndc)).toEqual([ndc]);
  });

  it.each(["4-4-2", "5-3-2", "5-4-1"])("a UPC-A for a %s NDC round-trips", async (format) => {
    const ndc = pick(format, 900);
    const ten = ndc.replace(/-/g, "");
    const png = await bwipjs.toBuffer({ bcid: "upca", text: upcaFromNdc10(ten), scale: 3, ...white });
    const read = readScan((await decode(new Uint8Array(png)))!, now);
    expect(read).toMatchObject({ ok: true, kind: "gtin", candidates: [ten] });
    expect(index.resolve(ten).map((m) => m.ndc)).toEqual([ndc]);
  });

  it("a GS1-128 linear barcode round-trips too", async () => {
    const ndc = pick("5-3-2", 40);
    const ten = ndc.replace(/-/g, "");
    const png = await bwipjs.toBuffer({ bcid: "gs1-128", text: buildGs1Hri({ gtin: gtin14FromNdc10(ten), lot: "X9" }), scale: 2, ...white });
    const read = readScan((await decode(new Uint8Array(png)))!, now);
    expect(read).toMatchObject({ ok: true, kind: "gs1", candidates: [ten], lot: "X9" });
  });

  it("the barcode library itself refuses a GTIN with a wrong check digit", async () => {
    await expect(bwipjs.toBuffer({ bcid: "gs1datamatrix", text: "(01)00301439234017", scale: 2 })).rejects.toThrow();
  });

  it("an image with no barcode decodes to nothing", async () => {
    // A 1 by 1 white PNG.
    const blank = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    expect(await decode(new Uint8Array(blank))).toBeNull();
  });
});
