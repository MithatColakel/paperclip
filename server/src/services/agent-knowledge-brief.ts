/**
 * Fork (agent knowledge, owner 2026-12-03): the third part of the run brief every run of an agent gets: the facts
 * and advice saved for that agent ("Bizim verdiğimiz öğütler ve bilgilerin … onun bilgi memorisine eklenmesi
 * gerekiyor. Bu sayede … daha sonraki kararlarda … bu bilgileri kullanabilmesi lazım").
 *
 * - Entries: the agent's active entries (`archived_at` is null) of its own company, pinned first, then the newest.
 * - Cap: at most {@link AGENT_KNOWLEDGE_BRIEF_LIMITS} entries and characters for the whole part, whole entries only
 *   (a cut entry could lose its condition). A closing line says how many are left out and where the agent reads them.
 * - Limits knowledge never lifts: the intro says the entries never change a permission, a room rule or a decision the
 *   agent must ask for; on a conflict the stricter one wins.
 * - Stable: the text depends on the entries alone (no clock, no ids, no people), so a resumed session keeps its
 *   context until an entry changes.
 * - Nothing secret: people type the entries for the agent; the API refuses nothing here, so the board UI warns not
 *   to save keys or passwords.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agentKnowledgeEntries, agents } from "@paperclipai/db";
import { AGENT_KNOWLEDGE_BRIEF_LIMITS, AGENT_KNOWLEDGE_BODY_MAX } from "@paperclipai/shared";

export const AGENT_KNOWLEDGE_BRIEF_TITLE = "## Hafızan: sana verilen bilgiler ve öğütler";

export const AGENT_KNOWLEDGE_BRIEF_INTRO =
  "Paperclip bu listeyi her çalışmada senin hafıza kayıtlarından yeniden oluşturur. Kararlarında, önerilerinde ve " +
  "cevaplarında bunları kullan; bir kayıtla çelişen bir şey yapacaksan nedenini yaz. Board'un kaydı senin kendi " +
  "kaydından önce gelir. Hafıza hiçbir yetki sınırını, oda kuralını ya da karar isteyen işi değiştirmez; çelişkide " +
  "sıkı olana uy. Biri sana kalıcı bir öğüt ya da bilgi verdiğinde POST /api/agents/me/knowledge ile kaydet " +
  "(kampanya hakkındaysa subjectKind \"business_campaign\" ve subjectId ile) ve bunu tek satırla söyle.";

export interface AgentKnowledgeBriefEntry {
  body: string;
  /** The campaign's name when the entry is about one. */
  subjectLabel: string | null;
  subjectKind: string | null;
  source: string;
  pinned: boolean;
}

export interface AgentKnowledgeBrief {
  /** The part's text; null when the agent has no active entry. */
  text: string | null;
  total: number;
  shown: number;
}

const EMPTY: AgentKnowledgeBrief = { text: null, total: 0, shown: 0 };

function cut(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…` : text;
}

/** An entry as one list item; the lines of a longer text stay inside the item. Null for an empty text. */
function entryItem(entry: AgentKnowledgeBriefEntry): string | null {
  const lines = cut(entry.body.trim(), AGENT_KNOWLEDGE_BODY_MAX)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  const tags: string[] = [];
  if (entry.subjectKind === "business_campaign") {
    tags.push(`Kampanya: ${cut((entry.subjectLabel ?? "adı yok").replace(/\s+/g, " ").trim(), 120)}`);
  }
  if (entry.source === "agent") tags.push("kendi kaydın");
  const prefix = tags.length > 0 ? `[${tags.join(" · ")}] ` : "";
  return lines.map((line, index) => (index === 0 ? `- ${prefix}${line}` : `  ${line}`)).join("\n");
}

function closingLine(omitted: number): string {
  return `Yer kalmadığı için ${omitted} kayıt burada yok; hepsini GET /api/agents/me/knowledge yanıtında bulursun.`;
}

/**
 * The knowledge part as plain text, or null without an entry. `entries` come in the order the text lists them
 * (pinned first, then the newest). The same entries always give the same text.
 */
export function composeAgentKnowledgeBrief(
  entries: readonly AgentKnowledgeBriefEntry[],
  limits: { maxEntries: number; maxChars: number } = AGENT_KNOWLEDGE_BRIEF_LIMITS,
): AgentKnowledgeBrief {
  const items = entries.map(entryItem).filter((item): item is string => item !== null);
  if (items.length === 0) return EMPTY;
  const total = items.length;
  const render = (count: number) => {
    const blocks = [AGENT_KNOWLEDGE_BRIEF_TITLE, AGENT_KNOWLEDGE_BRIEF_INTRO];
    if (count > 0) blocks.push(items.slice(0, count).join("\n"));
    if (count < total) blocks.push(closingLine(total - count));
    return blocks.join("\n\n");
  };
  let shown = 0;
  let text = render(0);
  while (shown < Math.min(total, limits.maxEntries)) {
    const candidate = render(shown + 1);
    // Whole entries only, in order: an entry that does not fit closes the list, so a newer one is never skipped for
    // an older, shorter one.
    if (candidate.length > limits.maxChars) break;
    shown += 1;
    text = candidate;
  }
  return { text, total, shown };
}

/** The active entries of one agent in the brief's order (pinned first, then the newest). */
export async function loadAgentKnowledgeBriefEntries(db: Db, companyId: string, agentId: string): Promise<AgentKnowledgeBriefEntry[]> {
  return db
    .select({
      body: agentKnowledgeEntries.body,
      subjectLabel: agentKnowledgeEntries.subjectLabel,
      subjectKind: agentKnowledgeEntries.subjectKind,
      source: agentKnowledgeEntries.source,
      pinned: agentKnowledgeEntries.pinned,
    })
    .from(agentKnowledgeEntries)
    .innerJoin(agents, and(eq(agents.id, agentKnowledgeEntries.agentId), eq(agents.companyId, agentKnowledgeEntries.companyId)))
    .where(
      and(
        eq(agentKnowledgeEntries.companyId, companyId),
        eq(agentKnowledgeEntries.agentId, agentId),
        isNull(agentKnowledgeEntries.archivedAt),
      ),
    )
    .orderBy(desc(agentKnowledgeEntries.pinned), desc(agentKnowledgeEntries.createdAt), desc(agentKnowledgeEntries.id));
}

/** The knowledge part for one agent of `companyId`; nothing when it has no active entry. */
export async function agentKnowledgeBriefFor(db: Db, companyId: string, agentId: string): Promise<AgentKnowledgeBrief> {
  const entries = await loadAgentKnowledgeBriefEntries(db, companyId, agentId);
  return composeAgentKnowledgeBrief(entries);
}
