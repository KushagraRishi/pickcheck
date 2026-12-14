"""A dry run of the locked test script, on development pairs standing in for the test period.

This checks that model/evaluate.py runs end to end and applies the rules,
without touching any report received on or after 2025-01-01.
"""
import json

import pytest

from model import evaluate as E
from model import faers_pull
from model.dataset import faers_pairs as real_faers_pairs
from model.tests.local_lists import needs_ismp


def test_locked_run_is_refused_without_the_tag(monkeypatch, tmp_path):
    monkeypatch.setattr(faers_pull, "lock_tag_exists", lambda: False)
    with pytest.raises(SystemExit) as e:
        E.run_test(tmp_path / "log.txt", tmp_path / "out.json")
    assert "REFUSED" in str(e.value)
    assert not (tmp_path / "log.txt").exists()


@pytest.fixture(scope="module")
def dry_run(tmp_path_factory):
    """Pretend that a few made-up pairs are the 2025+ pairs."""
    tmp = tmp_path_factory.mktemp("dry")
    fake_primary = [
        # unseen, both names in the universe
        {"id": "atorvastatin|atomoxetinex", "a": "atorvastatin", "b": "atomoxetinex", "ing_a": "atorvastatin", "ing_b": "atomoxetinex", "class": "distinct", "first_received": "20250301"},
        {"id": "ketorolac|ketoconazole", "a": "ketoconazole", "b": "ketorolac", "ing_a": "ketoconazole", "ing_b": "ketorolac", "class": "distinct", "first_received": "20250302"},
        # unseen, a brand outside the universe with a known ingredient
        {"id": "madeupbrand|metformin", "a": "madeupbrand", "b": "metformin", "ing_a": "midazolam", "ing_b": "metformin", "class": "distinct", "first_received": "20250303"},
        # on an expert list: seen, so not in T1, and counted in H3
        {"id": "hydralazine|hydroxyzine", "a": "hydralazine", "b": "hydroxyzine", "ing_a": "hydralazine", "ing_b": "hydroxyzine", "class": "distinct", "first_received": "20250304"},
    ]
    fake_secondary = [
        {"id": "rocuronium|vecuronium", "a": "rocuronium", "b": "vecuronium", "ing_a": "rocuronium", "ing_b": "vecuronium", "class": "distinct", "first_received": "20250401"},
        {"id": "ketorolac|ketoconazole", "a": "ketoconazole", "b": "ketorolac", "ing_a": "ketoconazole", "ing_b": "ketorolac", "class": "distinct", "first_received": "20250402"},
    ]

    def fake(period, label="primary", cls="distinct"):
        if period == "test":
            return fake_primary if label == "primary" else fake_secondary
        return real_faers_pairs(period, label, cls)

    mp = pytest.MonkeyPatch()
    mp.setattr(E, "faers_pairs", fake)
    mp.setattr(faers_pull, "lock_tag_exists", lambda: True)
    out = E.run_test(tmp / "log.txt", tmp / "out.json")
    mp.undo()
    return out, tmp


@needs_ismp
def test_dry_run_builds_the_sets_by_the_rules(dry_run):
    out, _ = dry_run
    t1 = {r["id"] for r in out["rows"]["T1"]}
    t2 = {r["id"] for r in out["rows"]["T2"]}
    assert "hydralazine|hydroxyzine" not in t1              # on an expert list: not unseen
    assert "hydralazine|hydroxyzine" in {r["id"] for r in out["rows"]["T1all"]}
    assert "ketorolac|ketoconazole" in t1 and "ketorolac|ketoconazole" not in t2   # a T1 pair is never also in T2
    assert len(t1) + 1 == len(out["rows"]["T1all"])


@needs_ismp
def test_dry_run_rows_have_ranks_for_every_scorer(dry_run):
    out, _ = dry_run
    for r in out["rows"]["T1"]:
        for s in E.SCORERS:
            assert r[f"{s}_rank_ab"] >= 1 and r[f"{s}_rank_ba"] >= 1
        assert 5000 < r["n_ab"] <= 5206 and 5000 < r["n_ba"] <= 5206


@needs_ismp
def test_dry_run_missing_attributes_are_handled(dry_run):
    out, _ = dry_run
    by = {r["id"]: r for r in out["rows"]["T1"]}
    assert by["madeupbrand|metformin"]["attrs_on"] is True      # brand borrows its ingredient's attributes
    assert by["madeupbrand|metformin"]["in_universe"] is False
    assert by["atorvastatin|atomoxetinex"]["attrs_on"] is False # ingredient unknown: attributes off for this pair


@needs_ismp
def test_dry_run_small_sets_get_no_verdict_and_files_are_written(dry_run):
    out, tmp = dry_run
    status = {v["hypothesis"]: v["status"] for v in out["verdicts"]}
    assert set(status) == {"H1", "H1b", "H2", "H3", "H4", "H5"}
    assert all(s.startswith("NOT TESTABLE") for s in status.values())   # a handful of pairs proves nothing
    text = (tmp / "log.txt").read_text()
    assert "VERDICTS" in text and "T1 PRIMARY" in text and "T2 SECONDARY" in text
    saved = json.loads((tmp / "out.json").read_text())
    assert set(saved) == {"summary", "verdicts", "rows"}


@needs_ismp
def test_dry_run_a_look_alike_ranks_high_for_the_model(dry_run):
    out, _ = dry_run
    r = next(r for r in out["rows"]["T2"] if r["id"] == "rocuronium|vecuronium")
    assert min(r["model_rank_ab"], r["model_rank_ba"]) <= 5
