// Turns a drug name as written on a label or typed into a search box into
// the plain generic name we compare on. "Midazolam Hydrochloride" and
// "midazolam" are the same drug; "potassium chloride" stays as it is.

// Salt, ester and water-of-hydration words that do not change which drug it is.
const SALT_WORDS = new Set([
  "hydrochloride", "hcl", "dihydrochloride", "hydrobromide", "bromide", "chloride", "iodide",
  "sulfate", "bisulfate", "phosphate", "diphosphate", "acetate", "citrate", "tartrate", "bitartrate",
  "maleate", "fumarate", "hemifumarate", "succinate", "ethylsuccinate", "mesylate", "besylate",
  "tosylate", "napsylate", "lactate", "lactobionate", "gluconate", "malate", "oxalate", "pamoate",
  "hyclate", "stearate", "sodium", "disodium", "monosodium", "potassium", "dipotassium", "calcium",
  "magnesium", "tromethamine", "meglumine", "valerate", "cypionate", "propionate", "dipropionate",
  "enanthate", "decanoate", "palmitate", "furoate", "butyrate", "dimaleate", "ditosylate", "esylate",
  "edisylate", "adipate", "laurylsulfate", "s-malate", "dimesylate", "hemitartrate", "xinafoate", "camsylate", "etexilate", "methylbromide",
  ...HYDRATE_WORDS(),
]);

// Water and filler words that never change the drug, even after a cation.
function HYDRATE_WORDS(): string[] {
  return [
    "hydrate", "monohydrate", "dihydrate", "trihydrate", "hemihydrate", "sesquihydrate",
    "pentahydrate", "hemipentahydrate", "hexahydrate", "heptahydrate", "anhydrous", "unspecified", "form",
  ];
}
const HYDRATES = new Set(HYDRATE_WORDS());

// When the name starts with one of these, the salt word is the drug itself
// (sodium chloride, potassium chloride, magnesium sulfate), so keep it whole.
const CATIONS = new Set([
  "sodium", "potassium", "calcium", "magnesium", "ammonium", "zinc", "ferrous", "ferric",
  "lithium", "cupric", "aluminum", "barium", "silver", "trisodium",
]);

export function normalizeSubstance(input: string): string {
  const words = input
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[,]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && HYDRATES.has(words[0])) words.shift();
  if (words.length === 0) return "";
  if (CATIONS.has(words[0])) {
    while (words.length > 1 && HYDRATES.has(words[words.length - 1])) words.pop();
    return words.join(" ");
  }
  while (words.length > 1 && SALT_WORDS.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/**
 * Normalizes a full name, which may be a combination like "b and a".
 * Ingredients are sorted, the same way scripts/build-data.mjs names combos.
 */
export function normalizeName(input: string): string {
  const parts = input
    .split(/\s+and\s+|\s*\/\s*|;\s*/i)
    .map(normalizeSubstance)
    .filter(Boolean);
  return [...new Set(parts)].sort().join(" and ");
}
