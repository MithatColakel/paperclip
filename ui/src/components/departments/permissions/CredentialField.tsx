import { useEffect, useRef, useState } from "react";
import {
  AGENT_INTEGRATION_VALUE_MAX_LENGTH,
  type AgentIntegrationEnvVar,
  type AgentIntegrationText,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useForkTranslation } from "../../../i18n";
import { formatCount } from "./format";
import { isMultilineSecret, type CredentialIssue } from "./grant-wizard";
import { localizedText, type PermissionLanguage } from "./integration-status";

/**
 * Keeps password managers and spell checkers away from key fields; nothing
 * typed here is remembered by the browser.
 */
const NO_AUTOFILL = {
  autoComplete: "off",
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-form-type": "other",
} as const;

interface CredentialFieldProps {
  envVar: AgentIntegrationEnvVar & { help?: AgentIntegrationText };
  language: PermissionLanguage;
  value: string;
  onChange: (value: string) => void;
  idPrefix: string;
  issue?: CredentialIssue | null;
  showIssue?: boolean;
  /** Renewal form: an empty field keeps the current value. */
  optional?: boolean;
  /** Replaces the renewal wording of `optional` (e.g. an optional variable of a company system). */
  optionalHint?: string;
  disabled?: boolean;
}

/**
 * One value of a system's key. Secrets are hidden by default (password input,
 * or for a pasted file a "pasted · N characters · hidden" line) with a
 * show/hide toggle; identifiers are plain text inputs.
 */
export function CredentialField({
  envVar,
  language,
  value,
  onChange,
  idPrefix,
  issue = null,
  showIssue = false,
  optional = false,
  optionalHint,
  disabled = false,
}: CredentialFieldProps) {
  const { t } = useForkTranslation();
  const [revealed, setRevealed] = useState(false);
  // A pasted file folds away at once; typed text stays visible until the field loses focus.
  const [editing, setEditing] = useState(false);
  const pasted = useRef(false);
  const pendingFocus = useRef<"input" | "show" | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const showRef = useRef<HTMLButtonElement | null>(null);

  const id = `${idPrefix}-${envVar.name.toLowerCase()}`;
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const visibleIssue = showIssue ? issue : null;
  const describedBy = [hintId, visibleIssue ? errorId : null].filter(Boolean).join(" ");
  const multiline = isMultilineSecret(envVar);
  const masked = multiline && !revealed && !editing && value.length > 0;

  useEffect(() => {
    if (pendingFocus.current === "input") inputRef.current?.focus();
    if (pendingFocus.current === "show") showRef.current?.focus();
    pendingFocus.current = null;
  });

  const issueText = visibleIssue
    ? t(`permissions.field.${visibleIssue}`, { max: formatCount(AGENT_INTEGRATION_VALUE_MAX_LENGTH, language) })
    : null;

  const fieldLabel = localizedText(envVar.label, language) || envVar.name;
  // The button's text says what it does; its name adds the field (several keys may sit on one step).
  const toggleText = revealed ? t("permissions.field.hide") : t("permissions.field.show");
  const toggleName = revealed
    ? t("permissions.field.hideLabel", { field: fieldLabel })
    : t("permissions.field.showLabel", { field: fieldLabel });

  return (
    <div className="flex flex-col gap-1.5">
      <Label id={labelId} htmlFor={masked ? undefined : id}>
        {fieldLabel}
      </Label>

      {!envVar.secret ? (
        <Input
          id={id}
          type="text"
          value={value}
          disabled={disabled}
          aria-invalid={visibleIssue ? true : undefined}
          aria-describedby={describedBy}
          className="font-mono"
          onChange={(event) => onChange(event.target.value)}
          {...NO_AUTOFILL}
        />
      ) : !multiline ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type={revealed ? "text" : "password"}
            value={value}
            disabled={disabled}
            placeholder={t("permissions.field.placeholder")}
            aria-invalid={visibleIssue ? true : undefined}
            aria-describedby={describedBy}
            className="font-mono"
            onChange={(event) => onChange(event.target.value)}
            {...NO_AUTOFILL}
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            aria-label={toggleName}
            aria-controls={id}
            onClick={() => setRevealed((current) => !current)}
          >
            {toggleText}
          </Button>
        </div>
      ) : masked ? (
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2"
        >
          <span className="min-w-0 flex-1 text-sm text-foreground">
            {t("permissions.field.pasted", { count: value.length, chars: formatCount(value.length, language) })}
          </span>
          <Button
            ref={showRef}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={t("permissions.field.showLabel", { field: fieldLabel })}
            onClick={() => {
              pendingFocus.current = "input";
              setRevealed(true);
            }}
          >
            {t("permissions.field.show")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-label={t("permissions.field.clearLabel", { field: fieldLabel })}
            onClick={() => {
              pendingFocus.current = "input";
              onChange("");
            }}
          >
            {t("permissions.field.clear")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <Textarea
            ref={inputRef}
            id={id}
            rows={6}
            value={value}
            disabled={disabled}
            placeholder={t("permissions.field.placeholder")}
            aria-invalid={visibleIssue ? true : undefined}
            aria-describedby={describedBy}
            className="font-mono text-xs"
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
            onPaste={() => {
              pasted.current = true;
            }}
            onChange={(event) => {
              const next = event.target.value;
              onChange(next);
              if (pasted.current && !revealed && next.length > 0) {
                // A pasted key folds away at once; the focus moves to its "Show" button.
                pendingFocus.current = "show";
                setEditing(false);
              }
              pasted.current = false;
            }}
            {...NO_AUTOFILL}
          />
          {revealed ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-label={t("permissions.field.hideLabel", { field: fieldLabel })}
              aria-controls={id}
              onClick={() => {
                pendingFocus.current = value.length > 0 ? "show" : "input";
                setEditing(false);
                setRevealed(false);
              }}
            >
              {t("permissions.field.hide")}
            </Button>
          ) : null}
        </div>
      )}

      <p id={hintId} className="text-xs text-muted-foreground">
        {t("permissions.card.variables")}: <code className="font-mono text-foreground">{envVar.name}</code>
        {multiline ? ` · ${t("permissions.field.multilineHint")}` : null}
        {optional ? ` · ${optionalHint ?? t("permissions.rotate.optional")}` : null}
        {envVar.help && localizedText(envVar.help, language) ? ` · ${localizedText(envVar.help, language)}` : null}
      </p>
      {issueText ? (
        <p id={errorId} className="text-xs text-destructive">
          {issueText}
        </p>
      ) : null}
    </div>
  );
}
