# Data sources

Every file here is built from free, public sources. Nothing needs an API key.

## drugs.json

- Source: FDA National Drug Code (NDC) Directory, product file.
- Page: https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory
- File: https://www.accessdata.fda.gov/cder/ndctext.zip (`product.txt` inside)
- Built by `scripts/build-data.mjs` (`npm run data`). The build date is in the file.
- Kept: human prescription drugs. Left out: unapproved homeopathic products, medical gases, and products with more than 3 active ingredients (vitamin mixes and multi-salt solutions).
- One entry per generic name. The name comes from the `SUBSTANCENAME` column, lowercased, with salt and water words removed ("vecuronium bromide" becomes "vecuronium", "heparin sodium" becomes "heparin"). Salts that are the drug itself stay ("potassium chloride"). Combination products list their ingredients A to Z, joined by "and".
- `epc` is the FDA Established Pharmacologic Class, taken from the `[EPC]` entries in the `PHARM_CLASSES` column. Some new drugs have none yet.
- `forms` and `routes` are every dosage form and route listed for that generic. `aliases` are up to 4 salt forms seen on labels.

FDA also publishes the same directory as JSON through openFDA (https://download.open.fda.gov/drug/ndc/drug-ndc-0001-of-0001.json.zip). We use the text file because it is smaller and has the class column on every row.

## lookalike-pairs.json

- Source: FDA and ISMP Lists of Look-Alike Drug Names with Recommended Tall Man Letters.
- FDA list: FDA Name Differentiation Project page, content current as of 2026-06-12. https://www.fda.gov/drugs/medication-errors-related-cder-regulated-drug-products/fda-name-differentiation-project
- ISMP list: Table 2 of "FDA and ISMP Lists of Look-Alike Drug Names with Recommended Tall Man (Mixed Case) Letters", 2023 edition (PDF code MS5087). https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf
- Accessed 2026-11-26. Transcribed by hand into `../research/lookalike-pairs.json` (23 FDA groups, 106 ISMP pairs), then converted by `scripts/import-lookalikes.mjs`. Every group becomes one pair per two names in it, so the file has 175 names and 121 pairs. Brand names are marked `"brand": true`.
- FDA lists hydromorphone and mitoxantrone with no partner name. They are in `names` but in no pair.
- Neither vecuronium nor midazolam is on either list. A name list alone would not catch the Vanderbilt mix-up. That is why the check also compares drug class and the high-alert list.

## high-alert.json

- Source: ISMP List of High-Alert Medications in Acute Care Settings, 2024 edition (PDF code MS5760, dated 01/09/24).
- PDF: https://www.ismp.org/system/files/resources/2024-01/ISMP_HighAlert_AcuteCare_List_010924_MS5760.pdf
- Landing page: https://home.ecri.org/blogs/guidance-insights-tools/high-alert-medications-in-acute-care-settings
- Every class and specific drug on the list is in the file, in ISMP's words (`ismp`). We added a short label and a one-line danger in plain English. Both drugs in the Vanderbilt case are on it: vecuronium (neuromuscular blocking agents) and midazolam (moderate sedation agents, IV).
- Matching to drugs.json uses the FDA class names (`epc`), exact generic names (`names`), and routes (`routes`) for the entries ISMP limits to a route, like IV. Entries marked `"mapped": false` depend on strength, volume or setting (hypertonic saline, dextrose 20% or more, sterile water 100 mL or more), which the NDC product file cannot tell apart, so they never match.
- Loperamide is left out of the opioid class: it has the FDA opioid agonist class, but it is an antidiarrheal that acts in the gut.
- The FDA Kinase Inhibitor class also tags a few kinase inhibitors used outside cancer care (for example nintedanib). We kept them under chemotherapy.

## brands.json

- Source: the same FDA NDC product file, `PROPRIETARYNAME` column. Built by `scripts/build-data.mjs`.
- A proprietary name is kept as a brand when it is not just the generic name again. Labelers often write "Midazolam" or "Heparin Sodium in Dextrose" in that column; those are dropped. Text after the first digit is cut, so "Humulin 70/30" becomes "humulin".
- A brand can point to several generics (38 do). They are listed with the generic on the most products first.
- `main` gives, for each generic, the brand on the most products. That is the brand shown as "generic (Brand)".

## legacy-brands.json

- Source: Drugs@FDA, through the openFDA API. https://open.fda.gov/apis/drug/drugsfda/ Built by `scripts/build-legacy-brands.mjs` (`npm run data:legacy`).
- Why: the NDC directory lists what is sold now. Versed is no longer sold under that name, so it is not there. Nurses still say it.
- How: the script holds a list of 129 brand names that are common in hospital speech. Each is looked up by exact brand name. A name is kept only if Drugs@FDA has it, its active ingredient is a generic in `drugs.json`, and `brands.json` does not already have it. 49 were kept. Each entry records the application numbers as proof (Versed: NDA018654 and NDA020942).
- The list of names to look up was written by us. What is in the file is what Drugs@FDA answered.

## strengths.json

- Source: the same FDA NDC product file, `ACTIVE_NUMERATOR_STRENGTH` and `ACTIVE_INGRED_UNIT` columns. Built by `scripts/build-data.mjs`.
- For each generic: every distinct "strength|dosage form" pair, as FDA writes it ("5 mg/mL|injection, solution"). 8,838 rows for 2,056 generics. Used by the dose check.

## packages.json

- Source: the FDA NDC package file (`package.txt` in the same zip), joined to the product file. Built by `scripts/build-data.mjs`.
- Kept: packages of prescription products whose dosage form starts with INJECTION, TABLET or CAPSULE. That is 101,760 packages of 46,558 products, in 1.5 MB. The whole file has 219,838 packages; keeping all of them would roughly double the size, and a cabinet pocket mostly holds vials, syringes, tablets and capsules. The page loads this file only when a scan is first used.
- For liquids, the volume of the innermost container is read from the package description ("2 mL in 1 VIAL").
- `source.wholeFile` holds counts over the whole FDA package file, made at build time: how many packages use each NDC layout, and how many 10-digit codes stay unclear without the package list.

## rxnorm.json

- Source: RxNorm, through the RxNav API of the US National Library of Medicine. https://lhncbc.nlm.nih.gov/RxNav/APIs/ Built by `scripts/build-rxnorm.mjs` (`npm run data:rxnorm`).
- Each generic name in `drugs.json` is looked up by name. 1,984 RxNorm concept ids for 1,981 of 2,056 generics (kits are left out). These are ingredient-level ids.

## fhir/

- Made by `scripts/build-fhir.mjs` (`npm run data:fhir`). 8 synthetic patients as HL7 FHIR R4 Bundles: Patient, Encounter, MedicationRequest, and Medication where an order points to one.
- Nothing here comes from a real person. Each Bundle and each Patient carries the FHIR test-data tag (`HTEST`).
- Ingredient codes come from `rxnorm.json`. Three orders use product-level RxNorm codes, looked up in RxNav on 2026-11-26, to show the fallback to text.

## test-barcodes.json

- Made by `scripts/build-test-sheet.ts` (`npm run sheet`), with the page `public/test-barcodes.html` and the images in `public/vials/`.
- The NDCs are real, picked from `packages.json`. Lot numbers, serial numbers and expiry dates are made up.

## confusion/

- Built and described by the name-confusion model part of the project. See `docs/`.
