"""Count FAERS reports for wrong drug terms through openFDA.

Rerun: python3 faers_counts.py > faers_counts.txt
No API key needed. Uses only the Python standard library.

Two methods per term and year, they should agree:
  A. count=receivedate, then sum the daily counts that fall in the year
  B. search with a receivedate range, read meta.results.total
Method B on the combined OR query is the de-duplicated count
(one report is counted once even if it carries several terms).
"""
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

BASE = "https://api.fda.gov/drug/event.json"
# The three terms we were asked for. MedDRA renamed "drug" to "product" in
# these terms, so the old names stop appearing in FAERS around 2018.
LEGACY_TERMS = ["WRONG DRUG ADMINISTERED", "DRUG NAME CONFUSION", "WRONG DRUG DISPENSED"]
# The current MedDRA names that carry the same meaning in 2023 to 2026 data.
# There is no "WRONG PRODUCT DISPENSED" term in openFDA; the closest current
# dispensing term is "PRODUCT DISPENSING ERROR" (wider: any dispensing error).
TERMS = ["WRONG PRODUCT ADMINISTERED", "PRODUCT NAME CONFUSION", "PRODUCT DISPENSING ERROR"]
YEARS = [2023, 2024, 2025, 2026]
FIELD = "patient.reaction.reactionmeddrapt.exact"


def get(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:  # openFDA returns 404 when nothing matches
                return None
            time.sleep(2 + attempt * 2)
        except urllib.error.URLError:
            time.sleep(2 + attempt * 2)
    raise RuntimeError("failed: " + url)


def term_clause(term):
    return FIELD + ':"' + term + '"'


def build(search, extra):
    q = "search=" + urllib.parse.quote(search, safe=':"[]+()') + extra
    return BASE + "?" + q.replace("%20", "+")


def by_year_from_daily(search):
    url = build(search, "&count=receivedate")
    data = get(url)
    totals = defaultdict(int)
    if data:
        for row in data["results"]:
            totals[int(row["time"][:4])] += row["count"]
    return url, totals


def range_total(search, year):
    rng = " AND receivedate:[" + str(year) + "0101 TO " + str(year) + "1231]"
    url = build("(" + search + ")" + rng, "&limit=1")
    data = get(url)
    return url, (data["meta"]["results"]["total"] if data else 0)


def main():
    meta = get(BASE + "?limit=1")["meta"]
    print("openFDA drug/event last_updated:", meta["last_updated"])
    print("Run date: " + time.strftime("%Y-%m-%d"))
    print("Note: 2026 is year to date, up to the last_updated date above.")
    print("Note: these are reports, not confirmed injuries or confirmed errors.")
    print()

    print("=== Legacy term names: full date span in openFDA ===")
    for t in LEGACY_TERMS:
        url, daily = by_year_from_daily(term_clause(t))
        if daily:
            data = get(url)["results"]
            print("  " + t + ": first " + data[0]["time"] + ", last " + data[-1]["time"]
                  + ", all-time reports " + str(sum(r["count"] for r in data)))
        else:
            print("  " + t + ": no matches in openFDA")
        print("    query: " + url)
    print()

    searches = [(t, term_clause(t)) for t in TERMS]
    combined = " OR ".join(term_clause(t) for t in TERMS)
    searches.append(("ANY OF THE THREE CURRENT TERMS (combined, de-duplicated)", combined))
    two = term_clause(TERMS[0]) + " OR " + term_clause(TERMS[1])
    searches.append(("WRONG PRODUCT ADMINISTERED OR PRODUCT NAME CONFUSION (de-duplicated)", two))

    for label, search in searches:
        print("=== " + label + " ===")
        url, daily = by_year_from_daily(search)
        print("Method A query: " + url)
        for y in YEARS:
            r_url, total = range_total(search, y)
            print("  " + str(y) + ": sum of daily counts = " + str(daily.get(y, 0))
                  + " | range total = " + str(total))
            print("    Method B query: " + r_url)
            time.sleep(0.3)
        print()

    print("Caveat: the per-term numbers overlap. One report can list several")
    print("MedDRA terms, so do not add the three per-term numbers together.")
    print("Use the combined row for a single de-duplicated count.")
    print("Caveat: method A on the combined query counts each report once per")
    print("date, so it also de-duplicates; small gaps between A and B can come")
    print("from openFDA count limits on very long date lists.")


if __name__ == "__main__":
    main()
