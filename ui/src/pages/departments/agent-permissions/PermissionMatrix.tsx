import type { AgentIntegrationCatalogEntry } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { statusColorStyle } from "../../../components/departments/permissions/integration-status";
import { useForkTranslation } from "../../../i18n";
import { agentDetailHref } from "../../agent-detail-navigation";
import { agentRoleKey, cellOf, type MatrixAgent } from "./overview";

interface PermissionMatrixProps {
  /** The visible columns. */
  systems: readonly AgentIntegrationCatalogEntry[];
  /** The rows that pass the filters. */
  agents: readonly MatrixAgent[];
}

/**
 * Agents × systems with a status dot per cell. Every cell and the row's
 * "Ajanı aç" lead to the agent's own permissions page, where permissions are
 * given and changed.
 */
export function PermissionMatrix({ systems, agents }: PermissionMatrixProps) {
  const { t } = useForkTranslation();

  return (
    // `relative` keeps the absolutely positioned sr-only header text inside the
    // scroll box; without it the span widens the whole page (sideways scroll).
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-max border-collapse text-sm">
        <caption className="sr-only">{t("permissions.overview.matrix.label")}</caption>
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th scope="col" className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
              {t("permissions.overview.matrix.agent")}
            </th>
            {systems.map((system) => (
              <th
                key={system.key}
                scope="col"
                className="px-3 py-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground"
              >
                {system.name}
              </th>
            ))}
            <th scope="col" className="px-3 py-2">
              <span className="sr-only">{t("permissions.overview.matrix.open")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => {
            const href = agentDetailHref(agent.agentId, "permissions");
            const closed = agent.status === "terminated";
            const roleKey = agentRoleKey(agent.role);
            return (
              <tr key={agent.agentId} className="border-b border-border last:border-b-0">
                <th scope="row" className="px-3 py-2 text-left align-middle font-normal">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium text-foreground">{agent.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {closed ? t("permissions.overview.matrix.closed") : roleKey ? t(roleKey) : agent.role}
                    </span>
                  </span>
                </th>
                {systems.map((system) => {
                  const cell = cellOf(agent, system.key);
                  const given = cell.status !== "not_connected";
                  const statusText = given
                    ? t(`permissions.status.${cell.status}`)
                    : t("permissions.overview.matrix.notGiven");
                  return (
                    <td key={system.key} className="px-1.5 py-1 align-middle">
                      <Link
                        to={href}
                        aria-label={t("permissions.overview.matrix.cellLabel", {
                          agent: agent.name,
                          system: system.name,
                          status: statusText,
                        })}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-1.5 rounded-md px-1.5 text-xs whitespace-nowrap hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-8",
                          given ? "font-medium text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {given ? (
                          <span
                            aria-hidden="true"
                            className="status-fill size-2 shrink-0 rounded-full"
                            style={statusColorStyle(cell.status)}
                          />
                        ) : null}
                        <span aria-hidden="true">
                          {given ? t(`permissions.overview.statusShort.${cell.status}`) : "—"}
                        </span>
                      </Link>
                    </td>
                  );
                })}
                <td className="px-3 py-1 text-right align-middle">
                  <Link
                    to={href}
                    aria-label={t("permissions.overview.matrix.openLabel", { name: agent.name })}
                    className="inline-flex min-h-11 items-center text-xs font-medium whitespace-nowrap text-foreground underline-offset-4 hover:underline sm:min-h-8"
                  >
                    {t("permissions.overview.matrix.open")}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
