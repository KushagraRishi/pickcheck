"""Scores one pair with the saved model, in plain Python (no numpy).

This is the reference the TypeScript port is compared against. It also
writes the parity fixture: thousands of pairs with their features and scores.

Usage:
  python -m model.score a b              print the score and the reasons
  python -m model.score --fixture        write data/confusion/parity_fixture.json
"""
from __future__ import annotations

import json
import math
import sys

import numpy as np

from . import config
from .dataset import universe
from .features import FEATURES, Rep, pair_features


def load_model(path=None) -> dict:
    return json.loads((path or (config.OUT / "model.json")).read_text())


def logit(v: list[float], part: dict) -> float:
    z = part["intercept"]
    for f, mean, scale, coef in zip(part["features"], part["mean"], part["scale"], part["coef"]):
        z += coef * ((v[FEATURES.index(f)] - mean) / scale)
    return z


def sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-z))


def score_reps(x: Rep, y: Rep, model: dict, use_attrs: bool = True) -> float:
    return sigmoid(logit(pair_features(x, y, use_attrs), model["full"]))


def percentile(z: float, model: dict) -> float:
    """Share (0 to 100) of random pairs of different drugs that score below log-odds z."""
    q = model["random_pairs"]["logit_quantiles"]
    lo, hi = 0, len(q)
    while lo < hi:
        mid = (lo + hi) // 2
        if q[mid] < z:
            lo = mid + 1
        else:
            hi = mid
    return lo / 10.0 if lo < len(q) else 100.0


def contributions(x: Rep, y: Rep, model: dict, use_attrs: bool = True) -> dict[str, float]:
    """How much each feature moves the log-odds away from an average pair."""
    v = pair_features(x, y, use_attrs)
    part = model["full"]
    return {f: coef * ((v[FEATURES.index(f)] - mean) / scale)
            for f, mean, scale, coef in zip(part["features"], part["mean"], part["scale"], part["coef"])}


def neighbors(name: str, model: dict, k: int = 10, attrs_from: str | None = None, use_attrs: bool = True):
    """Top-k universe names for `name`. `attrs_from` borrows another name's attributes
    (for a brand that is not in the universe, such as Versed -> midazolam)."""
    from .rank import candidate_mask

    uni = universe()
    q = uni.rep_for(name, attrs_from)
    mask = candidate_mask(q, uni)
    scored = []
    for j, c in enumerate(uni.reps):
        if mask[j]:
            scored.append((logit(pair_features(q, c, use_attrs), model["full"]), c.name))
    scored.sort(key=lambda t: (-t[0], t[1]))
    return [(n, sigmoid(z)) for z, n in scored[:k]], scored


def write_fixture(n_pairs: int = 2500, seed: int = config.SEED) -> None:
    """Pairs for the TypeScript parity test: random, similar and off-universe names."""
    model = load_model()
    uni = universe()
    rng = np.random.default_rng(seed)
    names = [r.name for r in uni.reps]
    pairs: list[tuple[str, str]] = []
    # 1. random universe pairs
    for _ in range(n_pairs * 2 // 5):
        i, j = rng.integers(0, len(names), size=2)
        pairs.append((names[int(i)], names[int(j)]))
    # 2. neighbours in the alphabet (share a prefix, so the measures are not all near zero)
    for _ in range(n_pairs * 2 // 5):
        i = int(rng.integers(0, len(names) - 6))
        pairs.append((names[i], names[i + int(rng.integers(1, 6))]))
    # 3. names outside the universe and odd spellings
    extra = ["Versed", "versed", "Cardene", "ZyPREXA", "zyrTEC", "toprol-xl", "Humalog Mix 75/25", "xanax", "zantac",
             "contac", "lamictal", "lamisil", "carbimazole", "mebendazole", "a", "ab", "", "123", "hydrOXYzine",
             "hydrALAZINE", "vecuronium bromide", "insulin aspart", "co-codamol", "knight", "whey", "yervoy"]
    while len(pairs) < n_pairs:
        a = extra[int(rng.integers(0, len(extra)))]
        b = names[int(rng.integers(0, len(names)))] if rng.random() < 0.6 else extra[int(rng.integers(0, len(extra)))]
        pairs.append((a, b))
    rows = []
    for a, b in pairs:
        x, y = uni.rep_for(a), uni.rep_for(b)
        v = pair_features(x, y)
        rows.append({"a": a, "b": b, "score": score_reps(x, y, model), "percentile": percentile(logit(v, model["full"]), model),
                     "features": v})
    out = config.OUT / "parity_fixture.json"
    with open(out, "w") as f:
        f.write('{"model_trained_utc": ' + json.dumps(model["trained_utc"]) + ',\n"feature_order": '
                + json.dumps(FEATURES) + ',\n"pairs": [\n' + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]}\n")
    print(len(rows), "pairs ->", out, f"{out.stat().st_size/1e6:.2f} MB")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--fixture":
        write_fixture()
    else:
        m = load_model()
        u = universe()
        a, b = sys.argv[1], sys.argv[2]
        x, y = u.rep_for(a), u.rep_for(b)
        print(f"{a} vs {b}: {score_reps(x, y, m):.4f}")
        for f, c in sorted(contributions(x, y, m).items(), key=lambda t: -abs(t[1]))[:8]:
            print(f"   {f:<20}{c:+.3f}")
