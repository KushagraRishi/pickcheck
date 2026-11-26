"""Shared paths and fixed settings for the confusion engine.

Everything that defines the locked test lives here so that the
pre-registration (docs/PREREG.md) and the code cannot drift apart.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent          # code/
MODEL_DIR = ROOT / "model"
CACHE = MODEL_DIR / "cache"                           # raw downloads, gitignored
OUT = ROOT / "data" / "confusion"                     # derived tables, committed
LOGS = ROOT / "logs"
RESEARCH_DOWNLOADS = ROOT.parent / "research" / "downloads"

# FAERS (openFDA drug/event) reaction terms.
# PRIMARY: the two MedDRA terms that say a NAME was confused.
#   "DRUG NAME CONFUSION" is the older wording (seen 2009 to 2013),
#   "PRODUCT NAME CONFUSION" is the current wording.
PRIMARY_TERMS = ["PRODUCT NAME CONFUSION", "DRUG NAME CONFUSION"]
# SECONDARY: a wrong product was picked or given, for any reason. Wider and
# noisier. Used only for a secondary, clearly labelled analysis.
SECONDARY_TERMS = [
    "WRONG PRODUCT ADMINISTERED",
    "WRONG DRUG ADMINISTERED",
    "PRODUCT SELECTION ERROR",
    "INTERCEPTED PRODUCT SELECTION ERROR",
    "PRODUCT CONFUSION",
]

# The lock. Development may only use reports received on or before DEV_END.
DEV_START = "20040101"
DEV_END = "20241231"
TEST_START = "20250101"
TEST_END = "20991231"
LOCK_TAG = "prereg-lock-2025"

# Time split inside the development period, used for model selection.
VALID_START = "20230101"   # validation: received 2023-01-01 to 2024-12-31

SEED = 20261126
