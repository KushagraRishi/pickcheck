"""Build the name universe from the FDA NDC directory (product.txt).

Output: data/confusion/universe.json

One row per distinct name. A name is either
  - a generic name: the active ingredients of a product, salts removed, sorted
    and joined with " and " (same convention as scripts/build-data.mjs), or
  - a brand name: the PROPRIETARYNAME of a product, when it is not just the
    generic name again.

Kept products: PRODUCTTYPENAME = HUMAN PRESCRIPTION DRUG, not unapproved
homeopathic, not medical gas, at most 3 active ingredients.

Each name carries the product attributes of every product sold under it:
strengths, dosage forms, routes, FDA Established Pharmacologic Classes (EPC)
and whether any product is injectable.

Usage:  python -m model.universe [path/to/product.txt]
"""
from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

from . import config
from .names import key, normalize_substance

KEEP_TYPE = "HUMAN PRESCRIPTION DRUG"
SKIP_CATEGORY = {"UNAPPROVED HOMEOPATHIC", "UNAPPROVED MEDICAL GAS"}
MAX_INGREDIENTS = 3
NDC_URL = "https://www.accessdata.fda.gov/cder/ndctext.zip"

PARENTERAL_ROUTES = {
    "intravenous", "intramuscular", "subcutaneous", "intrathecal", "epidural", "intradermal",
    "intra-arterial", "intra-articular", "intracaudal", "intravitreal", "perineural", "infiltration",
    "intraperitoneal", "intravascular", "parenteral", "intracardiac", "intralesional", "intraosseous",
    "intracavernous", "intraventricular", "intrapleural", "intraspinal", "subarachnoid", "intrabursal",
    "intrasynovial", "intraocular", "intracameral", "retrobulbar", "soft tissue", "submucosal",
}


def form_group(dosage_form: str) -> str:
    """'INJECTION, POWDER, LYOPHILIZED, FOR SOLUTION' -> 'injection'."""
    g = dosage_form.split(",")[0].strip().lower()
    if g == "injectable":
        g = "injection"
    return g


def fmt_number(text: str) -> str:
    """'.05' -> '0.05', '10.0' -> '10', '5000000' -> '5000000'."""
    t = text.strip()
    try:
        v = float(t)
    except ValueError:
        return t.lower()
    if v == int(v):
        return str(int(v))
    return repr(round(v, 6)).rstrip("0").rstrip(".")


def fmt_unit(text: str) -> str:
    """'mg/1' -> 'mg', 'mg/mL' -> 'mg/ml', '[iU]/mL' -> 'iu/ml'."""
    u = text.strip().lower().replace("[", "").replace("]", "")
    u = re.sub(r"/1$", "", u)
    return u


def strengths(numerator: str, unit: str) -> list[str]:
    """One token per ingredient: ('2; .5', 'mg/1; mg/1') -> ['2 mg', '0.5 mg']."""
    nums = [n for n in (x.strip() for x in numerator.split(";")) if n]
    units = [x.strip() for x in unit.split(";")]
    out = []
    for i, n in enumerate(nums):
        u = fmt_unit(units[i]) if i < len(units) else ""
        out.append((fmt_number(n) + " " + u).strip())
    return out


def clean_brand(text: str) -> str:
    s = text.lower()
    s = re.sub(r"[^a-z0-9\- ]", " ", s)
    return " ".join(s.split())


def epc_classes(pharm_classes: str) -> list[str]:
    out = []
    for pc in re.split(r",\s*(?=[^\]]*(?:\[|$))", pharm_classes):
        m = re.match(r"^(.*)\s\[EPC\]$", pc.strip())
        if m:
            out.append(m.group(1).strip())
    return out


def build(product_txt: Path) -> dict:
    names: dict[str, dict] = {}

    def entry(name: str, kind: str) -> dict:
        d = names.get(name)
        if d is None:
            d = {"name": name, "kind": kind, "generics": set(), "strengths": set(),
                 "forms": set(), "routes": set(), "epc": set(), "inj": False, "n": 0}
            names[name] = d
        return d

    products = 0
    with open(product_txt, encoding="latin-1") as f:
        for row in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
            if row["PRODUCTTYPENAME"] != KEEP_TYPE or row["MARKETINGCATEGORYNAME"] in SKIP_CATEGORY:
                continue
            if row["SUBSTANCENAME"]:
                raw = re.split(r";\s*", row["SUBSTANCENAME"])
            else:
                raw = re.split(r";\s*|,\s*|\s+and\s+", row["NONPROPRIETARYNAME"], flags=re.I)
            parts = sorted(set(p for p in (normalize_substance(x.strip().lower()) for x in raw) if p))
            if not parts or len(parts) > MAX_INGREDIENTS:
                continue
            products += 1
            generic = " and ".join(parts)
            attrs = {
                "strengths": strengths(row["ACTIVE_NUMERATOR_STRENGTH"], row["ACTIVE_INGRED_UNIT"]),
                "forms": [form_group(row["DOSAGEFORMNAME"])] if row["DOSAGEFORMNAME"] else [],
                "routes": [r.strip().lower() for r in row["ROUTENAME"].split(";") if r.strip()],
                "epc": epc_classes(row["PHARM_CLASSES"]),
            }
            inj = (bool(attrs["forms"]) and attrs["forms"][0] == "injection") or any(
                r in PARENTERAL_ROUTES for r in attrs["routes"])
            targets = [entry(generic, "generic")]
            brand = clean_brand(row["PROPRIETARYNAME"])
            # A brand is a proprietary name that does not start with an ingredient word.
            first_words = {p.split()[0] for p in parts} | {
                w for w in re.split(r"[^a-z]+", row["NONPROPRIETARYNAME"].lower()) if w}
            if brand and brand.split()[0] not in first_words and key(brand) and len(key(brand)) >= 3:
                if brand not in names or names[brand]["kind"] == "brand":
                    b = entry(brand, "brand")
                    b["generics"].add(generic)
                    targets.append(b)
            for t in targets:
                t["n"] += 1
                t["inj"] = t["inj"] or inj
                for k in ("strengths", "forms", "routes", "epc"):
                    t[k].update(attrs[k])

    # A brand whose letters equal a generic's letters is that generic, not a new name.
    generic_keys = {key(n) for n, d in names.items() if d["kind"] == "generic"}
    rows = []
    seen_keys = set()
    for name in sorted(names, key=lambda n: (names[n]["kind"] != "generic", n)):
        d = names[name]
        k = key(name)
        if len(k) < 3 or k in seen_keys or (d["kind"] == "brand" and k in generic_keys):
            continue
        seen_keys.add(k)
        rows.append({
            "name": name, "kind": d["kind"],
            "generics": sorted(d["generics"]) if d["kind"] == "brand" else [name],
            "strengths": sorted(d["strengths"]), "forms": sorted(d["forms"]),
            "routes": sorted(d["routes"]), "epc": sorted(d["epc"]),
            "inj": d["inj"], "products": d["n"],
        })
    rows.sort(key=lambda r: r["name"])
    return {
        "source": {
            "name": "FDA National Drug Code Directory, product file",
            "url": NDC_URL,
            "filter": "PRODUCTTYPENAME = HUMAN PRESCRIPTION DRUG; not unapproved homeopathic or "
                      "medical gas; at most 3 active ingredients",
            "products": products,
        },
        "counts": {"names": len(rows),
                   "generic": sum(r["kind"] == "generic" for r in rows),
                   "brand": sum(r["kind"] == "brand" for r in rows)},
        "names": rows,
    }


def load() -> dict:
    return json.loads((config.OUT / "universe.json").read_text())


if __name__ == "__main__":
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else config.RESEARCH_DOWNLOADS / "ndc" / "product.txt"
    u = build(src)
    config.OUT.mkdir(parents=True, exist_ok=True)
    out = config.OUT / "universe.json"
    with open(out, "w") as f:
        f.write('{\n"source": ' + json.dumps(u["source"]) + ',\n"counts": ' + json.dumps(u["counts"]) + ',\n"names": [\n')
        f.write(",\n".join(json.dumps(r, separators=(",", ":")) for r in u["names"]))
        f.write("\n]\n}\n")
    print(u["counts"], "->", out, f"{out.stat().st_size/1e6:.2f} MB")
