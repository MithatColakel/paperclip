import type { DecisionDetail } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { DetailSection } from "./DetailSection";

/** "Odanın kalıcı kuralları": the room's active rules, text only. */
export function RoomRulesSection({ room, rules }: Pick<DecisionDetail, "room"> & { rules: DecisionDetail["standingRules"] }) {
  const { t } = useForkTranslation();

  return (
    <DetailSection
      title={t("decisionDetail.rules.title")}
      subtitle={room ? t("decisionDetail.rules.subtitle") : null}
      actions={
        room ? (
          <Link
            to={`/rooms/${room.key}`}
            className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            {t("decisionDetail.rules.openRoom")}
          </Link>
        ) : null
      }
    >
      {!room ? (
        <p className="text-sm text-muted-foreground">{t("decisionDetail.rules.noRoom")}</p>
      ) : rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("decisionDetail.rules.empty")}</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-foreground">
          {rules.map((rule) => (
            <li key={rule.id} className="whitespace-pre-line break-words">
              {rule.body}
            </li>
          ))}
        </ul>
      )}
    </DetailSection>
  );
}
