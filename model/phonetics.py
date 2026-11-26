"""Letter-to-sound rules, written as data so the browser uses the same table.

A rule set is an ordered list of [pattern, output]. The engine walks the word
from left to right. At each position it tries the rules in order; the first
pattern that matches at that position wins, its output is appended and the
position moves past the match. A letter that no rule matches is skipped.
Patterns are regular expressions that behave the same in Python and
JavaScript (character classes, look-ahead, look-behind, ^ and $ only).

PHONEME_RULES approximates English pronunciation of a drug name with one
character per phoneme, for ALINE. Kondrak and Dorr (2004) did the same with
"a simple set of about thirty regular expression rules"; their rules are not
published, so these are our own.
  Symbols: p b t d k g f v s z m n l r w y h, T = th, S = sh, C = ch,
  J = j / soft g, vowels a e i o u.

METAPHONE_RULES gives a Metaphone-style consonant key (after Philips 1990,
simplified): vowels are kept only at the start, similar consonants share a
code, silent letters are dropped. "0" stands for th, "X" for sh.
"""
from __future__ import annotations

import re

_DOUBLES = [[c + c, c] for c in "bdfklmnprstvz"]
_SINGLES = [[c, c] for c in "abdefhiklmnoprstuvwz"]

PHONEME_RULES = [
    ["^x", "z"], ["^ps", "s"], ["^pn", "n"], ["^kn", "n"], ["^gn", "n"], ["^wr", "r"], ["^wh", "w"],
    ["sch", "sk"], ["tch", "C"], ["ch", "k"], ["ph", "f"], ["th", "T"], ["sh", "S"], ["gh", "g"],
    ["ck", "k"], ["cq", "k"], ["qu", "kw"], ["q", "k"], ["x", "ks"],
    ["cc(?=[eiy])", "ks"], ["c(?=[eiy])", "s"], ["cc", "k"], ["c", "k"],
    ["dg(?=[eiy])", "J"], ["gg", "g"], ["g(?=[eiy])", "J"], ["g", "g"], ["j", "J"],
    ["ti(?=on)", "S"],
    ["^y(?=[aeiou])", "y"], ["y", "i"],
    ["(?<=[a-z][a-z][^aeiou])e$", ""],
    ["ee", "i"], ["ea", "i"], ["oo", "u"], ["ou", "u"], ["ai", "e"], ["ay", "e"],
    ["au", "o"], ["aw", "o"], ["oa", "o"], ["ie", "i"], ["ei", "e"], ["eu", "u"],
] + _DOUBLES + _SINGLES

METAPHONE_RULES = [
    ["([bdfghjklmnpqrstvwxyz])(?=\\1)", ""],
    ["^ae", "E"], ["^[gkp]n", "N"], ["^wr", "R"], ["^x", "S"], ["^wh", "W"],
    ["^a", "A"], ["^e", "E"], ["^i", "I"], ["^o", "O"], ["^u", "U"],
    ["[aeiou]", ""],
    ["mb$", "M"],
    ["sch", "SK"], ["cia", "X"], ["tch", "X"], ["^ch(?=[^aeiou])", "K"], ["ch", "X"], ["c(?=[iey])", "S"], ["ck", "K"], ["c", "K"],
    ["dg(?=[eyi])", "J"], ["d", "T"],
    ["gh(?=[^aeiou])", ""], ["gh", "K"], ["gn$", "N"], ["g(?=[iey])", "J"], ["g", "K"],
    ["ph", "F"], ["sh", "X"], ["th", "0"],
    ["h(?=[aeiouy])", "H"], ["h", ""],
    ["k", "K"], ["p", "P"], ["q", "K"],
    ["si(?=[oa])", "X"], ["s", "S"],
    ["ti(?=[oa])", "X"], ["t", "T"],
    ["v", "F"], ["w(?=[aeiou])", "W"], ["w", ""], ["x", "KS"],
    ["y(?=[aeiou])", "Y"], ["y", ""], ["z", "S"],
    ["b", "B"], ["f", "F"], ["j", "J"], ["l", "L"], ["m", "M"], ["n", "N"], ["r", "R"],
]


def compile_rules(rules):
    return [(re.compile(p), out) for p, out in rules]


_PHON = compile_rules(PHONEME_RULES)
_META = compile_rules(METAPHONE_RULES)


def apply_rules(word: str, compiled) -> str:
    out = []
    pos = 0
    n = len(word)
    while pos < n:
        for rx, rep in compiled:
            m = rx.match(word, pos)
            if m:
                out.append(rep)
                pos = m.end() if m.end() > pos else pos + 1
                break
        else:
            pos += 1
    return "".join(out)


def phonemes(word_key: str) -> str:
    """Phoneme string of a name key (letters a to z only)."""
    return apply_rules(word_key, _PHON)


def metaphone(word_key: str) -> str:
    return apply_rules(word_key, _META)


# ---- Soundex and Editex letter groups (Kondrak and Dorr 2004, Table 3) ----
SOUNDEX_CODES = {}
for _code, _letters in enumerate(["aehiouwy", "bfpv", "cgjkqsxz", "dt", "l", "mn", "r"]):
    for _ch in _letters:
        SOUNDEX_CODES[_ch] = str(_code)

EDITEX_GROUPS = ["aeiouy", "bp", "ckq", "dt", "lr", "mn", "gj", "fpv", "sxz", "csz"]


def soundex(word_key: str) -> str:
    """First letter, then the codes of the rest; repeats collapsed, zeros
    removed, cut or zero-padded to 4 characters."""
    if not word_key:
        return "0000"
    out = word_key[0]
    prev = SOUNDEX_CODES.get(word_key[0], "0")
    for ch in word_key[1:]:
        code = SOUNDEX_CODES.get(ch, "0")
        if code != "0" and code != prev:
            out += code
        prev = code
    return (out + "000")[:4]


# ---- ALINE phoneme features (Kondrak 2000) ----
# place, manner, voice, nasal, retroflex, lateral, high, back, round ; syllabic is 1 for vowels.
_PLACE = {"bilabial": 1.0, "labiodental": 0.95, "dental": 0.9, "alveolar": 0.85, "retroflex": 0.8,
          "palatoalveolar": 0.75, "palatal": 0.7, "velar": 0.6, "glottal": 0.1}
_MANNER = {"stop": 1.0, "affricate": 0.9, "fricative": 0.8, "approximant": 0.6,
           "highvowel": 0.4, "midvowel": 0.2, "lowvowel": 0.0}


def _c(place, manner, voice, nasal=0, retroflex=0, lateral=0, high=0.0, back=0.0, rnd=0):
    return {"syllabic": 0.0, "place": _PLACE[place], "manner": _MANNER[manner], "voice": float(voice),
            "nasal": float(nasal), "retroflex": float(retroflex), "lateral": float(lateral),
            "aspirated": 0.0, "high": high, "back": back, "round": float(rnd), "long": 0.0}


def _v(place, manner, high, back, rnd):
    return {"syllabic": 1.0, "place": _PLACE[place], "manner": _MANNER[manner], "voice": 1.0,
            "nasal": 0.0, "retroflex": 0.0, "lateral": 0.0, "aspirated": 0.0,
            "high": high, "back": back, "round": float(rnd), "long": 0.0}


PHONEME_FEATURES = {
    "p": _c("bilabial", "stop", 0), "b": _c("bilabial", "stop", 1),
    "t": _c("alveolar", "stop", 0), "d": _c("alveolar", "stop", 1),
    "k": _c("velar", "stop", 0), "g": _c("velar", "stop", 1),
    "f": _c("labiodental", "fricative", 0), "v": _c("labiodental", "fricative", 1),
    "s": _c("alveolar", "fricative", 0), "z": _c("alveolar", "fricative", 1),
    "T": _c("dental", "fricative", 0), "S": _c("palatoalveolar", "fricative", 0),
    "C": _c("palatoalveolar", "affricate", 0), "J": _c("palatoalveolar", "affricate", 1),
    "m": _c("bilabial", "stop", 1, nasal=1), "n": _c("alveolar", "stop", 1, nasal=1),
    "l": _c("alveolar", "approximant", 1, lateral=1),
    "r": _c("retroflex", "approximant", 1, retroflex=1),
    "w": _c("bilabial", "approximant", 1, high=1.0, back=0.0, rnd=1),
    "y": _c("palatal", "approximant", 1, high=1.0, back=1.0),
    "h": _c("glottal", "fricative", 0),
    "a": _v("velar", "lowvowel", 0.0, 0.5, 0), "e": _v("palatal", "midvowel", 0.5, 1.0, 0),
    "i": _v("palatal", "highvowel", 1.0, 1.0, 0), "o": _v("velar", "midvowel", 0.5, 0.0, 1),
    "u": _v("velar", "highvowel", 1.0, 0.0, 1),
}
SALIENCE = {"syllabic": 5, "place": 40, "manner": 50, "voice": 10, "nasal": 10, "retroflex": 10,
            "lateral": 10, "aspirated": 5, "long": 1, "high": 5, "back": 5, "round": 5}
R_C = ["syllabic", "manner", "voice", "nasal", "retroflex", "lateral", "aspirated", "place"]
R_V = ["syllabic", "nasal", "retroflex", "high", "back", "round", "long"]
ALINE_C_SKIP = -10.0
ALINE_C_SUB = 35.0
ALINE_C_EXP = 45.0
ALINE_C_VWL = 10.0

PHONEME_ORDER = "pbtdkgfvszTSCJmnlrwyhaeiou"
PHONEME_INDEX = {p: i for i, p in enumerate(PHONEME_ORDER)}
VOWEL = [1 if PHONEME_FEATURES[p]["syllabic"] == 1.0 else 0 for p in PHONEME_ORDER]


def _delta(p: str, q: str) -> float:
    fp, fq = PHONEME_FEATURES[p], PHONEME_FEATURES[q]
    feats = R_V if (fp["syllabic"] == 1.0 and fq["syllabic"] == 1.0) else R_C
    total = 0.0
    for f in feats:
        total += abs(fp[f] - fq[f]) * SALIENCE[f]
    return round(total, 6)


# DELTA[i][j]: feature distance between phonemes i and j, rounded to 6 places so
# that the exported table and the Python table hold the very same numbers.
DELTA = [[_delta(p, q) for q in PHONEME_ORDER] for p in PHONEME_ORDER]


def export_tables() -> dict:
    return {
        "phoneme_rules": PHONEME_RULES,
        "metaphone_rules": METAPHONE_RULES,
        "soundex_codes": SOUNDEX_CODES,
        "editex_groups": EDITEX_GROUPS,
        "aline": {
            "phonemes": PHONEME_ORDER, "vowel": VOWEL, "delta": DELTA,
            "c_skip": ALINE_C_SKIP, "c_sub": ALINE_C_SUB, "c_exp": ALINE_C_EXP, "c_vwl": ALINE_C_VWL,
        },
    }
