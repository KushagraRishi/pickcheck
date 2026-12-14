# Architecture

PickCheck is a TypeScript library (`src/core/`, no DOM code) plus a thin page (`src/web/`). Everything the library needs is in committed data files, so it runs in the browser with no server. One part is trained in Python (`model/`) and ported to TypeScript. No generative model runs at any point.

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Data build | `scripts/build-data.mjs` and friends | Builds `data/drugs.json`, `brands.json`, `strengths.json` and `packages.json` from the FDA NDC directory. `build-legacy-brands.mjs` adds old brand names from Drugs@FDA, `build-rxnorm.mjs` adds RxNorm codes, `build-fhir.mjs` writes the synthetic patients. The FDA and ISMP look-alike lists and the ISMP high-alert list are transcribed to `lookalike-pairs.json` and `high-alert.json`. |
| Name mix-up model | `model/` (Python), `data/confusion/` | Trains a linear model on name and product features. Writes the weights (`model.json`) and the candidate names (`universe.json`). Also holds the locked test. |
| TypeScript port | `src/core/confusability/` | Scores a pair of names in the browser from the same weights. `tests/confusability-parity.test.ts` checks that it gives the Python score on a fixture of pairs (`data/confusion/parity_fixture.json`, written by `model/score.py`). |
| Search | `src/core/catalog.ts` | Finds drugs by generic name, ingredient or brand. Also the "today" search: first letters of the generic name, A to Z. |
| Order reader | `src/core/fhir/` | Reads a FHIR R4 Bundle of `MedicationRequest` resources into a patient record: drug, status, dose, route, and whether a pharmacist has checked the order (our own extension). Orders can also be loaded from a FHIR address. |
| Intent | `src/core/intent.ts` | Scores each of the patient's orders against the letters typed (generic prefix, brand prefix, ingredient, small typo), adds points for the order state, and returns a ranked list with a plain reason. |
| Guard | `src/core/cabinet.ts` | The two cabinet modes. `overrideSearch` ranks results, `assessRisk` scores every row, `evaluatePick` decides what a pick does. |
| Hard stop | `src/core/hardstop.ts` | A state machine with no side effects. `transition(state, event)` returns the next state. |
| Dose check | `src/core/dose.ts` | Parses the ordered dose and the product strength, converts units, and returns pass, caution, flag or refused. |
| Barcode scan | `src/core/scan/` | `read.ts` and `gs1.ts` parse UPC-A and GS1 DataMatrix text and check the digit. `ndc.ts` and `packages.ts` turn the 10 digits into a real package. `check.ts` compares the package with the order. `src/web/decode.ts` reads the image with zxing-wasm. |
| Audit log | `src/core/audit.ts` | Turns every step into a FHIR `AuditEvent`. Export as JSON or CSV. Held in the page's memory only. |
| Settings | `src/core/config.ts` | Every threshold in one place. |
| The page | `src/web/` | Calls the library through `src/core/guard.ts`, which loads the data. `demo.ts` plays the story. |

`src/core/pickcheck.ts` is the first version's check (compare the pick with the order). It is kept for the reports in `logs/eval.txt` and `logs/gap.txt`.

## How one pick flows through

1. **Orders in.** A bundle goes through `parseBundle`. The result is a patient with a list of orders. An order that no pharmacist has checked yet counts as "pending".
2. **Letters typed.** In override, `overrideSearch` runs `inferIntent` on the letters and the orders, and runs the brand-aware search. Every row gets `assessRisk`: the name mix-up score against the intended drug (its generic and its brands), whether the drug class differs, whether the pair is on a look-alike list, and whether the drug is on the ISMP high-alert list. Rows are grouped: the intended drug, other ordered drugs, other drugs, and locked drugs (high alert, no order) last.
3. **Drug picked.** `evaluatePick` checks the patient's orders. If the drug has an active order, checked or pending, the drawer opens, and a pending order is logged as an override. If not, it is a stop, with plain reasons: the order is for another drug, the same first letters, a look-alike name, a different class, high alert. A stop for a high-alert drug is a hard stop.
4. **Hard stop.** The state machine goes `locked`, `indication`, `witness`, `ready`, `open`. A reason from the list and a second person's initials are required, and the second person must not be the first. "None of these", cancelling, taking the intended drug, or a timeout ends it without opening the drawer.
5. **Scan.** `checkScan` reads the barcode text, resolves the NDC to a package, and compares it with the order and with the drug being pulled. The result is a match, a mismatch, expired, not in our list, unclear, or unreadable. On a match, `checkDose` compares the order's dose with the product's strength.
6. **Log.** `src/web/main.ts` records each of these steps with `audit.record`.

```mermaid
flowchart TD
  subgraph build [Built once, committed]
    FDA[FDA NDC directory] --> DATA[data/*.json: drugs, brands, strengths, packages]
    LISTS[FDA look-alike list, our high-alert tags] --> DATA
    PY[model/ in Python: train and locked test] --> W[data/confusion: weights and names]
  end
  subgraph core [src/core, runs in the browser]
    FHIR[FHIR bundle] --> READER[fhir/parse: orders]
    READER --> INTENT[intent: which drug is meant]
    DATA --> CAT[catalog: brand and generic search]
    W --> TS[confusability: TypeScript port]
    CAT --> CAB[cabinet: rank rows, assess risk]
    INTENT --> CAB
    TS --> CAB
    CAB --> PICK[evaluatePick: open or stop]
    PICK -->|high alert, no order| HS[hardstop: reason, second person]
    PICK --> SCAN[scan/check: barcode, NDC, package]
    HS --> SCAN
    SCAN --> DOSE[dose: ordered dose vs product strength]
    PICK --> LOG[audit: FHIR AuditEvent]
    HS --> LOG
    SCAN --> LOG
  end
  W -. parity test .-> TS
  WEB[src/web: the page] --> CAB
```

## What is tested where

The Python model has its own tests in `model/tests/`. Each part of `src/core/` has a file in `tests/`, including the Vanderbilt case end to end (`tests/vanderbilt.test.ts`) and a round trip through barcodes drawn by `bwip-js` (`tests/barcode-roundtrip.test.ts`). `scripts/eval-guard.ts` writes the reports in `logs/`. `scripts/verify-claims.ts` checks the numbers in the docs against those logs.
