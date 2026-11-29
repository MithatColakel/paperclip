import { describe, expect, it } from "vitest";
import { isUniqueViolation, safeErrorCodes } from "../db-errors.js";

// Fork: the codes a log may carry instead of the error itself.
describe("safeErrorCodes", () => {
  it("reads the SQLSTATE from the driver error Drizzle wraps", () => {
    const wrapped = new Error("Failed query: select 1 where id = $1\nparams: claude-acp-authprobe-1");
    (wrapped as { cause?: unknown }).cause = { code: "22P02", message: "invalid input syntax for type uuid" };
    expect(safeErrorCodes(wrapped)).toEqual({ pgCode: "22P02" });
  });

  it("names postgres.js and socket failures as errorCode, not pgCode", () => {
    expect(safeErrorCodes({ code: "CONNECTION_CLOSED" })).toEqual({ errorCode: "CONNECTION_CLOSED" });
    expect(safeErrorCodes({ code: "EPIPE" })).toEqual({ errorCode: "EPIPE" });
    expect(safeErrorCodes({ cause: { code: "ECONNRESET" } })).toEqual({ errorCode: "ECONNRESET" });
    expect(safeErrorCodes({ code: "57014" })).toEqual({ pgCode: "57014" });
  });

  it("keeps no code of any other shape and never reads the message", () => {
    expect(safeErrorCodes({ code: "AKIAIOSFODNN7EXAMPLE", message: "secret" })).toEqual({});
    expect(safeErrorCodes({ code: "sk-live-123", cause: { code: 42 } })).toEqual({});
    expect(safeErrorCodes(new Error("password=hunter2"))).toEqual({});
    expect(safeErrorCodes(null)).toEqual({});
    const hostile = { get code() { throw new Error("boom"); } };
    expect(safeErrorCodes(hostile)).toEqual({});
  });
});

const CONSTRAINT = "issues_open_routine_execution_uq";

describe("isUniqueViolation", () => {
  it("matches a bare postgres.js unique violation", () => {
    expect(isUniqueViolation({ code: "23505", constraint_name: CONSTRAINT }, CONSTRAINT)).toBe(true);
  });

  it("matches the node-postgres constraint field", () => {
    expect(isUniqueViolation({ code: "23505", constraint: CONSTRAINT }, CONSTRAINT)).toBe(true);
  });

  it("matches the error Drizzle wraps around the driver failure", () => {
    const wrapped = new Error("Failed query: update \"issues\" set \"execution_run_id\" = $1");
    (wrapped as { cause?: unknown }).cause = { code: "23505", constraint_name: CONSTRAINT };
    expect(isUniqueViolation(wrapped, CONSTRAINT)).toBe(true);
  });

  it("falls back to the driver message when the constraint name is not surfaced", () => {
    expect(isUniqueViolation({
      cause: {
        code: "23505",
        message: `duplicate key value violates unique constraint "${CONSTRAINT}"`,
      },
    }, CONSTRAINT)).toBe(true);
  });

  it("matches any unique violation when no constraint is named", () => {
    expect(isUniqueViolation({ cause: { code: "23505" } })).toBe(true);
  });

  it("ignores a unique violation on a different constraint", () => {
    expect(isUniqueViolation({ cause: { code: "23505", constraint_name: "issues_identifier_idx" } }, CONSTRAINT))
      .toBe(false);
  });

  it("ignores errors that are not unique violations", () => {
    expect(isUniqueViolation({ cause: { code: "23503", constraint_name: CONSTRAINT } }, CONSTRAINT)).toBe(false);
    expect(isUniqueViolation(new Error("boom"), CONSTRAINT)).toBe(false);
    expect(isUniqueViolation(null, CONSTRAINT)).toBe(false);
    expect(isUniqueViolation(undefined, CONSTRAINT)).toBe(false);
  });

  it("stops walking a self-referential cause chain", () => {
    const looped: { cause?: unknown } = {};
    looped.cause = looped;
    expect(isUniqueViolation(looped, CONSTRAINT)).toBe(false);
  });
});
