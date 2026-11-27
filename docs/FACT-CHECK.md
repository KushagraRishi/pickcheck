# Fact check of the project's story

Checked on 2026-11-27, page by page. Each statement from the README's "Why" and "What is new" sections was matched against what the source says. Quotes are under 25 words. "Not supported" means we found nothing for it, so the README no longer says it.

How to read the verdicts: **Supported** (a source says it), **Supported, softened** (a source says part of it, and we rewrote the sentence to match), **Not supported** (removed or labelled as our own setup).

## Table

| # | Statement | Verdict | Quote | Source |
| --- | --- | --- | --- | --- |
| 1 | A nurse was to give Versed (midazolam) before a scan. | Supported | "in place of VERSED (midazolam), a medication prescribed to help with her anxiety before a radiology scan" | ISMP via ECRI, 2019-02-13, https://home.ecri.org/blogs/ismp-news/ismp-calls-for-a-system-based-response-to-errors-not-criminal-prosecution |
| 2 | The error happened on 26 December 2017. | Supported | "This event occurred on December 26, the day after Christmas" | ECRI blog, 2019, https://home.ecri.org/blogs/ecri-blog/avoiding-the-blame-game-in-preventing-medical-errors |
| 3 | She could not find Versed at the cabinet. | Supported | "Unable to find Versed on the patient's profile in an automated dispensing cabinet (ADC)" | ISMP via ECRI, 2019-02-13 (same page as 1) |
| 4 | She used the override and typed "VE". | Supported | "she enabled the override function, entered "VE" into the search field, and erroneously selected vecuronium" | ISMP via ECRI, 2019-02-13 (same page as 1) |
| 5 | The patient died. | Supported | "died on Dec. 27, 2017" | KFF Health News, 2022-03-24, https://kffhealthnews.org/courts/radonda-vaught-fatal-drug-error-vanderbilt-hospital-responsibility/ |
| 6 | The cabinet showed generic names only. | Supported | "The ADC in this case was set up to show only generic drug names." | ECRI blog, 2019 (same page as 2) |
| 7 | "Versed" is a brand name, its generic starts with "mi", so a search for "VE" does not show it. | Supported, softened | "without realizing she should have been looking for its generic name, midazolam" | KFF Health News, 2022-03-24 (same page as 5). The "mi" part is our own reading of the names. The README says "would not show it", not "could never find it". |
| 8 | An override skips the pharmacist's review of the order. | Supported | "the process of bypassing pharmacist review of a medication order to obtain a medication" | AHRQ PSNet WebM&M, quoting ISMP, 2024-04-24, https://psnet.ahrq.gov/web-mm/verbal-orders-and-medication-overrides-dangerous-combination |
| 9 | In a profiled cabinet the nurse can take only orders a pharmacist has checked. | Supported, softened | "limit access to only those medications that have been reviewed" (profiled ADCs; the sentence continues "and verified by a pharmacist") | AHRQ PSNet, 2024-04-24 (same page as 8). ISMP recommends profiled cabinets. Non-profiled cabinets exist and are "not recommended". The README said "the normal path"; it now says "a profiled cabinet". |
| 10 | In override the nurse can reach a much larger set of drugs. | Supported, softened | "triggered an override that unlocked a much larger swath of medications" | KFF Health News, 2022-03-24. The README said "every drug in the cabinet" for the Vanderbilt cabinet. That is how our demo works, not what the source says. |
| 11 | In override "nothing checks the pick". | Not supported | none found | The sources describe the nurse as not verifying the drug she took ("did not verify the name of the drug she retrieved", ECRI blog). They do not say what else the cabinet checked. Rewritten: the override skips the pharmacist's review, and the sources we read describe no check on the pick. |
| 12 | The Versed order was waiting for pharmacist review, which is why she used the override. | Not supported | none found | ISMP says only that she could not find Versed on the patient's profile. The ECRI blog says it does not state her reason. No source we read says why the order was not on the profile, or whether it was verified. The README now says this plainly. In our demo patient the order is "not yet checked" by our own setup (LIMITS.md says so too). |
| 13 | ISMP has recommended at least the first five letters of a drug name since 2019. | Supported | "Since 2019, ISMP has recommended entering, at a minimum, the first five letter characters of a drug name." | ISMP Medication Safety Alert, Acute Care 2024;29(11), via ECRI, https://home.ecri.org/blogs/ismp-alerts-and-articles-library/call-to-action-standardization-and-smarter-logic-needed-to-prevent-drug-name-selection-errors |
| 14 | Using only the first two to four letters has led to selection errors. | Supported | "Use of only the first two to four characters of the drug name" ... "has resulted in selection errors." | Same page as 13 |
| 15 | She typed two letters. | Supported | "entered "VE" into the search field" | ISMP via ECRI, 2019-02-13 (same page as 1) |
| 16 | The first letters of the generic name, A to Z, is what "today's cabinet" does. | Supported for one cabinet only | "set up to show only generic drug names" (the Vanderbilt cabinet). KFF, 2022: BD "raised the default on Pyxis cabinets to a three-letter minimum in 2019"; Omnicell "allow searches with a single letter by default". | ECRI blog; KFF Health News 2022-04-29, https://kffhealthnews.org/news/article/medication-cabinet-hospital-drug-errors/ (read 2026-11-26, not re-read today). Cabinets differ. The README now says "a cabinet set up like Vanderbilt's". |
| 17 | FDA gets more than 100,000 reports of suspected medication errors a year. | Supported by copies, not by the live page | "receives more than 100,000 U.S. reports each year associated with a suspected medication error" | FDA, "Working to Reduce Medication Errors", content of 2019-08-23. The live page returns 404. Today's search found copies of it (an FDA page archive and a PDF print), and secondary articles repeat the figure. We could not open the Wayback copy today, so the quote is the one we recorded on 2026-11-26. |
| 18 | FDA's database got 749 reports of a wrong product given or product name confusion in 2025. | Supported (our own count) | Our query, `docs/faers/faers_counts.py`, output in `docs/faers/faers_counts.txt` | openFDA drug/event, data last updated 2026-10-28. Voluntary reports, not confirmed errors. |

## Sources we could not read

- The ISMP Guidelines for the Safe Use of Automated Dispensing Cabinets (2019) are behind a form. Its landing page lists "Provide Profiled ADCs and Monitor System Overrides" as a core element, but gives no definitions. The definitions of "profiled" and "override" above come from AHRQ PSNet (which quotes ISMP) and an ISMP alert. We could not check the exact wording of the Guidelines glossary.
- The CMS statement of deficiencies. We read it only through WCPO and ECRI, who quote it. The WCPO page says the nurse typed "ve-" and "chose the 1st medication on the list". It does not mention the override and has no date.
- NPR, 2022-03-25: the page timed out today. Our 2026-11-26 notes, which cite it for the verdict and the "Versed is a liquid but vecuronium is a powder" detail, were not re-read.

## What changed in the README

1. The mechanism is told as the sources tell it: she could not find Versed on the patient's profile, enabled the override, typed "VE", and picked vecuronium.
2. The README now says that no source we read explains why Versed was not on the profile.
3. "Profile" is described as a profiled cabinet (a pharmacist has checked the orders), with ISMP's recommendation. "Override" is described as bypassing the pharmacist's review.
4. "Nothing checks the pick" became "the sources we read describe no check on the pick".
5. "Today's search" is "a cabinet set up like Vanderbilt's", because other vendors default to other letter counts.
