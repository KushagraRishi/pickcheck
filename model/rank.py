"""Ranks one name against every candidate and caches the feature matrices."""
from __future__ import annotations

import hashlib
import json
import os
from multiprocessing import Pool

import numpy as np

from . import config
from .dataset import Universe, universe
from .features import ATTR_FEATURES, FEATURES, NAME_FEATURES, Rep, pair_features

N_NAME = len(NAME_FEATURES)
FEAT_CACHE = config.CACHE / "feat"


def _rep_signature(rep: Rep) -> str:
    blob = json.dumps([rep.key, rep.known, sorted(rep.strengths), sorted(rep.forms),
                       sorted(rep.routes), sorted(rep.epc), rep.inj])
    return hashlib.sha1(blob.encode()).hexdigest()[:16]


def feature_matrix(query: Rep, uni: Universe | None = None, cache: bool = True) -> np.ndarray:
    """Features of `query` against every universe name: shape (N, F), float64."""
    uni = uni or universe()
    path = FEAT_CACHE / f"{query.key[:40]}_{_rep_signature(query)}_{len(uni)}.npy"
    if cache and path.exists():
        return np.load(path)
    m = np.array([pair_features(query, c) for c in uni.reps], dtype=np.float64)
    if cache:
        FEAT_CACHE.mkdir(parents=True, exist_ok=True)
        tmp = str(path) + f".{os.getpid()}.tmp.npy"
        np.save(tmp, m)
        os.replace(tmp, path)
    return m


def _warm_one(args):
    name, ingredient = args
    uni = universe()
    feature_matrix(uni.rep_for(name, ingredient), uni)
    return name


def warm_cache(queries: list[tuple[str, str | None]], processes: int | None = None) -> None:
    """Compute and cache the feature matrices for many query names in parallel."""
    uni = universe()
    todo = []
    seen = set()
    for name, ing in queries:
        rep = uni.rep_for(name, ing)
        path = FEAT_CACHE / f"{rep.key[:40]}_{_rep_signature(rep)}_{len(uni)}.npy"
        if not path.exists() and path not in seen:
            seen.add(path)
            todo.append((name, ing))
    if not todo:
        return
    with Pool(processes or max(1, (os.cpu_count() or 2) - 1)) as pool:
        for _ in pool.imap_unordered(_warm_one, todo, chunksize=2):
            pass


def candidate_mask(query: Rep, uni: Universe) -> np.ndarray:
    """True for universe names that may be offered as a neighbour of `query`:
    not the query itself, and not another name of the very same drug."""
    mask = np.ones(len(uni), dtype=bool)
    i = uni.by_key.get(query.key)
    if i is not None:
        mask[i] = False
    if query.generics:
        g = tuple(query.generics)
        for j, cg in enumerate(uni.generics):
            if cg == g:
                mask[j] = False
    return mask


def midrank(scores: np.ndarray, target: float) -> float:
    """Rank of a candidate with score `target` among `scores` (which do not
    include the candidate itself). Ties share the middle rank."""
    greater = int(np.sum(scores > target))
    ties = int(np.sum(scores == target))
    return 1.0 + greater + 0.5 * ties
