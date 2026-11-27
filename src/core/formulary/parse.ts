// Reads a drug list from text. CSV with a header (a column called drug, generic,
// name, medication or product), a CSV without one, or one name per line.

import type { ParsedList, RawEntry } from "./types.ts";

/** Splits CSV text into rows. Handles quotes, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const NAME_HEADERS = ["drug", "drugname", "generic", "genericname", "name", "medication", "medicine", "product", "description"];
const FORM_HEADERS = ["dosageform", "form"];
const GROUP_HEADERS = ["vaclass", "class", "drugclass", "category", "group"];

const flat = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** Parses a list. Never throws: bad lines are returned in `skipped`. */
export function parseList(text: string): ParsedList {
  const rows = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length === 0) return { entries: [], column: null, skipped: [] };
  const head = rows[0].map(flat);
  const nameCol = head.findIndex((h) => NAME_HEADERS.includes(h));
  const hasHeader = nameCol >= 0;
  const col = hasHeader ? nameCol : 0;
  const formCol = hasHeader ? head.findIndex((h) => FORM_HEADERS.includes(h)) : -1;
  const groupCol = hasHeader ? head.findIndex((h) => GROUP_HEADERS.includes(h)) : -1;
  const entries: RawEntry[] = [];
  const skipped: { line: number; why: string }[] = [];
  const first = hasHeader ? 1 : 0;
  // Line numbers count the rows kept, so they match the file for ordinary files.
  rows.slice(first).forEach((r, i) => {
    const line = i + first + 1;
    const raw = (r[col] ?? "").replace(/\s+/g, " ").trim();
    if (raw === "") {
      skipped.push({ line, why: "no name" });
      return;
    }
    const e: RawEntry = { raw, line };
    const form = formCol >= 0 ? (r[formCol] ?? "").trim() : "";
    const group = groupCol >= 0 ? (r[groupCol] ?? "").trim() : "";
    if (form) e.form = form;
    if (group) e.group = group;
    entries.push(e);
  });
  return { entries, column: hasHeader ? rows[0][nameCol].trim() : null, skipped };
}
