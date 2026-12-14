// The reference data the audit needs besides the model: the catalog (names,
// brands, classes, high-alert tags) and FDA's look-alike list.
// ISMP's lists are not included: ISMP allows copies only for internal use
// inside healthcare organizations (see LIMITS.md).

import { catalog, catalogData } from "../guard.ts";
import type { Catalog } from "../catalog.ts";
import type { LookalikeFile } from "../types.ts";

export interface Knowledge {
  catalog: Catalog;
  /** FDA tall man pairs, and FDA's tall man spelling of each name. */
  lookalikes: LookalikeFile;
}

export function defaultKnowledge(): Knowledge {
  return {
    catalog,
    lookalikes: catalogData.lookalikes,
  };
}
