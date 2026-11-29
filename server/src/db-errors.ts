const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const MAX_CAUSE_DEPTH = 4;

/**
 * Recognizes a Postgres unique-constraint violation (SQLSTATE 23505).
 *
 * Drizzle wraps driver failures in its own `Failed query: ...` error, so the
 * Postgres error that carries the code and the constraint name is reachable
 * only through `cause` — inspecting the thrown error directly misses it. The
 * constraint name itself lands on `constraint_name` under postgres.js and on
 * `constraint` under node-postgres, and is not always surfaced at all, so fall
 * back to the driver message.
 */
export function isUniqueViolation(error: unknown, constraintName?: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current && typeof current === "object"; depth += 1) {
    const candidate = current as {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (candidate.code === UNIQUE_VIOLATION) {
      if (!constraintName) return true;
      const constraint = candidate.constraint ?? candidate.constraint_name;
      if (constraint === constraintName) return true;
      if (typeof candidate.message === "string" && candidate.message.includes(constraintName)) return true;
    }
    current = candidate.cause;
  }
  return false;
}

// Fork: codes postgres.js raises itself (src/errors.js and connection.js, 3.4.x).
const POSTGRES_JS_CODES = new Set([
  "CONNECTION_CLOSED", "CONNECTION_DESTROYED", "CONNECTION_ENDED", "CONNECTION_RELEASED",
  "CONNECT_TIMEOUT", "COPY_IN_PROGRESS", "MAX_PARAMETERS_EXCEEDED", "MESSAGE_NOT_SUPPORTED",
  "NOT_TAGGED_CALL", "SASL_SIGNATURE_MISMATCH", "UNDEFINED_VALUE", "UNSAFE_TRANSACTION",
]);
const SQLSTATE = /^(?=.*[0-9])[0-9A-Z]{5}$/;
const NODE_ERRNO = /^E[A-Z]{2,15}(?:_[A-Z]{2,10})?$/;

/**
 * Fork: the safe codes of a failure, for logs that must not carry the error
 * itself (Drizzle copies a query's parameters into its message, and a cause or
 * stack can hold a credential). `pgCode` is a Postgres SQLSTATE such as 22P02
 * or 57014; `errorCode` is a postgres.js code (CONNECTION_CLOSED,
 * CONNECT_TIMEOUT…) or a Node socket errno (ECONNRESET, EPIPE…). Only `code`
 * fields are read, along the same `cause` chain as the helpers above, and only
 * values of those fixed shapes are kept; anything else, or an unreadable
 * error, yields no field.
 */
export function safeErrorCodes(error: unknown): { pgCode?: string; errorCode?: string } {
  const codes: { pgCode?: string; errorCode?: string } = {};
  try {
    let current: unknown = error;
    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current && typeof current === "object"; depth += 1) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === "string") {
        if (SQLSTATE.test(code)) codes.pgCode ??= code;
        else if (POSTGRES_JS_CODES.has(code) || NODE_ERRNO.test(code)) codes.errorCode ??= code;
      }
      current = (current as { cause?: unknown }).cause;
    }
  } catch {
    // An unreadable error keeps no code.
  }
  return codes;
}

/**
 * Recognizes a Postgres foreign-key-constraint violation (SQLSTATE 23503).
 *
 * A delete that leaves an orphan reference raises this code. Drizzle wraps the
 * driver failure in its own `Failed query: ...` error, so the Postgres error
 * that carries the code is reachable only through `cause`. This helper walks
 * the `cause` chain, the same way `isUniqueViolation` does.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === FOREIGN_KEY_VIOLATION) return true;
    current = candidate.cause;
  }
  return false;
}
