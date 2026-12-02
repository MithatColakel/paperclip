import { useMemo } from "react";
import type { AiAccountState, CompanyAiAccountOption, SetAgentAiAccount } from "@paperclipai/shared";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import {
  AI_ACCOUNT_BINDING_STATE_TEXT,
  AI_CONNECTION_SELECT_VALUE,
  AUTO_ORDER_SELECT_VALUE,
  DEVICE_LOGIN_SELECT_VALUE,
  POOL_BADGE_TONE_CLASS,
  POOL_CREDENTIAL_TYPE_LABELS,
  accountSelectKey,
  accountSelectSelection,
  aiAccountStateDisplay,
  autoOrderBindingLabel,
  buildAccountSelectGroups,
  type AccountSelectOption,
  type AccountSelectValue,
  type AiAccountLimitDisplayInput,
  type AiAccountStateDisplay,
} from "@/lib/ai-account-pool";
import { cn } from "@/lib/utils";

/** Fork: an account's state as a badge (`Active`, `Limited until 18:00`, `Signed out`, …). */
export function AiAccountStateBadge({ display, className }: { display: AiAccountStateDisplay; className?: string }) {
  return (
    <Badge
      variant="outline"
      data-account-state={display.state}
      className={cn("font-normal", POOL_BADGE_TONE_CLASS[display.tone], className)}
    >
      {display.label}
    </Badge>
  );
}

/** The `data-account-option` of a choice: the account's id, or what the choice is. */
const CHOICE_OPTION_IDS: Record<string, string> = {
  [DEVICE_LOGIN_SELECT_VALUE]: "device-login",
  [AUTO_ORDER_SELECT_VALUE]: "auto-order",
  [AI_CONNECTION_SELECT_VALUE]: "ai-connection",
};

function AccountOptionRow({ option }: { option: AccountSelectOption }) {
  const account = option.account;
  return (
    <span
      className="flex min-w-0 flex-1 flex-col gap-0.5"
      data-account-option={account?.id ?? CHOICE_OPTION_IDS[option.value] ?? option.value}
      data-disabled-reason={option.disabledReason ?? undefined}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate">{option.label}</span>
        {option.stateDisplay ? <AiAccountStateBadge display={option.stateDisplay} /> : null}
      </span>
      {account ? (
        <span className="truncate text-xs text-muted-foreground" data-account-option-meta="">
          {[option.ownerText, account.plan, POOL_CREDENTIAL_TYPE_LABELS[account.credentialType]].filter(Boolean).join(" · ")}
        </span>
      ) : option.description ? (
        // What a choice that is not an account means: it wraps, so it is read in full.
        <span className="text-xs text-muted-foreground" data-account-option-description="">{option.description}</span>
      ) : null}
      {option.disabledReason ? (
        <span className="text-xs text-muted-foreground">{option.disabledReason}</span>
      ) : option.warning ? (
        <span className="text-xs text-amber-700 dark:text-amber-300">{option.warning}</span>
      ) : null}
    </span>
  );
}

export interface AccountSelectProps {
  /** Accounts eligible in the agent's company (`GET /companies/:id/ai-accounts?agentId=`). */
  options: readonly CompanyAiAccountOption[];
  /** The caller is a company admin and may choose any eligible account. */
  canBindAny: boolean;
  value: AccountSelectValue;
  /** Receives the body for `PUT /agents/:id/ai-account`. */
  onChange: (selection: SetAgentAiAccount) => void;
  /**
   * Also offer "Automatic (account order)": pass `offersAutoOrder(...)`, true
   * for a company admin while the company has an automatic order, and for
   * anyone while the agent follows it. Only a company admin may choose it.
   */
  includeAutoOrder?: boolean;
  /**
   * The account an agent on the automatic order runs on now (with its limit
   * and cap, when known): the trigger reads "Automatic · now Team Max", with
   * the account's state.
   */
  autoOrderAccount?: ({ label: string; state: AiAccountState } & AiAccountLimitDisplayInput) | null;
  /** Also offer the device's own login. */
  includeDeviceLogin?: boolean;
  /**
   * The caller may switch the agent to the device's own login; defaults to
   * `canBindAny`. For a caller who is not a company admin, pass
   * `canChooseDeviceLogin({ canBindAny, binding })`: an owner may do it only
   * while the agent is bound to one of their own accounts.
   */
  canSetDeviceLogin?: boolean;
  /**
   * The agent's AI connection while the agent has no selection, e.g.
   * "Responsible user's connection". It is listed only then, and selected
   * with `value: { mode: "ai_connection" }`; picking it saves nothing.
   */
  currentAiConnection?: { label: string } | null;
  /** Also show the chosen account's state while it is active; any other state always shows. */
  showActiveState?: boolean;
  disabled?: boolean;
  loading?: boolean;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
  disablePortal?: boolean;
  now?: Date;
}

/**
 * Fork: picks an agent's Claude account. Accounts already on the agent's
 * device come first (they take no new slot), then the others; each shows its
 * state, and an account or a device login this caller cannot choose stays
 * visible with the reason. Company admins may choose any eligible account,
 * or the company's automatic account order; everyone else only their own.
 * The server stays authoritative.
 */
export function AccountSelect({
  options,
  canBindAny,
  value,
  onChange,
  includeAutoOrder = false,
  autoOrderAccount = null,
  includeDeviceLogin = false,
  canSetDeviceLogin,
  currentAiConnection = null,
  showActiveState = false,
  disabled = false,
  loading = false,
  placeholder = "Choose a Claude account",
  className,
  "aria-label": ariaLabel = "Claude account",
  disablePortal,
  now,
}: AccountSelectProps) {
  const groups = useMemo(
    () => buildAccountSelectGroups({
      options,
      canBindAny,
      includeAutoOrder,
      includeDeviceLogin,
      canSetDeviceLogin,
      currentAiConnection,
      now,
    }),
    [canBindAny, canSetDeviceLogin, currentAiConnection, includeAutoOrder, includeDeviceLogin, now, options],
  );
  const autoOrderState = autoOrderAccount ? aiAccountStateDisplay(autoOrderAccount, now) : null;
  const selectedKey = accountSelectKey(value);
  const knownSelection = selectedKey !== "" && groups.some((group) => group.options.some((option) => option.value === selectedKey));
  const fallbackLabel = value?.mode === "pool_account"
    ? value.accountId && !knownSelection
      ? AI_ACCOUNT_BINDING_STATE_TEXT.account_unavailable
      : "No account chosen"
    : value?.mode === "auto"
      ? autoOrderBindingLabel(autoOrderAccount)
      : placeholder;

  return (
    <SearchableSelect<string, AccountSelectOption>
      value={selectedKey}
      groups={groups}
      onValueChange={(next) => {
        const selection = accountSelectSelection(next);
        if (selection) onChange(selection);
      }}
      placeholder={placeholder}
      searchPlaceholder="Search accounts..."
      emptyMessage="No Claude account is available in this company yet."
      loading={loading}
      loadingMessage="Loading accounts..."
      disabled={disabled}
      className={className}
      triggerAriaLabel={ariaLabel}
      mobileTitle="Claude account"
      disablePortal={disablePortal}
      renderValue={(option) => {
        if (!option) return fallbackLabel;
        // An agent on the automatic order: the account it runs on now, with that account's state.
        const auto = option.value === AUTO_ORDER_SELECT_VALUE;
        const label = auto ? autoOrderBindingLabel(autoOrderAccount) : option.label;
        const state = auto ? autoOrderState : option.stateDisplay;
        return (
          <span className="inline-flex min-w-0 items-center gap-2" data-account-select-value={auto ? "auto-order" : undefined}>
            <span className="min-w-0 truncate">{label}</span>
            {state && (showActiveState || state.state !== "active") ? <AiAccountStateBadge display={state} /> : null}
          </span>
        );
      }}
      renderOption={(option) => <AccountOptionRow option={option} />}
    />
  );
}
