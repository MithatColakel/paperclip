/**
 * Fork (finance): money fields at the response edge (doc/business-finance.md §3.1, §6.1; phase-1b follow-up folded into
 * phase 2, 2026-11-29).
 *
 * Every amount a finance route sends is a cents string in the one canonical form of the shared money module:
 * `normalizeCents` (`packages/shared/src/money.ts`), the normalizer the request schemas already apply on the way in
 * (`businessCentsSchema`). Most values come out of `numeric(24,7)` columns or the shared §4 rules and are canonical
 * already; this edge also catches the rest: amounts stored in jsonb by an older build (card evidence, link details,
 * expected effects), a hand-written `"0"`, or a SQL expression with another scale. A field is money by its name, the
 * API's naming rule: `cents`, `…Cents` or `…CentsPerDay`. Only strings that read as a decimal number are rewritten;
 * null, numbers, booleans, ratios, percents, rates and every other key keep their value.
 *
 * `businessFinanceMoneyResponses` wraps `res.json` once per response (a second install on the same request is a no-op),
 * so a router-level install covers success bodies and the error handler's refusals alike. The main finance router
 * installs it on both finance roots, and every other company and `/me` finance router installs it on its own paths too
 * (decision 1 of the phase-2 integration, 2026-11-29), so no route depends on the mount order in `app.ts`
 * (`business-finance-money-coverage.test.ts` checks every router file). The signed device router is the one exception:
 * its bodies carry no money field (counts, days, keys) and its ingest answer must echo the kit's window exactly (§9.6).
 */
import type { NextFunction, Request, Response } from "express";
import { normalizeCents } from "@paperclipai/shared";

/** `cents`, `amountCents`, `spentCents`, `paceCentsPerDay`, … (the API's names for amounts, §3.1). */
const MONEY_KEY = /^(?:cents|[A-Za-z0-9]*Cents(?:PerDay)?)$/;
/** A decimal number as text (signed, any scale): what a cents value looks like before normalization. */
const DECIMAL_TEXT = /^\s*[+-]?\d+(?:\.\d+)?\s*$/;

export function isBusinessMoneyKey(key: string): boolean {
  return MONEY_KEY.test(key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizedMoney(value: string): string {
  if (!DECIMAL_TEXT.test(value)) return value;
  try {
    return normalizeCents(value.trim());
  } catch {
    // Out of numeric(24,7) range or otherwise unreadable: sent as it is, never dropped.
    return value;
  }
}

/**
 * A copy of a JSON body with every money field in the canonical cents form (`normalizeCents`). Arrays and plain
 * objects are walked at any depth; dates, buffers and other objects are returned as they are (`res.json` serializes
 * them itself).
 */
export function normalizeBusinessMoneyFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => normalizeBusinessMoneyFields(item)) as unknown as T;
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    out[key] = typeof field === "string" && isBusinessMoneyKey(key) ? normalizedMoney(field) : normalizeBusinessMoneyFields(field);
  }
  return out as T;
}

const WRAPPED = Symbol.for("paperclip.businessFinance.moneyResponses");

/** Router middleware: this response's `res.json` sends its money fields normalized (installed at most once). */
export function businessFinanceMoneyResponses(_req: Request, res: Response, next: NextFunction): void {
  const marked = res as Response & { [WRAPPED]?: true };
  if (!marked[WRAPPED]) {
    marked[WRAPPED] = true;
    const send = res.json.bind(res);
    res.json = ((body?: unknown) => send(normalizeBusinessMoneyFields(body))) as Response["json"];
  }
  next();
}
