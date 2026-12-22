import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { api, json, useClient } from "../lib/api";
import type { Business, Me } from "../lib/types";
import {
  I18nContext,
  applyDocumentLocale,
  activeLocale,
  directionOf,
  isLocale,
  readStoredLocale,
  resolveLocale,
  setActiveLocale,
  storeLocale,
  translate,
} from "./core";
import type { I18n, Locale, MessageKey, Vars } from "./core";

// First paint uses the last signed-in user's language on this device.
applyDocumentLocale(activeLocale());

/** Sign-in/registration pages are English-only for now; never flip them to RTL. */
const SIGNED_OUT =
  /^\/(login|register|forgot-password|reset-password|invitations)(\/|$)/;

/**
 * Read a query's cached data without adding an observer (an observer would take over
 * the query's options, and this provider must never fetch `auth/me` itself).
 */
function useCachedData<T>(key: QueryKey): T | undefined {
  const client = useQueryClient();
  const hash = JSON.stringify(key);
  const subscribe = useCallback(
    (onChange: () => void) => client.getQueryCache().subscribe(onChange),
    [client],
  );
  return useSyncExternalStore(subscribe, () =>
    client.getQueryData<T>(JSON.parse(hash) as QueryKey),
  );
}

/**
 * Active UI language: the user's own choice, else the business default (`en`/`ur`),
 * else the language cached on this device for that user, else English.
 * Reads the shared `["me"]` and `["business", tenant]` cache entries; never fetches.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const tenant = useClient((s) => s.tenant);
  const notify = useClient((s) => s.notify);
  const { pathname } = useLocation();
  const me = { data: useCachedData<Me>(["me"]) };
  const business = { data: useCachedData<Business>(["business", tenant]) };
  const [override, setOverride] = useState<{
    user: string;
    locale: Locale;
    preference: Locale | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const user = me.data?.user.public_id;
  const tenantLocale =
    business.data && business.data.tenant.public_id === tenant
      ? business.data.tenant.locale
      : undefined;
  const server = me.data
    ? resolveLocale(me.data.user.locale, tenantLocale)
    : null;
  const signedOut = SIGNED_OUT.test(pathname);
  const mine = override && override.user === user ? override : null;
  const locale: Locale = signedOut
    ? "en"
    : (mine?.locale ?? server ?? readStoredLocale(user) ?? activeLocale());
  // Module-level copy for `tr()` (errors thrown outside components).
  setActiveLocale(locale);
  useLayoutEffect(() => applyDocumentLocale(locale), [locale]);
  useEffect(() => {
    if (user && !signedOut && (server || mine)) storeLocale(user, locale);
  }, [user, signedOut, server, mine, locale]);
  const rawPreference = me.data?.user.locale;
  const preference: Locale | null = mine
    ? mine.preference
    : isLocale(rawPreference)
      ? rawPreference
      : null;
  const setLocale = useCallback(
    async (next: Locale | null) => {
      if (!user) return;
      const previous = locale;
      // Optimistic: switch at once, revert if the server refuses.
      setOverride({
        user,
        locale: next ?? resolveLocale(null, tenantLocale ?? "en") ?? "en",
        preference: next,
      });
      setSaving(true);
      try {
        const saved = await api<{ locale?: string | null } | undefined>(
          "account/preferences",
          json("PUT", { locale: next }),
        );
        const value =
          saved && "locale" in saved ? (saved.locale ?? null) : next;
        client.setQueryData<Me>(["me"], (old) =>
          old ? { ...old, user: { ...old.user, locale: value } } : old,
        );
        setOverride(null);
        void client.invalidateQueries({ queryKey: ["me"] });
      } catch {
        setOverride(null);
        notify(translate(previous, "lang.saveFailed"));
      } finally {
        setSaving(false);
      }
    },
    [user, locale, tenantLocale, client, notify, setOverride, setSaving],
  );
  const t = useCallback(
    (key: MessageKey, vars?: Vars) => translate(locale, key, vars),
    [locale],
  );
  const value = useMemo<I18n>(
    () => ({
      t,
      locale,
      dir: directionOf(locale),
      setLocale,
      preference,
      saving,
      canSave: !!user,
    }),
    [t, locale, setLocale, preference, saving, user],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
