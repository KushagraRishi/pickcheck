// Ready-to-use check built from the data files in data/.

import drugs from "../../data/drugs.json";
import lookalikes from "../../data/lookalike-pairs.json";
import highAlert from "../../data/high-alert.json";
import { createPickCheck } from "./pickcheck";
import type { DrugsFile, HighAlertFile, LookalikeFile, PickCheckData } from "./types";

export const data: PickCheckData = {
  drugs: drugs as DrugsFile,
  lookalikes: lookalikes as LookalikeFile,
  highAlert: highAlert as HighAlertFile,
};

const defaultCheck = createPickCheck(data);

export const search = defaultCheck.search;
export const checkPick = defaultCheck.checkPick;
export const override = defaultCheck.override;
export const isHighAlert = defaultCheck.isHighAlert;
export const displayName = defaultCheck.displayName;
export const audit = defaultCheck.audit;

export { createPickCheck, classPhrase } from "./pickcheck";
export { normalizeName, normalizeSubstance } from "./normalize";
export type * from "./types";
