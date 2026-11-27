// Shapes used by the cabinet audit.

/** One row of a drug list as the user gave it. */
export interface RawEntry {
  /** The drug name as written. */
  raw: string;
  /** Dosage form, if the list has that column. */
  form?: string;
  /** Drug class code or name, if the list has one. */
  group?: string;
  /** 1-based line number in the file, for messages. */
  line: number;
}

/** How a list name was matched to an FDA name. */
export type MapMethod =
  /** The cleaned name is an FDA generic name or a salt form of one. */
  | "exact"
  /** A brand or a "(EQV-BRAND)" note named the drug. */
  | "brand"
  /** The FDA name is the list name plus a salt word (candesartan, candesartan cilexetil). */
  | "salt-word"
  /** A biosimilar suffix was dropped (adalimumab-bwwd, adalimumab). */
  | "biosimilar";

export interface Mapping {
  raw: string;
  /** The FDA generic name PickCheck knows, or null. */
  fda: string | null;
  method: MapMethod | null;
  /** Why there is no match, when there is none. */
  why?: "supply" | "no-match";
}

/** One drug of the list after mapping. Several rows (forms, strengths) give one drug. */
export interface FormularyDrug {
  /** FDA generic name, lowercase. */
  name: string;
  /** The list's own spellings that mapped here. */
  raws: string[];
  forms: string[];
  groups: string[];
  /** Brand names the nurse may type for it (from the catalog). */
  brands: string[];
}

export interface MapResult {
  drugs: FormularyDrug[];
  mappings: Mapping[];
  /** Distinct list names. */
  distinct: number;
  mapped: number;
  /** Distinct list names set aside because they are supplies, not drugs. */
  supplies: number;
  unmapped: Mapping[];
  byMethod: Record<MapMethod, number>;
}

export interface ParsedList {
  entries: RawEntry[];
  /** Name of the column the drug names came from, or null when the file had no header. */
  column: string | null;
  /** Lines that were skipped, with a reason. */
  skipped: { line: number; why: string }[];
}

/** The plain reasons behind a score, in the order a pharmacist reads them. */
export type ReasonKey =
  | "first-letters"
  | "last-letters"
  | "sound"
  | "spelling"
  | "strength"
  | "form"
  | "route"
  | "class";

export interface Reason {
  key: ReasonKey;
  text: string;
}

export type ListStatus = "FDA list" | "ISMP list" | "FDA and ISMP lists" | "ISMP confused names" | "new find";

export interface RiskyPair {
  a: string;
  b: string;
  /** Model score, 0 to 1. A ranking, not a probability. */
  score: number;
  /** Rank of `b` among the 10 nearest names of `a`, or null when it is not in the top 10. */
  rankBinA: number | null;
  /** Rank of `a` among the 10 nearest names of `b`, or null. */
  rankAinB: number | null;
  /** Each is in the other's top 10. */
  mutual: boolean;
  /** Share (0 to 100) of random pairs of different drugs that score lower. */
  percentile: number;
  reasons: Reason[];
  status: ListStatus;
  /** True when the pair is on an FDA or ISMP list. */
  onList: boolean;
  highAlertA: string | null;
  highAlertB: string | null;
  /** True when either drug is on the ISMP high-alert list. */
  highAlert: boolean;
  classA: string[];
  classB: string[];
  /** True when the two drugs share no FDA drug class (a mix-up across classes is worse). */
  crossClass: boolean;
  /** Tall man spellings suggested for the pair. */
  tallA: string;
  tallB: string;
  /** Storage advice level. */
  advice: Advice;
}

export type Advice = "separate" | "apart" | "watch";

export interface LettersNeeded {
  name: string;
  /** Fewest typed letters that leave this drug as the only match, by generic names. null when even the whole name matches another drug. */
  generic: number | null;
  /** The same, when brand names and ingredients also match. */
  withBrands: number | null;
}

export interface LetterStats {
  /** For k = 2, 3, 4, 5: drugs still shared with another drug after k letters. */
  generic: Record<number, number>;
  withBrands: Record<number, number>;
  drugs: number;
}

export interface AuditResult {
  /** The rank rule: a pair is flagged when one name is in the other's top K. */
  topK: number;
  drugs: number;
  pairs: RiskyPair[];
  letters: LettersNeeded[];
  letterStats: LetterStats;
  /** Pair counts for the headline. */
  counts: {
    risky: number;
    /** Pairs where each drug is in the other's top 10 (the stricter rule). */
    mutual: number;
    onList: number;
    newFind: number;
    highAlert: number;
    crossClass: number;
    separate: number;
    drugsInRiskyPair: number;
  };
}
