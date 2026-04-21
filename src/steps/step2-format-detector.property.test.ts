import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';

import {
  selectHighestScoring,
  detectEncoding,
  identifyStructuralPattern,
} from './step2-format-detector.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates a scored candidate with a format string and score in [0, 1].
 */
const arbScoredCandidate = fc.record({
  format: fc.stringOf(fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ-_0123456789'.split('')), {
    minLength: 1,
    maxLength: 20,
  }),
  score: fc.double({ min: 0, max: 1, noNaN: true }),
});

/**
 * Generates a non-empty list of scored candidates, sorted descending by score.
 * This matches the contract of selectHighestScoring which expects pre-sorted input
 * (as produced by scoreCandidates).
 */
const arbSortedCandidates = fc
  .array(arbScoredCandidate, { minLength: 1, maxLength: 20 })
  .map((candidates) => [...candidates].sort((a, b) => b.score - a.score));

// ---------------------------------------------------------------------------
// Property 7: Format candidate selection is highest-scoring
// ---------------------------------------------------------------------------

/**
 * **Property 7: Format candidate selection is highest-scoring**
 *
 * *For any* non-empty list of scored candidates, `selectHighestScoring`
 * SHALL return the candidate whose score is the maximum among all candidates.
 * For an empty list, it returns { format: 'UNKNOWN', score: 0 }.
 *
 * **Validates: Requirements 2.6**
 */
describe('Property 7: Format candidate selection is highest-scoring', () => {
  it('selectHighestScoring returns the candidate with the maximum score', () => {
    /**
     * **Validates: Requirements 2.6**
     */
    fc.assert(
      fc.property(arbSortedCandidates, (candidates) => {
        const result = selectHighestScoring(candidates);
        const maxScore = Math.max(...candidates.map((c) => c.score));

        // The returned score must equal the maximum score in the list
        expect(result.score).toBe(maxScore);
        // The returned candidate must exist in the original list
        expect(candidates.some((c) => c.format === result.format && c.score === result.score)).toBe(
          true,
        );
      }),
      { numRuns: 200 },
    );
  });

  it('selectHighestScoring returns UNKNOWN with score 0 for empty list', () => {
    /**
     * **Validates: Requirements 2.6**
     */
    const result = selectHighestScoring([]);
    expect(result.format).toBe('UNKNOWN');
    expect(result.score).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Property 9: Encoding detection consistency
// ---------------------------------------------------------------------------

/**
 * **Property 9: Encoding detection consistency**
 *
 * *For any* buffer with a known BOM marker, `detectEncoding` SHALL return
 * the correct encoding. The same buffer always produces the same encoding.
 *
 * **Validates: Requirements 2.2**
 */
describe('Property 9: Encoding detection consistency', () => {
  /**
   * Generates a buffer with a UTF-8 BOM prefix followed by arbitrary bytes.
   */
  const arbUtf8BomBuffer = fc
    .uint8Array({ minLength: 0, maxLength: 100 })
    .map((tail) => Buffer.from([0xef, 0xbb, 0xbf, ...tail]));

  /**
   * Generates a buffer with a UTF-16LE BOM prefix followed by arbitrary bytes.
   */
  const arbUtf16LEBomBuffer = fc
    .uint8Array({ minLength: 0, maxLength: 100 })
    .map((tail) => Buffer.from([0xff, 0xfe, ...tail]));

  /**
   * Generates a buffer with a UTF-16BE BOM prefix followed by arbitrary bytes.
   */
  const arbUtf16BEBomBuffer = fc
    .uint8Array({ minLength: 0, maxLength: 100 })
    .map((tail) => Buffer.from([0xfe, 0xff, ...tail]));

  /**
   * Generates a pure ASCII buffer (all bytes <= 0x7f, no BOM).
   */
  const arbAsciiBuffer = fc
    .uint8Array({ minLength: 1, maxLength: 200 })
    .map((arr) => arr.map((b) => b & 0x7f))
    .filter((arr) => {
      // Exclude BOM patterns
      if (arr.length >= 3 && arr[0] === 0xef && arr[1] === 0xbb && arr[2] === 0xbf) return false;
      if (arr.length >= 2 && arr[0] === 0xff && arr[1] === 0xfe) return false;
      if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) return false;
      return true;
    })
    .map((arr) => Buffer.from(arr));

  it('buffers with UTF-8 BOM are detected as UTF-8', () => {
    /**
     * **Validates: Requirements 2.2**
     */
    fc.assert(
      fc.property(arbUtf8BomBuffer, (buffer) => {
        expect(detectEncoding(buffer)).toBe('UTF-8');
      }),
      { numRuns: 100 },
    );
  });

  it('buffers with UTF-16LE BOM are detected as UTF-16LE', () => {
    /**
     * **Validates: Requirements 2.2**
     */
    fc.assert(
      fc.property(arbUtf16LEBomBuffer, (buffer) => {
        expect(detectEncoding(buffer)).toBe('UTF-16LE');
      }),
      { numRuns: 100 },
    );
  });

  it('buffers with UTF-16BE BOM are detected as UTF-16BE', () => {
    /**
     * **Validates: Requirements 2.2**
     */
    fc.assert(
      fc.property(arbUtf16BEBomBuffer, (buffer) => {
        expect(detectEncoding(buffer)).toBe('UTF-16BE');
      }),
      { numRuns: 100 },
    );
  });

  it('pure ASCII buffers (no BOM) are detected as UTF-8', () => {
    /**
     * **Validates: Requirements 2.2**
     */
    fc.assert(
      fc.property(arbAsciiBuffer, (buffer) => {
        expect(detectEncoding(buffer)).toBe('UTF-8');
      }),
      { numRuns: 100 },
    );
  });

  it('same buffer always produces the same encoding (deterministic)', () => {
    /**
     * **Validates: Requirements 2.2**
     */
    const arbAnyBuffer = fc.oneof(
      arbUtf8BomBuffer,
      arbUtf16LEBomBuffer,
      arbUtf16BEBomBuffer,
      arbAsciiBuffer,
    );

    fc.assert(
      fc.property(arbAnyBuffer, (buffer) => {
        const enc1 = detectEncoding(buffer);
        const enc2 = detectEncoding(Buffer.from(buffer));
        expect(enc1).toBe(enc2);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 10: Structural pattern identification consistency
// ---------------------------------------------------------------------------

/**
 * **Property 10: Structural pattern identification consistency**
 *
 * *For any* content string matching a known format (CSV, TSV, JSON, XML),
 * `identifyStructuralPattern` SHALL return the correct pattern.
 * The same content always produces the same pattern.
 *
 * **Validates: Requirements 2.3**
 */
describe('Property 10: Structural pattern identification consistency', () => {
  /**
   * Generates valid CSV content: header row with commas, followed by data rows.
   * Avoids tab characters and JSON/XML start characters in the first line.
   */
  const arbCsvContent = fc
    .tuple(
      fc.array(
        fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789 '.split('')), {
          minLength: 1,
          maxLength: 10,
        }),
        { minLength: 2, maxLength: 5 },
      ),
      fc.array(
        fc.array(
          fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789 '.split('')), {
            minLength: 1,
            maxLength: 10,
          }),
          { minLength: 2, maxLength: 5 },
        ),
        { minLength: 1, maxLength: 3 },
      ),
    )
    .map(([headers, rows]) => {
      const headerLine = headers.join(',');
      const dataLines = rows.map((r) => r.slice(0, headers.length).join(','));
      return [headerLine, ...dataLines].join('\n');
    });

  /**
   * Generates valid TSV content: header row with tabs, followed by data rows.
   */
  const arbTsvContent = fc
    .tuple(
      fc.array(
        fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), {
          minLength: 1,
          maxLength: 10,
        }),
        { minLength: 2, maxLength: 5 },
      ),
      fc.array(
        fc.array(
          fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), {
            minLength: 1,
            maxLength: 10,
          }),
          { minLength: 2, maxLength: 5 },
        ),
        { minLength: 1, maxLength: 3 },
      ),
    )
    .map(([headers, rows]) => {
      const headerLine = headers.join('\t');
      const dataLines = rows.map((r) => r.slice(0, headers.length).join('\t'));
      return [headerLine, ...dataLines].join('\n');
    });

  /**
   * Generates valid JSON object content.
   */
  const arbJsonContent = fc
    .dictionary(
      fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), {
        minLength: 1,
        maxLength: 8,
      }),
      fc.oneof(fc.string({ maxLength: 20 }), fc.integer(), fc.boolean()),
      { minKeys: 1, maxKeys: 5 },
    )
    .map((obj) => JSON.stringify(obj));

  /**
   * Generates valid XML content with declaration and closing tags.
   */
  const arbXmlContent = fc
    .tuple(
      fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), {
        minLength: 1,
        maxLength: 10,
      }),
      fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789 '.split('')), {
        minLength: 1,
        maxLength: 30,
      }),
    )
    .map(([tag, body]) => `<?xml version="1.0"?><${tag}>${body}</${tag}>`);

  it('CSV content is identified as CSV', () => {
    /**
     * **Validates: Requirements 2.3**
     */
    fc.assert(
      fc.property(arbCsvContent, (content) => {
        const result = identifyStructuralPattern(content);
        expect(result.pattern).toBe('CSV');
        expect(result.indicators).toContain('comma-delimited');
      }),
      { numRuns: 100 },
    );
  });

  it('TSV content is identified as TSV', () => {
    /**
     * **Validates: Requirements 2.3**
     */
    fc.assert(
      fc.property(arbTsvContent, (content) => {
        const result = identifyStructuralPattern(content);
        expect(result.pattern).toBe('TSV');
        expect(result.indicators).toContain('tab-delimited');
      }),
      { numRuns: 100 },
    );
  });

  it('JSON content is identified as JSON', () => {
    /**
     * **Validates: Requirements 2.3**
     */
    fc.assert(
      fc.property(arbJsonContent, (content) => {
        const result = identifyStructuralPattern(content);
        expect(result.pattern).toBe('JSON');
        expect(result.indicators).toContain('valid-json-parse');
      }),
      { numRuns: 100 },
    );
  });

  it('XML content is identified as XML', () => {
    /**
     * **Validates: Requirements 2.3**
     */
    fc.assert(
      fc.property(arbXmlContent, (content) => {
        const result = identifyStructuralPattern(content);
        expect(result.pattern).toBe('XML');
        expect(result.indicators).toContain('xml-declaration');
      }),
      { numRuns: 100 },
    );
  });

  it('same content always produces the same pattern (deterministic)', () => {
    /**
     * **Validates: Requirements 2.3**
     */
    const arbAnyContent = fc.oneof(arbCsvContent, arbTsvContent, arbJsonContent, arbXmlContent);

    fc.assert(
      fc.property(arbAnyContent, (content) => {
        const result1 = identifyStructuralPattern(content);
        const result2 = identifyStructuralPattern(content);
        expect(result1.pattern).toBe(result2.pattern);
        expect(result1.indicators).toEqual(result2.indicators);
      }),
      { numRuns: 200 },
    );
  });
});
