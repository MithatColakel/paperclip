import { ExternalLink } from "lucide-react";
import { Link } from "@/lib/router";
import { MarkdownBody } from "../../MarkdownBody";
import { useForkTranslation } from "../../../i18n";
import type { ConfirmationExtras } from "./decision-card-model";

/**
 * Final review (governed and plain confirmations): what a plain confirmation
 * says beyond the decision card — its own question text, the details the agent
 * wrote and the document it asks about — above the card's buttons, so nothing
 * is approved unseen (`confirmationExtrasOf`).
 */
export function ConfirmationDetails({ extras }: { extras: ConfirmationExtras }) {
  const { t } = useForkTranslation();
  const { prompt, detailsMarkdown, target } = extras;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">
      {prompt ? <p className="whitespace-pre-line leading-relaxed">{prompt}</p> : null}
      {detailsMarkdown ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("decisionCenter.card.confirmationDetails")}</p>
          <div className="min-w-0 wrap-anywhere">
            <MarkdownBody>{detailsMarkdown}</MarkdownBody>
          </div>
        </div>
      ) : null}
      {target ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span>{t("decisionCenter.card.confirmationTarget")}</span>
          {target.href && /^https?:\/\//i.test(target.href) ? (
            <a
              href={target.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground underline underline-offset-4"
            >
              <span className="min-w-0 break-words">{target.label}</span>
              <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
            </a>
          ) : target.href ? (
            <Link to={target.href} className="min-w-0 break-words font-medium text-foreground underline underline-offset-4">
              {target.label}
            </Link>
          ) : (
            <span className="min-w-0 break-words font-medium text-foreground">{target.label}</span>
          )}
        </p>
      ) : null}
    </div>
  );
}
