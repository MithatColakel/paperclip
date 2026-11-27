import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";

/** A failed section: says so plainly, shows the server's reason and offers a retry. */
export function SectionError({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
}) {
  const { t } = useForkTranslation();
  const reason = error instanceof Error ? error.message : error ? String(error) : null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-destructive">{title}</span>
        {reason ? <span className="break-words text-xs text-muted-foreground">{reason}</span> : null}
      </div>
      {onRetry ? (
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      ) : null}
    </div>
  );
}
