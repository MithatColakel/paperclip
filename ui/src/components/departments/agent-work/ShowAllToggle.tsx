import { ChevronDown, ChevronRight } from "lucide-react";
import { useAgentWorkText } from "./useAgentWorkText";

interface ShowAllToggleProps {
  expanded: boolean;
  /** Every item of the list, shown in "Tümünü göster (N)". */
  total: number;
  /** The id of the list it opens. */
  controls: string;
  onToggle: () => void;
}

/** "Tümünü göster (17)" / "Daha az göster" under a long list. */
export function ShowAllToggle({ expanded, total, controls, onToggle }: ShowAllToggleProps) {
  const { t } = useAgentWorkText();
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
      className="inline-flex min-h-11 items-center gap-1 self-start text-xs font-medium text-foreground underline-offset-4 hover:underline sm:min-h-6"
    >
      {expanded ? (
        <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ChevronRight className="size-3 text-muted-foreground" aria-hidden="true" />
      )}
      {expanded ? t("agentWork.list.showLess") : t("agentWork.list.showAll", { count: total })}
    </button>
  );
}
