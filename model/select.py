"""Time-split comparison of alternatives (pre-lock, development data only).

Train on expert lists + FAERS pairs first received up to 2022-12-31.
Validate on unseen FAERS pairs first received 2023-01-01 to 2024-12-31.
Nothing from 2025 or later is touched.

  python -m model.select     prints the table (it is pasted into logs/confusion-prereg-selection.txt)
"""
from __future__ import annotations

import numpy as np

from . import train
from .dataset import universe
from .evaluate import evaluate, per_pair_metrics
from .features import FEATURES, NAME_FEATURES


def run_select() -> None:
    uni = universe()
    cutoff = "20221231"
    print("== Selection round 3 (python -m model.select): time split ==")
    print("Train: expert lists + FAERS pairs first received up to 2022-12-31. Validate: unseen pairs first received 2023-2024.")
    print("V1 = name-confusion pairs, V2 = wrong-product pairs. hit@10 / mean rank percentile.")
    all_ids = {p["id"] for p in train.training_positives(cutoff, True)}
    vsets = train.validation_sets(all_ids)
    settings = [
        ("FROZEN CHOICE: pairwise, weights held to sign, 30 random negatives, C=1, name-confusion positives only", (0, 0, 30), "mono", 1.0, False),
        ("pairwise, free weights, 30 random negatives, C=1, name-confusion positives only", (0, 0, 30), "pair", 1.0, False),
        ("pairwise, weights held to sign, 30 random negatives, C=1, + wrong-product positives", (0, 0, 30), "mono", 1.0, True),
        ("pointwise logistic, 30 random negatives, C=1, name-confusion positives only", (0, 0, 30), "point", 1.0, False),
        ("pointwise logistic, mix (8 near, 6 hard, 6 random), C=1, name-confusion positives only", (8, 6, 6), "point", 1.0, False),
    ]
    for label, mix, loss, C, use_sec in settings:
        train.N_NEAR, train.N_HARD, train.N_RANDOM = mix
        pos = train.training_positives(cutoff, use_sec)
        X, y, g = train.build_training(pos, uni)
        if loss in ("pair", "mono"):
            model = {"full": train.fit_pairwise(X, y, g, FEATURES, C, monotone=(loss == "mono")),
                     "name_only": train.fit_pairwise(X, y, g, NAME_FEATURES, C, monotone=(loss == "mono"))}
        else:
            model = {"full": train.fit_logistic(X, y, FEATURES, C), "name_only": train.fit_logistic(X, y, NAME_FEATURES, C)}
        print(f"{label}  (positives={len(pos)}, rows={len(y)})")
        for title, pairs in vsets.items():
            m = per_pair_metrics(evaluate(pairs, model, uni))
            cells = "  ".join(f"{s} {100*m[s]['hit@10'].mean():4.1f}/{100*m[s]['mrp'].mean():5.2f}"
                              for s in ("model", "model_name_only", "kd_combined", "poca_style", "bisim", "edit"))
            print(f"    {title.split()[0]} n={len(pairs)}: {cells}", flush=True)
    train.N_NEAR, train.N_HARD, train.N_RANDOM = 0, 0, 30


if __name__ == "__main__":
    run_select()
