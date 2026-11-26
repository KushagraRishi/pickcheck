"""The descriptive extras: neighbours and the vecuronium question."""
import pytest

from model import report
from model.score import load_model, neighbors, percentile, sigmoid


@pytest.fixture(scope="module")
def model():
    return load_model()


def test_top_neighbors_are_sorted_and_leave_out_the_query(model):
    top = report.top_neighbors("hydroxyzine", model, 10)
    assert len(top) == 10
    assert "hydroxyzine" not in [n for n, _ in top]
    scores = [s for _, s in top]
    assert scores == sorted(scores, reverse=True)
    assert "hydralazine" in [n for n, _ in top]


def test_python_and_report_neighbours_agree(model):
    a = [n for n, _ in report.top_neighbors("vecuronium", model, 10)]
    b = [n for n, _ in neighbors("vecuronium", model, 10)[0]]
    assert set(a) == set(b)


def test_versed_with_midazolam_attributes_finds_vecuronium_in_the_top_ten(model):
    r = report.rank_of("versed", "vecuronium", model, "midazolam")
    assert r["model"] <= 10
    assert r["kd_combined"] > 100 and r["poca_style"] > 100     # the published measures do not
    plain = report.rank_of("versed", "vecuronium", model)
    assert r["model"] < plain["model"]                          # the product attributes are what moves it


def test_midazolam_to_vecuronium_is_far_down_for_name_only_methods(model):
    r = report.rank_of("midazolam", "vecuronium", model)
    assert r["model"] < 200 < 1000 < r["kd_combined"]


def test_sigmoid_and_percentile_helpers(model):
    assert sigmoid(0) == 0.5
    assert 0 <= percentile(0.0, model) <= 100
