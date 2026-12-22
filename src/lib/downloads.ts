import { ApiError, csrf, useClient } from "./api";
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/**
 * GET a non-JSON API document (CSV export, printable HTML) as a Blob. Sends the tenant
 * header and session cookies like `api()`, which a plain `<a href>` cannot. A JSON error
 * body becomes an ApiError.
 */
export async function apiBlob(path: string, accept: string): Promise<Blob> {
  const tenant = useClient.getState().tenant;
  await csrf();
  const response = await fetch(`/api/v1/${path}`, {
    credentials: "include",
    headers: {
      Accept: `${accept}, application/json`,
      "X-Tenant-ID": tenant,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ message: "The document could not be prepared." }));
    throw new ApiError(
      error.message ?? "Request failed.",
      response.status,
      error.errors ?? {},
    );
  }
  return response.blob();
}
export async function downloadApi(path: string, filename: string) {
  saveBlob(await apiBlob(path, "text/csv"), filename);
}
