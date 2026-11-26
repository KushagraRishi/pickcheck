"""The pair-extraction rule: FAERS report -> one name pair (or nothing).

This file IS the rule that docs/PREREG.md describes. It was written and
frozen using only reports received up to 2024-12-31.

Rule, in order:
 1. Look only at the drugs the reporter marked as suspect or interacting
    (drugcharacterization 1 or 3). Concomitant drugs (2) are ignored.
 2. For each such drug find its active ingredient:
      a. `activesubstance.activesubstancename`, split on "\\", salts removed,
         parts sorted and joined with " and "; else
      b. the first `openfda.generic_name`, normalised the same way; else
      c. the cleaned reported name itself.
 3. For each such drug find the NAME that was reported:
      - clean `medicinalproduct` (lower case, brackets dropped, cut at the
        first token with a digit or a package word such as "tablets");
      - if its first word is the first word of one of the ingredient parts,
        the reporter wrote the generic name: use the ingredient string;
      - otherwise it is a brand name: use the cleaned text, salt words removed.
    Drugs whose name has fewer than 3 letters, or is a placeholder such as
    "unknown", are dropped.
 4. Group the drugs by ingredient.
      - Exactly two different ingredients  -> a pair of class "distinct".
        The name for each ingredient is the most often reported name for it
        in this report (first listed wins a tie).
      - Exactly one ingredient but exactly two different reported names
        -> a pair of class "same_ingredient" (for example two brands of the
        same drug). Kept in the table, left out of every headline number.
      - Anything else -> no pair.
 5. A pair whose two names have the same letters is dropped.
Pairs are unordered. The same pair from several reports is counted once; we
keep the number of reports and the first and last receive dates.
"""
from __future__ import annotations

import json
from collections import Counter, OrderedDict

from . import config
from .names import NOT_A_NAME, clean_reported_name, key, normalize_name, normalize_substance

SUSPECT_CODES = {"1", "3"}


def ingredient_of(drug: dict) -> str | None:
    sub = (drug.get("activesubstance") or {}).get("activesubstancename")
    if sub:
        parts = sorted(set(p for p in (normalize_substance(x) for x in sub.split("\\")) if p))
        if parts:
            return " and ".join(parts)
    generic = (drug.get("openfda") or {}).get("generic_name")
    if generic:
        g = normalize_name(generic[0].replace(",", " and "))
        if g:
            return g
    return None


def reported_name(drug: dict, ingredient: str | None) -> str:
    cleaned = clean_reported_name(drug.get("medicinalproduct") or "")
    if not cleaned:
        return ""
    if ingredient:
        first = cleaned.split()[0]
        if any(part.split()[0] == first for part in ingredient.split(" and ")):
            return ingredient
    return normalize_substance(cleaned)


def extract_pair(report: dict) -> dict | None:
    drugs = (report.get("patient") or {}).get("drug") or []
    groups: "OrderedDict[str, list[str]]" = OrderedDict()
    for d in drugs:
        if d.get("drugcharacterization") not in SUSPECT_CODES:
            continue
        ing = ingredient_of(d)
        name = reported_name(d, ing)
        k = key(name)
        if len(k) < 3 or k in NOT_A_NAME:
            continue
        ing = ing or name
        if key(ing) in NOT_A_NAME:
            continue
        groups.setdefault(ing, []).append(name)

    def top_name(names: list[str]) -> str:
        counts = Counter(names)
        best = max(counts.values())
        for n in names:
            if counts[n] == best:
                return n
        return names[0]

    if len(groups) == 2:
        (ing_a, names_a), (ing_b, names_b) = groups.items()
        a, b = top_name(names_a), top_name(names_b)
        cls = "distinct"
    elif len(groups) == 1:
        (ing, names), = groups.items()
        distinct = list(OrderedDict((key(n), n) for n in names).values())
        if len(distinct) != 2:
            return None
        a, b = distinct
        ing_a = ing_b = ing
        cls = "same_ingredient"
    else:
        return None
    if key(a) == key(b):
        return None
    if a > b:
        a, b, ing_a, ing_b = b, a, ing_b, ing_a
    return {"a": a, "b": b, "ing_a": ing_a, "ing_b": ing_b, "class": cls}


def pair_id(a: str, b: str) -> str:
    ka, kb = sorted((key(a), key(b)))
    return ka + "|" + kb


def build_table(reports: list[dict]) -> dict:
    """Unique pairs with report counts and dates, plus counts of what was dropped."""
    table: dict[str, dict] = {}
    n_pair = 0
    for rep in reports:
        p = extract_pair(rep)
        if p is None:
            continue
        n_pair += 1
        pid = pair_id(p["a"], p["b"])
        date = rep.get("receivedate", "")
        row = table.get(pid)
        if row is None:
            row = dict(p, id=pid, reports=0, first_received=date, last_received=date, terms=[])
            table[pid] = row
        row["reports"] += 1
        row["first_received"] = min(row["first_received"], date)
        row["last_received"] = max(row["last_received"], date)
        for t in rep.get("_terms", []):
            if t not in row["terms"]:
                row["terms"].append(t)
    rows = sorted(table.values(), key=lambda r: (r["first_received"], r["id"]))
    return {
        "counts": {
            "reports": len(reports),
            "reports_giving_a_pair": n_pair,
            "unique_pairs": len(rows),
            "unique_distinct": sum(r["class"] == "distinct" for r in rows),
            "unique_same_ingredient": sum(r["class"] == "same_ingredient" for r in rows),
        },
        "pairs": rows,
    }


def write_table(path, meta: dict, table: dict) -> None:
    with open(path, "w") as f:
        f.write('{\n"meta": ' + json.dumps(meta) + ',\n"counts": ' + json.dumps(table["counts"])
                + ',\n"pairs": [\n' + ",\n".join(json.dumps(r) for r in table["pairs"]) + "\n]\n}\n")


def main(period: str) -> None:
    from . import faers_pull

    for label, terms in (("primary", config.PRIMARY_TERMS), ("secondary", config.SECONDARY_TERMS)):
        reports = faers_pull.load_reports(period, terms)
        if period == "dev":
            assert all(r.get("receivedate", "0") <= config.DEV_END for r in reports)
        else:
            assert all(r.get("receivedate", "9") >= config.TEST_START for r in reports)
        table = build_table(reports)
        dates = [r.get("receivedate", "") for r in reports]
        meta = {
            "source": "FDA FAERS through openFDA drug/event API, https://api.fda.gov/drug/event.json",
            "period": period, "terms": terms,
            "received_from": min(dates) if dates else None, "received_to": max(dates) if dates else None,
            "rule": "model/pairs.py",
        }
        out = config.OUT / f"faers_pairs_{period}_{label}.json"
        write_table(out, meta, table)
        print(period, label, table["counts"], "->", out.name)


if __name__ == "__main__":
    import sys
    main(sys.argv[1] if len(sys.argv) > 1 else "dev")
