"""Universe build helpers, the ISMP parser and the download guard."""
import json

import pytest

from model import config, faers_pull, ismp, universe
from model.tests.local_lists import needs_ismp


# --- NDC helpers ---
@pytest.mark.parametrize("form,group", [("INJECTION, POWDER, LYOPHILIZED, FOR SOLUTION", "injection"),
                                        ("TABLET, FILM COATED", "tablet"), ("INJECTABLE, LIPOSOMAL", "injection"),
                                        ("CAPSULE", "capsule"), ("SOLUTION/ DROPS", "solution/ drops")])
def test_form_group(form, group):
    assert universe.form_group(form) == group


@pytest.mark.parametrize("num,unit,expected", [
    ("10", "mg/mL", ["10 mg/ml"]),
    (".05", "mg/d", ["0.05 mg/d"]),
    ("2; .5", "mg/1; mg/1", ["2 mg", "0.5 mg"]),
    ("5000000", "[iU]/1", ["5000000 iu"]),
    ("22.75", "mg/mL", ["22.75 mg/ml"]),
    ("", "", []),
])
def test_strength_tokens(num, unit, expected):
    assert universe.strengths(num, unit) == expected


def test_epc_classes_are_pulled_out_of_pharm_classes():
    text = "G-Protein-linked Receptor Interactions [MoA], GLP-1 Receptor Agonist [EPC], Insulin [CS], Insulin [EPC]"
    assert universe.epc_classes(text) == ["GLP-1 Receptor Agonist", "Insulin"]
    assert universe.epc_classes("") == []


def test_clean_brand():
    assert universe.clean_brand("TOBI Podhaler") == "tobi podhaler"
    assert universe.clean_brand("Urocit-K") == "urocit-k"


HEADER = ("PRODUCTID\tPRODUCTNDC\tPRODUCTTYPENAME\tPROPRIETARYNAME\tPROPRIETARYNAMESUFFIX\tNONPROPRIETARYNAME\t"
          "DOSAGEFORMNAME\tROUTENAME\tSTARTMARKETINGDATE\tENDMARKETINGDATE\tMARKETINGCATEGORYNAME\tAPPLICATIONNUMBER\t"
          "LABELERNAME\tSUBSTANCENAME\tACTIVE_NUMERATOR_STRENGTH\tACTIVE_INGRED_UNIT\tPHARM_CLASSES\tDEASCHEDULE\t"
          "NDC_EXCLUDE_FLAG\tLISTING_RECORD_CERTIFIED_THROUGH")


def ndc_row(ptype, prop, nonprop, form, route, cat, substance, num, unit, classes=""):
    return "\t".join(["id", "ndc", ptype, prop, "", nonprop, form, route, "", "", cat, "", "lab", substance, num, unit,
                      classes, "", "N", ""])


@pytest.fixture()
def tiny_universe(tmp_path):
    rows = [
        HEADER,
        ndc_row("HUMAN PRESCRIPTION DRUG", "Cardizem", "diltiazem hydrochloride", "TABLET", "ORAL", "NDA",
                "DILTIAZEM HYDROCHLORIDE", "30", "mg/1", "Calcium Channel Blocker [EPC]"),
        ndc_row("HUMAN PRESCRIPTION DRUG", "Diltiazem Hydrochloride", "diltiazem hydrochloride", "INJECTION, SOLUTION",
                "INTRAVENOUS", "ANDA", "DILTIAZEM HYDROCHLORIDE", "5", "mg/mL", "Calcium Channel Blocker [EPC]"),
        ndc_row("HUMAN PRESCRIPTION DRUG", "Vecuronium Bromide", "vecuronium bromide", "INJECTION, POWDER, FOR SOLUTION",
                "INTRAVENOUS", "ANDA", "VECURONIUM BROMIDE", "10", "mg/1", "Nondepolarizing Neuromuscular Blocker [EPC]"),
        ndc_row("HUMAN OTC DRUG", "Advil", "ibuprofen", "TABLET", "ORAL", "OTC", "IBUPROFEN", "200", "mg/1"),
        ndc_row("HUMAN PRESCRIPTION DRUG", "Oxy", "oxygen", "GAS", "RESPIRATORY (INHALATION)", "UNAPPROVED MEDICAL GAS",
                "OXYGEN", "99", "L/100L"),
        ndc_row("HUMAN PRESCRIPTION DRUG", "Multi", "a, b, c, d", "TABLET", "ORAL", "NDA", "A; B; C; D", "1; 1; 1; 1",
                "mg/1; mg/1; mg/1; mg/1"),
    ]
    p = tmp_path / "product.txt"
    p.write_text("\n".join(rows) + "\n", encoding="latin-1")
    return universe.build(p)


def test_universe_keeps_prescription_drugs_only(tiny_universe):
    names = {r["name"] for r in tiny_universe["names"]}
    assert names == {"cardizem", "diltiazem", "vecuronium"}
    assert tiny_universe["counts"] == {"names": 3, "generic": 2, "brand": 1}
    assert tiny_universe["source"]["products"] == 3


def test_universe_generic_row_gathers_all_its_products(tiny_universe):
    row = next(r for r in tiny_universe["names"] if r["name"] == "diltiazem")
    assert row["kind"] == "generic"
    assert row["strengths"] == ["30 mg", "5 mg/ml"]
    assert row["forms"] == ["injection", "tablet"]
    assert row["routes"] == ["intravenous", "oral"]
    assert row["epc"] == ["Calcium Channel Blocker"]
    assert row["inj"] is True and row["products"] == 2


def test_universe_brand_row_has_only_its_own_products(tiny_universe):
    row = next(r for r in tiny_universe["names"] if r["name"] == "cardizem")
    assert row["kind"] == "brand" and row["generics"] == ["diltiazem"]
    assert row["strengths"] == ["30 mg"] and row["inj"] is False


def test_a_proprietary_name_that_repeats_the_generic_is_not_a_brand(tiny_universe):
    assert "vecuronium bromide" not in {r["name"] for r in tiny_universe["names"]}


def test_committed_universe_is_consistent():
    u = json.loads((config.OUT / "universe.json").read_text())
    rows = u["names"]
    assert len(rows) == u["counts"]["names"] == u["counts"]["generic"] + u["counts"]["brand"]
    assert len(rows) > 5000
    keys = [universe.key(r["name"]) for r in rows]
    assert len(set(keys)) == len(keys)            # no two names with the same letters
    by = {r["name"]: r for r in rows}
    assert by["vecuronium"]["inj"] and "Nondepolarizing Neuromuscular Blocker" in by["vecuronium"]["epc"]
    assert by["midazolam"]["inj"]
    assert all(r["kind"] in ("generic", "brand") for r in rows)
    assert all(r["generics"] for r in rows)


# --- ISMP parser ---
def test_ismp_clean_cell():
    assert ismp.clean_cell("acetaZOLAMIDE") == "acetazolamide"
    assert ismp.clean_cell("Allegra Anti-Itch Cream\n(diphenhydrAMINE/allantoin)") == "allegra anti-itch cream"
    assert ismp.clean_cell("Cabenuva*") == "cabenuva"
    assert ismp.clean_cell("Capadex [non-US product]") == "capadex"
    assert ismp.clean_cell("Betadine (with providone-\niodine)") == "betadine"


def test_ismp_brand_flag_follows_the_capital_letter_rule():
    assert ismp.is_brand_cell("Accupril") is True
    assert ismp.is_brand_cell("acetaZOLAMIDE") is False
    assert ismp.is_brand_cell("ALPRAZolam") is False
    assert ismp.is_brand_cell("Cabenuva*") is True


def test_ismp_rows_to_pairs_removes_mirror_rows_and_self_pairs():
    rows = [("Aciphex", "Accupril"), ("Accupril", "Aciphex"), ("Afrin (oxymetazoline)", "Afrin (saline)"),
            ("Cabenuva*", "cabotegravir*"), ("ALfentanil", "fentaNYL")]
    out = ismp.rows_to_pairs(rows)
    assert [(p["a"], p["b"]) for p in out] == [("accupril", "aciphex"), ("alfentanil", "fentanyl"),
                                               ("cabenuva", "cabotegravir")]
    assert out[2]["new_2024"] is True and out[2]["a_brand"] is True and out[2]["b_brand"] is False


@needs_ismp
def test_committed_ismp_table():
    d = json.loads((config.OUT / "ismp_confused_pairs.json").read_text())
    ids = {(p["a"], p["b"]) for p in d["pairs"]}
    assert len(ids) == len(d["pairs"]) > 400
    assert ("hydralazine", "hydroxyzine") in ids
    assert ("celebrex", "celexa") in ids or ("celebrex", "cerebyx") in ids
    assert not any("vecuronium" in p["a"] or "vecuronium" in p["b"] for p in d["pairs"])
    assert all(p["a"] < p["b"] for p in d["pairs"])


# --- the download guard: the technical half of the lock ---
def test_dev_period_ends_before_the_test_period_starts():
    assert faers_pull.period_range("dev") == ("20040101", "20241231")
    assert faers_pull.period_range("test")[0] == "20250101"
    assert config.DEV_END < config.TEST_START


def test_dev_urls_never_reach_past_2024():
    url = faers_pull.build_url("PRODUCT NAME CONFUSION", *faers_pull.period_range("dev"), skip=0)
    assert "receivedate:[20040101+TO+20241231]" in url
    assert 'reactionmeddrapt.exact:"PRODUCT+NAME+CONFUSION"' in url
    for s, e in faers_pull.year_slices(*faers_pull.period_range("dev")):
        assert e <= "20241231"


def test_year_slices_cover_the_range_without_gaps():
    sl = faers_pull.year_slices("20230615", "20241231")
    assert sl == [("20230615", "20231231"), ("20240101", "20241231")]


def test_test_period_download_is_refused_without_the_lock_tag(monkeypatch, tmp_path):
    monkeypatch.setattr(faers_pull, "lock_tag_exists", lambda: False)
    with pytest.raises(SystemExit) as e:
        faers_pull.pull("test", ["PRODUCT NAME CONFUSION"], cache_root=tmp_path)
    assert "REFUSED" in str(e.value)
    assert not any(tmp_path.rglob("*.json"))      # nothing was downloaded


def test_committed_dev_pair_tables_hold_nothing_from_2025():
    for label in ("primary", "secondary"):
        d = json.loads((config.OUT / f"faers_pairs_dev_{label}.json").read_text())
        assert d["meta"]["received_to"] <= "20241231"
        assert all(p["last_received"] <= "20241231" for p in d["pairs"])
        assert d["counts"]["unique_pairs"] == len(d["pairs"])
