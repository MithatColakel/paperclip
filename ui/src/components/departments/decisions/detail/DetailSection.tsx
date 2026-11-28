import { useId, type ReactNode, type Ref } from "react";

/** A titled card of the decision detail page. */
export function DetailSection({
  title,
  subtitle,
  actions,
  headingRef,
  children,
}: {
  title: string;
  subtitle?: string | null;
  actions?: ReactNode;
  /** Lets the page move the keyboard focus to this section's heading (it becomes focusable by script only). */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className="text-base font-semibold text-foreground outline-none"
          >
            {title}
          </h2>
          {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** One "label: value" line; the label stacks above the value at phone width. */
export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-muted-foreground sm:w-36">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}
