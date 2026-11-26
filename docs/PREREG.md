# Pre-registration: the confusion engine test on 2025 and 2026 FAERS reports

Written on 2026-11-26, before any drug-level data from reports received on or after 2025-01-01 was downloaded or looked at.

This file, the model weights and the evaluation script are locked together in one git commit, tagged `prereg-lock-2025`. The test data is downloaded only after that tag is pushed. The download script (`model/faers_pull.py`) refuses to fetch the test period when the tag does not exist.

## 1. What we are testing

PickCheck has a model that scores how likely two drug names are to be mixed up. We ask one main question:

**Given one name from a real mix-up that the model has never seen, how high does the model rank the other name, out of all 5,205 names in our FDA list? And is that better than the published name-similarity measures that drug-name screening uses today?**

## 2. What was seen before the lock

- Expert lists: the FDA and ISMP tall man lists and the ISMP List of Confused Drug Names (June 2024).
- FAERS reports **received up to 2024-12-31**. Every download before the lock had the date filter `receivedate:[20040101 TO 20241231]` in the request.
- For 2025 and 2026, only the yearly **count** of reports per reaction term (in `research/sources.md`: 47 reports with PRODUCT NAME CONFUSION in 2025 and 51 in 2026 to date). No drug names from that period.

All model choices were made on the pre-2025 data. The record is in `logs/confusion-prereg-dev.txt`.

## 3. Data

### 3.1 Candidate universe (frozen file `data/confusion/universe.json`)

5,205 names from the FDA National Drug Code directory, product file: 2,236 generic names and 2,969 brand names. Kept: human prescription drugs, not unapproved homeopathic, not medical gas, at most 3 active ingredients. Each name carries the strengths, dosage forms, routes and FDA drug classes (EPC) of its products, and whether any product is injectable. Built by `model/universe.py`.

### 3.2 Expert pairs (used for training)

- FDA and ISMP tall man lists: 121 pairs (`data/lookalike-pairs.json`).
- ISMP List of Confused Drug Names, updated through June 2024: 1,072 table rows, 526 unique pairs (`data/confusion/ismp_confused_pairs.json`, parser `model/ismp.py`).
- Together, after dropping names with fewer than 3 letters: 519 unique pairs.

### 3.3 Real-world pairs from FAERS (openFDA drug/event API)

Reaction terms, matched exactly on `patient.reaction.reactionmeddrapt`:

- **Name-confusion terms (primary):** `PRODUCT NAME CONFUSION` (993 reports up to 2024) and the older wording `DRUG NAME CONFUSION` (127 reports, 2009 to 2013).
- **Wrong-product terms (secondary, wider and noisier):** `WRONG PRODUCT ADMINISTERED`, `WRONG DRUG ADMINISTERED`, `PRODUCT SELECTION ERROR`, `INTERCEPTED PRODUCT SELECTION ERROR`, `PRODUCT CONFUSION`.

Other confusion terms exist (`PRODUCT LABEL CONFUSION` 4,929 reports, `PRODUCT PACKAGING CONFUSION` 2,230, `PRODUCT APPEARANCE CONFUSION` 799 up to 2024). They are about labels and packages, not names. We do not use them.

### 3.4 The pair-extraction rule (frozen code `model/pairs.py`)

One report gives at most one pair.

1. Look only at drugs the reporter marked as **suspect or interacting** (`drugcharacterization` 1 or 3). Concomitant drugs are ignored.
2. Find each drug's **active ingredient**: `activesubstance.activesubstancename`, split on `\`, salt words removed (same list as `src/core/normalize.ts`), parts sorted and joined with " and ". If that field is missing, use the first `openfda.generic_name`. If that is missing too, use the reported name.
3. Find each drug's **reported name**: clean `medicinalproduct` (lower case, text in brackets dropped, cut at the first token that has a digit or is a package word such as "tablets" or "mg"). If its first word is the first word of an ingredient part, the reporter wrote the generic name, so the name is the ingredient string. Otherwise it is a brand name and we keep the cleaned text.
4. Drop drugs whose name has fewer than 3 letters or is a placeholder ("unknown", "drug" and so on).
5. Group the drugs by ingredient.
   - **Exactly two different ingredients:** one pair, class `distinct`. The name used for each ingredient is the one reported most often in that report. The first listed wins a tie.
   - **Exactly one ingredient but exactly two different names** (two brands of one drug, or a brand and its generic): one pair, class `same_ingredient`. These are kept in the table and counted, but they are **not** in any headline number. A wrong-drug error needs two different drugs. This also covers salt forms: etoposide and etoposide phosphate are one ingredient after salt removal.
   - Anything else: no pair.
6. A pair whose two names have the same letters is dropped.
7. Pairs are unordered. A pair seen in several reports counts once.

Up to 2024-12-31 this rule gives: 1,120 name-confusion reports, 656 of them give a pair, 483 unique pairs (451 distinct, 32 same ingredient). For the wrong-product terms: 16,567 reports, 5,288 give a pair, 2,890 unique pairs (2,688 distinct).

## 4. The test

### 4.1 Test period

FAERS reports with `receivedate` on or after **2025-01-01**, up to whatever openFDA holds on the day of the download.

### 4.2 Test sets

- **T1 (primary):** `distinct` pairs from name-confusion reports in the test period that are **unseen**: on no expert list and in no pre-2025 FAERS pair table (name-confusion or wrong-product).
- **T1all:** every `distinct` name-confusion pair in the test period, seen or not. Reported for context only.
- **T2 (secondary):** `distinct` pairs from wrong-product reports in the test period, unseen by the same rule, and not already a name-confusion pair in the test period.

We expect about 100 name-confusion reports and so roughly 30 to 60 pairs in T1. T2 should be several times larger.

### 4.3 How a pair is scored

For a pair (a, b) and a scoring method S:

- Candidates for a: every universe name, plus b if b is not in the universe, minus a itself, minus other names of the same drug as a (a brand and its own generic cannot be a wrong-drug mix-up).
- rank(a to b): the place of b when the candidates are sorted by S(a, candidate), best first. Tied candidates share the middle rank.
- The same is done from b to a.
- A name that is not in the universe gets the product attributes of its FAERS ingredient when that ingredient is in the universe. If either name still has no attributes, the attribute features are set to zero for **every** candidate of that pair, so missing data cannot help or hurt the true partner.

### 4.4 Metrics (higher is better)

- **Mean rank percentile (MRP):** for each pair, the mean over the two directions of 1 - (rank - 1) / (candidates - 1). Then the mean over pairs. 100% means always first, 50% is random.
- **hit@10:** share of pairs where the partner is in the top 10 of **either** name.
- Also reported: hit@1, hit@5, hit@20 and mean reciprocal rank.

**Confidence intervals:** paired bootstrap over pairs, 10,000 resamples, seed 20261126, percentile 95% interval. A difference between two methods is computed on the same resampled pairs.

## 5. The model (frozen file `data/confusion/model.json`)

- 28 features of a name pair (`model/features.py`). 20 name features: edit similarity, Damerau similarity, Jaro-Winkler, BI-SIM, TRI-SIM, longest common subsequence ratio, shared prefix (raw and capped at 4 letters), shared suffix (raw and capped), length difference, first letter match, last letter match, bigram Dice, TRIGRAM-2B, ALINE, Editex, Soundex, Metaphone-style key match and similarity. 8 product attribute features: same strength, same strength number, same dosage form, form overlap, same route, route overlap, same FDA class, both injectable.
- A linear model on standardised features, fitted with a pairwise logistic loss (the true partner should score above a random candidate), with every weight held to the sign that makes sense (more similar never lowers the score). A one-variable logistic fit turns the result into a 0 to 1 score. C = 1.
- Training data: 879 positive pairs (519 expert pairs and 360 FAERS name-confusion pairs received up to 2024-12-31 that are on no expert list), each with 30 random universe names as negatives for each of its two names. 53,619 rows. Seed 20261126.
- A second fit with the 20 name features only (`name_only`) is stored for H2.
- A small gradient-boosted model was tried on pre-2025 data. It was worse than the linear model (hit@10 41.1% against 46.9% in cross-validation), so it is not used.

## 6. Baselines

Our own implementation of published measures. We do not have FDA's POCA program and we do not claim to reproduce it.

- **Edit distance baseline (`edit`):** 1 - edit distance / length of the longer name.
- **POCA style baseline (our implementation of the published measures), two forms.** FDA's 2020 guidance says POCA gives an orthographic score, a phonetic score computed with ALINE, and a combined score.
  - `poca_style`: mean of a spelling score and a sound score. Spelling is the mean of BI-SIM and TRI-SIM. Sound is ALINE divided by the larger self-score.
  - `kd_combined`: the COMBINED measure of Kondrak and Dorr (2004): the plain mean of PREFIX, EDIT (as a similarity), BI-SIM and ALINE.
- `bisim` alone is reported too.

Our EDIT, NED, LCSR, BIGRAM, TRIGRAM-2B, SOUNDEX, EDITEX, BI-SIM and TRI-SIM reproduce every value in Tables 2 and 4 of Kondrak and Dorr (2004). ALINE differs: the paper tuned ALINE's settings for drug names and used its own letter-to-sound rules, and neither is published. We use Kondrak's default settings (2000) and our own rules. The baselines never use product attributes.

**To pass a hypothesis the model must beat both forms, `poca_style` and `kd_combined`.** On pre-2025 data `kd_combined` was the stronger of the two.

## 7. Hypotheses and pass or fail rules

"Beats" always means: the lower end of the 95% bootstrap interval of (model minus other) is above zero. A set with fewer than 10 pairs gets no verdict ("not testable"). The script `model/evaluate.py` prints the verdicts. Nothing is decided by hand.

| | Hypothesis | Set | Passes when |
| --- | --- | --- | --- |
| **H1** | The model ranks unseen real-world name-confusion pairs better than the published measures. | T1 | Model beats `poca_style` and `kd_combined` on mean rank percentile. |
| **H1b** | Same, for the top 10. | T1 | Model beats both on hit@10. |
| **H2** | Product attributes (strength, form, route, class) add to name similarity. | Unseen pairs of T1 and T2 where both names have attributes | The full model beats the name-only model on mean rank percentile. |
| **H3** | Most new real-world pairs are on no expert list. | Name-confusion pairs in the test period that are not in the pre-2025 name-confusion table | The lower end of the 95% interval of the share on no expert list is above 50%. |
| **H4** | The gain holds for hospital injectables. | Unseen pairs of T1 and T2 where both drugs are injectable (any product with an injection form or a parenteral route) | Model beats both baselines on mean rank percentile. |
| **H5** | The gain holds for the wider, noisier wrong-product reports. | T2 | Model beats both baselines on mean rank percentile **and** on hit@10. |

### What we expect, honestly

Numbers from before the lock (`logs/confusion-prereg-dev.txt`):

| Pre-2025 check | Pairs | Model hit@10 | Best baseline hit@10 | Difference (95% CI) | MRP difference (95% CI) |
| --- | --- | --- | --- | --- | --- |
| 5-fold cross-validation, name-confusion | 360 | 46.9% | 36.7% | +10.3 [6.7, 14.2] | +8.1 [6.4, 9.9] |
| Time split 2023 to 2024, name-confusion (V1) | 47 | 48.9% | 40.4% | +8.5 [0.0, 19.1] | +7.8 [4.3, 12.0] |
| Time split 2023 to 2024, wrong-product (V2) | 287 | 10.5% | 4.5% | +5.9 [3.5, 8.7] | +16.4 [13.8, 19.2] |

- H1 is the main test. Mean rank percentile uses every pair, so it can show a difference with about 40 pairs.
- **H1b is likely to fail even if the model is better.** With about 40 pairs, a 9 point gain in hit@10 has an interval about 20 points wide. On V1 the lower end was exactly 0.0, which is a fail under our rule. We keep the rule anyway.
- H3: 360 of 451 pre-2025 pairs (80%) were on no expert list.
- The model could also simply be worse on new data. Drug names launched in 2025 and 2026 may not be in our FDA file, and new reports may look different.

### What we will report if a hypothesis fails

- The verdict as printed by the script, with the numbers and intervals, in `docs/CONFUSION-RESULTS.md`, in the same place and the same size as the passes.
- No re-run with other settings, other metrics, other subsets or another baseline to turn a fail into a pass.
- Anything we look at after the test is labelled "exploratory, after the test" and does not change a verdict.
- If the frozen script has a bug, we fix it in a new commit, say so plainly, and report the numbers before and after the fix.

## 8. Frozen files

Locked by the tag `prereg-lock-2025`:

- `docs/PREREG.md` (this file)
- `data/confusion/model.json` (weights), `data/confusion/universe.json` (candidates)
- `data/confusion/ismp_confused_pairs.json`, `data/confusion/faers_pairs_dev_primary.json`, `data/confusion/faers_pairs_dev_secondary.json` (what counts as "seen")
- `model/evaluate.py` (the evaluation and the verdict rules), `model/pairs.py` (the pair rule), `model/features.py`, `model/phonetics.py`, `model/rank.py`, `model/dataset.py`, `model/names.py`, `model/faers_pull.py`, `model/config.py`
- `logs/confusion-prereg-dev.txt` (numbers before the lock)
- `data/confusion/FROZEN.sha256` (SHA-256 of the files above)

Steps after the tag is pushed, in this order, once:

```sh
model/.venv/bin/python -m model.faers_pull test
model/.venv/bin/python -m model.pairs test
model/.venv/bin/python -m model.evaluate test
```

## 9. Sources

- Kondrak G, Dorr B. Identification of Confusable Drug Names: A New Approach and Evaluation Methodology. COLING 2004. https://aclanthology.org/C04-1137/
- Kondrak G, Dorr B. Automatic identification of confusable drug names. Artificial Intelligence in Medicine 36(1):29 to 42, 2006. https://doi.org/10.1016/j.artmed.2005.07.005
- Kondrak G. A New Algorithm for the Alignment of Phonetic Sequences. NAACL 2000. https://aclanthology.org/A00-2038/
- Kondrak G. N-Gram Similarity and Distance. SPIRE 2005. https://doi.org/10.1007/11575832_13
- Lambert BL, Lin SJ, Chang KY, Gandhi SK. Similarity as a risk factor in drug-name confusion errors. Medical Care 37(12):1214 to 1225, 1999. https://brucelambert.soc.northwestern.edu/journal_art/SimRisk.pdf
- FDA. Best Practices in Developing Proprietary Names for Human Prescription Drug Products, Guidance for Industry, December 2020. https://www.fda.gov/media/88496/download
- FDA. Phonetic and Orthographic Computer Analysis (POCA) Program. https://www.fda.gov/drugs/resources-drugs/phonetic-and-orthographic-computer-analysis-poca-program
- FDA FAERS through openFDA. https://api.fda.gov/drug/event.json
- ISMP List of Confused Drug Names, updated through June 2024. https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf
