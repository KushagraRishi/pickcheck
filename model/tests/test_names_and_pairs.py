"""Name cleaning and the pair-extraction rule, on small made-up reports."""
import pytest

from model import pairs
from model.names import clean_reported_name, normalize_name, normalize_substance


# --- salt removal (port of src/core/normalize.ts) ---
@pytest.mark.parametrize("text,expected", [
    ("Midazolam Hydrochloride", "midazolam"),
    ("METOPROLOL SUCCINATE", "metoprolol"),
    ("potassium chloride", "potassium chloride"),      # the salt word is the drug
    ("magnesium sulfate heptahydrate", "magnesium sulfate"),
    ("DOCETAXEL ANHYDROUS", "docetaxel"),
    ("levothyroxine sodium", "levothyroxine"),
    ("ZINC SULFATE, UNSPECIFIED FORM", "zinc sulfate"),
    ("etoposide phosphate", "etoposide"),
    ("insulin glargine", "insulin glargine"),
    ("", ""),
])
def test_normalize_substance(text, expected):
    assert normalize_substance(text) == expected


def test_normalize_name_sorts_combinations():
    assert normalize_name("Hydrocodone Bitartrate and Acetaminophen") == "acetaminophen and hydrocodone"
    assert normalize_name("b / a") == "a and b"
    assert normalize_name("a; a hydrochloride") == "a"


@pytest.mark.parametrize("text,expected", [
    ("HYDROXYZINE 25MG TABS", "hydroxyzine"),
    ("CARDIZEM", "cardizem"),
    ("Toprol-XL", "toprol-xl"),
    ("PAROXETINE HCL MYLAN PHARMACEUTICALS, INC.", "paroxetine hcl mylan pharmaceuticals inc"),
    ("LANTUS (INSULIN GLARGINE)", "lantus"),
    ("Humalog Mix 75/25", "humalog mix"),
    ("ASPIRIN TABLETS", "aspirin"),
    ("  ", ""),
    ("50 MG", ""),
])
def test_clean_reported_name(text, expected):
    assert clean_reported_name(text) == expected


# --- the rule ---
def drug(name, substance=None, char="1", generic=None):
    d = {"medicinalproduct": name, "drugcharacterization": char}
    if substance:
        d["activesubstance"] = {"activesubstancename": substance}
    if generic:
        d["openfda"] = {"generic_name": [generic]}
    return d


def report(*drugs, date="20200101", terms=("PRODUCT NAME CONFUSION",)):
    return {"safetyreportid": str(id(drugs)), "receivedate": date, "patient": {"drug": list(drugs)},
            "_terms": list(terms)}


def test_two_brands_two_ingredients_gives_a_brand_pair():
    p = pairs.extract_pair(report(drug("CARDENE", "NICARDIPINE HYDROCHLORIDE"),
                                  drug("CARDIZEM", "DILTIAZEM HYDROCHLORIDE")))
    assert (p["a"], p["b"], p["class"]) == ("cardene", "cardizem", "distinct")
    assert (p["ing_a"], p["ing_b"]) == ("nicardipine", "diltiazem")


def test_generic_names_as_reported_use_the_ingredient_without_salt():
    p = pairs.extract_pair(report(drug("HYDROXYZINE 25MG TABS", "HYDROXYZINE HYDROCHLORIDE"),
                                  drug("HYDROCHLOROTHIAZIDE 25MG TABS", "HYDROCHLOROTHIAZIDE")))
    assert (p["a"], p["b"]) == ("hydrochlorothiazide", "hydroxyzine")


def test_pair_is_sorted_and_ingredients_follow_their_names():
    p = pairs.extract_pair(report(drug("ZANTAC", "RANITIDINE HYDROCHLORIDE"), drug("XANAX", "ALPRAZOLAM")))
    assert (p["a"], p["b"]) == ("xanax", "zantac")
    assert (p["ing_a"], p["ing_b"]) == ("alprazolam", "ranitidine")


def test_concomitant_drugs_are_ignored():
    p = pairs.extract_pair(report(drug("XALATAN", "LATANOPROST"), drug("XALACOM", "LATANOPROST\\TIMOLOL MALEATE"),
                                  drug("CONCOR", "BISOPROLOL FUMARATE", char="2"),
                                  drug("SINVASCOR", "SIMVASTATIN", char="2")))
    assert (p["a"], p["b"]) == ("xalacom", "xalatan")
    assert p["class"] == "distinct"


def test_interacting_drugs_count_as_suspect():
    p = pairs.extract_pair(report(drug("LAMICTAL", "LAMOTRIGINE", char="3"), drug("LAMISIL", "TERBINAFINE")))
    assert (p["a"], p["b"]) == ("lamictal", "lamisil")


def test_one_suspect_drug_gives_no_pair():
    assert pairs.extract_pair(report(drug("ENBREL", "ETANERCEPT"))) is None
    assert pairs.extract_pair(report(drug("ENBREL", "ETANERCEPT"), drug("ARAVA", "LEFLUNOMIDE", char="2"))) is None


def test_three_suspect_ingredients_give_no_pair():
    assert pairs.extract_pair(report(drug("VALTREX", "VALACYCLOVIR"), drug("VALCYTE", "VALGANCICLOVIR"),
                                     drug("CYMEVENE", "GANCICLOVIR"))) is None


def test_repeated_entries_of_the_same_drug_count_once():
    p = pairs.extract_pair(report(*[drug("SEROQUEL", "QUETIAPINE FUMARATE")] * 5,
                                  drug("SERZONE", "NEFAZODONE HYDROCHLORIDE")))
    assert (p["a"], p["b"]) == ("seroquel", "serzone")


def test_same_ingredient_two_brands_is_its_own_class():
    p = pairs.extract_pair(report(drug("OZEMPIC", "SEMAGLUTIDE"), drug("WEGOVY", "SEMAGLUTIDE")))
    assert p["class"] == "same_ingredient"
    assert (p["a"], p["b"]) == ("ozempic", "wegovy")


def test_salt_forms_of_one_drug_are_not_a_distinct_pair():
    # etoposide and etoposide phosphate: same ingredient after removing salts, same name -> nothing
    assert pairs.extract_pair(report(drug("ETOPOSIDE", "ETOPOSIDE"), drug("ETOPOSIDE PHOSPHATE", "ETOPOSIDE PHOSPHATE"))) is None


def test_brand_and_its_own_generic_is_same_ingredient():
    p = pairs.extract_pair(report(drug("PROGRAF", "TACROLIMUS"), drug("TACROLIMUS", "TACROLIMUS")))
    assert p["class"] == "same_ingredient"


def test_most_reported_name_wins_first_listed_breaks_ties():
    p = pairs.extract_pair(report(drug("LAMICTAL", "LAMOTRIGINE"), drug("LAMOTRIGINE", "LAMOTRIGINE"),
                                  drug("LAMOTRIGINE", "LAMOTRIGINE"), drug("LAMISIL", "TERBINAFINE HYDROCHLORIDE")))
    assert (p["a"], p["b"]) == ("lamisil", "lamotrigine")
    p = pairs.extract_pair(report(drug("LAMICTAL", "LAMOTRIGINE"), drug("LAMOTRIGINE", "LAMOTRIGINE"),
                                  drug("LAMISIL", "TERBINAFINE HYDROCHLORIDE")))
    assert (p["a"], p["b"]) == ("lamictal", "lamisil")


def test_old_reports_without_active_substance_fall_back_to_openfda_then_to_the_name():
    p = pairs.extract_pair(report(drug("LANOXIN", generic="DIGOXIN"), drug("NALOXONE", generic="NALOXONE")))
    assert (p["a"], p["b"]) == ("lanoxin", "naloxone")
    assert (p["ing_a"], p["ing_b"]) == ("digoxin", "naloxone")
    p = pairs.extract_pair(report(drug("LORCET-HD"), drug("LEVACET")))
    assert (p["a"], p["b"]) == ("levacet", "lorcet-hd")
    assert p["ing_a"] == "levacet"


def test_combination_products_are_named_by_sorted_ingredients():
    p = pairs.extract_pair(report(drug("HYDROCODONE BITARTRATE AND ACETAMINOPHEN", "ACETAMINOPHEN\\HYDROCODONE BITARTRATE"),
                                  drug("OXYCODONE", "OXYCODONE HYDROCHLORIDE")))
    assert (p["a"], p["b"]) == ("acetaminophen and hydrocodone", "oxycodone")


def test_placeholders_and_too_short_names_are_dropped():
    assert pairs.extract_pair(report(drug("UNKNOWN"), drug("LASIX", "FUROSEMIDE"))) is None
    assert pairs.extract_pair(report(drug("AB"), drug("LASIX", "FUROSEMIDE"))) is None
    assert pairs.extract_pair(report(drug("50 MG"), drug("LASIX", "FUROSEMIDE"))) is None


def test_report_without_drugs_gives_no_pair():
    assert pairs.extract_pair({}) is None
    assert pairs.extract_pair({"patient": {}}) is None
    assert pairs.extract_pair({"patient": {"drug": []}}) is None


def test_pair_id_is_order_free_and_letter_only():
    assert pairs.pair_id("Toprol-XL", "topamax") == pairs.pair_id("TOPAMAX", "toprol xl") == "topamax|toprolxl"


def test_build_table_counts_reports_and_dates():
    reps = [
        report(drug("CARDENE", "NICARDIPINE"), drug("CARDIZEM", "DILTIAZEM"), date="20190812"),
        report(drug("CARDIZEM", "DILTIAZEM"), drug("CARDENE", "NICARDIPINE"), date="20191204",
               terms=("DRUG NAME CONFUSION",)),
        report(drug("OZEMPIC", "SEMAGLUTIDE"), drug("WEGOVY", "SEMAGLUTIDE"), date="20230920"),
        report(drug("ENBREL", "ETANERCEPT"), date="20140117"),
    ]
    t = pairs.build_table(reps)
    assert t["counts"] == {"reports": 4, "reports_giving_a_pair": 3, "unique_pairs": 2,
                           "unique_distinct": 1, "unique_same_ingredient": 1}
    row = t["pairs"][0]
    assert row["id"] == "cardene|cardizem" and row["reports"] == 2
    assert row["first_received"] == "20190812" and row["last_received"] == "20191204"
    assert row["terms"] == ["PRODUCT NAME CONFUSION", "DRUG NAME CONFUSION"]
