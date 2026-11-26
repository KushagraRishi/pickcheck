"""Similarity features for a pair of drug names.

Every function here has a twin in src/core/confusability/ (TypeScript). The
two must return the same numbers; tests/confusability-parity.test.ts checks
that on thousands of pairs.

Name measures work on the name "key": lower case letters a to z only.
Sources for the measures:
  - EDIT / NED, LCSR, PREFIX, BIGRAM (Dice), TRIGRAM-2B, SOUNDEX, EDITEX,
    BI-SIM, TRI-SIM, ALINE: Kondrak and Dorr, COLING 2004 and Artificial
    Intelligence in Medicine 2006; n-gram similarity: Kondrak, SPIRE 2005;
    ALINE: Kondrak, NAACL 2000; Editex: Zobel and Dart, SIGIR 1996.
  - Jaro-Winkler: Winkler 1990. Damerau: optimal string alignment distance.
"""
from __future__ import annotations

from . import phonetics as ph
from .names import key as name_key

NAME_FEATURES = [
    "edit_sim", "damerau_sim", "jaro_winkler", "bisim", "trisim", "lcsr",
    "prefix", "prefix_cap4", "suffix", "suffix_cap4", "len_diff",
    "first_match", "last_match", "bigram_dice", "trigram_2b",
    "aline", "editex_sim", "soundex_sim", "metaphone_match", "metaphone_sim",
]
ATTR_FEATURES = [
    "strength_same", "strength_num_same", "form_same", "form_jaccard",
    "route_same", "route_jaccard", "epc_same", "both_injectable",
]
FEATURES = NAME_FEATURES + ATTR_FEATURES


# --------------------------------------------------------------------------
# spelling measures
# --------------------------------------------------------------------------
def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if la == 0:
        return lb
    if lb == 0:
        return la
    prev = list(range(lb + 1))
    for i in range(1, la + 1):
        cur = [i] + [0] * lb
        ca = a[i - 1]
        for j in range(1, lb + 1):
            cost = 0 if ca == b[j - 1] else 1
            x = prev[j] + 1
            y = cur[j - 1] + 1
            z = prev[j - 1] + cost
            if y < x:
                x = y
            if z < x:
                x = z
            cur[j] = x
        prev = cur
    return prev[lb]


def damerau(a: str, b: str) -> int:
    """Optimal string alignment distance: edit distance that also counts a
    swap of two neighbouring letters as one step."""
    la, lb = len(a), len(b)
    if la == 0:
        return lb
    if lb == 0:
        return la
    prev2 = None
    prev = list(range(lb + 1))
    for i in range(1, la + 1):
        cur = [i] + [0] * lb
        ca = a[i - 1]
        for j in range(1, lb + 1):
            cb = b[j - 1]
            cost = 0 if ca == cb else 1
            x = prev[j] + 1
            y = cur[j - 1] + 1
            z = prev[j - 1] + cost
            if y < x:
                x = y
            if z < x:
                x = z
            if i > 1 and j > 1 and ca == b[j - 2] and a[i - 2] == cb:
                t = prev2[j - 2] + 1
                if t < x:
                    x = t
            cur[j] = x
        prev2 = prev
        prev = cur
    return prev[lb]


def lcs_len(a: str, b: str) -> int:
    la, lb = len(a), len(b)
    if la == 0 or lb == 0:
        return 0
    prev = [0] * (lb + 1)
    for i in range(1, la + 1):
        cur = [0] * (lb + 1)
        ca = a[i - 1]
        for j in range(1, lb + 1):
            if ca == b[j - 1]:
                cur[j] = prev[j - 1] + 1
            else:
                x = prev[j]
                y = cur[j - 1]
                cur[j] = x if x > y else y
        prev = cur
    return prev[lb]


def common_prefix(a: str, b: str) -> int:
    n = min(len(a), len(b))
    i = 0
    while i < n and a[i] == b[i]:
        i += 1
    return i


def common_suffix(a: str, b: str) -> int:
    n = min(len(a), len(b))
    i = 0
    while i < n and a[len(a) - 1 - i] == b[len(b) - 1 - i]:
        i += 1
    return i


def jaro(a: str, b: str) -> float:
    la, lb = len(a), len(b)
    if la == 0 and lb == 0:
        return 1.0
    if la == 0 or lb == 0:
        return 0.0
    window = max(la, lb) // 2 - 1
    if window < 0:
        window = 0
    ma = [False] * la
    mb = [False] * lb
    matches = 0
    for i in range(la):
        lo = i - window
        if lo < 0:
            lo = 0
        hi = i + window + 1
        if hi > lb:
            hi = lb
        for j in range(lo, hi):
            if not mb[j] and a[i] == b[j]:
                ma[i] = True
                mb[j] = True
                matches += 1
                break
    if matches == 0:
        return 0.0
    k = 0
    trans = 0
    for i in range(la):
        if ma[i]:
            while not mb[k]:
                k += 1
            if a[i] != b[k]:
                trans += 1
            k += 1
    t = trans // 2
    return (matches / la + matches / lb + (matches - t) / matches) / 3.0


def jaro_winkler(a: str, b: str) -> float:
    """Jaro similarity with Winkler's bonus for a shared prefix of up to 4
    letters (scaling 0.1, applied when Jaro is above 0.7)."""
    j = jaro(a, b)
    if j <= 0.7:
        return j
    p = common_prefix(a, b)
    if p > 4:
        p = 4
    return j + p * 0.1 * (1.0 - j)


def nsim(a: str, b: str, n: int) -> float:
    """Kondrak's n-gram similarity (BI-SIM for n = 2, TRI-SIM for n = 3).

    Longest common subsequence over n-grams, where two n-grams score the
    share of positions that hold the same letter. Each word gets n - 1
    copies of a special first-letter symbol in front, so the first letter
    counts more. The total is divided by the length of the longer word.
    """
    la, lb = len(a), len(b)
    if la == 0 or lb == 0:
        return 0.0
    pa = a[0].upper() * (n - 1) + a
    pb = b[0].upper() * (n - 1) + b
    prev = [0.0] * (lb + 1)
    for i in range(1, la + 1):
        cur = [0.0] * (lb + 1)
        for j in range(1, lb + 1):
            same = 0
            for u in range(n):
                if pa[i - 1 + u] == pb[j - 1 + u]:
                    same += 1
            x = prev[j - 1] + same / n
            y = prev[j]
            z = cur[j - 1]
            if y > x:
                x = y
            if z > x:
                x = z
            cur[j] = x
        prev = cur
    return prev[lb] / max(la, lb)


def ngram_dice(a: str, b: str, n: int, pad_before: int = 0) -> float:
    """Dice coefficient over letter n-grams (multi-sets). `pad_before` spaces
    are put in front of each word first (TRIGRAM-2B: n = 3, pad_before = 2)."""
    pa = " " * pad_before + a
    pb = " " * pad_before + b
    ga = [pa[i:i + n] for i in range(len(pa) - n + 1)]
    gb = [pb[i:i + n] for i in range(len(pb) - n + 1)]
    if not ga or not gb:
        return 0.0
    counts: dict[str, int] = {}
    for g in ga:
        counts[g] = counts.get(g, 0) + 1
    shared = 0
    for g in gb:
        c = counts.get(g, 0)
        if c > 0:
            shared += 1
            counts[g] = c - 1
    return 2.0 * shared / (len(ga) + len(gb))


# --------------------------------------------------------------------------
# sound measures
# --------------------------------------------------------------------------
_EDITEX_GROUP_OF: dict[str, list[int]] = {}
for _gi, _letters in enumerate(ph.EDITEX_GROUPS):
    for _ch in _letters:
        _EDITEX_GROUP_OF.setdefault(_ch, []).append(_gi)


def _editex_r(a: str, b: str) -> int:
    if a == b:
        return 0
    ga = _EDITEX_GROUP_OF.get(a)
    gb = _EDITEX_GROUP_OF.get(b)
    if ga and gb:
        for g in ga:
            if g in gb:
                return 1
    return 2


def _editex_d(a: str, b: str) -> int:
    if a != b and (a == "h" or a == "w"):
        return 1
    return _editex_r(a, b)


def editex(a: str, b: str) -> int:
    """Editex distance (Zobel and Dart 1996): edit distance where letters
    that sound alike cost 1 to swap instead of 2, a doubled letter costs 0 to
    drop, and h or w cost 1 to drop."""
    la, lb = len(a), len(b)
    sa = " " + a
    sb = " " + b
    prev = [0] * (lb + 1)
    for j in range(1, lb + 1):
        prev[j] = prev[j - 1] + _editex_d(sb[j - 1], sb[j])
    for i in range(1, la + 1):
        cur = [0] * (lb + 1)
        da = _editex_d(sa[i - 1], sa[i])
        cur[0] = prev[0] + da
        for j in range(1, lb + 1):
            x = prev[j] + da
            y = cur[j - 1] + _editex_d(sb[j - 1], sb[j])
            z = prev[j - 1] + _editex_r(sa[i], sb[j])
            if y < x:
                x = y
            if z < x:
                x = z
            cur[j] = x
        prev = cur
    return prev[lb]


def aline_score(p: list[int], q: list[int]) -> float:
    """ALINE similarity (Kondrak 2000) between two phoneme index lists.

    Local alignment. Moves: skip one phoneme, match one with one, match one
    with two (expansion or compression). Scores come from phonetic features.
    """
    lp, lq = len(p), len(q)
    if lp == 0 or lq == 0:
        return 0.0
    delta = ph.DELTA
    vowel = ph.VOWEL
    c_skip, c_sub, c_exp, c_vwl = ph.ALINE_C_SKIP, ph.ALINE_C_SUB, ph.ALINE_C_EXP, ph.ALINE_C_VWL
    best = 0.0
    prev2 = None
    prev = [0.0] * (lq + 1)
    for i in range(1, lp + 1):
        cur = [0.0] * (lq + 1)
        pi = p[i - 1]
        vpi = c_vwl if vowel[pi] else 0.0
        dpi = delta[pi]
        for j in range(1, lq + 1):
            qj = q[j - 1]
            vqj = c_vwl if vowel[qj] else 0.0
            s = prev[j - 1] + (c_sub - dpi[qj] - vpi - vqj)
            t = prev[j] + c_skip
            if t > s:
                s = t
            t = cur[j - 1] + c_skip
            if t > s:
                s = t
            if j > 1:
                q2 = q[j - 2]
                vq2 = c_vwl if vowel[q2] else 0.0
                t = prev[j - 2] + (c_exp - dpi[q2] - dpi[qj] - vpi - (vq2 if vq2 > vqj else vqj))
                if t > s:
                    s = t
            if i > 1:
                p2 = p[i - 2]
                vp2 = c_vwl if vowel[p2] else 0.0
                dq = delta[qj]
                t = prev2[j - 1] + (c_exp - dq[p2] - dq[pi] - vqj - (vp2 if vp2 > vpi else vpi))
                if t > s:
                    s = t
            if s < 0.0:
                s = 0.0
            cur[j] = s
            if s > best:
                best = s
        prev2 = prev
        prev = cur
    return best


def aline_self(p: list[int]) -> float:
    """Score of a word aligned with itself: the most it can score."""
    total = 0.0
    for x in p:
        total += ph.ALINE_C_SUB - (2.0 * ph.ALINE_C_VWL if ph.VOWEL[x] else 0.0)
    return total


# --------------------------------------------------------------------------
# name representation and the feature vector
# --------------------------------------------------------------------------
class Rep:
    """Everything about one name that is computed once."""

    __slots__ = ("name", "key", "phon", "phon_self", "meta", "sdx", "known",
                 "strengths", "strength_nums", "forms", "routes", "epc", "inj", "generics", "kind")

    def __init__(self, name: str, attrs: dict | None = None):
        self.name = name
        self.key = name_key(name)
        self.phon = [ph.PHONEME_INDEX[c] for c in ph.phonemes(self.key)]
        self.phon_self = aline_self(self.phon)
        self.meta = ph.metaphone(self.key)
        self.sdx = ph.soundex(self.key)
        self.known = attrs is not None
        a = attrs or {}
        self.strengths = frozenset(a.get("strengths", ()))
        self.strength_nums = frozenset(s.split(" ")[0] for s in self.strengths)
        self.forms = frozenset(a.get("forms", ()))
        self.routes = frozenset(a.get("routes", ()))
        self.epc = frozenset(a.get("epc", ()))
        self.inj = bool(a.get("inj", False))
        self.generics = tuple(a.get("generics", ()))
        self.kind = a.get("kind", "")


def name_features(x: Rep, y: Rep) -> list[float]:
    # Put the pair in alphabetical order first, so that the score of (a, b)
    # is exactly the score of (b, a) for every measure.
    if x.key > y.key:
        x, y = y, x
    a, b = x.key, y.key
    la, lb = len(a), len(b)
    longest = la if la > lb else lb
    if la == 0 or lb == 0:
        return [0.0] * len(NAME_FEATURES)
    pre = common_prefix(a, b)
    suf = common_suffix(a, b)
    top = x.phon_self if x.phon_self > y.phon_self else y.phon_self
    mlen = max(len(x.meta), len(y.meta))
    return [
        1.0 - levenshtein(a, b) / longest,
        1.0 - damerau(a, b) / longest,
        jaro_winkler(a, b),
        nsim(a, b, 2),
        nsim(a, b, 3),
        lcs_len(a, b) / longest,
        pre / longest,
        (pre if pre < 4 else 4) / 4.0,
        suf / longest,
        (suf if suf < 4 else 4) / 4.0,
        abs(la - lb) / longest,
        1.0 if a[0] == b[0] else 0.0,
        1.0 if a[la - 1] == b[lb - 1] else 0.0,
        ngram_dice(a, b, 2, 0),
        ngram_dice(a, b, 3, 2),
        (aline_score(x.phon, y.phon) / top) if top > 0 else 0.0,
        1.0 - editex(a, b) / (2.0 * longest),
        1.0 - levenshtein(x.sdx, y.sdx) / 4.0,
        1.0 if (x.meta == y.meta and x.meta != "") else 0.0,
        (1.0 - levenshtein(x.meta, y.meta) / mlen) if mlen > 0 else 0.0,
    ]


def _jaccard(s: frozenset, t: frozenset) -> float:
    if not s and not t:
        return 0.0
    inter = len(s & t)
    return inter / (len(s) + len(t) - inter)


def attr_features(x: Rep, y: Rep, use_attrs: bool = True) -> list[float]:
    """Product attributes. All zero unless both names have NDC attributes."""
    if not (use_attrs and x.known and y.known):
        return [0.0] * len(ATTR_FEATURES)
    return [
        1.0 if (x.strengths & y.strengths) else 0.0,
        1.0 if (x.strength_nums & y.strength_nums) else 0.0,
        1.0 if (x.forms & y.forms) else 0.0,
        _jaccard(x.forms, y.forms),
        1.0 if (x.routes & y.routes) else 0.0,
        _jaccard(x.routes, y.routes),
        1.0 if (x.epc & y.epc) else 0.0,
        1.0 if (x.inj and y.inj) else 0.0,
    ]


def pair_features(x: Rep, y: Rep, use_attrs: bool = True) -> list[float]:
    return name_features(x, y) + attr_features(x, y, use_attrs)


# --------------------------------------------------------------------------
# baselines (functions of the feature vector, so they are scored on exactly
# the same numbers as the model)
# --------------------------------------------------------------------------
_I = {f: i for i, f in enumerate(FEATURES)}


def baseline_edit(v: list[float]) -> float:
    """Baseline 1: normalised edit similarity, 1 - edit distance / longer length."""
    return v[_I["edit_sim"]]


def baseline_poca_style(v: list[float]) -> float:
    """Baseline 2, 'POCA style': mean of a spelling score and a sound score.
    Spelling = mean of BI-SIM and TRI-SIM. Sound = normalised ALINE."""
    return 0.5 * (0.5 * (v[_I["bisim"]] + v[_I["trisim"]])) + 0.5 * v[_I["aline"]]


def baseline_kd_combined(v: list[float]) -> float:
    """Baseline 2b: the COMBINED measure of Kondrak and Dorr (2004): the plain
    mean of PREFIX, EDIT (as a similarity), BI-SIM and ALINE."""
    return (v[_I["prefix"]] + v[_I["edit_sim"]] + v[_I["bisim"]] + v[_I["aline"]]) / 4.0


BASELINES = {
    "edit": baseline_edit,
    "poca_style": baseline_poca_style,
    "kd_combined": baseline_kd_combined,
    "bisim": lambda v: v[_I["bisim"]],
}
