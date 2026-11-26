"""Second exploration round (pre-lock, development data only).

Pairwise loss with random negatives won round one (model/explore.py). This
round checks, with the same 5-fold cross-validation: regularisation, the
number of negatives, sign-constrained ("monotone") weights, whether the
noisier wrong-product pairs help as extra positives, and whether a small
gradient-boosted model clearly beats the linear model.
  python -m model.explore2
"""
from __future__ import annotations

import sys

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

from . import config, train
from .dataset import expert_pairs, faers_pairs, universe
from .explore import lin, prep, ranks
from .features import FEATURES, NAME_FEATURES


def line(tag, b, m):
    return (f"{tag:<66} hit@10 {100*np.mean(b<=10):5.1f} hit@5 {100*np.mean(b<=5):5.1f} hit@1 {100*np.mean(b<=1):5.1f} "
            f"mrp {100*m.mean():6.2f} mrr {np.mean(1/b):.3f}")


def main(which: str = "all"):
    uni = universe()
    expert = expert_pairs(); expert_ids = {p["id"] for p in expert}
    prim = faers_pairs("dev", "primary")
    sec = faers_pairs("dev", "secondary")
    cv_pairs = [p for p in prim if p["id"] not in expert_ids]
    rng = np.random.default_rng(config.SEED)
    fold = rng.integers(0, 5, size=len(cv_pairs))
    prepped = prep(cv_pairs, uni)
    cv_ids = {p["id"] for p in cv_pairs}
    sec_extra = [p for p in sec if p["id"] not in cv_ids and p["id"] not in expert_ids]

    def cv(n_rand, Creg, use_sec, kinds):
        train.N_NEAR, train.N_HARD, train.N_RANDOM = 0, 0, n_rand
        res = {}
        for f in range(5):
            tr = expert + [p for p, ff in zip(cv_pairs, fold) if ff != f] + (sec_extra if use_sec else [])
            X, y, g = train.build_training(tr, uni)
            te = [pp for pp, ff in zip(prepped, fold) if ff == f]
            for kind in kinds:
                for t, feats in (("full", FEATURES), ("name", NAME_FEATURES)):
                    if kind == "gbm":
                        cols = [FEATURES.index(x) for x in feats]
                        w = np.where(y == 1, (y == 0).sum() / max(1, (y == 1).sum()), 1.0)
                        gbm = HistGradientBoostingClassifier(max_iter=200, max_depth=3, learning_rate=0.05,
                                                             random_state=0).fit(X[:, cols], y, sample_weight=w)
                        score = lambda Z, gbm=gbm, cols=cols: gbm.decision_function(Z[:, cols].astype(np.float64))
                    else:
                        score = lin(train.fit_pairwise(X, y, g, feats, Creg, monotone=(kind == "pair-monotone")))
                    b, m = ranks(te, score)
                    res.setdefault((kind, t), ([], []))
                    res[(kind, t)][0].append(b); res[(kind, t)][1].append(m)
        for (kind, t), (bs, ms) in res.items():
            print(line(f"rand={n_rand} C={Creg} secondary={use_sec} {kind} {t}", np.concatenate(bs), np.concatenate(ms)), flush=True)

    print("== Selection round 2 (python -m model.explore2): 5-fold cross-validation, same folds as round 1 ==", flush=True)
    print("pair = pairwise logistic, free weights; pair-monotone = weights held to the expected sign; gbm = gradient boosting.", flush=True)
    cv(30, 1.0, False, ["pair", "pair-monotone", "gbm"])
    cv(30, 0.01, False, ["pair", "pair-monotone"])
    cv(60, 1.0, False, ["pair-monotone"])
    cv(30, 1.0, True, ["pair", "pair-monotone"])


if __name__ == "__main__":
    main()
