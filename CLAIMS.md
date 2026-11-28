# Claims

<!-- Generated from claims.json by `npm run claims -- --write`. Do not edit by hand. -->

Every number the project states in public is in this list, with where it comes from. `npm run claims` re-checks each one against the logs and the data in this repo, checks that the docs say the same numbers, and fails when a doc has a result-like number that is not in the list.

How each result was produced (the column "Kind"):

- **true by design**: follows from how the thing is built. It cannot fail, so it proves little.
- **partly true by design**: the setup helps the result. The caveat is in the note.
- **could have failed**: a test whose outcome was not fixed in advance. Includes the one that did fail.
- **measured**: a number measured on public data. Not a pass or fail test.
- **a count**: the size of a data set, or of the test suites.
- **external fact**: something we did not measure. Source, date and quote are given. Not machine-checked.

136 claims: 129 machine-checked against this repo, 7 external facts.

## The case

Facts about the 2017 Vanderbilt case. We did not measure these. Each has its source, date and a short quote.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `case-death-date` | The patient died on December 27, 2017. | December 27, 2017 | external fact | [KFF Health News](https://kffhealthnews.org/courts/radonda-vaught-fatal-drug-error-vanderbilt-hospital-responsibility/), 2022-03-24. "died on Dec. 27, 2017" Checked 2026-11-27. |
| `case-age` | The patient was 75 years old. | 75 | external fact | [KFF Health News](https://kffhealthnews.org/courts/radonda-vaught-fatal-drug-error-vanderbilt-hospital-responsibility/), 2022-03-24. "a 75-year-old Vanderbilt patient" Checked 2026-11-27. |
| `case-typed-letters` | The nurse typed two letters, "VE", in the override search. | 2 | external fact | [ISMP via ECRI](https://home.ecri.org/blogs/ismp-news/ismp-calls-for-a-system-based-response-to-errors-not-criminal-prosecution), 2019-02-13. "she enabled the override function, entered "VE" into the search field, and erroneously selected vecuronium" Checked 2026-11-27. |
| `case-ismp-five-letters` | Since 2019, ISMP has recommended entering at least the first five letters of a drug name. | 5 | external fact | [ISMP Medication Safety Alert, Acute Care 2024;29(11), via ECRI](https://home.ecri.org/blogs/ismp-alerts-and-articles-library/call-to-action-standardization-and-smarter-logic-needed-to-prevent-drug-name-selection-errors), 2024. "Since 2019, ISMP has recommended entering, at a minimum, the first five letter characters of a drug name." Checked 2026-11-27. |
| `case-not-on-profile` | ISMP says the nurse could not find Versed on the patient's profile. No source we read says why, or whether a pharmacist had checked the order. This is a claim about what the sources do not say. See docs/FACT-CHECK.md. | not stated | external fact | [ISMP via ECRI](https://home.ecri.org/blogs/ismp-news/ismp-calls-for-a-system-based-response-to-errors-not-criminal-prosecution), 2019-02-13. "Unable to find Versed on the patient's profile in an automated dispensing cabinet (ADC)" Checked 2026-11-27. |

## The scale

How common the problem is. Not measured by us except the FAERS count, which is our own query of public data.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `scale-faers-2025` | In 2025, FDA's adverse event database received reports of a wrong product given or product name confusion. Our own query of openFDA (`docs/faers/faers_counts.py`, output in `docs/faers/faers_counts.txt`), run 2026-11-26. Voluntary reports, not confirmed errors. All settings, not only cabinets. | 749 | measured | log `docs/faers/faers_counts.txt` |
| `scale-fda-100k` | FDA has said it receives more than 100,000 reports each year of suspected medication errors. The live FDA page returns 404. Copies found again on 2026-11-27; the Wayback page could not be opened that day. | 100,000 | external fact | [FDA, Working to Reduce Medication Errors](https://web.archive.org/web/20240311060318/https://www.fda.gov/drugs/information-consumers-and-patients-drugs/working-reduce-medication-errors), content current as of 2019-08-23. "receives more than 100,000 U.S. reports each year associated with a suspected medication error" Checked 2026-11-26. |

## The gap: what a search on the first letters misses

`logs/brand.txt`. These describe a cabinet that searches the first letters of the generic name only, as the Vanderbilt cabinet was set up. They are measurements on FDA data, not tests that could fail.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `gap-brands` | Brand names from the FDA data used in the brand search report. | 2766 | a count | log `logs/brand.txt` |
| `gap-legacy-brands` | Old brand names (such as Versed) checked one by one against Drugs@FDA. | 49 | a count | recomputed (`jsonLength` of `data/legacy-brands.json`) |
| `gap-two-letters-miss` | Brand names where a generic-only search on the first 2 letters does not show the right drug. By construction of a generic-name prefix search; the measure is how often that happens over all FDA brands. | 2402 of 2815 (85.3%) | measured | log `logs/brand.txt` |
| `gap-two-letters-highalert` | Of those, the list shows a high-alert drug from another drug class instead. | 1139 of 2402 (47.4%) | measured | log `logs/brand.txt` |
| `gap-five-letters` | With 5 letters, the generic-only search shows the right generic. | 106 of 2815 (3.8%) | measured | log `logs/brand.txt` |
| `gap-brand-aware` | Brand-aware search shows the right generic at 5 letters. By design: it searches the same brand list the test is built from. | 2815 of 2815 (100.0%) | true by design | log `logs/brand.txt` |

## The model test

The name mix-up model and its locked test (`docs/PREREG.md`, `docs/CONFUSION-RESULTS.md`, `logs/confusion-test-2025.txt`). The plan was locked in git before the 2025 and 2026 reports were downloaded. **H1, the main test, failed.** In plain words: on 21 real mix-ups the model had never seen, the model's lead over the stronger published-style measure in average rank was not clearly more than chance. Five other checks passed. All six could have failed.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `model-h1-verdict` | H1, the main test, FAILED. We said in advance that the model would rank unseen real mix-ups better on average than both published-style measures. Against the stronger one, the lead was not clearly more than chance. | FAIL | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h1-pairs` | Pairs in the H1 test set. | 21 | a count | log `logs/confusion-test-2025.txt` |
| `model-h1b-verdict` | H1b: On the same pairs, the model beats both baselines on hit@10. | PASS | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h1b-pairs` | Pairs in the H1b test set. | 21 | a count | log `logs/confusion-test-2025.txt` |
| `model-h2-verdict` | H2: Product attributes (strength, form, route, class) add to name similarity. | PASS | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h2-pairs` | Pairs in the H2 test set. | 174 | a count | log `logs/confusion-test-2025.txt` |
| `model-h3-verdict` | H3: Most new real-world pairs are on no expert list. | PASS | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h3-pairs` | Pairs in the H3 test set. | 28 | a count | log `logs/confusion-test-2025.txt` |
| `model-h3-share` | Share of the new 2025 and 2026 name-confusion pairs that are on no expert list. With 28 pairs, 92.9% is 26 of 28. | 92.9% | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h4-verdict` | H4: The gain holds for pairs of hospital injectables. | PASS | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h4-pairs` | Pairs in the H4 test set. | 79 | a count | log `logs/confusion-test-2025.txt` |
| `model-h5-verdict` | H5: The gain holds for the wider, noisier wrong-product reports. | PASS | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h5-pairs` | Pairs in the H5 test set. | 199 | a count | log `logs/confusion-test-2025.txt` |
| `model-passes` | Pre-registered checks that passed. | 5 | could have failed | recomputed (`verdictCount`) |
| `model-fails` | Pre-registered checks that failed. | 1 | could have failed | recomputed (`verdictCount`) |
| `model-h1-kd` | H1: model minus the stronger baseline (kd_combined), mean rank percentile, in points with the 95% interval. The interval includes zero. | +2.6 [-0.4, +6.4] | could have failed | log `logs/confusion-test-2025.txt` |
| `model-h1-poca` | H1: model minus poca_style, mean rank percentile, in points with the 95% interval. | +4.5 [+1.0, +9.0] | could have failed | log `logs/confusion-test-2025.txt` |
| `model-top10-model` | On the 21 unseen pairs: the other drug is in the model's ten best guesses for this many. | 14 of 21 | could have failed | recomputed (`logHits` of `logs/confusion-test-2025.txt`) |
| `model-top10-kd` | On the same pairs, the best published-style measure (kd_combined) has the other drug in its ten best guesses for this many. | 8 of 21 | could have failed | recomputed (`logHits` of `logs/confusion-test-2025.txt`) |
| `model-lock-commit` | The plan, model and evaluation script were locked in this commit, tagged prereg-lock-2025. Checked against the local git tag. Needs a clone with tags. | 7483524b0ea2cc83b8c32a11628f996a305462d7 | could have failed | recomputed (`gitTag`) |
| `model-lock-push` | GitHub recorded the push of the lock commit at 2026-11-26 23:29:39 UTC, before the download of the 2025 and 2026 reports began. The push that carried the lock commit was recorded one second before the time stated in docs/CONFUSION-RESULTS.md (23:29:40). The download folders on the author's machine were last changed between 23:29:48 and 23:30:30 UTC. Those stamps are not in git. | 2026-11-26T23:29:39Z | external fact | [GitHub repository activity (API: repos/KushagraRishi/pickcheck/activity)](https://github.com/KushagraRishi/pickcheck/activity), 2026-11-26. "push refs/heads/main, 4a95550 to 7483524" Checked 2026-11-27. |
| `model-universe` | Candidate drug names (FDA NDC directory) the model ranks against. | 5205 | a count | log `logs/confusion-test-2025.txt` |
| `model-train-positives` | Training pairs: 519 expert pairs plus 360 FAERS pairs that are on no expert list. | 879 | a count | recomputed (`jsonValue` of `data/confusion/model.json`) |
| `model-train-rows` | Training rows (each positive pair with 30 random names for each of its two names). | 53619 | a count | recomputed (`jsonValue` of `data/confusion/model.json`) |

## The guard: intent and ranking

`logs/intent.txt`. Eight made-up patients. Part of PickCheck's score is true by design, because the test assumes the nurse wants a drug that is on the orders. The log says so too.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `intent-patients` | Synthetic patients in the intent test. | 8 | a count | log `logs/intent.txt` |
| `intent-patient-files` | FHIR patient files in data/fhir. | 8 | a count | recomputed (`countFiles`) |
| `intent-orders` | Active orders that name a drug in the catalog. | 39 | a count | log `logs/intent.txt` |
| `intent-cases` | Simulated searches (first 2 to 5 letters of the generic or the brand). | 300 | a count | log `logs/intent.txt` |
| `intent-first-today` | Intended drug is the first row, today's search. | 71 of 300 (23.7%) | measured | log `logs/intent.txt` |
| `intent-first-pickcheck` | Intended drug is the first row, with PickCheck. The test assumes the nurse wants a drug on the orders, and PickCheck ranks ordered drugs first. | 287 of 300 (95.7%) | partly true by design | log `logs/intent.txt` |
| `intent-shown-today` | Intended drug is shown at all, today's search. | 160 of 300 (53.3%) | measured | log `logs/intent.txt` |
| `intent-shown-pickcheck` | Intended drug is shown at all, with PickCheck. Partly by design, as above. | 300 of 300 (100.0%) | partly true by design | log `logs/intent.txt` |
| `intent-highalert-today` | A high-alert drug of another class is above the intended one (or shown without it), today's search. | 64 of 300 (21.3%) | measured | log `logs/intent.txt` |
| `intent-highalert-pickcheck` | The same, with PickCheck. | 2 of 300 (0.7%) | partly true by design | log `logs/intent.txt` |
| `intent-misses` | Searches where PickCheck's first row was not the intended drug (two orders match the same letters). | 13 | measured | log `logs/intent.txt` |

## The barcode scan

`logs/barcode.txt`. The barcodes are clean images we drew ourselves. No camera on a real vial was tested.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `scan-sample` | Real NDCs drawn as barcodes and read back. | 300 | a count | log `logs/barcode.txt` |
| `scan-roundtrip` | Decoded from the image and resolved to the right hyphenated NDC. Clean images made by a script. | 300 of 300 | could have failed | log `logs/barcode.txt` |
| `scan-ambiguous` | Codes that stay unclear with only a list of labeler codes, over the whole FDA package file. | 202532 of 219834 (92.1%) | measured | log `logs/barcode.txt` |
| `scan-refused-digit` | Barcodes with one changed digit that were refused. | 300 of 300 | could have failed | log `logs/barcode.txt` |
| `scan-refused-nondrug` | Valid barcodes that are not drug codes that were refused. | 300 of 300 | could have failed | log `logs/barcode.txt` |
| `scan-packages` | Packages in the scan index (prescription injectables, tablets and capsules). | 101760 | a count | log `logs/barcode.txt` |

## The dose check

`logs/dose.txt`. Real strength rows from the FDA directory. Doses built from a product's own strength pass or flag by design.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `dose-rows` | Real strength and form rows from the FDA directory. | 8838 | a count | log `logs/dose.txt` |
| `dose-comparable` | Rows that can be compared with a dose. The rest are refused. | 7103 of 8838 (80.4%) | measured | log `logs/dose.txt` |
| `dose-generics-10x` | Generics with two real tablet or capsule strengths 10 times apart or more. | 100 of 624 (16.0%) | measured | log `logs/dose.txt` |
| `dose-wrong-strength` | Pairs (order one strength, pick the other) 10 times apart or more that are flagged. Follows from the ten-fold rule applied to real strengths. | 606 of 606 | true by design | log `logs/dose.txt` |
| `dose-tenfold` | Doses built as ten times a product's own strength that are flagged. By design: the dose is built from the product's own strength. | 3927 of 3927 (100.0%) | true by design | log `logs/dose.txt` |

## The cabinet audit

Numbers from the cabinet audit (`logs/formulary.txt`, `logs/threshold.txt`).

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `audit-rows` | Rows in the VA National Formulary file (one per drug and dosage form). | 1987 | a count | log `logs/formulary.txt` |
| `audit-names` | Distinct names in the list. | 1606 | a count | log `logs/formulary.txt` |
| `audit-matched` | List names matched to an FDA name PickCheck knows. | 1086 of 1606 (67.6%) | measured | log `logs/formulary.txt` |
| `audit-nonsupply-names` | Names in the list that are not supplies (VA class XA). | 1468 | a count | log `logs/formulary.txt` |
| `audit-matched-nonsupply` | Share of the names that are not supplies that matched an FDA name. | 74.0% | measured | log `logs/formulary.txt` |
| `audit-unmatched` | List names that did not match an FDA name (not audited). | 382 | a count | log `logs/formulary.txt` |
| `audit-drugs` | Different FDA drug names audited after matching. | 971 | a count | log `logs/formulary.txt` |
| `audit-top-k` | K, the number of nearest names that makes two names confusable. Fixed by the pre-registration, not tuned. | 10 | true by design | log `logs/threshold.txt` |
| `audit-risky-pairs` | Risky pairs: either drug is in the other's top 10 neighbours. Every name has 10 nearest names by construction, so this count is large whatever the scores are. | 3509 | partly true by design | log `logs/formulary.txt` |
| `audit-risky-drugs` | Drugs that touch at least one risky pair. | 965 | partly true by design | log `logs/formulary.txt` |
| `audit-risky-share` | Share of the drug list that touches a risky pair. | 99.4% | partly true by design | log `logs/formulary.txt` |
| `audit-both-ways` | Stricter rule, each drug in the other's top 10: pairs. | 1516 | partly true by design | log `logs/formulary.txt` |
| `audit-both-ways-share` | The same, as a share of the either-way pairs. | 43.2% | partly true by design | log `logs/formulary.txt` |
| `audit-on-lists` | Risky pairs on an FDA or ISMP list. | 110 (3.1%) | measured | log `logs/formulary.txt` |
| `audit-new-finds` | Risky pairs on no FDA or ISMP list (new finds). The model finds these. Nobody has checked with pharmacists that they are real hazards. | 3399 (96.9%) | measured | log `logs/formulary.txt` |
| `audit-both-lists` | Risky pairs on both the FDA and the ISMP lists. | 6 | a count | log `logs/formulary.txt` |
| `audit-fda-list` | Risky pairs on the FDA list only. | 8 | a count | log `logs/formulary.txt` |
| `audit-ismp-list` | Risky pairs on the ISMP tall man list only. | 65 | a count | log `logs/formulary.txt` |
| `audit-on-ismp-confused` | Risky pairs on the ISMP List of Confused Drug Names only. | 31 | a count | log `logs/formulary.txt` |
| `audit-highalert-pairs` | Risky pairs with an ISMP high-alert drug. | 1042 (29.7%) | measured | log `logs/formulary.txt` |
| `audit-newfinds-highalert` | New finds with an ISMP high-alert drug. | 999 | a count | log `logs/formulary.txt` |
| `audit-different-classes` | Risky pairs in different drug classes (both classes known). | 1727 (49.2%) | measured | log `logs/formulary.txt` |
| `audit-keep-apart` | Pairs that are high-alert and in different classes (keep apart). | 607 | a count | log `logs/formulary.txt` |
| `audit-storage-advice` | Pairs whose storage advice is to not share a drawer or screen page. | 2162 | a count | log `logs/formulary.txt` |
| `audit-universe-either` | Pairs over the whole name universe where either name is in the other's top 10. By construction: every name has exactly 10 nearest names. | 38373 | true by design | log `logs/threshold.txt` |
| `audit-universe-either-per` | The same, per name. | 14.74 | true by design | log `logs/threshold.txt` |
| `audit-universe-both` | The same, both ways. | 13677 | true by design | log `logs/threshold.txt` |
| `audit-universe-both-per` | The same, both ways, per name. | 5.26 | true by design | log `logs/threshold.txt` |
| `audit-generic-either-per` | Generic names only, either way, per generic name. | 11.78 | true by design | log `logs/threshold.txt` |
| `audit-generic-both-per` | Generic names only, both ways, per generic name. | 5.08 | true by design | log `logs/threshold.txt` |
| `audit-known-caught` | Known pre-2025 pairs caught by the rank rule at top 10 (in-sample, the model was trained on them). In-sample. | 556 | measured | log `logs/threshold.txt` |
| `audit-known-caught-share` | The same, as a share of the 879 known pairs. In-sample. | 63.3% | measured | log `logs/threshold.txt` |
| `audit-known-expert` | Of the 519 expert-list pairs, caught by the rank rule (in-sample). | 388 | measured | log `logs/threshold.txt` |
| `audit-known-faers` | Of the 360 FAERS-only pairs, caught by the rank rule (in-sample). | 168 | measured | log `logs/threshold.txt` |
| `audit-cv-hit10` | Held-out 5-fold cross-validation, hit@10 of the model on the FAERS pairs (before 2025). The first 'model' row of the log is the cross-validation on 360 pairs. | 46.9% | measured | log `logs/confusion-prereg-dev.txt` |
| `audit-t1-frozen` | After the fact: the locked test's count of unseen 2025+ pairs (T1) at hit@10. | 14 of 21 | measured | log `logs/threshold.txt` |
| `audit-t1-all-frozen` | After the fact: the locked test's count over all name-confusion pairs of the test period. Includes pairs the model was trained on. | 25 of 36 | measured | log `logs/threshold.txt` |
| `audit-t2-frozen` | After the fact: the locked test's count of unseen wrong-product pairs (T2) at hit@10. | 25 of 199 | measured | log `logs/threshold.txt` |
| `audit-t2-product` | The same pairs through the product function isConfusable(). | 22 | a count | log `logs/threshold.txt` |
| `threshold-old-flagged` | Share of known pairs the old hand-set score threshold (0.9) flagged. The audit doc must say the logged value. | 65.8% | measured | log `logs/threshold.txt` |
| `threshold-best` | The best absolute threshold under a budget of one flagged neighbour per generic name. Rejected. | 0.9999 | measured | log `logs/threshold.txt` |
| `threshold-best-recall` | Known pre-2025 pairs flagged at that threshold (in-sample). In-sample. | 71 of 879 (8.1%) | measured | log `logs/threshold.txt` |
| `threshold-known-pairs` | Known confusion pairs before 2025 used to choose. | 879 | a count | log `logs/threshold.txt` |
| `threshold-generic-names` | Generic names in the FDA list. | 2236 | a count | log `logs/threshold.txt` |
| `audit-run-1440` | Whole audit run in headless Chrome at 1440 wide, in ms. | 257 | measured | log `logs/formulary.txt` |
| `audit-run-375` | The same at 375 wide, in ms. | 265 | measured | log `logs/formulary.txt` |
| `audit-block-1440` | Longest block inside the run at 1440 wide, in ms. | 84 | measured | log `logs/formulary.txt` |
| `audit-block-375` | The same at 375 wide, in ms. | 83 | measured | log `logs/formulary.txt` |
| `audit-slice-ms` | Length of a slice of work in the browser, in ms. | 10 | a count | log `logs/formulary.txt` |
| `audit-letters-2-generic` | Drugs still shared with another drug after 2 typed letters, generic names only. | 945 of 971 (97.3%) | measured | log `logs/formulary.txt` |
| `audit-letters-2-brands` | Drugs still shared with another drug after 2 typed letters, with brand names and ingredients. | 962 of 971 (99.1%) | measured | log `logs/formulary.txt` |
| `audit-letters-3-generic` | Drugs still shared with another drug after 3 typed letters, generic names only. | 703 of 971 (72.4%) | measured | log `logs/formulary.txt` |
| `audit-letters-3-brands` | Drugs still shared with another drug after 3 typed letters, with brand names and ingredients. | 825 of 971 (85.0%) | measured | log `logs/formulary.txt` |
| `audit-letters-4-generic` | Drugs still shared with another drug after 4 typed letters, generic names only. | 385 of 971 (39.6%) | measured | log `logs/formulary.txt` |
| `audit-letters-4-brands` | Drugs still shared with another drug after 4 typed letters, with brand names and ingredients. | 459 of 971 (47.3%) | measured | log `logs/formulary.txt` |
| `audit-letters-5-generic` | Drugs still shared with another drug after 5 typed letters, generic names only. | 264 of 971 (27.2%) | measured | log `logs/formulary.txt` |
| `audit-letters-5-brands` | Drugs still shared with another drug after 5 typed letters, with brand names and ingredients. | 320 of 971 (33.0%) | measured | log `logs/formulary.txt` |
| `audit-never-unique` | Drugs that are never unique by generic name. | 56 | a count | log `logs/formulary.txt` |
| `audit-tallman-cd3-sides` | Tall man rule cd3 (the rule the audit uses): pair sides reproduced exactly. | 38 of 238 (16.0%) | measured | log `logs/formulary.txt` |
| `audit-tallman-cd3-both` | Tall man rule cd3 (the rule the audit uses): both names of a pair reproduced. | 8 of 119 (6.7%) | measured | log `logs/formulary.txt` |
| `audit-tallman-cd3-letters` | Tall man rule cd3 (the rule the audit uses): share of letters with the right case. | 72.1% | measured | log `logs/formulary.txt` |
| `audit-tallman-mid-sides` | Tall man rule mid (for comparison): pair sides reproduced exactly. | 36 of 238 (15.1%) | measured | log `logs/formulary.txt` |
| `audit-tallman-mid-both` | Tall man rule mid (for comparison): both names of a pair reproduced. | 7 of 119 (5.9%) | measured | log `logs/formulary.txt` |
| `audit-tallman-mid-letters` | Tall man rule mid (for comparison): share of letters with the right case. | 72.5% | measured | log `logs/formulary.txt` |
| `audit-tallman-cd3-mid3-sides` | Tall man rule cd3-mid3 (for comparison): pair sides reproduced exactly. | 25 of 238 (10.5%) | measured | log `logs/formulary.txt` |
| `audit-tallman-cd3-mid3-both` | Tall man rule cd3-mid3 (for comparison): both names of a pair reproduced. | 6 of 119 (5.0%) | measured | log `logs/formulary.txt` |
| `audit-tallman-cd3-mid3-letters` | Tall man rule cd3-mid3 (for comparison): share of letters with the right case. | 71.6% | measured | log `logs/formulary.txt` |
| `audit-tallman-pairs` | Pairs in data/lookalike-pairs.json used to test the tall man rule. | 119 | a count | log `logs/formulary.txt` |

## Engineering

Sizes of the data and the test suites. The test counts come from a real run of the suites.

| ID | Claim | Value | Kind | Source |
| --- | --- | --- | --- | --- |
| `tests-ts` | Unit tests in TypeScript (Vitest), all files. Counted from a real run of `vitest run`. | 1250 | a count | recomputed (`vitestTests`) |
| `tests-py` | Unit tests in Python (pytest) for the model. Counted by `pytest model --collect-only`. Skipped on a machine without Python 3.12 and the model requirements. | 277 | a count | recomputed (`pytestTests`) |
| `tests-area-model-ts` | Tests of the name model's TypeScript port. | 87 | a count | recomputed (`vitestTests` over `tests/confusability`) |
| `tests-area-search-orders` | Tests of search, FHIR orders and intent. | 245 | a count | recomputed (`vitestTests` over `tests/catalog, tests/fhir, tests/intent`) |
| `tests-area-guard` | Tests of the guard, hard stop, audit log, reason wording and the Vanderbilt case. | 293 | a count | recomputed (`vitestTests` over `tests/cabinet, tests/hardstop, tests/audit, tests/core, tests/copy, tests/vanderbilt`) |
| `tests-area-dose` | Tests of the dose check. | 139 | a count | recomputed (`vitestTests` over `tests/dose`) |
| `tests-area-scan` | Tests of the barcode scan. | 183 | a count | recomputed (`vitestTests` over `tests/scan, tests/gs1, tests/ndc, tests/barcode-roundtrip`) |
| `tests-area-claims` | Tests of the claims checker. | 33 | a count | recomputed (`vitestTests` over `tests/claims`) |
| `tests-area-formulary` | Tests of the cabinet audit (formulary reading, name matching, rank rule, tall man rule, report). | 270 | a count | recomputed (`vitestTests` over `tests/formulary, tests/confusable.test`) |

## Numbers the scanner is told to ignore

The scanner looks for result-like numbers in `README.md`, `LIMITS.md`, `JUDGES.md` and `docs/*.md`. These are the exceptions, each with its reason.

| File | What | Why it is allowed |
| --- | --- | --- |
| `docs/PREREG.md` | the whole file | The plan is frozen by SHA-256 in data/confusion/FROZEN.sha256, so it cannot be edited. Its numbers are counts of the pre-lock data, reproduced in logs/confusion-prereg-dev.txt. |
| `docs/CONFUSION-RESULTS.md` | the whole file | Tables and examples copied from logs/confusion-test-2025.txt. model/tests/test_locked_results.py checks the page against the saved results. The headline numbers are also registered as claims. |
| `LIMITS.md` | `^5 product rows` | "About 1 in 5 product rows" rounds the refusal shares in logs/dose.txt (12.3%, 5.8% and 1.5%, together 19.6%). It is a loose phrase, not a result. |
| `docs/FORMULARY-AUDIT.md` | `^261 names$` | The size of a sample inside a test (tests/confusable.test.ts checks a table against live neighbours on that sample). It is not a result. |
