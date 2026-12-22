import { useQuery } from "@tanstack/react-query";
import { useWorkspace } from "../App";
import { cachedOperations } from "../lib/sessionCache";
import { receiptLogo } from "../lib/receiptLogo";
import { businessStore } from "../lib/offline";
import type { LogoDescriptor } from "../lib/receiptLogo";
import type { OpsSetup, PaperWidth, ReceiptHeader } from "../lib/operations";

/**
 * The paper this device chose in Cashier settings, or null to follow the business
 * default. Before `paperChosen` existed every device auto-saved "80" (the old default),
 * so only a different legacy value counts as a real choice.
 */
export function savedPaper(
  prefs: { width?: PaperWidth; paperChosen?: boolean } | undefined,
): PaperWidth | null {
  return prefs?.width && (prefs.paperChosen || prefs.width !== "80")
    ? prefs.width
    : null;
}

/**
 * Header for a sale made in `branchId` (offline/local receipts): the cached bootstrap
 * business header with the branch's own address and phone when it has them (as the
 * server's sale snapshot does). Null on servers that predate receipt settings.
 */
export function headerForBranch(
  setup: OpsSetup | undefined,
  branch: { id?: string; name?: string },
): ReceiptHeader | null {
  if (!setup?.receipt) return null;
  const match = setup.branches.find((b) =>
    branch.id ? b.public_id === branch.id : b.name === branch.name,
  );
  return {
    ...setup.receipt,
    address: match?.address || setup.receipt.address,
    phone: match?.phone || setup.receipt.phone,
  };
}

/** The current logo (grayscale data URL) for receipts; shared across receipts and cached offline. */
export function useReceiptLogo(logo: LogoDescriptor) {
  const { business, me } = useWorkspace();
  const user = me.user.public_id;
  const tenant = business.tenant.public_id;
  return useQuery({
    queryKey: ["receipt-logo", user, tenant, logo?.public_id ?? null],
    queryFn: () => receiptLogo(user, tenant, logo),
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
    networkMode: "always",
  }).data ?? null;
}

/**
 * Receipt fallbacks for documents without their own `receipt_header` (old cached
 * documents, old servers) plus the current logo. Bootstrap shares the operations cache.
 */
export function useReceiptBranding() {
  const { business, me } = useWorkspace();
  const user = me.user.public_id;
  const tenant = business.tenant.public_id;
  const setup = useQuery({
    queryKey: ["operations-bootstrap", tenant],
    queryFn: () => cachedOperations(user, tenant),
    networkMode: "always",
  });
  // Bootstrap carries the logo from the receipt-settings release on; before that (or when
  // this member has no operations access) the business profile's logo is the same image.
  const descriptor: LogoDescriptor =
    setup.data && "logo" in setup.data ? setup.data.logo : business.logo;
  const logo = useReceiptLogo(descriptor);
  return { setup: setup.data, logo };
}

/** Paper for printing outside Cashier: this device's choice, else the business default. */
export function useReceiptPaper(): PaperWidth {
  const { business, me } = useWorkspace();
  const user = me.user.public_id;
  const tenant = business.tenant.public_id;
  const { setup } = useReceiptBranding();
  const choice = useQuery({
    queryKey: ["pos-paper", user, tenant],
    queryFn: async () => {
      const db = businessStore(tenant, user);
      try {
        const prefs = (await db.metadata.get("pos-preferences"))?.value as
          | { width?: PaperWidth; paperChosen?: boolean }
          | undefined;
        return savedPaper(prefs);
      } finally {
        db.close();
      }
    },
    networkMode: "always",
    retry: false,
  });
  return choice.data ?? setup?.default_paper ?? "80";
}
