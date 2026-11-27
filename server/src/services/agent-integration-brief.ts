/**
 * Fork: the permission summary ("yetki özeti") an agent gets at the start of
 * every run (plan §7.6, owner decision 14). Plain, short Turkish in the "sen"
 * register. It names systems, their state, the environment variable NAMES and
 * the limits; it never carries a value (this module never sees one). It is the
 * first part of the run brief; the room rules follow it
 * (`agent-integration-run-brief.ts`).
 */
import type {
  AgentIntegrationDisplayStatus,
  AgentIntegrationKeyType,
  AgentIntegrationMessageCode,
} from "@paperclipai/shared";

export interface PermissionBriefItem {
  name: string;
  /** The grant's shown status; `not_connected` items are left out. */
  status: AgentIntegrationDisplayStatus;
  keyType: AgentIntegrationKeyType;
  keyless: boolean;
  /** Variable names the agent's runs receive now (never values). */
  variables: string[];
  allowed: string[];
  needsDecision: string[];
  note: string | null;
  expiresAt: Date | null;
  /** Why an `error` grant does not work, as a status code. */
  reasonCode: AgentIntegrationMessageCode | null;
}

const STATE_TEXT: Partial<Record<AgentIntegrationDisplayStatus, string>> = {
  connected: "bağlı",
  expiring: "bağlı, süresi doluyor",
  partial: "kurulum yarım",
  error: "çalışmıyor",
};

const KEYLESS_ACCESS: Partial<Record<AgentIntegrationKeyType, string>> = {
  device_session: "anahtar yok; çalıştığın cihazdaki oturumla erişirsin",
  paperclip_connection: "anahtar yok; her çalışmaya kısa ömürlü giriş verilir",
};

const EXPIRED_CODES: ReadonlySet<AgentIntegrationMessageCode> = new Set(["expired", "token_expired"]);
const MISSING_CODES: ReadonlySet<AgentIntegrationMessageCode> = new Set([
  "missing_env",
  "bindings_missing",
  "key_not_in_env",
  "key_binding_missing",
  "key_record_missing",
  "key_secret_inactive",
  "key_version_unavailable",
]);

/** Ends a line with a full stop unless it already ends a sentence. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?…:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function list(items: readonly string[]): string {
  return sentence(items.map((item) => item.trim().replace(/[.;]+$/, "")).filter(Boolean).join("; "));
}

/**
 * The company works on Turkey time, and the owner's screens show local dates: an
 * expiry late in the evening (UTC) is already the next day there. A fixed zone
 * keeps the text free of a clock, so it stays the same from run to run.
 */
export const PERMISSION_BRIEF_TIME_ZONE = "Europe/Istanbul";

const EXPIRY_DATE_FORMAT = new Intl.DateTimeFormat("tr-TR", {
  timeZone: PERMISSION_BRIEF_TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});

function expiryDate(date: Date): string {
  return EXPIRY_DATE_FORMAT.format(date);
}

function errorReason(code: AgentIntegrationMessageCode | null): string {
  if (code && EXPIRED_CODES.has(code)) return "anahtarın süresi doldu";
  if (code && MISSING_CODES.has(code)) return "anahtar ortamında eksik";
  return "son deneme başarısız";
}

function itemLines(item: PermissionBriefItem): string[] {
  const access = item.keyless
    ? KEYLESS_ACCESS[item.keyType] ?? "anahtar yok; erişim sistemin kendi tarafında verilir"
    : item.variables.length > 0
      ? `ortam ${item.variables.length > 1 ? "değişkenleri" : "değişkeni"}: ${item.variables.join(", ")}`
      : "ortam değişkeni yok";
  const lines = [`- ${item.name} (${STATE_TEXT[item.status] ?? item.status}) · ${access}`];
  if (item.allowed.length > 0) lines.push(`  Kendi başına yapabilirsin: ${list(item.allowed)}`);
  if (item.needsDecision.length > 0) lines.push(`  Önce karar iste: ${list(item.needsDecision)}`);
  if (item.allowed.length === 0 && item.needsDecision.length === 0) {
    lines.push("  Sınır yazılmamış; emin olmadığın işte önce karar iste.");
  }
  if (item.note) lines.push(`  Not: ${sentence(item.note)}`);
  if (item.status === "expiring" && item.expiresAt) {
    // The date, not a day count: the text (and the run context digest a native session
    // resumes on) then changes only when a permission changes, not every day.
    lines.push(`  Uyarı: anahtarın süresi ${expiryDate(item.expiresAt)} tarihinde doluyor (Türkiye saati); yenilenmesi için görevde haber ver.`);
  } else if (item.status === "error") {
    lines.push(`  Uyarı: bu yetki şu an çalışmıyor (${errorReason(item.reasonCode)}). Kullanma; sorunu görevde yaz.`);
  } else if (item.status === "partial") {
    lines.push("  Uyarı: anahtar kaydedildi ama henüz denenmedi; çalışmazsa görevde yaz.");
  }
  return lines;
}

export const PERMISSION_BRIEF_TITLE = "## Yetkilerin";

/**
 * The summary as plain text, or null when the agent holds no permission
 * (then nothing is added to its runs). The text depends only on the items:
 * no clock, so it stays the same from run to run until a permission changes.
 */
export function composeAgentPermissionBrief(items: readonly PermissionBriefItem[]): string | null {
  const shown = items.filter((item) => item.status !== "not_connected");
  if (shown.length === 0) return null;
  return [
    PERMISSION_BRIEF_TITLE,
    "",
    "Paperclip bu özeti her çalışmada yetkilerinden yeniden oluşturur. Dış sistemlere yalnız buradaki yetkilerle eriş. " +
      "Anahtar değerleri ortam değişkenlerinde; değerleri hiçbir yere yazma (yorum, belge, kayıt). " +
      "“Önce karar iste” denen işler için önce karar kartı aç. Burada olmayan bir sisteme erişmen gerekirse görevde iste.",
    "",
    ...shown.flatMap((item) => itemLines(item)),
  ].join("\n");
}
