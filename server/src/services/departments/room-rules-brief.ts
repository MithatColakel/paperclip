/**
 * Fork: the second part of the brief every run of an agent gets (plan §5.3
 * room powers, §7.6): the standing rules ("kalıcı kurallar") of the agent's
 * rooms. People keep the rules on the room's Rules tab; this part brings the
 * rules that are on to the agent, so it follows them in every run.
 *
 * - Rooms: the active rooms of the agent's own company that list it among
 *   their agents (`department_agents`) or name it as their lead
 *   (`departments.lead_agent_id`), in the company's room order.
 * - Rules: only rules that are on (`archived_at` is null), grouped by room,
 *   oldest first and newest last. A switched-off rule never goes in.
 * - Cap: at most {@link ROOM_RULES_BRIEF_LIMITS} rules and characters for the
 *   whole part, whole rules only (a cut rule could lose its condition and read
 *   looser than it is). Rooms take turns, each giving its newest rule first, so
 *   every room shows its newest rules. Every room with a rule keeps its heading
 *   even when none of its rules fits, with a line saying how many of its rules
 *   are left out ("eski" only when a newer rule of the room is shown), and a
 *   closing line says that `GET /api/companies/:companyId/departments` lists them.
 * - Limits rules never lift: the intro says that spending money, deleting in
 *   production, scaling up, privacy, new access, App Review submission and the
 *   store release always need a decision (plan §5.3, §7.6).
 * - Stable: the text depends on the room names and rule texts alone (no clock,
 *   no ids, no people), so it stays the same from run to run until someone
 *   changes a rule or a room, and a resumed session keeps its context.
 * - Nothing secret: room names and rule texts, which every agent of the
 *   company already reads from GET departments; never who wrote a rule.
 */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, departmentAgents, departmentStandingRules, departments } from "@paperclipai/db";

export const ROOM_RULES_BRIEF_TITLE = "## Odanın kalıcı kuralları";

export const ROOM_RULES_BRIEF_INTRO =
  "Paperclip bu listeyi her çalışmada, çalıştığın ve yönettiğin odaların açık kurallarından yeniden oluşturur. " +
  "Her işte bu kurallara uy: bir kuralın sormadan yapmana izin verdiği işte karar isteme, yasakladığı işi yapma. " +
  // Plan §5.3 "Değişmeyen sınırlar" and §7.6: a room's deciders add rules without the
  // owner, so no rule may stand in for these decisions.
  "Kurallar şu sınırları değiştirmez; bunlarda kural ne derse desin önce karar iste: para harcamak, " +
  "canlı sistemde veri ya da kaynak silmek, ölçek büyütmek, gizliliği etkileyen işler, yeni erişim açmak, " +
  "App Review'a gönderim ve mağazada yayın. " +
  "Bir kural görevle ya da yetki sınırınla çelişirse sıkı olana uy ve durumu görevde yaz.";

export interface RoomRulesBriefLimits {
  /** Rules the part shows at most. */
  rules: number;
  /** Characters of the whole part at most: heading, rooms, rules, notes and the closing line. */
  chars: number;
  /** Characters of one rule at most; the API takes 2000, a longer stored text is cut. */
  ruleChars: number;
}

/** Characters of a room name at most, as the API takes; a longer stored name is cut. */
const ROOM_NAME_MAX_CHARS = 80;

export const ROOM_RULES_BRIEF_LIMITS: RoomRulesBriefLimits = { rules: 30, chars: 4000, ruleChars: 2000 };

export interface RoomRulesBriefRoom {
  name: string;
  /** The room's active rules, oldest first. */
  rules: ReadonlyArray<{ body: string }>;
}

export interface RoomRulesBrief {
  /** The part's text; null when the agent's rooms have no active rule (then nothing is added). */
  text: string | null;
  /** Active rules of the agent's rooms. */
  total: number;
  /** Rules the text shows; `total - shown` are counted under their rooms and in the closing line. */
  shown: number;
}

const EMPTY: RoomRulesBrief = { text: null, total: 0, shown: 0 };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PreparedRoom {
  name: string;
  /** Each rule as its rendered list item, oldest first. */
  rules: string[];
}

/** A text cut to `maxChars` characters, ending with "…" when cut. */
function cut(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…` : text;
}

function roomName(name: string): string {
  return cut(name.replace(/\s+/g, " ").trim(), ROOM_NAME_MAX_CHARS) || "Oda";
}

/** A rule as one list item; the lines of a longer text stay inside the item. Null for an empty text. */
function ruleItem(body: string, maxChars: number): string | null {
  const text = cut(body.trim(), maxChars);
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  return lines.map((line, index) => (index === 0 ? `- ${line}` : `  ${line}`)).join("\n");
}

/** Under a room whose rules do not all fit: how many are left out; "eski" only when a newer one is shown. */
function roomNote(omitted: number, shown: number): string {
  return `Yer kalmadığı için bu odanın ${omitted} ${shown > 0 ? "eski kuralı" : "kuralı"} burada yok.`;
}

function closingLine(companyId: string, omitted: number, unlistedRooms: number): string {
  const rooms = unlistedRooms > 0 ? `Yer kalmadığı için ${unlistedRooms} odanın kuralları burada hiç yok. ` : "";
  return (
    `${rooms}Burada olmayan ${omitted} kuralı GET /api/companies/${companyId}/departments yanıtında, ` +
    "odanın standingRules alanında bulursun."
  );
}

/**
 * The part with the first `listed` rooms, each with its newest `taken[i]` rules
 * and, when some are left out, a line saying how many.
 */
function render(
  companyId: string,
  rooms: readonly PreparedRoom[],
  listed: number,
  taken: readonly number[],
  total: number,
): string {
  const blocks = [ROOM_RULES_BRIEF_TITLE, ROOM_RULES_BRIEF_INTRO];
  let shown = 0;
  rooms.slice(0, listed).forEach((room, index) => {
    const count = taken[index] ?? 0;
    shown += count;
    const lines = [`### ${room.name}`, ...room.rules.slice(room.rules.length - count)];
    if (count < room.rules.length) lines.push(roomNote(room.rules.length - count, count));
    blocks.push(lines.join("\n"));
  });
  if (shown < total) blocks.push(closingLine(companyId, total - shown, rooms.length - listed));
  return blocks.join("\n\n");
}

/**
 * The rules part as plain text, or null when the rooms have no active rule.
 * `rooms` come in the order the text lists them, each with its rules oldest
 * first. The same rooms and rules always give the same text.
 */
export function composeRoomRulesBrief(
  companyId: string,
  rooms: readonly RoomRulesBriefRoom[],
  limits: RoomRulesBriefLimits = ROOM_RULES_BRIEF_LIMITS,
): RoomRulesBrief {
  const prepared = rooms
    .map((room) => ({
      name: roomName(room.name),
      rules: room.rules.map((rule) => ruleItem(rule.body, limits.ruleChars)).filter((item): item is string => item !== null),
    }))
    .filter((room) => room.rules.length > 0);
  const total = prepared.reduce((sum, room) => sum + room.rules.length, 0);
  if (total === 0) return EMPTY;

  // Every room with a rule keeps its heading, even when none of its rules fits, so
  // the agent always learns which rooms' rules apply to it. Only when even the
  // headings do not fit (far more rooms than a company has) do the last rooms go
  // to the closing line, by count.
  const taken = prepared.map(() => 0);
  let listed = prepared.length;
  let text = render(companyId, prepared, listed, taken, total);
  while (listed > 0 && text.length > limits.chars) {
    listed -= 1;
    text = render(companyId, prepared, listed, taken, total);
  }

  // Rooms take turns giving their newest rule not yet shown. A rule that no longer
  // fits closes its room: that room's older rules stay out, so each room always
  // shows its newest rules, and the list never skips a rule for an older one.
  const open = prepared.map((_, index) => index < listed);
  let shown = 0;
  while (shown < limits.rules && open.some(Boolean)) {
    for (let index = 0; index < listed && shown < limits.rules; index += 1) {
      if (!open[index]) continue;
      if (taken[index] === prepared[index]!.rules.length) {
        open[index] = false;
        continue;
      }
      taken[index] += 1;
      const candidate = render(companyId, prepared, listed, taken, total);
      if (candidate.length > limits.chars) {
        taken[index] -= 1;
        open[index] = false;
        continue;
      }
      shown += 1;
      text = candidate;
    }
  }
  return { text, total, shown };
}

/**
 * The rules part for one agent: the active rules of the active rooms of
 * `companyId` that list the agent among their agents or name it as their lead.
 * Nothing when the agent is not an agent of `companyId`. Rows that do not look
 * like real rooms or rules (generic test doubles) are ignored, so the part
 * stays empty.
 */
export async function roomRulesBriefFor(db: Db, companyId: string, agentId: string): Promise<RoomRulesBrief> {
  if (!UUID_PATTERN.test(companyId) || !UUID_PATTERN.test(agentId)) return EMPTY;
  const agentCompany = db
    .select({ companyId: agents.companyId })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)));
  const memberOf = db
    .select({ departmentId: departmentAgents.departmentId })
    .from(departmentAgents)
    .where(and(eq(departmentAgents.companyId, companyId), eq(departmentAgents.agentId, agentId)));
  const roomRows = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(and(
      eq(departments.companyId, companyId),
      inArray(departments.companyId, agentCompany),
      isNull(departments.archivedAt),
      or(eq(departments.leadAgentId, agentId), inArray(departments.id, memberOf)),
    ))
    .orderBy(asc(departments.sortOrder), asc(departments.name), asc(departments.id));
  const rooms = (Array.isArray(roomRows) ? roomRows : []).filter(
    (row) => typeof row?.id === "string" && typeof row?.name === "string",
  );
  if (rooms.length === 0) return EMPTY;
  const ruleRows = await db
    .select({ departmentId: departmentStandingRules.departmentId, body: departmentStandingRules.body })
    .from(departmentStandingRules)
    .where(and(
      eq(departmentStandingRules.companyId, companyId),
      inArray(departmentStandingRules.departmentId, rooms.map((room) => room.id)),
      isNull(departmentStandingRules.archivedAt),
    ))
    .orderBy(asc(departmentStandingRules.createdAt), asc(departmentStandingRules.id));
  const rules = (Array.isArray(ruleRows) ? ruleRows : []).filter(
    (row) => typeof row?.departmentId === "string" && typeof row?.body === "string",
  );
  return composeRoomRulesBrief(
    companyId,
    rooms.map((room) => ({ name: room.name, rules: rules.filter((rule) => rule.departmentId === room.id) })),
  );
}
