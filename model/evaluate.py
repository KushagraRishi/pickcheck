"""THE FROZEN EVALUATION. Do not edit after the tag prereg-lock-2025.

Given a list of name pairs, the candidate universe and the model weights, it
ranks every candidate for each name of each pair, under the model and under
each baseline, and reports the metrics that docs/PREREG.md fixes.

For a pair (a, b) and a scorer S:
  rank(a -> b) = position of b when every candidate is sorted by S(a, .),
                 best first; ties share the middle rank.
  Candidates for a = every universe name, plus b if b is not in the universe,
                 minus a itself and minus other names of the same drug as a.
  If a or b has no product attributes, the attribute features are set to
  zero for every candidate of that pair (in both directions), so missing
  data can neither help nor hurt the true partner.

Metrics (higher is better for all):
  hit@k      share of pairs with min(rank(a->b), rank(b->a)) <= k
  mrp        mean rank percentile: mean over pairs of the mean over the two
             directions of 1 - (rank - 1) / (candidates - 1)
  mrr        mean of 1 / min rank
Confidence intervals: paired bootstrap over pairs, 10,000 resamples, seed
20261126, percentile 95% interval. Differences are model minus baseline on
the same resampled pairs.

Usage:
  python -m model.evaluate dev     writes logs/confusion-prereg-dev.txt
  python -m model.evaluate test    writes logs/confusion-test-2025.txt (needs the lock tag)
"""
from __future__ import annotations

import json
import sys
import time

import numpy as np

from . import config
from .dataset import Universe, expert_pairs, faers_pairs, universe
from .features import ATTR_FEATURES, BASELINES, FEATURES, NAME_FEATURES, pair_features
from .names import key
from .rank import N_NAME, candidate_mask, feature_matrix, midrank, warm_cache

N_BOOT = 10_000
KS = (1, 5, 10, 20)
SCORERS = ["model", "model_name_only", "poca_style", "kd_combined", "bisim", "edit"]


def load_model(path=None) -> dict:
    return json.loads((path or (config.OUT / "model.json")).read_text())


def linear_scores(X: np.ndarray, part: dict) -> np.ndarray:
    """Logit of the logistic regression for each row of X (monotone in the score)."""
    cols = [FEATURES.index(f) for f in part["features"]]
    Z = (X[:, cols] - np.array(part["mean"])) / np.array(part["scale"])
    return Z @ np.array(part["coef"]) + part["intercept"]


def all_scores(X: np.ndarray, model: dict) -> dict[str, np.ndarray]:
    out = {
        "model": linear_scores(X, model["full"]),
        "model_name_only": linear_scores(X, model["name_only"]),
    }
    for name in ("poca_style", "kd_combined", "bisim", "edit"):
        fn = BASELINES[name]
        out[name] = np.array([fn(row) for row in X]) if X.shape[0] < 64 else _vector_baseline(name, X)
    return out


def _vector_baseline(name: str, X: np.ndarray) -> np.ndarray:
    c = {f: X[:, i] for i, f in enumerate(FEATURES)}
    if name == "edit":
        return c["edit_sim"]
    if name == "bisim":
        return c["bisim"]
    if name == "poca_style":
        return 0.5 * (0.5 * (c["bisim"] + c["trisim"])) + 0.5 * c["aline"]
    if name == "kd_combined":
        return (c["prefix"] + c["edit_sim"] + c["bisim"] + c["aline"]) / 4.0
    raise KeyError(name)


def rank_pair(pair: dict, model: dict, uni: Universe) -> dict:
    """Ranks in both directions under every scorer."""
    ra = uni.rep_for(pair["a"], pair.get("ing_a"))
    rb = uni.rep_for(pair["b"], pair.get("ing_b"))
    attrs_on = ra.known and rb.known
    row = {"id": pair.get("id", key(pair["a"]) + "|" + key(pair["b"])), "a": pair["a"], "b": pair["b"],
           "attrs_on": attrs_on,
           "in_universe": key(pair["a"]) in uni.by_key and key(pair["b"]) in uni.by_key}
    for tag, q, t in (("ab", ra, rb), ("ba", rb, ra)):
        X = feature_matrix(q, uni)
        mask = candidate_mask(q, uni)
        j = uni.by_key.get(t.key)
        if j is not None:
            target = X[j:j + 1].copy()
            mask[j] = False
        else:
            target = np.array([pair_features(q, t)], dtype=np.float64)
        others = X[mask].copy()
        if not attrs_on:
            others[:, N_NAME:] = 0.0
            target[:, N_NAME:] = 0.0
        s_others = all_scores(others, model)
        s_target = all_scores(target, model)
        for name in SCORERS:
            row[f"{name}_rank_{tag}"] = midrank(s_others[name], float(s_target[name][0]))
        row[f"n_{tag}"] = int(others.shape[0] + 1)
    return row


def per_pair_metrics(rows: list[dict]) -> dict[str, dict[str, np.ndarray]]:
    out = {}
    for name in SCORERS:
        r_ab = np.array([r[f"{name}_rank_ab"] for r in rows])
        r_ba = np.array([r[f"{name}_rank_ba"] for r in rows])
        n_ab = np.array([r["n_ab"] for r in rows], dtype=float)
        n_ba = np.array([r["n_ba"] for r in rows], dtype=float)
        best = np.minimum(r_ab, r_ba)
        m = {f"hit@{k}": (best <= k).astype(float) for k in KS}
        m["mrp"] = 0.5 * ((1 - (r_ab - 1) / (n_ab - 1)) + (1 - (r_ba - 1) / (n_ba - 1)))
        m["mrr"] = 1.0 / best
        out[name] = m
    return out


def bootstrap_ci(values: np.ndarray, n_boot: int = N_BOOT, seed: int = config.SEED) -> tuple[float, float, float]:
    """Mean with a percentile 95% bootstrap interval."""
    n = len(values)
    if n == 0:
        return float("nan"), float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = values[idx].mean(axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return float(values.mean()), float(lo), float(hi)


def summarize(rows: list[dict]) -> dict:
    """Every metric for every scorer, and model-minus-other differences, with CIs.

    The same resampled pair indices are used for every scorer (same seed), so
    the difference intervals are paired.
    """
    m = per_pair_metrics(rows)
    out = {"n_pairs": len(rows), "scorers": {}, "diff_model_minus": {}}
    for name in SCORERS:
        out["scorers"][name] = {k: bootstrap_ci(v) for k, v in m[name].items()}
    for other in SCORERS:
        if other == "model":
            continue
        out["diff_model_minus"][other] = {
            k: bootstrap_ci(m["model"][k] - m[other][k]) for k in m["model"]}
    return out


def fmt_ci(t: tuple[float, float, float], pct: bool = True) -> str:
    v, lo, hi = t
    if pct:
        return f"{100*v:5.1f}% [{100*lo:5.1f}, {100*hi:5.1f}]"
    return f"{v:.3f} [{lo:.3f}, {hi:.3f}]"


def format_summary(title: str, s: dict) -> str:
    lines = [f"== {title} ==", f"pairs: {s['n_pairs']}"]
    if s["n_pairs"] == 0:
        return "\n".join(lines) + "\n"
    lines.append(f"{'scorer':<18}{'hit@10':>22}{'hit@1':>22}{'hit@5':>22}{'hit@20':>22}{'mean rank pct':>22}{'MRR':>22}")
    for name in SCORERS:
        m = s["scorers"][name]
        lines.append(f"{name:<18}{fmt_ci(m['hit@10']):>22}{fmt_ci(m['hit@1']):>22}{fmt_ci(m['hit@5']):>22}"
                     f"{fmt_ci(m['hit@20']):>22}{fmt_ci(m['mrp']):>22}{fmt_ci(m['mrr'], False):>22}")
    lines.append("paired differences, model minus other (95% bootstrap CI):")
    for other, d in s["diff_model_minus"].items():
        lines.append(f"  vs {other:<16} hit@10 {fmt_ci(d['hit@10'])}   mean rank pct {fmt_ci(d['mrp'])}   MRR {fmt_ci(d['mrr'], False)}")
    return "\n".join(lines) + "\n"


def evaluate(pairs: list[dict], model: dict, uni: Universe | None = None) -> list[dict]:
    uni = uni or universe()
    queries = [(p["a"], p.get("ing_a")) for p in pairs] + [(p["b"], p.get("ing_b")) for p in pairs]
    warm_cache(queries)
    return [rank_pair(p, model, uni) for p in pairs]


def split_new(pairs: list[dict], known_ids: set[str]) -> list[dict]:
    return [p for p in pairs if p["id"] not in known_ids]


MIN_PAIRS = 10          # a set smaller than this is reported but gets no verdict
PUBLISHED_BASELINES = ("poca_style", "kd_combined")


def _beats(summary: dict, metric: str, others=PUBLISHED_BASELINES) -> tuple[bool, str]:
    """True when the lower end of the 95% interval of (model - other) is above 0 for every `other`."""
    ok = True
    parts = []
    for o in others:
        v, lo, hi = summary["diff_model_minus"][o][metric]
        ok = ok and lo > 0
        unit = 100 if metric != "mrr" else 1
        parts.append(f"vs {o}: {unit*v:+.1f} [{unit*lo:+.1f}, {unit*hi:+.1f}]")
    return ok, "; ".join(parts)


def verdict(name: str, text: str, n: int, ok: bool | None, detail: str) -> dict:
    if n < MIN_PAIRS:
        status = "NOT TESTABLE (fewer than %d pairs)" % MIN_PAIRS
    else:
        status = "PASS" if ok else "FAIL"
    return {"hypothesis": name, "statement": text, "n": n, "status": status, "detail": detail}


def hypothesis_verdicts(t1: list[dict], t2: list[dict], inj_ids: set[str], h3_flags: np.ndarray) -> list[dict]:
    """Applies the pass or fail rules of docs/PREREG.md. Nothing here is tunable."""
    out = []
    s1 = summarize(t1)
    if t1:
        ok, d = _beats(s1, "mrp")
        out.append(verdict("H1", "Unseen name-confusion pairs (T1): model mean rank percentile beats both published-measure baselines",
                           len(t1), ok, "mean rank percentile, model minus baseline, points: " + d))
        ok, d = _beats(s1, "hit@10")
        out.append(verdict("H1b", "Unseen name-confusion pairs (T1): model hit@10 beats both published-measure baselines",
                           len(t1), ok, "hit@10, model minus baseline, points: " + d))
    else:
        out.append(verdict("H1", "T1 is empty", 0, None, ""))
        out.append(verdict("H1b", "T1 is empty", 0, None, ""))
    pooled_attrs = [r for r in t1 + t2 if r["attrs_on"]]
    sp = summarize(pooled_attrs)
    ok, d = _beats(sp, "mrp", ("model_name_only",)) if pooled_attrs else (None, "")
    out.append(verdict("H2", "Unseen pairs (T1 and T2) with product attributes for both names: full model beats the name-only model",
                       len(pooled_attrs), ok, "mean rank percentile, full minus name-only, points: " + d))
    v, lo, hi = bootstrap_ci(h3_flags)
    out.append(verdict("H3", "More than half of the new 2025+ name-confusion pairs are on no expert list",
                       len(h3_flags), bool(lo > 0.5), f"share on no expert list: {100*v:.1f}% [{100*lo:.1f}, {100*hi:.1f}]"))
    inj = [r for r in t1 + t2 if r["id"] in inj_ids]
    si = summarize(inj)
    ok, d = _beats(si, "mrp") if inj else (None, "")
    out.append(verdict("H4", "Unseen pairs (T1 and T2) where both drugs are injectable: model mean rank percentile beats both baselines",
                       len(inj), ok, "mean rank percentile, model minus baseline, points: " + d))
    s2 = summarize(t2)
    if t2:
        ok1, d1 = _beats(s2, "mrp")
        ok2, d2 = _beats(s2, "hit@10")
        out.append(verdict("H5", "Unseen wrong-product pairs (T2): model beats both baselines on mean rank percentile and on hit@10",
                           len(t2), ok1 and ok2, "mean rank percentile: " + d1 + " | hit@10: " + d2))
    else:
        out.append(verdict("H5", "T2 is empty", 0, None, ""))
    return out


def build_test_sets() -> dict:
    """The locked test sets, exactly as docs/PREREG.md defines them."""
    uni = universe()
    expert_ids = {p["id"] for p in expert_pairs()}
    dev_primary = faers_pairs("dev", "primary")
    dev_secondary = faers_pairs("dev", "secondary")
    dev_primary_ids = {p["id"] for p in dev_primary}
    seen_ids = expert_ids | dev_primary_ids | {p["id"] for p in dev_secondary}
    test_primary = faers_pairs("test", "primary")
    test_secondary = faers_pairs("test", "secondary")
    primary_ids = {p["id"] for p in test_primary}
    t1 = split_new(test_primary, seen_ids)
    t2 = [p for p in split_new(test_secondary, seen_ids) if p["id"] not in primary_ids]
    new_vs_faers = [p for p in test_primary if p["id"] not in dev_primary_ids]
    h3_flags = np.array([0.0 if p["id"] in expert_ids else 1.0 for p in new_vs_faers])
    inj_ids = set()
    for p in t1 + t2:
        ra, rb = uni.rep_for(p["a"], p.get("ing_a")), uni.rep_for(p["b"], p.get("ing_b"))
        if ra.known and rb.known and ra.inj and rb.inj:
            inj_ids.add(p["id"])
    return {"T1": t1, "T1all": test_primary, "T2": t2, "h3_flags": h3_flags, "inj_ids": inj_ids,
            "n_test_primary": len(test_primary), "n_test_secondary": len(test_secondary)}


def run_test(out_log=None, out_json=None) -> dict:
    """The locked test. Reads the 2025+ pair tables and writes the log."""
    from . import faers_pull

    out_log = out_log or (config.LOGS / "confusion-test-2025.txt")
    out_json = out_json or (config.OUT / "test_2025_results.json")
    if not faers_pull.lock_tag_exists():
        raise SystemExit(f"REFUSED: tag {config.LOCK_TAG} not found.")
    model = load_model()
    uni = universe()
    sets = build_test_sets()
    titles = {
        "T1": "T1 PRIMARY: name-confusion pairs received 2025+, unseen (on no expert list, in no pre-2025 FAERS pair table)",
        "T1all": "T1all: every name-confusion pair received 2025+ (seen or not)",
        "T2": "T2 SECONDARY: wrong-product pairs received 2025+, unseen, not already a name-confusion pair",
    }
    lines = [
        "PickCheck confusion engine: locked test on FAERS reports received on or after 2025-01-01",
        f"run (UTC): {time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime())}",
        f"model: data/confusion/model.json, trained {model['trained_utc']}, lock tag {config.LOCK_TAG}",
        f"universe: {len(uni)} names",
        f"distinct-ingredient pairs in the test period: {sets['n_test_primary']} name-confusion, {sets['n_test_secondary']} wrong-product",
        "",
    ]
    results, rows = {}, {}
    for tag in ("T1", "T1all", "T2"):
        rows[tag] = evaluate(sets[tag], model, uni)
        results[tag] = summarize(rows[tag])
        lines.append(format_summary(titles[tag], results[tag]))
        for sub_name, sub in (("both names have product attributes", [r for r in rows[tag] if r["attrs_on"]]),
                              ("both names in the NDC universe", [r for r in rows[tag] if r["in_universe"]])):
            results[f"{tag} | {sub_name}"] = summarize(sub)
            lines.append(format_summary(f"{tag} subset: {sub_name}", results[f"{tag} | {sub_name}"]))
    pooled_attrs = [r for r in rows["T1"] + rows["T2"] if r["attrs_on"]]
    results["H2 pooled"] = summarize(pooled_attrs)
    lines.append(format_summary("H2 set: unseen pairs (T1 and T2) with product attributes for both names", results["H2 pooled"]))
    inj = [r for r in rows["T1"] + rows["T2"] if r["id"] in sets["inj_ids"]]
    results["H4 injectable"] = summarize(inj)
    lines.append(format_summary("H4 set: unseen pairs (T1 and T2) where both drugs are injectable", results["H4 injectable"]))

    verdicts = hypothesis_verdicts(rows["T1"], rows["T2"], sets["inj_ids"], sets["h3_flags"])
    lines.append("== VERDICTS (rules fixed in docs/PREREG.md before the data was downloaded) ==")
    for v in verdicts:
        lines.append(f"{v['hypothesis']}: {v['status']}  (n = {v['n']})  {v['statement']}")
        lines.append(f"      {v['detail']}")
    lines.append("")
    text = "\n".join(lines)
    out_log.write_text(text)
    out_json.write_text(json.dumps({"summary": results, "verdicts": verdicts, "rows": rows}, indent=1))
    print(text)
    return {"summary": results, "verdicts": verdicts, "rows": rows}


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "dev"
    if mode == "test":
        run_test()
    else:
        from .train import run_dev
        run_dev()
