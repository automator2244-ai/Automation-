// Right-to-left text support for pdf-lib.
// pdf-lib draws glyphs strictly left-to-right, so Hebrew (and mixed
// Hebrew/English/number) strings must be converted from logical order to
// visual order first, using the Unicode Bidirectional Algorithm (bidi-js).
import bidiFactory from "bidi-js";

const bidi = bidiFactory();
const RTL_CHARS = /[\u0590-\u05FF\uFB1D-\uFB4F]/;

export function hasRtl(text: string): boolean {
  return RTL_CHARS.test(text);
}

// Keep only characters our embedded font (Heebo) can draw: Latin, Hebrew,
// digits, common punctuation and a few symbols (₪ etc.). Anything else
// (emoji, check marks…) is dropped so pdf-lib never renders "tofu" boxes.
export function sanitize(text: string): string {
  return text
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "") // bidi control marks
    .replace(/[^\u0020-\u007E\u00A0-\u00FF\u0590-\u05FF\u2010-\u2027\u20AA\u2116]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Convert a logical-order string into the visual order to draw left-to-right.
// `base` is the paragraph direction ("rtl" for Hebrew sentences).
export function toVisual(text: string, base: "rtl" | "ltr" = "rtl"): string {
  const clean = sanitize(text);
  if (!hasRtl(clean)) return clean;
  const levels = bidi.getEmbeddingLevels(clean, base);
  const chars = clean.split("");
  // Mirror brackets etc. that resolved to an RTL (odd) level. Done per
  // character because getMirroredCharactersMap returns an empty map here.
  for (let i = 0; i < chars.length; i++) {
    if (levels.levels[i] & 1) {
      const m = bidi.getMirroredCharacter(chars[i]);
      if (m) chars[i] = m;
    }
  }
  const flips = bidi.getReorderSegments(clean, levels);
  for (const [start, end] of flips) {
    const slice = chars.slice(start, end + 1).reverse();
    for (let i = start; i <= end; i++) chars[i] = slice[i - start];
  }
  return chars.join("");
}
