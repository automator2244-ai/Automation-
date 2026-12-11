// Right-to-left text support for pdf-lib.
// pdf-lib draws glyphs strictly left-to-right, so Hebrew (and mixed
// Hebrew/English/number) strings must be converted from logical order to
// visual order first, using the Unicode Bidirectional Algorithm (bidi-js).
import bidiFactory from "bidi-js";

const bidi = bidiFactory();
const RTL_CHARS = /[֐-׿יִ-ﭏ]/;

export function hasRtl(text: string): boolean {
  return RTL_CHARS.test(text);
}

// Keep only characters our embedded font (Heebo) can draw: Latin, Hebrew,
// digits, common punctuation and a few symbols (₪ etc.). Anything else
// (emoji, check marks…) is dropped so pdf-lib never renders "tofu" boxes.
export function sanitize(text: string): string {
  return text
    .replace(/[‎‏‪-‮⁦-⁩]/g, "") // bidi control marks
    .replace(/[^ -~ -ÿ֐-׿‐-‧₪№]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// fontkit (used by pdf-lib for custom fonts) inspects the first "strong"
// character of every string it lays out, and if that is Hebrew it reverses the
// whole glyph run — digits and Latin included. To keep full control, callers
// draw a visual-order line as a sequence of runs: pure-Hebrew runs are passed
// pre-reversed (fontkit flips them back), everything else is passed as-is
// (fontkit leaves runs without Hebrew letters in LTR order).
const HEBREW_LETTER = /[֐-׿יִ-ﭏ]/;

export interface VisualRun {
  text: string; // what to hand to pdf-lib for this run
  measure: string; // the run in visual order (for width calculation)
}

export function visualRuns(visual: string): VisualRun[] {
  const runs: VisualRun[] = [];
  let cur = "";
  let curHeb = false;
  const flush = () => {
    if (!cur) return;
    runs.push({ text: curHeb ? cur.split("").reverse().join("") : cur, measure: cur });
    cur = "";
  };
  for (const ch of visual) {
    const heb = HEBREW_LETTER.test(ch);
    if (cur && heb !== curHeb) flush();
    curHeb = heb;
    cur += ch;
  }
  flush();
  return runs;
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
