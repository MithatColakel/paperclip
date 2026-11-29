import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Info, Upload, X } from "lucide-react";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_REPORTING_CURRENCY,
  addDays,
  businessCategoryMeta,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  formatCurrencyCents,
  formatMoneyCents,
  formatRateValue,
  isBusinessDay,
  localDay,
  majorToCents,
  type BusinessDay,
  type BusinessEntryCreateBody,
  type BusinessEntryVoidBody,
  type BusinessLedgerCategory,
  type BusinessLedgerDirection,
  type BusinessLedgerEntryView,
  type BusinessMonth,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { ApiError } from "../../../api/client";
import { assetsApi } from "../../../api/assets";
import { businessFinanceApi } from "../../../api/business-finance";
import { projectsApi } from "../../../api/projects";
import { roadmapApi, roadmapKeys } from "../../../api/roadmap";
import { useForkTranslation } from "../../../i18n";
import { Link } from "@/lib/router";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote, FinancePill, ToneBox } from "./FinanceBits";
import { FinanceChoiceChips } from "./FinanceChoiceChips";
import { FinanceRadioGroup } from "./FinanceRadioGroup";
import { FxRateQuickEntry } from "./FxRatesEditor";
import { financeErrorCode, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeTabPath } from "./finance-model";
import {
  ENTRY_ATTACHMENT_TYPES,
  ENTRY_CURRENCY_CHOICES,
  areasForCategory,
  categoryNeedsArea,
  emptyEntryForm,
  entryBodyFromForm,
  entryCategoryOptions,
  entryErrorField,
  entryFormFromEntry,
  entryFormProblems,
  isCurrencyCode,
  isEntryAttachmentType,
  parseMajorAmount,
  previewUsdCents,
  rateOnOrBefore,
  voidBodyFrom,
  type EntryFormField,
  type EntryFormState,
} from "./entries-model";
import { categoryLabel, entryAmountText, entryLineText, groupLabel } from "./entries-text";
// Fork (finance, phase 3): a closed month's correction (`adjustsMonth`, doc §6.3.2, §13.3 item 27).
import { adjustmentDayProblem, closedMonthOfDay, withAdjustsMonth } from "./close-model";
import { AdjustmentNote, EntryRefusal } from "./MonthCloseEntryBits";

export type EntryDialogRequest =
  /** `adjustsMonth` (phase 3): a correction of that closed month, booked in the first open month. */
  | { kind: "create"; direction: BusinessLedgerDirection; prefill?: Partial<EntryFormState> | null; adjustsMonth?: BusinessMonth | null }
  | { kind: "correct"; entry: BusinessLedgerEntryView; focus?: "attachment" | null };

const OTHER_CURRENCY = "other";
const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive sm:text-sm";

function initialForm(request: EntryDialogRequest | null, today: BusinessDay, locale: "tr" | "en"): EntryFormState {
  if (request?.kind === "correct") return entryFormFromEntry(request.entry, locale);
  const direction = request?.kind === "create" ? request.direction : "expense";
  // Fork (finance, phase 3): a closed month's correction is never a monthly repeat (`withAdjustsMonth`).
  const adjusting = request?.kind === "create" && request.adjustsMonth ? { recurring: false } : {};
  return { ...emptyEntryForm(direction, today), ...(request?.kind === "create" ? request.prefill ?? {} : {}), ...adjusting };
}

function requestKey(request: EntryDialogRequest | null): string {
  if (!request) return "none";
  // A reminder's prefill may arrive after the dialog opened (the sources load); it starts the form again with it.
  return request.kind === "correct"
    ? `correct:${request.entry.id}:${request.focus ?? ""}`
    : `create:${request.direction}:${request.adjustsMonth ?? ""}:${request.prefill ? JSON.stringify(request.prefill) : ""}`;
}

/** The asset route refuses a wrong type or size with 422 and no finance code. */
function uploadErrorText(error: unknown, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (error instanceof ApiError && error.status === 422) return t("financeEntries.dialog.attachment.rejected");
  return financeErrorText(error, t);
}

function Field({
  id,
  label,
  optional,
  hint,
  hintId,
  problem,
  problemId,
  children,
  className,
}: {
  id?: string;
  label: string;
  optional?: string;
  hint?: string | null;
  hintId?: string;
  problem?: string | null;
  problemId?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {id ? (
        <label htmlFor={id} className="text-(length:--text-compact) font-medium text-foreground">
          {label} {optional ? <span className="font-normal text-muted-foreground">{optional}</span> : null}
        </label>
      ) : (
        <span className="text-(length:--text-compact) font-medium text-foreground">{label}</span>
      )}
      {children}
      {hint ? (
        <span id={hintId} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </span>
      ) : null}
      {problem ? (
        <ErrorNote id={problemId} className="text-xs">
          {problem}
        </ErrorNote>
      ) : null}
    </div>
  );
}

/**
 * Fork (finance): "Gider gir" / "Gelir gir" and "Düzeltme kaydı ekle" (draft FinansGiderGir, doc §6.3.2, §11.1).
 * Create mode writes a manual row (`POST /entries`); correct mode voids a row and writes its replacement in one request
 * (`POST /entries/:id/void`), or only voids it. A currency other than USD shows the day's rate, marks a last-known rate
 * "Tahmini" and offers to type the day's rate; with no rate at all the row cannot be saved. The invoice goes through the
 * existing asset upload (PDF, JPG or PNG). Every refusal is shown with its code's text, at its field when it has one.
 */
export function EntryDialog({
  open,
  onOpenChange,
  companyId,
  request,
  asOfDay,
  financeTimeZone,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  request: EntryDialogRequest | null;
  /** Yesterday in the finance time zone (`GET /sources`); "today" is the next day. */
  asOfDay: BusinessDay | null;
  financeTimeZone: string | null;
  onSaved: (entryId: string) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const attachmentRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const fieldId = (name: string) => `${id}-${name}`;
  const today = asOfDay ? addDays(asOfDay, 1) : localDay(new Date(), financeTimeZone ?? BUSINESS_FINANCE_DEFAULT_TIME_ZONE);
  const correcting = request?.kind === "correct" ? request.entry : null;
  const key = requestKey(request);

  const [form, setForm] = useState<EntryFormState>(() => initialForm(request, today, fmt.locale));
  const [reason, setReason] = useState("");
  const [voidOnly, setVoidOnly] = useState(false);
  const [tried, setTried] = useState(false);
  const [otherCurrency, setOtherCurrency] = useState(false);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // Fork (finance, phase 3): the closed month a new row corrects: asked by the close page, or chosen after a 409 `month_closed`.
  const [closedMonth, setClosedMonth] = useState<BusinessMonth | null>(null);
  const adjustsMonth = request?.kind === "create" ? (request.adjustsMonth ?? closedMonth) : null;

  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, false),
    queryFn: () => businessFinanceApi.areas(companyId),
    enabled: open && Boolean(companyId),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const roadmapQuery = useQuery({
    queryKey: roadmapKeys.list(companyId),
    queryFn: () => roadmapApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const switchCategory = form.category === "salaries" || form.category === "fixed_other";
  const settingsQuery = useQuery({
    queryKey: queryKeys.businessFinance.settings(companyId),
    queryFn: () => businessFinanceApi.settings(companyId),
    enabled: open && switchCategory,
  });
  const needsRate =
    open && !voidOnly && form.currency !== BUSINESS_REPORTING_CURRENCY && isCurrencyCode(form.currency) && isBusinessDay(form.day);
  const rateQueryParams = { currency: form.currency, to: form.day };
  const fxQuery = useQuery({
    queryKey: queryKeys.businessFinance.fxRates(companyId, rateQueryParams),
    queryFn: () => businessFinanceApi.fxRates(companyId, rateQueryParams),
    enabled: needsRate,
  });
  const rate = needsRate && fxQuery.data ? rateOnOrBefore(fxQuery.data.rates, form.currency, form.day) : null;
  const rateMissing = needsRate && fxQuery.isSuccess && rate === null;

  const upload = useMutation({
    mutationFn: (file: File) => assetsApi.uploadImage(companyId, file, "finance-invoices"),
    onSuccess: (asset, file) =>
      setForm((current) => ({
        ...current,
        attachment: { assetId: asset.assetId, filename: asset.originalFilename ?? file.name, contentType: asset.contentType },
      })),
  });

  const save = useMutation({
    mutationFn: async (
      input: { kind: "create"; body: BusinessEntryCreateBody } | { kind: "void"; entryId: string; body: BusinessEntryVoidBody },
    ): Promise<string> => {
      if (input.kind === "create") return (await businessFinanceApi.createEntry(companyId, input.body)).id;
      const result = await businessFinanceApi.voidEntry(companyId, input.entryId, input.body);
      return result?.replacement?.id ?? result?.voided?.id ?? input.entryId;
    },
    onSuccess: async (entryId) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onSaved(entryId);
    },
  });

  useEffect(() => {
    if (!open) return;
    const next = initialForm(request, today, fmt.locale);
    setForm(next);
    setReason("");
    setVoidOnly(false);
    setTried(false);
    setFileProblem(null);
    setClosedMonth(null);
    setOtherCurrency(!(ENTRY_CURRENCY_CHOICES as readonly string[]).includes(next.currency));
    save.reset();
    upload.reset();
    // A new request (or reopening) starts from its own values; typing never resets the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  useEffect(() => {
    if (open && request?.kind === "correct" && request.focus === "attachment") {
      const timer = window.setTimeout(() => attachmentRef.current?.scrollIntoView?.({ block: "nearest" }), 50);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, key, request]);

  const update = (patch: Partial<EntryFormState>) => {
    setForm((current) => ({ ...current, ...patch }));
    if (save.isError) save.reset();
  };

  const problems = entryFormProblems(form, fmt.locale);
  const reasonMissing = correcting !== null && reason.trim() === "";
  const dayOutside = adjustmentDayProblem(form.day, adjustsMonth) !== null;
  const errorCode = save.isError ? financeErrorCode(save.error) : null;
  const errorField = save.isError ? entryErrorField(errorCode) : null;
  const problemText = (field: EntryFormField): string | null => {
    if (errorField === field) return financeErrorText(save.error, t);
    if (!tried) return null;
    if (field === "reason") return reasonMissing ? t("financeEntries.dialog.problems.reason.required") : null;
    if (field === "day" && !problems.day && dayOutside && adjustsMonth) {
      return t("financeClose.adjust.dayOutside", { month: fmt.month(adjustsMonth) });
    }
    const problem = problems[field];
    return problem ? t(`financeEntries.dialog.problems.${field}.${problem}`) : null;
  };

  const categories = entryCategoryOptions(form.direction, correcting?.category ?? null);
  const areas = useMemo(() => areasForCategory(form.category, areasQuery.data?.areas ?? []), [areasQuery.data, form.category]);
  const selectedArea = areas.find((area) => area.id === form.areaId) ?? null;
  const products = useMemo(() => {
    const list = (projectsQuery.data ?? []).filter((project) => !project.archivedAt && !project.personalOwnerUserId);
    const original = correcting?.project;
    if (original && !list.some((project) => project.id === original.id)) return [...list, { id: original.id, name: original.name }];
    return list.map((project) => ({ id: project.id, name: project.name }));
  }, [correcting?.project, projectsQuery.data]);
  const campaigns = useMemo(() => {
    const list = (roadmapQuery.data?.items ?? [])
      .filter((item) => item.kind === "campaign" && !item.archivedAt)
      .map((item) => ({ id: item.id, title: item.displayLabel ?? item.title }));
    const original = correcting?.roadmapItem;
    if (original && !list.some((item) => item.id === original.id)) return [...list, { id: original.id, title: original.title }];
    return list;
  }, [correcting?.roadmapItem, roadmapQuery.data]);

  const amount = parseMajorAmount(form.amountText, fmt.locale);
  const amountValue = "value" in amount ? amount.value : null;
  const income = form.direction === "income";
  const settingsPath = financeTabPath("settings");
  const switchOff =
    switchCategory && settingsQuery.data
      ? form.category === "salaries"
        ? !settingsQuery.data.includeSalaries
        : !settingsQuery.data.includeFixedCosts
      : false;

  const chooseFile = (file: File | undefined) => {
    if (!file) return;
    if (!isEntryAttachmentType(file.type)) {
      setFileProblem(t("financeEntries.dialog.attachment.type"));
      return;
    }
    setFileProblem(null);
    upload.mutate(file);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer?.files?.[0]);
  };

  const submit = () => {
    setTried(true);
    if (upload.isPending) return;
    if (correcting) {
      if (reasonMissing) return;
      if (voidOnly) {
        const body = voidBodyFrom(reason.trim(), null);
        if (body) save.mutate({ kind: "void", entryId: correcting.id, body });
        return;
      }
    }
    if (Object.keys(problems).length > 0 || rateMissing || dayOutside) return;
    const body = entryBodyFromForm(form, fmt.locale);
    if (!body) return;
    if (correcting) {
      const voidBody = voidBodyFrom(reason.trim(), body);
      if (voidBody) save.mutate({ kind: "void", entryId: correcting.id, body: voidBody });
      return;
    }
    save.mutate({ kind: "create", body: withAdjustsMonth(body, adjustsMonth) });
  };

  const lineLabel = form.category ? groupLabel(businessCategoryMeta(form.category).pnlGroup, t) : null;
  const preview = (() => {
    if (!amountValue || !lineLabel) return t("financeEntries.dialog.preview.empty");
    const usd = form.currency === BUSINESS_REPORTING_CURRENCY;
    const original = usd
      ? formatMoneyCents(majorToCents(amountValue), { locale: fmt.locale, decimals: 2 })
      : formatCurrencyCents(majorToCents(amountValue), form.currency, { locale: fmt.locale });
    if (usd) return t(income ? "financeEntries.dialog.preview.incomeUsd" : "financeEntries.dialog.preview.expenseUsd", { line: lineLabel, amount: original });
    const converted = rate ? previewUsdCents(amountValue, rate.usdPerUnit) : null;
    return t(income ? "financeEntries.dialog.preview.incomeFx" : "financeEntries.dialog.preview.expenseFx", {
      line: lineLabel,
      original,
      day: fmt.day(form.day),
      amount: converted ? formatMoneyCents(converted, { locale: fmt.locale, decimals: 2 }) : "—",
    });
  })();
  const previewSub = [
    t(form.certainty === "estimated" || rate?.estimated ? "financeEntries.dialog.preview.estimated" : "financeEntries.dialog.preview.final"),
    !income && form.recurring ? t("financeEntries.dialog.preview.recurring") : null,
    t("financeEntries.dialog.preview.who"),
  ]
    .filter(Boolean)
    .join(" ");

  const title = correcting
    ? t("financeEntries.dialog.correctTitle")
    : adjustsMonth
      ? t("financeClose.adjust.title", { month: fmt.month(adjustsMonth) })
      : t(income ? "financeEntries.dialog.incomeTitle" : "financeEntries.dialog.expenseTitle");
  const description = correcting
    ? t("financeEntries.dialog.correctText")
    : t(income ? "financeEntries.dialog.incomeText" : "financeEntries.dialog.expenseText");
  const correctingLine = correcting ? entryLineText(correcting, t) : null;
  const correctingAmount = correcting ? entryAmountText(correcting, fmt) : null;
  const showForm = !(correcting && voidOnly);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          save.reset();
          upload.reset();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="flex max-h-(--sz-85vh) flex-col gap-5 overflow-y-auto sm:max-w-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("financeEntries.common.close")}>
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {correcting && correctingLine && correctingAmount ? (
            <>
              <div data-entry-original="" className="flex flex-col gap-0.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
                <span className="text-xs text-muted-foreground">{t("financeEntries.dialog.original")}</span>
                <span className="text-sm font-medium text-foreground">
                  {[fmt.day(correcting.day), correctingLine.main, correctingAmount.usd].join(" · ")}
                </span>
              </div>
              <FinanceRadioGroup<"replace" | "void">
                label={t("financeEntries.dialog.correctMode")}
                value={voidOnly ? "void" : "replace"}
                onChange={(value) => {
                  setVoidOnly(value === "void");
                  if (save.isError) save.reset();
                }}
                options={[
                  { value: "replace", label: t("financeEntries.dialog.replace"), description: t("financeEntries.dialog.replaceText") },
                  { value: "void", label: t("financeEntries.dialog.voidOnly"), description: t("financeEntries.dialog.voidOnlyText") },
                ]}
              />
              <Field
                id={fieldId("reason")}
                label={t("financeEntries.dialog.reason")}
                problem={problemText("reason")}
                problemId={fieldId("reason-problem")}
              >
                <Textarea
                  id={fieldId("reason")}
                  value={reason}
                  maxLength={500}
                  rows={2}
                  placeholder={t("financeEntries.dialog.reasonPlaceholder")}
                  aria-invalid={problemText("reason") ? true : undefined}
                  aria-describedby={problemText("reason") ? fieldId("reason-problem") : undefined}
                  onChange={(event) => {
                    setReason(event.target.value);
                    if (save.isError) save.reset();
                  }}
                />
              </Field>
            </>
          ) : null}

          {adjustsMonth && !correcting ? <AdjustmentNote month={adjustsMonth} /> : null}

          {showForm ? (
            <>
              <div className="flex flex-wrap items-start gap-3">
                <Field
                  id={fieldId("amount")}
                  label={t("financeEntries.dialog.amount")}
                  problem={problemText("amount")}
                  problemId={fieldId("amount-problem")}
                  className="flex-1 basis-56"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      id={fieldId("amount")}
                      inputMode="decimal"
                      autoComplete="off"
                      value={form.amountText}
                      placeholder={fmt.locale === "tr" ? "412,00" : "412.00"}
                      aria-invalid={problemText("amount") ? true : undefined}
                      aria-describedby={problemText("amount") ? fieldId("amount-problem") : undefined}
                      onChange={(event) => update({ amountText: event.target.value })}
                      className="h-11 text-lg font-semibold tabular-nums"
                    />
                    <span aria-hidden="true" className="text-lg font-semibold text-muted-foreground">
                      {form.currency === BUSINESS_REPORTING_CURRENCY ? "$" : form.currency}
                    </span>
                  </div>
                </Field>
                <Field
                  label={t("financeEntries.dialog.currency")}
                  hint={t("financeEntries.dialog.currencyHint")}
                  hintId={fieldId("currency-hint")}
                  problem={problemText("currency")}
                  problemId={fieldId("currency-problem")}
                >
                  <FinanceChoiceChips<string>
                    label={t("financeEntries.dialog.currency")}
                    variant="segmented"
                    value={otherCurrency ? OTHER_CURRENCY : form.currency}
                    describedBy={fieldId("currency-hint")}
                    onChange={(value) => {
                      if (value === OTHER_CURRENCY) {
                        setOtherCurrency(true);
                        update({ currency: "" });
                      } else {
                        setOtherCurrency(false);
                        update({ currency: value });
                      }
                    }}
                    options={[
                      ...ENTRY_CURRENCY_CHOICES.map((code) => ({ value: code as string, label: code })),
                      { value: OTHER_CURRENCY, label: t("financeEntries.dialog.currencyOther") },
                    ]}
                  />
                  {otherCurrency ? (
                    <Input
                      aria-label={t("financeEntries.dialog.currencyCode")}
                      value={form.currency}
                      maxLength={3}
                      autoComplete="off"
                      placeholder="GBP"
                      aria-invalid={problemText("currency") ? true : undefined}
                      onChange={(event) => update({ currency: event.target.value.trim().toUpperCase() })}
                      className="w-28 uppercase"
                    />
                  ) : null}
                </Field>
              </div>

              {needsRate ? (
                <div data-entry-rate={rateMissing ? "missing" : rate?.estimated ? "estimated" : rate ? "day" : "loading"}>
                  {fxQuery.isError ? (
                    <ErrorNote>{t("financeEntries.dialog.rate.loadError", { reason: financeErrorText(fxQuery.error, t) })}</ErrorNote>
                  ) : fxQuery.isLoading ? (
                    <p className="text-(length:--text-compact) text-muted-foreground">{t("financeEntries.dialog.rate.loading")}</p>
                  ) : rate && !rate.estimated ? (
                    <p className="text-(length:--text-compact) text-muted-foreground">
                      {t("financeEntries.dialog.rate.day", {
                        currency: form.currency,
                        rate: formatRateValue(rate.usdPerUnit, { locale: fmt.locale }),
                        day: fmt.day(rate.day),
                      })}
                    </p>
                  ) : (
                    <ToneBox tone={rateMissing ? "danger" : "warn"} className="flex flex-col gap-3 px-3.5 py-3">
                      <p role="status" className="flex flex-wrap items-start gap-2 text-(length:--text-compact) leading-relaxed text-foreground">
                        {rate ? <FinancePill tone="warn">{t("financeEntries.dialog.rate.estimatedMark")}</FinancePill> : null}
                        <span className="min-w-0 flex-1">
                          {rate
                            ? t("financeEntries.dialog.rate.estimated", {
                                currency: form.currency,
                                day: fmt.day(form.day),
                                rateDay: fmt.day(rate.day),
                                rate: formatRateValue(rate.usdPerUnit, { locale: fmt.locale }),
                              })
                            : t("financeEntries.dialog.rate.missing", { currency: form.currency, day: fmt.day(form.day) })}
                        </span>
                      </p>
                      <FxRateQuickEntry companyId={companyId} currency={form.currency} day={form.day} />
                    </ToneBox>
                  )}
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id={fieldId("day")}
                  label={t("financeEntries.dialog.day")}
                  hint={
                    isBusinessDay(form.day)
                      ? t(income ? "financeEntries.dialog.dayHintIncome" : "financeEntries.dialog.dayHintExpense", {
                          month: fmt.month(businessMonthOfDay(form.day)),
                        })
                      : null
                  }
                  problem={problemText("day")}
                  problemId={fieldId("day-problem")}
                >
                  <Input
                    id={fieldId("day")}
                    type="date"
                    value={form.day}
                    min={adjustsMonth ? businessMonthFirstDay(adjustsMonth) : undefined}
                    max={adjustsMonth ? businessMonthLastDay(adjustsMonth) : undefined}
                    aria-invalid={problemText("day") ? true : undefined}
                    onChange={(event) => update({ day: event.target.value })}
                  />
                </Field>
                <Field
                  id={fieldId("vendor")}
                  label={t("financeEntries.dialog.vendor")}
                  hint={t(income ? "financeEntries.dialog.vendorHintIncome" : "financeEntries.dialog.vendorHint")}
                  problem={problemText("vendor")}
                  problemId={fieldId("vendor-problem")}
                >
                  <Input
                    id={fieldId("vendor")}
                    value={form.vendor}
                    maxLength={120}
                    autoComplete="off"
                    aria-invalid={problemText("vendor") ? true : undefined}
                    aria-describedby={problemText("vendor") ? fieldId("vendor-problem") : undefined}
                    onChange={(event) => update({ vendor: event.target.value })}
                  />
                </Field>
              </div>

              <fieldset className="flex min-w-0 flex-col gap-1.5">
                <legend id={fieldId("category-label")} className="mb-1.5 text-(length:--text-compact) font-medium text-foreground">
                  {t("financeEntries.dialog.category")}
                </legend>
                <FinanceChoiceChips<BusinessLedgerCategory>
                  labelledBy={fieldId("category-label")}
                  value={form.category}
                  invalid={Boolean(problemText("category"))}
                  onChange={(category) => {
                    // An area the new category may not use is cleared; the only allowed one is chosen for the owner.
                    const allowed = areasForCategory(category, areasQuery.data?.areas ?? []);
                    const kept = allowed.some((area) => area.id === form.areaId) ? form.areaId : null;
                    update({ category, areaId: kept ?? (allowed.length === 1 ? allowed[0]!.id : null) });
                  }}
                  options={categories.map((category) => ({ value: category, label: categoryLabel(category, t) }))}
                />
                {form.category ? (
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    {t(`financeEntries.dialog.categoryHints.${form.category}`)}
                  </span>
                ) : null}
                {switchOff ? (
                  <span data-entry-switch-off="" className="text-xs font-medium text-foreground">
                    {t("financeEntries.dialog.switchOff")}
                  </span>
                ) : switchCategory && settingsQuery.isError ? (
                  // Review 1b #22: when the switch cannot be read, say so instead of dropping the warning.
                  <div data-entry-switch-unknown="" className="flex flex-wrap items-center gap-2">
                    <ErrorNote className="text-xs">
                      {t("financeEntries.dialog.switchUnknown", { reason: financeErrorText(settingsQuery.error, t) })}
                    </ErrorNote>
                    <Button type="button" variant="outline" size="sm" onClick={() => void settingsQuery.refetch()}>
                      {t("financeEntries.common.retry")}
                    </Button>
                  </div>
                ) : null}
                {problemText("category") ? <ErrorNote className="text-xs">{problemText("category")}</ErrorNote> : null}
              </fieldset>

              {categoryNeedsArea(form.category) ? (
                <Field
                  id={fieldId("area")}
                  label={t("financeEntries.dialog.area")}
                  hint={
                    selectedArea?.currentPlan
                      ? t(selectedArea.currentPlan.carriedOverFrom ? "financeEntries.dialog.areaPlanCarried" : "financeEntries.dialog.areaPlan", {
                          amount: fmt.money(selectedArea.currentPlan.amountCents),
                        })
                      : t("financeEntries.dialog.areaHint")
                  }
                  problem={problemText("area")}
                  problemId={fieldId("area-problem")}
                >
                  {areasQuery.isError ? (
                    <ErrorNote className="text-xs">
                      {t("financeEntries.dialog.areasError", { reason: financeErrorText(areasQuery.error, t) })}
                    </ErrorNote>
                  ) : areasQuery.isSuccess && areas.length === 0 ? (
                    <p className="text-(length:--text-compact) text-muted-foreground" data-entry-no-areas="">
                      {t("financeEntries.dialog.areaEmpty")}{" "}
                      {settingsPath ? (
                        <Link to={settingsPath} className="font-medium text-foreground underline underline-offset-4">
                          {t("financeEntries.dialog.openSettings")}
                        </Link>
                      ) : null}
                    </p>
                  ) : (
                    <select
                      id={fieldId("area")}
                      value={form.areaId ?? ""}
                      aria-invalid={problemText("area") ? true : undefined}
                      aria-describedby={problemText("area") ? fieldId("area-problem") : undefined}
                      onChange={(event) => {
                        const area = areas.find((item) => item.id === event.target.value) ?? null;
                        update({
                          areaId: area?.id ?? null,
                          ...(area?.projectId && form.projectId === null ? { projectId: area.projectId } : {}),
                        });
                      }}
                      className={SELECT_CLASS}
                    >
                      <option value="">{t("financeEntries.dialog.areaNone")}</option>
                      {areas.map((area) => (
                        <option key={area.id} value={area.id}>
                          {area.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <Field id={fieldId("product")} label={t("financeEntries.dialog.product")} hint={t("financeEntries.dialog.productHint")}>
                  {projectsQuery.isError ? (
                    <ErrorNote className="text-xs">
                      {t("financeEntries.dialog.listError", { reason: financeErrorText(projectsQuery.error, t) })}
                    </ErrorNote>
                  ) : (
                    <select
                      id={fieldId("product")}
                      value={form.projectId ?? ""}
                      onChange={(event) => update({ projectId: event.target.value || null })}
                      className={SELECT_CLASS}
                    >
                      <option value="">{t("financeEntries.dialog.productShared")}</option>
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field
                  id={fieldId("campaign")}
                  label={t("financeEntries.dialog.campaign")}
                  optional={t("financeEntries.dialog.optional")}
                  hint={t("financeEntries.dialog.campaignHint")}
                >
                  {roadmapQuery.isError ? (
                    <ErrorNote className="text-xs">
                      {t("financeEntries.dialog.listError", { reason: financeErrorText(roadmapQuery.error, t) })}
                    </ErrorNote>
                  ) : (
                    <select
                      id={fieldId("campaign")}
                      value={form.roadmapItemId ?? ""}
                      onChange={(event) => update({ roadmapItemId: event.target.value || null })}
                      className={SELECT_CLASS}
                    >
                      <option value="">{t("financeEntries.dialog.campaignNone")}</option>
                      {campaigns.map((campaign) => (
                        <option key={campaign.id} value={campaign.id}>
                          {campaign.title}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>

              <Field id={fieldId("note")} label={t("financeEntries.dialog.note")}>
                <Textarea
                  id={fieldId("note")}
                  value={form.note}
                  maxLength={1000}
                  rows={2}
                  onChange={(event) => update({ note: event.target.value })}
                />
              </Field>

              {!income && !adjustsMonth ? (
                <div className="flex items-start justify-between gap-4 rounded-xl border border-border px-3.5 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span id={fieldId("recurring-label")} className="text-sm font-medium text-foreground">
                      {t("financeEntries.dialog.recurring")}
                    </span>
                    {form.recurring ? (
                      <span className="text-(length:--text-compact) leading-relaxed text-foreground">
                        <span className="font-semibold">{t("financeEntries.dialog.recurringOn")}</span>{" "}
                        <span className="text-muted-foreground">{t("financeEntries.dialog.recurringOnText")}</span>
                      </span>
                    ) : (
                      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeEntries.dialog.recurringOff")}</span>
                    )}
                  </div>
                  <ToggleSwitch
                    checked={form.recurring}
                    aria-labelledby={fieldId("recurring-label")}
                    onCheckedChange={(recurring) => update({ recurring })}
                  />
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeEntries.dialog.certainty")}</span>
                <FinanceRadioGroup<"estimated" | "final">
                  label={t("financeEntries.dialog.certainty")}
                  value={form.certainty}
                  onChange={(certainty) => update({ certainty })}
                  className="sm:grid sm:grid-cols-2"
                  options={[
                    {
                      value: "final",
                      label: t("financeEntries.dialog.final"),
                      description: t(income ? "financeEntries.dialog.finalTextIncome" : "financeEntries.dialog.finalText"),
                    },
                    {
                      value: "estimated",
                      label: t("financeEntries.dialog.estimated"),
                      description: t(income ? "financeEntries.dialog.estimatedTextIncome" : "financeEntries.dialog.estimatedText"),
                    },
                  ]}
                />
              </div>

              <div ref={attachmentRef} className="flex flex-col gap-1.5">
                <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeEntries.dialog.attachment.title")}</span>
                {form.attachment ? (
                  <div data-entry-attachment="" className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border px-3.5 py-3">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 break-words text-sm font-medium text-foreground">{form.attachment.filename}</span>
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={() => update({ attachment: null })}>
                      {t("financeEntries.dialog.attachment.remove")}
                    </Button>
                  </div>
                ) : (
                  <div
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-4",
                      dragging ? "border-foreground bg-accent/50" : "border-border bg-muted/40",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                        <Upload className="size-4 text-muted-foreground" />
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium text-foreground">{t("financeEntries.dialog.attachment.drop")}</span>
                        <span className="text-xs leading-relaxed text-muted-foreground">
                          {t(
                            form.certainty === "final"
                              ? "financeEntries.dialog.attachment.hintFinal"
                              : "financeEntries.dialog.attachment.hintEstimated",
                          )}
                        </span>
                      </span>
                    </span>
                    <Button type="button" size="sm" variant="outline" disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                      {upload.isPending ? t("financeEntries.dialog.attachment.uploading") : t("financeEntries.dialog.attachment.choose")}
                    </Button>
                    <input
                      ref={fileInput}
                      type="file"
                      accept={ENTRY_ATTACHMENT_TYPES.join(",")}
                      className="sr-only"
                      tabIndex={-1}
                      aria-label={t("financeEntries.dialog.attachment.choose")}
                      onChange={(event) => {
                        chooseFile(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                  </div>
                )}
                {fileProblem ? <ErrorNote className="text-xs">{fileProblem}</ErrorNote> : null}
                {upload.isError ? (
                  <ErrorNote className="text-xs">
                    {t("financeEntries.dialog.attachment.failed", { reason: uploadErrorText(upload.error, t) })}
                  </ErrorNote>
                ) : null}
              </div>
            </>
          ) : null}

          <div role="status" data-entry-preview="" className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3.5 py-3">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {showForm ? (
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-semibold leading-relaxed text-foreground">{preview}</span>
                <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{previewSub}</span>
              </span>
            ) : (
              <span className="text-sm leading-relaxed text-foreground">{t("financeEntries.dialog.preview.voidOnly")}</span>
            )}
          </div>

          {save.isError && errorField === null ? (
            <EntryRefusal
              error={save.error}
              day={correcting ? correcting.day : form.day}
              correcting={correcting !== null}
              adjusting={adjustsMonth !== null}
              onUseAdjustment={(month) => {
                setClosedMonth(closedMonthOfDay(form.day) ?? month);
                update({ recurring: false });
              }}
            />
          ) : null}

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("financeEntries.dialog.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={save.isPending || upload.isPending || (showForm && rateMissing)}>
              {save.isPending
                ? t("financeEntries.dialog.saving")
                : correcting
                  ? t(voidOnly ? "financeEntries.dialog.saveVoid" : "financeEntries.dialog.saveCorrection")
                  : t("financeEntries.dialog.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
