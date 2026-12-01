/**
 * Fork (finance) AdMob and DigitalOcean (doc/business-finance.md §8.10.3, §8.11.3): the owner's "Dene" reads of the two
 * sources, called by `testBusinessSource` in `source-actions.ts` with the key it resolved (owner as the reader, so the
 * vault records the read). Each answers a `BusinessSourceTestResult` and the card's `scope_proof`; no value of the key,
 * no URL and (DigitalOcean) never another project's amount leaves. Logs carry the source id, the code and a part only.
 */
import {
  BUSINESS_ADMOB_REPORT_TIME_ZONE,
  asOfDay,
  type BusinessSourceTestResult,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { readAdmobTest } from "./providers/admob.js";
import { DIGITALOCEAN_PROOF_KIND, readDigitaloceanTest } from "./providers/digitalocean.js";
import { ProviderShapeError } from "./providers/provider-http.js";
import { BusinessPullError, businessPullFailure, type BusinessPullFetcher } from "./pull-schedule.js";
import { cleanBusinessSourceName, type BusinessDataSourceRow } from "./sources.js";

interface TestReadInput {
  now: Date;
  fetcher?: BusinessPullFetcher;
}

function failureOf(source: BusinessDataSourceRow, error: unknown, label: string): BusinessSourceTestResult {
  if (error instanceof ProviderShapeError) {
    logger.warn({ sourceId: source.id, code: error.failure.code, part: error.seen.part }, `${label} test read had an unexpected answer`);
    return { ok: false, code: error.failure.code, message: error.failure.message, seen: error.seen };
  }
  if (error instanceof BusinessPullError) return { ok: false, code: error.failure.code, message: error.failure.message };
  const failure = businessPullFailure("provider_unavailable");
  logger.warn({ sourceId: source.id, code: failure.code, err: error instanceof Error ? error.name : "unknown" }, `${label} test read hit an unexpected error`);
  return { ok: false, code: failure.code, message: failure.message };
}

/**
 * AdMob "Dene": an access token from the stored refresh token, the account of the app's publisher id, and the app's
 * report of the last 90 Los Angeles days (the app must have rows, else `app_not_found`). Answers the app's name, the
 * account currency and yesterday's (Los Angeles) earnings.
 */
export async function runAdmobTestRead(source: BusinessDataSourceRow, apiKey: string, input: TestReadInput): Promise<BusinessSourceTestResult> {
  try {
    if (!source.providerAppId) throw new BusinessPullError(businessPullFailure("bad_request"));
    const read = await readAdmobTest({
      apiKey,
      appId: source.providerAppId,
      day: asOfDay(input.now, BUSINESS_ADMOB_REPORT_TIME_ZONE),
      fetcher: input.fetcher,
      now: () => input.now,
    });
    return {
      ok: true,
      kind: "admob",
      day: read.day,
      appId: source.providerAppId,
      appName: read.appName ? cleanBusinessSourceName(read.appName) || null : null,
      currency: read.currency,
      earningsCents: read.earningsCents,
      daysWithData: read.daysWithData,
      timeZone: BUSINESS_ADMOB_REPORT_TIME_ZONE,
    };
  } catch (error) {
    return failureOf(source, error, "AdMob");
  }
}

/**
 * DigitalOcean "Dene": the scope probe (a token that can list Droplets is `scope_too_broad`), the invoice list, the
 * latest invoice's and the preview's items. Every chosen project name must be in them (`project_not_found` names the
 * projects seen). Answers the chosen projects' figures and the names seen, never another project's amount.
 */
export async function runDigitaloceanTestRead(source: BusinessDataSourceRow, apiKey: string, input: TestReadInput): Promise<BusinessSourceTestResult> {
  try {
    const names = source.providerProjectNames ?? [];
    if (names.length === 0) throw new BusinessPullError(businessPullFailure("bad_request"));
    const read = await readDigitaloceanTest({ apiKey, projectNames: names, fetcher: input.fetcher, now: () => input.now });
    return { ok: true, kind: "digitalocean", ...read };
  } catch (error) {
    return failureOf(source, error, "DigitalOcean");
  }
}

/**
 * The card's `scope_proof` from a passing AdMob or DigitalOcean "Dene" (a check's normalized result: names, a currency,
 * months and flags only; never a key or an amount), or null for any other result.
 */
export function serverSourceProofOf(result: BusinessSourceTestResult, now: Date): Record<string, unknown> | null {
  if (!result.ok) return null;
  if (result.kind === "admob") return { kind: "admob_app", appName: result.appName, currency: result.currency, checkedAt: now.toISOString() };
  if (result.kind === "digitalocean") {
    return {
      kind: DIGITALOCEAN_PROOF_KIND,
      invoicedMonth: result.invoice?.month ?? null,
      estimateAvailable: result.previewReadable,
      checkedAt: now.toISOString(),
    };
  }
  return null;
}
