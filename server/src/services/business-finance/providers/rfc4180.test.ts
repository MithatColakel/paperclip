import { describe, expect, it } from "vitest";
import { CsvParseError, parseCsv } from "./rfc4180.js";

/** Fork (finance) AppsFlyer (doc/business-finance.md §8.9): the small RFC 4180 reader of the AppsFlyer reports. */

function reasonOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof CsvParseError ? error.reason : "other";
  }
}

describe("parseCsv (RFC 4180)", () => {
  it("reads CRLF, LF and lone CR records, and adds no record for a final line break", () => {
    expect(parseCsv("a,b\r\nc,d\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("a,b\nc,d")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("a,b\rc,d\r")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("")).toEqual([]);
  });

  it("keeps empty fields, including a trailing one, and reads a blank line as one empty field", () => {
    expect(parseCsv("a,,c\r\n,\r\n")).toEqual([["a", "", "c"], ["", ""]]);
    expect(parseCsv("a,b\r\n\r\nc,d\r\n")).toEqual([["a", "b"], [""], ["c", "d"]]);
  });

  it("reads quoted fields with commas, line breaks and doubled quotes", () => {
    expect(parseCsv('"Örnek, virgüllü",x\r\n"iki\r\nsatır","tırnak ""içinde"""\r\n')).toEqual([
      ["Örnek, virgüllü", "x"],
      ["iki\r\nsatır", 'tırnak "içinde"'],
    ]);
    expect(parseCsv('"",""\r\n')).toEqual([["", ""]]);
  });

  it("drops a UTF-8 byte order mark at the start only", () => {
    expect(parseCsv("﻿Date,Installs\r\n2026-11-26,3\r\n")).toEqual([["Date", "Installs"], ["2026-11-26", "3"]]);
    expect(parseCsv("a,﻿b")).toEqual([["a", "﻿b"]]);
  });

  it("refuses what RFC 4180 does not allow, naming the reason only", () => {
    expect(reasonOf(() => parseCsv('ab"c,d'))).toBe("quote_in_field");
    expect(reasonOf(() => parseCsv('"ab"c,d'))).toBe("text_after_quote");
    expect(reasonOf(() => parseCsv('"ab,c\r\nd,e'))).toBe("open_quote");
    try {
      parseCsv('gizli-deger"x');
    } catch (error) {
      // The message names the reason, never a value of the body.
      expect(String(error)).not.toContain("gizli");
    }
  });

  it("bounds the records and the field length", () => {
    expect(reasonOf(() => parseCsv("a\r\nb\r\nc\r\n", { maxRecords: 2 }))).toBe("too_many_records");
    expect(parseCsv("a\r\nb\r\n", { maxRecords: 2 })).toEqual([["a"], ["b"]]);
    expect(reasonOf(() => parseCsv(`${"x".repeat(11)},y`, { maxFieldLength: 10 }))).toBe("field_too_long");
    expect(reasonOf(() => parseCsv(`"${"x".repeat(11)}",y`, { maxFieldLength: 10 }))).toBe("field_too_long");
  });
});
