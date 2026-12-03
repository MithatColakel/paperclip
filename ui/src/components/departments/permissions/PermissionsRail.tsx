import { useId, type CSSProperties } from "react";
import { FileText } from "lucide-react";
import type { ActivityEvent, AgentIntegrationBriefResponse, AgentIntegrationState } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { formatWhen } from "./format";
import { permissionLanguage } from "./integration-status";
import { permissionActivityHref, permissionEvents, type PermissionEventView } from "./permission-events";

/** Green for a passed test, red for a failure or removal, blue for a grant or renewal. */
const EVENT_TONE_STYLES: Record<PermissionEventView["tone"], CSSProperties> = {
  ok: { "--sc": "var(--status-task-done)" } as CSSProperties,
  danger: { "--sc": "var(--status-task-blocked)" } as CSSProperties,
  neutral: { "--sc": "var(--status-task-in_progress)" } as CSSProperties,
};

/**
 * The heading that starts the run text's second part, as the server writes it
 * (`ROOM_RULES_BRIEF_TITLE` in `server/src/services/departments/room-rules-brief.ts`).
 */
const ROOM_RULES_HEADING = "## Odanın kalıcı kuralları";

/**
 * Fork (agent knowledge, 2026-12-03): the heading that starts the run text's third part, the agent's knowledge
 * (`AGENT_KNOWLEDGE_BRIEF_TITLE` in `server/src/services/agent-knowledge-brief.ts`).
 */
const KNOWLEDGE_HEADING = "## Hafızan: sana verilen bilgiler ve öğütler";

/** The run text's parts, each exactly as the text holds it; null when absent. */
export interface RunBriefParts {
  permissions: string | null;
  roomRules: string | null;
  knowledge: string | null;
}

/** The permission summary and the room rules: the rules come last, so the last rules heading line starts them. */
function splitPermissionsAndRules(text: string): Pick<RunBriefParts, "permissions" | "roomRules"> {
  if (!text) return { permissions: null, roomRules: null };
  if (text === ROOM_RULES_HEADING || text.startsWith(`${ROOM_RULES_HEADING}\n`)) {
    return { permissions: null, roomRules: text };
  }
  const at = text.lastIndexOf(`\n\n${ROOM_RULES_HEADING}\n`);
  if (at < 0) return { permissions: text, roomRules: null };
  return { permissions: text.slice(0, at), roomRules: text.slice(at + 2) };
}

/**
 * Splits the run text at its headings. The server joins the parts with a blank line in a fixed order (permissions,
 * room rules, knowledge), so the first knowledge heading starts the last part, the last rules heading before it
 * starts the rules, and joining the parts with a blank line gives the text back exactly. A text without a heading is
 * the permission summary alone.
 */
export function splitRunBrief(text: string): RunBriefParts {
  let head = text;
  let knowledge: string | null = null;
  if (text === KNOWLEDGE_HEADING || text.startsWith(`${KNOWLEDGE_HEADING}\n`)) {
    head = "";
    knowledge = text;
  } else {
    const at = text.indexOf(`\n\n${KNOWLEDGE_HEADING}\n`);
    if (at >= 0) {
      head = text.slice(0, at);
      knowledge = text.slice(at + 2);
    }
  }
  return { ...splitPermissionsAndRules(head), knowledge };
}

/**
 * What the agent gets at the start of every run, exactly as the server sends
 * it to runs: its permission summary and its rooms' active standing rules
 * (read-only, built from the permissions and the room rules). Each part has
 * its own labelled box, so the room rules never hide below a long permission
 * summary; together the boxes hold the run text word for word.
 */
export function PermissionBrief({
  brief,
  isLoading,
  isError,
}: {
  brief: AgentIntegrationBriefResponse | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  const { t, i18n } = useForkTranslation();
  const titleId = useId();
  const partId = useId();
  const english = permissionLanguage(i18n.language) === "en";
  const parts = brief?.text ? splitRunBrief(brief.text) : null;
  const blocks: Array<{ key: keyof RunBriefParts; text: string }> = [];
  if (parts?.permissions) blocks.push({ key: "permissions", text: parts.permissions });
  if (parts?.roomRules) blocks.push({ key: "roomRules", text: parts.roomRules });
  if (parts?.knowledge) blocks.push({ key: "knowledge", text: parts.knowledge });

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-2">
        <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h4 id={titleId} className="text-sm font-semibold text-foreground">
            {t("permissions.brief.title")}
          </h4>
          <p className="text-xs text-muted-foreground">{t("permissions.brief.subtitle")}</p>
        </div>
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t("permissions.brief.loadError")}
        </p>
      ) : null}
      {!isLoading && !isError && brief ? (
        blocks.length > 0 ? (
          <>
            {blocks.map((block) => {
              const labelId = `${partId}-${block.key}`;
              return (
                <div key={block.key} className="flex min-w-0 flex-col gap-1.5">
                  <h5 id={labelId} className="text-xs font-semibold text-foreground">
                    {t(`permissions.brief.parts.${block.key}`)}
                  </h5>
                  {/* A named, focusable region, so a keyboard can scroll a long part. */}
                  <pre
                    role="region"
                    aria-labelledby={labelId}
                    tabIndex={0}
                    className={cn(
                      "overflow-auto rounded-md border border-border bg-muted/40 p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      blocks.length > 1 ? "max-h-64" : "max-h-96",
                    )}
                  >
                    {block.text}
                  </pre>
                </div>
              );
            })}
            {english ? <p className="text-xs text-muted-foreground">{t("permissions.brief.language")}</p> : null}
          </>
        ) : (
          <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            {t("permissions.brief.empty")}
          </p>
        )
      ) : null}
      <p className="text-xs text-muted-foreground">{t("permissions.brief.meta")}</p>
    </section>
  );
}

interface EnvRow {
  name: string;
  state: "secret" | "plain" | "missing" | "unmanaged";
}

function envRows(integrations: readonly AgentIntegrationState[]): EnvRow[] {
  const rows: EnvRow[] = [];
  for (const integration of integrations) {
    if (integration.grant) {
      for (const envVar of integration.grant.envVars) {
        // An optional variable left empty is not missing.
        if (!envVar.inAgentEnv && envVar.required === false) continue;
        rows.push({ name: envVar.name, state: !envVar.inAgentEnv ? "missing" : envVar.secret ? "secret" : "plain" });
      }
    } else {
      for (const name of integration.unmanagedEnvVars) rows.push({ name, state: "unmanaged" });
    }
  }
  return rows;
}

/** Variable names the agent's runs receive from its permissions; never a value. */
export function PermissionEnvList({ integrations }: { integrations: readonly AgentIntegrationState[] }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const rows = envRows(integrations);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h4 id={titleId} className="text-sm font-semibold text-foreground">
        {t("permissions.env.title")}
      </h4>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("permissions.env.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.name} className="flex min-w-0 flex-col gap-0.5">
              <span className="break-all font-mono text-xs text-foreground">{row.name}</span>
              <span
                className={cn(
                  "text-xs",
                  row.state === "missing" ? "text-destructive" : row.state === "unmanaged" ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {t(`permissions.env.${row.state}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("permissions.env.footnote")}</p>
    </section>
  );
}

/** The last permission changes from the activity log, with a link to the agent's full activity. */
export function PermissionEvents({
  agentId,
  activity,
  isLoading,
  isError,
}: {
  agentId: string;
  activity: readonly ActivityEvent[] | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);
  const titleId = useId();
  const events = permissionEvents(activity);
  const today = (time: string) => t("permissions.time.today", { time });

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 id={titleId} className="text-sm font-semibold text-foreground">
          {t("permissions.events.title")}
        </h4>
        <Link
          to={permissionActivityHref(agentId)}
          className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t("permissions.events.seeAll")}
        </Link>
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {isError ? <p className="text-sm text-destructive">{t("permissions.events.loadError")}</p> : null}
      {!isLoading && !isError && events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("permissions.events.empty")}</p>
      ) : null}
      {events.length > 0 ? (
        <ol className="flex flex-col gap-2.5">
          {events.map((event) => (
            <li key={event.id} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="status-fill mt-1.5 size-2 shrink-0 rounded-full"
                style={EVENT_TONE_STYLES[event.tone]}
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-xs text-muted-foreground">{formatWhen(event.at, language, today)}</span>
                <span className="text-sm text-foreground">
                  {t(`permissions.events.${event.messageKey}`, { system: event.system })}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
