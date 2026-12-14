"""Checks on the saved results of the locked test (no download, no re-ranking).

They make sure the saved numbers, the verdicts and the results page agree
with each other and with the rules of the pre-registration.
"""
import json
import re

import numpy as np
import pytest

from model import config
from model import evaluate as E
from model.dataset import expert_pairs, faers_pairs
from model.tests.local_lists import needs_ismp

RESULTS = config.OUT / "test_2025_results.json"
pytestmark = pytest.mark.skipif(not RESULTS.exists(), reason="the locked test has not been run yet")


@pytest.fixture(scope="module")
def saved():
    return json.loads(RESULTS.read_text())


@pytest.fixture(scope="module")
def sets():
    return E.build_test_sets()


def best(r, s):
    return min(r[f"{s}_rank_ab"], r[f"{s}_rank_ba"])


def test_test_period_tables_hold_only_reports_from_2025_on():
    for label in ("primary", "secondary"):
        d = json.loads((config.OUT / f"faers_pairs_test_{label}.json").read_text())
        assert d["meta"]["received_from"] >= "20250101"
        assert all(p["first_received"] >= "20250101" for p in d["pairs"])


def test_dev_and_test_tables_do_not_overlap_in_time():
    dev = json.loads((config.OUT / "faers_pairs_dev_primary.json").read_text())
    test = json.loads((config.OUT / "faers_pairs_test_primary.json").read_text())
    assert dev["meta"]["received_to"] < test["meta"]["received_from"]


@needs_ismp
def test_t1_pairs_are_unseen(saved):
    seen = {p["id"] for p in expert_pairs()} | {p["id"] for p in faers_pairs("dev", "primary")} \
        | {p["id"] for p in faers_pairs("dev", "secondary")}
    t1 = {r["id"] for r in saved["rows"]["T1"]}
    assert t1 and not (t1 & seen)
    assert not ({r["id"] for r in saved["rows"]["T2"]} & seen)


def test_t1_and_t2_do_not_share_pairs(saved):
    assert not ({r["id"] for r in saved["rows"]["T1"]} & {r["id"] for r in saved["rows"]["T2"]})
    assert not ({r["id"] for r in saved["rows"]["T1all"]} & {r["id"] for r in saved["rows"]["T2"]})


@needs_ismp
def test_saved_rows_match_the_sets_built_from_the_tables(saved, sets):
    for tag in ("T1", "T1all", "T2"):
        assert [r["id"] for r in saved["rows"][tag]] == [p["id"] for p in sets[tag]]


def test_no_same_ingredient_pair_is_in_a_test_set(saved):
    same = {p["id"] for label in ("primary", "secondary") for p in faers_pairs("test", label, cls="same_ingredient")}
    for tag in ("T1", "T1all", "T2"):
        assert not ({r["id"] for r in saved["rows"][tag]} & same)


@needs_ismp
def test_verdicts_recompute_from_the_saved_rows(saved, sets):
    again = E.hypothesis_verdicts(saved["rows"]["T1"], saved["rows"]["T2"], sets["inj_ids"], sets["h3_flags"])
    assert [(v["hypothesis"], v["status"], v["n"]) for v in again] == \
           [(v["hypothesis"], v["status"], v["n"]) for v in saved["verdicts"]]
    assert [v["detail"] for v in again] == [v["detail"] for v in saved["verdicts"]]


def test_summaries_recompute_from_the_saved_rows(saved):
    for tag in ("T1", "T2"):
        again = E.summarize(saved["rows"][tag])
        for scorer in E.SCORERS:
            for metric in ("hit@10", "mrp"):
                assert list(again["scorers"][scorer][metric]) == pytest.approx(saved["summary"][tag]["scorers"][scorer][metric])


def test_the_log_states_the_same_verdicts(saved):
    log = (config.LOGS / "confusion-test-2025.txt").read_text()
    for v in saved["verdicts"]:
        assert f"{v['hypothesis']}: {v['status']}  (n = {v['n']})" in log


def test_every_rank_is_within_the_candidate_count(saved):
    for tag in ("T1", "T1all", "T2"):
        for r in saved["rows"][tag]:
            for s in E.SCORERS:
                assert 1 <= r[f"{s}_rank_ab"] <= r["n_ab"]
                assert 1 <= r[f"{s}_rank_ba"] <= r["n_ba"]


@needs_ismp
def test_pairs_without_attributes_were_scored_on_names_only(saved, sets):
    # baselines never use attributes; for attribute-less pairs the name-only fit and the full fit may still
    # differ (they are two fits), but the flag must match what the universe knows
    from model.dataset import universe
    uni = universe()
    by_id = {p["id"]: p for p in sets["T1"] + sets["T2"]}
    for r in saved["rows"]["T1"] + saved["rows"]["T2"]:
        p = by_id[r["id"]]
        known = uni.rep_for(p["a"], p["ing_a"]).known and uni.rep_for(p["b"], p["ing_b"]).known
        assert r["attrs_on"] == known


# --- the results page must say what the data says ---
@pytest.fixture(scope="module")
def page():
    return (config.ROOT / "docs" / "CONFUSION-RESULTS.md").read_text()


def test_page_reports_every_verdict_as_printed(saved, page):
    for v in saved["verdicts"]:
        status = v["status"].split()[0]
        assert re.search(rf"\\*\\*{v['hypothesis']}\\*\\* \\|.*\\| \\*\\*{status}\\*\\* \\| {v['n']} \\|", page), v["hypothesis"]


def test_page_headline_counts_match(saved, page):
    t1 = saved["rows"]["T1"]
    hits = {s: sum(best(r, s) <= 10 for r in t1) for s in E.SCORERS}
    assert f"**{hits['model']} of {len(t1)}**" in page
    assert f"**{hits['kd_combined']} of {len(t1)}**" in page
    assert f"({hits['poca_style']} of {len(t1)})" in page
    t2 = saved["rows"]["T2"]
    assert f"({sum(best(r, 'model') <= 10 for r in t2)} of {len(t2)})" in page


def test_page_h1_numbers_match(saved, page):
    d = saved["summary"]["T1"]["diff_model_minus"]
    v, lo, hi = (100 * x for x in d["kd_combined"]["mrp"])
    assert f"{v:+.1f} points [{lo:+.1f}, {hi:+.1f}]" in page
    v, lo, hi = (100 * x for x in d["poca_style"]["mrp"])
    assert f"{v:+.1f} points [{lo:+.1f}, {hi:+.1f}]" in page
    v, lo, hi = (100 * x for x in d["kd_combined"]["hit@10"])
    assert f"{v:+.1f} points [{lo:+.1f}, {hi:+.1f}]" in page


@needs_ismp
def test_page_h2_h3_h4_h5_numbers_match(saved, sets, page):
    v, lo, hi = (100 * x for x in saved["summary"]["H2 pooled"]["diff_model_minus"]["model_name_only"]["mrp"])
    assert f"+{v:.1f} points [+{lo:.1f}, +{hi:.1f}]" in page
    flags = sets["h3_flags"]
    v, lo, hi = E.bootstrap_ci(flags)
    assert f"{int(flags.sum())} of them ({100*v:.1f}% [{100*lo:.1f}, {100*hi:.1f}])" in page
    v, lo, hi = (100 * x for x in saved["summary"]["H4 injectable"]["diff_model_minus"]["kd_combined"]["mrp"])
    assert f"+{v:.1f} points [+{lo:.1f}, +{hi:.1f}] against kd_combined" in page
    v, lo, hi = (100 * x for x in saved["summary"]["T2"]["diff_model_minus"]["kd_combined"]["mrp"])
    assert f"+{v:.1f} [+{lo:.1f}, +{hi:.1f}] against kd_combined" in page


def test_page_says_the_main_test_failed(page):
    assert "five passed and one failed" in page
    assert "H1 failed" in page


def test_page_names_the_lock_commit(page):
    assert "7483524b0ea2cc83b8c32a11628f996a305462d7" in page and "prereg-lock-2025" in page


def test_frozen_files_are_unchanged():
    import hashlib
    for line in (config.OUT / "FROZEN.sha256").read_text().splitlines():
        digest, path = line.split()
        if path == "data/confusion/ismp_confused_pairs.json" and not (config.ROOT / path).exists():
            continue  # ISMP's list is local only; its hash is checked wherever it is present
        assert hashlib.sha256((config.ROOT / path).read_bytes()).hexdigest() == digest, path
