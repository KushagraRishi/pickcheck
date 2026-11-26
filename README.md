# PickCheck

A second check at the hospital medicine cabinet. It compares the drug a nurse picks with the drug that was ordered. If they do not match, it stops the pick and says why in plain words, before the drawer opens.

## Why

In December 2017 at Vanderbilt University Medical Center, a nurse was meant to give Versed (midazolam), a sedative, to a patient before a scan. She typed "VE" into the cabinet search, used an override, and pulled vecuronium, a paralytic. The patient died. ([NPR, 2022](https://www.npr.org/sections/health-shots/2022/03/25/1088902487), [KFF Health News, 2022](https://kffhealthnews.org/news/article/medication-cabinet-hospital-drug-errors/))

Cabinets search by the first few letters of a name. An override skips the pharmacist's review. "Versed" is a brand name, so typing "ve" can never find midazolam. In the FDA drug list, vecuronium is the first thing "ve" brings up.

A list of look-alike names would not have helped either. Vecuronium and midazolam are not on the FDA or ISMP look-alike lists. Both are on the ISMP high-alert list, and they are in very different drug classes. So PickCheck checks the class and the high-alert list too, not just the name.

## How it works

The order is known before the nurse searches. PickCheck uses that.

- Search: the drug that was ordered is pinned to the top, whatever letters were typed. Look-alike names show in tall man letters (hydrOXYzine, hydrALAZINE). High-alert drugs get a tag.
- Check the pick: same generic as ordered: the drawer opens. Anything else: stop, with every reason that applies.
  - "You ordered midazolam. This is vecuronium."
  - "These names look alike: hydrOXYzine and hydrALAZINE."
  - "You ordered a benzodiazepine. This is a neuromuscular blocker."
  - "High alert: paralytic. Stops breathing. Only with a ventilator."
- Override: still possible, but it needs a typed reason and a second person's initials. Each override goes into an audit list.

The check is plain rules over public data. No AI model, no API keys, and the same input always gives the same answer.

## Numbers

Copied from `logs/gap.txt` and `logs/eval.txt`. Run the scripts to get them again.

The gap, with 2,241 generic names from the FDA NDC directory and 121 look-alike pairs:

| Letters typed | Look-alike pairs that come up together |
| --- | --- |
| 2 | 84 of 121 (69.4%) |
| 3 | 65 of 121 (53.7%) |
| 4 | 31 of 121 (25.6%) |
| 5 | 17 of 121 (14.0%) |

- Typing "ve" returns 14 generics. Vecuronium is number 1 of 14. Midazolam is not in the results.
- A 2-letter search returns 13.24 generics on average, and up to 61 (for "me").
- 101 of 169 two-letter searches (59.8%) bring up at least one ISMP high-alert drug.
- Even at 5 letters, which ISMP has recommended since 2019, 64 of 248 high-alert generics (25.8%) still share their first 5 letters with another generic.

The check, on 11,342 wrong picks and 11,342 correct picks:

- Set A, every look-alike pair in both directions: 242 / 242 stopped.
- Set B, a high-alert drug against every drug that shares its first 2 letters, both directions (not from the look-alike lists): 11100 / 11100 stopped. A name list alone would flag 24 of these. The class or high-alert reason fires on 9622 of them (86.7%).
- Correct picks (salt form, tall man spelling or capitals of the ordered drug): 11342 / 11342 passed. False alarms: 0.

Every wrong pick is stopped by design, because the rule is "not the generic that was ordered". The numbers that matter are the false alarms, and how often a stop comes with a specific reason.

## Run it

Needs Node 22 or newer.

```sh
npm install
npm run data     # download the FDA NDC file and rebuild data/drugs.json
npm test         # unit tests (Vitest)
npm run gap      # writes logs/gap.txt
npm run eval     # writes logs/eval.txt
npm run dev      # the demo page at http://localhost:5173
npm run build    # static site in dist/
```

`data/drugs.json` is committed, so everything except `npm run data` works offline. Add `?demo=1` to the page address to watch the whole scenario play by itself. The order on the demo screen (2 mg IV) is an example, not a detail from the real case.

## Code

- `src/core/`: the check. `search`, `checkPick`, `override`. No DOM code.
- `src/web/`: the demo page, plain TypeScript and CSS.
- `scripts/`: data build, the gap and eval reports.
- `tests/`: Vitest tests, including the Vanderbilt case.

## Data

All free and public. Details in `data/SOURCES.md`.

- `data/drugs.json`: [FDA National Drug Code Directory](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory), prescription drugs, one entry per generic, with the FDA Established Pharmacologic Class.
- `data/lookalike-pairs.json`: [FDA Name Differentiation Project](https://www.fda.gov/drugs/medication-errors-related-cder-regulated-drug-products/fda-name-differentiation-project) and the [ISMP list of look-alike names with tall man letters](https://online.ecri.org/hubfs/ISMP/Resources/ISMP_Look-Alike_Tallman_Letters.pdf) (2023).
- `data/high-alert.json`: [ISMP List of High-Alert Medications in Acute Care Settings](https://www.ismp.org/system/files/resources/2024-01/ISMP_HighAlert_AcuteCare_List_010924_MS5760.pdf) (2024).

## Limits

- It knows generic names, not brand names, unless the brand is on the look-alike list.
- Some ISMP high-alert entries depend on strength or bag size (hypertonic saline, dextrose 20% or more). The FDA product file cannot tell those apart, so they are listed but not matched.
- It is a demo of the check, not connected to a real cabinet or order system.

## License

MIT. See `LICENSE`.
