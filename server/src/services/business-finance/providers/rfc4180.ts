/**
 * Fork (finance) AppsFlyer (doc/business-finance.md §8.9): a small RFC 4180 CSV reader for the AppsFlyer Pull API's
 * `text/csv` answers (the repository has none, and no dependency is added for it).
 *
 * - Records end with CRLF, LF or a lone CR; a line break after the last record adds no record.
 * - Fields are separated by commas. A field may be enclosed in double quotes; inside them a comma, a line break and a
 *   doubled quote (`""`, one quote) are part of the value.
 * - Strict where the RFC is: a quote inside an unquoted field, text after a closing quote and a quote left open at the
 *   end are refused (`CsvParseError`), so a body that is not CSV never reads as rows.
 * - A UTF-8 byte order mark at the start is dropped (spreadsheet exports carry one).
 * - `maxRecords` and `maxFieldLength` bound the work on a hostile or broken body.
 *
 * Pure: no I/O. Error messages name the reason only, never a value of the body.
 */

export type CsvParseErrorReason = "quote_in_field" | "text_after_quote" | "open_quote" | "too_many_records" | "field_too_long";

export class CsvParseError extends Error {
  readonly reason: CsvParseErrorReason;
  constructor(reason: CsvParseErrorReason) {
    super(`The CSV body is not valid (${reason})`);
    this.name = "CsvParseError";
    this.reason = reason;
  }
}

export interface CsvParseOptions {
  /** Records (the header included) read at most; one more refuses the body. */
  maxRecords?: number;
  /** Characters one field may hold. */
  maxFieldLength?: number;
}

const DEFAULT_MAX_RECORDS = 1_000_000;
const DEFAULT_MAX_FIELD_LENGTH = 10_000;
const BOM = "﻿";

/** The records of a CSV text, each a list of field values (strings, unquoted). */
export function parseCsv(text: string, options: CsvParseOptions = {}): string[][] {
  const maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS;
  const maxFieldLength = options.maxFieldLength ?? DEFAULT_MAX_FIELD_LENGTH;
  const input = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  // The field started with a quote (and is inside or just after its quotes).
  let wasQuoted = false;
  let index = 0;

  const pushField = () => {
    record.push(field);
    field = "";
    wasQuoted = false;
  };
  const pushRecord = () => {
    pushField();
    if (records.length >= maxRecords) throw new CsvParseError("too_many_records");
    records.push(record);
    record = [];
  };
  const append = (value: string) => {
    if (field.length + value.length > maxFieldLength) throw new CsvParseError("field_too_long");
    field += value;
  };

  while (index < input.length) {
    const char = input[index]!;
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          append('"');
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        const next = input[index];
        if (next !== undefined && next !== "," && next !== "\r" && next !== "\n") throw new CsvParseError("text_after_quote");
        continue;
      }
      append(char);
      index += 1;
      continue;
    }
    if (char === '"') {
      if (field.length > 0 || wasQuoted) throw new CsvParseError("quote_in_field");
      quoted = true;
      wasQuoted = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      pushField();
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      pushRecord();
      index += char === "\r" && input[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    append(char);
    index += 1;
  }
  if (quoted) throw new CsvParseError("open_quote");
  // A line break after the last record adds nothing; any other trailing content is the last record.
  if (field.length > 0 || wasQuoted || record.length > 0) pushRecord();
  return records;
}
