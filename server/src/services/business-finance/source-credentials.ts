/**
 * Fork (finance): the company secret behind a server-pull source (doc/business-finance.md §7.3).
 *
 * - The read: the scheduled pull and "Dene" resolve the source's designated company secret once, through its
 *   system binding, and get either the value or a source error code (`resolveBusinessSourceKey`).
 * - The write side of key entry: the vault picker (`listBusinessSecretOptions`), saving a key (create, rotate or
 *   select, then the binding: `saveBusinessSourceKey`) and letting it go on disconnect (`releaseBusinessSourceKey`).
 *   The write functions run inside the caller's transaction, which the caller opens inside
 *   `withAccountHomeSecretMutationLock` (the file lock before any row lock, the documented order); the caller writes
 *   the source row, the pull-queue notice and the activity row (`source-actions.ts`).
 *
 * The value is returned to the caller only, kept in a local variable for one claim, and never logged,
 * stored, put in an error message or an activity row (H3). The vault records every read in
 * `secret_access_events` under the consumer `business-finance-source:<sourceId>`. Secret rows never leave this
 * file except as `BusinessSecretOption` (no value, no version material, no provider metadata).
 *
 * This file is imported by the pull worker (and through it by the idle-sleep check), so it stays light: no route or
 * access helpers (errors are built here with the shared codes).
 *
 * Fork (finance) AppsFlyer (2026-11-30, doc §8.9): one narrow exception to "one key per source" (plan §8.9 rule 4). An
 * AppsFlyer admin creates one API token for Finance, so the AppsFlyer sources of one company (one per app) may use the
 * same secret: a binding of another live AppsFlyer source of the same company is not foreign to an AppsFlyer source
 * (`appsflyerSiblingTargets`). Every other sharing stays refused as before: an agent, another consumer, or a source of
 * another service. Such a shared secret Finance created is not archived while a sibling still uses it. Fork (finance)
 * AdMob (2026-12-01, doc §8.10): the same exception for AdMob sources (one Google sign-in for the AdMob account, so the
 * second app's source picks the first one's vault entry); an AdMob and an AppsFlyer source never share.
 */
import { randomBytes } from "node:crypto";
import { and, eq, isNull, ne } from "drizzle-orm";
import { businessDataSources, type Db, type companySecrets } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_ERROR_CODES,
  type BusinessDay,
  type BusinessFinanceErrorCode,
  type BusinessSecretOption,
  type BusinessSecretOrigin,
  type BusinessSourceConnectBody,
  type BusinessSourceErrorCode,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { getConfiguredSecretProvider } from "../../secrets/configured-provider.js";
import { secretService } from "../secrets.js";
import type { BusinessDataSourceRow } from "./sources.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The config path of the source's binding (not `env.` or `access.`: those mean agent delivery). */
export const BUSINESS_SOURCE_SECRET_CONFIG_PATH = "business_finance.api_key";

/** The binding target that designates a secret for one source (`system` exists; no new target type). */
export function businessSourceSecretTarget(sourceId: string): { targetType: "system"; targetId: string } {
  return { targetType: "system", targetId: `business-finance-source:${sourceId}` };
}

/** Who reads: the scheduled pull (system) or the owner pressing "Dene" (user). */
export type BusinessSourceKeyReader = { actorType: "system" } | { actorType: "user"; userId: string };

/**
 * The binding and audit context of a read. Both the binding check and the access event use it, so a read
 * succeeds only while the owner's connect action keeps this exact source bound.
 */
export function businessSourceSecretReadContext(sourceId: string, reader: BusinessSourceKeyReader = { actorType: "system" }) {
  return {
    consumerType: "system" as const,
    consumerId: businessSourceSecretTarget(sourceId).targetId,
    configPath: BUSINESS_SOURCE_SECRET_CONFIG_PATH,
    actorType: reader.actorType,
    actorId: reader.actorType === "user" ? reader.userId : null,
  };
}

/** Codes a key read can end with; the first four are permanent (§8.5), `key_read_failed` is retried. */
export type BusinessSourceKeyErrorCode = Extract<
  BusinessSourceErrorCode,
  "secret_missing" | "secret_inactive" | "binding_missing" | "secret_shared" | "key_read_failed"
>;

export type BusinessSourceKeyResult =
  | { ok: true; value: string }
  | { ok: false; code: BusinessSourceKeyErrorCode };

/**
 * What the vault's binding rows say about a source's designated secret, without its value (§7.3): `secret_shared` when
 * anything but this source is bound to it (the pull and "Dene" refuse such a key before every read; plan §8.9 rules 3
 * and 4), `binding_missing` when this source's own binding (`system` / `business-finance-source:<id>` at
 * `business_finance.api_key`) is gone, else null. Activation checks both (phase 1a review decision 7).
 */
export function businessSourceBindingProblem(
  bindings: ReadonlyArray<{ targetType: string; targetId: string; configPath: string }>,
  sourceId: string,
  siblings: ReadonlySet<string> = new Set(),
): "secret_shared" | "binding_missing" | null {
  const own = businessSourceSecretTarget(sourceId);
  const ownTarget = (binding: { targetType: string; targetId: string }) =>
    binding.targetType === own.targetType && binding.targetId === own.targetId;
  if (bindings.some((binding) => !ownTarget(binding) && !isSiblingBinding(binding, siblings))) return "secret_shared";
  const bound = bindings.some((binding) => ownTarget(binding) && binding.configPath === BUSINESS_SOURCE_SECRET_CONFIG_PATH);
  return bound ? null : "binding_missing";
}

/**
 * Services whose sources of one company may share one Finance secret (one per app, one credential for the account):
 * AppsFlyer (one API token, doc §8.9) and, since 2026-12-01, AdMob (one Google sign-in for the AdMob account, doc §8.10:
 * the second app's source picks the same vault entry). Only sources of the same service share; nothing else does.
 */
export const BUSINESS_SHARED_TOKEN_SERVICES: ReadonlySet<string> = new Set(["appsflyer", "admob"]);

/**
 * Fork (finance) AppsFlyer and AdMob (doc §8.9, §8.10): the binding target ids (`business-finance-source:<id>`) of the
 * company's other live sources of the same shared-token service (`BUSINESS_SHARED_TOKEN_SERVICES`), when `source` is one;
 * empty for every other source. Their bindings may share this source's secret (one Finance credential serves every app);
 * nothing else may: never another service, another company or an agent.
 */
export async function appsflyerSiblingTargets(
  executor: Db | DbTransaction,
  source: { id: string; companyId: string; service?: string | null },
): Promise<ReadonlySet<string>> {
  if (!source.service || !BUSINESS_SHARED_TOKEN_SERVICES.has(source.service)) return new Set();
  const rows = await executor
    .select({ id: businessDataSources.id })
    .from(businessDataSources)
    .where(and(
      eq(businessDataSources.companyId, source.companyId),
      eq(businessDataSources.service, source.service),
      ne(businessDataSources.id, source.id),
      isNull(businessDataSources.archivedAt),
    ));
  return new Set(rows.map((row) => businessSourceSecretTarget(row.id).targetId));
}
/** The sibling rule under its general name (AppsFlyer and AdMob). */
export const sharedTokenSiblingTargets = appsflyerSiblingTargets;

/** A sibling AppsFlyer source's own designating binding (system target, Finance's config path). */
function isSiblingBinding(binding: { targetType: string; targetId: string; configPath?: string }, siblings: ReadonlySet<string>): boolean {
  return binding.targetType === "system" && siblings.has(binding.targetId)
    && (binding.configPath === undefined || binding.configPath === BUSINESS_SOURCE_SECRET_CONFIG_PATH);
}

/** `businessSourceBindingProblem` of the source's designated secret, from its binding rows (no value is read). */
export async function designatedSecretBindingProblem(
  executor: Db | DbTransaction,
  input: { companyId: string; sourceId: string; secretId: string; service?: string | null },
): Promise<"secret_shared" | "binding_missing" | null> {
  const siblings = await appsflyerSiblingTargets(executor, { id: input.sourceId, companyId: input.companyId, service: input.service });
  return businessSourceBindingProblem(await secretService(executor).listBindings(input.companyId, input.secretId), input.sourceId, siblings);
}

function resolutionCode(error: unknown): BusinessSourceKeyErrorCode {
  if (!(error instanceof HttpError)) return "key_read_failed";
  const details = error.details as { code?: unknown } | null | undefined;
  const code = typeof details?.code === "string" ? details.code : null;
  if (code === "binding_missing") return "binding_missing";
  if (code === "secret_inactive") return "secret_inactive";
  // A missing row, a deleted secret and another company's secret all mean "no usable key here".
  if (code === "secret_deleted" || (code === null && (error.status === 404 || error.status === 422))) return "secret_missing";
  return "key_read_failed";
}

/**
 * Resolve the source's key once (§7.3 step 4, §8.3 `pullOne`). Refuses, with a permanent code:
 * no designated secret (`secret_missing`), a secret bound anywhere else (`secret_shared`, checked before
 * every read: a key that an agent or another consumer can use is never sent out), a missing binding
 * (`binding_missing`) and an inactive secret (`secret_inactive`). Any other resolution error is
 * `key_read_failed` and is retried with backoff. Database errors while listing bindings propagate (the
 * pull treats them as infrastructure and the coordinator retries).
 */
export async function resolveBusinessSourceKey(
  db: Db | DbTransaction,
  source: { id: string; companyId: string; secretId: string | null; service?: string | null },
  reader: BusinessSourceKeyReader = { actorType: "system" },
): Promise<BusinessSourceKeyResult> {
  if (!source.secretId) return { ok: false, code: "secret_missing" };
  const secrets = secretService(db);
  // A missing own binding is left to the resolution below (an inactive key reads `secret_inactive` first). AppsFlyer: a
  // sibling AppsFlyer source's binding is not foreign (one Finance token for both apps, doc §8.9).
  const siblings = await appsflyerSiblingTargets(db, source);
  if (businessSourceBindingProblem(await secrets.listBindings(source.companyId, source.secretId), source.id, siblings) === "secret_shared") {
    return { ok: false, code: "secret_shared" };
  }
  const context = businessSourceSecretReadContext(source.id, reader);
  try {
    const value = await secrets.resolveSecretValue(source.companyId, source.secretId, "latest", {
      bindingContext: context,
      accessContext: context,
    });
    if (typeof value !== "string" || value.trim() === "") return { ok: false, code: "secret_missing" };
    return { ok: true, value: value.trim() };
  } catch (error) {
    return { ok: false, code: resolutionCode(error) };
  }
}

/**
 * The tested-version rule (§7.3 steps 4–5): a passing "Dene" counts for "Geçmişi doldur" only while the source's
 * designated secret is still at the vault version that test read (`last_test_secret_version`). `connect` and
 * `disconnect` clear the stored test, and a key rotated on the vault page after it moves the secret's latest version
 * past it, so that key needs a new "Dene". `latestVersion` is the secret's current one, null when its row is gone.
 */
export function businessSourceTestHolds(
  source: Pick<BusinessDataSourceRow, "secretId" | "lastTestOkAt" | "lastTestSecretVersion">,
  latestVersion: number | null,
): boolean {
  return source.secretId !== null
    && source.lastTestOkAt !== null
    && source.lastTestSecretVersion !== null
    && source.lastTestSecretVersion === latestVersion;
}

// ---------------------------------------------------------------------------
// Write side: key entry (§7.3)
// ---------------------------------------------------------------------------

type SecretRow = typeof companySecrets.$inferSelect;
type SecretService = ReturnType<typeof secretService>;

/** The vault description of a secret Finance creates. */
export const BUSINESS_SOURCE_SECRET_DESCRIPTION = "Finans › Kaynaklar ekranından yönetilir. Ajana bağlama.";

/** The `{ error, code }` refusal of a finance route (the shape `financeError` builds; kept here to stay light). */
function keyEntryError(code: BusinessFinanceErrorCode, message: string): HttpError {
  return new HttpError(BUSINESS_FINANCE_ERROR_CODES[code], message, { code });
}

/** A secret Finance created: designated in its provider metadata, or named with Finance's key prefix. */
export function isFinanceDesignatedSecret(secret: Pick<SecretRow, "key" | "providerMetadata">): boolean {
  const metadata = secret.providerMetadata;
  const designated = Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) && "businessFinance" in metadata);
  return designated || secret.key.startsWith("business-finance.");
}

/**
 * Bindings of a secret other than this source's own (agents, other consumers, other sources); a sibling AppsFlyer
 * source's binding is not foreign to an AppsFlyer source (`siblings`, doc §8.9).
 */
async function foreignBindings(secrets: SecretService, companyId: string, secretId: string, sourceId: string, siblings: ReadonlySet<string>) {
  const own = businessSourceSecretTarget(sourceId);
  return (await secrets.listBindings(companyId, secretId)).filter(
    (binding) => !(binding.targetType === own.targetType && binding.targetId === own.targetId) && !isSiblingBinding(binding, siblings),
  );
}

/**
 * Archive a secret Finance created (never delete it: its access history stays, nothing can resolve it, and the
 * rename frees its name). An archived or deleted secret is left as it is.
 */
async function archiveFinanceSecret(secrets: SecretService, secret: SecretRow, label: string, day: BusinessDay): Promise<boolean> {
  if (secret.status !== "active" && secret.status !== "disabled") return false;
  await secrets.update(secret.id, { status: "archived", name: `${secret.name} · ${label} ${day}` });
  return true;
}

/**
 * `GET /sources/:id/secret-options` (§6.2.5): the company's active vault secrets with what may be picked. A secret
 * bound anywhere except this source (an agent, another consumer, another source) is shown but not selectable (plan
 * §8.9 rules 3 and 4): `bound_to_agent` when an agent uses it, else `in_use`. `usedByAgents` counts agent bindings and
 * `usedElsewhere` every other binding; this source's own binding counts for neither. Never a value.
 */
export async function listBusinessSecretOptions(
  db: Db | DbTransaction,
  companyId: string,
  sourceId: string,
  service?: string | null,
): Promise<BusinessSecretOption[]> {
  const secrets = secretService(db);
  const rows = await secrets.list(companyId);
  const bindings = await secrets.listBindings(companyId);
  const own = businessSourceSecretTarget(sourceId);
  // AppsFlyer (doc §8.9): the other AppsFlyer sources' token may be picked; it counts as no other use.
  const siblings = await appsflyerSiblingTargets(db, { id: sourceId, companyId, service });
  const foreign = new Map<string, Array<{ targetType: string }>>();
  for (const binding of bindings) {
    if (binding.targetType === own.targetType && binding.targetId === own.targetId) continue;
    if (isSiblingBinding(binding, siblings)) continue;
    const list = foreign.get(binding.secretId) ?? [];
    list.push({ targetType: binding.targetType });
    foreign.set(binding.secretId, list);
  }
  return rows
    .filter((secret) => secret.companyId === companyId && secret.scope === "company" && secret.status === "active")
    .map((secret): BusinessSecretOption => {
      const others = foreign.get(secret.id) ?? [];
      const usedByAgents = others.filter((binding) => binding.targetType === "agent").length;
      const usedElsewhere = others.length - usedByAgents;
      return {
        secretId: secret.id,
        name: secret.name,
        key: secret.key,
        latestVersion: secret.latestVersion,
        lastRotatedAt: secret.lastRotatedAt ? secret.lastRotatedAt.toISOString() : null,
        createdAt: secret.createdAt.toISOString(),
        designatedForFinance: isFinanceDesignatedSecret(secret),
        usedByAgents,
        usedElsewhere,
        selectable: others.length === 0,
        reason: usedByAgents > 0 ? "bound_to_agent" : usedElsewhere > 0 ? "in_use" : null,
      };
    })
    .sort((a, b) => {
      if (a.selectable !== b.selectable) return a.selectable ? -1 : 1;
      if (a.designatedForFinance !== b.designatedForFinance) return a.designatedForFinance ? -1 : 1;
      return a.name.localeCompare(b.name, "tr");
    });
}

export type BusinessSourceKeySaveMode = "created" | "rotated" | "selected";

export interface BusinessSourceKeySaved {
  secretId: string;
  origin: BusinessSecretOrigin;
  mode: BusinessSourceKeySaveMode;
  /** The secret's version after the save (activity details; never the value). */
  secretVersion: number;
  /** A replaced secret Finance created was archived. */
  replacedSecretArchived: boolean;
}

/**
 * Save the source's key (§7.3 step 3) inside the caller's locked transaction:
 * - **a new value**: rotate the secret Finance created for this source when it is still active and bound nowhere
 *   else (mode `rotated`); otherwise create a new one named `finans/<sourceKey>-<8 hex>` with key
 *   `business-finance.<sourceId>.<8 hex>` (the random suffix avoids archived secrets, which keep their name and key)
 *   and the Finance designation (mode `created`). Re-entering a key is fresh consent: a secret something else uses is
 *   never rotated.
 * - **a vault pick**: 404 `not_found` for an unknown or another company's secret, 422 `secret_not_selectable` for a
 *   secret that is not an active company secret, 409 `business_finance_secret_shared` when it is bound anywhere but this
 *   source (mode `selected`). Finance never rotates, archives or deletes a selected secret.
 * Then the system binding `business-finance-source:<sourceId>` / `business_finance.api_key` points at the key (the read
 * guard and the designation), and a replaced secret Finance created is archived with a rename.
 */
export async function saveBusinessSourceKey(
  tx: Db | DbTransaction,
  input: {
    companyId: string;
    source: Pick<BusinessDataSourceRow, "id" | "key" | "service" | "secretId" | "secretOrigin">;
    userId: string;
    body: BusinessSourceConnectBody;
    /** Today in the finance time zone, for the archive rename. */
    day: BusinessDay;
  },
): Promise<BusinessSourceKeySaved> {
  const { companyId, source, userId, body } = input;
  const secrets = secretService(tx);
  const actor = { userId, agentId: null };
  const siblings = await appsflyerSiblingTargets(tx, { id: source.id, companyId, service: source.service });
  const current = source.secretId ? await secrets.getById(source.secretId) : null;
  const ownCurrent = current && current.companyId === companyId && source.secretOrigin === "created" ? current : null;

  let saved: Omit<BusinessSourceKeySaved, "replacedSecretArchived">;
  if ("credentials" in body) {
    const value = body.credentials.value;
    const rotatable = ownCurrent !== null
      && ownCurrent.status === "active"
      && (await foreignBindings(secrets, companyId, ownCurrent.id, source.id, siblings)).length === 0;
    if (rotatable) {
      const rotated = await secrets.rotate(ownCurrent.id, { value }, actor);
      saved = { secretId: rotated.id, origin: "created", mode: "rotated", secretVersion: rotated.latestVersion };
    } else {
      const suffix = randomBytes(4).toString("hex");
      const created = await secrets.create(
        companyId,
        {
          name: `finans/${source.key}-${suffix}`,
          key: `business-finance.${source.id}.${suffix}`,
          provider: getConfiguredSecretProvider(),
          value,
          description: BUSINESS_SOURCE_SECRET_DESCRIPTION,
          providerMetadata: { businessFinance: { sourceId: source.id, service: source.service } },
        },
        actor,
      );
      saved = { secretId: created.id, origin: "created", mode: "created", secretVersion: created.latestVersion };
    }
  } else {
    const picked = await secrets.getById(body.secretId);
    if (!picked || picked.companyId !== companyId || picked.status === "deleted") {
      throw keyEntryError("not_found", "Kasa kaydı bulunamadı");
    }
    if (picked.scope !== "company" || picked.status !== "active") {
      throw keyEntryError("secret_not_selectable", "Bu kasa kaydı seçilemez: etkin bir şirket kaydı değil");
    }
    if ((await foreignBindings(secrets, companyId, picked.id, source.id, siblings)).length > 0) {
      throw keyEntryError(
        "business_finance_secret_shared",
        "Bu anahtar bir ajana ya da başka bir yere bağlı. Finans için ayrı bir anahtar girin.",
      );
    }
    // Picking the source's own Finance-created key again keeps it Finance's (it is still archived on disconnect).
    const origin: BusinessSecretOrigin = ownCurrent !== null && picked.id === ownCurrent.id ? "created" : "selected";
    saved = { secretId: picked.id, origin, mode: "selected", secretVersion: picked.latestVersion };
  }

  await secrets.syncSecretRefsForTarget(
    companyId,
    businessSourceSecretTarget(source.id),
    [{ secretId: saved.secretId, configPath: BUSINESS_SOURCE_SECRET_CONFIG_PATH, versionSelector: "latest", required: true }],
    { replaceAll: true },
  );
  const replacedSecretArchived = ownCurrent !== null && ownCurrent.id !== saved.secretId
    ? await archiveFinanceSecret(secrets, ownCurrent, "değiştirildi", input.day)
    : false;
  return { ...saved, replacedSecretArchived };
}

/**
 * Let the key go on disconnect (§7.3), inside the caller's locked transaction: the binding is removed first, so reads
 * fail at once with `binding_missing`; a secret Finance created is archived with the rename
 * `<name> · kesildi <YYYY-MM-DD>`; a selected secret is left alone, unless it is a Finance key no source uses any more
 * (a sibling's shared token whose creator left first).
 */
export async function releaseBusinessSourceKey(
  tx: Db | DbTransaction,
  input: { companyId: string; source: Pick<BusinessDataSourceRow, "id" | "secretId" | "secretOrigin"> & { service?: string | null }; day: BusinessDay },
): Promise<{ secretArchived: boolean }> {
  const { companyId, source } = input;
  const secrets = secretService(tx);
  await secrets.syncSecretRefsForTarget(companyId, businessSourceSecretTarget(source.id), [], { replaceAll: true });
  if (!source.secretId) return { secretArchived: false };
  const secret = await secrets.getById(source.secretId);
  if (!secret || secret.companyId !== companyId) return { secretArchived: false };
  if (source.secretOrigin !== "created") {
    // Fork (finance) AdMob (2026-12-01): a Finance key this source picked from a sibling (one shared sign-in or token)
    // whose creator already let it go would stay active and bound to nothing; the last source to leave archives it. A
    // selected secret that is not Finance's own, or that something still uses, stays the owner's.
    if (!isFinanceDesignatedSecret(secret) || (await secrets.listBindings(companyId, secret.id)).length > 0) return { secretArchived: false };
    return { secretArchived: await archiveFinanceSecret(secrets, secret, "kesildi", input.day) };
  }
  // AppsFlyer (doc §8.9): the one Finance token another AppsFlyer source still reads stays; the last one archives it.
  const siblings = await appsflyerSiblingTargets(tx, { id: source.id, companyId, service: source.service });
  if (siblings.size > 0 && (await secrets.listBindings(companyId, secret.id)).some((binding) => isSiblingBinding(binding, siblings))) {
    return { secretArchived: false };
  }
  return { secretArchived: await archiveFinanceSecret(secrets, secret, "kesildi", input.day) };
}
