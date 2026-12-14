# For judges: a five minute path

## What it is

December 26, 2017. A nurse at Vanderbilt types "VE" for Versed, and the cabinet's first drug is vecuronium, a paralytic. PickCheck is built for that moment.

PickCheck guards the override at a hospital medicine cabinet. That is the path a nurse takes when she needs a drug that the cabinet does not offer for her patient.

It works out which drug she means from the patient's orders, ranks the search results, and stops a pick that has no order behind it. A high-alert drug with no order gets a hard stop: a reason, a second person, and a log entry.

## The real case

In December 2017 at Vanderbilt University Medical Center, a nurse was to give Versed (midazolam) to a 75-year-old patient before a scan. ISMP says she could not find Versed on the patient's profile. She used the override, typed "VE", and picked vecuronium, a paralytic. The patient died.

We checked every sentence of this story against its sources in [`docs/FACT-CHECK.md`](docs/FACT-CHECK.md). One thing the sources do not say is why Versed was not on the profile, or whether a pharmacist had checked the order. We do not claim to know.

## What is new here

A cabinet set to "profile" already limits a nurse to orders a pharmacist has checked, so comparing a pick with the order is not new. The override is the path with no pharmacist review, and that is where the Vanderbilt error happened, so that is the path PickCheck guards. To do it, PickCheck uses a learned model of which drug names get mixed up. The model was trained on expert look-alike lists and on real FDA reports, and then tested on real mix-ups from 2025 and 2026 that it had never seen. We wrote that test down and locked it in git before we downloaded those reports. Five of the six checks passed. The one we called the main test failed, and we report it the same way as the passes.

## See it in 60 seconds

Open <https://pickcheck.vercel.app/try/?demo=1>. The story plays by itself.

Watch for these four moments:

1. In the override, today's search on "ve" shows vecuronium and no midazolam. The drawer would open. No warning.
2. With PickCheck, "versed" finds midazolam. The screen says it is on the patient's orders and why it is first.
3. Picking vecuronium gives a hard stop with plain reasons ("The order is for midazolam (Versed). This is vecuronium."). The drawer stays locked until a reason and a second person are given.
4. Scanning the vial says "vecuronium", not midazolam.

## Check the science in 2 minutes

The plan, the model weights and the test script were locked in one commit before the test data was downloaded.

- Lock commit: [`7483524`](https://github.com/KushagraRishi/pickcheck/commit/7483524b0ea2cc83b8c32a11628f996a305462d7). Tag: [`prereg-lock-2025`](https://github.com/KushagraRishi/pickcheck/releases/tag/prereg-lock-2025).
- To confirm the push time, open the repository's Activity page on GitHub (`https://github.com/KushagraRishi/pickcheck/activity`). GitHub shows the push of the lock commit at 2026-11-26 23:29:39 UTC. The results commit (`4233668`) was pushed at 23:40:23 UTC. `git ls-remote --tags origin` shows the tag pointing at the lock commit.
- The download came after that push. The download folders on the author's machine were last changed between 23:29:48 and 23:30:30 UTC, and the test run is logged at 23:30:37 UTC in `logs/confusion-test-2025.txt`. The folder stamps are not in git, so this part rests on the logged run time and on the download script, which refuses to fetch the test period until the tag exists (`model/faers_pull.py`).
- To check the files did not change after the lock, compare them with `data/confusion/FROZEN.sha256`. The Python tests do this.

The six checks, as written in [`docs/PREREG.md`](docs/PREREG.md) before the data was downloaded:

| Check | What we said | Result | Size |
| --- | --- | --- | --- |
| H1 (main test) | Model beats both published-style measures on average rank, on unseen pairs. | **FAIL** | 21 pairs |
| H1b | Same pairs, top ten guesses. | PASS | 21 pairs |
| H2 | Product details (strength, form, route, class) help. | PASS | 174 pairs |
| H3 | Most new mix-ups are on no expert list. | PASS | 28 pairs |
| H4 | The gain holds for injectables. | PASS | 79 pairs |
| H5 | The gain holds for the wider wrong-product reports. | PASS | 199 pairs |

**The one that failed.** H1 asked whether the model's average rank beats the stronger published-style measure. The lead was +2.6 points, with a 95% interval of [-0.4, +6.4]. The interval includes zero, so H1 failed by our own rule. On the top ten guesses the model had the other drug for 14 of 21 mix-ups, and the stronger published-style measure for 8 of 21. We do not have FDA's own screening tool. Our baselines are our own build of the published measures. Full results: [`docs/CONFUSION-RESULTS.md`](docs/CONFUSION-RESULTS.md).

## Run it in 2 minutes

Needs Node 22 or newer.

```sh
git clone https://github.com/KushagraRishi/pickcheck.git
cd pickcheck
npm install
npm test             # expect: Tests  1250 passed (1250)
npm run claims       # expect: PASS on the last line
npm run dev          # the page at http://localhost:5173
```

`npm run claims` re-checks every number in the README, this file and the docs against the logs and the data, and fails if one is off. The list of claims is in [`CLAIMS.md`](CLAIMS.md). It says which results are true by design and which could have failed.

The Python tests for the model (Python 3.12, see `model/README.md`) give 277 tests.

## Map of the repo

| Part | Where | Tests |
| --- | --- | --- |
| Name mix-up model (TypeScript port) | `src/core/confusability/` | 87 |
| Name mix-up model (training, locked test) | `model/`, `docs/` | 277 (Python) |
| Search, FHIR orders, intent | `src/core/catalog.ts`, `fhir/`, `intent.ts` | 245 |
| Guard, hard stop, audit log | `src/core/cabinet.ts`, `hardstop.ts`, `audit.ts` | 293 |
| Dose check | `src/core/dose.ts` | 139 |
| Barcode scan | `src/core/scan/` | 183 |
| Cabinet audit (VA formulary) | `src/core/formulary/`, `scripts/audit-formulary.ts` | 268 |
| Claims checker | `scripts/verify-claims.ts` | 33 |
| The page | `src/web/` | none, checked by hand |

The tests are real runs: 1250 in TypeScript and 277 in Python. They include the Vanderbilt case end to end and a round trip through barcode images we draw ourselves. How a pick moves through the parts: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## How it answers the four criteria

- **Impact.** The case is real, and FDA's database received 749 reports of a wrong product given or product name confusion in 2025. FAERS counts voluntary reports from every setting, not only cabinets, so this is the size of the wider problem, not a count of cabinet errors. Nobody has tried PickCheck on a ward.
- **Technical execution.** A trained model with a test written before the data. Hundreds of tests, CI, and a script that checks every number in the docs. The test partly failed, and we say so.
- **Creativity.** The focus moved to the override, the path without pharmacist review. It uses the patient's orders, including ones not yet checked, to guess what the nurse means.
- **Presentation.** A demo that plays by itself, plain reasons on every stop, and this file.

On intent, with 8 made-up patients and 300 simulated searches, the intended drug is the first row for 287 of 300 (95.7%) with PickCheck and for 71 of 300 (23.7%) with a search on the generic name. Part of that is true by design, because the test assumes the nurse wants a drug that is on the orders. `CLAIMS.md` says so next to each number.

## The cabinet audit

We also ran the name model over the VA National Formulary (October 2026), a public drug list. After matching its names to FDA names, 971 different drugs were scored against each other. First we tried a score threshold. It did not work: the model's score is a ranking, not a probability, so any threshold either flagged far too many pairs or missed most known ones. We kept that record in `logs/threshold.txt`. The audit now uses the rule the locked test measured: two names are risky when one is among the ten nearest names of the other.

That rule gives every name ten neighbours by construction, so the list is long: 3,509 pairs, touching 965 drugs (99.4% of the list). Of those pairs, 14 (0.4%) are on FDA's look-alike list (ISMP's lists are not shipped; see LIMITS.md). Nobody has checked the rest with pharmacists, and the audit does not flag midazolam and vecuronium. After five typed letters, 264 of 971 (27.2%) drugs still share their letters with another drug when only generic names are searched. The numbers are in `logs/formulary.txt`.

## Limits

It is a demo. The patients are made up, no nurse has used it, and the barcodes in the test are clean images, not a camera on a real vial. Read [`LIMITS.md`](LIMITS.md).

## AI tools disclosure

Built by Kushagra Chaudhary with Claude (Anthropic, through Claude Code) as a coding and research assistant: research, code, tests, the model work, the deck, the video edit and the website. The check itself uses no generative model at run time.
