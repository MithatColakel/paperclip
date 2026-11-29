import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import {
  BUSINESS_AREA_CHANNELS,
  businessMonthOfDay,
  cleanBusinessAreaName,
  formatMonthName,
  formatRatio,
  localDay,
  type BusinessArea,
  type BusinessAreaChannel,
  type BusinessFinanceSettings,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { businessFinanceApi } from "../../../api/business-finance";
import { departmentsApi } from "../../../api/departments";
import { projectsApi } from "../../../api/projects";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { joinNames } from "./budget-model";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { financeErrorCode, financeErrorReason, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeToneIconColor, type FinanceTone } from "./finance-model";
import {
  areaCounts,
  areaFormProblems,
  areaFormValue,
  areaMarketingRoom,
  areaMissesProduct,
  areaNeedsProduct,
  areaRoomOptions,
  areaTarget,
  areaUpdateBody,
  financeProducts,
  ratioInputText,
  roomDeciderNames,
  sortAreas,
  type AreaFormProblem,
  type AreaFormValue,
} from "./settings-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const STATUS_TONE: Record<BusinessArea["status"], FinanceTone> = { active: "ok", draft: "progress", archived: "neutral" };
/** Refusals that read better with this screen's own words; the rest use the code's `finance.json` text. */
const AREA_ERROR_CODES = new Set([
  "area_in_use",
  "area_has_open_request",
  "area_channel_mismatch",
  "area_archived",
  "area_key_taken",
  // Decision 5 of the phase-1b integration: one live area per channel and product.
  "area_channel_product_taken",
]);

/** Why an area could not be deleted (`area_in_use` `details.reason`, doc §6.3.1): each reason in its own words. */
const AREA_IN_USE_REASONS = new Set(["not_draft", "ledger_rows", "budgets", "decision_links", "campaigns"]);

function areaErrorText(error: unknown, t: Translate): string {
  const code = financeErrorCode(error);
  const reason = code === "area_in_use" ? financeErrorReason(error) : null;
  if (reason && AREA_IN_USE_REASONS.has(reason)) return t(`financeSettings.areas.errors.inUse.${reason}`);
  return code && AREA_ERROR_CODES.has(code) ? t(`financeSettings.areas.errors.${code}`) : financeErrorText(error, t);
}

type Notice = { tone: "ok"; text: string } | { tone: "error"; text: string; areaId: string | null };
type Confirm = { kind: "delete" | "archive"; area: BusinessArea };

const EMPTY_FORM: AreaFormValue = { name: "", channel: "apple_ads", projectId: "", departmentId: "", targetRatio: "" };

function FieldLabel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="text-(length:--text-compact) font-medium text-foreground">
      {children}
    </label>
  );
}

/**
 * The add and edit form of an area: name, channel and product; in "Düzenle" also the room that makes its marketing
 * decisions and its own return target (empty: the settings target).
 */
function AreaForm({
  mode,
  value,
  onChange,
  products,
  rooms,
  defaultRoomName,
  settingsTarget,
  missingProduct,
  pending,
  problems,
  onCancel,
  onSubmit,
}: {
  mode: "add" | "edit";
  value: AreaFormValue;
  onChange: (value: AreaFormValue) => void;
  products: Array<{ id: string; name: string }>;
  rooms: Array<{ id: string; name: string }>;
  defaultRoomName: string | null;
  settingsTarget: string;
  /** An archived or private product the area still names, kept so the select does not drop it. */
  missingProduct: { id: string; name: string } | null;
  pending: boolean;
  problems: AreaFormProblem[];
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const { t } = useForkTranslation();
  const ids = { name: useId(), channel: useId(), product: useId(), room: useId(), target: useId(), nameError: useId(), targetError: useId(), productNote: useId() };
  const nameProblem = problems.find((problem) => problem.field === "name");
  const targetProblem = problems.find((problem) => problem.field === "targetRatio");
  // Fork (finance, polish after phase 1b): an ad channel has no "Bütün ürünler"; its spend joins by product.
  const productProblem = problems.find((problem) => problem.field === "projectId");
  const needsProduct = areaNeedsProduct(value.channel);
  return (
    <form
      className="flex flex-col gap-3"
      data-finance-area-form={mode}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-2 basis-60 flex-col gap-1.5">
          <FieldLabel id={ids.name}>{t("financeSettings.areas.form.name")}</FieldLabel>
          <Input
            id={ids.name}
            value={value.name}
            maxLength={80}
            placeholder={t("financeSettings.areas.form.namePlaceholder")}
            aria-invalid={nameProblem ? true : undefined}
            aria-describedby={nameProblem ? ids.nameError : undefined}
            onChange={(event) => onChange({ ...value, name: event.target.value })}
          />
          {nameProblem ? <ErrorNote id={ids.nameError} className="text-xs">{t("financeSettings.areas.form.nameEmpty")}</ErrorNote> : null}
        </div>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
          <FieldLabel id={ids.channel}>{t("financeSettings.areas.form.channel")}</FieldLabel>
          <NativeSelect
            id={ids.channel}
            value={value.channel}
            className="h-9"
            onChange={(event) => onChange({ ...value, channel: event.target.value as BusinessAreaChannel })}
          >
            {BUSINESS_AREA_CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {t(`financeSettings.channels.${channel}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
          <FieldLabel id={ids.product}>{t("financeSettings.areas.form.product")}</FieldLabel>
          <NativeSelect
            id={ids.product}
            value={value.projectId}
            className="h-9"
            aria-invalid={productProblem ? true : undefined}
            aria-describedby={needsProduct ? ids.productNote : undefined}
            onChange={(event) => onChange({ ...value, projectId: event.target.value })}
          >
            {needsProduct ? (
              value.projectId ? null : (
                <option value="" disabled>
                  {t("financeHistory.areas.productPick")}
                </option>
              )
            ) : (
              <option value="">{t("financeSettings.areas.allProducts")}</option>
            )}
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
            {missingProduct ? <option value={missingProduct.id}>{missingProduct.name}</option> : null}
          </NativeSelect>
          {needsProduct ? (
            productProblem ? (
              <ErrorNote id={ids.productNote} className="text-xs">{t("financeHistory.areas.productRequired")}</ErrorNote>
            ) : (
              <span id={ids.productNote} className="text-xs text-muted-foreground">{t("financeHistory.areas.productHelp")}</span>
            )
          ) : null}
        </div>
      </div>
      {mode === "edit" ? (
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
            <FieldLabel id={ids.room}>{t("financeSettings.areas.form.room")}</FieldLabel>
            <NativeSelect
              id={ids.room}
              value={value.departmentId}
              className="h-9"
              onChange={(event) => onChange({ ...value, departmentId: event.target.value })}
            >
              <option value="">
                {defaultRoomName
                  ? t("financeSettings.areas.form.roomDefault", { name: defaultRoomName })
                  : t("financeSettings.areas.form.roomDefaultOwners")}
              </option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
            <FieldLabel id={ids.target}>{t("financeSettings.areas.form.target")}</FieldLabel>
            <Input
              id={ids.target}
              inputMode="decimal"
              autoComplete="off"
              value={value.targetRatio}
              placeholder={settingsTarget}
              aria-invalid={targetProblem ? true : undefined}
              aria-describedby={targetProblem ? ids.targetError : undefined}
              onChange={(event) => onChange({ ...value, targetRatio: event.target.value })}
            />
            {targetProblem ? (
              <ErrorNote id={ids.targetError} className="text-xs">{t("financeSettings.areas.form.targetInvalid")}</ErrorNote>
            ) : (
              <span className="text-xs text-muted-foreground">{t("financeSettings.areas.form.targetHelp", { value: settingsTarget })}</span>
            )}
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {t("financeSettings.areas.form.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {mode === "add"
            ? pending ? t("financeSettings.areas.form.adding") : t("financeSettings.areas.form.add")
            : pending ? t("financeSettings.areas.form.saving") : t("financeSettings.areas.form.save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Fork (finance, phase 1b): "Alanlar" of Finans › Ayarlar (doc §6.3.1, draft FinansAyarlar). Every area with its
 * channel, product, deciders, return target and status; adding a draft, changing an area (its key never changes),
 * deleting an unused draft and archiving the others, each after a confirmation. Archived areas are listed on request.
 * Owners only: the server refuses everyone else, and the routes work while the module is off.
 */
export function AreasEditor({ companyId, settings }: { companyId: string; settings: BusinessFinanceSettings }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState<AreaFormValue>(EMPTY_FORM);
  const [addTried, setAddTried] = useState(false);
  const [editing, setEditing] = useState<{ areaId: string; value: AreaFormValue; tried: boolean } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, true),
    queryFn: () => businessFinanceApi.areas(companyId, { includeArchived: true }),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
  });
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
  });

  const areas = useMemo(() => sortAreas(areasQuery.data?.areas ?? []), [areasQuery.data]);
  const counts = areaCounts(areas);
  const visible = showArchived ? areas : areas.filter((area) => area.status !== "archived");
  const products = useMemo(() => financeProducts(projectsQuery.data), [projectsQuery.data]);
  const rooms = useMemo(() => areaRoomOptions(departmentsQuery.data), [departmentsQuery.data]);
  const defaultRoom = areaMarketingRoom(departmentsQuery.data, null);
  const settingsTarget = ratioInputText(settings.verdictProfitableMin, fmt.locale);
  const month = businessMonthOfDay(localDay(new Date(), settings.timeZone));
  const monthName = formatMonthName(month, fmt.locale);

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });

  const create = useMutation({
    mutationFn: (value: AreaFormValue) =>
      businessFinanceApi.createArea(companyId, {
        name: cleanBusinessAreaName(value.name),
        channel: value.channel,
        projectId: value.projectId || null,
      }),
    onSuccess: async (area) => {
      setAdding(false);
      setAddForm(EMPTY_FORM);
      setAddTried(false);
      setNotice({ tone: "ok", text: t("financeSettings.areas.added", { name: area.name }) });
      await refresh();
    },
    onError: (error) => setNotice({ tone: "error", text: areaErrorText(error, t), areaId: null }),
  });
  const update = useMutation({
    mutationFn: (input: { area: BusinessArea; value: AreaFormValue }) =>
      businessFinanceApi.updateArea(companyId, input.area.id, areaUpdateBody(input.area, input.value)),
    onSuccess: async (area) => {
      setEditing(null);
      setNotice({ tone: "ok", text: t("financeSettings.areas.saved", { name: area.name }) });
      await refresh();
    },
    onError: (error, input) => setNotice({ tone: "error", text: areaErrorText(error, t), areaId: input.area.id }),
  });
  const archive = useMutation({
    mutationFn: (area: BusinessArea) => businessFinanceApi.archiveArea(companyId, area.id),
    onSuccess: async (area) => {
      setConfirm(null);
      setNotice({ tone: "ok", text: t("financeSettings.areas.archived", { name: area.name }) });
      await refresh();
    },
    onError: (error, area) => {
      setConfirm(null);
      setNotice({ tone: "error", text: areaErrorText(error, t), areaId: area.id });
    },
  });
  const remove = useMutation({
    mutationFn: (area: BusinessArea) => businessFinanceApi.deleteArea(companyId, area.id),
    onSuccess: async (_result, area) => {
      setConfirm(null);
      setNotice({ tone: "ok", text: t("financeSettings.areas.deleted", { name: area.name }) });
      await refresh();
    },
    onError: (error, area) => {
      setConfirm(null);
      setNotice({ tone: "error", text: areaErrorText(error, t), areaId: area.id });
    },
  });

  const submitAdd = () => {
    setAddTried(true);
    if (areaFormProblems(addForm).length > 0) return;
    create.mutate(addForm);
  };
  const submitEdit = (area: BusinessArea) => {
    if (!editing) return;
    setEditing({ ...editing, tried: true });
    if (areaFormProblems(editing.value, area).length > 0) return;
    if (Object.keys(areaUpdateBody(area, editing.value)).length === 0) {
      setEditing(null);
      return;
    }
    update.mutate({ area, value: editing.value });
  };

  const decidersText = (area: BusinessArea) => {
    const names = roomDeciderNames(areaMarketingRoom(departmentsQuery.data, area.departmentId));
    return names.length > 0
      ? t("financeSettings.areas.marketingDeciders", { names: joinNames(names, t("financeSettings.areas.or")) })
      : t("financeSettings.areas.marketingOwners");
  };
  const productText = (area: BusinessArea) =>
    area.projectName ?? (area.projectId ? t("financeSettings.areas.productMissing") : t("financeSettings.areas.allProducts"));
  const planText = (area: BusinessArea) => {
    if (!area.currentPlan) return t("financeSettings.areas.noPlan");
    const amount = fmt.money(area.currentPlan.amountCents);
    return area.currentPlan.carriedOverFrom
      ? t("financeSettings.areas.planCarried", { month: monthName, amount })
      : t("financeSettings.areas.plan", { month: monthName, amount });
  };
  const targetCell = (area: BusinessArea) => {
    const target = areaTarget(area, settings.verdictProfitableMin);
    if (target.kind === "not_measured") {
      return { main: t("financeSettings.areas.target.notMeasured"), sub: t("financeSettings.areas.target.notMeasuredSub") };
    }
    if (target.measure === "total_method") {
      return { main: t("financeSettings.areas.target.total"), sub: t("financeSettings.areas.target.totalSub") };
    }
    return {
      main: t("financeSettings.areas.target.value", { days: settings.verdictDays, ratio: formatRatio(target.ratio, { locale: fmt.locale }) }),
      sub: target.own ? t("financeSettings.areas.target.own") : t("financeSettings.areas.target.campaign"),
    };
  };

  const busy = create.isPending || update.isPending || archive.isPending || remove.isPending;

  return (
    <section aria-labelledby={titleId} data-finance-areas="" className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeSettings.areas.title")}
          </h2>
          <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.areas.intro")}</p>
        </div>
        <span className="text-(length:--text-compact) text-muted-foreground" data-finance-area-count="">
          {t("financeSettings.areas.count", { active: counts.active, drafts: counts.drafts })}
        </span>
      </div>

      {areasQuery.isLoading && !areasQuery.data ? (
        <p role="status" className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
          {t("financeSettings.areas.loading")}
        </p>
      ) : areasQuery.isError && !areasQuery.data ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-4">
          <ErrorNote>{financeErrorText(areasQuery.error, t)}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void areasQuery.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground" data-finance-areas-empty="">
          {t("financeSettings.areas.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full min-w-240 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-5 py-2.5 font-medium">{t("financeSettings.areas.columns.area")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.areas.columns.channel")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.areas.columns.product")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.areas.columns.deciders")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.areas.columns.target")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.areas.columns.status")}</th>
                <th scope="col" className="px-5 py-2.5">
                  <span className="sr-only">{t("financeSettings.areas.columns.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((area) => {
                const target = targetCell(area);
                const isEditing = editing?.areaId === area.id;
                const confirming = confirm?.area.id === area.id ? confirm : null;
                const rowError = notice?.tone === "error" && notice.areaId === area.id ? notice.text : null;
                const missingProduct =
                  area.projectId && !products.some((product) => product.id === area.projectId)
                    ? { id: area.projectId, name: area.projectName ?? t("financeSettings.areas.productMissing") }
                    : null;
                return (
                  <Fragment key={area.id}>
                    <tr className="border-t border-border align-top" data-finance-area={area.key}>
                      <td className="px-5 py-3">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="font-medium text-foreground">{area.name}</span>
                          <span className="text-xs text-muted-foreground">{planText(area)}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3 text-(length:--text-compact) text-foreground">{t(`financeSettings.channels.${area.channel}`)}</td>
                      <td className="px-3 py-3 text-(length:--text-compact) text-foreground">
                        {areaMissesProduct(area) ? (
                          <span className="flex flex-col gap-0.5" data-finance-area-no-product="">
                            <span className="font-medium" style={{ color: financeToneIconColor("warn") }}>
                              {t("financeHistory.areas.noProduct")}
                            </span>
                            <span className="text-xs text-muted-foreground">{t("financeHistory.areas.noProductNote")}</span>
                          </span>
                        ) : (
                          productText(area)
                        )}
                      </td>
                      <td className="px-3 py-3 text-(length:--text-compact) text-foreground">
                        <span className="flex flex-col gap-0.5">
                          <span>{t("financeSettings.areas.budgetDeciders")}</span>
                          <span data-finance-area-deciders="">{decidersText(area)}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex flex-col gap-0.5">
                          <span className="text-(length:--text-compact) font-medium tabular-nums text-foreground">{target.main}</span>
                          <span className="text-xs text-muted-foreground">{target.sub}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <FinancePill tone={STATUS_TONE[area.status]} data-finance-area-status={area.status}>
                          {t(`financeSettings.areaStatus.${area.status}`)}
                        </FinancePill>
                      </td>
                      <td className="px-5 py-3">
                        {area.status !== "archived" ? (
                          <span className="flex flex-wrap justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={t("financeSettings.areas.editLabel", { name: area.name })}
                              aria-expanded={isEditing}
                              disabled={busy}
                              onClick={() => {
                                setConfirm(null);
                                setNotice(null);
                                setEditing(isEditing ? null : { areaId: area.id, value: areaFormValue(area, fmt.locale), tried: false });
                              }}
                            >
                              {t("financeSettings.areas.edit")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="text-destructive"
                              aria-label={t(area.status === "draft" ? "financeSettings.areas.deleteLabel" : "financeSettings.areas.archiveLabel", { name: area.name })}
                              disabled={busy}
                              onClick={() => {
                                setEditing(null);
                                setNotice(null);
                                setConfirm({ kind: area.status === "draft" ? "delete" : "archive", area });
                              }}
                            >
                              {area.status === "draft" ? t("financeSettings.areas.delete") : t("financeSettings.areas.archive")}
                            </Button>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                    {confirming ? (
                      <tr className="bg-muted/40">
                        <td colSpan={7} className="px-5 py-3">
                          <div role="group" aria-label={t(`financeSettings.areas.confirm.${confirming.kind}Title`, { name: area.name })} className="flex flex-wrap items-center justify-between gap-3" data-finance-area-confirm={confirming.kind}>
                            <p className="min-w-0 flex-1 text-sm text-foreground">{t(`financeSettings.areas.confirm.${confirming.kind}`, { name: area.name })}</p>
                            <span className="flex flex-wrap gap-2">
                              <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(null)} disabled={busy}>
                                {t("financeSettings.areas.form.cancel")}
                              </Button>
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={busy}
                                onClick={() => (confirming.kind === "delete" ? remove.mutate(area) : archive.mutate(area))}
                              >
                                {confirming.kind === "delete" ? t("financeSettings.areas.delete") : t("financeSettings.areas.archive")}
                              </Button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                    {isEditing && editing ? (
                      <tr className="bg-muted/40">
                        <td colSpan={7} className="px-5 py-4">
                          <AreaForm
                            mode="edit"
                            value={editing.value}
                            onChange={(value) => setEditing({ ...editing, value })}
                            products={products}
                            rooms={rooms}
                            defaultRoomName={defaultRoom?.name ?? null}
                            settingsTarget={settingsTarget}
                            missingProduct={missingProduct}
                            pending={update.isPending}
                            problems={editing.tried ? areaFormProblems(editing.value, area) : []}
                            onCancel={() => setEditing(null)}
                            onSubmit={() => submitEdit(area)}
                          />
                        </td>
                      </tr>
                    ) : null}
                    {rowError ? (
                      <tr>
                        <td colSpan={7} className="px-5 pb-3">
                          <ErrorNote>{rowError}</ErrorNote>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {adding ? (
        <div className="border-t border-border bg-muted/40 px-5 py-4">
          <AreaForm
            mode="add"
            value={addForm}
            onChange={setAddForm}
            products={products}
            rooms={rooms}
            defaultRoomName={defaultRoom?.name ?? null}
            settingsTarget={settingsTarget}
            missingProduct={null}
            pending={create.isPending}
            problems={addTried ? areaFormProblems(addForm) : []}
            onCancel={() => {
              setAdding(false);
              setAddTried(false);
              setAddForm(EMPTY_FORM);
            }}
            onSubmit={submitAdd}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border px-5 py-3">
        {/* The products and rooms the rows name: a failed read is said, never left as an empty list. */}
        {projectsQuery.isError ? (
          <ErrorNote>{t("financeSettings.areas.productsError", { reason: financeErrorText(projectsQuery.error, t) })}</ErrorNote>
        ) : null}
        {departmentsQuery.isError ? (
          <ErrorNote>{t("financeSettings.areas.roomsError", { reason: financeErrorText(departmentsQuery.error, t) })}</ErrorNote>
        ) : null}
        {notice?.tone === "error" && notice.areaId === null ? <ErrorNote>{notice.text}</ErrorNote> : null}
        <p role="status" className="text-(length:--text-compact) text-foreground" data-finance-area-notice="">
          {notice?.tone === "ok" ? notice.text : ""}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {!adding ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setConfirm(null);
                setNotice(null);
                setAdding(true);
              }}
            >
              <Plus aria-hidden="true" />
              {t("financeSettings.areas.add")}
            </Button>
          ) : null}
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeSettings.areas.addNote")}</span>
          {counts.archived > 0 ? (
            <Button type="button" variant="link" size="sm" className="px-0" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>
              {showArchived
                ? t("financeSettings.areas.hideArchived")
                : t("financeSettings.areas.showArchived", { count: counts.archived })}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
