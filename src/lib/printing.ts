import { tr } from "../i18n/core";
/** Same stack as index.css; no downloaded fonts — whatever the PC has installed. */
const URDU_FONTS =
  '"Noto Nastaliq Urdu","Jameel Noori Nastaleeq","Urdu Typesetting","Noto Naskh Arabic","Segoe UI",Tahoma,sans-serif';
/**
 * Custom page for non-receipt prints (barcode labels): `page` is the CSS `@page` size
 * (e.g. "38mm 25mm"), printed with no page margin; `css` is appended to the stylesheet.
 */
export type PrintPage = { page: string; css?: string };
export function printElement(
  element: HTMLElement | null,
  width: "58" | "80" | "a4" = "80",
  custom?: PrintPage,
) {
  if (!element)
    throw new Error(tr("print.nothing"));
  const frame = document.createElement("iframe");
  frame.title = "Print preview";
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    throw new Error(tr("print.noPreview"));
  }
  // The printed copy keeps the language and direction it has on screen (an Urdu
  // receipt prints right-to-left even from an English screen, and vice versa).
  const dir = getComputedStyle(element).direction === "rtl" ? "rtl" : "ltr";
  const lang =
    element.closest("[lang]")?.getAttribute("lang") ||
    document.documentElement.lang ||
    "en";
  doc.open();
  doc.write(
    `<!doctype html><html lang="${lang === "ur" ? "ur" : "en"}" dir="${dir}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>Tech POS print</title><style>${custom ? `@page{size:${custom.page};margin:0}` : `@page{size:${width === "a4" ? "A4" : width + "mm auto"};margin:${width === "a4" ? "15mm" : "3mm"}}`}body{font:12px ui-monospace,monospace;color:#111;background:white;margin:0;max-width:${custom ? "none" : width === "a4" ? "180mm" : Number(width) - 6 + "mm"}}h2{text-align:center;font-size:17px}p{line-height:1.5}table{width:100%;border-collapse:collapse}th,td{text-align:start;padding:5px 0;font-size:11px;vertical-align:top;overflow-wrap:anywhere}th+th,td+td{text-align:end;white-space:nowrap;padding-inline-start:6px}:lang(ur){font-family:${URDU_FONTS};line-height:1.9}[lang=ur] td,[lang=ur] th{font-size:12px}bdi[dir=ltr]{font-family:ui-monospace,monospace}h2,p{overflow-wrap:anywhere}.receipt-pending{font-weight:bold;border:1px dashed #333;padding:6px}small{font-size:10px}.receipt-total{font-size:18px;font-weight:bold}.receipt-rule{border-top:1px dashed #333;margin:12px 0}.receipt-status{font-weight:bold;border:1px solid #333;padding:8px}.receipt-head{text-align:center}.receipt-head h2{margin:4px 0}.receipt-head p{margin:2px 0}.receipt-logo{display:block;margin:0 auto 6px;max-width:100%;max-height:80px;object-fit:contain}.receipt-text-line{display:block}.receipt-thanks{text-align:center;font-weight:bold}.jobcard-title{text-align:center;font-weight:bold;margin:6px 0 0}.jobcard-number{text-align:center;font-size:26px;font-weight:bold;letter-spacing:1px;margin:2px 0 6px}.jobcard-cut{border-top:1px dashed #333;margin:22px 0 14px;padding-top:2px;text-align:center}.jobcard-sign{margin-top:30px;border-top:1px solid #333;padding-top:4px}button{display:none}${custom?.css ?? ""}</style></head><body>${element.outerHTML}</body></html>`,
  );
  doc.close();
  const win = frame.contentWindow;
  if (!win) {
    frame.remove();
    throw new Error(tr("print.unavailable"));
  }
  win.onafterprint = () => frame.remove();
  try {
    win.focus();
    win.print();
  } catch {
    frame.remove();
    throw new Error(tr("print.dialogFailed"));
  }
  return true;
}
