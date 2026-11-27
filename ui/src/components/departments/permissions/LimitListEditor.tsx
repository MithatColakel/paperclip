import { useState } from "react";
import { ArrowLeftRight, Plus, Trash2 } from "lucide-react";
import { AGENT_INTEGRATION_LIMITS_MAX } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useForkTranslation } from "../../../i18n";
import type { LimitListIssue } from "./grant-wizard";

export interface LimitRow {
  id: number;
  text: string;
}

interface LimitListEditorProps {
  idPrefix: string;
  label: string;
  rows: LimitRow[];
  onChange: (rows: LimitRow[]) => void;
  /** Gives each new row a unique id. */
  nextId: () => number;
  issue: LimitListIssue | null;
  showIssue: boolean;
  disabled?: boolean;
  /** The other list's name; with `onMoveRow` each row gets a "move to the other list" button. */
  moveTargetLabel?: string;
  onMoveRow?: (rowId: number) => void;
  /** A row that just arrived from the other list takes the focus (its move button is gone). */
  arrivedRowId?: number | null;
}

/** One editable list of limits ("may do on its own" or "needs a decision first"). */
export function LimitListEditor({
  idPrefix,
  label,
  rows,
  onChange,
  nextId,
  issue,
  showIssue,
  disabled = false,
  moveTargetLabel,
  onMoveRow,
  arrivedRowId = null,
}: LimitListEditorProps) {
  const { t } = useForkTranslation();
  const legendId = `${idPrefix}-legend`;
  const errorId = `${idPrefix}-error`;
  const visibleIssue = showIssue ? issue : null;
  // A row added with "Add line" takes the focus so typing goes straight into it.
  const [focusRowId, setFocusRowId] = useState<number | null>(null);

  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={visibleIssue ? errorId : undefined}>
      <legend id={legendId} className="mb-1 text-sm font-medium text-foreground">
        {label}
      </legend>
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">{t("permissions.wizard.limits.empty")}</p> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li key={row.id} className="flex items-start gap-2">
            <Textarea
              rows={2}
              autoFocus={row.id === focusRowId || row.id === arrivedRowId}
              value={row.text}
              disabled={disabled}
              aria-label={t("permissions.wizard.limits.rowLabel", { list: label, number: index + 1 })}
              aria-invalid={
                visibleIssue === "tooLong" && row.text.trim().length > AGENT_INTEGRATION_LIMITS_MAX.itemLength
                  ? true
                  : undefined
              }
              className="min-h-10 text-sm"
              onChange={(event) =>
                onChange(rows.map((item) => (item.id === row.id ? { ...item, text: event.target.value } : item)))
              }
            />
            {onMoveRow && moveTargetLabel ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t("permissions.wizard.limits.moveRow", { number: index + 1, list: moveTargetLabel })}
                title={t("permissions.wizard.limits.moveRow", { number: index + 1, list: moveTargetLabel })}
                onClick={() => onMoveRow(row.id)}
              >
                <ArrowLeftRight aria-hidden="true" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t("permissions.wizard.limits.removeRow", { list: label, number: index + 1 })}
              title={t("permissions.wizard.limits.removeRow", { list: label, number: index + 1 })}
              onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={disabled}
        onClick={() => {
          const id = nextId();
          setFocusRowId(id);
          onChange([...rows, { id, text: "" }]);
        }}
      >
        <Plus aria-hidden="true" />
        {t("permissions.wizard.limits.addRow")}
      </Button>
      {visibleIssue ? (
        <p id={errorId} className="text-xs text-destructive">
          {visibleIssue === "tooMany"
            ? t("permissions.wizard.limits.tooMany", { max: AGENT_INTEGRATION_LIMITS_MAX.items })
            : t("permissions.wizard.limits.tooLong", { max: AGENT_INTEGRATION_LIMITS_MAX.itemLength })}
        </p>
      ) : null}
    </fieldset>
  );
}
