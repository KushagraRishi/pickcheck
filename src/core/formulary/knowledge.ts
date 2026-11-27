// The reference data the audit needs besides the model: the catalog (names,
// brands, classes, ISMP high-alert), the FDA and ISMP look-alike lists, and the
// ISMP List of Confused Drug Names.

import confusedFile from "../../../data/confusion/ismp_confused_pairs.json";
import { catalog, catalogData } from "../guard.ts";
import type { Catalog } from "../catalog.ts";
import type { LookalikeFile } from "../types.ts";

export interface Knowledge {
  catalog: Catalog;
  /** FDA and ISMP tall man pairs, with the list each came from, and the published tall man spelling of each name. */
  lookalikes: LookalikeFile;
  /** ISMP List of Confused Drug Names (June 2024). */
  confused: { a: string; b: string }[];
}

export function defaultKnowledge(): Knowledge {
  return {
    catalog,
    lookalikes: catalogData.lookalikes,
    confused: (confusedFile as { pairs: { a: string; b: string }[] }).pairs,
  };
}
