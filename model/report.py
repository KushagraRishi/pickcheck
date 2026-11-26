"""Descriptive extras for docs/CONFUSION-RESULTS.md.

  python -m model.report vecuronium   where vecuronium ranks for "versed" and "midazolam", and the
                                      riskiest neighbours of each neuromuscular blocker
                                      (uses no FAERS data at all; writes logs/confusion-vecuronium.txt)
  python -m model.report examples     pairs the model caught and missed in the locked test
                                      (reads data/confusion/test_2025_results.json; writes logs/confusion-examples.txt)
"""
from __future__ import annotations

import json
import sys

import numpy as np

from . import config
from .dataset import universe
from .evaluate import all_scores, load_model
from .features import pair_features
from .rank import N_NAME, candidate_mask, feature_matrix, midrank
from .score import contributions


def rank_of(query: str, target: str, model: dict, attrs_from: str | None = None) -> dict:
    """Rank of `target` among all candidates for `query`, under the model and the baselines."""
    uni = universe()
    q = uni.rep_for(query, attrs_from)
    t = uni.rep_for(target)
    X = np.array([pair_features(q, c) for c in uni.reps])
    mask = candidate_mask(q, uni)
    j = uni.by_key[t.key]
    target_row = X[j:j + 1].copy()
    mask[j] = False
    others = X[mask]
    if not (q.known and t.known):
        others = others.copy()
        others[:, N_NAME:] = 0
        target_row[:, N_NAME:] = 0
    so, st = all_scores(others, model), all_scores(target_row, model)
    return {name: midrank(so[name], float(st[name][0])) for name in so} | {"candidates": int(others.shape[0] + 1)}


def top_neighbors(query: str, model: dict, k: int = 10, attrs_from: str | None = None) -> list[tuple[str, float]]:
    uni = universe()
    q = uni.rep_for(query, attrs_from)
    X = np.array([pair_features(q, c) for c in uni.reps])
    if not q.known:
        X[:, N_NAME:] = 0
    mask = candidate_mask(q, uni)
    z = all_scores(X, model)["model"]
    order = [i for i in np.argsort(-z, kind="stable") if mask[i]][:k]
    return [(uni.reps[i].name, float(1 / (1 + np.exp(-z[i])))) for i in order]


def vecuronium() -> str:
    model = load_model()
    uni = universe()
    lines = ["Vecuronium and Versed: what the model says (no FAERS data is used for this page)",
             f"model trained {model['trained_utc']}; universe {len(uni)} names", ""]
    cases = [("versed", "vecuronium", None, 'query "versed" (a brand that is no longer in the NDC file, so no product attributes)'),
             ("versed", "vecuronium", "midazolam", 'query "versed", given the product attributes of midazolam'),
             ("midazolam", "vecuronium", None, 'query "midazolam"'),
             ("vecuronium", "midazolam", None, 'query "vecuronium", looking for midazolam')]
    for q, t, attrs, label in cases:
        r = rank_of(q, t, model, attrs)
        lines.append(f"{label}: {t} is at rank {r['model']:.0f} of {r['candidates']} by the model; "
                     f"rank {r['kd_combined']:.0f} by the published COMBINED measure, {r['poca_style']:.0f} by the "
                     f"spelling+sound mean, {r['edit']:.0f} by edit distance")
    lines.append("")
    for q, attrs in (("versed", None), ("versed", "midazolam"), ("midazolam", None)):
        tag = f'top 10 neighbours of "{q}"' + (f" (with the attributes of {attrs})" if attrs else "")
        lines.append(tag + ": " + ", ".join(f"{n} ({s:.2f})" for n, s in top_neighbors(q, model, 10, attrs)))
    lines.append("")
    lines.append("Riskiest neighbours of each neuromuscular blocker (FDA class 'Nondepolarizing Neuromuscular Blocker' "
                 "or 'Depolarizing Neuromuscular Blocker'), other blockers left out:")
    blockers = [r["name"] for r in uni.rows if r["kind"] == "generic" and " and " not in r["name"]
                and any(c.endswith("polarizing Neuromuscular Blocker") for c in r["epc"])]
    blocker_generics = set(blockers)
    for b in sorted(blockers):
        nb = [(n, s) for n, s in top_neighbors(b, model, 40)
              if not (set(uni.rows[uni.by_key[uni.rep_for(n).key]]["generics"]) & blocker_generics)][:5]
        lines.append(f"  {b}: " + ", ".join(f"{n} ({s:.2f})" for n, s in nb))
    text = "\n".join(lines) + "\n"
    (config.LOGS / "confusion-vecuronium.txt").write_text(text)
    return text


def examples() -> str:
    model = load_model()
    uni = universe()
    d = json.loads((config.OUT / "test_2025_results.json").read_text())
    rows = d["rows"]["T1"]
    best = lambda r, s: min(r[f"{s}_rank_ab"], r[f"{s}_rank_ba"])
    lines = ["Locked test, set T1 (unseen name-confusion pairs received 2025+): examples",
             "rank = better of the two directions; candidates = about " + str(len(uni)), ""]
    caught = sorted([r for r in rows if best(r, "model") <= 10], key=lambda r: (best(r, "model"), r["id"]))
    missed = sorted([r for r in rows if best(r, "model") > 10], key=lambda r: (-best(r, "model"), r["id"]))

    def fmt(r):
        ra, rb = uni.rep_for(r["a"]), uni.rep_for(r["b"])
        top = sorted(contributions(ra, rb, model, r["attrs_on"]).items(), key=lambda t: -t[1])[:3]
        why = ", ".join(f"{f} {c:+.2f}" for f, c in top)
        return (f"  {r['a']} / {r['b']}: model rank {best(r, 'model'):.0f}, COMBINED rank {best(r, 'kd_combined'):.0f}, "
                f"spelling+sound rank {best(r, 'poca_style'):.0f}, edit rank {best(r, 'edit'):.0f}; top parts: {why}")

    lines.append(f"CAUGHT (model rank 10 or better): {len(caught)} of {len(rows)}. First 10 by rank:")
    lines += [fmt(r) for r in caught[:10]]
    only_model = [r for r in caught if best(r, "kd_combined") > 10 and best(r, "poca_style") > 10]
    lines.append("")
    lines.append(f"Caught by the model but by neither published-measure baseline: {len(only_model)}")
    lines += [fmt(r) for r in only_model[:10]]
    only_base = [r for r in rows if best(r, "model") > 10 and (best(r, "kd_combined") <= 10 or best(r, "poca_style") <= 10)]
    lines.append("")
    lines.append(f"Caught by a baseline but not by the model: {len(only_base)}")
    lines += [fmt(r) for r in only_base[:10]]
    lines.append("")
    lines.append(f"MISSED (model rank worse than 10): {len(missed)} of {len(rows)}. The 10 worst:")
    lines += [fmt(r) for r in missed[:10]]
    text = "\n".join(lines) + "\n"
    (config.LOGS / "confusion-examples.txt").write_text(text)
    return text


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "vecuronium"
    print(vecuronium() if which == "vecuronium" else examples())
