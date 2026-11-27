// Scan check: is the package in the nurse's hand the drug on the order?

import { classesText } from "../reasons";
import type { GuardReason } from "../cabinet";
import { orderFor } from "../cabinet";
import type { Catalog } from "../catalog";
import { checkDose, strengthLabel, type DoseResult } from "../dose";
import type { MedOrder, PatientRecord } from "../fhir/types";
import { orderState } from "../intent";
import type { PackageIndex, PackageInfo } from "./packages";
import { readScan, type ScanRead } from "./read";

export type ScanVerdict =
  | {
      kind: "match";
      headline: string;
      pkg: PackageInfo;
      order: MedOrder;
      dose: DoseResult;
      read: ScanRead & { ok: true };
      lines: string[];
    }
  | {
      kind: "mismatch";
      headline: string;
      pkg: PackageInfo;
      /** The drug that was expected, if one was. */
      expected: string | null;
      reasons: GuardReason[];
      read: ScanRead & { ok: true };
    }
  | { kind: "expired"; headline: string; pkg: PackageInfo; expiry: string; read: ScanRead & { ok: true } }
  | { kind: "unknown"; headline: string; lines: string[]; read: ScanRead & { ok: true } }
  | { kind: "unclear"; headline: string; packages: PackageInfo[]; read: ScanRead & { ok: true } }
  | { kind: "invalid"; headline: string; error: string };

export interface ScanContext {
  index: PackageIndex;
  catalog: Catalog;
  patient: PatientRecord | null;
  /** The drug being pulled right now, if a pick is in progress. */
  expected?: string | null;
  now?: Date;
}

/** "vial" for injectables, "tablet" or "capsule" for oral solids. */
export function containerWord(form: string): string {
  if (/^injection/.test(form)) return "vial";
  if (/^tablet/.test(form)) return "tablet";
  if (/^capsule/.test(form)) return "capsule";
  return "package";
}

/** One line that names a package: "midazolam 2 mg/2 mL, NDC 0409-2305-17". */
export function describePackage(p: PackageInfo, catalog: Catalog): string {
  // "2 mg/2mL" already says the size; "5 mg/mL" does not.
  const size = p.containerMl && /\/mL$/.test(p.strength) ? `, ${p.containerMl} mL` : "";
  return `${catalog.displayName(p.generic)} ${strengthLabel(p.strength)}${size}`;
}

export function checkScan(text: string, ctx: ScanContext): ScanVerdict {
  const now = ctx.now ?? new Date();
  const read = readScan(text, now);
  if (!read.ok) return { kind: "invalid", headline: "Cannot read this barcode", error: read.error };

  const matches = read.candidates.flatMap((c) => ctx.index.resolve(c));
  if (matches.length === 0) {
    return {
      kind: "unknown",
      headline: "This code is not in our list",
      lines: [
        `NDC digits ${read.candidates.join(" or ")}.`,
        "The list has FDA prescription injectables, tablets and capsules. Check the label by eye.",
      ],
      read,
    };
  }
  const generics = new Set(matches.map((m) => m.generic));
  if (generics.size > 1) {
    return { kind: "unclear", headline: "These digits fit more than one drug", packages: matches, read };
  }
  const pkg = matches[0];
  const word = containerWord(pkg.form);
  const show = (n: string) => ctx.catalog.displayName(n);

  const expected = ctx.expected ? ctx.catalog.get(ctx.expected)?.name ?? ctx.expected : null;
  const order = orderFor(ctx.patient, pkg.generic);
  const state = order ? orderState(order) : null;
  const active = state === "verified" || state === "pending";

  if ((expected && expected !== pkg.generic) || !active || !order) {
    const reasons: GuardReason[] = [];
    const target = expected && expected !== pkg.generic ? expected : null;
    if (!active) reasons.push({ code: "no_order", text: `This patient has no active order for ${show(pkg.generic)}.` });
    if (target) {
      const t = ctx.catalog.get(target);
      const p = ctx.catalog.get(pkg.generic);
      const cls = classesText(t, p);
      if (cls) reasons.push({ code: "class", text: cls });
    }
    const ha = ctx.catalog.isHighAlert(pkg.generic);
    if (ha) reasons.push({ code: "high_alert", text: `High alert: ${ha.label.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())}. ${ha.danger}` });
    return {
      kind: "mismatch",
      headline: target ? `This ${word} is ${show(pkg.generic)}, not ${show(target)}.` : `This ${word} is ${show(pkg.generic)}. It is not on the orders.`,
      pkg,
      expected: target,
      reasons,
      read,
    };
  }

  if (read.expiry && read.expiry < now.toISOString().slice(0, 10)) {
    return { kind: "expired", headline: `This ${word} expired on ${read.expiry}.`, pkg, expiry: read.expiry, read };
  }

  const dose = checkDose(order.dose ?? null, { strength: pkg.strength, form: pkg.form, containerMl: pkg.containerMl });
  const lines = [`${describePackage(pkg, ctx.catalog)}. NDC ${pkg.ndc}.`];
  if (read.lot) lines.push(`Lot ${read.lot}${read.expiry ? `, expires ${read.expiry}` : ""}.`);
  return { kind: "match", headline: `Scan matches: ${show(pkg.generic)}`, pkg, order, dose, read, lines };
}
