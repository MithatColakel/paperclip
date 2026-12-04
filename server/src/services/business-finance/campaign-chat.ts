/**
 * Fork (finance campaign chat, owner 2026-12-03): a person's Agent Chat conversation with the campaign agent about one
 * ad campaign ("Herhangi bir kampanya üzerinde konuşabilmek istiyoruz … sadece o kampanyayla ilgili ajanla").
 *
 * The conversation is an ordinary Agent Chat (answer-first contract, chat lane, turn caps, cards) with the topic
 * `business_campaign:<campaign id>`, so each person keeps one thread per campaign beside the general chat with the
 * same agent. Messages go through `POST /issues/:id/comments` like every chat. Each turn of the agent gets the
 * campaign's context (`businessCampaignChatContext`): which campaign, where its numbers are, how to save advice.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessCampaigns } from "@paperclipai/db";
import type { BusinessCampaignChatView } from "@paperclipai/shared";
import { logActivity } from "../activity-log.js";
import { instanceSettingsService } from "../instance-settings.js";
import { issueService } from "../issues.js";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { financeError } from "./access.js";
import { resolveBusinessCampaignAgent } from "./campaign-agent.js";

export const BUSINESS_CAMPAIGN_CHAT_TOPIC_PREFIX = "business_campaign:";
export const BUSINESS_CAMPAIGN_CHAT_ORIGIN_KIND = "business_campaign_chat";

export function businessCampaignChatTopic(campaignId: string): string {
  return `${BUSINESS_CAMPAIGN_CHAT_TOPIC_PREFIX}${campaignId.toLowerCase()}`;
}

/** The campaign id of a topic conversation, or null for any other conversation. */
export function businessCampaignIdOfTopic(topic: string | null | undefined): string | null {
  if (!topic || !topic.startsWith(BUSINESS_CAMPAIGN_CHAT_TOPIC_PREFIX)) return null;
  const id = topic.slice(BUSINESS_CAMPAIGN_CHAT_TOPIC_PREFIX.length);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ? id : null;
}

function chatTitle(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim() || "Kampanya";
  const title = `Kampanya sohbeti: ${clean}`;
  return title.length > 200 ? `${title.slice(0, 199)}…` : title;
}

/**
 * The caller's conversation about one ad campaign of the company; `create` opens it when missing (and the agent can
 * take it). A campaign of another company, a missing one or a Paperclip campaign answers 404 `not_found`.
 */
export async function businessCampaignChatView(
  db: Db,
  input: {
    companyId: string;
    campaignId: string;
    userId: string;
    settings: BusinessFinanceSettingsRow | null;
    create: boolean;
  },
): Promise<BusinessCampaignChatView> {
  const { companyId, campaignId, userId, settings } = input;
  const [campaign] = await db
    .select({ id: businessCampaigns.id, name: businessCampaigns.name })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, campaignId), eq(businessCampaigns.kind, "ad_campaign")));
  if (!campaign) throw financeError("not_found", "Kampanya bulunamadı");
  const chatEnabled = (await instanceSettingsService(db).getExperimental()).enableAgentChat === true;
  const agent = await resolveBusinessCampaignAgent(db, companyId, settings);
  const base = { campaignId: campaign.id, campaignName: campaign.name, chatEnabled, agent };
  if (!agent) return { ...base, issue: null, blocked: "no_agent" };
  if (!chatEnabled) return { ...base, issue: null, blocked: "chat_disabled" };
  const blocked = agent.status === "paused" ? "agent_paused" : agent.status === "pending_approval" ? "agent_not_ready" : null;

  const issues = issueService(db);
  const topic = businessCampaignChatTopic(campaign.id);
  let issue = await issues.getTopicConversation(companyId, agent.id, userId, topic);
  if (!issue && input.create && agent.status !== "pending_approval") {
    issue = await issues.create(companyId, {
      title: chatTitle(campaign.name),
      assigneeAgentId: agent.id,
      conversationAgentId: agent.id,
      conversationUserId: userId,
      conversationTopic: topic,
      conversationState: "waiting",
      status: "in_review",
      createdByUserId: userId,
      originKind: BUSINESS_CAMPAIGN_CHAT_ORIGIN_KIND,
      originId: campaign.id,
    });
    await logActivity(db, {
      companyId,
      actorType: "user",
      actorId: userId,
      action: "issue.conversation_opened",
      entityType: "issue",
      entityId: issue.id,
      details: { agentId: agent.id, topic, campaignId: campaign.id },
    });
  }
  return {
    ...base,
    issue: issue
      ? {
          id: issue.id,
          identifier: issue.identifier ?? null,
          title: issue.title,
          status: issue.status,
          conversationState: (issue.conversationState as "active" | "waiting" | null) ?? null,
        }
      : null,
    blocked,
  };
}

/** The channel's name as people say it (the context text; unknown channels keep their key). */
const CHANNEL_NAMES: Record<string, string> = {
  apple_ads: "Apple Ads",
  meta: "Meta",
  google_ads: "Google Ads",
  tiktok: "TikTok",
};

/**
 * The context a campaign chat's turn gets before its task text (`task-context.ts`): which campaign the person talks
 * about, where the agent reads its numbers (it never guesses them), and that lasting advice goes to its knowledge. An
 * empty string for any other conversation, or when the campaign is gone. Rebuilt on every wake, so a renamed campaign
 * shows its new name.
 */
export async function businessCampaignChatContextMarkdown(
  db: Db,
  input: { companyId: string; originKind: string | null | undefined; originId: string | null | undefined },
): Promise<string> {
  if (input.originKind !== BUSINESS_CAMPAIGN_CHAT_ORIGIN_KIND || !input.originId) return "";
  const [campaign] = await db
    .select({ id: businessCampaigns.id, name: businessCampaigns.name, channel: businessCampaigns.channel, externalId: businessCampaigns.externalId })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, input.companyId), eq(businessCampaigns.id, input.originId)));
  if (!campaign) return "";
  const name = campaign.name.replace(/\s+/g, " ").trim();
  const channel = CHANNEL_NAMES[campaign.channel] ?? campaign.channel;
  const base = `/api/companies/${input.companyId}/business-finance/returns/campaigns/${campaign.id}`;
  return [
    "## Bu sohbetin konusu: bir reklam kampanyası",
    `Bu konuşma Finans › Getiri'deki tek bir reklam kampanyası hakkında: «${name}» (${channel}, kanal kimliği ${campaign.externalId}).`,
    `- Rakamları tahmin etme, oku: GET ${base} (hüküm, getiri eğrisi ve saydığı kurulum günleri, günlük harcama, ülkeler, adımlar; tarih aralığı için ?from=YYYY-MM-DD&to=YYYY-MM-DD) ve GET ${base}/keywords (kelime bazında harcama, dokunma, kurulum).`,
    // Fork (finance) plan 2026-12-04 Faz 4 (§7 of the plan): the campaign's 1-year scorecard and how to talk about it.
    `- Kampanyanın karnesi aynı yanıtta row.forecast: 1 yıllık tahmini ROAS (beklenen ve %80 aralık), kâra geçme ve hedefe ulaşma olasılığı, 7. ve 30. günde gereken ROAS, başa baş günü, tavan CPI ve tavan CPT (teklif sınırı), son 30 günün beklenen kârı, model kararı ve güveni. Kelimeler, ülke modelleri ve diğer kampanyalar: GET /api/companies/${input.companyId}/business-finance/returns/forecast.`,
    "- Karnedeki sayıları kendin hesaplama, karneden aktar; her öneride güveni ve olasılığı söyle. Güven düşükken «büyüt» deme. Teklif önerisini karnedeki tavan CPT'den ver. Model kararı 60 günlük kararın yerine geçmez; ikisi farklıysa ikisini de söyle.",
    "- Kişiye okuduğun rakamları, hangi günleri kapsadıklarını söyleyerek verebilirsin; bu rakamları karta, taslağa, göreve, belgeye ya da hafızana yazma.",
    "- Yalnızca bu kampanya hakkında konuş; başka bir iş istenirse önce ne yapacağını sor.",
    `- Kişi sana kalıcı bir öğüt, kural ya da bilgi verdiğinde (örneğin bir teklif sınırı, bir ülke ya da kelime kararı, bir hedef) bunu POST /api/agents/me/knowledge ile kaydet: body öğüdün kendisi, subjectKind "business_campaign", subjectId "${campaign.id}". Cevabında tek satırla «Hafızama ekledim: …» de. Selamlaşma, teşekkür ve tek seferlik sorular kaydedilmez.`,
    "- Kampanyada değişiklik (teklif, bütçe, durdurma, yeni kelime) önermek karar ister; kendin değiştirme, öneriyi gerekçesiyle yaz.",
    "",
    "",
  ].join("\n");
}
