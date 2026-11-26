"""Name cleaning shared by every step.

`normalize_substance` and `normalize_name` are line-for-line ports of
src/core/normalize.ts, so the Python tables and the browser agree on what
"the same drug" means.
"""
from __future__ import annotations

import re

HYDRATE_WORDS = [
    "hydrate", "monohydrate", "dihydrate", "trihydrate", "hemihydrate", "sesquihydrate",
    "pentahydrate", "hemipentahydrate", "hexahydrate", "heptahydrate", "anhydrous", "unspecified", "form",
]
SALT_WORDS = set([
    "hydrochloride", "hcl", "dihydrochloride", "hydrobromide", "bromide", "chloride", "iodide",
    "sulfate", "bisulfate", "phosphate", "diphosphate", "acetate", "citrate", "tartrate", "bitartrate",
    "maleate", "fumarate", "hemifumarate", "succinate", "ethylsuccinate", "mesylate", "besylate",
    "tosylate", "napsylate", "lactate", "lactobionate", "gluconate", "malate", "oxalate", "pamoate",
    "hyclate", "stearate", "sodium", "disodium", "monosodium", "potassium", "dipotassium", "calcium",
    "magnesium", "tromethamine", "meglumine", "valerate", "cypionate", "propionate", "dipropionate",
    "enanthate", "decanoate", "palmitate", "furoate", "butyrate", "dimaleate", "ditosylate", "esylate",
    "edisylate", "adipate", "laurylsulfate", "s-malate", "dimesylate", "hemitartrate", "xinafoate",
    "camsylate", "etexilate", "methylbromide",
] + HYDRATE_WORDS)
HYDRATES = set(HYDRATE_WORDS)
CATIONS = set([
    "sodium", "potassium", "calcium", "magnesium", "ammonium", "zinc", "ferrous", "ferric",
    "lithium", "cupric", "aluminum", "barium", "silver", "trisodium",
])


def normalize_substance(text: str) -> str:
    """One active ingredient without its salt, ester or hydrate words."""
    s = re.sub(r"\([^)]*\)", " ", text.lower()).replace(",", " ")
    words = s.split()
    while len(words) > 1 and words[0] in HYDRATES:
        words.pop(0)
    if not words:
        return ""
    if words[0] in CATIONS:
        while len(words) > 1 and words[-1] in HYDRATES:
            words.pop()
        return " ".join(words)
    while len(words) > 1 and words[-1] in SALT_WORDS:
        words.pop()
    return " ".join(words)


def normalize_name(text: str) -> str:
    """A full generic name, which may be a combination. Ingredients are sorted."""
    parts = [normalize_substance(p) for p in re.split(r"\s+and\s+|\s*/\s*|;\s*", text, flags=re.I)]
    return " and ".join(sorted(set(p for p in parts if p)))


def key(name: str) -> str:
    """The letters the similarity measures compare: lower case a to z only."""
    return re.sub(r"[^a-z]", "", name.lower())


# Words that describe the package, not the name. A reported product name is
# cut at the first of these (or at the first token that contains a digit).
FORM_WORDS = set("""
tab tabs tablet tablets cap caps capsule capsules inj injection injectable solution soln sol
suspension susp cream ointment oint gel lotion patch syrup elixir drops spray inhaler vial vials
ampule ampul ampoule amp syringe pen kit oral iv im sc intravenous topical ophthalmic nasal
mg mcg ml g gm iu units unit meq er xr sr cr dr ec la xl odt hfa film coated extended release
delayed usp nf generic unknown unspecified nos powder liquid concentrate infusion for in
""".split())
# Reported "names" that are not a drug name at all.
NOT_A_NAME = set("""
unknown unspecified drug medication product dietarysupplement supplement vitamin vitamins
other placebo unk none multivitamin
""".split())


def clean_reported_name(text: str) -> str:
    """Turn a FAERS `medicinalproduct` string into a plain lower-case name.

    Steps: lower case; drop text in brackets; turn punctuation into spaces
    (a hyphen is kept inside a word); cut at the first token that holds a
    digit or is a package word such as "tablets" or "mg".
    """
    s = text.lower()
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"[^a-z0-9\- ]", " ", s)
    out = []
    for tok in s.split():
        bare = tok.strip("-")
        if not bare:
            continue
        if re.search(r"\d", bare) or bare in FORM_WORDS:
            break
        out.append(bare)
    return " ".join(out)
