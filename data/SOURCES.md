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
- PDF used: https://www.ismp.org/sites/default/files/attachments/2017-11/tallmanletters.pdf (the copy dated 2016 in its footer, as archived on 2025-01-08 at https://web.archive.org/web/20250108202420/https://www.ismp.org/sites/default/files/attachments/2017-11/tallmanletters.pdf).
- Current page: https://home.ecri.org/blogs/guidance-insights-tools/look-alike-drug-names-with-recommended-tall-man-mixed-case-letters. It cites a 2023 edition, but the download sits behind a sign-up form, so we did not use it.
- Transcribed on 2026-11-26 from Table 1 (FDA list) and Table 2 (ISMP list). Each row says "name: confused with". We turned each row into one pair per name it lists, and removed repeats. That gives 168 names and 114 pairs. Brand names are marked `"brand": true`.

## high-alert.json

- Source: ISMP List of High-Alert Medications in Acute Care Settings, 2018 edition.
- PDF used: https://www.ismp.org/sites/default/files/attachments/2018-08/highAlert2018-Acute-Final.pdf (archived at https://web.archive.org/web/20250123114516/https://www.ismp.org/sites/default/files/attachments/2018-08/highAlert2018-Acute-Final.pdf).
- Current page: https://home.ecri.org/blogs/guidance-insights-tools/high-alert-medications-in-acute-care-settings. It cites a 2024 edition, also behind a sign-up form.
- Every class and specific drug on the list is in the file, in ISMP's words (`ismp`). We added a short label and a one-line danger in plain English.
- Matching to drugs.json uses the FDA class names (`epc`), exact generic names (`names`), and routes (`routes`) for the classes ISMP limits to IV use. Entries marked `"mapped": false` depend on strength, volume or setting (hypertonic saline, dextrose 20% or more, sterile water 100 mL or more), which the NDC product file cannot tell apart, so they never match.
- Loperamide is left out of the opioid class: it has the FDA opioid agonist class, but it is an antidiarrheal that acts in the gut.
