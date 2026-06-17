/* =========================================================
   Cross-language search engine
   - Russian Cyrillic ↔ Latin (passport-style + Yandex rules)
   - Uzbek Cyrillic ↔ Latin (modern Uzbek standard)
   - English Latin (passes through)
   - Builds multi-variant haystacks so query in ANY language hits ANY language
   ========================================================= */

const RU_CYR_TO_LAT = {
  "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "yo",
  "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
  "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
  "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
  "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
};

const UZ_CYR_TO_LAT = {
  "а": "a", "б": "b", "в": "v", "г": "g", "ғ": "g", "д": "d", "е": "e",
  "ё": "yo", "ж": "j", "з": "z", "и": "i", "й": "y", "к": "k", "қ": "q",
  "л": "l", "м": "m", "н": "n", "о": "o", "ў": "o", "п": "p", "р": "r",
  "с": "s", "т": "t", "у": "u", "ф": "f", "х": "x", "ҳ": "h", "ц": "s",
  "ч": "ch", "ш": "sh", "ъ": "", "ы": "i", "ь": "", "э": "e", "ю": "yu",
  "я": "ya",
};

/* Latin → Russian Cyrillic (digraphs FIRST so longer wins) */
const LAT_TO_RU_PAIRS = [
  ["shch", "щ"], ["yo", "ё"], ["zh", "ж"], ["sh", "ш"], ["ch", "ч"],
  ["ts", "ц"], ["kh", "х"], ["yu", "ю"], ["ya", "я"], ["ye", "е"], ["yi", "и"],
  ["a", "а"], ["b", "б"], ["c", "ц"], ["d", "д"], ["e", "е"], ["f", "ф"],
  ["g", "г"], ["h", "х"], ["i", "и"], ["j", "ж"], ["k", "к"], ["l", "л"],
  ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"], ["q", "к"], ["r", "р"],
  ["s", "с"], ["t", "т"], ["u", "у"], ["v", "в"], ["w", "в"], ["x", "кс"],
  ["y", "й"], ["z", "з"],
];

/* Latin → Uzbek Cyrillic */
const LAT_TO_UZ_PAIRS = [
  ["gʻ", "ғ"], ["oʻ", "ў"], ["g'", "ғ"], ["o'", "ў"],
  ["sh", "ш"], ["ch", "ч"], ["yo", "ё"], ["yu", "ю"], ["ya", "я"],
  ["a", "а"], ["b", "б"], ["v", "в"], ["g", "г"], ["d", "д"], ["e", "е"],
  ["j", "ж"], ["z", "з"], ["i", "и"], ["y", "й"], ["k", "к"], ["q", "қ"],
  ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"], ["r", "р"],
  ["s", "с"], ["t", "т"], ["u", "у"], ["f", "ф"], ["x", "х"], ["h", "ҳ"],
];

function applyCharMap(str, map) {
  let out = "";
  for (const ch of str) out += map[ch] !== undefined ? map[ch] : ch;
  return out;
}

function applyDigraphMap(str, pairs) {
  let s = str;
  for (const [from, to] of pairs) s = s.split(from).join(to);
  return s;
}

const RE_PUNCT_DASH = /[‐-―−/_\-.]+/g;
const RE_NON_ALPHA = /[^\p{L}\p{N}\s'ʻ']+/gu;
const RE_SPACE = /\s+/g;

export function basicNormalize(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(RE_PUNCT_DASH, " ")
    .replace(RE_NON_ALPHA, " ")
    .replace(RE_SPACE, " ")
    .trim();
}

/* Detect script of a token */
function detectScripts(s) {
  return {
    cyr: /[Ѐ-ӿ]/.test(s),
    lat: /[a-z]/.test(s),
  };
}

/* Generate all useful variants of a string (lowercase, normalised).
   The variants are concatenated into a search haystack so a query
   in any language hits any stored language. */
export function generateVariants(input) {
  const base = basicNormalize(input);
  if (!base) return [];

  const variants = new Set([base]);
  const { cyr, lat } = detectScripts(base);

  if (cyr) {
    variants.add(applyCharMap(base, RU_CYR_TO_LAT));
    variants.add(applyCharMap(base, UZ_CYR_TO_LAT));
  }
  if (lat) {
    variants.add(applyDigraphMap(base, LAT_TO_RU_PAIRS));
    variants.add(applyDigraphMap(base, LAT_TO_UZ_PAIRS));
  }

  return Array.from(variants).filter(Boolean);
}

/* Pre-compute haystack for an employee. Pass all searchable fields. */
export function buildHaystack(...fields) {
  const out = new Set();
  for (const f of fields) {
    if (!f) continue;
    for (const v of generateVariants(f)) out.add(v);
  }
  return Array.from(out).join(" ");
}

/* Phone canonical: digits + leading + */
export function canonPhone(v) {
  return String(v ?? "").replace(/[^\d+]/g, "");
}

/* Check whether `query` matches a pre-computed haystack */
export function matchHaystack(haystack, query) {
  if (!haystack || !query) return false;
  const qv = generateVariants(query);
  if (!qv.length) return false;
  return qv.some((v) => haystack.includes(v));
}

/* Lightweight highlighter — produces segments for rendering with <mark> */
export function highlightSegments(text, query) {
  const original = String(text ?? "");
  if (!original) return [{ text: "", match: false }];
  if (!query) return [{ text: original, match: false }];

  const qv = generateVariants(query).filter(Boolean);
  if (!qv.length) return [{ text: original, match: false }];

  // First, try a direct lowercase match on the original text (best fidelity)
  const lc = original.toLowerCase();
  for (const v of qv) {
    const idx = lc.indexOf(v);
    if (idx !== -1) {
      return [
        { text: original.slice(0, idx), match: false },
        { text: original.slice(idx, idx + v.length), match: true },
        { text: original.slice(idx + v.length), match: false },
      ];
    }
  }

  // Otherwise: token-level — if any token in original normalizes to a variant
  // that contains the query, we highlight whole token.
  const tokens = original.split(/(\s+)/);
  let any = false;
  const out = tokens.map((tok) => {
    if (/^\s+$/.test(tok)) return { text: tok, match: false };
    const tnorm = basicNormalize(tok);
    const tvars = generateVariants(tok);
    const hit = qv.some((v) => tnorm.includes(v) || tvars.some((tv) => tv.includes(v)));
    if (hit) any = true;
    return { text: tok, match: hit };
  });
  return any ? out : [{ text: original, match: false }];
}
