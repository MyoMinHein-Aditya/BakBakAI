import { ValidationError } from "@/shared/errors/errors";
import { tryNormalizePhoneE164 } from "@/modules/guests/phone";

export const MAX_CSV_BYTES = 1024 * 1024; // 1MB
export const MAX_CSV_ROWS = 1000;

export interface CsvImportRowError {
  row: number;
  phone?: string;
  reason: string;
}

export interface ParsedCsvContactRow {
  row: number;
  name: string;
  phoneE164: string;
  preferredLanguage?: string;
  metadata?: Record<string, unknown>;
}

export interface CsvParseResult {
  validRows: ParsedCsvContactRow[];
  errors: CsvImportRowError[];
  intraCsvDuplicates: CsvImportRowError[];
  totalRows: number;
}

/**
 * Parses a single CSV line supporting RFC-4180 double-quoted fields and escaped `""` quotes.
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  fields.push(current.trim());
  return fields;
}

/**
 * Parses and validates a contacts CSV payload:
 * - Enforces <= 1MB byte size and <= 1000 data rows
 * - Validates required `name` and `phone` headers (case-insensitive)
 * - Normalizes phones to E.164
 * - Detects intra-CSV duplicates without silently discarding invalid rows
 */
export function parseContactsCsv(csvText: string): CsvParseResult {
  if (typeof csvText !== "string" || csvText.trim().length === 0) {
    throw new ValidationError("csvText is required and cannot be empty");
  }

  const byteLength = Buffer.byteLength(csvText, "utf8");
  if (byteLength > MAX_CSV_BYTES) {
    throw new ValidationError(`CSV payload exceeds maximum size of ${MAX_CSV_BYTES} bytes (1MB)`);
  }

  const rawLines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/);
  const nonEmptyLines: Array<{ lineNumber: number; content: string }> = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const trimmed = rawLines[idx]?.trim() ?? "";
    if (trimmed.length > 0) {
      nonEmptyLines.push({ lineNumber: idx + 1, content: rawLines[idx] ?? "" });
    }
  }

  if (nonEmptyLines.length === 0) {
    throw new ValidationError("CSV payload contains no rows");
  }

  const headerLine = nonEmptyLines[0]!;
  const headers = parseCsvLine(headerLine.content).map((h) => h.toLowerCase());

  const nameIdx = headers.indexOf("name");
  const phoneIdx = headers.indexOf("phone");
  if (nameIdx === -1 || phoneIdx === -1) {
    throw new ValidationError("CSV must contain 'name' and 'phone' headers", {
      headers,
    });
  }

  const langIdx =
    headers.indexOf("preferredlanguage") !== -1
      ? headers.indexOf("preferredlanguage")
      : headers.indexOf("preferred_language");
  const relIdx =
    headers.indexOf("relationshiptag") !== -1
      ? headers.indexOf("relationshiptag")
      : headers.indexOf("relationship_tag");
  const notesIdx = headers.indexOf("notes");

  const dataLines = nonEmptyLines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new ValidationError(`CSV import exceeds maximum limit of ${MAX_CSV_ROWS} rows`, {
      rowCount: dataLines.length,
      maxRows: MAX_CSV_ROWS,
    });
  }

  const validRows: ParsedCsvContactRow[] = [];
  const errors: CsvImportRowError[] = [];
  const intraCsvDuplicates: CsvImportRowError[] = [];
  const seenPhones = new Set<string>();

  for (const { lineNumber, content } of dataLines) {
    const cols = parseCsvLine(content);
    const rawName = (cols[nameIdx] ?? "").trim();
    const rawPhone = (cols[phoneIdx] ?? "").trim();

    if (rawName.length === 0) {
      errors.push({
        row: lineNumber,
        ...(rawPhone.length > 0 ? { phone: rawPhone } : {}),
        reason: "Missing contact name",
      });
      continue;
    }

    const phoneResult = tryNormalizePhoneE164(rawPhone);
    if (!phoneResult.ok) {
      errors.push({
        row: lineNumber,
        ...(rawPhone.length > 0 ? { phone: rawPhone } : {}),
        reason: phoneResult.reason,
      });
      continue;
    }

    if (seenPhones.has(phoneResult.phoneE164)) {
      intraCsvDuplicates.push({
        row: lineNumber,
        phone: phoneResult.phoneE164,
        reason: "Duplicate phone number within CSV",
      });
      continue;
    }

    seenPhones.add(phoneResult.phoneE164);

    const preferredLanguage =
      langIdx !== -1 && cols[langIdx] && cols[langIdx]!.length > 0 ? cols[langIdx] : undefined;
    const relationshipTag =
      relIdx !== -1 && cols[relIdx] && cols[relIdx]!.length > 0 ? cols[relIdx] : undefined;
    const notes =
      notesIdx !== -1 && cols[notesIdx] && cols[notesIdx]!.length > 0 ? cols[notesIdx] : undefined;

    const metadata: Record<string, unknown> = {};
    if (relationshipTag) metadata.relationshipTag = relationshipTag;
    if (notes) metadata.notes = notes;

    validRows.push({
      row: lineNumber,
      name: rawName,
      phoneE164: phoneResult.phoneE164,
      ...(preferredLanguage ? { preferredLanguage } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }

  return {
    validRows,
    errors,
    intraCsvDuplicates,
    totalRows: dataLines.length,
  };
}
