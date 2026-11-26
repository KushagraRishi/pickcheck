# The confusion engine

A model that scores how likely two drug names are to be mixed up. It is trained on expert look-alike lists and on real mix-up reports, and tested on mix-ups it has never seen. The plan for the test was written and locked in git before the test data was downloaded. See `docs/PREREG.md` (the plan) and `docs/CONFUSION-RESULTS.md` (what happened).

## What is here

| File | What it does |
| --- | --- |
| `config.py` | The fixed settings: FAERS terms, the cut-off dates, the lock tag, the random seed. |
| `names.py` | Name cleaning. Salt removal is a port of `src/core/normalize.ts`. |
| `universe.py` | Builds `data/confusion/universe.json` from the FDA NDC directory. |
| `ismp.py` | Parses the ISMP List of Confused Drug Names (PDF) into pairs. |
| `faers_pull.py` | Downloads FAERS reports from openFDA. Refuses the test period until the lock tag exists. |
| `pairs.py` | The rule that turns one report into one name pair. |
| `phonetics.py` | Letter-to-sound rules, Soundex and Editex groups, ALINE phoneme features. |
| `features.py` | The 28 features of a name pair, and the baselines. |
| `dataset.py`, `rank.py` | Load the data, rank one name against every candidate. |
| `train.py` | Negative sampling, the model fit, `data/confusion/model.json`. |
| `select.py`, `explore.py` | Model selection on data from before 2025 only. |
| `evaluate.py` | The frozen evaluation: ranks, metrics, bootstrap intervals. |
| `score.py` | Scores one pair in plain Python. Writes the fixture for the TypeScript parity test. |
| `report.py` | Example pairs and the vecuronium notes for the results page. |
| `tests/` | pytest tests. |

The browser runs the same model: `src/core/confusability/` (TypeScript). `tests/confusability-parity.test.ts` checks that both give the same score on 2,500 pairs.

## Rebuild everything from scratch

Needs Python 3.12 and Node 22. Run from the `code/` folder.

```sh
# 1. Python environment
python3 -m venv model/.venv
model/.venv/bin/pip install -r model/requirements.txt

# 2. Name universe. Give it the FDA product file (unzip https://www.accessdata.fda.gov/cder/ndctext.zip).
model/.venv/bin/python -m model.universe path/to/product.txt

# 3. Expert list. Give it the ISMP PDF
#    (https://online.ecri.org/hubfs/ISMP/Resources/ISMP_ConfusedDrugNames.pdf).
model/.venv/bin/python -m model.ismp path/to/ISMP_ConfusedDrugNames.pdf

# 4. FAERS reports received up to 2024-12-31 (about 180 API calls, no key needed), then the pair tables.
model/.venv/bin/python -m model.faers_pull dev
model/.venv/bin/python -m model.pairs dev

# 5. Model selection on pre-2025 data, then the development log.
model/.venv/bin/python -m model.explore        # cross-validation, prints a table
model/.venv/bin/python -m model.select         # time split, writes logs/confusion-prereg-selection.txt
model/.venv/bin/python -m model.evaluate dev   # writes logs/confusion-prereg-dev.txt

# 6. Final model on everything up to 2024-12-31, and the parity fixture.
model/.venv/bin/python -m model.train final    # writes data/confusion/model.json
model/.venv/bin/python -m model.score --fixture

# 7. The locked test. Only works after the git tag prereg-lock-2025 exists.
model/.venv/bin/python -m model.faers_pull test
model/.venv/bin/python -m model.pairs test
model/.venv/bin/python -m model.evaluate test  # writes logs/confusion-test-2025.txt
model/.venv/bin/python -m model.report examples    # writes logs/confusion-examples.txt
model/.venv/bin/python -m model.report vecuronium  # writes logs/confusion-vecuronium.txt (needs no FAERS data)

# 8. Tests
model/.venv/bin/pytest model
npx vitest run tests/confusability*
```

Steps 2 and 3 default to the copies in `../research/downloads/` when no path is given.

Raw downloads go to `model/cache/` (not in git). The derived tables in `data/confusion/` are in git, so steps 5 to 8 work without any download.

Note on reproducibility: FAERS is updated every quarter and old reports can be revised. A fresh download later may give slightly different counts. The pair tables in `data/confusion/` are the ones every number in the docs comes from.
