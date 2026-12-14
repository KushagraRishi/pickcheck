"""Parse the ISMP List of Confused Drug Names (PDF) into name pairs.

Source: ISMP List of Confused Drug Names, "Updated through June 2024"
(document MS6138), https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf

The PDF holds two-column tables: "Drug Name" and "Confused Drug Name". Each
row is one pair. The list prints most pairs twice (A, B and B, A); we keep
each unordered pair once.

Cleaning of a cell:
  - drop the "*" that marks newly added pairs and join wrapped lines;
  - drop text in round or square brackets ("Allegra (fexofenadine)" -> "allegra");
  - lower case (this removes the tall man capitals).
Pairs whose two cleaned names are equal are dropped (for example the two
Afrin products, which differ only by the text in brackets).

Output: data/confusion/ismp_confused_pairs.json (LOCAL ONLY, in .gitignore:
ISMP allows copies only for internal use inside healthcare organizations).
Usage:  python -m model.ismp [path/to/ISMP_ConfusedDrugNames.pdf]
        python -m model.ismp --fetch   downloads the PDF from ISMP's own URL
                                       into model/cache/ first
The result is checked against data/confusion/FROZEN.sha256 by the tests, so a
fetch that gives a different table (a newer edition of the PDF) is caught.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from . import config

URL = "https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf"
EDITION = "ISMP List of Confused Drug Names, updated through June 2024 (MS6138)"


def clean_cell(text: str) -> str:
    s = text.replace("*", " ")
    s = re.sub(r"-\n", "-", s).replace("\n", " ")
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def is_brand_cell(text: str) -> bool:
    """ISMP prints brand names with a leading capital; generics start lower case
    (tall man generics may start with capitals but are not capital-then-lower)."""
    t = text.replace("*", "").strip()
    return bool(re.match(r"^[A-Z][a-z]", t))


def rows_to_pairs(rows: list[tuple[str, str]]) -> list[dict]:
    pairs: dict[tuple[str, str], dict] = {}
    for left, right in rows:
        a, b = clean_cell(left), clean_cell(right)
        if not a or not b or a == b:
            continue
        k = tuple(sorted((a, b)))
        if k not in pairs:
            brand = {a: is_brand_cell(left), b: is_brand_cell(right)}
            pairs[k] = {"a": k[0], "b": k[1], "a_brand": brand[k[0]], "b_brand": brand[k[1]],
                        "new_2024": "*" in left or "*" in right}
    return [pairs[k] for k in sorted(pairs)]


def read_pdf_rows(pdf_path: Path) -> list[tuple[str, str]]:
    import pdfplumber  # build-time dependency only

    rows = []
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            for table in page.extract_tables():
                for row in table:
                    if len(row) != 2 or not row[0] or not row[1]:
                        continue
                    if row[0].strip() == "Drug Name":
                        continue
                    rows.append((row[0], row[1]))
    return rows


def fetch(dest: Path) -> Path:
    """Downloads the PDF from ISMP's own URL. Nothing of ISMP's is stored in git."""
    import urllib.request

    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(URL, headers={"User-Agent": "pickcheck-model-build"})
    with urllib.request.urlopen(req, timeout=60) as r:
        dest.write_bytes(r.read())
    return dest


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--fetch":
        src = fetch(config.ROOT / "model" / "cache" / "ISMP_ConfusedDrugNames.pdf")
    else:
        src = Path(sys.argv[1]) if len(sys.argv) > 1 else config.RESEARCH_DOWNLOADS / "pdfs" / "ISMP_ConfusedDrugNames.pdf"
    rows = read_pdf_rows(src)
    pairs = rows_to_pairs(rows)
    out = config.OUT / "ismp_confused_pairs.json"
    with open(out, "w") as f:
        f.write('{\n"source": ' + json.dumps({"title": EDITION, "url": URL, "table_rows": len(rows)})
                + ',\n"pairs": [\n' + ",\n".join(json.dumps(p) for p in pairs) + "\n]\n}\n")
    print(len(rows), "table rows ->", len(pairs), "unique pairs ->", out)
