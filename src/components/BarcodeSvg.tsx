import type { CSSProperties } from "react";
import { barRuns, symbolFor, totalModules } from "../lib/barcode";

/**
 * Scannable barcode as inline SVG (prints through the CSP-safe print frame as-is).
 * EAN-13/EAN-8/UPC-A for valid retail codes, Code 128-B otherwise. Bars stretch to the
 * element's width; set the height with `style`. Renders nothing for unprintable text.
 */
export function BarcodeSvg({
  code,
  style,
  title,
}: {
  code: string;
  style?: CSSProperties;
  title?: string;
}) {
  const symbol = symbolFor(code);
  if (!symbol) return null;
  const width = totalModules(symbol);
  // One path; each bar is a closed rectangle in module units.
  const d = barRuns(symbol)
    .map(([x, w]) => `M${x} 0h${w}v10h-${w}z`)
    .join("");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} 10`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      role="img"
      aria-label={title ?? code}
      style={{ display: "block", width: "100%", ...style }}
    >
      <path d={d} fill="#000" />
    </svg>
  );
}
