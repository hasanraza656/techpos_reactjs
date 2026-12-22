import { Fragment } from "react";
import type { ReactNode } from "react";
import { useI18n } from "./core";
import type { MessageKey } from "./core";

/**
 * A message whose placeholders are elements (links, emphasis), e.g.
 * `<Trans k="sales.openShift" vars={{ cashier: <Link to="/pos">…</Link> }} />`.
 * Word order comes from each language's message, so links land in the right place.
 */
export function Trans({
  k,
  vars,
}: {
  k: MessageKey;
  vars: Record<string, ReactNode>;
}) {
  const { t } = useI18n();
  // Translate with placeholders kept, then swap each {name} for its element.
  const template = t(k);
  return (
    <>
      {template
        .split(/\{(\w+)\}/)
        .map((part, i) =>
          i % 2 ? (
            <Fragment key={i}>{vars[part] ?? `{${part}}`}</Fragment>
          ) : (
            part
          ),
        )}
    </>
  );
}
