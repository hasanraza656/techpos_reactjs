import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { creditState, ops, query } from "../lib/operations";
import type { Customer, Page } from "../lib/operations";
import { formatted } from "../lib/decimal";
import { useI18n } from "../i18n/core";
import { ErrorBox, Loading } from "./ui";

/** Customer search (name / phone / e-mail) with khata balances; online only. */
export function CustomerLookup({
  branch,
  online,
  showCredit,
  onChoose,
  allowWalkIn = true,
  autoFocus = true,
}: {
  branch: string;
  online: boolean;
  showCredit: boolean;
  onChoose: (c: Customer | null) => void;
  /** Offer "Continue as walk-in" (the cashier's customer dialog). */
  allowWalkIn?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const customers = useQuery({
    queryKey: ["pos-customers", branch, term],
    queryFn: () =>
      ops<Page<Customer>>("customers?" + query({ branch, q: term })),
    enabled: online,
  });
  return (
    <>
      {allowWalkIn && (
        <button
          type="button"
          className="button secondary full"
          onClick={() => onChoose(null)}
        >
          {t("pos.continueWalkIn")}
        </button>
      )}
      {online ? (
        <>
          <label>
            {t("pos.customerSearch")}
            <input
              autoFocus={autoFocus}
              dir="auto"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <ErrorBox error={customers.error} />
          {customers.isPending ? (
            <Loading />
          ) : !customers.data?.data.length ? (
            <p className="empty">{t("pos.noCustomers")}</p>
          ) : (
            customers.data.data.map((c) => {
              const khata = creditState(c);
              return (
                <button
                  type="button"
                  className="list-row customer-result"
                  key={c.public_id}
                  onClick={() => onChoose(c)}
                >
                  <div>
                    <strong>
                      <bdi>{c.name}</bdi>
                    </strong>
                    <small>
                      <bdi>{c.phone ?? c.email ?? c.price_tier}</bdi>
                    </small>
                    {showCredit && khata.enabled && (
                      <small>
                        {t("pos.khataLine", {
                          balance: formatted(khata.balance),
                          available: formatted(khata.available),
                        })}
                      </small>
                    )}
                  </div>
                  <span className="neutral-pill">{c.price_tier}</span>
                </button>
              );
            })
          )}
        </>
      ) : (
        <p className="muted mt">{t("pos.offlineCustomers")}</p>
      )}
    </>
  );
}
