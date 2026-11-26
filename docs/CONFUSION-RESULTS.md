# Confusion engine: results

PickCheck has a model that scores how likely two drug names are to be mixed up. This page says how well it works on real mix-ups it had never seen, next to the published method that drug-name screening is built on.

**How the test was run.** We wrote the plan first (`docs/PREREG.md`). We froze the model and the evaluation script in git commit `7483524b0ea2cc83b8c32a11628f996a305462d7`, tagged `prereg-lock-2025`, and pushed it on 2026-11-26 at 23:29:40 UTC. Only then did we download FAERS reports received on or after 2025-01-01 (the download started at 23:29:45 UTC). We ran the frozen script once. Nothing was tuned afterwards. All numbers below are copied from `logs/confusion-test-2025.txt`.

## The short version

Out of six pre-registered checks, **five passed and one failed. The one that failed is the one we called the main test.**

| | What we said in advance | Result | Pairs |
| --- | --- | --- | --- |
| **H1** | On unseen name-confusion pairs, the model beats both published-measure baselines on mean rank percentile. | **FAIL** | 21 |
| **H1b** | Same pairs: the model beats both baselines on hit@10. | **PASS** | 21 |
| **H2** | Product attributes add to name similarity. | **PASS** | 174 |
| **H3** | Most new real-world pairs are on no expert list. | **PASS** | 28 |
| **H4** | The gain holds for injectables. | **PASS** | 79 |
| **H5** | The gain holds for the wider wrong-product reports. | **PASS** | 199 |

In plain words: take a real mix-up from 2025 or 2026 that the model had never seen, give the model one of the two names, and ask for its ten best guesses out of about 5,200 names. The model had the other drug in its ten guesses for **14 of 21** mix-ups. The best published spelling-and-sound method had it for **8 of 21**.

But the main test (H1) used a different yardstick, the average rank over the whole list, and there the model's lead over the stronger baseline was small and not certain: +2.6 points, with a 95% interval from -0.4 to +6.4. The interval includes zero, so by our own rule H1 failed. The test set was also small: 21 pairs, where we had expected 30 to 60.

## Data sizes

| What | Size |
| --- | --- |
| Candidate names (FDA NDC directory, prescription drugs) | 5,205 (2,236 generic, 2,969 brand) |
| Expert pairs used for training (FDA and ISMP tall man lists, ISMP List of Confused Drug Names June 2024) | 519 |
| FAERS name-confusion reports received up to 2024-12-31 | 1,120 reports, 656 gave a pair, 451 unique two-drug pairs |
| Training positives | 879 pairs (519 expert, 360 FAERS pairs that are on no expert list) |
| Training rows | 53,619 (each positive pair with 30 random names for each of its two names) |
| **Test period:** FAERS name-confusion reports received 2025-01-01 to 2026-08-07 | 98 reports, 51 gave a pair, 36 unique two-drug pairs, 4 same-ingredient pairs (left out) |
| **T1:** of those 36, the unseen ones (on no expert list, in no pre-2025 FAERS table) | **21** |
| Test period, wrong-product reports received 2025-01-01 to 2026-09-30 | 2,122 reports, 458 gave a pair, 271 unique two-drug pairs |
| **T2:** unseen wrong-product pairs that are not name-confusion pairs | **199** |

Of the 36 name-confusion pairs in the test period, 15 had been seen before 2025 (for example hydralazine and hydroxyzine, amiloride and amlodipine, prednisolone and prednisone). The same mix-ups keep happening.

## The methods compared

- **model:** our model, with name features and product attributes.
- **model_name_only:** the same kind of model without product attributes.
- **kd_combined:** POCA style baseline (our implementation of the published measures), form 1: the COMBINED measure of Kondrak and Dorr, the mean of PREFIX, EDIT, BI-SIM and ALINE.
- **poca_style:** POCA style baseline (our implementation of the published measures), form 2: the mean of a spelling score (BI-SIM and TRI-SIM) and a sound score (ALINE).
- **edit:** normalised edit distance.

FDA's 2020 naming guidance says its POCA tool gives an orthographic score, a phonetic score computed with ALINE, and a combined score. We do not have POCA. We built the measures from the papers behind it. Our code gives the exact values printed in the papers for EDIT, LCSR, BIGRAM, TRIGRAM-2B, SOUNDEX, EDITEX, BI-SIM and TRI-SIM. Our ALINE uses the default settings and our own letter-to-sound rules, because the tuned ones are not published.

## Results, hypothesis by hypothesis

All intervals are 95% paired bootstrap intervals over pairs (10,000 resamples).

### H1. Unseen name-confusion pairs, mean rank percentile: FAIL

T1, 21 pairs. Mean rank percentile: 100% means the partner is always first, 50% is random.

| Method | Mean rank percentile | hit@10 | hit@1 |
| --- | --- | --- | --- |
| model | 94.8% [89.5, 98.8] | 66.7% [47.6, 85.7] (14 of 21) | 28.6% |
| model_name_only | 93.5% [87.4, 98.2] | 47.6% [28.6, 66.7] (10 of 21) | 19.0% |
| kd_combined | 92.1% [85.1, 97.8] | 38.1% [19.0, 57.1] (8 of 21) | 23.8% |
| poca_style | 90.3% [82.5, 96.5] | 23.8% [4.8, 42.9] (5 of 21) | 14.3% |
| edit | 86.4% [78.3, 93.8] | 23.8% [4.8, 42.9] (5 of 21) | 14.3% |

Model minus baseline, mean rank percentile:

- against poca_style: +4.5 points [+1.0, +9.0]. Beats it.
- against kd_combined: **+2.6 points [-0.4, +6.4]. The interval includes zero.**

The rule was "beat both". So H1 fails. The model was ahead on this measure, but with 21 pairs we cannot rule out that the lead over the stronger baseline is chance.

### H1b. Same pairs, hit@10: PASS

- against poca_style: +42.9 points [+19.0, +66.7]
- against kd_combined: +28.6 points [+9.5, +47.6]

We had written in advance that H1b was "likely to fail even if the model is better". It passed, and H1, which we thought safer, failed. With 21 pairs both could have gone either way. The honest reading is: the model is clearly better at putting the partner in the top 10, and not clearly better at the average rank.

### H2. Product attributes add to names: PASS

Unseen pairs of T1 and T2 where both names have product attributes, 174 pairs.

- full model: mean rank percentile 86.9% [84.2, 89.4], hit@10 17.2%
- name-only model: 67.5% [63.2, 71.8], hit@10 4.6%
- difference: **+19.4 points [+15.9, +23.0]**

Most of these 174 pairs are wrong-product pairs (T2). On the 12 name-confusion pairs of T1 that have attributes, the full model is ahead on hit@10 (75.0% against 41.7%, difference +33.3 [+8.3, +58.3]) but not clearly on mean rank percentile (98.4% against 96.8%, difference +1.6 [-1.0, +5.3]). So for name-confusion pairs alone, the gain from attributes is not settled.

### H3. Most new pairs are on no expert list: PASS

28 name-confusion pairs in the test period were not in our pre-2025 name-confusion table. **26 of them (92.9% [82.1, 100.0]) are on no expert list**: not on the FDA or ISMP tall man lists and not on the ISMP List of Confused Drug Names.

### H4. Injectables: PASS

Unseen pairs of T1 and T2 where both drugs are injectable, 79 pairs.

- model: mean rank percentile 91.1% [88.7, 93.2], hit@10 20.3% (16 of 79)
- kd_combined: 63.5% [56.9, 69.8], hit@10 1.3% (1 of 79)
- poca_style: 63.2% [56.8, 69.3], hit@10 2.5% (2 of 79)
- difference in mean rank percentile: +27.6 points [+22.5, +33.0] against kd_combined, +27.9 [+22.9, +33.1] against poca_style

### H5. Wrong-product reports: PASS

T2, 199 pairs. These reports say a wrong product was picked or given, for any reason. Names are only one cause.

| Method | Mean rank percentile | hit@10 |
| --- | --- | --- |
| model | 80.0% [76.5, 83.2] | 12.6% [8.0, 17.1] (25 of 199) |
| model_name_only | 63.1% [58.9, 67.2] | 3.5% (7 of 199) |
| kd_combined | 61.8% [57.6, 66.0] | 4.0% (8 of 199) |
| poca_style | 61.6% [57.7, 65.6] | 3.5% (7 of 199) |
| edit | 58.6% [54.4, 62.9] | 3.5% (7 of 199) |

Model minus baseline: mean rank percentile +18.2 [+14.8, +21.7] against kd_combined and +18.4 [+15.0, +21.9] against poca_style. hit@10: +8.5 [+5.0, +12.6] and +9.0 [+5.5, +13.1].

Note the size of the numbers. Even the model finds the partner in the top 10 for only 1 pair in 8 here. Most wrong-product pairs do not look or sound alike at all (Botox and Xeomin, gabapentin and Novolog). No name method can find those from the name.

### For context: every name-confusion pair in the test period, seen or not

36 pairs. Model hit@10 69.4% (25 of 36) against 41.7% (15 of 36) for kd_combined, difference +27.8 [+13.9, +41.7]. Mean rank percentile 96.5% against 93.4%, difference +3.1 [+0.8, +5.9]. This set includes 15 pairs the model was trained on, so it is not a test.

## Before the lock and after

| Check | Pairs | Model hit@10 | kd_combined hit@10 | Model MRP | kd_combined MRP |
| --- | --- | --- | --- | --- | --- |
| Before: 5-fold cross-validation, pre-2025 | 360 | 46.9% | 36.7% | 92.4% | 84.3% |
| Before: time split, 2023 to 2024 | 47 | 48.9% | 40.4% | 92.6% | 84.8% |
| **Locked test T1, 2025 and later** | **21** | **66.7%** | **38.1%** | **94.8%** | **92.1%** |

The test pairs were easier for every method than the older pairs. The baselines' mean rank percentile rose from about 84% to 92%. One reason: for 6 of the 21 test pairs the two names share most of their letters (acetic acid and acetic acid glacial, Proctozone-B and Proctozone-HC, Sudafed and Sudafed PE Congestion, fluticasone and fluticasone with salmeterol, ibrutinib and remibrutinib, Natroba and Nitro-Bid). The model ranked the partner first in all 6, and the COMBINED baseline ranked it first or second. That leaves little room at the top of the scale, which is part of why H1 failed.

## Examples from the locked test (T1)

Rank is the better of the two directions, out of about 5,200 names. Full list: `logs/confusion-examples.txt`.

**Ten pairs the model caught (rank 10 or better):**

| Pair | Model | kd_combined | poca_style | Why the model scored it |
| --- | --- | --- | --- | --- |
| Pegasys and pegfilgrastim | 3 | 21 | 245 | shared trigrams, both injectable, same first letters |
| escitalopram and esomeprazole | 4 | 33 | 23 | shared trigrams, a shared strength, same route |
| Jornay PM and Journavx | 4 | 312 | 672 | shared trigrams, a shared strength, same route |
| aripiprazole and risperidone | 6 | 47 | 41 | same drug class, a shared strength, both injectable |
| Padcev and Polivy | 9 | 97 | 71 | both injectable, same route |
| methotrexate and methylergonovine | 10 | 30 | 138 | same first letters, both injectable |
| ketorolac and ketotifen | 3 | 4 | 20 | shared trigrams, same first letters |
| fosaprepitant and fosphenytoin | 7 | 5 | 11 | shared trigrams, sound alike |
| Natroba and Nitro-Bid | 1 | 1 | 1 | shared trigrams, sound alike |
| ibrutinib and remibrutinib | 1 | 1 | 2 | same last letters, same drug class |

The first six were caught by the model and by neither published-measure baseline. The last four were caught by the model and by at least one baseline.

**All seven pairs the model missed in T1, and three from T2:**

| Pair | Model | kd_combined | poca_style | Note |
| --- | --- | --- | --- | --- |
| tretinoin and triamcinolone | 13 | 13 | 8 | The spelling+sound baseline caught this one. The model did not. |
| Armour Thyroid and levothyroxine | 30 | 24 | 26 | Both baselines ranked it higher than the model. |
| oxaliplatin and oxycodone | 330 | 179 | 234 | Both baselines ranked it higher. The product attributes hurt here: without them the model ranks it 38. One is an injection, the other is a tablet. |
| ketorolac and terbutaline | 350 | 1,024 | 864 | The names are not alike. |
| isoniazid and rifampin, and Rifater | 782 | 2,070 | 2,082 | Rifater contains both drugs. Not a look-alike. |
| cyclophosphamide and Valdoxan | 1,650 | 920 | 928 | The names are not alike. Valdoxan is not sold in the US, so it has no attributes. |
| Systane eye drops and Zaditor | 2,130 | 2,368 | 2,583 | Two eye drops. The names are not alike. |
| (T2) acetaminophen and tramadol | 3,290 | 933 | 1,124 | The model was much worse than the baselines here. |
| (T2) Ebglyss and Humira | 5,040 | 5,090 | 4,659 | Nothing in common that we measure. |
| (T2) gabapentin and Novolog | 4,202 | 4,474 | 3,884 | Only a strength number in common. |

In T1 there was 1 pair that a published-measure baseline caught and the model missed (tretinoin and triamcinolone). In T2 there were none.

## Vecuronium and Versed

This uses no FAERS data. It only asks the model for neighbours (`logs/confusion-vecuronium.txt`).

- Ask for the neighbours of **"Versed"** and give it the product attributes of midazolam (its ingredient): **vecuronium is number 6 of 5,203.** The published COMBINED measure puts it at 175, the spelling+sound mean at 617, edit distance at 181.
- Ask for "Versed" with no attributes (the brand is no longer in the FDA file): vecuronium is number 51.
- Ask for the neighbours of "midazolam": vecuronium is number 89 by the model. It is 1,606 by COMBINED and 2,010 by the spelling+sound mean.

Why: the two share the first two letters, both are injections given into a vein, and both come as 1 mg/mL. The name alone says little. The product says a lot.

The model's riskiest non-paralytic neighbours of each neuromuscular blocker:

- vecuronium: verapamil, selenium, vestronidase alfa, isavuconazonium, chromium
- rocuronium: ramucirumab, Retrovir, isavuconazonium, rituximab, Ruxience
- succinylcholine: succimer, acetylcholine, doxycycline, nalbuphine, choline C-11
- atracurium: atropine, Anticholium, Dantrium, azathioprine, Atralin
- cisatracurium: cisplatin, ciprofloxacin, Cinqair, citric acid, cetirizine

## What the model learned

The model is a weighted sum of 28 features. Every weight is held to the sign that makes sense, and 10 of them came out as zero. The 18 that are left, strongest first (weight per standard deviation):

| Feature | Weight | Kind |
| --- | --- | --- |
| same route | 0.415 | product |
| ALINE (sounds alike) | 0.324 | sound |
| TRIGRAM-2B (shared letter triples, start of the name counts more) | 0.322 | spelling |
| same dosage form | 0.313 | product |
| both injectable | 0.259 | product |
| a strength number in common | 0.242 | product |
| Jaro-Winkler | 0.216 | spelling |
| Editex | 0.214 | sound |
| a strength in common (number and unit) | 0.181 | product |
| same FDA drug class | 0.172 | product |
| same first letter | 0.132 | spelling |
| shared first letters (up to 4) | 0.113 | spelling |
| same last letter | 0.094 | spelling |
| shared ending | 0.088 | spelling |
| bigram Dice | 0.067 | spelling |
| TRI-SIM | 0.038 | spelling |
| Metaphone-style key similarity | 0.037 | sound |
| Metaphone-style key match | 0.018 | sound |

Zero weight: edit similarity, Damerau similarity, BI-SIM, LCS ratio, raw prefix length, capped suffix, length difference, Soundex, form overlap, route overlap. They carry nothing the others do not already carry.

A small gradient-boosted model was tried before the lock. It was worse (41.1% hit@10 against 46.9% in cross-validation), so the simple model stayed.

## The browser runs the same model

- `src/core/confusability/` is a TypeScript port. On 2,500 pairs it gives the same score as the Python code to within 1e-6, and the same value for each of the 28 features to within 1e-9 (`tests/confusability-parity.test.ts`).
- Ranking one name against all 5,205 names takes about 10 to 15 ms at the median and under 100 ms at the 95th percentile. The slowest queries are long three-drug names, and they take a little over 100 ms. Setup takes about 0.13 s once. The exact numbers of the last run are in `logs/confusion-speed.txt` (Node 26, Apple silicon).
- The search drops a candidate as soon as it cannot reach the top 10 any more. A test checks that this gives exactly the same list as scoring every name.

## What failed, and what we could not do

- **H1 failed.** See above. We do not get to claim that the model beats the published measures on average rank for new name-confusion pairs.
- **The main test set is small.** 21 pairs. We expected 30 to 60. Every interval on T1 is wide. A hit@10 of 66.7% could be anywhere from 48% to 86%.
- **We do not have FDA's POCA program.** The baselines are our own code from the papers. POCA's spelling part was revised in 2016 and its details are not public. Our ALINE is not the tuned one. The real tool may do better or worse than our baselines.
- **Adding wrong-product reports as training data** helped on wrong-product pairs before the lock (15.7% hit@10 against 10.5%) and did not help on name-confusion pairs (46.8% against 48.9%). We left them out to keep the model about names. That was a choice, not a finding.
- **Missing attributes.** 9 of the 21 T1 pairs had no product attributes for at least one of the names: over-the-counter products (Sudafed, Zaditor, ketotifen), brands that are not in the FDA file (Rifater, Valdoxan), and names that our salt list does not clean (the file says "fosaprepitant dimeglumine" and "triamcinolone acetonide", the reports say "fosaprepitant" and "triamcinolone"). For those pairs the model falls back to names only. A better salt list would likely help. We did not change it after the lock.

## Limits

- **FAERS is voluntary and noisy.** Reports are not checked. Most mix-ups are never reported. The reports that do come in are not a fair sample.
- **Two drugs in one report is a stand-in for a mix-up.** We take the two suspect drugs of a report as the pair that was mixed up. Sometimes that is wrong. This matters most for H2, H4 and H5: two drugs of the same class, form and route can appear in one report for other reasons (a patient who switched from one to the other). So part of what the product attributes pick up may be "drugs that are used in the same place", not "drugs that are confused". For a cabinet, drugs that sit side by side are a real risk too, but the data cannot tell the two apart.
- **Names as reported.** FAERS often stores the generic name even when two brand names were confused, and the other way round. We score the names as written.
- **Ranking, not probability.** The 0 to 1 score is not the chance of an error. Unrelated drugs that share a form, a route and a strength can score high (hydroxyzine and warfarin score 0.75). Use the rank, or the percentile against random pairs that the code also gives.
- **A US prescription drug list.** The 5,205 names come from one FDA file. Over-the-counter products, foreign brands, brands no longer sold (Versed) and drugs newer than the file have no attributes or are missing.
- **Paging.** openFDA pages can repeat or skip a report when many share a date. For one older term 4 of 8,922 reports came twice. Counts can be off by a few.
- **One run.** One test period, one model, one seed. No claim that the same gap would show up in another country or another year.
- **Not a clinical tool.** Nothing here has been tested with nurses, pharmacists or patients.

## Changes after the lock

- No change to the model, the features, the pair rule, the evaluation script or any setting. `shasum -c data/confusion/FROZEN.sha256` passes on the files that were frozen.
- No bug was found in the frozen script.
- `model/report.py` (not a frozen file, it only prints examples) was extended after the test to list examples from T2 and to look up product attributes the same way the evaluation does.
- The TypeScript neighbour search was made faster after the test (it skips candidates that cannot reach the top). It returns the same lists and the same scores as before. The parity test against Python still passes.
- New files: the test pair tables, the test log, the examples log and this page.

## Run it again

```sh
model/.venv/bin/pytest model                      # 277 Python tests
npx vitest run tests/confusability*               # 87 TypeScript tests
model/.venv/bin/python -m model.evaluate test     # needs the cached 2025+ download, see model/README.md
```

`model/README.md` has every command to rebuild from scratch.

## Sources

| Source | Date | URL |
| --- | --- | --- |
| Kondrak G, Dorr B. Identification of Confusable Drug Names: A New Approach and Evaluation Methodology. COLING 2004. (read in full; Tables 2 and 4 are our test values) | 2004 | https://aclanthology.org/C04-1137/ |
| Kondrak G, Dorr B. Automatic identification of confusable drug names. Artificial Intelligence in Medicine 36(1):29 to 42. (abstract only; the publisher copy is behind a paywall) | 2006 | https://doi.org/10.1016/j.artmed.2005.07.005 |
| Kondrak G. A New Algorithm for the Alignment of Phonetic Sequences (ALINE). NAACL 2000. | 2000 | https://aclanthology.org/A00-2038/ |
| Kondrak G. N-Gram Similarity and Distance. SPIRE 2005, LNCS 3772. | 2005 | https://doi.org/10.1007/11575832_13 |
| Lambert BL, Lin SJ, Chang KY, Gandhi SK. Similarity as a risk factor in drug-name confusion errors: the look-alike (orthographic) and sound-alike (phonetic) model. Medical Care 37(12):1214 to 1225. | 1999 | https://brucelambert.soc.northwestern.edu/journal_art/SimRisk.pdf |
| Zobel J, Dart P. Phonetic string matching: lessons from information retrieval (Editex). SIGIR 1996. (rule taken from the description in Kondrak and Dorr 2004) | 1996 | https://doi.org/10.1145/243199.243258 |
| FDA. Best Practices in Developing Proprietary Names for Human Prescription Drug Products, Guidance for Industry. (read in full: POCA uses ALINE for the phonetic score; combined score of 70% or more is "highly similar", 55% to 69% "moderately similar") | December 2020 | https://www.fda.gov/media/88496/download |
| FDA. Phonetic and Orthographic Computer Analysis (POCA) Program. | content current as of 2021-07-01 | https://www.fda.gov/drugs/resources-drugs/phonetic-and-orthographic-computer-analysis-poca-program |
| FDA FAERS through the openFDA drug/event API. | downloaded 2026-11-26 | https://api.fda.gov/drug/event.json |
| FDA National Drug Code Directory, product file. | file of 2026-11-26 | https://www.accessdata.fda.gov/cder/ndctext.zip |
| ISMP List of Confused Drug Names (MS6138). | updated through June 2024 | https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf |
