// Barcode encoders for printed shelf/product labels. Pure functions, no dependencies.
// A symbol is described as a string of modules ("1" = bar, "0" = space) so any renderer
// (SVG here) can draw it. EAN-13 / EAN-8 / UPC-A follow GS1; everything else is Code 128-B.

/** GS1 mod-10 check digit for the body (EAN-13: 12 digits, EAN-8: 7, UPC-A: 11). */
export function checkDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new Error("Digits only.");
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // Weights 3,1,3,… starting from the rightmost body digit.
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}
/** True for an all-digit code of the given length whose last digit is a valid check digit. */
export function validGtin(code: string, length?: 8 | 12 | 13): boolean {
  if (!/^\d+$/.test(code)) return false;
  if (length ? code.length !== length : ![8, 12, 13].includes(code.length))
    return false;
  return checkDigit(code.slice(0, -1)) === Number(code.slice(-1));
}
export const isEan13 = (code: string) => validGtin(code, 13);
export const isEan8 = (code: string) => validGtin(code, 8);
export const isUpcA = (code: string) => validGtin(code, 12);
/** Append the check digit to a 12-digit (EAN-13) or 7-digit (EAN-8) body. */
export function withCheckDigit(body: string) {
  return body + checkDigit(body);
}

// ── EAN / UPC ──
const L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
/** Right-hand (R) codes are the complement of L. */
const R = L.map((p) => [...p].map((b) => (b === "1" ? "0" : "1")).join(""));
/** Even-parity (G) codes are R reversed. */
const G = R.map((p) => [...p].reverse().join(""));
/** Left-half parity pattern (6 digits) chosen by the first EAN-13 digit. */
const PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];
const digitsOf = (code: string) => [...code].map((c) => c.charCodeAt(0) - 48);
/** 95 modules for a valid 13-digit EAN-13 (a 12-digit UPC-A is EAN-13 with a leading 0). */
export function encodeEan13(code: string): string {
  if (!isEan13(code)) throw new Error("Not a valid EAN-13 code.");
  const d = digitsOf(code);
  const parity = PARITY[d[0]];
  let out = "101";
  for (let i = 1; i <= 6; i++)
    out += (parity[i - 1] === "L" ? L : G)[d[i]];
  out += "01010";
  for (let i = 7; i <= 12; i++) out += R[d[i]];
  return out + "101";
}
/** 67 modules for a valid 8-digit EAN-8. */
export function encodeEan8(code: string): string {
  if (!isEan8(code)) throw new Error("Not a valid EAN-8 code.");
  const d = digitsOf(code);
  let out = "101";
  for (let i = 0; i < 4; i++) out += L[d[i]];
  out += "01010";
  for (let i = 4; i < 8; i++) out += R[d[i]];
  return out + "101";
}

// ── Code 128 ──
/** Bar/space widths of Code 128 symbols 0–106 (106 = stop, 7 elements). */
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];
const START_B = 104;
const STOP = 106;
function widthsToModules(widths: string) {
  let out = "";
  for (let i = 0; i < widths.length; i++)
    out += (i % 2 === 0 ? "1" : "0").repeat(Number(widths[i]));
  return out;
}
/** True when every character is printable ASCII (Code 128 set B: space … DEL-1). */
export const code128Encodable = (text: string) =>
  text.length > 0 && text.length <= 80 && /^[\x20-\x7e]+$/.test(text);
/** Code 128-B modules: start B, data, mod-103 checksum, stop (with its final bar). */
export function encodeCode128B(text: string): string {
  if (!code128Encodable(text))
    throw new Error("This code has characters a barcode cannot print.");
  const values = [...text].map((c) => c.charCodeAt(0) - 32);
  let sum = START_B;
  values.forEach((v, i) => (sum += v * (i + 1)));
  return [START_B, ...values, sum % 103, STOP]
    .map((v) => widthsToModules(C128[v]))
    .join("");
}

// ── Choosing a symbology ──
export type BarcodeSymbol = {
  kind: "ean13" | "ean8" | "upca" | "code128";
  /** "1" = bar, "0" = space, without quiet zones. */
  modules: string;
  /** Quiet zone (modules) to leave on each side. */
  quiet: [number, number];
  /** Human-readable digits printed under the bars. */
  text: string;
};
/**
 * Best symbol for a stored barcode: EAN-13 / EAN-8 / UPC-A when the digits carry a valid
 * check digit (so the printed label scans back to exactly the stored code), otherwise
 * Code 128-B. Returns null for text no barcode can carry (e.g. non-Latin letters).
 */
export function symbolFor(code: string): BarcodeSymbol | null {
  const value = code.trim();
  if (isEan13(value))
    return { kind: "ean13", modules: encodeEan13(value), quiet: [11, 7], text: value };
  if (isEan8(value))
    return { kind: "ean8", modules: encodeEan8(value), quiet: [7, 7], text: value };
  if (isUpcA(value))
    return {
      kind: "upca",
      modules: encodeEan13("0" + value),
      quiet: [9, 9],
      text: value,
    };
  if (code128Encodable(value))
    return { kind: "code128", modules: encodeCode128B(value), quiet: [10, 10], text: value };
  return null;
}
/** Bars as [x, width] runs in module units (quiet zone included in x). */
export function barRuns(symbol: BarcodeSymbol): [number, number][] {
  const runs: [number, number][] = [];
  const m = symbol.modules;
  let i = 0;
  while (i < m.length) {
    if (m[i] === "1") {
      let j = i;
      while (j < m.length && m[j] === "1") j++;
      runs.push([symbol.quiet[0] + i, j - i]);
      i = j;
    } else i++;
  }
  return runs;
}
export const totalModules = (symbol: BarcodeSymbol) =>
  symbol.quiet[0] + symbol.modules.length + symbol.quiet[1];

// ── In-store and scale (price-embedded) codes ──
/** GS1 restricted-circulation prefixes used in this shop. */
export const IN_STORE_PREFIX = "21";
export const SCALE_PREFIX = "22";
export const MAX_PLU = 99999;
/** Largest weight a 5-digit gram field can carry (99.999 kg). */
export const MAX_GRAMS = 99999;
/**
 * Scale label code: "22" + PLU (5 digits) + weight in grams (5 digits) + check digit.
 * PLU 12 at 2.5 kg → 2200012025000.
 */
export function scaleBarcode(plu: number, grams: number): string {
  if (!Number.isInteger(plu) || plu < 1 || plu > MAX_PLU)
    throw new Error("PLU must be between 1 and 99999.");
  if (!Number.isInteger(grams) || grams < 1 || grams > MAX_GRAMS)
    throw new Error("Weight must be between 0.001 and 99.999 kg.");
  return withCheckDigit(
    SCALE_PREFIX +
      String(plu).padStart(5, "0") +
      String(grams).padStart(5, "0"),
  );
}
/** Weight in kg as a 3-dp decimal string ("2.5" / "2.500") → whole grams, or null if invalid. */
export function gramsOf(kg: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{1,3}))?$/.exec(kg.trim());
  if (!m) return null;
  const grams = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return grams >= 1 && grams <= MAX_GRAMS ? grams : null;
}
/** Read a scanned scale label. Null unless it is a valid 13-digit "22…" EAN with weight > 0. */
export function parseScaleBarcode(
  code: string,
): { plu: number; grams: number } | null {
  const value = code.trim();
  if (!value.startsWith(SCALE_PREFIX) || !isEan13(value)) return null;
  const plu = Number(value.slice(2, 7));
  const grams = Number(value.slice(7, 12));
  return plu >= 1 && grams >= 1 ? { plu, grams } : null;
}
/** Grams as a 3-dp kg quantity string for the cart ("2500" → "2.500"). */
export function kgText(grams: number) {
  return `${Math.floor(grams / 1000)}.${String(grams % 1000).padStart(3, "0")}`;
}
