import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import {
  BUSINESS_SCREEN_FILTERS,
  formatRatio,
  type BusinessCampaignMoney,
  type BusinessFinanceAccess,
  type BusinessScreenFilter,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import {
  CAMPAIGN_SCREEN_LABEL_MAX,
  CAMPAIGN_SCREENS_MAX,
  campaignTargetRatio,
  emptyScreenDraft,
  moneySettingsBody,
  moneySettingsForm,
  moneySettingsRefusal,
  moneySettingsSaved,
  screenSourceChoices,
  type MoneyScreenDraft,
  type MoneySettingsForm,
  type MoneySettingsProblems,
  type MoneySettingsSaved,
  type ScreenSourceChoice,
} from "./money-tabs-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function sourceLabel(choice: ScreenSourceChoice | undefined, t: Translate): string {
  return choice?.name ?? t("financeTabs.settings.savedSource");
}

/** The saved screens and the target, as the campaign has them. */
function SettingsSummary({ money, choices }: { money: BusinessCampaignMoney; choices: ScreenSourceChoice[] }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const target = campaignTargetRatio(money);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-foreground" data-finance-target="">
        {target
          ? t("financeTabs.settings.targetValue", { ratio: formatRatio(target, { locale: fmt.locale }) })
          : t("financeTabs.settings.targetNone")}
      </p>
      {money.screens.length === 0 ? (
        <p className="text-muted-foreground" data-finance-screens-empty="">
          {t("financeTabs.settings.screensNone")}
        </p>
      ) : (
        <ul className="flex flex-col" aria-label={t("financeTabs.settings.screensList")}>
          {money.screens.map((screen) => (
            <li
              key={screen.id}
              data-finance-screen={screen.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-border py-2 first:border-t-0"
            >
              <span className="font-medium text-foreground">{screen.label}</span>
              <span className="text-(length:--text-compact) text-muted-foreground">
                {t("financeTabs.settings.screenLine", {
                  filter: t(`financeTabs.settings.filters.${screen.filter}`),
                  id: screen.externalId,
                  source: sourceLabel(choices.find((choice) => choice.sourceId === screen.sourceId), t),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScreenRow({
  screen,
  index,
  choices,
  problems,
  refused = false,
  onChange,
  onRemove,
}: {
  screen: MoneyScreenDraft;
  index: number;
  choices: ScreenSourceChoice[];
  problems: MoneySettingsProblems["screens"][string] | undefined;
  /** The server refused this row (its `details.index`); the refusal text under the form names it. */
  refused?: boolean;
  onChange: (next: MoneyScreenDraft) => void;
  onRemove: () => void;
}) {
  const { t } = useForkTranslation();
  const id = useId();
  const problemText = (field: "sourceId" | "externalId" | "label") => {
    const problem = problems?.[field];
    return problem ? t(`financeTabs.settings.problems.${field}.${problem}`) : null;
  };
  const field = (name: "sourceId" | "externalId" | "label") => ({
    error: problemText(name),
    errorId: `${id}-${name}-error`,
  });
  const source = field("sourceId");
  const externalId = field("externalId");
  const label = field("label");
  return (
    <li
      data-finance-screen-row={index}
      data-finance-screen-refused={refused ? "" : undefined}
      className={cn("flex flex-col gap-3 rounded-lg border bg-muted/30 p-3", refused ? "border-destructive" : "border-border")}
      aria-label={t("financeTabs.settings.screenRow", { index: index + 1 })}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
          <label htmlFor={`${id}-source`} className="text-xs font-medium text-muted-foreground">
            {t("financeTabs.settings.source")}
          </label>
          <NativeSelect
            id={`${id}-source`}
            value={screen.sourceId}
            className="h-9"
            aria-invalid={source.error ? true : undefined}
            aria-describedby={source.error ? source.errorId : undefined}
            onChange={(event) => onChange({ ...screen, sourceId: event.target.value })}
          >
            <option value="">{t("financeTabs.settings.sourcePick")}</option>
            {choices.map((choice) => (
              <option key={choice.sourceId} value={choice.sourceId}>
                {sourceLabel(choice, t)}
              </option>
            ))}
          </NativeSelect>
          {source.error ? <ErrorNote id={source.errorId} className="text-xs">{source.error}</ErrorNote> : null}
        </div>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
          <label htmlFor={`${id}-filter`} className="text-xs font-medium text-muted-foreground">
            {t("financeTabs.settings.filter")}
          </label>
          <NativeSelect
            id={`${id}-filter`}
            value={screen.filter}
            className="h-9"
            onChange={(event) => onChange({ ...screen, filter: event.target.value as BusinessScreenFilter })}
          >
            {BUSINESS_SCREEN_FILTERS.map((filter) => (
              <option key={filter} value={filter}>
                {t(`financeTabs.settings.filters.${filter}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
          <label htmlFor={`${id}-external`} className="text-xs font-medium text-muted-foreground">
            {t("financeTabs.settings.externalId")}
          </label>
          <Input
            id={`${id}-external`}
            value={screen.externalId}
            maxLength={64}
            autoComplete="off"
            aria-invalid={externalId.error || refused ? true : undefined}
            aria-describedby={externalId.error ? externalId.errorId : undefined}
            onChange={(event) => onChange({ ...screen, externalId: event.target.value })}
          />
          {externalId.error ? <ErrorNote id={externalId.errorId} className="text-xs">{externalId.error}</ErrorNote> : null}
        </div>
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className="text-xs font-medium text-muted-foreground">
            {t("financeTabs.settings.label")}
          </label>
          <Input
            id={`${id}-label`}
            value={screen.label}
            maxLength={CAMPAIGN_SCREEN_LABEL_MAX}
            autoComplete="off"
            aria-invalid={label.error ? true : undefined}
            aria-describedby={label.error ? label.errorId : undefined}
            onChange={(event) => onChange({ ...screen, label: event.target.value })}
          />
          {label.error ? <ErrorNote id={label.errorId} className="text-xs">{label.error}</ErrorNote> : null}
        </div>
      </div>
      <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onRemove}>
        <X aria-hidden="true" />
        {t("financeTabs.settings.removeScreen")}
      </Button>
    </li>
  );
}

/**
 * Fork (finance, phase 2): "Gelir ekranları ve hedef" of a campaign's "Para" tab (doc §6.4, §4.9). Shows the Adapty
 * screens whose sales are the campaign's revenue and the campaign's own target ("her 1 $ en az … $", stored on its
 * budget row and shown next to the verdict). Owners and marketing deciders change them with
 * `PUT /roadmap-items/:id/money-settings` (≤ 10 screens, the set is replaced); the body is checked with the shared schema
 * before it is sent, and a refusal shows the code's text (a refused screen is named and marked). Review 2 decision E: a
 * target is saved before the campaign has a budget (the server keeps it for the first budget row) and the form says so;
 * after a save the status line says what the campaign now has.
 */
export function CampaignMoneySettings({
  companyId,
  itemId,
  money,
  access,
}: {
  companyId: string;
  itemId: string;
  money: BusinessCampaignMoney;
  access: BusinessFinanceAccess;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const titleId = useId();
  const targetId = useId();
  const [form, setForm] = useState<MoneySettingsForm | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // Review 2 decision E: what the last save left on the campaign (its target and screens), said in the status line.
  const [saved, setSaved] = useState<MoneySettingsSaved | null>(null);
  const [nextKey, setNextKey] = useState(1);
  const canEdit = access.role === "owner" || access.role === "marketing_decider";
  const owner = access.role === "owner";
  // Owners read the Adapty sources themselves when the money view does not list them (`GET /sources` is owner-only).
  const ownerSourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, null),
    queryFn: () => businessFinanceApi.sources(companyId),
    enabled: form !== null && owner && !money.screenSources,
    retry: false,
  });
  const choices = screenSourceChoices({ money, ownerSources: ownerSourcesQuery.data?.sources ?? null });
  const result = form ? moneySettingsBody(form, money) : null;
  const shownProblems: MoneySettingsProblems = submitted && result ? result.problems : { screens: {} };

  const mutation = useMutation({
    mutationFn: (body: NonNullable<ReturnType<typeof moneySettingsBody>["body"]>) =>
      businessFinanceApi.setCampaignMoneySettings(companyId, itemId, body),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.businessFinance.campaignMoney(companyId, itemId), next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      setForm(null);
      setSubmitted(false);
      setSaved(moneySettingsSaved(next));
    },
  });
  const refusal = mutation.isError ? moneySettingsRefusal(mutation.error) : null;

  const open = () => {
    mutation.reset();
    setSaved(null);
    setSubmitted(false);
    setForm(moneySettingsForm(money, fmt.locale));
  };
  const close = () => {
    mutation.reset();
    setSubmitted(false);
    setForm(null);
  };
  const updateScreen = (index: number, next: MoneyScreenDraft) => {
    if (!form) return;
    setForm({ ...form, screens: form.screens.map((screen, position) => (position === index ? next : screen)) });
  };
  const addScreen = () => {
    if (!form || form.screens.length >= CAMPAIGN_SCREENS_MAX) return;
    const onlySource = choices.length === 1 ? choices[0].sourceId : "";
    setForm({ ...form, screens: [...form.screens, emptyScreenDraft(`new-${nextKey}`, onlySource)] });
    setNextKey((value) => value + 1);
  };
  const submit = () => {
    setSubmitted(true);
    if (result?.body) mutation.mutate(result.body);
  };

  return (
    <section aria-labelledby={titleId} data-finance-block="campaign-settings" className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeTabs.settings.title")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeTabs.settings.subtitle")}</span>
        </div>
        {canEdit && !form ? (
          <Button type="button" variant="outline" size="sm" onClick={open}>
            {t("financeTabs.settings.edit")}
          </Button>
        ) : null}
      </div>
      {saved && !form ? (
        <p role="status" className="text-(length:--text-compact) text-muted-foreground" data-finance-settings-saved="">
          {t("financeTabs.settings.savedWhat", {
            target: saved.target
              ? t("financeTabs.settings.savedTarget", { ratio: formatRatio(saved.target, { locale: fmt.locale }) })
              : t("financeTabs.settings.savedNoTarget"),
            screens: saved.screenCount > 0 ? t("financeTabs.settings.savedScreens", { count: saved.screenCount }) : t("financeTabs.settings.savedNoScreens"),
          })}
          {saved.target && saved.noBudget ? ` ${t("financeTabs.settings.savedTargetNoBudget")}` : null}
        </p>
      ) : null}
      {!form ? (
        <SettingsSummary money={money} choices={choices} />
      ) : (
        <form
          className="flex flex-col gap-4"
          data-finance-settings-form=""
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex max-w-md flex-col gap-1.5">
            <label htmlFor={targetId} className="text-sm font-medium text-foreground">
              {t("financeTabs.settings.target")}
            </label>
            <Input
              id={targetId}
              inputMode="decimal"
              autoComplete="off"
              value={form.target}
              aria-invalid={shownProblems.target || refusal?.field === "target" ? true : undefined}
              aria-describedby={money.budget ? `${targetId}-help` : `${targetId}-help ${targetId}-no-budget`}
              onChange={(event) => setForm({ ...form, target: event.target.value })}
            />
            <span id={`${targetId}-help`} className="text-xs text-muted-foreground">
              {shownProblems.target ? (
                <span role="alert" className="text-destructive">{t("financeTabs.settings.problems.target")}</span>
              ) : (
                t("financeTabs.settings.targetHelp")
              )}
            </span>
            {/* Review 2 decision E: a target is saved before the campaign has a budget; the note says where it goes. */}
            {money.budget ? null : (
              <span id={`${targetId}-no-budget`} className="text-xs text-muted-foreground" data-finance-target-no-budget="">
                {t("financeTabs.settings.targetNoBudget")}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-foreground">{t("financeTabs.settings.screens")}</span>
            <span className="text-xs text-muted-foreground">{t("financeTabs.settings.screensHelp")}</span>
            {owner && !money.screenSources && ownerSourcesQuery.isError ? (
              <span className="flex flex-wrap items-center gap-2">
                <ErrorNote className="text-xs">
                  {t("financeTabs.settings.sourcesError", { reason: financeErrorText(ownerSourcesQuery.error, t) })}
                </ErrorNote>
                <Button type="button" variant="ghost" size="sm" onClick={() => void ownerSourcesQuery.refetch()}>
                  {t("finance.common.retry")}
                </Button>
              </span>
            ) : null}
            {choices.length === 0 && !ownerSourcesQuery.isLoading ? (
              <p className="text-xs text-muted-foreground" data-finance-no-sources="">
                {owner ? t("financeTabs.settings.noSourcesOwner") : t("financeTabs.settings.noSourcesOther")}
              </p>
            ) : null}
            {form.screens.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {form.screens.map((screen, index) => (
                  <ScreenRow
                    key={screen.key}
                    screen={screen}
                    index={index}
                    choices={choices}
                    problems={shownProblems.screens[screen.key]}
                    refused={refusal?.field === "screens" && refusal.index === index}
                    onChange={(next) => updateScreen(index, next)}
                    onRemove={() => setForm({ ...form, screens: form.screens.filter((_, position) => position !== index) })}
                  />
                ))}
              </ul>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              disabled={form.screens.length >= CAMPAIGN_SCREENS_MAX || choices.length === 0}
              onClick={addScreen}
            >
              <Plus aria-hidden="true" />
              {t("financeTabs.settings.addScreen")}
            </Button>
            {form.screens.length >= CAMPAIGN_SCREENS_MAX ? (
              <span className="text-xs text-muted-foreground">{t("financeTabs.settings.screensMax", { count: CAMPAIGN_SCREENS_MAX })}</span>
            ) : null}
          </div>
          {submitted && result && !result.changed ? (
            <p role="status" className="text-(length:--text-compact) text-muted-foreground">{t("financeTabs.settings.nothingChanged")}</p>
          ) : null}
          {mutation.isError ? (
            <ErrorNote>
              {refusal?.key
                ? t(`financeTabs.settings.refusals.${refusal.key}`, { index: (refusal.index ?? 0) + 1 })
                : financeErrorText(mutation.error, t)}
            </ErrorNote>
          ) : null}
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            <Button type="button" variant="ghost" onClick={close} disabled={mutation.isPending}>
              {t("financeTabs.settings.cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t("financeTabs.settings.saving") : t("financeTabs.settings.save")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
