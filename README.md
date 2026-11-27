# PickCheck

A guard for the override at the hospital medicine cabinet. When a nurse searches the whole cabinet, PickCheck works out which drug she is after, ranks the results, and stops a pick that has no order behind it, before the drawer opens.

## Why

In December 2017 at Vanderbilt University Medical Center, a nurse was meant to give Versed (midazolam), a sedative, before a scan. She did not find it at the cabinet, used the override, typed "VE", and took vecuronium, a paralytic. The patient died. ([ISMP, 2019](https://home.ecri.org/blogs/ismp-news/ismp-calls-for-a-system-based-response-to-errors-not-criminal-prosecution), [KFF Health News, 2022](https://kffhealthnews.org/courts/radonda-vaught-fatal-drug-error-vanderbilt-hospital-responsibility/))

Two details matter:

- The cabinet showed generic names only ([ECRI, 2019](https://blog.ecri.org/avoiding-the-blame-game-in-preventing-medical-errors)). "Versed" is a brand name. Its generic starts with "mi", so "VE" could never find it.
- An override skips the pharmacist's review of the order ([AHRQ PSNet, quoting ISMP](https://psnet.ahrq.gov/web-mm/verbal-orders-and-medication-overrides-dangerous-combination)).

## What is new in this version

The first version compared the pick with the order. That was too simple, and it missed the point. On the normal path a pharmacist has already checked the order, so that comparison is already made. The error happened on the other path, the override, where the nurse searches everything and nothing checks the pick.

So the demo now has the two cabinet modes, and PickCheck guards the second one:

- **Profile**: only the orders a pharmacist has checked.
- **Override**: every drug in the cabinet. "Today" is a search on the first letters of the generic name, A to Z, and the drawer opens for whatever is picked. "With PickCheck" is the guard below.

## How it works

1. **Brand and generic search.** Typing "versed" finds midazolam and shows "midazolam (Versed)". Brand names come from the FDA NDC directory. Versed itself is no longer sold under that name, so it is missing there; a short list of old brand names is checked against Drugs@FDA.
2. **Orders in FHIR.** The patient's orders are read as HL7 FHIR R4 `MedicationRequest` resources: RxNorm codes or free text, status, dose, route, and whether a pharmacist has checked the order yet.
3. **Intent.** The letters typed are matched against the patient's orders, checked or not. "Did you mean midazolam (Versed)? It is on this patient's orders, waiting for pharmacist review." That drug goes first, with the reason.
4. **Risk on every row.** A name mix-up score against the intended drug (from a trained model, see `docs/`), the FDA drug class, and the ISMP high-alert list.
5. **Hard stop.** A high-alert drug with no active order does not open on one tap. It needs a reason from a short list, a second person, and it is logged. If no reason fits, the drawer stays shut. Each stop gives plain reasons:
   - "The order is for midazolam (Versed). This is vecuronium."
   - "Versed and vecuronium both start with "ve"."
   - "The order is for a benzodiazepine. This is a neuromuscular blocker."
   - "High alert: paralytic. Stops breathing. Only with a ventilator."
6. **Dose check.** The ordered dose is compared with the real strength of the product. It flags ten times too much or too little, and says so when it cannot compare (a dose per kg, a drip rate, mg against units).
7. **Scan check.** The camera (or a dropped image) reads the vial barcode: UPC-A or GS1 DataMatrix. The check digit is verified, the NDC is taken out and looked up in the FDA package list. "This vial is vecuronium, not midazolam."
8. **Log.** Every search, stop, override and scan is kept as a FHIR `AuditEvent`, and can be saved as JSON or CSV.

The guard itself is plain rules over public data. The same input always gives the same answer. The only trained part is the name mix-up score.

## Numbers

Copied from the logs in `logs/`. Run the scripts to get them again.

**Brand search** (`logs/brand.txt`): 2,766 brand names from the FDA data plus 49 old ones.

- A nurse types the first 2 letters of a brand name. Today's generic-only search does not show the right drug at all for 2,402 of 2,815 brands (85.3%).
- In 1,139 of those 2,402 searches (47.4%), the list shows a high-alert drug from another drug class instead.
- With 5 letters, which ISMP has recommended since 2019, the right generic shows for 106 of 2,815 (3.8%).
- Brand-aware search shows it every time. That is by design: it searches the same brand list.

**Intent** (`logs/intent.txt`): 8 synthetic patients, 39 orders, 300 simulated searches (first 2 to 5 letters of the generic or the brand).

| | Today | PickCheck |
| --- | --- | --- |
| Intended drug is the first row | 71 of 300 (23.7%) | 287 of 300 (95.7%) |
| Intended drug is shown at all | 160 of 300 (53.3%) | 300 of 300 (100.0%) |
| A high-alert drug of another class is above it | 64 of 300 (21.3%) | 2 of 300 (0.7%) |

The 13 misses are searches where two of the same patient's orders match the same letters. The patients are made up and few, and the test assumes the nurse wants a drug that is on the orders, so part of PickCheck's score is by design. The log says this too.

**Barcode** (`logs/barcode.txt`): 300 real NDCs, drawn as barcodes and read back.

- Decoded and resolved to the right hyphenated NDC: 300 of 300.
- 10 digits alone can be split three ways (4-4-2, 5-3-2, 5-4-1). With only a list of labeler codes, 202,532 of 219,834 codes (92.1%) stay unclear. With the FDA package list, each one has a single answer: no two packages share their 10 digits.
- One changed digit, or a barcode that is not a drug code: 300 of 300 refused, both ways.
- The barcodes are clean images made by a script. A camera on a real vial was not tested.

**Dose** (`logs/dose.txt`): 8,838 real strength rows.

- 100 of 624 generics (16.0%) have two real tablet or capsule strengths that are 10 times apart or more.
- Order one strength, pick the other: 606 of 606 such picks are flagged.
- 7,103 of 8,838 rows (80.4%) can be compared with a dose. The rest are refused and shown as "the dose was not checked".
- Doses built from a product's own strength pass or flag at 100%. That is by design.

**Tests**: 841 unit tests for the guard (`npm test` also runs the name model's own tests).

The first version's reports still run: `logs/gap.txt` (how crowded a first-letters search is) and `logs/eval.txt`.

## Run it

Needs Node 22 or newer.

```sh
npm install
npm test             # unit tests (Vitest)
npm run dev          # the page at http://localhost:5173
npm run build        # static site in dist/

npm run eval:guard   # writes logs/brand.txt, intent.txt, barcode.txt, dose.txt
npm run gap          # writes logs/gap.txt
npm run eval         # writes logs/eval.txt
```

Add `?demo=1` to the page address to watch the story play by itself (about 43 seconds, loops, with a pause button).

To try the scan, open `/test-barcodes.html`, then choose Scan in PickCheck and point a camera at a code, or use the test vial buttons.

To rebuild the data (all files are committed, so this is optional):

```sh
npm run data         # FDA NDC directory: drugs, brands, strengths, packages
npm run data:legacy  # old brand names, checked against Drugs@FDA
npm run data:rxnorm  # RxNorm codes from RxNav
npm run data:fhir    # the synthetic patients
npm run sheet        # the barcode test sheet
```

## Code

- `src/core/`: the guard. No DOM code.
  - `catalog.ts` brand and generic search. `fhir/` reads orders. `intent.ts` guesses the intended drug. `cabinet.ts` the two modes, ranking, risk and the pick decision. `hardstop.ts` the hard stop state machine. `dose.ts` the dose check. `scan/` barcodes and NDCs. `audit.ts` the log. `config.ts` every threshold.
  - `confusability/` the name mix-up score (trained model). `pickcheck.ts` the first version's check.
- `src/web/`: the page, plain TypeScript and CSS.
- `scripts/`: data builds and the reports.
- `tests/`: Vitest tests, including the Vanderbilt scenario end to end and a round trip through our own barcode images.
- `model/`, `docs/`: the name mix-up model and its locked test.

## Data

All free and public. Details in `data/SOURCES.md`.

- [FDA National Drug Code Directory](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory): generic names, classes, brand names, strengths, packages.
- [Drugs@FDA through openFDA](https://open.fda.gov/apis/drug/drugsfda/): old brand names.
- [RxNorm through RxNav](https://lhncbc.nlm.nih.gov/RxNav/APIs/): codes for reading FHIR orders.
- [FDA Name Differentiation Project](https://www.fda.gov/drugs/medication-errors-related-cder-regulated-drug-products/fda-name-differentiation-project) and the [ISMP look-alike list](https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf) (2023).
- [ISMP List of High-Alert Medications in Acute Care Settings](https://www.ismp.org/system/files/resources/2024-01/ISMP_HighAlert_AcuteCare_List_010924_MS5760.pdf) (2024).

The patients are synthetic. There is no real patient data anywhere in this project.

## Limits

See `LIMITS.md`. In short: it is a demo, not connected to a real cabinet; the patients are made up; no nurse has used it; the reason lists for the hard stop were not reviewed by clinicians; and the barcode test used clean images, not a camera on a real vial.

## License

MIT. See `LICENSE`.
