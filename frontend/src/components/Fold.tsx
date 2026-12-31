import type { ReactNode } from "react";

import { ChevronDownIcon } from "./Icons";

/** Details folded to their title and state ("Configured"...). */
export function Fold({
  title,
  state,
  ok,
  aside,
  children,
}: {
  title: string;
  state: string;
  ok: boolean; // false: the state asks for attention
  aside?: string;
  children: ReactNode;
}) {
  return (
    <details className="fold">
      <summary className="fold__summary">
        <span className="fold__chevron">
          <ChevronDownIcon />
        </span>
        <strong>{title}</strong>
        <span className={`badge${ok ? "" : " badge--warning"}`}>{state}</span>
        {aside && <span className="fold__aside text-muted">{aside}</span>}
      </summary>
      <div className="fold__body">{children}</div>
    </details>
  );
}
