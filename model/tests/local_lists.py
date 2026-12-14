"""ISMP's lists are local only.

ISMP allows copies of its lists only for internal use inside healthcare
organizations, so the public repo does not hold them. Training the model and
rebuilding the locked test's sets need them: the full look-alike list
(data/lookalike-pairs.json, FDA plus ISMP Table 2) and the ISMP List of
Confused Drug Names (data/confusion/ismp_confused_pairs.json). Both are in
.gitignore. See model/README.md for how to rebuild them from ISMP's own PDFs.
Tests that need them skip when they are missing, for example in CI.
"""
import pytest

from model import config

LOOKALIKE_FULL = config.ROOT / "data" / "lookalike-pairs.json"
ISMP_CONFUSED = config.OUT / "ismp_confused_pairs.json"
HAVE_ISMP = LOOKALIKE_FULL.exists() and ISMP_CONFUSED.exists()

needs_ismp = pytest.mark.skipif(
    not HAVE_ISMP,
    reason="needs ISMP's lists, which are local only (not published, ISMP terms); see model/README.md",
)
