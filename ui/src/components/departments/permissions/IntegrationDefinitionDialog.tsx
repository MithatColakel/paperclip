import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import {
  AGENT_INTEGRATION_EXPIRING_DAYS,
  AGENT_INTEGRATION_LIMITS_MAX,
  COMPANY_INTEGRATION_DEFINITION_LIMITS,
  type CompanyIntegrationDefinitionView,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import {
  checkDefinitionDraft,
  definitionRequest,
  draftFromDefinition,
  emptyDefinitionDraft,
  newVariableRow,
  normalizeVariableName,
  takenVariableNames,
  type DefinitionDraft,
  type DefinitionVariableDraft,
  type TextIssue,
} from "./definition-form";
import { holdWhileBusy } from "./grant-wizard";
import { describeIntegrationError, permissionLanguage, type PermissionMessage } from "./integration-status";

const LIMITS = COMPANY_INTEGRATION_DEFINITION_LIMITS;

interface IntegrationDefinitionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  /** null: define a new system. */
  definition: CompanyIntegrationDefinitionView | null;
  /** The company's systems, so a variable name another system uses is refused before saving. */
  systems: ReadonlyArray<{ key: string; name: string; envVars: ReadonlyArray<{ name: string }> }>;
  /** "grant": opened from an agent's "Yetki ekle"; saving continues to the grant wizard. */
  intent?: "save" | "grant";
  onSaved: (definition: CompanyIntegrationDefinitionView) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * "Başka bir sistem tanımla": a company's own outside system (name, variables,
 * how to get the key, limits, renewal). It never asks for a key value; the key
 * is pasted when a permission is given. Cancel left, Save right.
 */
export function IntegrationDefinitionDialog(props: IntegrationDefinitionDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <DefinitionBody key={props.definition?.id ?? "new"} {...props} /> : null}
    </Dialog>
  );
}

function DefinitionBody({
  onOpenChange,
  companyId,
  definition,
  systems,
  intent = "save",
  onSaved,
  onCloseAutoFocus,
}: IntegrationDefinitionDialogProps) {
  const { t, i18n } = useForkTranslation();
  const { pushToast } = useToastActions();
  const language = permissionLanguage(i18n.language);
  const formId = useId();
  const idPrefix = useId();
  const rowId = useRef(0);
  const nextId = () => {
    rowId.current += 1;
    return rowId.current;
  };
  const [draft, setDraft] = useState<DefinitionDraft>(() =>
    definition ? draftFromDefinition(definition, language, nextId) : emptyDefinitionDraft(nextId),
  );
  const [showIssues, setShowIssues] = useState(false);
  const [error, setError] = useState<PermissionMessage | null>(null);
  const [focusRowId, setFocusRowId] = useState<number | null>(null);
  // Agents that hold the system keep its existing variables as they are.
  const locked = (definition?.agents.length ?? 0) > 0;
  const taken = useMemo(() => takenVariableNames(systems, definition?.key ?? null), [systems, definition?.key]);
  const check = checkDefinitionDraft(draft, taken);

  const save = useMutation({
    mutationFn: () => {
      const body = definitionRequest(draft, language, definition);
      return definition
        ? agentIntegrationsApi.updateDefinition(definition.id, body)
        : agentIntegrationsApi.createDefinition(companyId, body);
    },
    onMutate: () => setError(null),
    onSuccess: (saved) => {
      pushToast({
        title: definition
          ? t("permissions.definition.updated", { name: saved.name })
          : t("permissions.definition.created", { name: saved.name }),
        tone: "success",
      });
      onSaved(saved);
      onOpenChange(false);
    },
    onError: (failure) => setError(describeIntegrationError(failure)),
  });
  const busy = save.isPending;

  function update(patch: Partial<DefinitionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function updateVariable(id: number, patch: Partial<DefinitionVariableDraft>) {
    setDraft((current) => ({
      ...current,
      variables: current.variables.map((variable) => (variable.id === id ? { ...variable, ...patch } : variable)),
    }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!check.valid) {
      setShowIssues(true);
      return;
    }
    save.mutate();
  }

  const textIssue = (issue: TextIssue | null, maxItems: number, maxLength: number) =>
    issue === "tooMany"
      ? t("permissions.definition.issue.tooMany", { max: maxItems })
      : issue === "tooLong"
        ? t("permissions.definition.issue.tooLong", { max: maxLength })
        : null;
  const nameIssue = showIssues && check.name
    ? check.name === "required"
      ? t("permissions.definition.issue.nameRequired")
      : t("permissions.definition.issue.nameTooLong", { max: LIMITS.nameLength })
    : null;
  const textIssues = showIssues
    ? {
      description: check.description ? t("permissions.definition.issue.descriptionTooLong", { max: LIMITS.descriptionLength }) : null,
      instructionsTr: textIssue(check.instructionsTr, LIMITS.instructionItems, LIMITS.instructionLength),
      instructionsEn: textIssue(check.instructionsEn, LIMITS.instructionItems, LIMITS.instructionLength),
      allowed: textIssue(check.allowed, AGENT_INTEGRATION_LIMITS_MAX.items, AGENT_INTEGRATION_LIMITS_MAX.itemLength),
      needsDecision: textIssue(check.needsDecision, AGENT_INTEGRATION_LIMITS_MAX.items, AGENT_INTEGRATION_LIMITS_MAX.itemLength),
      renewDays: check.renewDays ? t("permissions.definition.issue.renewInvalid", { max: LIMITS.renewDaysMax }) : null,
    }
    : null;

  const field = (name: string) => `${idPrefix}-${name}`;

  return (
    <DialogContent
      className="flex max-h-(--sz-calc-18) flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      showCloseButton={!busy}
      onEscapeKeyDown={holdWhileBusy(busy)}
      onInteractOutside={holdWhileBusy(busy)}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="flex flex-col gap-1 border-b border-border px-5 pt-5 pb-4 pr-12 sm:px-6">
        <DialogTitle className="text-lg leading-snug">
          {definition
            ? t("permissions.definition.titleEdit", { name: definition.name })
            : t("permissions.definition.titleCreate")}
        </DialogTitle>
        <DialogDescription>{t("permissions.definition.description")}</DialogDescription>
      </div>

      <form
        id={formId}
        noValidate
        onSubmit={submit}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5 sm:px-6"
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={field("name")}>{t("permissions.definition.name")}</Label>
            <Input
              id={field("name")}
              value={draft.name}
              disabled={busy}
              placeholder={t("permissions.definition.namePlaceholder")}
              aria-invalid={nameIssue ? true : undefined}
              aria-describedby={nameIssue ? field("name-issue") : undefined}
              onChange={(event) => update({ name: event.target.value })}
            />
            {nameIssue ? (
              <p id={field("name-issue")} className="text-xs text-destructive">
                {nameIssue}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={field("purpose")}>{t("permissions.definition.purpose")}</Label>
            <Textarea
              id={field("purpose")}
              rows={2}
              value={draft.description}
              disabled={busy}
              aria-invalid={textIssues?.description ? true : undefined}
              onChange={(event) => update({ description: event.target.value })}
            />
            {textIssues?.description ? <p className="text-xs text-destructive">{textIssues.description}</p> : null}
          </div>
        </div>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold text-foreground">{t("permissions.definition.variables")}</legend>
          <p className="text-xs text-muted-foreground">{t("permissions.definition.variablesHint")}</p>
          {locked ? (
            <p role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
              {t("permissions.definition.variableLocked")}
            </p>
          ) : null}
          {draft.variables.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("permissions.definition.noVariables")}</p>
          ) : null}
          <ul className="flex flex-col gap-3">
            {draft.variables.map((variable, index) => {
              const rowLocked = locked && variable.existing;
              const issue = showIssues ? check.variables[variable.id] : undefined;
              const issueId = field(`variable-${variable.id}-issue`);
              const rowLabel = t("permissions.definition.variableRow", { number: index + 1 });
              return (
                <li key={variable.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">{rowLabel}</span>
                    {!rowLocked ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy}
                        aria-label={t("permissions.definition.removeVariable", { number: index + 1 })}
                        title={t("permissions.definition.removeVariable", { number: index + 1 })}
                        onClick={() =>
                          update({ variables: draft.variables.filter((item) => item.id !== variable.id) })
                        }
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={field(`variable-${variable.id}-name`)}>{t("permissions.definition.variableName")}</Label>
                      <Input
                        id={field(`variable-${variable.id}-name`)}
                        value={variable.name}
                        autoFocus={variable.id === focusRowId}
                        disabled={busy || rowLocked}
                        className="font-mono"
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={issue && issue !== "labelTooLong" ? true : undefined}
                        aria-describedby={issue ? issueId : undefined}
                        onChange={(event) => updateVariable(variable.id, { name: normalizeVariableName(event.target.value) })}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={field(`variable-${variable.id}-label`)}>{t("permissions.definition.variableLabel")}</Label>
                      <Input
                        id={field(`variable-${variable.id}-label`)}
                        value={variable.label}
                        disabled={busy}
                        aria-invalid={issue === "labelTooLong" ? true : undefined}
                        onChange={(event) => updateVariable(variable.id, { label: event.target.value })}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div className="flex min-h-11 items-center gap-2 sm:min-h-0">
                      <Checkbox
                        id={field(`variable-${variable.id}-secret`)}
                        checked={variable.secret}
                        disabled={busy || rowLocked}
                        onCheckedChange={(checked) => updateVariable(variable.id, { secret: checked === true })}
                      />
                      <Label htmlFor={field(`variable-${variable.id}-secret`)}>{t("permissions.definition.variableSecret")}</Label>
                    </div>
                    <div className="flex min-h-11 items-center gap-2 sm:min-h-0">
                      <Checkbox
                        id={field(`variable-${variable.id}-required`)}
                        checked={variable.required}
                        disabled={busy}
                        onCheckedChange={(checked) => updateVariable(variable.id, { required: checked === true })}
                      />
                      <Label htmlFor={field(`variable-${variable.id}-required`)}>
                        {t("permissions.definition.variableRequired")}
                      </Label>
                    </div>
                  </div>
                  {issue ? (
                    <p id={issueId} className="text-xs text-destructive">
                      {t(`permissions.definition.variableIssue.${issue}`, {
                        system: check.takenBy[variable.id] ?? "",
                        max: LIMITS.labelLength,
                      })}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {showIssues && check.variableCount ? (
            <p className="text-xs text-destructive">{t("permissions.definition.tooManyVariables", { max: LIMITS.envVars })}</p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={busy || draft.variables.length >= LIMITS.envVars}
            onClick={() => {
              const id = nextId();
              setFocusRowId(id);
              update({ variables: [...draft.variables, newVariableRow(id, locked)] });
            }}
          >
            <Plus aria-hidden="true" />
            {t("permissions.definition.addVariable")}
          </Button>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold text-foreground">{t("permissions.definition.instructions")}</legend>
          <p className="text-xs text-muted-foreground">{t("permissions.definition.instructionsHint")}</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={field("instructions-tr")}>{t("permissions.definition.instructionsTr")}</Label>
              <Textarea
                id={field("instructions-tr")}
                rows={4}
                value={draft.instructionsTr}
                disabled={busy}
                aria-invalid={textIssues?.instructionsTr ? true : undefined}
                onChange={(event) => update({ instructionsTr: event.target.value })}
              />
              {textIssues?.instructionsTr ? <p className="text-xs text-destructive">{textIssues.instructionsTr}</p> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={field("instructions-en")}>{t("permissions.definition.instructionsEn")}</Label>
              <Textarea
                id={field("instructions-en")}
                rows={4}
                value={draft.instructionsEn}
                disabled={busy}
                aria-invalid={textIssues?.instructionsEn ? true : undefined}
                onChange={(event) => update({ instructionsEn: event.target.value })}
              />
              {textIssues?.instructionsEn ? <p className="text-xs text-destructive">{textIssues.instructionsEn}</p> : null}
            </div>
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold text-foreground">{t("permissions.definition.limits")}</legend>
          <p className="text-xs text-muted-foreground">{t("permissions.definition.limitsHint")}</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={field("allowed")}>{t("permissions.definition.allowed")}</Label>
              <Textarea
                id={field("allowed")}
                rows={3}
                value={draft.allowed}
                disabled={busy}
                aria-invalid={textIssues?.allowed ? true : undefined}
                onChange={(event) => update({ allowed: event.target.value })}
              />
              {textIssues?.allowed ? <p className="text-xs text-destructive">{textIssues.allowed}</p> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={field("decision")}>{t("permissions.definition.needsDecision")}</Label>
              <Textarea
                id={field("decision")}
                rows={3}
                value={draft.needsDecision}
                disabled={busy}
                aria-invalid={textIssues?.needsDecision ? true : undefined}
                onChange={(event) => update({ needsDecision: event.target.value })}
              />
              {textIssues?.needsDecision ? <p className="text-xs text-destructive">{textIssues.needsDecision}</p> : null}
            </div>
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={field("renew")}>{t("permissions.definition.renewDays")}</Label>
          <Input
            id={field("renew")}
            className="w-32"
            inputMode="numeric"
            value={draft.renewDays}
            disabled={busy}
            aria-invalid={textIssues?.renewDays ? true : undefined}
            aria-describedby={field("renew-hint")}
            onChange={(event) => update({ renewDays: event.target.value.replace(/[^\d]/g, "") })}
          />
          <p id={field("renew-hint")} className="text-xs text-muted-foreground">
            {t("permissions.definition.renewHint", { days: AGENT_INTEGRATION_EXPIRING_DAYS })}
          </p>
          {textIssues?.renewDays ? <p className="text-xs text-destructive">{textIssues.renewDays}</p> : null}
        </div>

        {showIssues && !check.valid ? (
          <p role="status" className="text-sm text-destructive">
            {t("permissions.definition.issue.fix")}
          </p>
        ) : null}
        {error ? (
          <div role="alert" className="flex flex-col gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <p className="font-medium">{t("permissions.definition.saveFailed")}</p>
            <p>{t(`permissions.${error.key}`, error.values)}</p>
          </div>
        ) : null}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-4 sm:px-6">
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="lg" className="min-h-11 sm:min-h-10" disabled={busy}>
            {t("common.cancel")}
          </Button>
        </DialogClose>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {intent === "grant" ? (
            <span className="hidden text-xs text-muted-foreground sm:inline">{t("permissions.definition.footerHint")}</span>
          ) : null}
          <Button type="submit" form={formId} size="lg" className="min-h-11 sm:min-h-10" disabled={busy}>
            {busy
              ? t("permissions.definition.saving")
              : intent === "grant"
                ? t("permissions.definition.saveAndGrant")
                : t("permissions.definition.save")}
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}
