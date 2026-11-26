"""The feature vector, the attribute features and the baselines."""
import pytest

from model import features as F
from model.names import key


def feats(a, b, attrs_a=None, attrs_b=None, use=True):
    return dict(zip(F.FEATURES, F.pair_features(F.Rep(a, attrs_a), F.Rep(b, attrs_b), use)))


INJ10 = {"strengths": ["10 mg/ml", "20 mg"], "forms": ["injection"], "routes": ["intravenous"],
         "epc": ["Nondepolarizing Neuromuscular Blocker"], "inj": True}
INJ10B = {"strengths": ["10 mg/ml"], "forms": ["injection", "solution"], "routes": ["intravenous", "intramuscular"],
          "epc": ["Benzodiazepine"], "inj": True}
TAB = {"strengths": ["10 mg", "25 mg"], "forms": ["tablet"], "routes": ["oral"], "epc": ["Antihistamine"], "inj": False}


def test_feature_vector_has_the_documented_length_and_order():
    v = F.pair_features(F.Rep("a b c"), F.Rep("abd"))
    assert len(v) == len(F.FEATURES) == 28
    assert F.FEATURES[:20] == F.NAME_FEATURES and F.FEATURES[20:] == F.ATTR_FEATURES


def test_identical_names_score_one_on_every_similarity():
    v = feats("midazolam", "Midazolam")
    for f in ["edit_sim", "damerau_sim", "jaro_winkler", "bisim", "trisim", "lcsr", "prefix", "suffix",
              "first_match", "last_match", "bigram_dice", "trigram_2b", "aline", "editex_sim", "soundex_sim",
              "metaphone_match", "metaphone_sim"]:
        assert v[f] == pytest.approx(1.0), f
    assert v["len_diff"] == 0.0


def test_all_name_features_are_between_zero_and_one():
    for a, b in [("vecuronium", "versed"), ("hydroxyzine", "hydralazine"), ("a b", "zzzzzzzzzzzz"), ("xy", "yx")]:
        for name, value in zip(F.NAME_FEATURES, F.name_features(F.Rep(a), F.Rep(b))):
            assert 0.0 <= value <= 1.0, (a, b, name, value)


def test_pair_order_does_not_matter():
    for a, b in [("vecuronium", "versed"), ("celebrex", "celexa"), ("dwayne", "duane"), ("martha", "marhta")]:
        assert F.pair_features(F.Rep(a), F.Rep(b)) == F.pair_features(F.Rep(b), F.Rep(a))


def test_key_keeps_letters_only():
    assert key("Toprol-XL 25") == "toprolxl"
    assert key("insulin aspart") == "insulinaspart"
    assert key("68Ga-DOTATATE") == "gadotatate"


def test_hydroxyzine_hydralazine_values():
    v = feats("hydroxyzine", "hydralazine")
    assert v["prefix"] == pytest.approx(4 / 11)
    assert v["prefix_cap4"] == 1.0
    assert v["suffix_cap4"] == 1.0
    assert v["len_diff"] == 0.0
    assert v["first_match"] == 1.0 and v["last_match"] == 1.0
    assert v["edit_sim"] == pytest.approx(1 - 3 / 11)


def test_len_diff_and_caps():
    v = feats("abcdefgh", "abcd")
    assert v["len_diff"] == 0.5
    assert v["prefix"] == 0.5 and v["prefix_cap4"] == 1.0
    v = feats("abxxxx", "abyyyy")
    assert v["prefix_cap4"] == 0.5


def test_empty_name_gives_zero_vector():
    assert F.name_features(F.Rep(""), F.Rep("abc")) == [0.0] * 20
    assert F.name_features(F.Rep("123"), F.Rep("456")) == [0.0] * 20


# --- attributes ---
def test_attributes_are_zero_when_either_side_is_unknown():
    v = feats("vecuronium", "versed", INJ10, None)
    assert all(v[f] == 0.0 for f in F.ATTR_FEATURES)
    v = feats("vecuronium", "versed", None, None)
    assert all(v[f] == 0.0 for f in F.ATTR_FEATURES)


def test_attributes_can_be_switched_off():
    v = feats("vecuronium", "midazolam", INJ10, INJ10B, use=False)
    assert all(v[f] == 0.0 for f in F.ATTR_FEATURES)


def test_shared_strength_form_route_and_injectable():
    v = feats("vecuronium", "midazolam", INJ10, INJ10B)
    assert v["strength_same"] == 1.0          # both have 10 mg/ml
    assert v["strength_num_same"] == 1.0
    assert v["form_same"] == 1.0 and v["form_jaccard"] == 0.5
    assert v["route_same"] == 1.0 and v["route_jaccard"] == 0.5
    assert v["epc_same"] == 0.0               # different drug classes
    assert v["both_injectable"] == 1.0


def test_strength_number_can_match_when_the_unit_differs():
    v = feats("vecuronium", "hydroxyzine", INJ10, TAB)
    assert v["strength_same"] == 0.0          # "10 mg/ml" is not "10 mg"
    assert v["strength_num_same"] == 1.0      # but both labels say 10
    assert v["form_same"] == 0.0 and v["route_same"] == 0.0 and v["both_injectable"] == 0.0


def test_same_class():
    v = feats("a", "b", TAB, dict(TAB, strengths=["5 mg"]))
    assert v["epc_same"] == 1.0 and v["strength_same"] == 0.0 and v["form_jaccard"] == 1.0


def test_jaccard_of_two_empty_sets_is_zero():
    empty = {"strengths": [], "forms": [], "routes": [], "epc": [], "inj": False}
    v = feats("abc", "abd", empty, empty)
    assert all(v[f] == 0.0 for f in F.ATTR_FEATURES)


# --- baselines ---
def test_baseline_edit_is_normalised_edit_similarity():
    v = F.pair_features(F.Rep("zantac"), F.Rep("xanax"))
    assert F.baseline_edit(v) == 0.5


def test_poca_style_baseline_is_mean_of_spelling_and_sound():
    v = F.pair_features(F.Rep("zantac"), F.Rep("xanax"))
    d = dict(zip(F.FEATURES, v))
    assert F.baseline_poca_style(v) == pytest.approx(0.5 * (d["bisim"] + d["trisim"]) / 2 + 0.5 * d["aline"])


def test_kd_combined_is_mean_of_prefix_edit_bisim_aline():
    v = F.pair_features(F.Rep("toradol"), F.Rep("tramadol"))
    d = dict(zip(F.FEATURES, v))
    assert F.baseline_kd_combined(v) == pytest.approx((d["prefix"] + d["edit_sim"] + d["bisim"] + d["aline"]) / 4)


def test_baselines_ignore_product_attributes():
    x = F.pair_features(F.Rep("vecuronium", INJ10), F.Rep("midazolam", INJ10B))
    y = F.pair_features(F.Rep("vecuronium"), F.Rep("midazolam"))
    for fn in F.BASELINES.values():
        assert fn(x) == fn(y)


def test_baselines_are_one_for_identical_names():
    v = F.pair_features(F.Rep("abcde"), F.Rep("abcde"))
    for name, fn in F.BASELINES.items():
        assert fn(v) == pytest.approx(1.0), name
