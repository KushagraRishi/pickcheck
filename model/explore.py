"""Exploration harness used before the lock (development data only).

Not part of the frozen pipeline. Kept so the selection log can be reproduced:
  python -m model.explore
It compares negative-sampling mixes, loss types and feature sets with
(a) 5-fold cross-validation over pre-2025 FAERS name-confusion pairs that are
on no expert list and (b) the 2023 to 2024 time split.
"""
from __future__ import annotations

import sys
import time

import numpy as np
from sklearn.linear_model import LogisticRegression

from . import config, train
from .dataset import expert_pairs, faers_pairs, universe
from .features import FEATURES, NAME_FEATURES, pair_features
from .names import key
from .rank import N_NAME, candidate_mask, feature_matrix, warm_cache

F = len(FEATURES)
C = {f: i for i, f in enumerate(FEATURES)}


def prep(pairs, uni):
    """(others, target, attrs_on) per pair and direction, float32."""
    warm_cache([(p["a"], p.get("ing_a")) for p in pairs] + [(p["b"], p.get("ing_b")) for p in pairs])
    out = []
    for p in pairs:
        ra, rb = uni.rep_for(p["a"], p.get("ing_a")), uni.rep_for(p["b"], p.get("ing_b"))
        on = ra.known and rb.known
        both = []
        for q, t in ((ra, rb), (rb, ra)):
            X = feature_matrix(q, uni)
            mask = candidate_mask(q, uni)
            j = uni.by_key.get(t.key)
            if j is not None:
                target = X[j].copy(); mask[j] = False
            else:
                target = np.array(pair_features(q, t))
            others = X[mask].astype(np.float32)
            target = target.astype(np.float32)
            if not on:
                others[:, N_NAME:] = 0; target[N_NAME:] = 0
            both.append((others, target))
        out.append((both, on))
    return out


def ranks(prepped, score):
    """score: function (n, F) array -> (n,) scores. Returns best rank and mrp per pair."""
    best, mrp = [], []
    for both, _ in prepped:
        rs, ps = [], []
        for others, target in both:
            so = score(others); st = score(target[None, :])[0]
            r = 1 + np.sum(so > st) + 0.5 * np.sum(so == st)
            rs.append(r); ps.append(1 - (r - 1) / len(so))
        best.append(min(rs)); mrp.append(np.mean(ps))
    return np.array(best), np.array(mrp)


def lin(part):
    cols = [C[f] for f in part["features"]]
    mean, scale, coef = np.array(part["mean"]), np.array(part["scale"]), np.array(part["coef"])
    return lambda X: ((X[:, cols] - mean) / scale) @ coef


def base(name):
    if name == "kd_combined":
        return lambda X: (X[:, C["prefix"]] + X[:, C["edit_sim"]] + X[:, C["bisim"]] + X[:, C["aline"]]) / 4
    if name == "poca_style":
        return lambda X: 0.25 * (X[:, C["bisim"]] + X[:, C["trisim"]]) + 0.5 * X[:, C["aline"]]
    return lambda X: X[:, C[name]]


def show(tag, prepped, score):
    b, m = ranks(prepped, score)
    return f"{tag:<34} hit@10 {100*np.mean(b<=10):5.1f}  hit@5 {100*np.mean(b<=5):5.1f}  hit@1 {100*np.mean(b<=1):5.1f}  mrp {100*m.mean():6.2f}  mrr {np.mean(1/b):.3f}"


fit_pairwise = train.fit_pairwise


def main():
    uni = universe()
    expert = expert_pairs(); expert_ids = {p["id"] for p in expert}
    prim = faers_pairs("dev", "primary")
    cv_pairs = [p for p in prim if p["id"] not in expert_ids]
    rng = np.random.default_rng(config.SEED)
    fold = rng.integers(0, 5, size=len(cv_pairs))
    print("cv pairs", len(cv_pairs), "expert", len(expert), flush=True)
    prepped = prep(cv_pairs, uni)
    print("prepped", flush=True)
    lines = []
    for name in ("edit_sim", "bisim", "poca_style", "kd_combined"):
        lines.append(show("baseline " + name, prepped, base(name)))
        lines.append(show("  attrs-on subset", [p for p in prepped if p[1]], base(name)))
    print("\n".join(lines), flush=True)

    configs = []
    for mix in ((8, 6, 6), (4, 4, 20), (0, 5, 25), (2, 4, 40), (0, 0, 30)):
        for loss in ("point", "pair"):
            configs.append((mix, loss, 1.0))
    for mix, loss, Creg in configs:
        train.N_NEAR, train.N_HARD, train.N_RANDOM = mix
        bests = {k: [] for k in ("full", "name")}; mrps = {k: [] for k in ("full", "name")}; idxs = []
        for f in range(5):
            tr = expert + [p for p, ff in zip(cv_pairs, fold) if ff != f]
            X, y, g = train.build_training(tr, uni)
            te = [pp for pp, ff in zip(prepped, fold) if ff == f]
            for tag, feats in (("full", FEATURES), ("name", NAME_FEATURES)):
                part = train.fit_logistic(X, y, feats, Creg) if loss == "point" else fit_pairwise(X, y, g, feats, Creg)
                b, m = ranks(te, lin(part))
                bests[tag].append(b); mrps[tag].append(m)
        for tag in ("full", "name"):
            b = np.concatenate(bests[tag]); m = np.concatenate(mrps[tag])
            line = f"mix(near,hard,rand)={mix} loss={loss:<5} {tag:<4} hit@10 {100*np.mean(b<=10):5.1f} hit@5 {100*np.mean(b<=5):5.1f} hit@1 {100*np.mean(b<=1):5.1f} mrp {100*m.mean():6.2f} mrr {np.mean(1/b):.3f}"
            print(line, flush=True); lines.append(line)
    return lines


if __name__ == "__main__":
    main()
