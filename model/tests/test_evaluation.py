"""The evaluation maths: ranks, metrics and bootstrap intervals."""
import numpy as np
import pytest

from model import evaluate as E
from model.rank import midrank


# --- ranks ---
def test_midrank_no_ties():
    assert midrank(np.array([0.9, 0.5, 0.1]), 0.6) == 2.0
    assert midrank(np.array([0.9, 0.5, 0.1]), 1.0) == 1.0
    assert midrank(np.array([0.9, 0.5, 0.1]), 0.0) == 4.0


def test_midrank_ties_share_the_middle():
    # target ties with two others below one better score: ranks 2, 3, 4 -> middle is 3
    assert midrank(np.array([0.9, 0.5, 0.5, 0.1]), 0.5) == 3.0
    # all tied: expected rank under random tie-breaking
    assert midrank(np.array([0.5] * 9), 0.5) == 5.5


def test_midrank_empty_candidate_list():
    assert midrank(np.array([]), 0.3) == 1.0


def rows_from(ranks_model, ranks_base, n=101):
    rows = []
    for (ab, ba), (cab, cba) in zip(ranks_model, ranks_base):
        r = {"n_ab": n, "n_ba": n}
        for name in E.SCORERS:
            r[f"{name}_rank_ab"], r[f"{name}_rank_ba"] = (ab, ba) if name == "model" else (cab, cba)
        rows.append(r)
    return rows


def test_hit_at_k_uses_the_better_direction():
    rows = rows_from([(3, 50), (40, 11), (10, 10), (1, 90)], [(11, 12)] * 4)
    m = E.per_pair_metrics(rows)
    assert list(m["model"]["hit@10"]) == [1, 0, 1, 1]
    assert list(m["model"]["hit@1"]) == [0, 0, 0, 1]
    assert list(m["model"]["hit@5"]) == [1, 0, 0, 1]
    assert list(m["model"]["hit@20"]) == [1, 1, 1, 1]
    assert list(m["poca_style"]["hit@10"]) == [0, 0, 0, 0]


def test_mean_rank_percentile_formula():
    rows = rows_from([(1, 1), (101, 101), (51, 1)], [(1, 1)] * 3)
    m = E.per_pair_metrics(rows)["model"]["mrp"]
    assert m[0] == 1.0            # always first
    assert m[1] == 0.0            # always last of 101
    assert m[2] == pytest.approx(0.75)   # (0.5 + 1.0) / 2


def test_mrr_uses_the_better_direction():
    rows = rows_from([(4, 2), (1, 9)], [(1, 1)] * 2)
    assert list(E.per_pair_metrics(rows)["model"]["mrr"]) == [0.5, 1.0]


def test_a_tied_rank_of_ten_and_a_half_is_not_a_hit():
    rows = rows_from([(10.5, 10.5)], [(1, 1)])
    assert E.per_pair_metrics(rows)["model"]["hit@10"][0] == 0.0


# --- bootstrap ---
def test_bootstrap_mean_and_interval_contain_the_truth():
    x = np.array([1.0] * 120 + [0.0] * 280)          # exactly 30% ones
    mean, lo, hi = E.bootstrap_ci(x)
    assert mean == 0.3
    assert lo < 0.3 < hi
    # binomial standard error is 0.0229, so the interval is about 0.3 +- 0.045
    assert lo == pytest.approx(0.255, abs=0.01) and hi == pytest.approx(0.345, abs=0.01)


def test_bootstrap_matches_the_normal_approximation():
    rng = np.random.default_rng(1)
    x = rng.normal(5.0, 2.0, size=500)
    mean, lo, hi = E.bootstrap_ci(x)
    se = x.std(ddof=1) / np.sqrt(len(x))
    assert lo == pytest.approx(mean - 1.96 * se, abs=0.03)
    assert hi == pytest.approx(mean + 1.96 * se, abs=0.03)


def test_bootstrap_is_reproducible():
    x = np.arange(50, dtype=float)
    assert E.bootstrap_ci(x) == E.bootstrap_ci(x)


def test_bootstrap_of_a_constant_has_zero_width():
    assert E.bootstrap_ci(np.ones(20)) == (1.0, 1.0, 1.0)


def test_bootstrap_of_nothing_is_nan():
    assert all(np.isnan(v) for v in E.bootstrap_ci(np.array([])))


def test_paired_difference_interval_is_tighter_than_unpaired():
    # Two scorers that move together: the paired difference has a narrow interval.
    rng = np.random.default_rng(2)
    base = rng.binomial(1, 0.4, size=300).astype(float)
    better = np.clip(base + (rng.random(300) < 0.1), 0, 1)
    d_mean, d_lo, d_hi = E.bootstrap_ci(better - base)
    _, b_lo, b_hi = E.bootstrap_ci(base)
    assert d_lo > 0                       # clearly better on the same pairs
    assert (d_hi - d_lo) < (b_hi - b_lo)


def test_summarize_reports_model_minus_baseline():
    rows = rows_from([(1, 1)] * 30 + [(50, 50)] * 10, [(20, 20)] * 40)
    s = E.summarize(rows)
    assert s["n_pairs"] == 40
    assert s["scorers"]["model"]["hit@10"][0] == 0.75
    assert s["scorers"]["poca_style"]["hit@10"][0] == 0.0
    d = s["diff_model_minus"]["poca_style"]["hit@10"]
    assert d[0] == 0.75 and d[1] > 0.5
    assert "model" not in s["diff_model_minus"]


def test_summarize_of_no_pairs_does_not_crash():
    s = E.summarize([])
    assert s["n_pairs"] == 0
    assert "pairs: 0" in E.format_summary("empty", s)


def test_fmt_ci():
    assert E.fmt_ci((0.5, 0.25, 0.75)) == " 50.0% [ 25.0,  75.0]"
    assert E.fmt_ci((0.5, 0.25, 0.75), pct=False) == "0.500 [0.250, 0.750]"


def test_split_new_drops_known_pairs():
    pairs = [{"id": "a|b"}, {"id": "c|d"}]
    assert E.split_new(pairs, {"a|b"}) == [{"id": "c|d"}]


# --- scoring maths ---
def test_linear_scores_standardise_then_weight():
    from model.features import FEATURES
    part = {"features": ["edit_sim", "bisim"], "mean": [0.5, 0.0], "scale": [0.5, 1.0], "coef": [2.0, 1.0],
            "intercept": -1.0}
    X = np.zeros((2, len(FEATURES)))
    X[0, FEATURES.index("edit_sim")] = 1.0
    X[1, FEATURES.index("bisim")] = 3.0
    assert list(E.linear_scores(X, part)) == [1.0, 0.0]   # 2*(1-.5)/.5 - 1 = 1 ; 2*(0-.5)/.5 + 3 - 1 = 0


def test_vector_baselines_equal_the_row_functions():
    from model import features as F
    rng = np.random.default_rng(3)
    X = rng.random((100, len(F.FEATURES)))
    for name in ("edit", "bisim", "poca_style", "kd_combined"):
        row_wise = np.array([F.BASELINES[name](list(r)) for r in X])
        assert np.allclose(E._vector_baseline(name, X), row_wise, atol=1e-15)


# --- the pass or fail rules of the pre-registration ---
def vrows(n, model_rank, base_rank, name_only_rank=None, attrs_on=True, prefix="p"):
    rows = []
    for i in range(n):
        r = {"id": f"{prefix}{i}", "n_ab": 1001, "n_ba": 1001, "attrs_on": attrs_on, "in_universe": True}
        for name in E.SCORERS:
            rank = model_rank if name == "model" else (name_only_rank or base_rank) if name == "model_name_only" else base_rank
            rank = rank[i % len(rank)] if isinstance(rank, list) else rank
            r[f"{name}_rank_ab"] = r[f"{name}_rank_ba"] = float(rank)
        rows.append(r)
    return rows


def by_h(verdicts):
    return {v["hypothesis"]: v for v in verdicts}


def test_verdicts_pass_when_the_model_is_clearly_better():
    t1 = vrows(40, [1, 2, 3, 400], [50, 60, 700, 800], name_only_rank=[30, 40, 500, 600])
    t2 = vrows(200, [5, 9, 300, 400], [200, 300, 700, 900], name_only_rank=[100, 200, 600, 700], prefix="q")
    inj = {f"q{i}" for i in range(30)}
    v = by_h(E.hypothesis_verdicts(t1, t2, inj, np.array([1.0] * 30 + [0.0] * 5)))
    assert [v[h]["status"] for h in ("H1", "H1b", "H2", "H3", "H4", "H5")] == ["PASS"] * 6
    assert v["H1"]["n"] == 40 and v["H2"]["n"] == 240 and v["H4"]["n"] == 30 and v["H5"]["n"] == 200


def test_verdicts_fail_when_the_model_equals_the_baseline():
    t1 = vrows(40, [5, 50, 500], [5, 50, 500])
    t2 = vrows(100, [5, 50, 500], [5, 50, 500], prefix="q")
    v = by_h(E.hypothesis_verdicts(t1, t2, {f"q{i}" for i in range(20)}, np.array([1.0, 0.0] * 20)))
    assert [v[h]["status"] for h in ("H1", "H1b", "H2", "H3", "H4", "H5")] == ["FAIL"] * 6


def test_verdicts_fail_when_the_model_is_worse():
    t1 = vrows(40, [600, 700], [5, 6])
    v = by_h(E.hypothesis_verdicts(t1, vrows(50, 900, 3, prefix="q"), set(), np.array([0.0] * 20)))
    assert v["H1"]["status"] == "FAIL" and v["H1b"]["status"] == "FAIL" and v["H5"]["status"] == "FAIL"
    assert v["H3"]["status"] == "FAIL"


def test_a_better_point_estimate_is_not_enough_without_the_interval():
    # the model wins on 6 of 12 pairs and loses on 6 by a little less: positive mean, interval crosses zero
    t1 = vrows(12, [10, 300], [200, 120])
    v = by_h(E.hypothesis_verdicts(t1, [], set(), np.array([1.0] * 12)))
    d = E.summarize(t1)["diff_model_minus"]["kd_combined"]["mrp"]
    assert d[0] > 0 and d[1] < 0
    assert v["H1"]["status"] == "FAIL"


def test_small_sets_get_no_verdict():
    t1 = vrows(9, 1, 500)
    v = by_h(E.hypothesis_verdicts(t1, [], set(), np.array([1.0] * 4)))
    assert v["H1"]["status"].startswith("NOT TESTABLE")
    assert v["H3"]["status"].startswith("NOT TESTABLE")
    assert v["H4"]["status"].startswith("NOT TESTABLE") and v["H4"]["n"] == 0
    assert v["H5"]["status"].startswith("NOT TESTABLE")


def test_h1_needs_to_beat_both_published_baselines():
    t1 = vrows(40, [5, 6, 7], [300, 400, 500])
    for r in t1:                       # make one of the two baselines as good as the model
        r["kd_combined_rank_ab"] = r["kd_combined_rank_ba"] = r["model_rank_ab"]
    v = by_h(E.hypothesis_verdicts(t1, [], set(), np.array([1.0] * 12)))
    assert v["H1"]["status"] == "FAIL"


def test_h2_only_counts_pairs_with_attributes():
    t1 = vrows(30, 5, 100, name_only_rank=50) + vrows(30, 5, 100, name_only_rank=50, attrs_on=False, prefix="x")
    v = by_h(E.hypothesis_verdicts(t1, [], set(), np.array([1.0] * 12)))
    assert v["H2"]["n"] == 30 and v["H2"]["status"] == "PASS"


def test_h3_threshold_is_the_lower_end_of_the_interval():
    flags_clear = np.array([1.0] * 35 + [0.0] * 5)        # 87.5%
    flags_close = np.array([1.0] * 22 + [0.0] * 18)       # 55%, interval reaches below 50%
    assert by_h(E.hypothesis_verdicts([], [], set(), flags_clear))["H3"]["status"] == "PASS"
    assert by_h(E.hypothesis_verdicts([], [], set(), flags_close))["H3"]["status"] == "FAIL"
