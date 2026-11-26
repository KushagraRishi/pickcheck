"""Download FAERS reports from openFDA and cache the raw JSON.

Usage:
  python -m model.faers_pull dev     reports received up to 2024-12-31
  python -m model.faers_pull test    reports received from 2025-01-01

The "test" period is the locked test set. This script refuses to download it
unless the git tag `prereg-lock-2025` exists, which is only created after the
pre-registration (docs/PREREG.md), the frozen evaluation script and the model
weights are committed. That is the technical half of the lock.

No API key is needed. One page is 100 reports. Raw pages are cached under
model/cache/faers/<period>/ so reruns do not hit the API again.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from . import config

BASE = "https://api.fda.gov/drug/event.json"
FIELD = "patient.reaction.reactionmeddrapt.exact"
PAGE = 100
MAX_SKIP = 25000  # openFDA limit on skip


def lock_tag_exists() -> bool:
    out = subprocess.run(
        ["git", "tag", "--list", config.LOCK_TAG],
        cwd=config.ROOT, capture_output=True, text=True,
    )
    return config.LOCK_TAG in out.stdout.split()


def period_range(period: str) -> tuple[str, str]:
    if period == "dev":
        return config.DEV_START, config.DEV_END
    if period == "test":
        return config.TEST_START, config.TEST_END
    raise ValueError(f"unknown period {period!r}")


def build_url(term: str, start: str, end: str, skip: int, limit: int = PAGE) -> str:
    """openFDA search URL for one reaction term and one receive-date range."""
    search = f'({FIELD}:"{term}") AND receivedate:[{start} TO {end}]'
    q = urllib.parse.quote(search, safe=':"[]()').replace("%20", "+")
    return f"{BASE}?search={q}&sort=receivedate:asc&limit={limit}&skip={skip}"


def fetch(url: str) -> dict | None:
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research-script"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:      # openFDA answers 404 when nothing matches
                return None
            time.sleep(3 + 3 * attempt)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            time.sleep(3 + 3 * attempt)
    raise RuntimeError("failed: " + url)


def year_slices(start: str, end: str) -> list[tuple[str, str]]:
    """Split a date range into calendar years so skip never passes the API limit."""
    y0 = int(start[:4])
    y1 = min(int(end[:4]), time.gmtime().tm_year)
    out = []
    for y in range(y0, y1 + 1):
        s = max(start, f"{y}0101")
        e = min(end, f"{y}1231")
        out.append((s, e))
    return out


def pull(period: str, terms: list[str], cache_root: Path | None = None) -> dict:
    if period == "test" and not lock_tag_exists():
        raise SystemExit(
            f"REFUSED: the locked test period cannot be downloaded before the git tag "
            f"{config.LOCK_TAG} exists. Commit the pre-registration and tag it first."
        )
    start, end = period_range(period)
    root = (cache_root or config.CACHE / "faers") / period
    root.mkdir(parents=True, exist_ok=True)
    summary = {}
    for term in terms:
        tdir = root / term.replace(" ", "_")
        tdir.mkdir(exist_ok=True)
        n_term = 0
        for s, e in year_slices(start, end):
            skip = 0
            while skip <= MAX_SKIP:
                f = tdir / f"{s}_{e}_{skip:05d}.json"
                if f.exists():
                    data = json.loads(f.read_text())
                else:
                    data = fetch(build_url(term, s, e, skip)) or {"results": [], "meta": {"results": {"total": 0}}}
                    f.write_text(json.dumps(data))
                    time.sleep(0.35)
                got = len(data.get("results", []))
                n_term += got
                total = data.get("meta", {}).get("results", {}).get("total", 0)
                skip += PAGE
                if got < PAGE or skip >= total:
                    break
        summary[term] = n_term
        print(f"{period} {term}: {n_term} reports", flush=True)
    (root / "_summary.json").write_text(json.dumps(
        {"period": period, "range": [start, end], "terms": summary,
         "pulled_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, indent=1))
    return summary


def load_reports(period: str, terms: list[str], cache_root: Path | None = None) -> list[dict]:
    """All cached reports for the terms, de-duplicated by safetyreportid.

    Each report gets a `_terms` list naming which of our terms matched it.
    """
    root = (cache_root or config.CACHE / "faers") / period
    seen: dict[str, dict] = {}
    for term in terms:
        tdir = root / term.replace(" ", "_")
        for f in sorted(tdir.glob("*.json")):
            if f.name.startswith("_"):
                continue
            for rep in json.loads(f.read_text()).get("results", []):
                rid = rep.get("safetyreportid")
                if rid in seen:
                    if term not in seen[rid]["_terms"]:
                        seen[rid]["_terms"].append(term)
                else:
                    rep["_terms"] = [term]
                    seen[rid] = rep
    return list(seen.values())


if __name__ == "__main__":
    period = sys.argv[1] if len(sys.argv) > 1 else "dev"
    which = sys.argv[2] if len(sys.argv) > 2 else "all"
    terms = config.PRIMARY_TERMS + (config.SECONDARY_TERMS if which == "all" else [])
    pull(period, terms)
