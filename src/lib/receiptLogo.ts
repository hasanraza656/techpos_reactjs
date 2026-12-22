import { businessStore } from "./offline";

/** Thermal heads are 384 dots wide at 58mm/203dpi; wider logos only cost ink and time. */
const maxWidth = 384;
const cacheKey = "receipt-logo";
type CachedLogo = { public_id: string; data: string; at: string };
export type LogoDescriptor = { public_id: string; url: string } | null | undefined;

/** Only the API's own authenticated media route is fetched (never arbitrary URLs). */
function mediaUrl(url: string) {
  return /^\/api\/v1\/media\/[0-9a-f-]{36}$/i.test(url) ? url : null;
}

async function decode(blob: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if ("createImageBitmap" in window) return createImageBitmap(blob);
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** Grayscale PNG on white (thermal printers print transparency as black on some drivers). */
async function grayscalePng(blob: Blob) {
  const image = await decode(blob);
  const scale = Math.min(1, maxWidth / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  if ("close" in image && typeof image.close === "function") image.close();
  const pixels = ctx.getImageData(0, 0, width, height);
  const d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = y;
    d[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * The current business logo as a grayscale PNG data URL for receipts, or null.
 * Converted once per logo `public_id` and kept in this user+business's offline store so
 * offline receipts still carry it. Never throws: a missing logo must not block printing.
 */
export async function receiptLogo(
  user: string,
  tenant: string,
  logo: LogoDescriptor,
): Promise<string | null> {
  if (!logo?.public_id) return null;
  const url = mediaUrl(logo.url);
  if (!url) return null;
  let cached: CachedLogo | undefined;
  try {
    const db = businessStore(tenant, user);
    try {
      cached = (await db.metadata.get(cacheKey))?.value as CachedLogo | undefined;
    } finally {
      db.close();
    }
  } catch {
    cached = undefined;
  }
  if (cached?.public_id === logo.public_id && cached.data.startsWith("data:image/png"))
    return cached.data;
  try {
    const response = await fetch(url, {
      credentials: "include",
      headers: { Accept: "image/*", "X-Requested-With": "XMLHttpRequest" },
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) return null;
    const data = await grayscalePng(blob);
    try {
      const db = businessStore(tenant, user);
      try {
        await db.metadata.put({
          key: cacheKey,
          value: { public_id: logo.public_id, data, at: new Date().toISOString() },
        });
      } finally {
        db.close();
      }
    } catch {
      // Caching is best effort; the logo still prints this time.
    }
    return data;
  } catch {
    return null;
  }
}
