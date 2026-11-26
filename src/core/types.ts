// Shapes of the data files in data/ and of what the check returns.

export interface Drug {
  name: string;
  epc: string[];
  forms: string[];
  routes: string[];
  aliases?: string[];
}

export interface DrugsFile {
  source: Record<string, unknown>;
  drugs: Drug[];
}

export interface LookalikeName {
  name: string;
  tallMan: string;
  brand: boolean;
  lists: string[];
}

export interface LookalikeFile {
  source: Record<string, unknown>;
  names: LookalikeName[];
  pairs: { a: string; b: string; lists: string[] }[];
}

export interface HighAlertEntry {
  id: string;
  ismp: string;
  label: string;
  danger: string;
  epc: string[];
  names: string[];
  routes: string[];
  /** Generics that have a matching class but are not what ISMP means. */
  exclude?: string[];
  excludeWhy?: string;
  mapped: boolean;
}

export interface HighAlertFile {
  source: Record<string, unknown>;
  classes: HighAlertEntry[];
  specific: HighAlertEntry[];
}

export interface PickCheckData {
  drugs: DrugsFile;
  lookalikes: LookalikeFile;
  highAlert: HighAlertFile;
}

/** What the prescriber ordered. Only `drug` is needed for the check. */
export interface Order {
  drug: string;
  dose?: string;
  route?: string;
  reason?: string;
}

export type Mode = "today" | "pickcheck";

export interface HighAlertFlag {
  id: string;
  label: string;
  danger: string;
}

export interface SearchResult {
  name: string;
  /** Name to show: tall man spelling when the name is on the look-alike list. */
  display: string;
  /** True for the ordered drug, which PickCheck pins to the top. */
  ordered: boolean;
  /** The name is a known look-alike of the ordered drug. */
  lookalike: boolean;
  /** Set when the drug is on the ISMP high-alert list. */
  highAlert: HighAlertFlag | null;
}

export type ReasonCode = "not_ordered" | "lookalike" | "class" | "high_alert";

export interface Reason {
  code: ReasonCode;
  text: string;
}

export interface CheckResult {
  verdict: "ok" | "stop";
  order: string;
  picked: string;
  reasons: Reason[];
}

export interface AuditEntry {
  time: string;
  order: string;
  picked: string;
  reasons: ReasonCode[];
  reason: string;
  secondPerson: string;
}

export type OverrideResult =
  | { ok: true; entry: AuditEntry }
  | { ok: false; error: string };
