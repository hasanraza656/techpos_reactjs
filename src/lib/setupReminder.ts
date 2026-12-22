/**
 * Business setup is offered on the dashboard until it is completed. Skipping it
 * hides it for the rest of that calendar day (the user's local day).
 */
const key = (tenant: string) => `techpos:setup-snooze:${tenant}`;
const today = () => new Date().toDateString();

/** The API returns UTC timestamps without a zone ("2026-12-22 16:00:00"). */
function localDay(stamp: string) {
  const iso = stamp.includes("T") ? stamp : `${stamp.replace(" ", "T")}Z`;
  return new Date(iso).toDateString();
}

/** Device-only fallback, for when the skip could not be saved to the server. */
export function snoozeSetup(tenant: string) {
  try {
    sessionStorage.setItem(key(tenant), today());
  } catch {
    // Storage blocked: the server's deferred_at still applies.
  }
}

export function shouldPromptSetup(
  tenant: string,
  onboarding: { completed_at: string | null; deferred_at?: string | null },
) {
  if (onboarding.completed_at) return false;
  try {
    if (sessionStorage.getItem(key(tenant)) === today()) return false;
  } catch {
    // Fall through to the server value.
  }
  return (
    !onboarding.deferred_at || localDay(onboarding.deferred_at) !== today()
  );
}
