# Cabinet audit

PickCheck has a model that scores how likely two drug names are to be mixed up. The audit runs that model over a whole hospital drug list, before any nurse touches the cabinet. Every number on this page is copied from `logs/formulary.txt` or `logs/threshold.txt`.

Try it: `audit.html` in the app, or `npm run audit -- your-list.csv`.

## What was audited

The **VA National Formulary, October 2026**, from the U.S. Department of Veterans Affairs, Pharmacy Benefits Management Services.

| | |
| --- | --- |
| Page | https://www.pbm.va.gov/nationalformulary.asp (page says "Last updated November 10, 2026") |
| File | https://www.pbm.va.gov/PBM/nationalformulary/VA_National_Formulary_OCT_2026.xlsx |
| Edition | October 2026 (the sheet is dated 2026-10-01) |
| Accessed | 2026-11-27 |
| Size | 290,780 bytes, one sheet, 1,987 rows (one row per drug and dosage form) |
| Raw copy | `data/formulary/raw/VA_National_Formulary_OCT_2026.xlsx` |
| Parsed list | `data/formulary/va-national-formulary-2026-10.csv`, made by `data/formulary/parse_va.py` (columns kept: VA class, restriction, drug, dosage form, urgent/emergent) |

The file is a public U.S. government list. It is a national formulary, not the stock of one cabinet.

### Matching to FDA names

PickCheck's model knows FDA names. Each VA name is cleaned (strengths, forms and "(OTC)" dropped, NA read as sodium) and matched in four steps: exact name, a brand in an "(EQV-BRAND)" note, an FDA name that is the VA name plus one salt word (only when one fits), and a biosimilar suffix dropped (adalimumab-bwwd to adalimumab).

- 1,606 distinct names. 138 are supplies (VA class XA: bags, dressings, gloves, tape and similar) and were set aside, not counted as failures.
- **1,086 of 1,606 matched (67.6%)**, or 74.0% of the 1,468 names that are not supplies. 382 did not match.
- By method: exact 1,013, brand note 10, one more word 14, biosimilar suffix dropped 49.
- Several VA names can give one FDA drug (the ten denosumab biosimilars give one). The result is **971 different drugs**.

A sample of what did not match (every twelfth, in list order): abobotulinumtoxinA, aluminum chloride/magnesium carbonate, anti-thymocyte globulin, bacitracin (OTC), bisacodyl (OTC), calcium citrate, contrast media: ultrasound, doxylamine, hepatitis B vaccine, inamrinone, mineral oil/wax/petrolatum (OTC), multivitamins (OTC), propylene glycol, stavudine, tipranavir, Varivax vaccine. Most are over-the-counter products, vaccines, biologics, nutrition products and old drugs, which the FDA prescription file behind the model does not hold. The full list of looser matches is in `logs/formulary.txt` so each can be checked. Some are not perfect: for example "estrogens" maps to conjugated estrogens.

## The flag rule: top 10 neighbours, not a score threshold

**Why not a score threshold.** The model is a ranker. It was trained to put a true partner above random names, so its 0 to 1 score saturates near 1 and has no fixed meaning. `logs/threshold.txt` keeps the sweep: at the old hand-set 0.9 a generic name had 42.1 flagged neighbours on average. To get down to one per name the threshold has to be 0.9999, and then it flags only 71 of 879 known pre-2025 pairs (8.1%, in-sample) and 2 of the 21 unseen 2025+ pairs. An absolute threshold was rejected.

**The rule now.** Two names are confusable when one is among the 10 nearest names of the other, out of the 5,205 names of the FDA universe. This is how the pre-registered test counted hit@10 (`docs/PREREG.md` sections 4.3 and 4.4, `model/evaluate.py`): the query is each name of the pair in turn; the candidates are all universe names except the query and other names of the same drug; rank is 1 + the candidates that score higher + half the ties; a hit is rank 10 or better in either direction; a name outside the universe takes the attributes of its ingredient, and with no attributes on either side the attribute features are zero. K = 10 is fixed by the pre-registration and is not tuned. The code is `src/core/confusable.ts` (`isConfusable`), using a precomputed table of every name's top 10 (`data/formulary/confusion-top10.json`, `npm run neighbours`). A test checks the table against live `neighbors()` on 261 names.

- **Same answer as the locked test.** On the 21 unseen name-confusion pairs (T1) the locked test found 14 at hit@10. Recomputed through `isConfusable()`: 14 of 21, the same 14, and exact ranks equal the locked ranks. On all 36 name-confusion pairs: 25 and 25. On the 199 wrong-product pairs (T2) the locked test counted 25 and `isConfusable()` counts 22. The 3 differences (rituxan and truxima, botox and dysport, botox and xeomin) are pairs whose two names the FDA file counts as one drug. The test ranked them, but a brand and its own generic cannot be a wrong-drug mix-up, so the product rule leaves them out.
- **Known pairs caught (in-sample, the model was trained on them):** 556 of 879 pre-2025 known pairs (63.3%): 388 of 519 expert-list pairs and 168 of 360 FAERS-only pairs. Held-out cross-validation gave 46.9% on the FAERS pairs.
- **Alert load by construction:** every name has exactly 10 nearest names. Over the whole universe that makes 38,373 pairs where either name is in the other's top 10 (14.74 per name) and 13,677 where both are (5.26 per name). Among generic names only: 11.78 and 5.08 per generic name. This is much more than the one per drug the threshold was held to, and it is the price of a rule that was actually validated.
- **Not used to choose anything:** K comes from the pre-registration. The 2025+ numbers are reported after the fact.

## What the audit found

| | |
| --- | --- |
| Drugs audited | 971 (all in the FDA universe) |
| **Pairs, either drug in the other's top 10** | **3,509**, touching 965 drugs (99.4% of the list) |
| **Stricter: each drug in the other's top 10 ("both ways")** | **1,516** (43.2% of the either-way pairs) |
| On FDA's look-alike list | 14 (0.4%) |
| **New finds, not on FDA's list** | **3,495 (99.6%)** |
| With a high-alert drug | 1,042 (29.7%) |
| New finds with a high-alert drug | 1,036 |
| In different drug classes (both known) | 1,727 (49.2%) |
| High-alert and different classes ("keep apart") | 607 |
| Pairs that should not share a drawer or screen page | 2,162 |

Pairs are generic names of the list matched with each other. Brand names take places in a name's top 10 too, so some of a drug's neighbours are brands that are not on this list.

**Which count the page shows by default: either way (3,509).** It is the rule the pre-registered test validated, so it is the number we can stand behind. The page sorts both-ways pairs first, then by rank, so a reviewer who stops early sees the strongest pairs, and a "Both ways" chip shows the stricter 1,516. The both-ways count was not tested separately.

### Letters needed

Typed letters until a drug is the only match in this list. ISMP has recommended at least five since 2019 ([ISMP, 2024](https://home.ecri.org/blogs/ismp-alerts-and-articles-library/call-to-action-standardization-and-smarter-logic-needed-to-prevent-drug-name-selection-errors)).

| Letters | Drugs still shared (generic names) | With brands and ingredients |
| --- | --- | --- |
| 2 | 945 of 971 (97.3%) | 962 (99.1%) |
| 3 | 703 (72.4%) | 825 (85.0%) |
| 4 | 385 (39.6%) | 459 (47.3%) |
| 5 | **264 (27.2%)** | **320 (33.0%)** |

Five letters still leave 264 drugs ambiguous in this real list. Many are combinations that start like their parts (acetaminophen and acetaminophen with codeine). 56 drugs are never unique by generic name: their full name also starts another drug's name.

### Ten notable pairs

None is on FDA's look-alike list, and each involves a high-alert drug. "Ranks" are the place of each drug in the other's top 10 (1 is the nearest of all 5,205 names).

| Pair (suggested spelling) | Ranks | Why it matters |
| --- | --- | --- |
| epinephrine / NORepinephrine | 1 and 1 | Two IV pressors, same class, same strength |
| atracurium / CISatracurium | 1 and 1 | Two paralytics, one name inside the other |
| ROcuronium / VEcuronium | 1 and 1 | Two paralytics, same last 8 letters. Vecuronium was the drug in the Vanderbilt death |
| ISoflurane / SEVoflurane | 1 and 1 | Two general anesthetics, same last 8 letters |
| DIazepam / LORazepam | 1 and 1 | Two injectable sedatives, same class |
| DALTeparin / Heparin | 1 and 1 | Two blood thinners, injected under the skin |
| mEPERIDine / mORPHine | 1 and 1 | Two opioids, same first letter, same last 3 letters |
| METHOtrexate / PRALAtrexate | 1 and 1 | Two chemotherapy drugs, same last 7 letters |
| KEtamine / PROtamine | 1 and 1 | Different classes, both injected into a vein, same strength |
| phenTOLAMine / phenYLEPHRine | 1 and 1 | Different classes, both tagged as IV pressors, same first 4 letters |

Not flagged: midazolam and vecuronium as generic names. Vecuronium is number 89 among midazolam's nearest names. The rule does flag Versed and vecuronium when Versed takes the attributes of midazolam (rank 6), which is what the cabinet guard uses (`logs/confusion-vecuronium.txt`). The audit pairs generic names only, so that brand pair does not show here.

## Tall man suggestion

The audit suggests capital letters for each risky pair with the CD3 rule, as ISMP describes it: work from the left and capitalise everything to the right once two or more dissimilar letters are met, then return two or more shared letters at the right end to lowercase; with no shared end, capitalise the centre.

- Rule: Gerrett D, Gale AG, Darker IT, Filik R, Purdy KJ. *Tall man lettering. Final report of the use of tall man lettering to minimise selection errors of medicine names in computer prescribing and dispensing systems.* Loughborough University Enterprises Ltd, 2009. ISMP's description of how it applies the rule: [FDA and ISMP Lists of Look-Alike Drug Names with Recommended Tall Man Letters (2023)](https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf), page 1. Two other readings (the "mid" rule, and a three-letter version) are kept in the code for comparison.
- **Agreement with the official spellings: low.** Tested on the 22 pairs of FDA's list in `data/lookalike-fda.json` (44 pair sides): the rule reproduces **8 of 44 (18.2%)** exactly, and both names of a pair in 2 of 22 (9.1%). The case of 75.0% of letters is right. The "mid" rule gives 5 of 44 (11.4%) and the three-letter version 4 of 44 (9.1%). ISMP says it uses the rule "whenever possible"; the published lists contain many choices it does not give (for example acetaZOLAMIDE, where the rule suggests acetAZOLamide).
- So the audit shows FDA's official spelling for pairs on FDA's list, and a CD3 suggestion for the others. Treat the suggestions as a starting point for a pharmacist, not as a standard. Combinations with several different ingredients are shown without suggestion.

## Storage advice

A pair is "keep apart" (different drawers and screen pages) when a drug has a high-alert tag and the two are in different FDA classes: 607 pairs, led by hydrocorTISone / hydromorPHone. It is "keep apart if you can" with only one of those facts. With the rank rule the full list is long (2,162 pairs), so the audit page shows the worst eight and the CSV has all.

## Speed

The rank rule is a table lookup. Node: 0.28 s for the 971 drugs. Browser (headless Chrome, one run each at 1440 and 375 wide): 257 ms and 265 ms in all, longest block 84 ms and 83 ms (the report is written in slices of about 10 ms). Same input gives the same output: the audit is run twice (second time in reverse order) and the SHA-256 matches.

## Limits

- **A national formulary is not one cabinet.** A real cabinet holds a part of it, and a hospital's own list adds drugs the VA does not use. Pair counts for one cabinet will be lower. The VA list shows what the audit does, not what a given hospital has.
- **The score is not a probability.** It ranks pairs. Unrelated drugs that share form, route and strength can score high.
- **A rank rule flags 10 neighbours per name by construction.** The pair list is long. It is ranked, but nobody should read all 3,509 pairs. The rule does not flag midazolam and vecuronium as generics.
- **Matching is partial.** 382 names did not match, mostly over-the-counter products, vaccines and biologics. They are not audited.
- **Generic names only.** Brand-versus-generic pairs (like Versed and vecuronium) are not scored in the audit. Brands count only in the letters-needed table.
- **"New find" means not on FDA's look-alike list.** ISMP's longer lists are not checked, because ISMP allows copies of them only for internal use inside healthcare organizations, so some "new finds" are already on an ISMP list. A new find is not proof of a real mix-up. Nobody has checked these pairs with nurses.
- **Tall man agreement is 18.2%.** See above.
- Not a clinical tool. Nothing here has been tested with pharmacists or nurses.

## Files

`src/core/confusable.ts` (the rank rule), `src/core/formulary/` (code), `scripts/build-neighbours.ts`, `data/formulary/confusion-top10.json`, `tests/formulary-*.test.ts`, `scripts/audit-formulary.ts`, `scripts/calibrate-threshold.ts`, `logs/formulary.txt`, `logs/threshold.txt`, `data/formulary/`, `audit.html`, `src/web/audit.ts`, `src/web/audit.css`.
