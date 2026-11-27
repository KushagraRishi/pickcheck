"""Turns the VA National Formulary spreadsheet into a plain CSV.

Run once:  python3 -I data/formulary/parse_va.py
Needs openpyxl. Reads raw/VA_National_Formulary_OCT_2026.xlsx, sheet "Formulary",
header row "VA Class, Restriction, Generic, Dosage Form, Comments, U/E Formulary,
Clinical Guidance". Writes va-national-formulary-2026-10.csv with the columns
va_class, restriction, drug, dosage_form, urgent_emergent. Nothing else is changed.
"""
import csv
import os
import warnings

import openpyxl

warnings.filterwarnings("ignore")
here = os.path.dirname(os.path.abspath(__file__))
wb = openpyxl.load_workbook(os.path.join(here, "raw", "VA_National_Formulary_OCT_2026.xlsx"), read_only=True)
rows = list(wb["Formulary"].iter_rows(values_only=True))
head = next(i for i, r in enumerate(rows) if r[0] == "VA Class")
out = []
for r in rows[head + 1 :]:
    if not r[2]:
        continue
    cell = lambda v: "" if v is None else " ".join(str(v).split())
    out.append([cell(r[0]), cell(r[1]), cell(r[2]), cell(r[3]), cell(r[5])])
with open(os.path.join(here, "va-national-formulary-2026-10.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["va_class", "restriction", "drug", "dosage_form", "urgent_emergent"])
    w.writerows(out)
print(len(out), "rows")
