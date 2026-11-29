import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { BusinessSourceDisplayStatus } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { SOURCE_STATUS_TONE, financeToneStyle, type FinanceTone } from "./finance-model";

/** A small tinted pill (`.status-chip` derives light and dark mode from the tone's hue). */
export function FinancePill({
  tone,
  className,
  children,
  ...props
}: { tone: FinanceTone } & ComponentProps<"span">) {
  return (
    <span
      {...props}
      className={cn(
        "status-chip status-chip-strong inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        className,
      )}
      style={financeToneStyle(tone)}
    >
      {children}
    </span>
  );
}

/** One of the six source statuses ("Bağlı değil", "Kuruluyor", "Bağlı", "Gecikti", "Hata", "Süresi doluyor"). */
export function SourceStatusPill({ status }: { status: BusinessSourceDisplayStatus }) {
  const { t } = useForkTranslation();
  return (
    <FinancePill tone={SOURCE_STATUS_TONE[status]} data-finance-status={status}>
      {t(`finance.status.${status}`)}
    </FinancePill>
  );
}

/**
 * A tinted box for banners and notes (late source, test result, warnings). The heading takes the tone's colour;
 * body text inside should use `text-foreground`.
 */
export function ToneBox({
  tone,
  className,
  children,
  ...props
}: { tone: FinanceTone } & ComponentProps<"div">) {
  return (
    <div {...props} className={cn("status-chip rounded-xl border", className)} style={financeToneStyle(tone)}>
      {children}
    </div>
  );
}

/** A section of the side panel: a heading and its rows. */
export function SideSection({
  title,
  muted = false,
  className,
  children,
}: {
  title: string;
  muted?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex flex-col gap-1 rounded-xl border border-border px-5 py-4",
        muted ? "bg-muted/40" : "bg-card",
        className,
      )}
    >
      <h2 id={id} className="mb-1.5 text-sm font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A failed request, shown where it happened with the code's text (`id`: for the field it describes). */
export function ErrorNote({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <p id={id} role="alert" className={cn("text-sm text-destructive", className)}>
      {children}
    </p>
  );
}

/** Copies public text (a public key, a command); says when the browser refused. */
export function CopyButton({ text }: { text: string }) {
  const { t } = useForkTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), 2_000);
    return () => window.clearTimeout(timer);
  }, [state]);

  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setState("copied");
          } catch {
            setState("failed");
          }
        }}
      >
        {state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === "copied" ? t("finance.common.copied") : t("finance.common.copy")}
      </Button>
      {state === "failed" ? <ErrorNote className="text-xs">{t("finance.common.copyFailed")}</ErrorNote> : null}
    </span>
  );
}
