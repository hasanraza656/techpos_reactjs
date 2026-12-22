import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Armchair,
  BookOpen,
  Boxes,
  Car,
  Check,
  CloudCheck,
  Coffee,
  Croissant,
  FileText,
  Gamepad2,
  Gem,
  Hammer,
  Laptop,
  LoaderCircle,
  PawPrint,
  Pill,
  Plug,
  Scissors,
  Search,
  Shirt,
  ShoppingBasket,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Store,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { api, ApiError, json, useClient } from "../lib/api";
import { useWorkspace } from "../App";
import type { Industry } from "../lib/types";
import { ErrorBox, Loading } from "../components/ui";
import { MediaPicker } from "../components/MediaPicker";
import { ModulesContent } from "./Configuration";
import { SetupChecklist } from "../components/SetupChecklist";
import { snoozeSetup } from "../lib/setupReminder";
import "../onboarding.css";

type Answers = Record<string, string>;
type Progress = {
  step: number;
  data: string;
  revision: number;
  completed_at: string | null;
  deferred_at: string | null;
};
const steps = [
  "Your industry",
  "How you work",
  "Business details",
  "Your tools",
  "Ready to go",
];
/** Shown first; the rest sit behind "Show all" so the screen stays calm. */
const popular = [
  "grocery",
  "superstore",
  "electronics",
  "mobile",
  "pharmacy",
  "restaurant",
  "fashion",
  "other",
];
const languages = {
  en: "English",
  ur: "اردو",
  "ur-Latn": "Roman Urdu",
  ar: "العربية",
  hi: "हिन्दी",
};
const industryIcons: Record<string, LucideIcon> = {
  superstore: ShoppingCart,
  grocery: ShoppingBasket,
  pharmacy: Pill,
  restaurant: UtensilsCrossed,
  cafe: Coffee,
  bakery: Croissant,
  fashion: Shirt,
  electronics: Laptop,
  electrical: Plug,
  mobile: Smartphone,
  hardware: Hammer,
  beauty: Sparkles,
  salon: Scissors,
  gaming: Gamepad2,
  bookstore: BookOpen,
  furniture: Armchair,
  automobile: Car,
  wholesale: Boxes,
  jewelry: Gem,
  pet_store: PawPrint,
  services: Wrench,
  invoice_only: FileText,
};
function IndustryIcon({ industry }: { industry: string }) {
  const Icon = industryIcons[industry] ?? Store;
  return <Icon size={20} strokeWidth={1.6} aria-hidden="true" />;
}
function ChoiceQuestion({
  title,
  value,
  options,
  onChange,
}: {
  title: string;
  value?: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <fieldset className="ob-question">
      <legend>{title}</legend>
      <div className="ob-pills" role="group" aria-label={title}>
        {options.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className="ob-pill"
            aria-pressed={value === key}
            onClick={() => onChange(value === key ? "" : key)}
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
/**
 * Covers the whole window. Rendered on <body> so the app behind can be made
 * inert (no tabbing or screen-reader access into the hidden shell).
 */
function FullScreen({
  children,
  message = false,
}: {
  children: ReactNode;
  message?: boolean;
}) {
  useEffect(() => {
    const app = document.getElementById("root");
    if (!app) return;
    app.inert = true;
    return () => {
      app.inert = false;
    };
  }, []);
  return createPortal(
    <div className={`ob ${message ? "ob-message" : ""}`} role="main">
      {children}
    </div>,
    document.body,
  );
}

export function OnboardingPage() {
  const { business } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const notify = useClient((s) => s.notify);
  const [answers, setAnswers] = useState<Answers>({});
  const [step, setStep] = useState(1);
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(0);
  const [navigating, setNavigating] = useState(false);
  const [error, setError] = useState<unknown>();
  const [conflict, setConflict] = useState(false);
  const latest = useRef<Answers>({});
  const revision = useRef(1);
  const blocked = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const navLock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const industries = useQuery({
    queryKey: ["industries"],
    queryFn: () => api<Industry[]>("industries"),
  });
  const progress = useQuery({
    queryKey: ["onboarding", business.tenant.public_id],
    queryFn: () => api<Progress>("onboarding"),
    // Never reuse a copy from an earlier visit: its step and revision are stale.
    gcTime: 0,
  });
  const hydrate = useCallback(
    (p: Progress) => {
      const saved = JSON.parse(p.data) as Answers;
      // Only answer fields are rehydrated; transport/control fields never become editable answers.
      const keys = [
        "industry_key",
        "business_model",
        "operation",
        "locations",
        "name",
        "phone",
        "address",
        "city",
        "country",
        "currency",
        "timezone",
        "locale",
      ];
      const a: Answers = {
        name: business.tenant.name,
        country: "PK",
        currency: business.tenant.currency,
        timezone: business.tenant.timezone,
        locale: business.tenant.locale,
      };
      keys.forEach((k) => {
        if (typeof saved[k] === "string") a[k] = saved[k];
      });
      latest.current = a;
      revision.current = p.revision;
      blocked.current = false;
      setAnswers(a);
      setStep(p.completed_at ? 1 : p.step);
      setDirty(false);
      setConflict(false);
      setError(undefined);
      setReady(true);
    },
    [business.tenant],
  );
  useEffect(() => {
    if (progress.data && !ready) hydrate(progress.data);
  }, [progress.data, ready, hydrate]);
  useEffect(() => {
    if (!ready) return;
    heading.current?.focus({ preventScroll: true });
    document
      .querySelectorAll(".ob-scroll")
      .forEach((el) => el.scrollTo({ top: 0 }));
  }, [step, ready]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const persist = useCallback(
    (
      snapshot: Answers,
      next: number,
      flags: { completed?: boolean; deferred?: boolean } = {},
    ) => {
      setPending((n) => n + 1);
      const task = queue.current
        .catch(() => undefined)
        .then(async () => {
          if (blocked.current)
            throw new Error(
              "Review the latest saved answers before continuing.",
            );
          const clean = Object.fromEntries(
            Object.entries(snapshot).map(([k, v]) => [
              k,
              v || (k === "name" ? business.tenant.name : null),
            ]),
          );
          try {
            const saved = await api<{ revision: number }>(
              "onboarding",
              json("PUT", {
                ...clean,
                step: next,
                revision: revision.current,
                ...flags,
              }),
            );
            revision.current = saved.revision;
            if (JSON.stringify(snapshot) === JSON.stringify(latest.current))
              setDirty(false);
            setError(undefined);
          } catch (e) {
            if (e instanceof ApiError && e.status === 409) {
              blocked.current = true;
              setConflict(true);
            }
            setError(e);
            throw e;
          }
        })
        .finally(() => setPending((n) => n - 1));
      queue.current = task;
      return task;
    },
    [business.tenant.name],
  );
  useEffect(() => {
    if (!ready || !dirty || navigating || conflict) return;
    const timer = setTimeout(() => {
      void persist({ ...latest.current }, step).catch(() => undefined);
    }, 750);
    return () => clearTimeout(timer);
  }, [answers, ready, dirty, navigating, conflict, step, persist]);
  function update(key: string, value: string) {
    const next = { ...latest.current, [key]: value };
    latest.current = next;
    setAnswers(next);
    setDirty(true);
  }
  async function move(
    next: number,
    flags: { completed?: boolean; deferred?: boolean } = {},
    destination?: string,
  ) {
    if (navLock.current) return;
    navLock.current = true;
    setNavigating(true);
    try {
      await persist({ ...latest.current }, next, flags);
      setStep(next);
      if (flags.completed || flags.deferred) {
        await client.invalidateQueries({ queryKey: ["business"] });
        await client.invalidateQueries({ queryKey: ["setup-checklist"] });
        if (flags.completed)
          notify("Your workspace is ready. Start with whatever you need.");
        navigate(destination ?? "/");
      }
    } catch {
      /* The saved answers and visible error remain available for retry. */
    } finally {
      navLock.current = false;
      setNavigating(false);
    }
  }
  /** Always lets the user out, even when the skip could not be saved. */
  function leave() {
    snoozeSetup(business.tenant.public_id);
    navigate("/");
  }
  if (!business.permissions.includes("onboarding.manage"))
    return (
      <ErrorBox
        error={
          new Error(
            "Your role cannot change business setup. Ask your business owner.",
          )
        }
      />
    );
  if (
    progress.isPending ||
    industries.isPending ||
    (!ready && !progress.error && !industries.error)
  )
    return (
      <FullScreen message>
        <Loading />
      </FullScreen>
    );
  if (progress.error || industries.error)
    return (
      <FullScreen message>
        <ErrorBox error={progress.error ?? industries.error} />
        <button className="button" onClick={leave}>
          Go to dashboard
        </button>
      </FullScreen>
    );
  const selected = industries.data?.find((i) => i.key === answers.industry_key);
  const term = search.trim().toLowerCase();
  const all = industries.data ?? [];
  const visible = term
    ? all.filter((i) =>
        `${i.name} ${i.description}`.toLowerCase().includes(term),
      )
    : showAll
      ? all
      : all
          .filter(
            (i) => popular.includes(i.key) || i.key === answers.industry_key,
          )
          .sort(
            (x, y) =>
              (popular.indexOf(x.key) + 1 || 99) -
              (popular.indexOf(y.key) + 1 || 99),
          );
  const titles = [
    "What kind of business do you run?",
    "How does your business work?",
    "Tell us about your shop",
    "Choose your tools",
    "You’re all set",
  ];
  const leads = [
    "Pick the closest one. You can change it later.",
    "Optional. Tap what fits.",
    "This appears on your receipts.",
    "The essentials are already on.",
    "Choose a first task, or go to your dashboard.",
  ];
  const completed = !!progress.data?.completed_at;
  return (
    <FullScreen>
      <header className="ob-top">
        <div className="ob-logo">
          <i>T</i>
          <span>techpos</span>
        </div>
        <button
          type="button"
          className="ob-skip"
          disabled={navigating || conflict}
          onClick={() => void move(step, { deferred: true })}
        >
          {completed ? "Close" : "Skip for now"}
        </button>
      </header>
      <section className="ob-panel" aria-busy={navigating}>
        <div className="ob-scroll">
          <div className="ob-content">
            <div
              className="ob-progress"
              role="progressbar"
              aria-label="Setup progress"
              aria-valuemin={1}
              aria-valuemax={5}
              aria-valuenow={step}
              aria-valuetext={`Step ${step} of 5: ${steps[step - 1]}`}
            >
              {steps.map((name, i) => (
                <span key={name} className={i < step ? "done" : ""} />
              ))}
            </div>
            <span className="ob-eyebrow">Step {step} of 5</span>
            <h1 tabIndex={-1} ref={heading}>
              {titles[step - 1]}
            </h1>
            <p className="ob-lead">{leads[step - 1]}</p>
            {!!error && (
              <div className="ob-alert">
                <ErrorBox error={error} />
                {conflict && (
                  <p>
                    Your answers are still visible here. Load the latest saved
                    setup to resolve the difference.
                  </p>
                )}
                <div className="row">
                  {conflict && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={async () => {
                        await queue.current.catch(() => undefined);
                        const r = await progress.refetch();
                        if (r.data) hydrate(r.data);
                      }}
                    >
                      Load saved setup
                    </button>
                  )}
                  <button type="button" className="text-button" onClick={leave}>
                    Leave setup for now
                  </button>
                </div>
              </div>
            )}
            <div className="ob-step" key={step}>
              {step === 1 && (
                <>
                  <div className="ob-search">
                    <Search size={18} />
                    <input
                      aria-label="Search industries"
                      placeholder="Search your business type"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <div className="ob-grid">
                    {visible.map((i) => (
                      <button
                        type="button"
                        key={i.key}
                        className="ob-card"
                        aria-pressed={answers.industry_key === i.key}
                        onClick={() => update("industry_key", i.key)}
                      >
                        <IndustryIcon industry={i.key} />
                        <span>{i.name}</span>
                        {answers.industry_key === i.key && (
                          <Check
                            className="ob-tick"
                            size={17}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                  {!visible.length && (
                    <p className="ob-empty">
                      No match. Clear the search and choose Other.
                    </p>
                  )}
                  {!term && (
                    <button
                      type="button"
                      className="ob-more"
                      aria-expanded={showAll}
                      onClick={() => setShowAll((v) => !v)}
                    >
                      {showAll
                        ? "Show fewer"
                        : `Show all ${all.length} business types`}
                    </button>
                  )}
                </>
              )}
              {step === 2 && (
                <>
                  <ChoiceQuestion
                    title="How do you sell?"
                    value={answers.business_model}
                    onChange={(v) => update("business_model", v)}
                    options={[
                      ["retail", "Retail"],
                      ["wholesale", "Wholesale"],
                      ["both", "Retail & wholesale"],
                      ["services", "Services only"],
                      ["invoicing", "Invoicing only"],
                    ]}
                  />
                  <ChoiceQuestion
                    title="Where do you sell?"
                    value={answers.operation}
                    onChange={(v) => update("operation", v)}
                    options={[
                      ["physical", "Physical store"],
                      ["online", "Online"],
                      ["both", "Both"],
                    ]}
                  />
                  <ChoiceQuestion
                    title="How many locations?"
                    value={answers.locations}
                    onChange={(v) => update("locations", v)}
                    options={[
                      ["one", "One location"],
                      ["multiple", "Multiple locations"],
                      ["unsure", "Not sure yet"],
                    ]}
                  />
                </>
              )}
              {step === 3 && (
                <>
                  <MediaPicker
                    image={business.logo}
                    endpoint="business/logo"
                    label="Business logo"
                    onChange={() => {
                      void client.invalidateQueries({
                        queryKey: ["business"],
                      });
                    }}
                  />
                  <div className="form-grid">
                    <label className="span-two">
                      Business name
                      <input
                        maxLength={150}
                        value={answers.name ?? ""}
                        autoComplete="organization"
                        placeholder="Your business name"
                        onChange={(e) => update("name", e.target.value)}
                      />
                    </label>
                    <label>
                      Phone <small className="muted">Optional</small>
                      <input
                        maxLength={30}
                        type="tel"
                        autoComplete="tel"
                        placeholder="e.g. +92 300 1234567"
                        value={answers.phone ?? ""}
                        onChange={(e) => update("phone", e.target.value)}
                      />
                    </label>
                    <label>
                      City <small className="muted">Optional</small>
                      <input
                        maxLength={100}
                        autoComplete="address-level2"
                        placeholder="e.g. Lahore"
                        value={answers.city ?? ""}
                        onChange={(e) => update("city", e.target.value)}
                      />
                    </label>
                  </div>
                  <details className="ob-details">
                    <summary>More options</summary>
                    <div className="form-grid">
                      <label className="span-two">
                        Address <small className="muted">Optional</small>
                        <input
                          maxLength={255}
                          autoComplete="street-address"
                          placeholder="Street, area or building"
                          value={answers.address ?? ""}
                          onChange={(e) => update("address", e.target.value)}
                        />
                      </label>
                      <label>
                        Country
                        <select
                          value={answers.country ?? "PK"}
                          onChange={(e) => update("country", e.target.value)}
                        >
                          {Object.entries({
                            PK: "Pakistan",
                            IN: "India",
                            AE: "United Arab Emirates",
                            SA: "Saudi Arabia",
                            GB: "United Kingdom",
                            US: "United States",
                            BD: "Bangladesh",
                            QA: "Qatar",
                            OM: "Oman",
                            CA: "Canada",
                            AU: "Australia",
                          }).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                          {answers.country &&
                            ![
                              "PK",
                              "IN",
                              "AE",
                              "SA",
                              "GB",
                              "US",
                              "BD",
                              "QA",
                              "OM",
                              "CA",
                              "AU",
                            ].includes(answers.country) && (
                              <option value={answers.country}>
                                {answers.country}
                              </option>
                            )}
                        </select>
                      </label>
                      <label>
                        Currency
                        <select
                          value={answers.currency ?? "PKR"}
                          disabled={business.currency_locked}
                          onChange={(e) => update("currency", e.target.value)}
                        >
                          {[
                            "PKR",
                            "USD",
                            "GBP",
                            "EUR",
                            "AED",
                            "SAR",
                            "INR",
                          ].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                        {business.currency_locked && (
                          <small className="muted">
                            Currency is fixed after the first stock movement,
                            shift or sale.
                          </small>
                        )}
                      </label>
                      <label>
                        Time zone
                        <select
                          value={answers.timezone ?? "Asia/Karachi"}
                          onChange={(e) => update("timezone", e.target.value)}
                        >
                          {Array.from(
                            new Set([
                              "Asia/Karachi",
                              ...(Intl.supportedValuesOf?.("timeZone") ?? []),
                              answers.timezone ?? "UTC",
                              "UTC",
                            ]),
                          ).map((zone) => (
                            <option key={zone}>{zone}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Preferred language
                        <select
                          value={answers.locale ?? "en"}
                          onChange={(e) => update("locale", e.target.value)}
                        >
                          {Object.entries(languages).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <p className="ob-hint">
                      Untranslated screens currently show English.
                    </p>
                  </details>
                </>
              )}
              {step === 4 && (
                <>
                  <ModulesContent
                    compact
                    recommended={Array.from(
                      new Set([
                        "pos",
                        "inventory",
                        "customers",
                        "receipts",
                        "daily_summary",
                        "offline_basic",
                        ...(selected?.template.recommended_modules ?? []),
                      ]),
                    )}
                  />
                </>
              )}
              {step === 5 && (
                <>
                  <p className="ob-welcome">
                    <span className="ob-done-mark">
                      <Check size={22} />
                    </span>
                    Welcome to {answers.name || business.tenant.name}. Your
                    answers are saved.
                  </p>
                  <SetupChecklist
                    onNavigate={(to) => void move(5, { completed: true }, to)}
                  />
                </>
              )}
            </div>
          </div>
        </div>
        <footer className="ob-footer">
          <div>
            <button
              type="button"
              className="ob-back"
              disabled={step === 1 || navigating || conflict}
              onClick={() => void move(step - 1)}
            >
              <ArrowLeft size={16} className="flip-rtl" />
              Back
            </button>
            <span className="ob-save" role="status" aria-live="polite">
              {pending ? (
                <>
                  <LoaderCircle className="spin" size={14} />
                  Saving…
                </>
              ) : dirty ? (
                "Unsaved changes"
              ) : (
                <>
                  <CloudCheck size={14} />
                  All changes saved
                </>
              )}
            </span>
            <button
              type="button"
              className="ob-next"
              disabled={
                navigating || conflict || (step === 1 && !answers.industry_key)
              }
              onClick={() =>
                void move(
                  step === 5 ? 5 : step + 1,
                  step === 5 ? { completed: true } : {},
                )
              }
            >
              {navigating && <LoaderCircle className="spin" size={16} />}
              {step === 5 ? "Open my workspace" : "Continue"}
              <ArrowRight size={16} className="flip-rtl" />
            </button>
          </div>
        </footer>
      </section>
    </FullScreen>
  );
}
