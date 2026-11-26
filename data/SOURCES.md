# Data sources

All three files are free and public. Nothing here needs an API key.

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
