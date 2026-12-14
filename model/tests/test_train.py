"""Training set construction and the model fit."""
import json

import numpy as np
import pytest

from model import config, train
from model.dataset import Universe, expert_pairs, faers_pairs
from model.features import ATTR_FEATURES, FEATURES, NAME_FEATURES
from model.names import key
from model.rank import N_NAME, candidate_mask
from model.tests.local_lists import needs_ismp


def row(name, kind="generic", generics=None, **kw):
    base = {"name": name, "kind": kind, "generics": generics or [name], "strengths": ["10 mg"], "forms": ["tablet"],
            "routes": ["oral"], "epc": [], "inj": False}
    base.update(kw)
    return base


@pytest.fixture()
def uni():
    names = ["hydroxyzine", "hydralazine", "hydrocodone", "metformin", "metoprolol", "warfarin", "lisinopril",
             "amlodipine", "atorvastatin", "simvastatin", "omeprazole", "losartan", "gabapentin", "sertraline",
             "tramadol", "trazodone", "prednisone", "prednisolone", "clonidine", "clonazepam"]
    rows = [row(n) for n in names] + [row("vistaril", "brand", ["hydroxyzine"]), row("atarax", "brand", ["hydroxyzine"])]
    return Universe({"names": rows})


def test_universe_rep_for_known_name_uses_its_row(uni):
    r = uni.rep_for("Hydroxyzine")
    assert r.known and r.forms == frozenset({"tablet"})


def test_universe_rep_for_unknown_brand_borrows_the_ingredient_attributes(uni):
    r = uni.rep_for("somebrand", "metformin")
    assert r.known and r.generics == ("metformin",)
    assert uni.rep_for("somebrand").known is False
    assert uni.rep_for("somebrand", "not in universe").known is False


def test_candidate_mask_removes_self_and_same_drug(uni):
    q = uni.rep_for("hydroxyzine")
    mask = candidate_mask(q, uni)
    kept = {uni.reps[i].name for i in range(len(uni)) if mask[i]}
    assert "hydroxyzine" not in kept
    assert "vistaril" not in kept and "atarax" not in kept       # brands of the same drug
    assert "hydralazine" in kept and len(kept) == len(uni) - 3


def test_candidate_mask_for_a_name_outside_the_universe_keeps_everything(uni):
    assert candidate_mask(uni.rep_for("zzzz"), uni).all()


def test_negatives_never_include_self_partner_or_same_drug(uni):
    rng = np.random.default_rng(0)
    q = uni.rep_for("hydroxyzine")
    for _ in range(20):
        chosen = train.sample_negatives(q, uni, [], {"hydralazine"}, rng)
        names = {uni.reps[j].name for j in chosen}
        assert names.isdisjoint({"hydroxyzine", "hydralazine", "vistaril", "atarax"})
        assert len(chosen) == len(set(chosen))


def test_negative_count_follows_the_setting(uni, monkeypatch):
    monkeypatch.setattr(train, "N_RANDOM", 5)
    rng = np.random.default_rng(1)
    assert len(train.sample_negatives(uni.rep_for("metformin"), uni, [], set(), rng)) == 5


def test_build_training_shapes_labels_and_groups(uni, monkeypatch):
    monkeypatch.setattr(train, "N_RANDOM", 4)
    pos = [{"a": "hydroxyzine", "b": "hydralazine"}, {"a": "tramadol", "b": "trazodone"}]
    X, y, g = train.build_training(pos, uni, seed=1)
    assert X.shape == (2 * (1 + 2 * 4), len(FEATURES))
    assert y.sum() == 2 and list(np.unique(g)) == [0, 1]
    assert y[0] == 1 and g[0] == 0          # each group starts with its positive row
    assert all((y[g == k] == 1).sum() == 1 for k in (0, 1))


def test_build_training_is_reproducible(uni, monkeypatch):
    monkeypatch.setattr(train, "N_RANDOM", 4)
    pos = [{"a": "hydroxyzine", "b": "hydralazine"}]
    a = train.build_training(pos, uni, seed=7)[0]
    b = train.build_training(pos, uni, seed=7)[0]
    assert np.array_equal(a, b)


def test_missing_attributes_zero_the_whole_group(uni, monkeypatch):
    # "zzbrand" has no attributes -> attribute features are zero for the positive AND its negatives
    monkeypatch.setattr(train, "N_RANDOM", 4)
    X, y, g = train.build_training([{"a": "metformin", "b": "zzbrand"}], uni, seed=1)
    assert np.all(X[:, N_NAME:] == 0.0)
    X2, _, _ = train.build_training([{"a": "metformin", "b": "metoprolol"}], uni, seed=1)
    assert np.any(X2[:, N_NAME:] != 0.0)


def synthetic(n_groups=200, n_neg=5, seed=0):
    """Positives are higher on feature 0 and on the first attribute; the rest is noise."""
    rng = np.random.default_rng(seed)
    X, y, g = [], [], []
    for k in range(n_groups):
        for label in [1] + [0] * n_neg:
            v = rng.random(len(FEATURES))
            v[0] += 0.8 * label
            v[N_NAME] += 0.5 * label
            X.append(v); y.append(label); g.append(k)
    return np.array(X), np.array(y), np.array(g)


def test_pairwise_fit_finds_the_informative_features():
    X, y, g = synthetic()
    part = train.fit_pairwise(X, y, g, FEATURES, 1.0)
    coef = dict(zip(part["features"], part["coef"]))
    assert coef[FEATURES[0]] > 0 and coef[FEATURES[N_NAME]] > 0
    assert coef[FEATURES[0]] == max(coef.values())
    assert len(part["mean"]) == len(part["scale"]) == len(part["coef"]) == len(FEATURES)
    assert all(s > 0 for s in part["scale"])


def test_pairwise_fit_ranks_positives_above_negatives():
    X, y, g = synthetic(seed=1)
    part = train.fit_pairwise(X, y, g, FEATURES, 1.0)
    z = ((X - np.array(part["mean"])) / np.array(part["scale"])) @ np.array(part["coef"]) + part["intercept"]
    wins = [z[(g == k) & (y == 1)][0] > z[(g == k) & (y == 0)].max() for k in np.unique(g)]
    assert np.mean(wins) > 0.6
    # Platt scaling: positives get a higher 0 to 1 score on average, and the scale is centred
    p = 1 / (1 + np.exp(-z))
    assert p[y == 1].mean() > 0.5 > p[y == 0].mean()


def test_name_only_fit_uses_name_features_only():
    X, y, g = synthetic(seed=2)
    part = train.fit_pairwise(X, y, g, NAME_FEATURES, 1.0)
    assert part["features"] == NAME_FEATURES
    assert not set(part["features"]) & set(ATTR_FEATURES)


def test_constant_feature_gets_scale_one_not_zero():
    X, y, g = synthetic(seed=3)
    X[:, 5] = 0.25
    part = train.fit_pairwise(X, y, g, FEATURES, 1.0)
    assert part["scale"][5] == 1.0


# --- what the real training set may contain ---
@needs_ismp
def test_training_positives_respect_the_cutoff_date():
    pos = train.training_positives("20221231", True)
    faers = [p for p in pos if p["source"].startswith("faers")]
    assert faers and all(p["first_received"] <= "20221231" for p in faers)
    full = train.training_positives(config.DEV_END, True)
    assert len(full) > len(pos)
    assert all(p["first_received"] <= config.DEV_END for p in full)


@needs_ismp
def test_training_positives_have_no_duplicate_pairs():
    pos = train.training_positives(config.DEV_END, True)
    ids = [p["id"] for p in pos]
    assert len(ids) == len(set(ids))


@needs_ismp
def test_validation_pairs_are_unseen_and_from_2023_2024():
    pos = train.training_positives("20221231", True)
    ids = {p["id"] for p in pos}
    v = train.validation_sets(ids)
    for pairs in v.values():
        assert pairs
        assert all(p["id"] not in ids for p in pairs)
        assert all("20230101" <= p["first_received"] <= "20241231" for p in pairs)
    v1, v2 = v.values()
    assert not {p["id"] for p in v1} & {p["id"] for p in v2}


@needs_ismp
def test_expert_pairs_combine_tall_man_and_ismp_lists():
    ex = expert_pairs()
    ids = {p["id"] for p in ex}
    assert len(ids) == len(ex) > 500
    assert "hydralazine|hydroxyzine" in ids
    assert {p["source"] for p in ex} == {"tallman", "ismp", "tallman+ismp"}
    assert all(key(p["a"]) != key(p["b"]) for p in ex)


def test_faers_distinct_pairs_never_share_an_ingredient():
    for label in ("primary", "secondary"):
        for p in faers_pairs("dev", label):
            assert p["ing_a"] != p["ing_b"]
            assert p["class"] == "distinct"


def test_saved_model_matches_the_frozen_settings():
    m = json.loads((config.OUT / "model.json").read_text())
    assert m["feature_order"] == FEATURES
    assert m["full"]["features"] == FEATURES and m["name_only"]["features"] == NAME_FEATURES
    assert m["training"]["cutoff_received"] == "20241231"
    assert m["training"]["seed"] == config.SEED
    assert m["training"]["negatives_per_name"] == {"near": 0, "hard": 0, "random": 30}
    assert set(m["phonetics"]) == {"phoneme_rules", "metaphone_rules", "soundex_codes", "editex_groups", "aline"}


def test_saved_model_scores_look_alikes_above_unrelated_pairs():
    from model.dataset import universe
    from model.score import load_model, score_reps
    m, u = load_model(), universe()
    s = lambda a, b: score_reps(u.rep_for(a), u.rep_for(b), m)
    assert s("hydroxyzine", "hydralazine") > 0.9 > 0.2 > s("vinblastine", "metformin")
    assert s("hydroxyzine", "hydralazine") > s("hydroxyzine", "warfarin")
    assert s("vinblastine", "vincristine") > s("vinblastine", "metformin")
    assert s("celebrex", "celexa") > s("celebrex", "warfarin")
    assert s("a", "b") == s("b", "a")


def test_every_weight_has_the_expected_sign():
    m = json.loads((config.OUT / "model.json").read_text())
    for part in (m["full"], m["name_only"]):
        for f, c in zip(part["features"], part["coef"]):
            if f in train.NEGATIVE_SIGN:
                assert c <= 0, f
            else:
                assert c >= 0, f
        assert part["monotone"] is True


def test_monotone_fit_keeps_signs_even_when_the_data_says_otherwise():
    X, y, g = synthetic(seed=4)
    X[:, 3] -= 0.9 * y            # make feature 3 LOWER for positives
    free = train.fit_pairwise(X, y, g, FEATURES, 1.0, monotone=False)
    mono = train.fit_pairwise(X, y, g, FEATURES, 1.0, monotone=True)
    assert free["coef"][3] < 0
    assert mono["coef"][3] == 0.0
    assert all(c >= 0 for f, c in zip(FEATURES, mono["coef"]) if f not in train.NEGATIVE_SIGN)


def test_random_pair_quantiles_are_sorted_and_percentile_reads_them():
    from model.score import load_model, percentile
    m = load_model()
    q = m["random_pairs"]["logit_quantiles"]
    assert len(q) == 1001 and q == sorted(q)
    assert percentile(q[0] - 1, m) == 0.0
    assert percentile(q[-1] + 1, m) == 100.0
    assert 49.0 <= percentile(q[500], m) <= 50.0


def test_look_alikes_sit_in_the_top_percent_of_random_pairs():
    from model.dataset import universe
    from model.features import pair_features
    from model.score import load_model, logit, percentile
    m, u = load_model(), universe()
    pct = lambda a, b: percentile(logit(pair_features(u.rep_for(a), u.rep_for(b)), m["full"]), m)
    assert pct("hydroxyzine", "hydralazine") > 99.0
    assert pct("vinblastine", "vincristine") > 99.0
    assert pct("vinblastine", "metformin") < 80.0


def test_contributions_add_up_to_the_logit():
    from model.dataset import universe
    from model.features import pair_features
    from model.score import contributions, load_model, logit
    m, u = load_model(), universe()
    x, y = u.rep_for("celecoxib"), u.rep_for("citalopram")
    total = m["full"]["intercept"] + sum(contributions(x, y, m).values())
    assert total == pytest.approx(logit(pair_features(x, y), m["full"]), abs=1e-12)
