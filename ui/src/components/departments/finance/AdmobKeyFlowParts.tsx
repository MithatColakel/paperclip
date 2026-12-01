import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check } from "lucide-react";
import {
  BUSINESS_ADMOB_OAUTH_SCOPE,
  BUSINESS_ADMOB_REPORT_TIME_ZONE,
  formatCurrencyCents,
  type BusinessAdmobTestPass,
  type BusinessGoogleOauthResult,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { CopyButton, ErrorNote, ToneBox } from "./FinanceBits";
import {
  admobCredentialsLookValid,
  admobCredentialsRefused,
  isGoogleAuthorizationUrl,
  isGoogleClientId,
  reportZoneLabel,
} from "./admob-digitalocean-model";
import { financeErrorCode, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance) AdMob/DigitalOcean: the AdMob parts of "Anahtar girişi" (`SourceKeyFlowPage`, doc §8.10). The owner
 * brings their own Google Cloud web client: the screen shows the one redirect URI it must list, takes the client id and
 * secret and sends the browser to Google ("Google'a bağlan"); Google's callback stores the credentials in the vault and
 * comes back with `?google=<result>`. Without an https public address the owner pastes the credentials JSON instead
 * (`connect`). The client secret and the pasted JSON live only in their inputs until they are sent, like a key.
 */

/** Where the browser goes for Google's sign-in (a seam, so tests watch the address instead of leaving the page). */
export const admobBrowser = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

class UnexpectedGoogleUrl extends Error {}
class PasteShapeInvalid extends Error {}

const FIELD_CLASS =
  "rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

export interface AdmobKeyStep {
  /** The redirect URI the Google web client must list (or why there is none), shown under step 1's lines. */
  redirectBox: ReactNode;
  /** The key step's second option: Google's sign-in, or pasting the credentials where it cannot run. */
  freshLabel: ReactNode;
  freshDetails: ReactNode;
  /** The footer's primary action while that option is chosen. */
  submitLabel: string;
  canSubmit: boolean;
  submit: () => void;
  /** Why the last attempt failed, said in the key step. */
  errorNote: ReactNode;
}

/**
 * The AdMob key step. `enabled`: an AdMob source whose flow shows steps 1 or 2 (the redirect URI is read then);
 * `active`: the second option is chosen in step 2 (leaving it forgets what was typed); `onSaved`: pasted credentials
 * were stored, so the flow moves on to "Dene".
 */
export function useAdmobKeyStep({
  companyId,
  source,
  enabled,
  active,
  onSaved,
}: {
  companyId: string;
  source: BusinessSourceView;
  enabled: boolean;
  active: boolean;
  onSaved: () => void;
}): AdmobKeyStep {
  const { t } = useForkTranslation();
  const labelId = useId();
  const clientIdId = useId();
  const clientIdErrorId = useId();
  const secretId = useId();
  const helpId = useId();
  const pasteHelpId = useId();
  const infoQuery = useQuery({
    queryKey: queryKeys.businessFinance.googleOauth(companyId, source.id),
    queryFn: () => businessFinanceApi.googleOauthInfo(companyId, source.id),
    enabled,
  });
  const info = infoQuery.data ?? null;
  const pasteMode = info?.available === false;
  const [clientId, setClientId] = useState("");
  // The secret and the pasted JSON live only in their inputs until they are sent: never in state, a cache or a log.
  const secretInput = useRef<HTMLInputElement>(null);
  const pasteInput = useRef<HTMLTextAreaElement>(null);
  const [hasSecret, setHasSecret] = useState(false);
  const [hasPaste, setHasPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Leaving the option or the step unmounts its fields, and the typed values with them.
  useEffect(() => {
    if (!active) {
      setHasSecret(false);
      setHasPaste(false);
    }
  }, [active]);

  const typedClientId = clientId.trim();
  const clientIdValid = isGoogleClientId(typedClientId);
  const clientIdMalformed = typedClientId !== "" && !clientIdValid;

  const startGoogle = async () => {
    const input = secretInput.current;
    const clientSecret = input?.value.trim() ?? "";
    // Cleared at once: the secret is sent and kept nowhere else.
    if (input) input.value = "";
    setHasSecret(false);
    if (!clientIdValid || !clientSecret) return;
    setBusy(true);
    setError(null);
    try {
      const result = await businessFinanceApi.startGoogleOauth(companyId, source.id, { clientId: typedClientId, clientSecret });
      if (!isGoogleAuthorizationUrl(result.authorizationUrl)) throw new UnexpectedGoogleUrl();
      // The page leaves for Google; the button stays busy until it does.
      admobBrowser.assign(result.authorizationUrl);
    } catch (failure) {
      setError(failure);
      setBusy(false);
      // No https public address after all: the screen offers the paste instead.
      if (financeErrorCode(failure) === "oauth_public_url_missing") void infoQuery.refetch();
    }
  };

  const savePaste = async () => {
    const input = pasteInput.current;
    const value = input?.value.trim() ?? "";
    if (!value) return;
    // A paste of another form stays in its field to be fixed; nothing is sent.
    if (!admobCredentialsLookValid(value)) {
      setError(new PasteShapeInvalid());
      return;
    }
    if (input) input.value = "";
    setHasPaste(false);
    setBusy(true);
    setError(null);
    try {
      await businessFinanceApi.connect(companyId, source.id, { credentials: { value } });
      onSaved();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const redirectBox = !enabled ? null : infoQuery.isError ? (
    <ErrorNote>{t("financeAdmob.key.redirect.loadError", { reason: financeErrorText(infoQuery.error, t) })}</ErrorNote>
  ) : !info ? (
    <p role="status" className="text-(length:--text-compact) text-muted-foreground">
      {t("financeAdmob.key.redirect.loading")}
    </p>
  ) : !info.available || !info.redirectUri ? (
    <p data-finance-google-redirect="missing" className="text-(length:--text-compact) leading-relaxed text-foreground">
      {t("financeAdmob.key.redirect.missing")}
    </p>
  ) : (
    <div data-finance-google-redirect="" className="flex flex-col items-start gap-1.5 rounded-lg border border-border bg-background px-3 py-2.5">
      <span className="text-xs font-medium text-muted-foreground">{t("financeAdmob.key.redirect.label")}</span>
      <code className="break-all font-mono text-(length:--text-compact) text-foreground">{info.redirectUri}</code>
      <CopyButton text={info.redirectUri} />
    </div>
  );

  const googleDetails = (
    <div className="flex flex-col gap-3" data-finance-google-fields="">
      {redirectBox}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={clientIdId} className="text-(length:--text-compact) font-medium text-foreground">
          {t("financeAdmob.key.s2.clientId")}
        </label>
        <Input
          id={clientIdId}
          value={clientId}
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("financeAdmob.key.s2.clientIdPlaceholder")}
          aria-invalid={clientIdMalformed || undefined}
          aria-describedby={clientIdMalformed ? clientIdErrorId : undefined}
          onChange={(event) => {
            setClientId(event.target.value);
            setError(null);
          }}
        />
        {clientIdMalformed ? (
          <ErrorNote id={clientIdErrorId} className="text-xs">
            {t("financeAdmob.key.s2.clientIdInvalid")}
          </ErrorNote>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={secretId} className="text-(length:--text-compact) font-medium text-foreground">
          {t("financeAdmob.key.s2.clientSecret")}
        </label>
        <input
          ref={secretInput}
          id={secretId}
          type="password"
          name="business-finance-google-client-secret"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          aria-describedby={helpId}
          placeholder={t("financeAdmob.key.s2.clientSecretPlaceholder")}
          onInput={(event) => {
            setHasSecret(event.currentTarget.value.trim().length > 0);
            setError(null);
          }}
          className={`h-10 ${FIELD_CLASS}`}
        />
      </div>
      <span id={helpId} className="text-xs leading-relaxed text-muted-foreground">
        {t("financeAdmob.key.s2.googleHelp")}
      </span>
    </div>
  );

  const pasteDetails = (
    <div className="flex flex-col gap-2.5" data-finance-google-paste="">
      <p className="text-(length:--text-compact) leading-relaxed text-foreground">{t("financeAdmob.key.s2.pasteIntro")}</p>
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-(length:--text-compact) leading-relaxed text-foreground">
        <li>{t("financeAdmob.key.s2.paste1")}</li>
        <li>{t("financeAdmob.key.s2.paste2")}</li>
        <li>{t("financeAdmob.key.s2.paste3", { scope: info?.scope || BUSINESS_ADMOB_OAUTH_SCOPE })}</li>
        <li>{t("financeAdmob.key.s2.paste4")}</li>
      </ol>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("financeAdmob.key.s2.paste5")}</p>
      <textarea
        ref={pasteInput}
        name="business-finance-admob-credentials"
        rows={4}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        aria-labelledby={labelId}
        aria-describedby={pasteHelpId}
        placeholder={t("financeAdmob.key.s2.pastePlaceholder")}
        onInput={(event) => {
          setHasPaste(event.currentTarget.value.trim().length > 0);
          setError(null);
        }}
        className={`min-h-24 py-2 font-mono ${FIELD_CLASS}`}
      />
      <span id={pasteHelpId} className="text-xs leading-relaxed text-muted-foreground">
        {t("financeAdmob.key.s2.pasteHelp")}
      </span>
    </div>
  );

  const errorText =
    error === null
      ? null
      : error instanceof UnexpectedGoogleUrl
        ? t("financeAdmob.key.s2.urlUnexpected")
        : error instanceof PasteShapeInvalid || admobCredentialsRefused(error)
          ? t("financeAdmob.key.s2.pasteInvalid")
          : financeErrorText(error, t);

  return {
    redirectBox,
    freshLabel: <span id={labelId}>{t(pasteMode ? "financeAdmob.key.s2.paste" : "financeAdmob.key.s2.google")}</span>,
    freshDetails: pasteMode ? pasteDetails : googleDetails,
    submitLabel: pasteMode
      ? t(busy ? "finance.key.s2.saving" : "finance.key.s2.save")
      : t(busy ? "financeAdmob.key.s2.connecting" : "financeAdmob.key.s2.connect"),
    canSubmit: !busy && (pasteMode ? hasPaste : info?.available === true && clientIdValid && hasSecret),
    submit: () => void (pasteMode ? savePaste() : startGoogle()),
    errorNote: errorText ? <ErrorNote>{errorText}</ErrorNote> : null,
  };
}

/** A passing "Dene" of an AdMob source: the app, its currency, yesterday's (Los Angeles) estimated earnings, its days. */
export function AdmobTestPass({ result }: { result: BusinessAdmobTestPass }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const rows: Array<[string, string]> = [
    ["app", result.appName ? `${result.appName} (${result.appId})` : result.appId],
    ["currency", result.currency],
    ["earnings", formatCurrencyCents(result.earningsCents, result.currency, { locale: fmt.locale })],
    ["days", fmt.count(result.daysWithData)],
  ];
  return (
    <ToneBox tone="ok" role="status" data-finance-test="ok" data-finance-test-kind="admob" className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Check aria-hidden="true" className="size-4 shrink-0" />
        {t("finance.key.s3.okTitle")}
      </span>
      <div className="max-w-md overflow-hidden rounded-lg border border-border bg-background text-foreground">
        <div className="bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          {t("financeAdmob.key.s3.okDay", {
            day: fmt.day(result.day),
            zone: reportZoneLabel(result.timeZone || BUSINESS_ADMOB_REPORT_TIME_ZONE),
          })}
        </div>
        {rows.map(([key, value]) => (
          <div key={key} className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm">
            <span>{t(`financeAdmob.key.s3.${key}`)}</span>
            <span className="min-w-0 break-all text-right font-semibold tabular-nums">{value}</span>
          </div>
        ))}
      </div>
      <span className="text-(length:--text-compact) text-foreground">{t("financeAdmob.key.s3.okNote")}</span>
    </ToneBox>
  );
}

/**
 * Where "Google'a bağlan" ended (`?google=<result>`, read once by the page and dropped from the address): the key was
 * saved ("Dene" next), or why nothing was.
 */
export function GoogleOauthNotice({ result }: { result: BusinessGoogleOauthResult }) {
  const { t } = useForkTranslation();
  const ok = result === "connected";
  return (
    <ToneBox
      tone={ok ? "ok" : "danger"}
      role={ok ? "status" : "alert"}
      data-finance-google={result}
      className="flex items-start gap-2 px-3.5 py-3 text-sm"
    >
      {ok ? (
        <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : (
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      )}
      <span className="min-w-0 text-foreground">{t(`financeAdmob.google.${result}`)}</span>
    </ToneBox>
  );
}
