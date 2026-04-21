import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';

import {
  extractColumns,
  sampleRows,
  MAX_SAMPLE_ROWS,
} from './step3-schema-profiler.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates a safe header name: lowercase alpha only, 1–10 chars.
 */
const arbHeaderName = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')),
  { minLength: 1, maxLength: 10 },
);

/**
 * Generates a unique list of header names (2–6 headers).
 */
const arbHeaders = fc
  .uniqueArray(arbHeaderName, { minLength: 2, maxLength: 6, comparator: 'IsStrictlyEqual' });

/**
 * Generates a safe cell value: alphanumeric, no commas/tabs/newlines.
 */
const arbCellValue = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 1, maxLength: 15 },
);

/**
 * Generates CSV content with known headers and 1–10 data rows.
 */
const arbCsvContent = fc
  .tuple(
    arbHeaders,
    fc.integer({ min: 1, max: 10 }),
  )
  .chain(([headers, rowCount]) =>
    fc.tuple(
      fc.constant(headers),
      fc.array(
        fc.array(arbCellValue, { minLength: headers.length, maxLength: headers.length }),
        { minLength: rowCount, maxLength: rowCount },
      ),
    ),
  )
  .map(([headers, rows]) => {
    const headerLine = headers.join(',');
    const dataLines = rows.map(r => r.join(','));
    return { content: [headerLine, ...dataLines].join('\n'), headers, rows };
  });

/**
 * Generates TSV content with known headers and 1–10 data rows.
 */
const arbTsvContent = fc
  .tuple(
    arbHeaders,
    fc.integer({ min: 1, max: 10 }),
  )
  .chain(([headers, rowCount]) =>
    fc.tuple(
      fc.constant(headers),
      fc.array(
        fc.array(arbCellValue, { minLength: headers.length, maxLength: headers.length }),
        { minLength: rowCount, maxLength: rowCount },
      ),
    ),
  )
  .map(([headers, rows]) => {
    const headerLine = headers.join('\t');
    const dataLines = rows.map(r => r.join('\t'));
    return { content: [headerLine, ...dataLines].join('\n'), headers, rows };
  });

/**
 * Generates JSON array-of-objects content with known headers and 1–10 rows.
 */
const arbJsonContent = fc
  .tuple(
    arbHeaders,
    fc.integer({ min: 1, max: 10 }),
  )
  .chain(([headers, rowCount]) =>
    fc.tuple(
      fc.constant(headers),
      fc.array(
        fc.array(arbCellValue, { minLength: headers.length, maxLength: headers.length }),
        { minLength: rowCount, maxLength: rowCount },
      ),
    ),
  )
  .map(([headers, rows]) => {
    const objects = rows.map(row => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = row[i]; });
      return obj;
    });
    return { content: JSON.stringify(objects), headers, rows };
  });

/**
 * Generates an arbitrary array of string-array rows for sampleRows testing.
 */
const arbRowArray = (minLen: number, maxLen: number) =>
  fc.array(
    fc.array(arbCellValue, { minLength: 1, maxLength: 5 }),
    { minLength: minLen, maxLength: maxLen },
  );

// ---------------------------------------------------------------------------
// Property 11: Schema column extraction produces valid definitions
// ---------------------------------------------------------------------------

/**
 * **Property 11: Schema column extraction produces valid definitions**
 *
 * *For any* generated CSV/TSV/JSON content with known column headers,
 * `extractColumns` SHALL return a non-null result whose header names
 * match the generated content headers.
 *
 * **Validates: Requirements 3.1**
 */
describe('Property 11: Schema column extraction produces valid definitions', () => {
  it('extractColumns returns correct headers for CSV content', () => {
    /**
     * **Validates: Requirements 3.1**
     */
    fc.assert(
      fc.property(arbCsvContent, ({ content, headers }) => {
        const result = extractColumns(content, 'CSV');
        expect(result).not.toBeNull();
        expect(result!.headers).toEqual(headers);
      }),
      { numRuns: 200 },
    );
  });

  it('extractColumns returns correct headers for TSV content', () => {
    /**
     * **Validates: Requirements 3.1**
     */
    fc.assert(
      fc.property(arbTsvContent, ({ content, headers }) => {
        const result = extractColumns(content, 'TSV');
        expect(result).not.toBeNull();
        expect(result!.headers).toEqual(headers);
      }),
      { numRuns: 200 },
    );
  });

  it('extractColumns returns correct headers for JSON content', () => {
    /**
     * **Validates: Requirements 3.1**
     */
    fc.assert(
      fc.property(arbJsonContent, ({ content, headers }) => {
        const result = extractColumns(content, 'JSON');
        expect(result).not.toBeNull();
        // JSON key order may differ, so compare as sets
        expect(result!.headers.sort()).toEqual([...headers].sort());
      }),
      { numRuns: 200 },
    );
  });

  it('extractColumns returns correct row count for CSV content', () => {
    /**
     * **Validates: Requirements 3.1**
     */
    fc.assert(
      fc.property(arbCsvContent, ({ content, rows }) => {
        const result = extractColumns(content, 'CSV');
        expect(result).not.toBeNull();
        expect(result!.rows).toHaveLength(rows.length);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 12: Row sampling produces representative subset
// ---------------------------------------------------------------------------

/**
 * **Property 12: Row sampling produces representative subset**
 *
 * *For any* array of rows:
 * - When input length <= MAX_SAMPLE_ROWS, all rows are returned.
 * - When input length > MAX_SAMPLE_ROWS, exactly MAX_SAMPLE_ROWS rows are
 *   returned and every returned row exists in the original array.
 *
 * **Validates: Requirements 3.2**
 */
describe('Property 12: Row sampling produces representative subset', () => {
  it('returns all rows when input length <= MAX_SAMPLE_ROWS', () => {
    /**
     * **Validates: Requirements 3.2**
     */
    fc.assert(
      fc.property(arbRowArray(0, MAX_SAMPLE_ROWS), (rows) => {
        const sampled = sampleRows(rows);
        expect(sampled).toHaveLength(rows.length);
        // All original rows should be present
        expect(sampled).toEqual(rows);
      }),
      { numRuns: 200 },
    );
  });

  it('returns exactly MAX_SAMPLE_ROWS when input exceeds limit', () => {
    /**
     * **Validates: Requirements 3.2**
     */
    fc.assert(
      fc.property(arbRowArray(MAX_SAMPLE_ROWS + 1, MAX_SAMPLE_ROWS + 200), (rows) => {
        const sampled = sampleRows(rows);
        expect(sampled).toHaveLength(MAX_SAMPLE_ROWS);
      }),
      { numRuns: 200 },
    );
  });

  it('all sampled rows exist in the original array when input exceeds limit', () => {
    /**
     * **Validates: Requirements 3.2**
     */
    fc.assert(
      fc.property(arbRowArray(MAX_SAMPLE_ROWS + 1, MAX_SAMPLE_ROWS + 200), (rows) => {
        const sampled = sampleRows(rows);
        for (const row of sampled) {
          expect(rows).toContain(row);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('respects custom maxRows parameter', () => {
    /**
     * **Validates: Requirements 3.2**
     */
    fc.assert(
      fc.property(
        arbRowArray(1, 50),
        fc.integer({ min: 1, max: 50 }),
        (rows, maxRows) => {
          const sampled = sampleRows(rows, maxRows);
          expect(sampled.length).toBeLessThanOrEqual(maxRows);
          if (rows.length <= maxRows) {
            expect(sampled).toHaveLength(rows.length);
          } else {
            expect(sampled).toHaveLength(maxRows);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
