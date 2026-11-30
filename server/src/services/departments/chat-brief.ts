/**
 * Fork: the chat part of the run brief (plan §7.12–§7.14, decisions 27–29).
 * In a company with rooms, every chat turn of an agent (a person writes to it
 * in Agent Chat and waits for the answer) ends with these rules. Other runs
 * never get them, and a company without rooms gets nothing
 * (`agent-integration-run-brief.ts`).
 *
 * Two versions, by who the agent is (`chat-lane.ts`, `isChatCoordinator`):
 * - a coordinator (role `pm`, or the lead of an active room) answers from
 *   project data, opens a clearly requested task in the same turn and gives
 *   it straight to the agent who builds it, starts a design change through
 *   the screen's chat, and links what it opened;
 * - every other agent answers from project data and opens or assigns nothing:
 *   it tells the person that new work goes through the room's coordinator and
 *   a design change through the screen's chat. Company rules that let only
 *   the coordinator create tasks (VPNProjects' role files) stay true in chat.
 *
 * Each text is fixed: no clock, ids, names or secrets, so it is the same in
 * every chat turn of the agent and a resumed session keeps its context.
 * `{companyId}` and the other braces are route placeholders the agent fills in.
 * The design routes are owned by the design-revisions work (contract C2).
 */
import { and, eq } from "drizzle-orm";
import { agents, type Db } from "@paperclipai/db";
import { isChatCoordinator, readChatLaneCompany } from "./chat-lane.js";

export const CHAT_BRIEF_TITLE = "## Sohbet kuralları";

const CHAT_BRIEF_OPENING =
  "Bu turda şirketin sahibi ya da bir oda sorumlusu seninle doğrudan konuşuyor ve cevabını bekliyor.";
// Fork (agent chat answer-first), owner 2026-11-30: read only what the answer needs; a question starts no work.
const CHAT_BRIEF_READ =
  "- Soruyu doğrudan ve kısa cevapla. Bildiğinle cevaplayabiliyorsan öyle cevapla; gerekirse yalnız cevap için gereken bilgiyi Paperclip'ten oku: görevler (GET /api/companies/{companyId}/issues), odalar ve kuralları (GET /api/companies/{companyId}/departments), sürümler ve kampanyalar (GET /api/companies/{companyId}/roadmap), bekleyen işler (GET /api/companies/{companyId}/flow-waits). Doğrulayamadığını tahmin etme; neyi doğruladığını söyle. Bir soruyu cevaplamak için görev açma, dosya değiştirme ya da iş başlatma.";
const CHAT_BRIEF_PROPOSE =
  "- Kişi bir iş istemedi ama sen bir işin gerektiğini düşünüyorsan başlatma: iki üç satırlık planı yaz ve onay kartı aç; kişi tek tuşla onaylarsa görevi aç.";
const CHAT_BRIEF_ASK_MODE = "- Sor (Ask) modunda hiçbir şey değiştirme; yalnız oku ve cevapla.";
const CHAT_BRIEF_MORE = "Ayrıntı: paperclip becerisi, references/agent-chat.md.";

/** The coordinator's chat rules: answer, open requested work straight to its builder, link it. */
export const CHAT_BRIEF_TEXT = [
  CHAT_BRIEF_TITLE,
  `${CHAT_BRIEF_OPENING} Turu kısa tut; uzun inceleme ve uygulama işi için görev aç.`,
  CHAT_BRIEF_READ,
  "- Kişi açıkça bir iş isterse görevi bu turda aç; ayrıca onay kartı açma. Kişi plan onayı isterse planı yaz ve onay kartı aç. Odanın kalıcı kuralları ve değişmeyen sınırlar (para, canlıda silme, yeni erişim, mağaza) yine geçerli.",
  CHAT_BRIEF_PROPOSE,
  "- Görevi işi yapacak ajana ata. Koordinatör (PM ya da oda yöneticisi) yapım işini kendinde tutmaz; sonucu yayından önce onaylar. Görevin projesini koy; bir sürüme ya da kampanyaya giriyorsa bağla (PUT /api/issues/{issueId}/roadmap-item, tek satırlık özetle).",
  "- Tasarım değişikliği için görev açma: ekranın sohbetine yaz (POST /api/design-screens/{screenId}/comments). Ürünün tasarımcısı uyanır ve revizyon hazırlar; karar verenler onaylar; yapım görevi kendiliğinden açılır. Ekranları GET /api/projects/{projectId}/design-screens listeler. Ekranı olmayan bir tasarım ya da kreatif iş için ürünün tasarımcısına görev aç; sonra o görevi POST /api/companies/{companyId}/creative-items ile (issueId: o görev, kind: design ya da creative) tasarım ya da kreatif iş olarak kaydet.",
  "- Yeni sürüm ya da kampanya: POST /api/companies/{companyId}/roadmap-items.",
  "- Cevabında açtığın her görevin bağlantısını ver. Görev bitince Paperclip sonucu bu sohbete getirir; bekleme.",
  CHAT_BRIEF_ASK_MODE,
  CHAT_BRIEF_MORE,
].join("\n");

/** Every other agent's chat rules: answer from data, open or assign nothing, point to the coordinator. */
export const CHAT_BRIEF_MEMBER_TEXT = [
  CHAT_BRIEF_TITLE,
  `${CHAT_BRIEF_OPENING} Turu kısa tut; bu turda uygulama işi yapma.`,
  CHAT_BRIEF_READ,
  "- Bu sohbette görev açma, görev atama ve ekran sohbetine yazma. Kişi yeni bir iş isterse bunu odanın koordinatörü (PM ya da oda yöneticisi) açar: koordinatörün adını ver (GET /api/companies/{companyId}/departments odaların yöneticisini gösterir) ve kişiye isteğini ona sohbetten yazmasını söyle.",
  "- Kişi bir tasarım değişikliği isterse ekranın sohbetine yazmasını söyle (ürünün Tasarımlar sayfası); ürünün tasarımcısı oradan uyanır.",
  "- Üzerindeki işi sorarsa kendi görevlerinden cevap ver ve görevlerin bağlantısını ver.",
  CHAT_BRIEF_ASK_MODE,
  CHAT_BRIEF_MORE,
].join("\n");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The chat part for an agent's chat turn: null without rooms (nothing is
 * added), the coordinator's rules for a coordinator, else the member rules.
 * An agent that cannot be read in the company gets the member rules.
 */
export async function chatBriefFor(db: Db, companyId: string, agentId: string): Promise<string | null> {
  if (!UUID_PATTERN.test(companyId)) return null;
  const company = await readChatLaneCompany(db, companyId);
  if (!company.enabled) return null;
  const agent = UUID_PATTERN.test(agentId)
    ? await db
      .select({ id: agents.id, role: agents.role })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .then((rows) => rows[0] ?? null)
    : null;
  return agent && isChatCoordinator(agent, company) ? CHAT_BRIEF_TEXT : CHAT_BRIEF_MEMBER_TEXT;
}
