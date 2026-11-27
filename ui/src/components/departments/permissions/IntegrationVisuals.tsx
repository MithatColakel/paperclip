import {
  Flame,
  GitBranch,
  Globe,
  Megaphone,
  Puzzle,
  Server,
  Smartphone,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { AgentIntegrationDisplayStatus, AgentIntegrationKey, BuiltInAgentIntegrationKey } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { statusColorStyle } from "./integration-status";

/** Built-in systems have their own icon; a company-defined system gets the puzzle piece. */
export const INTEGRATION_ICONS: Record<BuiltInAgentIntegrationKey, LucideIcon> = {
  digitalocean: Server,
  apple_ads: Megaphone,
  appsflyer: TrendingUp,
  app_store_connect: Smartphone,
  adapty: Wallet,
  github: GitBranch,
  firebase: Flame,
  cloudflare: Globe,
};

/** The system's icon on a tile tinted by its status. */
export function IntegrationTile({
  integrationKey,
  status,
  className,
}: {
  integrationKey: AgentIntegrationKey;
  status: AgentIntegrationDisplayStatus;
  className?: string;
}) {
  const Icon = INTEGRATION_ICONS[integrationKey as BuiltInAgentIntegrationKey] ?? Puzzle;
  return (
    <span
      aria-hidden="true"
      className={cn("status-chip flex size-10 shrink-0 items-center justify-center rounded-md", className)}
      style={statusColorStyle(status)}
    >
      <Icon className="size-5" />
    </span>
  );
}

/** "Bağlı" with a solid green dot, "Bağlı değil" in gray, amber for half-done or expiring, red for errors. */
export function IntegrationStatusPill({
  status,
  className,
}: {
  status: AgentIntegrationDisplayStatus;
  className?: string;
}) {
  const { t } = useForkTranslation();
  return (
    <span
      className={cn(
        "status-chip inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        className,
      )}
      style={statusColorStyle(status)}
    >
      <span aria-hidden="true" className="status-fill size-2 rounded-full" />
      {t(`permissions.status.${status}`)}
    </span>
  );
}

/** "Şirket tanımı": a system the company defined itself. */
export function CompanySystemBadge({ className }: { className?: string }) {
  const { t } = useForkTranslation();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground",
        className,
      )}
    >
      {t("permissions.source.company")}
    </span>
  );
}
