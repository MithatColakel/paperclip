import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { cn } from "../../../../lib/utils";

export interface InfoLink {
  key: string;
  to: string;
  text: string;
  /** A fuller name for screen readers when `text` is short ("Sürüm geçmişi" of which product). */
  label?: string;
}

/** Links to the pages behind a block, as small pills (the same shape as the room's product links). */
export function InfoLinks({ label, links, className }: { label: string; links: readonly InfoLink[]; className?: string }) {
  if (links.length === 0) return null;
  return (
    <nav aria-label={label} className={cn("flex flex-wrap items-center gap-2", className)}>
      {links.map((link) => (
        <Link
          key={link.key}
          to={link.to}
          aria-label={link.label}
          data-room-info-link={link.key}
          className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent md:min-h-9"
        >
          {link.text}
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </Link>
      ))}
    </nav>
  );
}

/** One block of the tab: its heading, a short line on what it holds, its links, then its content. */
export function InfoSection({
  block,
  title,
  subtitle,
  links = [],
  children,
}: {
  block: string;
  title: string;
  subtitle: string;
  links?: readonly InfoLink[];
  children: ReactNode;
}) {
  const { t } = useForkTranslation();
  const titleId = `room-info-${block}-title`;
  return (
    <section aria-labelledby={titleId} data-room-info-block={block} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <InfoLinks label={t("roomInfo.linksLabel", { title })} links={links} />
      </div>
      {children}
    </section>
  );
}

/** One plain line in place of figures: who may see them, Finans is off, nothing yet, loading. */
export function InfoNote({ note, children }: { note: string; children: ReactNode }) {
  return (
    <p data-room-info-note={note} className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** A label and its value inside a card (`<dl>`). */
export function InfoField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground wrap-anywhere">{children}</dd>
    </div>
  );
}
