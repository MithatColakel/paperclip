/**
 * Fork (finance, phase 1b): the rules of Ayarlar and Kurulum (doc/business-finance.md §6.2.2, §6.3.1, §11.1, §11.4),
 * free of React so each one can be tested. The settings form and the `PUT /settings` body it sends, the area rows'
 * labels and deciders, the `app_company` template preview, the four setup steps and this month's budget of Kurulum.
 * Every calculation stays in `@paperclipai/shared`; amounts and ratios are typed the way the budget screens read them
 * (`parseBudgetAmount`, `parseRatioInput`).
 */
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  businessAreaNeedsProduct,
  businessAreaTemplateItems,
  businessVerdictThresholdsValid,
  cleanBusinessAreaName,
  compareCents,
  compareDecimal,
  formatRateValue,
  isBusinessTimeZone,
  percent,
  ratio as decimalRatio,
  sumCents,
  type BusinessArea,
  type BusinessAreaTemplateItem,
  type BusinessFinanceLocale,
  type BusinessFinanceSettings,
  type BusinessFinanceSettingsUpdate,
  type BusinessIncomeBasis,
  type BusinessSourceView,
  type BusinessVerdictDays,
  type DepartmentsResponse,
  type DepartmentSummary,
  type Project,
} from "@paperclipai/shared";
import { budgetAmountInputText, parseBudgetAmount, parseRatioInput } from "./budget-model";

// ---------------------------------------------------------------------------
// Ayarlar: the settings form
// ---------------------------------------------------------------------------

/** What Ayarlar edits and saves with one "Kaydet" (`PUT /settings`); numbers are kept as typed. */
export interface FinanceSettingsForm {
  timeZone: string;
  incomeBasis: BusinessIncomeBasis;
  includeSalaries: boolean;
  includeFixedCosts: boolean;
  verdictDays: BusinessVerdictDays;
  profitableMin: string;
  borderlineMin: string;
  earlyAgeDays: string;
  /** Whole dollars as typed ("200"); stored in cents. */
  earlySpend: string;
  budgetWarnPercent: string;
  budgetWarnEnabled: boolean;
  overrunCardsEnabled: boolean;
  lateSourceWarningEnabled: boolean;
  /** Fork (finance, phase 2): "Zararda görünen kampanya için durdurma kartı öner" (shown once returns ship). */
  stopCardSuggestionsEnabled: boolean;
  agentReaderIds: string[];
  /** Fork (finance campaign chat, 2026-12-03): "Kampanya sorumlusu"; null = the marketing room's lead. */
  campaignAgentId: string | null;
  deviceKitVersion: string;
  deviceKitSha256: string;
  /**
   * Fork (finance) plan 2026-12-04 Faz 3 (K2, K8): the 1-year target as a percent ("130" = a ratio of 1.3000, 100–1000)
   * and the keep and stop probabilities in whole percents, as typed.
   */
  forecastTargetPercent: string;
  forecastKeepPercent: string;
  forecastStopPercent: string;
}

export type FinanceSettingsField =
  | "timeZone"
  | "profitableMin"
  | "borderlineMin"
  | "earlyAgeDays"
  | "earlySpend"
  | "budgetWarnPercent"
  | "deviceKitVersion"
  | "deviceKitSha256"
  | "forecastTargetPercent"
  | "forecastKeepPercent"
  | "forecastStopPercent";
/**
 * `ratio`: not a ratio above 0; `order`: the borderline minimum is not below the profitable one (422 `thresholds_invalid`).
 * Fork (finance) plan 2026-12-04 Faz 3: `forecastTarget` (not 100–1000 %), `forecastKeep` (not 2–99), `forecastStop`
 * (not 1–98) and `forecastOrder` (stop not below keep), the checks of 422 `forecast_thresholds_invalid`.
 */
export type FinanceSettingsProblem =
  | "timeZone"
  | "ratio"
  | "order"
  | "days"
  | "amount"
  | "percent"
  | "kitVersion"
  | "kitSha"
  | "forecastTarget"
  | "forecastKeep"
  | "forecastStop"
  | "forecastOrder";
export type FinanceSettingsProblems = Partial<Record<FinanceSettingsField, FinanceSettingsProblem>>;

/** Fork (finance) plan 2026-12-04 Faz 3: a stored 1-year target ratio as the percent field shows it ("1.3250" → "132,5"). */
export function forecastTargetInputText(ratio: string, locale: BusinessFinanceLocale): string {
  const value = percent(ratio, "1", 2);
  if (value === null) return "";
  const plain = value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
  return locale === "tr" ? plain.replace(".", ",") : plain;
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the 1-year target as typed in percent ("130", "132,5") → the ratio the server
 * stores ("1.3000", "1.3250"); 100–1000 % with at most two decimals, as `forecast_thresholds_invalid` allows.
 */
export function parseForecastTargetPercent(text: string): { ok: true; ratio: string } | { ok: false } {
  const raw = text.replace(/[\s%]/g, "").replace(",", ".");
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(raw)) return { ok: false };
  if (compareDecimal(raw, "100") < 0 || compareDecimal(raw, "1000") > 0) return { ok: false };
  const value = decimalRatio(raw, "100", 4);
  return value === null ? { ok: false } : { ok: true, ratio: value };
}

/** A 4-decimal ratio as the person types it: "1.0000" → tr "1,00", en "1.00"; "1.2500" → "1,25". */
export function ratioInputText(ratio: string, locale: BusinessFinanceLocale): string {
  return formatRateValue(ratio, { locale, maxDecimals: 4 });
}

/** The form a settings view opens with. */
export function financeSettingsForm(settings: BusinessFinanceSettings, locale: BusinessFinanceLocale): FinanceSettingsForm {
  return {
    timeZone: settings.timeZone,
    incomeBasis: settings.incomeBasis,
    includeSalaries: settings.includeSalaries,
    includeFixedCosts: settings.includeFixedCosts,
    verdictDays: settings.verdictDays,
    profitableMin: ratioInputText(settings.verdictProfitableMin, locale),
    borderlineMin: ratioInputText(settings.verdictBorderlineMin, locale),
    earlyAgeDays: String(settings.earlyAgeDays),
    earlySpend: budgetAmountInputText(settings.earlySpendMinCents, locale),
    budgetWarnPercent: String(settings.budgetWarnPercent),
    budgetWarnEnabled: settings.budgetWarnEnabled,
    overrunCardsEnabled: settings.overrunCardsEnabled,
    lateSourceWarningEnabled: settings.lateSourceWarningEnabled,
    stopCardSuggestionsEnabled: settings.stopCardSuggestionsEnabled,
    agentReaderIds: [...settings.agentReaderIds],
    campaignAgentId: settings.campaignAgentId ?? null,
    deviceKitVersion: settings.deviceKitVersion ?? "",
    deviceKitSha256: settings.deviceKitSha256 ?? "",
    ...forecastFormFields(settings, locale),
  };
}

/** The forecast settings of a row (the defaults for a server that does not send them yet). */
function savedForecast(settings: BusinessFinanceSettings): { targetRatio: string; keepPercent: number; stopPercent: number } {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    targetRatio: settings.forecastTargetRatio ?? defaults.forecastTargetRatio,
    keepPercent: settings.forecastKeepPercent ?? defaults.forecastKeepPercent,
    stopPercent: settings.forecastStopPercent ?? defaults.forecastStopPercent,
  };
}

function forecastFormFields(
  settings: BusinessFinanceSettings,
  locale: BusinessFinanceLocale,
): Pick<FinanceSettingsForm, "forecastTargetPercent" | "forecastKeepPercent" | "forecastStopPercent"> {
  const saved = savedForecast(settings);
  return {
    forecastTargetPercent: forecastTargetInputText(saved.targetRatio, locale),
    forecastKeepPercent: String(saved.keepPercent),
    forecastStopPercent: String(saved.stopPercent),
  };
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the forecast values the form holds, read the way they are sent; null where the
 * typed text is not valid (the rule's line then keeps the saved value).
 */
export function formForecastRule(form: FinanceSettingsForm): { targetRatio: string | null; keepPercent: number | null; stopPercent: number | null } {
  const target = parseForecastTargetPercent(form.forecastTargetPercent);
  return {
    targetRatio: target.ok ? target.ratio : null,
    keepPercent: wholeNumber(form.forecastKeepPercent, 2, 99),
    stopPercent: wholeNumber(form.forecastStopPercent, 1, 98),
  };
}

/** True when the form says something other than the saved settings ("Kaydedilmemiş değişiklik var"). */
export function financeSettingsDirty(settings: BusinessFinanceSettings, form: FinanceSettingsForm, locale: BusinessFinanceLocale): boolean {
  return JSON.stringify(financeSettingsForm(settings, locale)) !== JSON.stringify(form);
}

function wholeNumber(text: string, min: number, max: number): number | null {
  const raw = text.trim();
  if (!/^\d{1,4}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

/**
 * The verdict thresholds the form holds, read the way they are sent; null where the typed text is not valid (the
 * rule's explanation then keeps the saved value).
 */
export function formVerdictRule(form: FinanceSettingsForm, locale: BusinessFinanceLocale): {
  verdictDays: BusinessVerdictDays;
  profitableMin: string | null;
  borderlineMin: string | null;
  earlyAgeDays: number | null;
  earlySpendCents: string | null;
} {
  const profitable = parseRatioInput(form.profitableMin);
  const borderline = parseRatioInput(form.borderlineMin);
  const spend = parseBudgetAmount(form.earlySpend, locale);
  return {
    verdictDays: form.verdictDays,
    profitableMin: profitable.ok ? profitable.ratio : null,
    borderlineMin: borderline.ok ? borderline.ratio : null,
    earlyAgeDays: wholeNumber(form.earlyAgeDays, 1, 365),
    earlySpendCents: spend.ok ? spend.cents : null,
  };
}

/**
 * The `PUT /settings` body of the form: only the fields that changed (the server writes one activity row naming the
 * changed fields), and the problems that keep it from being sent. Values are checked as the server checks them: an
 * Intl time zone, ratios above 0 with the borderline minimum below the profitable one, 1–365 days, 1–100 percent, a
 * kit version of 1–40 characters and a 64-character hex SHA-256 (an empty field clears the pin: `null`).
 */
export function financeSettingsUpdate(
  settings: BusinessFinanceSettings,
  form: FinanceSettingsForm,
  locale: BusinessFinanceLocale,
): { body: BusinessFinanceSettingsUpdate; problems: FinanceSettingsProblems } {
  const body: BusinessFinanceSettingsUpdate = {};
  const problems: FinanceSettingsProblems = {};

  const timeZone = form.timeZone.trim();
  if (timeZone !== settings.timeZone) {
    if (isBusinessTimeZone(timeZone)) body.timeZone = timeZone;
    else problems.timeZone = "timeZone";
  }
  if (form.incomeBasis !== settings.incomeBasis) body.incomeBasis = form.incomeBasis;
  if (form.includeSalaries !== settings.includeSalaries) body.includeSalaries = form.includeSalaries;
  if (form.includeFixedCosts !== settings.includeFixedCosts) body.includeFixedCosts = form.includeFixedCosts;
  if (form.verdictDays !== settings.verdictDays) body.verdictDays = form.verdictDays;

  const profitable = parseRatioInput(form.profitableMin);
  const borderline = parseRatioInput(form.borderlineMin);
  if (!profitable.ok) problems.profitableMin = "ratio";
  if (!borderline.ok) problems.borderlineMin = "ratio";
  if (profitable.ok && borderline.ok) {
    if (!businessVerdictThresholdsValid(borderline.ratio, profitable.ratio)) problems.borderlineMin = "order";
    if (compareDecimal(profitable.ratio, settings.verdictProfitableMin) !== 0) body.verdictProfitableMin = profitable.ratio;
    if (compareDecimal(borderline.ratio, settings.verdictBorderlineMin) !== 0) body.verdictBorderlineMin = borderline.ratio;
  }

  const earlyAge = wholeNumber(form.earlyAgeDays, 1, 365);
  if (earlyAge === null) problems.earlyAgeDays = "days";
  else if (earlyAge !== settings.earlyAgeDays) body.earlyAgeDays = earlyAge;

  const spend = parseBudgetAmount(form.earlySpend, locale);
  if (!spend.ok) problems.earlySpend = "amount";
  else if (compareCents(spend.cents, settings.earlySpendMinCents) !== 0) body.earlySpendMinCents = spend.cents;

  const warn = wholeNumber(form.budgetWarnPercent, 1, 100);
  if (warn === null) problems.budgetWarnPercent = "percent";
  else if (warn !== settings.budgetWarnPercent) body.budgetWarnPercent = warn;

  if (form.budgetWarnEnabled !== settings.budgetWarnEnabled) body.budgetWarnEnabled = form.budgetWarnEnabled;
  if (form.overrunCardsEnabled !== settings.overrunCardsEnabled) body.overrunCardsEnabled = form.overrunCardsEnabled;
  if (form.lateSourceWarningEnabled !== settings.lateSourceWarningEnabled) {
    body.lateSourceWarningEnabled = form.lateSourceWarningEnabled;
  }
  if (form.stopCardSuggestionsEnabled !== settings.stopCardSuggestionsEnabled) {
    body.stopCardSuggestionsEnabled = form.stopCardSuggestionsEnabled;
  }

  // Fork (finance) plan 2026-12-04 Faz 3: the 1-year target (100–1000 %, sent as a ratio) and the keep and stop
  // probabilities (stop below keep), checked on the form's values as the server checks the merged ones.
  const forecast = formForecastRule(form);
  const savedRule = savedForecast(settings);
  if (forecast.targetRatio === null) problems.forecastTargetPercent = "forecastTarget";
  else if (compareDecimal(forecast.targetRatio, savedRule.targetRatio) !== 0) body.forecastTargetRatio = forecast.targetRatio;
  if (forecast.keepPercent === null) problems.forecastKeepPercent = "forecastKeep";
  if (forecast.stopPercent === null) problems.forecastStopPercent = "forecastStop";
  if (forecast.keepPercent !== null && forecast.stopPercent !== null) {
    if (forecast.stopPercent >= forecast.keepPercent) problems.forecastStopPercent = "forecastOrder";
    if (forecast.keepPercent !== savedRule.keepPercent) body.forecastKeepPercent = forecast.keepPercent;
    if (forecast.stopPercent !== savedRule.stopPercent) body.forecastStopPercent = forecast.stopPercent;
  }

  const readers = [...new Set(form.agentReaderIds.map((id) => id.toLowerCase()))];
  const saved = new Set(settings.agentReaderIds.map((id) => id.toLowerCase()));
  if (readers.length !== saved.size || readers.some((id) => !saved.has(id))) body.agentReaderIds = readers;
  const campaignAgent = form.campaignAgentId ? form.campaignAgentId.toLowerCase() : null;
  if (campaignAgent !== (settings.campaignAgentId ? settings.campaignAgentId.toLowerCase() : null)) body.campaignAgentId = campaignAgent;

  const kitVersion = form.deviceKitVersion.trim();
  if (kitVersion.length > 40) problems.deviceKitVersion = "kitVersion";
  else if ((kitVersion || null) !== settings.deviceKitVersion) body.deviceKitVersion = kitVersion || null;

  const kitSha = form.deviceKitSha256.trim().toLowerCase();
  if (kitSha && !/^[0-9a-f]{64}$/.test(kitSha)) problems.deviceKitSha256 = "kitSha";
  else if ((kitSha || null) !== settings.deviceKitSha256) body.deviceKitSha256 = kitSha || null;

  return { body, problems };
}

/** The verdict rule's fields of `PUT /settings` (§4.5). */
const VERDICT_RULE_FIELDS = ["verdictDays", "verdictProfitableMin", "verdictBorderlineMin", "earlyAgeDays", "earlySpendMinCents"] as const;

/**
 * Fork (finance, phase 2): the form changes the verdict rule. Ayarlar's verdict counts (`GET /returns`) follow the saved
 * rule, so the counts line says they are counted again once the change is saved.
 */
export function financeVerdictRuleChanged(body: BusinessFinanceSettingsUpdate): boolean {
  return VERDICT_RULE_FIELDS.some((field) => body[field] !== undefined);
}

// ---------------------------------------------------------------------------
// Areas
// ---------------------------------------------------------------------------

/**
 * The room that makes an area's in-budget marketing decisions: its own room, else the room that decides `marketing`
 * (doc §2.3.2). Null when neither exists (the owners decide then).
 */
export function areaMarketingRoom(
  departments: Pick<DepartmentsResponse, "departments" | "categoryRoutes"> | null | undefined,
  departmentId: string | null,
): DepartmentSummary | null {
  if (!departments) return null;
  const live = departments.departments.filter((room) => !room.archivedAt);
  const id = departmentId ?? departments.categoryRoutes.marketing ?? null;
  return id ? live.find((room) => room.id === id) ?? null : null;
}

/** The names of a room's deciders, once each; empty when it has none (its decisions then go to the owners). */
export function roomDeciderNames(room: Pick<DepartmentSummary, "members"> | null): string[] {
  if (!room) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const member of room.members) {
    if (member.role !== "decider" || seen.has(member.userId)) continue;
    seen.add(member.userId);
    const name = member.name?.trim();
    if (name) names.push(name);
  }
  return names;
}

/** The rooms an area can name for its marketing decisions (live rooms, in their own order). */
export function areaRoomOptions(departments: Pick<DepartmentsResponse, "departments"> | null | undefined): Array<{ id: string; name: string }> {
  return (departments?.departments ?? [])
    .filter((room) => !room.archivedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "tr"))
    .map((room) => ({ id: room.id, name: room.name }));
}

/** Products an area or a template can name: the company's projects that are not archived, not private and not personal. */
export function financeProducts(projects: readonly Project[] | null | undefined): Array<{ id: string; name: string }> {
  return (projects ?? [])
    .filter((project) => !project.archivedAt && (project.visibility ?? "open") === "open" && !project.personalOwnerUserId)
    .map((project) => ({ id: project.id, name: project.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id));
}

export type AreaTargetView =
  | { kind: "ratio"; ratio: string; own: boolean; measure: "campaign" | "total_method" }
  | { kind: "not_measured" };

/** "Getiri hedefi" of an area: its own target or the settings value; creative work is not measured on its own. */
export function areaTarget(area: Pick<BusinessArea, "returnMeasure" | "returnTargetRatio">, profitableMin: string): AreaTargetView {
  if (area.returnMeasure === "not_measured") return { kind: "not_measured" };
  return {
    kind: "ratio",
    ratio: area.returnTargetRatio ?? profitableMin,
    own: area.returnTargetRatio !== null,
    measure: area.returnMeasure,
  };
}

/** Live areas first in their order, then archived ones (shown only on request). */
export function sortAreas(areas: readonly BusinessArea[]): BusinessArea[] {
  return [...areas].sort((a, b) => {
    const archived = Number(a.status === "archived") - Number(b.status === "archived");
    return archived || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id);
  });
}

/** "4 alan · 1 taslak": live areas that are not drafts, and drafts. */
export function areaCounts(areas: readonly Pick<BusinessArea, "status">[]): { active: number; drafts: number; archived: number } {
  return {
    active: areas.filter((area) => area.status === "active").length,
    drafts: areas.filter((area) => area.status === "draft").length,
    archived: areas.filter((area) => area.status === "archived").length,
  };
}

export interface AreaFormValue {
  name: string;
  channel: BusinessArea["channel"];
  /** "" = shared by every product. */
  projectId: string;
  /** "" = the room that decides marketing. */
  departmentId: string;
  /** "" = the settings target. */
  targetRatio: string;
}

export type AreaFormProblem =
  | { field: "name"; reason: "empty" }
  | { field: "targetRatio"; reason: "invalid" }
  | { field: "projectId"; reason: "required" };

/**
 * Fork (finance, polish after phase 1b): ad spend joins an area by its exact channel and product (decision B, §6.6.6),
 * so an ad channel's area with no product ("Bütün ürünler") never receives a source's spend. The area form offers no
 * "Bütün ürünler" for these channels and asks for a product. Since the phase-2 integration the rule is the server's own
 * (`businessAreaNeedsProduct`, 422 `area_product_required`): the source-backed ad channels; "Diğer" keeps the shared
 * choice, because its spend is typed by hand into the area a person picks.
 */
export function areaNeedsProduct(channel: BusinessArea["channel"]): boolean {
  return businessAreaNeedsProduct(channel);
}

/** An area saved before that rule: an ad channel with no product (its row says so and points to "Düzenle"). */
export function areaMissesProduct(area: Pick<BusinessArea, "channel" | "projectId">): boolean {
  return areaNeedsProduct(area.channel) && area.projectId === null;
}

/**
 * The area form's problems before a request: a name that cleans to nothing (the server would refuse it), a bad ratio,
 * and an ad channel without a product. An area saved before the product rule (`original`) keeps its missing product
 * while neither its channel nor its product changes, so its other fields stay editable.
 */
export function areaFormProblems(value: AreaFormValue, original?: Pick<BusinessArea, "channel" | "projectId"> | null): AreaFormProblem[] {
  const problems: AreaFormProblem[] = [];
  if (!cleanBusinessAreaName(value.name)) problems.push({ field: "name", reason: "empty" });
  if (value.targetRatio.trim() && !parseRatioInput(value.targetRatio).ok) problems.push({ field: "targetRatio", reason: "invalid" });
  const keepsLegacyPair = Boolean(original) && original!.channel === value.channel && original!.projectId === null;
  if (areaNeedsProduct(value.channel) && !value.projectId && !keepsLegacyPair) problems.push({ field: "projectId", reason: "required" });
  return problems;
}

/** The form an area opens with in "Düzenle". */
export function areaFormValue(area: BusinessArea, locale: BusinessFinanceLocale): AreaFormValue {
  return {
    name: area.name,
    channel: area.channel,
    projectId: area.projectId ?? "",
    departmentId: area.departmentId ?? "",
    targetRatio: area.returnTargetRatio ? ratioInputText(area.returnTargetRatio, locale) : "",
  };
}

/** The `PATCH /areas/:id` body: the fields the form changed (the key never changes); empty when nothing did. */
export function areaUpdateBody(area: BusinessArea, value: AreaFormValue): {
  name?: string;
  channel?: BusinessArea["channel"];
  projectId?: string | null;
  departmentId?: string | null;
  returnTargetRatio?: string | null;
} {
  const body: ReturnType<typeof areaUpdateBody> = {};
  const name = cleanBusinessAreaName(value.name);
  if (name && name !== area.name) body.name = name;
  if (value.channel !== area.channel) body.channel = value.channel;
  const projectId = value.projectId || null;
  if (projectId !== area.projectId) body.projectId = projectId;
  const departmentId = value.departmentId || null;
  if (departmentId !== area.departmentId) body.departmentId = departmentId;
  const parsed = value.targetRatio.trim() ? parseRatioInput(value.targetRatio) : null;
  const ratio = parsed && parsed.ok ? parsed.ratio : null;
  if (parsed === null || parsed.ok) {
    const same = ratio === null || area.returnTargetRatio === null ? ratio === area.returnTargetRatio : compareDecimal(ratio, area.returnTargetRatio) === 0;
    if (!same) body.returnTargetRatio = ratio;
  }
  return body;
}

// ---------------------------------------------------------------------------
// Kurulum
// ---------------------------------------------------------------------------

export const FINANCE_SETUP_STEPS = ["areas", "sources", "budget", "target"] as const;
export type FinanceSetupStep = (typeof FINANCE_SETUP_STEPS)[number];

/**
 * Which of the four steps are done (`GET /settings` `setup`, §6.2.2): an area that is not archived; no pull or device
 * connection that was started and does not work yet; an approved budget in effect this month; the return target saved.
 * Fork (finance, owner request 2026-11-30): connecting a source is optional, so a company with no source, or with a
 * source it never connected, is not held up here (before, the step waited for at least one source, all connected).
 */
export function financeSetupDone(setup: BusinessFinanceSettings["setup"]): Record<FinanceSetupStep, boolean> {
  return {
    areas: setup.areas,
    sources: setup.sourcesWaiting === 0,
    budget: setup.budget,
    target: setup.target,
  };
}

/** The sources step reads "İsteğe bağlı" instead of "Tamam" while it is done with nothing connected. */
export function financeSetupSourcesOptional(setup: BusinessFinanceSettings["setup"]): boolean {
  return setup.sourcesWaiting === 0 && setup.sourcesConnected === 0;
}

/** "2 / 4 adım tamam" and the next step ("Sıradaki: 3. adım · …"), null when all four are done. */
export function financeSetupProgress(setup: BusinessFinanceSettings["setup"]): { done: number; total: number; next: FinanceSetupStep | null } {
  const done = financeSetupDone(setup);
  return {
    done: FINANCE_SETUP_STEPS.filter((step) => done[step]).length,
    total: FINANCE_SETUP_STEPS.length,
    next: FINANCE_SETUP_STEPS.find((step) => !done[step]) ?? null,
  };
}

/**
 * The `app_company` template's areas for the company's products (`businessAreaTemplateItems`, the server's own rule
 * and order), each marked when the server would skip it: an area of any status holds its key, or a live area of the
 * same channel and product exists. A preview only: `POST /areas/apply-template` decides and answers what it created.
 */
export function areaTemplatePreview(
  projects: readonly Project[] | null | undefined,
  areas: readonly Pick<BusinessArea, "key" | "channel" | "projectId" | "status">[],
): Array<BusinessAreaTemplateItem & { exists: boolean }> {
  const keys = new Set(areas.map((area) => area.key));
  const pairs = new Set(areas.filter((area) => area.status !== "archived").map((area) => `${area.channel}|${area.projectId ?? ""}`));
  return businessAreaTemplateItems("app_company", financeProducts(projects)).map((item) => ({
    ...item,
    exists: keys.has(item.key) || pairs.has(`${item.channel}|${item.projectId ?? ""}`),
  }));
}

/** The text an area's budget field opens with: its plan in effect this month, else empty. */
export function setupBudgetText(area: Pick<BusinessArea, "currentPlan">, locale: BusinessFinanceLocale): string {
  return area.currentPlan ? budgetAmountInputText(area.currentPlan.amountCents, locale) : "";
}

/**
 * Kurulum's "Bu ayın bütçesini gir": the amount typed for each live area (empty: left as it is), the areas whose
 * amount differs from the plan in effect (each saved with `PUT /budgets/areas/:id/months/:month`, an owner's direct
 * approval, §11.4 #28–29), the fields that are not an amount, and the total of what is typed.
 */
export function setupBudgetPlan(
  areas: readonly Pick<BusinessArea, "id" | "status" | "currentPlan">[],
  texts: Readonly<Record<string, string>>,
  locale: BusinessFinanceLocale,
): { changes: Array<{ areaId: string; amountCents: string }>; problems: string[]; totalCents: string } {
  const changes: Array<{ areaId: string; amountCents: string }> = [];
  const problems: string[] = [];
  const typed: string[] = [];
  for (const area of areas) {
    if (area.status === "archived") continue;
    const text = texts[area.id] ?? setupBudgetText(area, locale);
    if (!text.trim()) continue;
    const parsed = parseBudgetAmount(text, locale);
    if (!parsed.ok) {
      problems.push(area.id);
      continue;
    }
    typed.push(parsed.cents);
    if (!area.currentPlan || compareCents(parsed.cents, area.currentPlan.amountCents) !== 0) {
      changes.push({ areaId: area.id, amountCents: parsed.cents });
    }
  }
  return { changes, problems, totalCents: sumCents(typed) };
}

/** Sources Kurulum lists under "Kaynakları bağla": the connections first (Adapty, Apple Ads), then the ready ones. */
export function setupSources(sources: readonly BusinessSourceView[]): { connections: BusinessSourceView[]; ready: BusinessSourceView[] } {
  const connections = sources.filter((source) => source.mode === "server_pull" || source.mode === "device_push");
  const ready = sources.filter((source) => source.mode === "manual" || source.mode === "internal");
  return { connections, ready };
}

/** The defaults Kurulum's return target suggests ("Önerilen: 60 gün · 1,00 $"). */
export const FINANCE_TARGET_SUGGESTION = {
  verdictDays: BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictDays,
  profitableMin: BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictProfitableMin,
} as const;
