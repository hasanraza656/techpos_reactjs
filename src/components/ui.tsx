import * as Dialog from "@radix-ui/react-dialog";
import { X, AlertCircle, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { errorText } from "../lib/api";
import { useI18n } from "../i18n/core";
export function ErrorBox({ error }: { error: unknown }) {
  return error ? (
    <div className="alert error" role="alert">
      <AlertCircle size={18} />
      <span>{errorText(error)}</span>
    </div>
  ) : null;
}
export function Loading({ message }: { message?: string } = {}) {
  const { t } = useI18n();
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={20} /> {message ?? t("common.loading")}
    </div>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <header className="page-title">
      <div>
        <p className="eyebrow">{eyebrow ?? t("common.workspaceEyebrow")}</p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {action}
    </header>
  );
}
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
  onCloseAutoFocus,
  onOpenAutoFocus,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Statement-style dialogs with tables get more width on large screens. */
  wide?: boolean;
  title: string;
  description: string;
  children: ReactNode;
  /** Override where focus goes on close (default: back to what was focused before). */
  onCloseAutoFocus?: (event: Event) => void;
  /** Override where focus goes on open (default: the first focusable element). */
  onOpenAutoFocus?: (event: Event) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className={wide ? "dialog dialog-wide" : "dialog"}
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={onOpenAutoFocus}
        >
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description className="muted">
            {description}
          </Dialog.Description>
          <Dialog.Close className="icon-button close" aria-label={t("common.closeDialog")}>
            <X size={20} />
          </Dialog.Close>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
