# PickCheck

[![CI](https://github.com/KushagraRishi/pickcheck/actions/workflows/ci.yml/badge.svg)](https://github.com/KushagraRishi/pickcheck/actions/workflows/ci.yml)

**A nurse types two letters into the hospital drug cabinet's emergency search and gets a deadly drug. PickCheck adds a safety check at that moment.**

December 26, 2017. A nurse at Vanderbilt needs Versed for a patient waiting at a scanner. She types "VE" into the medicine cabinet, and the first drug is vecuronium, a paralytic. PickCheck is built for that moment.

It is a guard for the override at the hospital medicine cabinet. When a nurse searches the whole cabinet, PickCheck works out which drug she is after, ranks the results, and stops a pick that has no order behind it, before the drawer opens.

Live demo: <https://pickcheck.vercel.app/try/?demo=1>

New here? Read [`JUDGES.md`](JUDGES.md) (five minutes). Every number below is in [`CLAIMS.md`](CLAIMS.md) and is checked by a script. What the project does not do is in [`LIMITS.md`](LIMITS.md).

## Why

In December 2017 at Vanderbilt University Medical Center, a nurse was to give Versed (midazolam), a sedative, to a 75-year-old patient before a scan. ISMP says she was "unable to find Versed on the patient's profile" in the automated dispensing cabinet. She enabled the override, typed "VE", and selected vecuronium, a paralytic. The patient died on December 27, 2017. ([ISMP, 2019](https://home.ecri.org/blogs/ismp-news/ismp-calls-for-a-system-based-response-to-errors-not-criminal-prosecution), [KFF Health News, 2022](https://kffhealthnews.org/courts/radonda-vaught-fatal-drug-error-vanderbilt-hospital-responsibility/))

What the sources say about the cabinet:

- It was set up to show only generic names ([ECRI, 2019](https://home.ecri.org/blogs/ecri-blog/avoiding-the-blame-game-in-preventing-medical-errors)). "Versed" is a brand name, and the generic starts with "mi", so a search for "VE" would not show it.
- An override is the process of bypassing the pharmacist's review of an order ([AHRQ PSNet, quoting ISMP](https://psnet.ahrq.gov/web-mm/verbal-orders-and-medication-overrides-dangerous-combination)). A profiled cabinet limits a nurse to medications a pharmacist has reviewed and verified. ISMP recommends profiled cabinets.
- In the override, the cabinet "unlocked a much larger swath of medications" (KFF).
- Since 2019, ISMP has recommended entering at least the first five letters of a drug name during a search ([ISMP, 2024](https://home.ecri.org/blogs/ismp-alerts-and-articles-library/call-to-action-standardization-and-smarter-logic-needed-to-prevent-drug-name-selection-errors)). She typed two.

What the sources do not say: why Versed was not on the patient's profile, or whether a pharmacist had checked the order. We could not find either. In our demo patient the order is "not yet checked", which is our own setup. See [`docs/FACT-CHECK.md`](docs/FACT-CHECK.md) for each statement, its quote and its source.

## What is new in this version

The first version compared the pick with the order. In a profiled cabinet that is close to what the cabinet already does for orders a pharmacist has checked, so on its own it is not new. The open problem is the override: the pharmacist's review is skipped, and the sources we read describe no check on the pick in that path.

So the demo has two cabinet modes, our simplified model of the two paths, and PickCheck guards the second one:

- **Profile**: only the orders a pharmacist has checked.
- **Override**: a much wider set of drugs. In our demo, every drug in the cabinet. "Today" is a search on the first letters of the generic name, A to Z, as in the Vanderbilt cabinet, and the drawer opens for whatever is picked. Other cabinets are set up differently. "With PickCheck" is the guard below.

## A test that could fail

The name mix-up model is trained on expert look-alike lists and on real reports to the FDA up to the end of 2024. We wrote the test plan first and locked it in git commit [`7483524`](https://github.com/KushagraRishi/pickcheck/commit/7483524b0ea2cc83b8c32a11628f996a305462d7), tagged `prereg-lock-2025`. Only after that was pushed did we download the 2025 and 2026 reports.

Six checks were written in advance. **Five passed and one failed, and the one that failed is the one we called the main test.** On 21 unseen real mix-ups, the model's lead over the stronger published-style measure was +2.6 points of average rank, with a 95% interval of [-0.4, +6.4]. The interval includes zero, so by our own rule H1 failed. For the ten best guesses, the model had the other drug for 14 of 21 mix-ups and the best published-style measure had it for 8 of 21. The test set was small. Details: [`docs/CONFUSION-RESULTS.md`](docs/CONFUSION-RESULTS.md) and the plan in [`docs/PREREG.md`](docs/PREREG.md).

## How it works

1. **Brand and generic search.** Typing "versed" finds midazolam and shows "midazolam (Versed)". Brand names come from the FDA NDC directory. Versed itself is no longer sold under that name, so it is missing there; a short list of old brand names is checked against Drugs@FDA.
2. **Orders in FHIR.** The patient's orders are read as HL7 FHIR R4 `MedicationRequest` resources: RxNorm codes or free text, status, dose, route, and whether a pharmacist has checked the order yet.
3. **Intent.** The letters typed are matched against the patient's orders, checked or not. "Did you mean midazolam (Versed)? It is on this patient's orders, waiting for pharmacist review." That drug goes first, with the reason.
4. **Risk on every row.** A name mix-up score against the intended drug (from a trained model, see `docs/`), the FDA drug class, and a high-alert tag (our own tags on FDA drug classes, after ISMP's high-alert list).
5. **Hard stop.** A high-alert drug with no active order does not open on one tap. It needs a reason from a short list, a second person, and it is logged. If no reason fits, the drawer stays shut. Each stop gives plain reasons:
   - "The order is for midazolam (Versed). This is vecuronium."
   - "Versed and vecuronium both start with "ve"."
   - "The order is for a benzodiazepine. This is a neuromuscular blocker."
   - "High alert: paralytic. Stops breathing. Only with a ventilator."
6. **Dose check.** The ordered dose is compared with the real strength of the product. It flags ten times too much or too little, and says so when it cannot compare (a dose per kg, a drip rate, mg against units).
7. **Scan check.** The camera (or a dropped image) reads the vial barcode: UPC-A or GS1 DataMatrix. The check digit is verified, the NDC is taken out and looked up in the FDA package list. "This vial is vecuronium, not midazolam."
8. **Log.** Every search, stop, override and scan is kept as a FHIR `AuditEvent`, and can be saved as JSON or CSV.

The guard itself is plain rules over public data. The same input always gives the same answer. The only trained part is the name mix-up score. No generative model runs at any point. How a pick moves through the parts: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Numbers

Copied from the logs in `logs/`. Run the scripts to get them again. `npm run claims` fails if a number here differs from its log.

**Brand search** (`logs/brand.txt`): 2,766 brand names from the FDA data plus 49 old ones.

- A nurse types the first 2 letters of a brand name. A search on the generic name only does not show the right drug at all for 2,402 of 2,815 brands (85.3%).
- Of those, the list shows a high-alert drug from another drug class instead for 1,139 of 2,402 (47.4%).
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
- Doses built from a product's own strength follow the rules: ten times the strength is flagged for 3,927 of 3,927 products (100.0%). That is by design.

**Tests**: 1250 unit tests in TypeScript (the guard, the name model's port, the cabinet audit and the claims checker), and 277 in Python for the model (`npm test` runs the first group, `pytest model` the second).

The first version's reports still run: `logs/gap.txt` (how crowded a first-letters search is) and `logs/eval.txt`.

## Run it

Needs Node 22 or newer.

```sh
npm install
npm test             # unit tests (Vitest)
npm run claims       # check every number in the docs against the logs and the data
npm run dev          # the page at http://localhost:5173
npm run build        # static site in dist/

npm run eval:guard   # writes logs/brand.txt, intent.txt, barcode.txt, dose.txt
npm run gap          # writes logs/gap.txt
npm run eval         # writes logs/eval.txt
```

The Python tests for the model need Python 3.12 (see `model/README.md`).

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
- `scripts/`: data builds, the reports, and the claims checker.
- `tests/`: Vitest tests, including the Vanderbilt scenario end to end and a round trip through our own barcode images.
- `model/`, `docs/`: the name mix-up model and its locked test.

## Data

All public. Details in `data/SOURCES.md`.

- [FDA National Drug Code Directory](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory): generic names, classes, brand names, strengths, packages.
- [Drugs@FDA through openFDA](https://open.fda.gov/apis/drug/drugsfda/): old brand names.
- [RxNorm through RxNav](https://lhncbc.nlm.nih.gov/RxNav/APIs/): codes for reading FHIR orders.
- [FDA Name Differentiation Project](https://www.fda.gov/drugs/medication-errors-related-cder-regulated-drug-products/fda-name-differentiation-project): the look-alike list the app uses.
- Cited, not copied: the [ISMP look-alike list](https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf) and the [ISMP List of Confused Drug Names](https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf). ISMP allows copies only for internal use inside healthcare organizations, so they are not in this repo. The model was trained with them (see `model/README.md`).
- [ISMP List of High-Alert Medications in Acute Care Settings](https://www.ismp.org/system/files/resources/2024-01/ISMP_HighAlert_AcuteCare_List_010924_MS5760.pdf) (2024): the idea behind our own high-alert tags. Cited, not copied.
- FDA adverse event reports (FAERS) through openFDA, for the model and for the scale count in `docs/faers/`.

The patients are synthetic. There is no real patient data anywhere in this project.

## Limits

See [`LIMITS.md`](LIMITS.md). In short: it is a demo, not connected to a real cabinet; the patients are made up; no nurse has used it; the reason lists for the hard stop were not reviewed by clinicians; and the barcode test used clean images, not a camera on a real vial. ISMP's name lists are not shipped (ISMP allows copies only for internal use inside healthcare organizations), so the app uses FDA's look-alike list only.

## Built with

Built by Kushagra Chaudhary with Claude (Anthropic, through Claude Code) as a coding and research assistant. The check itself uses no generative model at run time.

## License

MIT. See `LICENSE`.
