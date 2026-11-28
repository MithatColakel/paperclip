import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useForkTranslation } from "../../../i18n";
import { DECISION_SHORTCUT_KEYS } from "./decision-shortcuts";
import { useDialogReturnFocus } from "./useDialogReturnFocus";

interface DecisionShortcutsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The decision list's keyboard shortcuts (fork, UI tour B3): the "Kısayollar"
 * button (hidden on a phone) and the list it opens; "?" opens the same list.
 * When the list closes, the focus goes back to where it was: the button, or
 * the card "?" was pressed on.
 */
export function DecisionShortcuts({ open, onOpenChange }: DecisionShortcutsProps) {
  const { t } = useForkTranslation();
  const returnFocus = useDialogReturnFocus();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="hidden sm:inline-flex"
          aria-keyshortcuts="Shift+?"
          onClick={(event) => returnFocus.remember(event.currentTarget)}
        >
          <Keyboard aria-hidden="true" />
          {t("decisionCenter.shortcuts.button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" {...returnFocus.contentProps}>
        <DialogHeader>
          <DialogTitle>{t("decisionCenter.shortcuts.title")}</DialogTitle>
          <DialogDescription>{t("decisionCenter.shortcuts.intro")}</DialogDescription>
        </DialogHeader>
        <dl className="flex flex-col text-sm">
          {DECISION_SHORTCUT_KEYS.map((entry) => (
            <div
              key={entry.labelKey}
              className="flex items-center justify-between gap-4 border-t border-border py-2 first:border-t-0"
            >
              <dt className="text-foreground">{t(entry.labelKey)}</dt>
              <dd className="flex shrink-0 gap-1">
                {entry.keys.map((key) => (
                  <kbd
                    key={key}
                    className="inline-flex min-w-7 items-center justify-center rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground"
                  >
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs leading-relaxed text-muted-foreground">{t("decisionCenter.shortcuts.note")}</p>
      </DialogContent>
    </Dialog>
  );
}
