"""Spelling and sound measures, checked against values printed in the papers.

Table 2 and Table 4 of Kondrak and Dorr, "Identification of Confusable Drug
Names: A New Approach and Evaluation Methodology", COLING 2004
(https://aclanthology.org/C04-1137/).
"""
import math

import pytest

from model import features as F
from model import phonetics as ph

# (pair, EDIT, NED, LCSR, BIGRAM, TRIGRAM-2B, SOUNDEX, EDITEX, BI-SIM, TRI-SIM, PREFIX)
TABLE2 = [
    (("zantac", "xanax"), 3, 0.500, 0.500, 0.222, 0.000, 3, 5, 0.417, 0.333, 0.000),
    (("zantac", "contac"), 2, 0.333, 0.667, 0.600, 0.333, 1, 2, 0.583, 0.500, 0.000),
    (("xanax", "contac"), 4, 0.667, 0.333, 0.000, 0.000, 3, 7, 0.250, 0.167, 0.000),
]


@pytest.mark.parametrize("row", TABLE2, ids=lambda r: "/".join(r[0]))
class TestKondrakDorrTable2:
    def test_edit(self, row):
        (a, b), edit = row[0], row[1]
        assert F.levenshtein(a, b) == edit

    def test_ned(self, row):
        (a, b), ned = row[0], row[2]
        assert round(F.levenshtein(a, b) / max(len(a), len(b)), 3) == ned

    def test_lcsr(self, row):
        (a, b), lcsr = row[0], row[3]
        assert round(F.lcs_len(a, b) / max(len(a), len(b)), 3) == lcsr

    def test_bigram(self, row):
        (a, b), v = row[0], row[4]
        assert round(F.ngram_dice(a, b, 2), 3) == v

    def test_trigram_2b(self, row):
        (a, b), v = row[0], row[5]
        assert round(F.ngram_dice(a, b, 3, 2), 3) == v

    def test_soundex(self, row):
        (a, b), v = row[0], row[6]
        assert F.levenshtein(ph.soundex(a), ph.soundex(b)) == v

    def test_editex(self, row):
        (a, b), v = row[0], row[7]
        assert F.editex(a, b) == v

    def test_bisim(self, row):
        (a, b), v = row[0], row[8]
        assert round(F.nsim(a, b, 2), 3) == v

    def test_trisim(self, row):
        (a, b), v = row[0], row[9]
        assert round(F.nsim(a, b, 3), 3) == v

    def test_prefix(self, row):
        (a, b), v = row[0], row[10]
        assert F.common_prefix(a, b) / max(len(a), len(b)) == v


# Table 4: the 8 names most similar to Toradol by BI-SIM.
TABLE4 = [("tramadol", 0.6875), ("tobradex", 0.6250), ("torecan", 0.5714), ("stadol", 0.5714),
          ("torsemide", 0.5000), ("theraflu", 0.5000), ("tegretol", 0.5000), ("taxol", 0.5000)]


@pytest.mark.parametrize("name,score", TABLE4)
def test_bisim_toradol_table4(name, score):
    assert round(F.nsim("toradol", name, 2), 4) == score


def test_bisim_orders_toradol_neighbours_like_the_paper():
    scores = [F.nsim("toradol", n, 2) for n, _ in TABLE4]
    assert scores == sorted(scores, reverse=True)


# --- properties the paper states for n-gram similarity ---
def test_nsim_is_one_only_for_identical_words():
    assert F.nsim("xanex", "xanex", 2) == 1.0
    assert F.nsim("xanex", "nexan", 2) < 1.0      # all bigrams shared, still not identical
    assert F.ngram_dice("xanex", "nexan", 2) == 1.0   # the flaw of plain bigrams the paper points out


def test_bigram_dice_fails_on_verelan_virilon_but_bisim_does_not():
    assert F.ngram_dice("verelan", "virilon", 2) == 0.0   # the paper's example
    assert F.nsim("verelan", "virilon", 2) > 0.5


def test_nsim_zero_when_no_letter_is_shared():
    assert F.nsim("abc", "xyz", 2) == 0.0


def test_unisim_equals_lcsr():
    for a, b in [("amaryl", "amikin"), ("benadryl", "cardura"), ("zantac", "contac")]:
        assert F.nsim(a, b, 1) == F.lcs_len(a, b) / max(len(a), len(b))


def test_nsim_first_letter_counts_more():
    # same letters changed, once at the start and once in the middle
    assert F.nsim("zantac", "xantac", 2) < F.nsim("zantac", "zaxtac", 2)


@pytest.mark.parametrize("a,b", [("celebrex", "celexa"), ("hydroxyzine", "hydralazine"), ("a", "ab"), ("abc", "abc")])
def test_measures_are_symmetric(a, b):
    assert F.levenshtein(a, b) == F.levenshtein(b, a)
    assert F.damerau(a, b) == F.damerau(b, a)
    assert F.lcs_len(a, b) == F.lcs_len(b, a)
    assert F.nsim(a, b, 2) == F.nsim(b, a, 2)
    assert F.nsim(a, b, 3) == F.nsim(b, a, 3)
    assert F.editex(a, b) == F.editex(b, a)
    assert F.ngram_dice(a, b, 2) == F.ngram_dice(b, a, 2)


# --- edit distances ---
@pytest.mark.parametrize("a,b,d", [("kitten", "sitting", 3), ("flaw", "lawn", 2), ("", "abc", 3), ("abc", "", 3),
                                   ("abc", "abc", 0), ("saturday", "sunday", 3)])
def test_levenshtein_known_values(a, b, d):
    assert F.levenshtein(a, b) == d


@pytest.mark.parametrize("a,b,d", [("abcd", "acbd", 1), ("ca", "abc", 3), ("ab", "ba", 1), ("", "ab", 2),
                                   ("kitten", "sitting", 3)])
def test_damerau_known_values(a, b, d):
    assert F.damerau(a, b) == d


def test_damerau_never_above_levenshtein():
    for a, b in [("hydroxyzine", "hydralazine"), ("metformin", "metronidazole"), ("ab", "ba")]:
        assert F.damerau(a, b) <= F.levenshtein(a, b)


@pytest.mark.parametrize("a,b,n", [("abcbdab", "bdcaba", 4), ("abc", "xyz", 0), ("", "abc", 0), ("abc", "abc", 3)])
def test_lcs_known_values(a, b, n):
    assert F.lcs_len(a, b) == n


def test_prefix_and_suffix():
    assert F.common_prefix("hydroxyzine", "hydralazine") == 4
    assert F.common_suffix("hydroxyzine", "hydralazine") == 4
    assert F.common_prefix("abc", "xbc") == 0
    assert F.common_suffix("abc", "abc") == 3
    assert F.common_prefix("", "abc") == 0


# --- Jaro and Jaro-Winkler (Winkler 1990 examples) ---
@pytest.mark.parametrize("a,b,jw", [("martha", "marhta", 0.9611), ("dixon", "dicksonx", 0.8133),
                                    ("dwayne", "duane", 0.8400)])
def test_jaro_winkler_known_values(a, b, jw):
    assert round(F.jaro_winkler(a, b), 4) == jw


@pytest.mark.parametrize("a,b,j", [("martha", "marhta", 0.9444), ("dixon", "dicksonx", 0.7667), ("abc", "xyz", 0.0)])
def test_jaro_known_values(a, b, j):
    assert round(F.jaro(a, b), 4) == j


def test_jaro_edge_cases():
    assert F.jaro("", "") == 1.0
    assert F.jaro("", "a") == 0.0
    assert F.jaro_winkler("abc", "abc") == 1.0


# --- Soundex and Editex ---
@pytest.mark.parametrize("name,code", [("zantac", "z532"), ("xanax", "x520"), ("contac", "c532"),
                                       ("robert", "r163"), ("rupert", "r163"), ("", "0000")])
def test_soundex_codes(name, code):
    assert ph.soundex(name) == code


def test_editex_same_group_costs_one_other_costs_two():
    assert F.editex("b", "p") == 1      # same group
    assert F.editex("b", "x") == 2      # different groups
    assert F.editex("a", "a") == 0


def test_editex_doubled_letter_is_free_to_drop():
    assert F.editex("ll", "l") == 0
    assert F.editex("celebrex", "cellebrex") == 0


def test_editex_h_and_w_rule_as_published():
    # Zobel and Dart: d(a, b) = 1 when a is h or w and a != b, where a is the
    # letter BEFORE the dropped one. So dropping a letter after h or w costs 1.
    assert F.editex("ha", "h") == 1
    assert F.editex("wa", "w") == 1
    assert F.editex("ta", "t") == 2


# --- letter-to-sound rules ---
@pytest.mark.parametrize("name,phon", [
    ("zantac", "zantak"), ("xanax", "zanaks"), ("phenytoin", "fenitoin"), ("celebrex", "selebreks"),
    ("chlorpromazine", "klorpromazin"), ("quinine", "kwinin"), ("morphine", "morfin"),
    ("cyclosporine", "siklosporin"), ("gemcitabine", "Jemsitabin"), ("oxycodone", "oksikodon"),
    ("thiamine", "Tiamin"), ("accupril", "akupril"), ("knight", "nigt"),
])
def test_phoneme_transcription(name, phon):
    assert ph.phonemes(name) == phon


def test_xanax_and_zantac_start_with_the_same_sound():
    # The paper's motivating pair: they look different and sound alike.
    assert ph.phonemes("xanax")[0] == ph.phonemes("zantac")[0] == "z"


def test_every_phoneme_has_features():
    for name in ["hydroxyzine", "vecuronium", "dexmedetomidine", "quetiapine", "whey", "yervoy", "jakafi"]:
        for c in ph.phonemes(name):
            assert c in ph.PHONEME_INDEX


@pytest.mark.parametrize("name,code", [("knight", "NT"), ("xanax", "SNKS"), ("zantac", "SNTK"),
                                       ("phone", "FN"), ("hydroxyzine", "HTRKSSN"), ("chlorpromazine", "KLRPRMSN")])
def test_metaphone_style_key(name, code):
    assert ph.metaphone(name) == code


def test_metaphone_same_key_for_sound_alikes():
    assert ph.metaphone("celebrex") == ph.metaphone("selebreks")
    assert ph.metaphone("fenitoin") == ph.metaphone("phenytoin")


def test_rule_engine_first_match_wins_and_skips_unknown():
    rules = ph.compile_rules([["ab", "X"], ["a", "A"], ["b", "B"]])
    assert ph.apply_rules("abab", rules) == "XX"
    assert ph.apply_rules("ba?a", rules) == "BAA"


# --- ALINE ---
def idx(word):
    return [ph.PHONEME_INDEX[c] for c in ph.phonemes(word)]


def test_aline_delta_is_zero_on_the_diagonal_and_symmetric():
    n = len(ph.PHONEME_ORDER)
    for i in range(n):
        assert ph.DELTA[i][i] == 0.0
        for j in range(n):
            assert ph.DELTA[i][j] == ph.DELTA[j][i]


def test_aline_feature_distances_follow_kondrak_2000():
    d = lambda p, q: ph.DELTA[ph.PHONEME_INDEX[p]][ph.PHONEME_INDEX[q]]
    assert d("p", "b") == 10.0                      # voice only: salience 10
    assert d("m", "b") == 10.0                      # nasal only: salience 10
    assert d("p", "k") == pytest.approx(16.0)       # place 1.0 vs 0.6, salience 40
    assert d("p", "f") == pytest.approx(0.2 * 50 + 0.05 * 40)  # manner and place
    assert d("s", "z") < d("s", "k")                # a voicing change is smaller than stop vs fricative


def test_aline_identical_word_scores_its_self_score():
    for w in ["zantac", "vecuronium", "midazolam"]:
        p = idx(w)
        assert F.aline_score(p, p) == F.aline_self(p)


def test_aline_self_score_formula():
    # consonant = 35, vowel = 35 - 2 * 10 = 15  ->  "zantak": 4 consonants, 2 vowels
    assert F.aline_self(idx("zantac")) == 4 * 35 + 2 * 15


def test_aline_is_symmetric():
    for a, b in [("zantac", "xanax"), ("celebrex", "cerebyx"), ("vecuronium", "versed")]:
        assert F.aline_score(idx(a), idx(b)) == F.aline_score(idx(b), idx(a))


def test_aline_sound_alikes_beat_unrelated_names():
    zx = F.aline_score(idx("zantac"), idx("xanax"))
    zv = F.aline_score(idx("zantac"), idx("morphine"))
    assert zx > zv


def test_aline_xanax_zantac_closer_by_sound_than_by_spelling():
    # ALINE normalised vs edit similarity on the paper's motivating pair
    a, b = F.Rep("xanax"), F.Rep("zantac")
    v = dict(zip(F.NAME_FEATURES, F.name_features(a, b)))
    assert v["aline"] > v["edit_sim"]


def test_aline_empty_is_zero_and_never_negative():
    assert F.aline_score([], idx("abc")) == 0.0
    assert F.aline_score(idx("pt"), idx("ae")) >= 0.0
