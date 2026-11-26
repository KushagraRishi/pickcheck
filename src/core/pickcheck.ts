// The check itself. No DOM, no network, no randomness: the same input
// always gives the same answer, and every stop says why in plain words.

import { normalizeName } from "./normalize";
import type {
  AuditEntry,
  CheckResult,
  Drug,
  HighAlertEntry,
  HighAlertFlag,
  Mode,
  Order,
  OverrideResult,
  PickCheckData,
  Reason,
  SearchResult,
} from "./types";

export interface PickCheckOptions {
  /** Clock for audit entries. Tests pass a fixed one. */
  now?: () => Date;
}

export interface PickCheck {
  search(query: string, opts: { order?: Order | string; mode: Mode }): SearchResult[];
  checkPick(order: Order | string, pickedName: string): CheckResult;
  override(pick: CheckResult, input: { reason: string; secondPerson: string }): OverrideResult;
  isHighAlert(name: string): HighAlertFlag | null;
  displayName(name: string): string;
  drugs: Drug[];
  audit: AuditEntry[];
}

const ingredients = (name: string) => name.split(" and ");
// "Paralytic" becomes "paralytic", but "IV sedative" keeps its acronym.
const lowerFirst = (s: string) => s.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());

/** "Nondepolarizing Neuromuscular Blocker" becomes "a neuromuscular blocker". */
export function classPhrase(epc: string): string {
  const special: Record<string, string> = {
    "Nondepolarizing Neuromuscular Blocker": "neuromuscular blocker",
    "Depolarizing Neuromuscular Blocker": "neuromuscular blocker",
    "Anti-coagulant": "blood thinner",
  };
  const words = (special[epc] ?? epc).split(" ").map((w) =>
    // Lowercase plain capitalized words, keep acronyms like GLP-1 or HMG-CoA.
    /^[A-Z][a-z]+(-[a-z]+)*$/.test(w) ? w.toLowerCase() : w,
  );
  const phrase = words.join(" ");
  return `${/^[aeiou]/i.test(phrase) ? "an" : "a"} ${phrase}`;
}

export function createPickCheck(data: PickCheckData, options: PickCheckOptions = {}): PickCheck {
  const now = options.now ?? (() => new Date());
  const drugs = data.drugs.drugs;
  const byName = new Map<string, Drug>();
  for (const d of drugs) byName.set(d.name, d);
  // Labels sometimes use a salt form; map those to the generic too.
  for (const d of drugs) for (const a of d.aliases ?? []) if (!byName.has(a)) byName.set(a, d);

  const tallMan = new Map<string, string>();
  for (const n of data.lookalikes.names) tallMan.set(n.name, n.tallMan);

  const pairs = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!pairs.has(a)) pairs.set(a, new Set());
    pairs.get(a)!.add(b);
  };
  for (const p of data.lookalikes.pairs) {
    link(p.a, p.b);
    link(p.b, p.a);
  }

  const highAlertEntries: HighAlertEntry[] = [...data.highAlert.classes, ...data.highAlert.specific].filter(
    (e) => e.mapped,
  );

  function resolve(name: string): Drug | undefined {
    const key = normalizeName(name);
    return byName.get(key) ?? byName.get(name.toLowerCase().trim());
  }

  function isHighAlert(name: string): HighAlertFlag | null {
    const d = resolve(name);
    const key = d?.name ?? normalizeName(name);
    for (const e of highAlertEntries) {
      const routeOk = e.routes.length === 0 || (d?.routes ?? []).some((r) => e.routes.includes(r));
      if (!routeOk || e.exclude?.includes(key)) continue;
      const byClass = d ? d.epc.some((c) => e.epc.includes(c)) : false;
      const byNameMatch = e.names.includes(key);
      if (byClass || byNameMatch) return { id: e.id, label: e.label, danger: e.danger };
    }
    return null;
  }

  function displayName(name: string): string {
    const key = normalizeName(name) || name.toLowerCase();
    if (tallMan.has(key)) return tallMan.get(key)!;
    return ingredients(key)
      .map((part) => tallMan.get(part) ?? part)
      .join(" and ");
  }

  function areLookalikes(a: string, b: string): boolean {
    const A = ingredients(normalizeName(a));
    const B = ingredients(normalizeName(b));
    // Brand names on the list are not split into ingredients.
    A.push(a.toLowerCase().trim());
    B.push(b.toLowerCase().trim());
    return A.some((x) => B.some((y) => x !== y && pairs.get(x)?.has(y)));
  }

  const orderName = (o: Order | string) => (typeof o === "string" ? o : o.drug);

  function search(query: string, opts: { order?: Order | string; mode: Mode }): SearchResult[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // A cabinet search: names that start with what was typed, A to Z.
    const hits = drugs.filter((d) => d.name.startsWith(q));
    if (opts.mode === "today") {
      return hits.map((d) => ({ name: d.name, display: d.name, ordered: false, lookalike: false, highAlert: null }));
    }
    const ordered = opts.order ? normalizeName(orderName(opts.order)) : "";
    const orderDrug = ordered ? resolve(ordered) : undefined;
    const tag = (d: Drug, isOrdered: boolean): SearchResult => ({
      name: d.name,
      display: displayName(d.name),
      ordered: isOrdered,
      lookalike: !isOrdered && ordered !== "" && areLookalikes(ordered, d.name),
      highAlert: isHighAlert(d.name),
    });
    const rest = hits.filter((d) => d.name !== orderDrug?.name).map((d) => tag(d, false));
    // The ordered drug goes first even when the search text does not match
    // it, because nurses often type a brand name or the wrong letters.
    return orderDrug ? [tag(orderDrug, true), ...rest] : rest;
  }

  function checkPick(order: Order | string, pickedName: string): CheckResult {
    const ordered = normalizeName(orderName(order));
    const picked = normalizeName(pickedName);
    const oDrug = resolve(ordered);
    const pDrug = resolve(picked);
    const oKey = oDrug?.name ?? ordered;
    const pKey = pDrug?.name ?? picked;
    if (oKey === pKey) return { verdict: "ok", order: oKey, picked: pKey, reasons: [] };

    const reasons: Reason[] = [
      { code: "not_ordered", text: `You ordered ${displayName(oKey)}. This is ${displayName(pKey)}.` },
    ];
    if (areLookalikes(orderName(order), pickedName) || areLookalikes(oKey, pKey)) {
      reasons.push({
        code: "lookalike",
        text: `These names look alike: ${displayName(oKey)} and ${displayName(pKey)}.`,
      });
    }
    if (oDrug && pDrug && oDrug.epc.length && pDrug.epc.length && !oDrug.epc.some((c) => pDrug.epc.includes(c))) {
      reasons.push({
        code: "class",
        text: `You ordered ${classPhrase(oDrug.epc[0])}. This is ${classPhrase(pDrug.epc[0])}.`,
      });
    }
    const ha = isHighAlert(pKey);
    if (ha) reasons.push({ code: "high_alert", text: `High alert: ${lowerFirst(ha.label)}. ${ha.danger}` });
    return { verdict: "stop", order: oKey, picked: pKey, reasons };
  }

  const audit: AuditEntry[] = [];

  function override(pick: CheckResult, input: { reason: string; secondPerson: string }): OverrideResult {
    if (pick.verdict !== "stop") return { ok: false, error: "Nothing to override. The pick matches the order." };
    const reason = input.reason.trim();
    const initials = input.secondPerson.trim().toUpperCase();
    if (reason.length < 4) return { ok: false, error: "Type a reason." };
    if (!/^[A-Z]{2,3}$/.test(initials)) return { ok: false, error: "A second person must add their initials." };
    const entry: AuditEntry = {
      time: now().toISOString(),
      order: pick.order,
      picked: pick.picked,
      reasons: pick.reasons.map((r) => r.code),
      reason,
      secondPerson: initials,
    };
    audit.push(entry);
    return { ok: true, entry };
  }

  return { search, checkPick, override, isHighAlert, displayName, drugs, audit };
}
