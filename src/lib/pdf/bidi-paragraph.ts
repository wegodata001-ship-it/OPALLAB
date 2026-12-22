import bidiFactory from "bidi-js";
import { pickFont } from "@/lib/pdf/rtl";

const bidi = bidiFactory();
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "«": "»", "»": "«" };

/** Logical → visual order; brackets on RTL levels are mirrored (bidi-js returns no mirror map for them). */
function toVisual(text: string): string {
  const levels = bidi.getEmbeddingLevels(text, "rtl");
  const chars = Array.from(text);
  chars.forEach((ch, i) => {
    if (levels.levels[i] % 2 === 1 && MIRROR[ch]) chars[i] = MIRROR[ch];
  });
  for (const [start, end] of bidi.getReorderSegments(text, levels)) {
    const slice = chars.slice(start, end + 1).reverse();
    for (let i = 0; i < slice.length; i++) chars[start + i] = slice[i];
  }
  return chars.join("");
}

const RTL_CHAR_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

type ParagraphOpts = {
  /** Available line width in points. */
  width: number;
  fontSize?: number;
  bold?: boolean;
  color?: string;
  alignment?: "right" | "center" | "left";
};

/** Conservative glyph width estimate (em) — keeps lines inside the box; real glyphs are narrower. */
function estimateWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const ch of text) em += ch === " " ? 0.28 : /[0-9.,:()\-/]/.test(ch) ? 0.58 : 0.64;
  return em * fontSize;
}

function wrapLogical(text: string, width: number, fontSize: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && estimateWidth(candidate, fontSize) > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

/**
 * pdfmake lays words out left-to-right and the font engine reverses each RTL word on its own,
 * so a Hebrew line is fed in visual word order with each RTL word kept in logical letter order,
 * and spaces as separate pieces. Lines are wrapped here (logical order) and never re-wrapped.
 */
export function bidiParagraph(text: string, opts: ParagraphOpts) {
  const fontSize = opts.fontSize ?? 10;
  const value = text.trim() || "—";
  const style = {
    fontSize,
    ...(opts.bold ? { bold: true } : {}),
    ...(opts.color ? { color: opts.color } : {}),
  };

  const lines = wrapLogical(value, opts.width, fontSize).map((logical) => {
    if (!RTL_CHAR_RE.test(logical)) {
      return { text: logical, font: pickFont(logical), noWrap: true, alignment: opts.alignment ?? "right", ...style };
    }
    const visual = toVisual(logical);
    const pieces: { text: string; font: string }[] = [];
    visual.split(/( +)/).forEach((token) => {
      if (!token) return;
      const text = RTL_CHAR_RE.test(token) ? Array.from(token).reverse().join("") : token;
      pieces.push({ text, font: pickFont(token) });
    });
    return { text: pieces, noWrap: true, alignment: opts.alignment ?? "right", ...style };
  });

  return lines.length === 1 ? lines[0] : { stack: lines };
}
