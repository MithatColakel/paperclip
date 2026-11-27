/**
 * Fork: agent permissions. The people-facing texts the server writes about a
 * permission (status reasons, check results, the revoke reminder) as one table
 * of Turkish templates ("sen" register). Each text has a stable code and
 * parameters, so screens can show it in the viewer's language; the Turkish
 * text stays the stored fallback (`agent_integration_grants.last_check_message`).
 *
 * The same template both writes a text and reads a stored one back into its
 * code, so no extra column is needed. A stored text that matches no template
 * (an older wording) keeps no code and is shown as written.
 */
import {
  AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE,
  type AgentIntegrationMessageCode,
  type AgentIntegrationMessageParams,
} from "@paperclipai/shared";

const TEMPLATES: Record<AgentIntegrationMessageCode, string> = {
  unmanaged_env: "Ajanın ortamında bu sistemin değişkeni elle eklenmiş ({names}); Paperclip izni kayıtlı değil.",
  missing_env: "Anahtar ajanın ortamında yok ({names}); anahtarı yenile.",
  expired: "Anahtarın süresi doldu; yeni anahtar gir.",
  expiring: "Anahtarın süresi {days} gün içinde doluyor; yenile.",
  partial_untested: "Anahtar kaydedildi, henüz denenmedi.",
  check_failed: "Son deneme başarısız oldu.",
  no_auto_test: AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE,
  provider_ok: "{system} anahtarı çalışıyor.",
  provider_rejected: "{system} anahtarı kabul etmedi (HTTP {status}): anahtar yanlış, silinmiş veya süresi dolmuş.",
  provider_forbidden_account:
    "{system} anahtarı tanıdı ama hesap bilgisini okuma izni yok (HTTP {status}). Anahtara account → read iznini ekle.",
  provider_rate_limited: "{system} çok fazla istek aldı (HTTP 429); biraz sonra tekrar dene.",
  provider_server_error: "{system} şu an hata veriyor (HTTP {status}); biraz sonra tekrar dene.",
  provider_unexpected: "{system} beklenmeyen bir yanıt verdi (HTTP {status}).",
  provider_unreachable: "{system} şu an yanıt vermiyor veya ulaşılamıyor; biraz sonra tekrar dene.",
  token_expired: "{system} anahtarının süresi dolmuş; yeni anahtar gir.",
  token_disabled: "{system} anahtarı kapatılmış; yeni anahtar gir.",
  token_inactive: "{system} anahtarı etkin değil; yeni anahtar gir.",
  key_record_missing: "Anahtar kaydı bulunamadı; anahtarı yenile.",
  key_not_in_env: "Anahtar ajanın ortamında yok; anahtarı yenile.",
  key_binding_missing: "Anahtar bu ajanın ortamına bağlı değil; anahtarı yenile.",
  key_secret_inactive: "Anahtar kaydı kapalı veya silinmiş; anahtarı yenile.",
  key_version_unavailable: "Anahtarın son sürümü kullanılamıyor; anahtarı yenile.",
  key_read_failed: "Anahtar okunamadı; biraz sonra tekrar dene veya anahtarı yenile.",
  bindings_ok: "Gerekli değişkenler ajanın ortamında; sistemin kendisi denenmedi.",
  bindings_missing: "Gerekli değişken ajanın ortamında yok ({names}); anahtarı yenile.",
  revoked_keyed: "İzin kaldırıldı ve anahtar ajanın ortamından çıkarıldı. Anahtarı {system} tarafında da sil.",
  revoked_keyless: "İzin kaldırıldı.",
};

/** Numeric parameters come back as numbers when a stored text is read. */
const NUMERIC_PARAMS = new Set(["status", "days"]);
const PLACEHOLDER = /\{(system|status|names|days)\}/g;

export interface AgentIntegrationMessage {
  code: AgentIntegrationMessageCode;
  params: AgentIntegrationMessageParams | null;
  /** The Turkish text, as stored and returned for older clients. */
  text: string;
}

/** Builds the Turkish text of a code. Missing parameters stay visible as `{name}`. */
export function agentIntegrationMessage(
  code: AgentIntegrationMessageCode,
  params: AgentIntegrationMessageParams | null = null,
): AgentIntegrationMessage {
  const text = TEMPLATES[code].replace(PLACEHOLDER, (whole, name: string) => {
    const value = params?.[name];
    return value === undefined || value === null ? whole : String(value);
  });
  return { code, params: params && Object.keys(params).length > 0 ? params : null, text };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PARSERS: ReadonlyArray<{ code: AgentIntegrationMessageCode; pattern: RegExp }> = (
  Object.entries(TEMPLATES) as Array<[AgentIntegrationMessageCode, string]>
).map(([code, template]) => {
  let source = "";
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    source += escapeRegExp(template.slice(last, match.index));
    const name = match[1]!;
    source += NUMERIC_PARAMS.has(name) ? `(?<${name}>\\d+)` : `(?<${name}>.+?)`;
    last = (match.index ?? 0) + match[0].length;
  }
  source += escapeRegExp(template.slice(last));
  return { code, pattern: new RegExp(`^${source}$`, "s") };
});

/** Reads a stored text back into its code and parameters; null for a text no template wrote. */
export function parseAgentIntegrationMessage(text: string | null | undefined): AgentIntegrationMessage | null {
  if (!text) return null;
  for (const parser of PARSERS) {
    const match = parser.pattern.exec(text);
    if (!match) continue;
    const params: AgentIntegrationMessageParams = {};
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value === undefined) continue;
      params[name] = NUMERIC_PARAMS.has(name) ? Number(value) : value;
    }
    return { code: parser.code, params: Object.keys(params).length > 0 ? params : null, text };
  }
  return null;
}
