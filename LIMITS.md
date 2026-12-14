# What PickCheck does not do

Read this before you trust a number or a screen.

## It is a demo

- It is not connected to a real cabinet. No drawer opens. The drawer on the screen is a drawing.
- It is not connected to a hospital record system. It reads FHIR files, or a FHIR address you give it.
- No nurse or pharmacist has tried it. Nobody has measured whether it helps on a ward, or how much it slows people down.
- It is not a medical device and has not been reviewed by any regulator.

## The patients are made up

- The 8 patients in `data/fhir/` are synthetic. Their names, ages and orders were written for this demo.
- One of them mirrors the public facts of the 2017 Vanderbilt case: age 75, midazolam (Versed) ordered for anxiety before a scan. The 2 mg dose, the other orders, and the order being "not yet checked by a pharmacist" are our setup, not facts from the case.
- The intent numbers in `logs/intent.txt` come from these 8 patients. They show how the ranking behaves. They do not show how often it would be right in a hospital.

## Guessing the intended drug

- It only guesses a drug that is on the patient's orders. If the right drug has no order yet, it has nothing to suggest. It still stops a high-alert pick.
- When two of a patient's orders match the same letters, only one can be first. It picks the one still waiting for a pharmacist, then the closer match. That is a rule we chose, not a finding.
- "A pharmacist has checked this order" is not a standard FHIR field. We read it from our own extension. A real install would have to map it from the hospital's system. An order without the field counts as not checked.

## Names and brands

- **ISMP's name lists are not shipped.** ISMP allows copies of its lists only for internal use inside healthcare organizations. So the app and the cabinet audit use only FDA's look-alike list (22 pairs). ISMP's tall man list and its List of Confused Drug Names are not in the repo or the live app. The app loses some official tall man spellings and the look-alike pairs only ISMP lists (for example bupivacaine and ropivacaine), and the audit calls those pairs "new finds". The trained model and the locked test were made with ISMP's lists; their results stand, and rerunning them needs local copies (see `model/README.md`).

- Generic names, classes, strengths and packages come from one copy of the FDA NDC directory. Drugs that are not prescription drugs are left out, so over the counter drugs (plain acetaminophen tablets, docusate) cannot be matched or dose checked.
- Brand names come from the same file. It lists only what is sold now. For old brand names that people still say, such as Versed, we keep a short list (49 names) that we checked one by one against Drugs@FDA. It is not complete.
- RxNorm codes are read at the ingredient level only. A product-level code falls back to the order's text.
- How easy two names are to mix up comes from a model that another part of this project trains. Its limits are written in `docs/`.

## The hard stop

- The lists of reasons ("patient is intubated or being intubated now", and so on) are examples. Clinicians did not write or review them.
- The second person types initials. Nothing checks who they are. A real cabinet would use a badge or a fingerprint.
- A hard stop fires for every drug with a high-alert tag that has no active order. On a real ward that may be too many stops. We did not measure alert fatigue.
- The high-alert tags are our own, built on FDA drug classes, after the idea of ISMP's List of High-Alert Medications (2024). We cite ISMP's list but do not copy it. Groups on ISMP's list that depend on strength or bag size (strong salt water, strong dextrose, big bags of sterile water) are not tagged, because the FDA product file cannot tell them apart.

## The dose check

- It compares one dose with one product. It does not know the patient's weight, kidney function, age limits or the usual dose of a drug.
- It refuses when it cannot compare: a dose per kg, a drip rate, a product with more than one drug, a cream. About 1 in 5 product rows in the FDA data fall in that group (see `logs/dose.txt`).
- For drugs in units (insulin, heparin) it does not flag small volumes, because they are drawn up in unit syringes. A vial that holds many doses gets a caution, even where that is normal, as with insulin.
- Two liquids ten times apart in strength can both give a believable volume. The heparin test in `tests/dose.test.ts` shows this. The check catches that only when the vial size is known.

## The scan

- The package list covers prescription injectables, tablets and capsules (101,760 packages). Creams, inhalers, patches, liquids for the mouth and over the counter drugs are not in it. A scan of those says "not in our list".
- We tested decoding on barcodes we drew ourselves: clean, flat, black on white. We did not test a camera on a curved vial, glare, or a worn label.
- A US drug barcode holds the NDC. It does not always hold the lot and expiry. When they are missing, the expiry is not checked.
- The lot numbers and dates on the test sheet are made up. The NDCs are real.

## The log

- Entries are shaped like FHIR AuditEvent, but they live in the page's memory. Reload the page and they are gone. Nothing is sent anywhere.
