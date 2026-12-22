import { createContext, useContext } from "react";
import { en } from "./en";
import type { MessageKey } from "./en";
import { ur } from "./ur";

export type { MessageKey };
/** UI languages. Other tenant locales (ur-Latn, ar, hi…) show the English UI for now. */
export type Locale = "en" | "ur";
/** Printed receipt language (business setting, snapshotted per document). */
export type ReceiptLanguage = "en" | "ur" | "both";
export type Vars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: Vars) => string;

export const isLocale = (v: unknown): v is Locale => v === "en" || v === "ur";
export const receiptLanguage = (v: unknown): ReceiptLanguage =>
  v === "ur" || v === "both" ? v : "en";
export const directionOf = (locale: Locale) => (locale === "ur" ? "rtl" : "ltr");

/** Fill `{name}` placeholders; unknown placeholders stay as written. */
export function fill(template: string, vars?: Vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
/** Raw message in a locale, falling back to English when the key is untranslated. */
export function message(locale: Locale, key: MessageKey): string {
  return (locale === "ur" ? ur[key] : undefined) ?? en[key];
}
export function translate(locale: Locale, key: MessageKey, vars?: Vars) {
  return fill(message(locale, key), vars);
}
/**
 * Business default → UI locale. A user's own choice (`en`/`ur`) wins; null follows the
 * business; a business locale that is not `en`/`ur` means English. `null` = not known yet.
 */
export function resolveLocale(
  userLocale: string | null | undefined,
  tenantLocale: string | null | undefined,
): Locale | null {
  if (isLocale(userLocale)) return userLocale;
  if (tenantLocale === undefined) return null;
  return tenantLocale === "ur" ? "ur" : "en";
}

// Per-user cache so the first paint (and offline mode) use the right language.
const LAST_KEY = "techpos:ui-locale";
const userKey = (user: string) => `techpos:ui-locale:${user}`;
export function readStoredLocale(user?: string): Locale | null {
  try {
    const value = localStorage.getItem(user ? userKey(user) : LAST_KEY);
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}
export function storeLocale(user: string, locale: Locale) {
  try {
    localStorage.setItem(userKey(user), locale);
    localStorage.setItem(LAST_KEY, locale);
  } catch {
    // Storage full or blocked: the server value still applies after sign-in.
  }
}

let active: Locale = readStoredLocale() ?? "en";
export const activeLocale = () => active;
export function setActiveLocale(locale: Locale) {
  active = locale;
}
/**
 * Translate with the current UI locale outside React (messages of errors thrown in
 * event handlers and helpers). Components should use `useI18n().t`.
 */
export const tr: Translate = (key, vars) => translate(active, key, vars);

/** `<html lang dir>` for the active UI language. */
export function applyDocumentLocale(locale: Locale) {
  const root = document.documentElement;
  if (root.lang !== locale) root.lang = locale;
  const dir = directionOf(locale);
  if (root.dir !== dir) root.dir = dir;
}

/** Payment method label in the given translator; unknown methods are shown as written. */
export function methodText(t: Translate, method: string) {
  const key = `method.${method}`;
  return key in en ? t(key as MessageKey) : method.replaceAll("_", " ");
}

export type I18n = {
  t: Translate;
  locale: Locale;
  dir: "ltr" | "rtl";
  /** Save the signed-in user's choice (`null` = follow the business default). */
  setLocale: (locale: Locale | null) => Promise<void>;
  /** The user's saved preference (`null` = business default), when known. */
  preference: Locale | null;
  /** A language save is in flight. */
  saving: boolean;
  /** A signed-in user is known, so a choice can be saved. */
  canSave: boolean;
};
export const I18nContext = createContext<I18n | null>(null);
export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (value) return value;
  const locale = activeLocale();
  return {
    t: tr,
    locale,
    dir: directionOf(locale),
    setLocale: async () => {},
    preference: null,
    saving: false,
    canSave: false,
  };
}
