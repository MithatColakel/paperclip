import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Server } from "lucide-react";
import { BUSINESS_DIGITALOCEAN_MAX_PROJECTS, type BusinessSourceUpdateBody, type BusinessSourceView } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import {
  digitaloceanCardLines,
  parseProjectNames,
  projectNamesProblemValues,
  projectNamesText,
  replacedKeyLabel,
  sameProjectNames,
  type ReplacedKeyOption,
} from "./admob-digitalocean-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance) AdMob/DigitalOcean: a DigitalOcean source books only the invoice items of the DigitalOcean projects
 * chosen for it (owner decision 2026-12-01, doc §8.11) and replaces one manual recurring invoice (`servers:<vendor>`).
 * The fields "Kaynak ekle", the card and the key flow share, and the card's DigitalOcean block with its editor
 * (`PATCH /sources/:id { projectNames, replacesRecurringKey }`, owners only).
 */

const FIELD_CLASS =
  "rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

/** The project names, one per line, as DigitalOcean spells them; a wrong list is said under the field. */
export function ProjectNamesField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useForkTranslation();
  const id = useId();
  const helpId = useId();
  const errorId = useId();
  // An empty list is said only once something was typed; a list of the wrong form is said at once.
  const [edited, setEdited] = useState(false);
  const parsed = parseProjectNames(value);
  const problem = !parsed.ok && (parsed.problem !== "empty" || edited) ? parsed.problem : null;
  return (
    <div className="flex flex-col gap-2" data-finance-do-projects="">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {t("financeDigitalocean.add.projects")}
      </label>
      <textarea
        id={id}
        value={value}
        rows={3}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("financeDigitalocean.add.projectsPlaceholder")}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${helpId} ${errorId}` : helpId}
        onChange={(event) => {
          setEdited(true);
          onChange(event.target.value);
        }}
        className={`min-h-20 py-2 ${FIELD_CLASS}`}
      />
      <span id={helpId} className="text-xs leading-relaxed text-muted-foreground">
        {t("financeDigitalocean.add.projectsHelp", { max: BUSINESS_DIGITALOCEAN_MAX_PROJECTS })}
      </span>
      {problem ? (
        <ErrorNote id={errorId} className="text-xs">
          {t(`financeDigitalocean.add.problems.${problem}`, projectNamesProblemValues(problem))}
        </ErrorNote>
      ) : null}
    </div>
  );
}

/** The manual recurring invoice the source replaces: one of the company's `servers:` keys, or none. */
export function ReplacedKeyField({
  value,
  onChange,
  options,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  options: readonly ReplacedKeyOption[];
}) {
  const { t } = useForkTranslation();
  const id = useId();
  const helpId = useId();
  return (
    <div className="flex flex-col gap-2" data-finance-do-replaces="">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {t("financeDigitalocean.add.replaces")}
      </label>
      <select
        id={id}
        value={value ?? ""}
        aria-describedby={helpId}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
        className={`h-10 ${FIELD_CLASS}`}
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {replacedKeyLabel(option.key, options, t)}
          </option>
        ))}
        <option value="">{t("financeDigitalocean.add.replacesNone")}</option>
      </select>
      <span id={helpId} className="text-xs leading-relaxed text-muted-foreground">
        {t("financeDigitalocean.add.replacesHelp")}
      </span>
    </div>
  );
}

function DigitaloceanEditForm({
  companyId,
  source,
  view,
  options,
  onDone,
}: {
  companyId: string;
  source: BusinessSourceView;
  view: NonNullable<BusinessSourceView["digitalocean"]>;
  options: readonly ReplacedKeyOption[];
  onDone: () => void;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [namesText, setNamesText] = useState(() => projectNamesText(view.projectNames));
  const [replaces, setReplaces] = useState<string | null>(view.replacesRecurringKey);
  const parsed = parseProjectNames(namesText);
  const save = useMutation({
    mutationFn: (body: BusinessSourceUpdateBody) => businessFinanceApi.updateSource(companyId, source.id, body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onDone();
    },
  });
  const submit = () => {
    if (!parsed.ok || save.isPending) return;
    // Only what changed is sent: unchanged names keep the stored "Dene".
    const body: BusinessSourceUpdateBody = {};
    if (!sameProjectNames(parsed.names, view.projectNames)) body.projectNames = parsed.names;
    if (replaces !== view.replacesRecurringKey) body.replacesRecurringKey = replaces;
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    save.mutate(body);
  };
  return (
    <form
      aria-labelledby={titleId}
      data-finance-do-edit=""
      className="flex flex-col gap-3 rounded-lg border border-border bg-background px-3.5 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <h4 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeDigitalocean.card.editTitle")}
      </h4>
      <ProjectNamesField
        value={namesText}
        onChange={(value) => {
          setNamesText(value);
          if (save.isError) save.reset();
        }}
      />
      <ReplacedKeyField
        value={replaces}
        onChange={(value) => {
          setReplaces(value);
          if (save.isError) save.reset();
        }}
        options={options}
      />
      <p className="text-xs leading-relaxed text-muted-foreground">{t("financeDigitalocean.card.editNote")}</p>
      {save.isError ? <ErrorNote>{financeErrorText(save.error, t)}</ErrorNote> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={onDone}>
          {t("financeDigitalocean.card.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!parsed.ok || save.isPending}>
          {save.isPending ? t("financeDigitalocean.card.saving") : t("financeDigitalocean.card.save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * The DigitalOcean block of a source card: the projects it books, the invoice it replaces ("Sunucular · digitalocean"),
 * its UTC months, this month's estimate (or that this month's amount comes only with the invoice) and the previous
 * month. `edit` (owners): the names and the replaced invoice change here.
 */
export function DigitaloceanSourceBlock({
  source,
  options,
  edit,
}: {
  source: BusinessSourceView;
  options: readonly ReplacedKeyOption[];
  edit: { companyId: string } | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const [editing, setEditing] = useState(false);
  const view = source.digitalocean;
  if (!view) return null;
  const replaced = view.replacesRecurringKey ? replacedKeyLabel(view.replacesRecurringKey, options, t) : null;
  const lines = digitaloceanCardLines(view, replaced, t, fmt);
  return (
    <div data-finance-do="" className="flex flex-col gap-2">
      <span className="flex items-start gap-1.5 text-muted-foreground">
        <Server aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span className="flex min-w-0 flex-col">
          {lines.map((line) => (
            <span key={line.key} data-finance-do-line={line.key} className="break-words">
              {line.text}
            </span>
          ))}
        </span>
      </span>
      {edit ? (
        editing ? (
          <DigitaloceanEditForm companyId={edit.companyId} source={source} view={view} options={options} onDone={() => setEditing(false)} />
        ) : (
          <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setEditing(true)}>
            {t("financeDigitalocean.card.edit")}
          </Button>
        )
      ) : null}
    </div>
  );
}
