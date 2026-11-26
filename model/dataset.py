"""Loads the universe and the positive pair lists into one common shape."""
from __future__ import annotations

import json
from functools import lru_cache

from . import config
from .features import Rep
from .names import key
from .pairs import pair_id


class Universe:
    """The candidate names (FDA NDC directory) with their product attributes."""

    def __init__(self, data: dict | None = None):
        data = data or json.loads((config.OUT / "universe.json").read_text())
        self.rows = data["names"]
        self.reps = [Rep(r["name"], r) for r in self.rows]
        self.by_key = {rep.key: i for i, rep in enumerate(self.reps)}
        self.generics = [tuple(r["generics"]) for r in self.rows]

    def __len__(self) -> int:
        return len(self.reps)

    def rep_for(self, name: str, ingredient: str | None = None) -> Rep:
        """The Rep of any name.

        In the universe: its own row. Not in the universe but its ingredient
        is: a Rep with the ingredient's attributes (a brand we do not list
        still comes in the same strengths and forms as its generic).
        Otherwise: a Rep with no attributes.
        """
        i = self.by_key.get(key(name))
        if i is not None:
            return self.reps[i]
        if ingredient:
            j = self.by_key.get(key(ingredient))
            if j is not None:
                row = dict(self.rows[j])
                row["generics"] = [self.rows[j]["name"]] if self.rows[j]["kind"] == "generic" else self.rows[j]["generics"]
                return Rep(name, row)
        return Rep(name, None)


@lru_cache(maxsize=1)
def universe() -> Universe:
    return Universe()


def expert_pairs() -> list[dict]:
    """FDA and ISMP tall man pairs plus the ISMP List of Confused Drug Names."""
    out: dict[str, dict] = {}
    tall = json.loads((config.ROOT / "data" / "lookalike-pairs.json").read_text())
    for p in tall["pairs"]:
        pid = pair_id(p["a"], p["b"])
        if key(p["a"]) != key(p["b"]):
            out[pid] = {"id": pid, "a": p["a"], "b": p["b"], "ing_a": None, "ing_b": None,
                        "source": "tallman", "first_received": ""}
    ismp = json.loads((config.OUT / "ismp_confused_pairs.json").read_text())
    for p in ismp["pairs"]:
        pid = pair_id(p["a"], p["b"])
        if len(key(p["a"])) < 3 or len(key(p["b"])) < 3 or key(p["a"]) == key(p["b"]):
            continue
        if pid in out:
            out[pid]["source"] = "tallman+ismp"
        else:
            out[pid] = {"id": pid, "a": p["a"], "b": p["b"], "ing_a": None, "ing_b": None,
                        "source": "ismp", "first_received": ""}
    return list(out.values())


def faers_pairs(period: str, label: str = "primary", cls: str = "distinct") -> list[dict]:
    d = json.loads((config.OUT / f"faers_pairs_{period}_{label}.json").read_text())
    return [dict(p, source=f"faers_{label}") for p in d["pairs"] if p["class"] == cls]
