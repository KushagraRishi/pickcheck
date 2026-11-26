"""Builds the training set, fits the model and writes data/confusion/model.json.

Positives
  - expert: FDA and ISMP tall man pairs, ISMP List of Confused Drug Names
  - real world: FAERS name-confusion pairs received up to 2024-12-31 (model/pairs.py)
Negatives, per positive pair and per name in it (see `sample_negatives`):
  - RANDOM: universe names drawn at random (the final setting uses only these)
  - NEAR and HARD: names that look like the query. They were tried and made
    the model worse (see logs/confusion-prereg-dev.txt), so their counts are 0.
  Names that are a known partner, the name itself, and other names of the
  same drug are never used as negatives.
If either name of a positive pair has no product attributes, the attribute
features are set to zero for that pair and for its negatives, so that
"attributes missing" cannot become a signal.

Model: a linear model on standardised features, fitted with a pairwise
logistic loss: for every positive pair and each of its negatives, the model
learns that the positive should score higher (logistic regression on the
difference of the two feature vectors, no intercept). That is the ranking
task the model is tested on. A one-variable logistic fit (Platt scaling) then
maps the linear score to a 0 to 1 score. It does not change any ranking.
Two fits are stored: `full` (name + attribute features) and `name_only`.

Usage:
  python -m model.train final    fit on everything up to 2024-12-31, write model.json
  python -m model.train dev      time-split check, writes logs/confusion-prereg-dev.txt
  python -m model.train select   time-split table of alternatives
"""
from __future__ import annotations

import json
import os
import pickle
import sys
import time
from collections import defaultdict
from multiprocessing import Pool

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit
from sklearn.linear_model import LogisticRegression

from . import config
from .dataset import Universe, expert_pairs, faers_pairs, universe
from .features import ATTR_FEATURES, FEATURES, NAME_FEATURES, nsim, pair_features
from .names import key
from .rank import candidate_mask

N_NEAR, N_HARD, N_RANDOM = 0, 0, 30
NEAR_POOL = 40
NEAR_CACHE = config.CACHE / "near.pkl"


def _near_one(k: str) -> tuple[str, list[int]]:
    uni = universe()
    sims = [nsim(k, c.key, 2) for c in uni.reps]
    order = sorted(range(len(sims)), key=lambda i: (-sims[i], i))
    return k, order[:NEAR_POOL + 10]


def near_lists(keys: list[str]) -> dict[str, list[int]]:
    """For each name key: indices of the universe names with the highest BI-SIM."""
    cache = {}
    if NEAR_CACHE.exists():
        cache = pickle.loads(NEAR_CACHE.read_bytes())
    todo = sorted(set(k for k in keys if k not in cache))
    if todo:
        with Pool(max(1, (os.cpu_count() or 2) - 1)) as pool:
            for k, lst in pool.imap_unordered(_near_one, todo, chunksize=8):
                cache[k] = lst
        NEAR_CACHE.parent.mkdir(parents=True, exist_ok=True)
        NEAR_CACHE.write_bytes(pickle.dumps(cache))
    return cache


def sample_negatives(q, uni: Universe, near: list[int], partners: set[str], rng) -> list[int]:
    mask = candidate_mask(q, uni)
    ok = lambda j: mask[j] and uni.reps[j].key not in partners
    chosen: list[int] = []
    if N_NEAR > 0:
        near_ok = [j for j in near if ok(j)][:NEAR_POOL]
        if near_ok:
            chosen += list(rng.choice(near_ok, size=min(N_NEAR, len(near_ok)), replace=False))
    if N_HARD > 0 and q.key:
        first, length = q.key[0], len(q.key)
        hard_ok = [j for j, c in enumerate(uni.reps)
                   if c.key[0] == first and abs(len(c.key) - length) <= 2 and ok(j) and j not in chosen]
        if hard_ok:
            chosen += list(rng.choice(hard_ok, size=min(N_HARD, len(hard_ok)), replace=False))
    tries = 0
    n_rand = 0
    while n_rand < N_RANDOM and tries < 200:
        j = int(rng.integers(0, len(uni)))
        tries += 1
        if ok(j) and j not in chosen:
            chosen.append(j)
            n_rand += 1
    return [int(j) for j in chosen]


def build_training(positives: list[dict], uni: Universe, seed: int = config.SEED):
    """Feature matrix X, labels y and a group id (index of the positive pair) per row."""
    rng = np.random.default_rng(seed)
    partners: dict[str, set[str]] = defaultdict(set)
    for p in positives:
        ka, kb = key(p["a"]), key(p["b"])
        partners[ka].add(kb)
        partners[kb].add(ka)
    near = near_lists(list(partners)) if N_NEAR > 0 else {}
    X, y, g = [], [], []
    for gi, p in enumerate(positives):
        ra = uni.rep_for(p["a"], p.get("ing_a"))
        rb = uni.rep_for(p["b"], p.get("ing_b"))
        attrs_on = ra.known and rb.known
        X.append(pair_features(ra, rb, attrs_on)); y.append(1); g.append(gi)
        for q in (ra, rb):
            for j in sample_negatives(q, uni, near.get(q.key, []), partners[q.key], rng):
                X.append(pair_features(q, uni.reps[j], attrs_on)); y.append(0); g.append(gi)
    return np.array(X, dtype=np.float64), np.array(y), np.array(g)


def fit_logistic(X: np.ndarray, y: np.ndarray, features: list[str], C: float) -> dict:
    """Plain (pointwise) logistic regression. Kept for the comparison in the dev log."""
    cols = [FEATURES.index(f) for f in features]
    Xs = X[:, cols]
    mean = Xs.mean(axis=0)
    scale = Xs.std(axis=0)
    scale[scale == 0] = 1.0
    Z = (Xs - mean) / scale
    lr = LogisticRegression(C=C, class_weight="balanced", max_iter=5000)
    lr.fit(Z, y)
    return {
        "features": features,
        "mean": [float(v) for v in mean],
        "scale": [float(v) for v in scale],
        "coef": [float(v) for v in lr.coef_[0]],
        "intercept": float(lr.intercept_[0]),
        "C": C, "loss": "pointwise logistic",
    }


# Sign each weight must have in the monotone model: a higher similarity may
# never lower the score; a larger length difference may never raise it.
NEGATIVE_SIGN = {"len_diff"}


def _pairwise_weights(D: np.ndarray, C: float, signs: np.ndarray | None) -> np.ndarray:
    """Minimise mean log(1 + exp(-D w)) + |w|^2 / (2 C n), with optional sign limits on w."""
    n = D.shape[0]

    def loss_grad(w):
        m = D @ w
        loss = np.logaddexp(0.0, -m).mean() + (w @ w) / (2.0 * C * n)
        grad = -(D.T @ expit(-m)) / n + w / (C * n)
        return loss, grad

    bounds = None
    if signs is not None:
        bounds = [(0.0, None) if sgn > 0 else (None, 0.0) for sgn in signs]
    res = minimize(loss_grad, np.zeros(D.shape[1]), jac=True, method="L-BFGS-B", bounds=bounds,
                   options={"maxiter": 5000, "ftol": 1e-12, "gtol": 1e-9})
    return res.x


def fit_pairwise(X: np.ndarray, y: np.ndarray, g: np.ndarray, features: list[str], C: float,
                 monotone: bool = True) -> dict:
    """Pairwise logistic fit, then Platt scaling to a 0 to 1 score.

    Rows of X with the same group id `g` belong together: one positive pair
    (y = 1) and its negatives (y = 0). With `monotone`, every weight is held
    to the sign that makes sense (see NEGATIVE_SIGN).
    """
    cols = [FEATURES.index(f) for f in features]
    Xs = X[:, cols]
    mean = Xs.mean(axis=0)
    scale = Xs.std(axis=0)
    scale[scale == 0] = 1.0
    Z = (Xs - mean) / scale
    pos_row = {int(gi): i for i, (gi, yi) in enumerate(zip(g, y)) if yi == 1}
    neg_rows = [i for i, yi in enumerate(y) if yi == 0]
    D = np.array([Z[pos_row[int(g[i])]] - Z[i] for i in neg_rows])
    signs = np.array([-1.0 if f in NEGATIVE_SIGN else 1.0 for f in features]) if monotone else None
    w = _pairwise_weights(D, C, signs)
    # Platt scaling: one slope and one offset, classes weighted equally.
    s = (Z @ w).reshape(-1, 1)
    platt = LogisticRegression(C=1e6, class_weight="balanced", max_iter=5000).fit(s, y)
    slope = float(platt.coef_[0][0])
    if slope <= 0:
        raise ValueError("calibration slope must be positive")
    return {
        "features": features,
        "mean": [float(v) for v in mean],
        "scale": [float(v) for v in scale],
        "coef": [float(v * slope) for v in w],
        "intercept": float(platt.intercept_[0]),
        "C": C, "loss": "pairwise logistic + Platt scaling", "monotone": monotone,
    }


def fit_model(positives: list[dict], uni: Universe, C: float, seed: int = config.SEED) -> dict:
    X, y, g = build_training(positives, uni, seed)
    return {
        "full": fit_pairwise(X, y, g, FEATURES, C),
        "name_only": fit_pairwise(X, y, g, NAME_FEATURES, C),
        "n_train_rows": int(len(y)), "n_train_positives": int(y.sum()),
    }


# Frozen choices (made on pre-2025 data only, see logs/confusion-prereg-dev.txt):
# pairwise logistic loss, 30 random negatives per name, weights held to the
# expected sign, C = 1, and only name-confusion reports as real-world positives.
FINAL_C = 1.0
FINAL_USE_SECONDARY = False


def training_positives(cutoff: str, use_secondary: bool) -> list[dict]:
    """Expert pairs plus FAERS pairs first received on or before `cutoff` (YYYYMMDD)."""
    pos = {p["id"]: p for p in expert_pairs()}
    labels = ["primary"] + (["secondary"] if use_secondary else [])
    for label in labels:
        for p in faers_pairs("dev", label):
            if p["first_received"] <= cutoff and p["id"] not in pos:
                pos[p["id"]] = p
    return list(pos.values())


def validation_sets(train_ids: set[str]) -> dict[str, list[dict]]:
    """FAERS pairs first received 2023-01-01 to 2024-12-31 that the training side has not seen."""
    prim = [p for p in faers_pairs("dev", "primary")
            if p["first_received"] >= config.VALID_START and p["id"] not in train_ids]
    prim_ids = {p["id"] for p in prim}
    sec = [p for p in faers_pairs("dev", "secondary")
           if p["first_received"] >= config.VALID_START and p["id"] not in train_ids and p["id"] not in prim_ids]
    return {"V1 name-confusion pairs 2023-2024, unseen": prim,
            "V2 wrong-product pairs 2023-2024, unseen": sec}


def run_dev() -> None:
    """Development numbers for the frozen configuration; writes logs/confusion-prereg-dev.txt."""
    from .evaluate import evaluate, format_summary, summarize
    from .names import key as _key

    uni = universe()
    lines = [
        "PickCheck confusion engine: development numbers, written BEFORE the lock",
        f"run (UTC): {time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime())}",
        "Only expert lists and FAERS reports received up to 2024-12-31 were used. Nothing from 2025 or later.",
        f"Frozen configuration: linear model, pairwise logistic loss, {N_RANDOM} random negatives per name, "
        f"weights held to the expected sign, C = {FINAL_C}, wrong-product (secondary) pairs used as positives: {FINAL_USE_SECONDARY}",
        f"universe: {len(uni)} names",
        "scorers: model = full model; model_name_only = same fit without product attributes; "
        "poca_style = mean of spelling (BI-SIM, TRI-SIM) and sound (ALINE); kd_combined = Kondrak and Dorr COMBINED "
        "(mean of PREFIX, EDIT, BI-SIM, ALINE); bisim; edit = normalised edit distance",
        "", "",
        "#### A. 5-fold cross-validation ####",
        "Pairs: FAERS name-confusion pairs received up to 2024-12-31 that are on no expert list.",
        "Each fold: fit on the expert lists + the other four folds, rank the held-out pairs against the whole universe.", "",
    ]
    expert = expert_pairs()
    expert_ids = {p["id"] for p in expert}
    cv_pairs = [p for p in faers_pairs("dev", "primary") if p["id"] not in expert_ids]
    rng = np.random.default_rng(config.SEED)
    fold = rng.integers(0, 5, size=len(cv_pairs))
    rows = []
    for f in range(5):
        tr = expert + [p for p, ff in zip(cv_pairs, fold) if ff != f]
        model = fit_model(tr, uni, FINAL_C)
        rows += evaluate([p for p, ff in zip(cv_pairs, fold) if ff == f], model, uni)
    lines.append(format_summary("CV: all held-out pairs", summarize(rows)))
    lines.append(format_summary("CV subset: both names have product attributes", summarize([r for r in rows if r["attrs_on"]])))
    lines.append(format_summary("CV subset: both names in the NDC universe", summarize([r for r in rows if r["in_universe"]])))
    inj = []
    by_id = {p["id"]: p for p in cv_pairs}
    for r in rows:
        p = by_id[r["id"]]
        ra, rb = uni.rep_for(p["a"], p.get("ing_a")), uni.rep_for(p["b"], p.get("ing_b"))
        if ra.known and rb.known and ra.inj and rb.inj:
            inj.append(r)
    lines.append(format_summary("CV subset: both drugs injectable", summarize(inj)))

    cutoff = "20221231"
    pos = training_positives(cutoff, FINAL_USE_SECONDARY)
    model = fit_model(pos, uni, FINAL_C)
    seen = {p["id"] for p in training_positives(cutoff, True)}
    vsets = validation_sets(seen)
    lines += ["", "#### B. Time split ####",
              f"Fit on expert lists + FAERS name-confusion pairs first received up to {cutoff} "
              f"({len(pos)} positive pairs, {model['n_train_rows']} rows).",
              "Validate on pairs first received 2023-01-01 to 2024-12-31 that are on no expert list and in no earlier FAERS pair table.", ""]
    for title, pairs in vsets.items():
        vrows = evaluate(pairs, model, uni)
        lines.append(format_summary(title, summarize(vrows)))
        lines.append(format_summary(title.split()[0] + " subset: both names have product attributes",
                                    summarize([r for r in vrows if r["attrs_on"]])))
    text = "\n".join(lines)
    lines2 = ["", "#### C. How the configuration was chosen (all on pre-2025 data) ####", ""]
    for name in ("selection_round1.txt", "selection_round2.txt", "selection_round3.txt"):
        f = config.CACHE / name
        if f.exists():
            lines2.append(f.read_text())
    text += "\n".join(lines2)
    (config.LOGS / "confusion-prereg-dev.txt").write_text(text)
    print(text)


def random_pair_quantiles(model: dict, uni: Universe, n: int = 20000, seed: int = config.SEED) -> dict:
    """Log-odds of the full model on random universe pairs, as a quantile table.

    The app uses it to say "this pair scores higher than 99.5% of random pairs",
    which is easier to read than the raw 0 to 1 score.
    """
    from .score import logit

    rng = np.random.default_rng(seed + 1)
    zs = []
    while len(zs) < n:
        i, j = (int(v) for v in rng.integers(0, len(uni), size=2))
        if i == j or uni.generics[i] == uni.generics[j]:
            continue
        zs.append(logit(pair_features(uni.reps[i], uni.reps[j]), model["full"]))
    grid = np.linspace(0, 100, 1001)
    return {"n": n, "seed": seed + 1,
            "note": "logit_quantiles[i] is the (i / 10)th percentile of the full model's log-odds over random pairs of different drugs",
            "logit_quantiles": [round(float(v), 6) for v in np.percentile(np.array(zs), grid)]}


def run_final() -> None:
    from . import phonetics

    uni = universe()
    pos = training_positives(config.DEV_END, FINAL_USE_SECONDARY)
    model = fit_model(pos, uni, FINAL_C)
    model.update({
        "version": 1,
        "trained_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "kind": "linear model on standardised features, pairwise logistic loss, Platt scaled; "
                "score = sigmoid(intercept + sum(coef * (x - mean) / scale))",
        "training": {
            "cutoff_received": config.DEV_END,
            "positives": len(pos),
            "sources": dict(zip(*np.unique([p["source"] for p in pos], return_counts=True))),
            "negatives_per_name": {"near": N_NEAR, "hard": N_HARD, "random": N_RANDOM},
            "seed": config.SEED, "C": FINAL_C, "use_secondary": FINAL_USE_SECONDARY,
        },
        "feature_order": FEATURES,
        "name_features": NAME_FEATURES,
        "attr_features": ATTR_FEATURES,
        "phonetics": phonetics.export_tables(),
    })
    model["training"]["sources"] = {k: int(v) for k, v in model["training"]["sources"].items()}
    model["random_pairs"] = random_pair_quantiles(model, uni)
    (config.OUT / "model.json").write_text(json.dumps(model, indent=1))
    print("wrote model.json:", model["n_train_positives"], "positives,", model["n_train_rows"], "rows")
    for part in ("full", "name_only"):
        print(part)
        for f, c in sorted(zip(model[part]["features"], model[part]["coef"]), key=lambda t: -abs(t[1])):
            print(f"   {f:<20}{c:+.3f}")


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "final"
    if mode == "final":
        run_final()
    elif mode == "dev":
        run_dev()
    else:
        from .select import run_select
        run_select()
