import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import {
  AI_ACCOUNT_AUTO_ORDER_MAX_ACCOUNTS,
  type CompanyAiAccountOption,
  type CompanyAiAccountOrderResponse,
} from "@paperclipai/shared";
import { aiAccountPoolApi, aiAccountPoolKeys, invalidateAiAccountPoolQueries } from "@/api/ai-account-pool";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AI_ACCOUNT_BINDING_STATE_TEXT,
  AUTO_ORDER_OPTION_LABEL,
  NO_USAGE_CAP_TEXT,
  POOL_CREDENTIAL_TYPE_LABELS,
  USAGE_CAP_FIELD_HINT,
  aiAccountPoolErrorMessage,
  aiAccountStateDisplay,
  effectiveUsageCap,
  parseUsageCapInput,
  usageCapText,
} from "@/lib/ai-account-pool";
import { cn } from "@/lib/utils";
import { AiAccountStateBadge } from "./AccountSelect";
import { ownerLine } from "./CompanyAccountsPanel";
import { ProviderQuotaMeter } from "./ProviderQuotaMeter";

/** Why an account in the order no longer shows here, and what saving does with it. */
const UNAVAILABLE_IN_ORDER_TEXT =
  "It is paused or switched off, reserved for other projects, or its owner is no longer a member here, so it serves no agent. Saving the order drops it.";

function followersText(count: number): string {
  if (count <= 0) return "No agent follows this order yet.";
  return count === 1 ? "1 agent follows this order." : `${count} agents follow this order.`;
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function moved(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  next.splice(to, 0, id!);
  return next;
}

export interface AutoOrderPanelProps {
  companyId: string;
  /** `GET /companies/:id/ai-account-order`. */
  order: CompanyAiAccountOrderResponse;
  /** The company's eligible accounts (`GET /companies/:id/ai-accounts`); undefined while they load. */
  accounts: readonly CompanyAiAccountOption[] | undefined;
  /** Why the accounts could not load, if they could not. */
  accountsError?: unknown;
  now?: Date;
}

/**
 * Fork (owner decision 2026-12-02): the company's automatic account order on
 * the Claude accounts page. Agents that follow it run on the first account
 * here that is neither at its limit nor at its owner's usage cap; the server
 * moves them between runs. Each row shows the account's place, owner, state,
 * Claude usage and cap. A company admin reorders, removes and adds accounts
 * and saves the whole order at once; everyone else reads it. An account's
 * owner sets its usage cap in place (the cap is the owner's, wherever the
 * account runs).
 */
export function AutoOrderPanel({ companyId, order, accounts, accountsError, now }: AutoOrderPanelProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string[] | null>(null);
  const save = useMutation({
    mutationFn: (accountIds: string[]) => aiAccountPoolApi.setCompanyOrder(companyId, { accountIds }),
    onSuccess: (response) => {
      queryClient.setQueryData(aiAccountPoolKeys.companyOrder(companyId), response);
      setDraft(null);
    },
    onSettled: () => invalidateAiAccountPoolQueries(queryClient),
  });

  const byId = useMemo(() => new Map((accounts ?? []).map((account) => [account.id, account])), [accounts]);
  const ids = draft ?? order.accountIds;
  const changed = draft !== null && !sameOrder(draft, order.accountIds);
  const canChange = order.canChange;
  const notInOrder = (accounts ?? []).filter((account) => !ids.includes(account.id));
  const full = ids.length >= AI_ACCOUNT_AUTO_ORDER_MAX_ACCOUNTS;

  function edit(next: string[]) {
    save.reset();
    setDraft(next);
  }

  if (accounts === undefined) {
    return accountsError ? (
      <p role="alert" className="text-sm text-destructive">
        Could not load this company's Claude accounts. {aiAccountPoolErrorMessage(accountsError)}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p data-testid="auto-order-followers">{followersText(order.autoAgentCount)}</p>
        {canChange && order.accountIds.length > 0 ? (
          <p>To put an agent on it, choose “{AUTO_ORDER_OPTION_LABEL}” for the agent under Agent assignments.</p>
        ) : null}
        {!canChange ? <p>Only a company admin can change the order.</p> : null}
      </div>

      {ids.length > 0 ? (
        <ol className="divide-y divide-border rounded-md border border-border" aria-label="Automatic account order">
          {ids.map((id, index) => (
            <OrderRow
              key={id}
              id={id}
              position={index + 1}
              account={byId.get(id) ?? null}
              canChange={canChange}
              busy={save.isPending}
              first={index === 0}
              last={index === ids.length - 1}
              onMove={(offset) => edit(moved(ids, index, index + offset))}
              onRemove={() => edit(ids.filter((entry) => entry !== id))}
              now={now}
            />
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">
          {canChange
            ? "No account is in the order yet. Add the accounts below, first choice first."
            : "No account is in the order yet. A company admin sets it."}
        </p>
      )}

      {canChange && changed && ids.length === 0 && order.autoAgentCount > 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {followersText(order.autoAgentCount)} Give them a fixed account before you empty the order.
        </p>
      ) : null}

      {canChange && notInOrder.length > 0 ? (
        <div className="space-y-2" role="region" aria-label="Not in the order">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-muted-foreground">Not in the order</p>
            {full ? (
              <p className="text-xs text-muted-foreground">
                The order holds at most {AI_ACCOUNT_AUTO_ORDER_MAX_ACCOUNTS} accounts. Remove one to add another.
              </p>
            ) : null}
          </div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {notInOrder.map((account) => (
              <li key={account.id} aria-label={account.label} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <AccountSummary account={account} now={now} />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={full || save.isPending}
                  aria-label={`Add ${account.label} to the order`}
                  onClick={() => edit([...ids, account.id])}
                >
                  <Plus aria-hidden="true" />
                  Add
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {aiAccountPoolErrorMessage(save.error)}
        </p>
      ) : null}

      {canChange ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!changed || save.isPending}
            onClick={() => {
              save.reset();
              setDraft(null);
            }}
          >
            Discard changes
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            {changed ? <span className="text-xs text-muted-foreground">Agents follow the saved order until you save.</span> : null}
            <Button
              type="button"
              size="sm"
              disabled={!changed || save.isPending}
              // An account no longer available here cannot be saved; its row says that saving drops it.
              onClick={() => save.mutate(ids.filter((id) => byId.has(id)))}
            >
              {save.isPending ? "Saving…" : "Save order"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** An account's name, type, state, owner and plan, as the other account lists show them. */
function AccountSummary({ account, now }: { account: CompanyAiAccountOption; now?: Date }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="truncate text-sm font-medium">{account.label}</span>
        <Badge variant="outline">{POOL_CREDENTIAL_TYPE_LABELS[account.credentialType]}</Badge>
        <AiAccountStateBadge display={aiAccountStateDisplay(account, now)} />
      </div>
      <p className="text-xs text-muted-foreground">{[ownerLine(account), account.plan].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

function OrderRow({
  id,
  position,
  account,
  canChange,
  busy,
  first,
  last,
  onMove,
  onRemove,
  now,
}: {
  id: string;
  position: number;
  /** Null for an account that is no longer available in this company. */
  account: CompanyAiAccountOption | null;
  canChange: boolean;
  busy: boolean;
  first: boolean;
  last: boolean;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
  now?: Date;
}) {
  const label = account?.label ?? AI_ACCOUNT_BINDING_STATE_TEXT.account_unavailable;
  return (
    <li aria-label={label} data-order-position={position} data-account-id={id} className="space-y-2 px-3 py-3">
      <div className="flex items-start gap-3">
        <span className="w-5 shrink-0 pt-0.5 text-right font-mono text-xs tabular-nums text-muted-foreground">{position}</span>
        <div className="min-w-0 flex-1">
          {account ? (
            <AccountSummary account={account} now={now} />
          ) : (
            <div className="space-y-0.5">
              <p className="text-sm font-medium">{label}</p>
              <p className="text-xs text-muted-foreground">{UNAVAILABLE_IN_ORDER_TEXT}</p>
            </div>
          )}
        </div>
        {canChange ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={first || busy}
              aria-label={`Move ${label} up`}
              title="Move up"
              onClick={() => onMove(-1)}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={last || busy}
              aria-label={`Move ${label} down`}
              title="Move down"
              onClick={() => onMove(1)}
            >
              <ArrowDown aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              aria-label={`Remove ${label} from the order`}
              title="Remove from the order"
              onClick={onRemove}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
      {account ? (
        <div className="space-y-2 pl-8">
          {account.ownedByMe ? (
            // Keyed by the saved cap, so a cap saved anywhere shows here.
            <UsageCapEditor key={`${account.id}:${account.usageCapPercent ?? "none"}`} account={account} />
          ) : (
            <p className="text-xs text-muted-foreground" data-usage-cap="">
              Usage cap: {usageCapText(account.usageCapPercent)}
            </p>
          )}
          {account.credentialType === "subscription" || account.providerQuota ? (
            <ProviderQuotaMeter quota={account.providerQuota} now={now} usageCapPercent={account.usageCapPercent} />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The owner's usage cap of their own account, saved at once with its own button. */
function UsageCapEditor({ account }: { account: CompanyAiAccountOption }) {
  const queryClient = useQueryClient();
  const saved = effectiveUsageCap(account.usageCapPercent);
  const [text, setText] = useState(saved === null ? "" : String(saved));
  const save = useMutation({
    mutationFn: (usageCapPercent: number | null) => aiAccountPoolApi.update(account.id, { usageCapPercent }),
    onSettled: () => invalidateAiAccountPoolQueries(queryClient),
  });
  const parsed = parseUsageCapInput(text);
  const changed = parsed.ok && parsed.value !== saved;
  const inputId = `auto-order-cap-${account.id}`;
  const hintId = `${inputId}-hint`;
  // Quiet while nothing is typed: what a cap does shows once the owner changes it.
  const hint = !parsed.ok ? parsed.error : changed ? USAGE_CAP_FIELD_HINT : null;

  return (
    <div className="space-y-1" data-usage-cap="">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!parsed.ok || !changed || save.isPending) return;
          save.reset();
          save.mutate(parsed.value);
        }}
      >
        <Label htmlFor={inputId} className="text-xs font-normal text-muted-foreground">Usage cap</Label>
        <Input
          id={inputId}
          inputMode="numeric"
          autoComplete="off"
          className="h-7 w-20"
          placeholder="No cap"
          maxLength={4}
          value={text}
          disabled={save.isPending}
          aria-invalid={!parsed.ok}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => setText(event.target.value)}
        />
        <span className="text-xs text-muted-foreground" aria-hidden="true">%</span>
        <Button type="submit" variant="outline" size="xs" disabled={!changed || save.isPending}>
          {save.isPending ? "Saving…" : "Save cap"}
        </Button>
        {parsed.ok && parsed.value === null ? (
          <span className="text-xs text-muted-foreground">{NO_USAGE_CAP_TEXT}</span>
        ) : null}
      </form>
      {hint ? (
        <p id={hintId} className={cn("text-xs", parsed.ok ? "text-muted-foreground" : "text-destructive")}>
          {hint}
        </p>
      ) : null}
      {save.error ? (
        <p role="alert" className="text-xs text-destructive">
          {aiAccountPoolErrorMessage(save.error)}
        </p>
      ) : null}
    </div>
  );
}
