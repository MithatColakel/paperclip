/**
 * Fork: outside systems a company defines itself ("Başka bir sistem tanımla",
 * plan §7.6), next to the built-in catalog. A definition holds only names,
 * steps and suggested limits; never a key value. Grants for it use its
 * `custom-<slug>` key. Definitions are archived, never deleted, and a key is
 * never reused (an archived key stays taken), so an old grant can never
 * resolve to a different system.
 *
 * Writes that check and then change run in one transaction: create and
 * update hold a per-company lock while they check variable names, update and
 * archive lock the definition row, and a new grant reads that row FOR SHARE
 * (see `lockForGrant`), so a grant never slips past an archive or an edit.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { agentIntegrationGrants, agents, companyIntegrationDefinitions, type Db } from "@paperclipai/db";
import {
  BUILT_IN_AGENT_INTEGRATION_ENV_NAMES,
  CUSTOM_AGENT_INTEGRATION_KEY_PREFIX,
  agentIntegrationEntryFromDefinition,
  customAgentIntegrationKeyFromName,
  isUuidLike,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationCatalogEnvVar,
  type AgentIntegrationRecommendedLimits,
  type AgentIntegrationText,
  type AgentIntegrationTextList,
  type CompanyIntegrationDefinition,
  type CompanyIntegrationDefinitionView,
  type CompanyIntegrationEnvVarDefinition,
  type CreateCompanyIntegrationDefinition,
  type CustomAgentIntegrationKey,
  type UpdateCompanyIntegrationDefinition,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logActivity } from "./activity-log.js";

type DefinitionRow = typeof companyIntegrationDefinitions.$inferSelect;
type LocalizedInput = { tr?: string; en?: string } | undefined;

const ACTIVE_KEY_UNIQUE_INDEX = "company_integration_definitions_active_company_key_uq";
const ENTITY_TYPE = "company_integration_definition";

function isActiveKeyConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { code?: string; constraint?: string; constraint_name?: string; cause?: unknown };
    if (candidate.code === "23505" && (candidate.constraint_name ?? candidate.constraint) === ACTIVE_KEY_UNIQUE_INDEX) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/** Fills an empty language from the other one; null when both are empty. */
function localized(input: LocalizedInput): AgentIntegrationText | null {
  const tr = input?.tr?.trim() ?? "";
  const en = input?.en?.trim() ?? "";
  if (!tr && !en) return null;
  return { tr: tr || en, en: en || tr };
}

function normalizeEnvVars(input: NonNullable<CreateCompanyIntegrationDefinition["envVars"]>): CompanyIntegrationEnvVarDefinition[] {
  return input.map((envVar) => {
    const help = localized(envVar.help);
    return {
      name: envVar.name,
      label: localized(envVar.label) ?? { tr: envVar.name, en: envVar.name },
      secret: envVar.secret,
      required: envVar.required ?? true,
      ...(help ? { help } : {}),
    };
  });
}

function normalizeInstructions(input: CreateCompanyIntegrationDefinition["instructions"]): AgentIntegrationTextList {
  return { tr: [...(input?.tr ?? [])], en: [...(input?.en ?? [])] };
}

function normalizeLimits(input: CreateCompanyIntegrationDefinition["recommendedLimits"]): AgentIntegrationRecommendedLimits {
  const items = (list: LocalizedInput[] | undefined) =>
    (list ?? []).map(localized).filter((item): item is AgentIntegrationText => item !== null);
  return { allowed: items(input?.allowed), needsDecision: items(input?.needsDecision) };
}

function asEnvVars(value: unknown): CompanyIntegrationEnvVarDefinition[] {
  return Array.isArray(value) ? (value as CompanyIntegrationEnvVarDefinition[]) : [];
}

/** A stored variable list in the shape `normalizeEnvVars` writes (a missing `required` means required). */
function storedEnvVars(value: unknown): CompanyIntegrationEnvVarDefinition[] {
  return asEnvVars(value).map((envVar) => ({ ...envVar, required: envVar.required !== false }));
}

/** Plain data with object keys sorted, so two equal values print the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, canonical(record[key])]),
    );
  }
  return value;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

/** What a grant depends on: each variable's name, how it is stored and whether it is required. */
function variableShape(envVars: ReadonlyArray<Pick<AgentIntegrationCatalogEnvVar, "name" | "secret" | "required">>): string {
  return JSON.stringify(envVars.map((envVar) => [envVar.name, envVar.secret === true, envVar.required !== false]));
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Whether an agent's runs receive this grant's value for a variable (as the status check reads it). */
function boundInAgentEnv(envVar: CompanyIntegrationEnvVarDefinition, env: Record<string, unknown>, grantSecretIds: unknown): boolean {
  const binding = env[envVar.name];
  if (!envVar.secret) return binding !== undefined && binding !== null;
  const ref = asRecord(binding);
  return ref.type === "secret_ref" && typeof ref.secretId === "string"
    && Array.isArray(grantSecretIds) && grantSecretIds.includes(ref.secretId);
}

/** Definition writes of one company wait for each other while they check variable names. */
async function lockCompanyDefinitions(tx: Db, companyId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`company-integration-definitions:${companyId}`}, 0))`);
}

export function toCompanyIntegrationDefinition(row: DefinitionRow): CompanyIntegrationDefinition {
  const instructions = (row.instructions ?? { tr: [], en: [] }) as AgentIntegrationTextList;
  const limits = (row.recommendedLimits ?? { allowed: [], needsDecision: [] }) as AgentIntegrationRecommendedLimits;
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key as CustomAgentIntegrationKey,
    name: row.name,
    description: row.description ?? null,
    envVars: asEnvVars(row.envVars).map((envVar) => ({ ...envVar, required: envVar.required !== false })),
    instructions: { tr: instructions.tr ?? [], en: instructions.en ?? [] },
    recommendedLimits: { allowed: limits.allowed ?? [], needsDecision: limits.needsDecision ?? [] },
    renewDays: row.renewDays ?? null,
    createdByUserId: row.createdByUserId ?? null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface CompanyIntegrationDefinitionServiceOptions {
  now?: () => Date;
}

export function companyIntegrationDefinitionService(db: Db, options: CompanyIntegrationDefinitionServiceOptions = {}) {
  const clock = options.now ?? (() => new Date());

  async function rowsFor(companyId: string, includeArchived: boolean, q: Db = db): Promise<DefinitionRow[]> {
    return q
      .select()
      .from(companyIntegrationDefinitions)
      .where(includeArchived
        ? eq(companyIntegrationDefinitions.companyId, companyId)
        : and(eq(companyIntegrationDefinitions.companyId, companyId), isNull(companyIntegrationDefinitions.archivedAt)))
      .orderBy(asc(companyIntegrationDefinitions.name), asc(companyIntegrationDefinitions.createdAt));
  }

  async function findById(id: string): Promise<DefinitionRow | null> {
    if (!isUuidLike(id)) return null;
    return db
      .select()
      .from(companyIntegrationDefinitions)
      .where(eq(companyIntegrationDefinitions.id, id))
      .then((rows) => rows[0] ?? null);
  }

  /** The definition row, locked for this transaction's change. */
  async function lockedRow(tx: Db, id: string): Promise<DefinitionRow> {
    const [row] = await tx.select().from(companyIntegrationDefinitions).where(eq(companyIntegrationDefinitions.id, id)).for("update");
    if (!row) throw notFound("System not found");
    return row;
  }

  /** Agents holding an active permission for each custom key of the company. */
  async function holdersByKey(
    companyId: string,
    keys: string[],
    q: Db = db,
  ): Promise<Map<string, Array<{ agentId: string; name: string }>>> {
    const holders = new Map<string, Array<{ agentId: string; name: string }>>();
    if (keys.length === 0) return holders;
    const rows = await q
      .select({ key: agentIntegrationGrants.integrationKey, agentId: agents.id, name: agents.name })
      .from(agentIntegrationGrants)
      .innerJoin(agents, eq(agents.id, agentIntegrationGrants.agentId))
      .where(and(
        eq(agentIntegrationGrants.companyId, companyId),
        inArray(agentIntegrationGrants.integrationKey, keys),
        isNull(agentIntegrationGrants.revokedAt),
      ))
      .orderBy(asc(agents.name));
    for (const row of rows) holders.set(row.key, [...(holders.get(row.key) ?? []), { agentId: row.agentId, name: row.name }]);
    return holders;
  }

  /**
   * Refuses to make a variable required while an agent holds the system without
   * it: that agent's permission would stop working at once although its key still
   * works. The owner adds the variable as optional, renews those keys, then makes
   * it required.
   */
  async function assertHoldersHaveRequired(
    tx: Db,
    current: DefinitionRow,
    next: CompanyIntegrationEnvVarDefinition[],
  ) {
    const before = new Map(storedEnvVars(current.envVars).map((envVar) => [envVar.name, envVar]));
    const newlyRequired = next.filter((envVar) => envVar.required && before.get(envVar.name)?.required !== true);
    if (newlyRequired.length === 0) return;
    const holders = await tx
      .select({ agentId: agents.id, name: agents.name, adapterConfig: agents.adapterConfig, secretIds: agentIntegrationGrants.secretIds })
      .from(agentIntegrationGrants)
      .innerJoin(agents, eq(agents.id, agentIntegrationGrants.agentId))
      .where(and(
        eq(agentIntegrationGrants.companyId, current.companyId),
        eq(agentIntegrationGrants.integrationKey, current.key),
        isNull(agentIntegrationGrants.revokedAt),
      ))
      .orderBy(asc(agents.name));
    const lacking = new Set<string>();
    const agentsWithout: Array<{ agentId: string; name: string }> = [];
    for (const holder of holders) {
      const env = asRecord(asRecord(holder.adapterConfig).env);
      const missing = newlyRequired.filter((envVar) => !boundInAgentEnv(envVar, env, holder.secretIds));
      if (missing.length === 0) continue;
      for (const envVar of missing) lacking.add(envVar.name);
      agentsWithout.push({ agentId: holder.agentId, name: holder.name });
    }
    if (agentsWithout.length > 0) {
      throw conflict("Agents hold this system without these variables; add them as optional and renew their keys first", {
        code: "agent_integration_definition_required_missing",
        variables: [...lacking],
        agents: agentsWithout,
      });
    }
  }

  /**
   * Refuses a variable that a built-in system or another active company system
   * already uses: two systems writing one name would overwrite each other's key.
   */
  async function assertVariablesFree(companyId: string, names: string[], selfId: string | null, q: Db = db) {
    for (const name of names) {
      if (BUILT_IN_AGENT_INTEGRATION_ENV_NAMES.includes(name)) {
        throw unprocessable(`${name} belongs to a built-in system; pick another name`, {
          code: "agent_integration_definition_variable_taken",
          variable: name,
        });
      }
    }
    const others = (await rowsFor(companyId, false, q)).filter((row) => row.id !== selfId);
    for (const other of others) {
      const taken = asEnvVars(other.envVars).find((envVar) => names.includes(envVar.name));
      if (taken) {
        throw unprocessable(`${taken.name} is already used by ${other.name}; pick another name`, {
          code: "agent_integration_definition_variable_taken",
          variable: taken.name,
          system: other.name,
        });
      }
    }
  }

  async function keyFor(companyId: string, input: CreateCompanyIntegrationDefinition, q: Db = db): Promise<CustomAgentIntegrationKey> {
    // Archived keys stay taken, so an old grant never resolves to a new system.
    const taken = new Set((await rowsFor(companyId, true, q)).map((row) => row.key));
    if (input.key) {
      if (taken.has(input.key)) {
        throw conflict("A system with this key already exists", { code: "agent_integration_definition_exists", key: input.key });
      }
      return input.key as CustomAgentIntegrationKey;
    }
    const base = customAgentIntegrationKeyFromName(input.name);
    if (!taken.has(base)) return base;
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const candidate = `${base}-${suffix}` as CustomAgentIntegrationKey;
      if (!taken.has(candidate)) return candidate;
    }
    throw conflict("Could not find a free key for this system", { code: "agent_integration_definition_exists" });
  }

  async function audit(companyId: string, actorUserId: string, action: string, definitionId: string, details: Record<string, unknown>) {
    await logActivity(db, {
      companyId,
      actorType: "user",
      actorId: actorUserId,
      action,
      entityType: ENTITY_TYPE,
      entityId: definitionId,
      details,
    });
  }

  function variableSummary(envVars: CompanyIntegrationEnvVarDefinition[]) {
    return {
      variables: envVars.map((envVar) => envVar.name),
      secretVariables: envVars.filter((envVar) => envVar.secret).map((envVar) => envVar.name),
    };
  }

  async function view(companyId: string, rows: DefinitionRow[]): Promise<CompanyIntegrationDefinitionView[]> {
    const holders = await holdersByKey(companyId, rows.filter((row) => row.archivedAt === null).map((row) => row.key));
    return rows.map((row) => ({
      ...toCompanyIntegrationDefinition(row),
      agents: row.archivedAt === null ? holders.get(row.key) ?? [] : [],
    }));
  }

  return {
    findById,

    list: async (companyId: string, opts: { includeArchived?: boolean } = {}): Promise<CompanyIntegrationDefinitionView[]> => {
      const rows = await rowsFor(companyId, opts.includeArchived === true);
      // Active systems first, then archived ones.
      rows.sort((left, right) => Number(left.archivedAt !== null) - Number(right.archivedAt !== null));
      return view(companyId, rows);
    },

    /** The company's active systems as catalog entries, after the built-in ones. */
    activeEntries: async (companyId: string): Promise<AgentIntegrationCatalogEntry[]> =>
      (await rowsFor(companyId, false)).map((row) => agentIntegrationEntryFromDefinition(toCompanyIntegrationDefinition(row))),

    /**
     * The entry for a key. `includeArchived` finds an archived system too, for a
     * grant that still uses it (the newest row with that key wins).
     */
    entryForKey: async (
      companyId: string,
      key: string,
      opts: { includeArchived?: boolean } = {},
    ): Promise<AgentIntegrationCatalogEntry | null> => {
      if (!key.startsWith(CUSTOM_AGENT_INTEGRATION_KEY_PREFIX)) return null;
      const rows = await db
        .select()
        .from(companyIntegrationDefinitions)
        .where(and(eq(companyIntegrationDefinitions.companyId, companyId), eq(companyIntegrationDefinitions.key, key)))
        .orderBy(sql`${companyIntegrationDefinitions.archivedAt} is not null`, sql`${companyIntegrationDefinitions.createdAt} desc`);
      const row = rows.find((candidate) => candidate.archivedAt === null) ?? (opts.includeArchived ? rows[0] : undefined);
      return row ? agentIntegrationEntryFromDefinition(toCompanyIntegrationDefinition(row)) : null;
    },

    create: async (
      companyId: string,
      input: CreateCompanyIntegrationDefinition,
      actorUserId: string,
    ): Promise<CompanyIntegrationDefinitionView> => {
      const envVars = normalizeEnvVars(input.envVars ?? []);
      const row = await db.transaction(async (transaction) => {
        const tx = transaction as unknown as Db;
        // Two systems defined at the same moment cannot both take one variable name.
        await lockCompanyDefinitions(tx, companyId);
        await assertVariablesFree(companyId, envVars.map((envVar) => envVar.name), null, tx);
        const key = await keyFor(companyId, input, tx);
        const now = clock();
        try {
          const [inserted] = await tx
            .insert(companyIntegrationDefinitions)
            .values({
              companyId,
              key,
              name: input.name.trim(),
              description: input.description?.trim() || null,
              envVars,
              instructions: normalizeInstructions(input.instructions),
              recommendedLimits: normalizeLimits(input.recommendedLimits),
              renewDays: input.renewDays ?? null,
              createdByUserId: actorUserId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          return inserted!;
        } catch (error) {
          if (isActiveKeyConflict(error)) {
            throw conflict("A system with this key already exists", { code: "agent_integration_definition_exists", key });
          }
          throw error;
        }
      });
      await audit(companyId, actorUserId, "company.integration_definition.created", row.id, {
        key: row.key,
        name: row.name,
        ...variableSummary(envVars),
        renewDays: row.renewDays,
      });
      return (await view(companyId, [row]))[0]!;
    },

    /** Saves only what differs from the stored system; nothing changed means no write and no activity row. */
    update: async (
      id: string,
      patch: UpdateCompanyIntegrationDefinition,
      actorUserId: string,
    ): Promise<CompanyIntegrationDefinitionView> => {
      const found = await findById(id);
      if (!found) throw notFound("System not found");
      const outcome = await db.transaction(async (transaction) => {
        const tx = transaction as unknown as Db;
        await lockCompanyDefinitions(tx, found.companyId);
        // A grant that is being saved holds this row FOR SHARE; it finishes first, and the checks below see it.
        const current = await lockedRow(tx, found.id);
        if (current.archivedAt) {
          throw conflict("This system is archived", { code: "agent_integration_definition_archived" });
        }
        const changes: Partial<typeof companyIntegrationDefinitions.$inferInsert> = {};
        const changed: string[] = [];
        if (patch.name !== undefined && patch.name.trim() !== current.name) {
          changes.name = patch.name.trim();
          changed.push("name");
        }
        if (patch.description !== undefined) {
          const description = patch.description?.trim() || null;
          if (description !== (current.description ?? null)) {
            changes.description = description;
            changed.push("description");
          }
        }
        if (patch.envVars !== undefined) {
          const next = normalizeEnvVars(patch.envVars);
          const before = storedEnvVars(current.envVars);
          if (!sameValue(next, before)) {
            const nextByName = new Map(next.map((envVar) => [envVar.name, envVar]));
            // Agents that hold this system already have these variables in their environment:
            // removing, renaming or changing how one is stored would strand their keys.
            const stranded = before.filter((envVar) => {
              const after = nextByName.get(envVar.name);
              return !after || after.secret !== envVar.secret;
            });
            if (stranded.length > 0) {
              const holders = (await holdersByKey(current.companyId, [current.key], tx)).get(current.key) ?? [];
              if (holders.length > 0) {
                throw conflict("Agents use this system; take their permissions back before removing or changing a variable", {
                  code: "agent_integration_definition_in_use",
                  variables: stranded.map((envVar) => envVar.name),
                  agents: holders,
                });
              }
            }
            await assertHoldersHaveRequired(tx, current, next);
            await assertVariablesFree(current.companyId, next.map((envVar) => envVar.name), current.id, tx);
            changes.envVars = next;
            changed.push("envVars");
          }
        }
        if (patch.instructions !== undefined) {
          const next = normalizeInstructions(patch.instructions);
          const stored = (current.instructions ?? {}) as Partial<AgentIntegrationTextList>;
          if (!sameValue(next, { tr: stored.tr ?? [], en: stored.en ?? [] })) {
            changes.instructions = next;
            changed.push("instructions");
          }
        }
        if (patch.recommendedLimits !== undefined) {
          const next = normalizeLimits(patch.recommendedLimits);
          const stored = (current.recommendedLimits ?? {}) as Partial<AgentIntegrationRecommendedLimits>;
          if (!sameValue(next, { allowed: stored.allowed ?? [], needsDecision: stored.needsDecision ?? [] })) {
            changes.recommendedLimits = next;
            changed.push("recommendedLimits");
          }
        }
        if (patch.renewDays !== undefined && (patch.renewDays ?? null) !== (current.renewDays ?? null)) {
          changes.renewDays = patch.renewDays ?? null;
          changed.push("renewDays");
        }
        if (changed.length === 0) return { row: current, changed };
        const [row] = await tx
          .update(companyIntegrationDefinitions)
          .set({ ...changes, updatedAt: clock() })
          .where(eq(companyIntegrationDefinitions.id, current.id))
          .returning();
        return { row: row!, changed };
      });
      if (outcome.changed.length > 0) {
        await audit(outcome.row.companyId, actorUserId, "company.integration_definition.updated", outcome.row.id, {
          key: outcome.row.key,
          name: outcome.row.name,
          changed: outcome.changed,
          ...variableSummary(asEnvVars(outcome.row.envVars)),
        });
      }
      return (await view(outcome.row.companyId, [outcome.row]))[0]!;
    },

    /**
     * Archives a system nobody holds. While an agent still holds a permission
     * for it, the owner takes that back first (409 names the agents).
     */
    archive: async (id: string, actorUserId: string): Promise<CompanyIntegrationDefinitionView> => {
      const found = await findById(id);
      if (!found) throw notFound("System not found");
      const row = await db.transaction(async (transaction) => {
        const tx = transaction as unknown as Db;
        // A grant that is being saved holds this row FOR SHARE: it commits first and the count
        // below sees it. A grant that starts after this lock sees the archive and is refused.
        const current = await lockedRow(tx, found.id);
        if (current.archivedAt) {
          throw conflict("This system is already archived", { code: "agent_integration_definition_archived" });
        }
        const holders = (await holdersByKey(current.companyId, [current.key], tx)).get(current.key) ?? [];
        if (holders.length > 0) {
          throw conflict(`Agents still hold ${current.name}; take their permissions back first`, {
            code: "agent_integration_definition_in_use",
            agents: holders,
          });
        }
        const now = clock();
        const [archived] = await tx
          .update(companyIntegrationDefinitions)
          .set({ archivedAt: now, updatedAt: now })
          .where(eq(companyIntegrationDefinitions.id, current.id))
          .returning();
        return archived!;
      });
      await audit(row.companyId, actorUserId, "company.integration_definition.archived", row.id, {
        key: row.key,
        name: row.name,
      });
      return (await view(row.companyId, [row]))[0]!;
    },

    /**
     * For a new grant, inside the grant's transaction (build this service with
     * that transaction): reads the active system FOR SHARE, so an archive or an
     * edit of it waits until the grant commits. Refuses when the system was
     * archived (404) or its variables changed (409) since the grant read it.
     */
    lockForGrant: async (
      companyId: string,
      key: string,
      expected: ReadonlyArray<Pick<AgentIntegrationCatalogEnvVar, "name" | "secret" | "required">>,
    ): Promise<void> => {
      const [row] = await db
        .select({ envVars: companyIntegrationDefinitions.envVars })
        .from(companyIntegrationDefinitions)
        .where(and(
          eq(companyIntegrationDefinitions.companyId, companyId),
          eq(companyIntegrationDefinitions.key, key),
          isNull(companyIntegrationDefinitions.archivedAt),
        ))
        .for("share");
      if (!row) throw notFound("Unknown integration", { code: "agent_integration_unknown" });
      if (variableShape(storedEnvVars(row.envVars)) !== variableShape(expected)) {
        throw conflict("This system's variables changed while the permission was being saved; try again", {
          code: "agent_integration_definition_changed",
        });
      }
    },
  };
}

export type CompanyIntegrationDefinitionService = ReturnType<typeof companyIntegrationDefinitionService>;
