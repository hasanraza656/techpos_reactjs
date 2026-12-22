import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { json } from "../lib/api";
import { ops } from "../lib/operations";
import type { RefundPreview, ReturnLinePayload } from "../lib/refunds";

/**
 * Debounced `returns/preview` for the chosen lines: the server's refund total, default refund
 * mix and per-method caps. `settled` is false while typing or while a newer answer is loading.
 */
export function useReturnPreview(saleId: string, lines: ReturnLinePayload[] | null) {
  const key = lines?.length
    ? JSON.stringify(lines.map((l) => ({ product: l.product, quantity: l.quantity })))
    : "";
  const [debounced, setDebounced] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(key), 350);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: ["return-preview", saleId, debounced],
    queryFn: ({ signal }) =>
      ops<RefundPreview>(`sales/${saleId}/returns/preview`, {
        ...json("POST", { lines: JSON.parse(debounced) }),
        signal,
      }),
    enabled: !!debounced,
    retry: false,
    staleTime: 15_000,
    placeholderData: (previous) => previous,
  });
  const current = !!key && debounced === key && !preview.isPlaceholderData;
  return {
    data: key ? preview.data : undefined,
    error: current ? preview.error : null,
    settled: current && !preview.isFetching,
    fetching: !!key && (debounced !== key || preview.isFetching),
  };
}
