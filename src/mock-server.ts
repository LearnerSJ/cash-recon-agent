/**
 * Mock backend — simulates the full 7-step onboarding pipeline with HITL gates.
 * Steps 2, 3, 5 trigger Gate B (HITL-T) at low confidence.
 * Step 4 triggers Gate A (HITL-R) for merge approval.
 * Each step exposes micro-step progress and a live info card payload.
 * File uploads are parsed to extract real row counts and column definitions.
 */
import express from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { v4 as uuidv4 } from 'uuid';

const app = express();
app.use(express.json());

// Multer — store uploaded files in memory for parsing
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ---------------------------------------------------------------------------
// File parsing — extract real columns, row count, and sample values
// ---------------------------------------------------------------------------
interface ParsedColumn {
  name: string;
  inferredType: string;
  detectedFormat: string | null;
  nullable: boolean;
  sampleValues: string[];
}

interface ParsedFile {
  rowCount: number;
  columns: ParsedColumn[];
  detectedFormat: string;
  encoding: string;
  // Step 1: Classification output contract
  classification: 'CASH' | 'NON_CASH' | 'UNKNOWN';
  classificationConfidence: number;  // 0.0–1.0
  classificationReason: string;
  userConfirmationRequired: boolean;
}

// ---------------------------------------------------------------------------
// Cash vs Non-Cash classification
// Confidence threshold for auto-proceed vs user confirmation
// ---------------------------------------------------------------------------
const CLASSIFICATION_CONFIDENCE_THRESHOLD = 0.80;

type Classification = 'CASH' | 'NON_CASH' | 'UNKNOWN';

interface ClassificationResult {
  classification: Classification;
  confidence: number;
  reason: string;
  userConfirmationRequired: boolean;
}

function classifyFile(detectedFormat: string, filename: string, content: string, columns: ParsedColumn[]): ClassificationResult {
  // Definitive cash formats — high confidence
  if (['MT940', 'BAI2', 'CAMT053'].includes(detectedFormat)) {
    return {
      classification: 'CASH',
      confidence: 0.98,
      reason: `File format ${detectedFormat} is a standard cash statement format.`,
      userConfirmationRequired: false,
    };
  }

  // Filename hints
  const lowerName = filename.toLowerCase();
  const cashNameHints = ['cash', 'bank', 'statement', 'nostro', 'mt940', 'bai', 'swift', 'ledger', 'gl'];
  const nonCashNameHints = ['equity', 'trade', 'position', 'security', 'securities', 'fx', 'bond', 'derivative'];
  const hasCashName = cashNameHints.some(h => lowerName.includes(h));
  const hasNonCashName = nonCashNameHints.some(h => lowerName.includes(h));

  // Column name hints for CSV/tabular files
  const colNames = columns.map(c => c.name.toLowerCase());
  const cashColHints = ['balance', 'iban', 'bic', 'swift', 'account', 'debit', 'credit', 'valdate', 'valuedate', 'bankref'];
  const nonCashColHints = ['isin', 'cusip', 'sedol', 'ticker', 'quantity', 'price', 'nav', 'settlement', 'trade_date', 'instrument'];
  const cashColScore = colNames.filter(c => cashColHints.some(h => c.includes(h))).length;
  const nonCashColScore = colNames.filter(c => nonCashColHints.some(h => c.includes(h))).length;

  // Content hints
  const cashContentHints = [':20:', ':25:', ':60F:', ':62F:', 'IBAN', 'BIC', 'SWIFT'];
  const cashContentScore = cashContentHints.filter(h => content.includes(h)).length;

  // Score
  let cashScore = (hasCashName ? 0.3 : 0) + (cashColScore * 0.1) + (cashContentScore * 0.15);
  let nonCashScore = (hasNonCashName ? 0.3 : 0) + (nonCashColScore * 0.1);

  if (cashScore === 0 && nonCashScore === 0) {
    return {
      classification: 'UNKNOWN',
      confidence: 0.40,
      reason: 'No strong indicators found for cash or non-cash classification.',
      userConfirmationRequired: true,
    };
  }

  const total = cashScore + nonCashScore || 1;
  if (cashScore > nonCashScore) {
    const confidence = Math.min(0.95, 0.50 + cashScore / total * 0.45);
    return {
      classification: 'CASH',
      confidence,
      reason: `Cash indicators detected: ${hasCashName ? 'filename' : ''}${cashColScore > 0 ? ` ${cashColScore} cash column(s)` : ''}${cashContentScore > 0 ? ` ${cashContentScore} cash content marker(s)` : ''}.`.trim(),
      userConfirmationRequired: confidence < CLASSIFICATION_CONFIDENCE_THRESHOLD,
    };
  } else {
    const confidence = Math.min(0.95, 0.50 + nonCashScore / total * 0.45);
    return {
      classification: 'NON_CASH',
      confidence,
      reason: `Non-cash indicators detected: ${hasNonCashName ? 'filename' : ''}${nonCashColScore > 0 ? ` ${nonCashColScore} non-cash column(s)` : ''}.`.trim(),
      userConfirmationRequired: confidence < CLASSIFICATION_CONFIDENCE_THRESHOLD,
    };
  }
}

function classifyFileToFields(detectedFormat: string, filename: string, content: string, columns: ParsedColumn[]): Pick<ParsedFile, 'classification' | 'classificationConfidence' | 'classificationReason' | 'userConfirmationRequired'> {
  const r = classifyFile(detectedFormat, filename, content, columns);
  return {
    classification: r.classification,
    classificationConfidence: r.confidence,
    classificationReason: r.reason,
    userConfirmationRequired: r.userConfirmationRequired,
  };
}

function inferType(values: string[]): { type: string; format: string | null } {
  const nonEmpty = values.filter(v => v != null && v.trim() !== '');
  if (!nonEmpty.length) return { type: 'STRING', format: null };

  const dateRe = /^\d{4}[-\/]\d{2}[-\/]\d{2}$/;
  const numRe = /^-?[\d,]+\.?\d*$/;
  const currencyRe = /^-?[£$€]?[\d,]+\.\d{2}$/;

  if (nonEmpty.every(v => dateRe.test(v.trim()))) return { type: 'DATE', format: 'YYYY-MM-DD' };
  if (nonEmpty.every(v => currencyRe.test(v.trim().replace(/,/g, '')))) return { type: 'DECIMAL', format: 'CURRENCY' };
  if (nonEmpty.every(v => numRe.test(v.trim().replace(/,/g, '')))) return { type: 'DECIMAL', format: null };
  return { type: 'STRING', format: null };
}

function parseUploadedFile(buffer: Buffer, filename: string): ParsedFile {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const content = buffer.toString('utf-8');

  // ── Format detection ──────────────────────────────────────────────────────
  let detectedFormat = 'CSV';
  if (ext === 'json' || ext === 'jsonl') detectedFormat = ext === 'jsonl' ? 'JSONL' : 'JSON';
  else if (ext === 'xml') detectedFormat = 'XML';
  else if (ext === 'mt940' || ext === 'sta' || content.startsWith(':20:') || content.includes('\n:20:')) detectedFormat = 'MT940';
  else if (ext === 'bai2' || content.startsWith('01,')) detectedFormat = 'BAI2';
  else if (ext === 'tsv') detectedFormat = 'TSV';
  else if (ext === 'txt') detectedFormat = 'FIXED_WIDTH';
  else if (content.split('\n')[0]?.split('\t').length > 2) detectedFormat = 'TSV';

  // ── Fixed-width parser (.txt) — pattern-based boundary detection ─────────
  // Scans sample rows for known patterns (dates, DC indicators, amounts, refs)
  // at consistent character positions to infer field boundaries automatically.
  if (detectedFormat === 'FIXED_WIDTH') {
    const lines = content.split('\n').filter(l => l.trim().length > 0);
    const rowCount = lines.length;

    if (lines.length === 0) {
      return { rowCount: 0, columns: [], detectedFormat: 'FIXED_WIDTH', encoding: 'UTF-8', ...classifyFileToFields('FIXED_WIDTH', filename, content, []) };
    }

    const sampleLines = lines.slice(0, Math.min(50, lines.length));
    const lineLen = Math.max(...sampleLines.map(l => l.length));

    // ── Step 1: find anchor positions using patterns consistent across rows ──
    const dateRe   = /\d{4}-\d{2}-\d{2}/g;
    const dcRe     = /CRDT|DBIT/g;
    const numRe    = /-?[\d,]+\.\d{2}/g;  // no leading \s* — match from sign/digit only
    const txnRe    = /TXN[A-Z0-9]+/gi;
    const brRe     = /BR[A-Z0-9]{6,}/gi;

    function findConsistentPos(re: RegExp, lines: string[]): number | null {
      const positions: number[] = [];
      for (const line of lines) {
        re.lastIndex = 0;
        const m = re.exec(line);
        if (m) positions.push(m.index);
      }
      if (positions.length < lines.length * 0.7) return null;
      // Most common position
      const freq: Record<number, number> = {};
      for (const p of positions) freq[p] = (freq[p] ?? 0) + 1;
      const best = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
      return best ? parseInt(best[0]) : null;
    }

    function findAllConsistentPos(re: RegExp, lines: string[]): number[] {
      const allPositions: number[][] = [];
      for (const line of lines) {
        re.lastIndex = 0;
        const row: number[] = [];
        let m: RegExpExecArray | null;
        while ((m = re.exec(line)) !== null) row.push(m.index);
        allPositions.push(row);
      }
      // Find positions that appear in ≥70% of rows
      const freq: Record<number, number> = {};
      for (const row of allPositions) for (const p of row) freq[p] = (freq[p] ?? 0) + 1;
      const threshold = lines.length * 0.7;
      return Object.entries(freq).filter(([, c]) => c >= threshold).map(([p]) => parseInt(p)).sort((a, b) => a - b);
    }

    const datePosAll  = findAllConsistentPos(dateRe, sampleLines);  // [entryDate, valueDate]
    const dcPos       = findConsistentPos(dcRe, sampleLines);
    const numPosAll   = findAllConsistentPos(numRe, sampleLines);    // [amount, balance]
    const txnPos      = findConsistentPos(txnRe, sampleLines);
    const brPos       = findConsistentPos(brRe, sampleLines);

    // ── Step 2: build field definitions from anchors ──────────────────────
    interface FieldDef { name: string; start: number; end: number; type: string; fmt: string | null }
    const fields: FieldDef[] = [];

    const entryDatePos  = datePosAll[0] ?? null;
    const valueDatePos  = datePosAll[1] ?? null;
    const amountPos     = numPosAll[0] ?? null;
    const balancePos    = numPosAll[1] ?? null;

    // AccountId: from 0 to first anchor
    const firstAnchor = [entryDatePos, dcPos, amountPos].filter(p => p != null).sort((a, b) => a! - b!)[0];
    if (firstAnchor != null && firstAnchor > 0) {
      fields.push({ name: 'AccountId', start: 0, end: firstAnchor, type: 'STRING', fmt: null });
    }

    if (entryDatePos != null) fields.push({ name: 'EntryDate', start: entryDatePos, end: entryDatePos + 10, type: 'DATE', fmt: 'YYYY-MM-DD' });
    if (valueDatePos != null) fields.push({ name: 'ValueDate', start: valueDatePos, end: valueDatePos + 10, type: 'DATE', fmt: 'YYYY-MM-DD' });
    if (dcPos != null) fields.push({ name: 'DebitCredit', start: dcPos, end: dcPos + 4, type: 'STRING', fmt: null });

    // Currency: 3 chars immediately after DC indicator
    if (dcPos != null) {
      const ccyStart = dcPos + 4;
      const sample = sampleLines[0]?.slice(ccyStart, ccyStart + 3) ?? '';
      if (/^[A-Z]{3}$/.test(sample)) {
        fields.push({ name: 'Currency', start: ccyStart, end: ccyStart + 3, type: 'STRING', fmt: null });
      }
    }

    // Amount: fill the gap between Currency end and Balance start
    // (amount digits start at varying positions due to padding, so we use field boundaries)
    if (balancePos != null) {
      const prevEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
      if (balancePos > prevEnd) {
        fields.push({ name: 'Amount', start: prevEnd, end: balancePos, type: 'DECIMAL', fmt: 'CURRENCY' });
      }
    } else if (amountPos != null) {
      // No balance detected — use digit position with padding walk-back
      const prevEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
      let amtStart = amountPos;
      while (amtStart > prevEnd && (sampleLines[0]?.[amtStart - 1] === ' ')) amtStart--;
      amtStart = Math.max(amtStart, prevEnd);
      const amtSample = sampleLines[0]?.slice(amountPos) ?? '';
      const amtMatch = amtSample.match(/^-?[\d,]+\.\d+/);
      const amtEnd = amountPos + (amtMatch ? amtMatch[0].length : 8);
      fields.push({ name: 'Amount', start: amtStart, end: amtEnd, type: 'DECIMAL', fmt: 'CURRENCY' });
    }

    if (balancePos != null) {
      const prevEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
      // Walk back from digit start to include padding
      let balStart = balancePos;
      while (balStart > prevEnd && (sampleLines[0]?.[balStart - 1] === ' ')) balStart--;
      balStart = Math.max(balStart, prevEnd);
      const balSample = sampleLines[0]?.slice(balancePos) ?? '';
      const balMatch = balSample.match(/^-?[\d,]+\.\d+/);
      const balEnd = balancePos + (balMatch ? balMatch[0].length : 10);
      // Round up to next anchor
      const balFieldEnd = txnPos?.[0] != null ? txnPos[0] : balEnd;
      fields.push({ name: 'Balance', start: balStart, end: balFieldEnd, type: 'DECIMAL', fmt: 'CURRENCY' });
    }

    if (txnPos != null && txnPos.length > 0) {
      const prevEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
      const txnStart = Math.max(txnPos[0], prevEnd);
      const txnSample = sampleLines[0]?.slice(txnStart) ?? '';
      const txnMatch = txnSample.match(/^[A-Z0-9]+\s*/i);
      const txnEnd = txnStart + (txnMatch ? txnMatch[0].length : 12);
      fields.push({ name: 'TxnRef', start: txnStart, end: txnEnd, type: 'STRING', fmt: null });
    }

    if (brPos != null && brPos.length > 0) {
      const prevEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
      const brStart = Math.max(brPos[0], prevEnd);
      const brSample = sampleLines[0]?.slice(brStart) ?? '';
      const brMatch = brSample.match(/^[A-Z0-9]+\s*/i);
      const brEnd = brStart + (brMatch ? brMatch[0].length : 15);
      fields.push({ name: 'BankRef', start: brStart, end: brEnd, type: 'STRING', fmt: null });
    }

    // Description: everything after the last known field
    const lastEnd = fields.length > 0 ? fields[fields.length - 1].end : 0;
    if (lastEnd < lineLen - 3) {
      fields.push({ name: 'Description', start: lastEnd, end: lineLen, type: 'STRING', fmt: null });
    }

    // ── Step 3: extract sample values and build columns ───────────────────
    const columns: ParsedColumn[] = fields.map(f => {
      const samples: string[] = [];
      for (const line of sampleLines) {
        if (samples.length >= 5) break;
        const val = line.slice(f.start, f.end).trim();
        if (val && !samples.includes(val)) samples.push(val);
      }
      const { type, format } = f.type !== 'STRING' ? { type: f.type, format: f.fmt } : inferType(samples);
      const nullable = sampleLines.some(l => !l.slice(f.start, f.end).trim());
      return { name: f.name, inferredType: type, detectedFormat: format ?? f.fmt, nullable, sampleValues: samples };
    });

    return { rowCount, columns, detectedFormat: 'FIXED_WIDTH', encoding: 'UTF-8', ...classifyFileToFields('FIXED_WIDTH', filename, content, columns) };
  }

  // ── MT940 parser ──────────────────────────────────────────────────────────
  if (detectedFormat === 'MT940') {
    const transactions = content.match(/:61:[\s\S]*?(?=:61:|:62[FM]:|$)/g) ?? [];
    const rowCount = transactions.length || (content.match(/:61:/g) ?? []).length;
    const columns: ParsedColumn[] = [
      { name: 'TransactionRef',   inferredType: 'STRING',  detectedFormat: null,     nullable: false, sampleValues: extractMT940Field(content, ':20:') },
      { name: 'AccountId',        inferredType: 'STRING',  detectedFormat: null,     nullable: false, sampleValues: extractMT940Field(content, ':25:') },
      { name: 'StatementNumber',  inferredType: 'STRING',  detectedFormat: null,     nullable: false, sampleValues: extractMT940Field(content, ':28C:') },
      { name: 'OpeningBalance',   inferredType: 'DECIMAL', detectedFormat: 'CURRENCY', nullable: false, sampleValues: extractMT940Field(content, ':60F:') },
      { name: 'ValueDate',        inferredType: 'DATE',    detectedFormat: 'YYMMDD', nullable: false, sampleValues: [] },
      { name: 'Amount',           inferredType: 'DECIMAL', detectedFormat: 'CURRENCY', nullable: false, sampleValues: [] },
      { name: 'TransactionCode',  inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: [] },
      { name: 'Description',      inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: extractMT940Field(content, ':86:') },
      { name: 'ClosingBalance',   inferredType: 'DECIMAL', detectedFormat: 'CURRENCY', nullable: false, sampleValues: extractMT940Field(content, ':62F:') },
    ];
    return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
  }

  // ── BAI2 parser ───────────────────────────────────────────────────────────
  if (detectedFormat === 'BAI2') {
    const txLines = content.match(/^16,/gm) ?? [];
    const rowCount = txLines.length;
    const columns: ParsedColumn[] = [
      { name: 'RecordCode',       inferredType: 'STRING',  detectedFormat: null,     nullable: false, sampleValues: ['16'] },
      { name: 'TypeCode',         inferredType: 'STRING',  detectedFormat: null,     nullable: false, sampleValues: [] },
      { name: 'Amount',           inferredType: 'DECIMAL', detectedFormat: 'CURRENCY', nullable: false, sampleValues: [] },
      { name: 'FundsType',        inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: [] },
      { name: 'BankRef',          inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: [] },
      { name: 'CustomerRef',      inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: [] },
      { name: 'Description',      inferredType: 'STRING',  detectedFormat: null,     nullable: true,  sampleValues: [] },
    ];
    return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
  }

  // ── JSON / JSONL parser ───────────────────────────────────────────────────
  if (detectedFormat === 'JSON' || detectedFormat === 'JSONL') {
    try {
      let records: Record<string, unknown>[] = [];
      if (detectedFormat === 'JSONL') {
        records = content.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
      } else {
        const parsed = JSON.parse(content);
        records = Array.isArray(parsed) ? parsed : [parsed];
      }
      const rowCount = records.length;
      const sample = records.slice(0, 5);
      const keys = [...new Set(sample.flatMap(r => Object.keys(r)))];
      const columns: ParsedColumn[] = keys.map(k => {
        const vals = sample.map(r => String(r[k] ?? '')).filter(Boolean);
        const { type, format } = inferType(vals);
        return { name: k, inferredType: type, detectedFormat: format, nullable: sample.some(r => r[k] == null), sampleValues: [...new Set(vals.slice(0, 5))] };
      });
      return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
    } catch {
      // fall through
    }
  }

  // ── XML parser ────────────────────────────────────────────────────────────
  if (detectedFormat === 'XML') {
    // Detect CAMT.053 (bank statement XML)
    const isCamt = content.includes('urn:iso:std:iso:20022') || content.includes('camt.053');
    if (isCamt) detectedFormat = 'CAMT053';

    // Count entries (rows)
    const rowCount = (content.match(/<Ntry>/g) ?? content.match(/<TxDtls>/g) ?? content.match(/<transaction>/gi) ?? []).length || 1;

    // Extract leaf tag names and their values from the XML
    // Match <TagName>value</TagName> patterns (leaf nodes only)
    const leafRe = /<([A-Za-z][A-Za-z0-9]*)(?:\s[^>]*)?>([^<]{1,80})<\/\1>/g;
    const tagValueMap = new Map<string, string[]>();
    let lm: RegExpExecArray | null;
    while ((lm = leafRe.exec(content)) !== null) {
      const tag = lm[1];
      const val = lm[2].trim();
      if (!val) continue;
      if (!tagValueMap.has(tag)) tagValueMap.set(tag, []);
      const arr = tagValueMap.get(tag)!;
      if (arr.length < 5) arr.push(val);
    }

    // Also collect all tag names (including container tags) for completeness
    const allTagMatches = content.match(/<([A-Za-z][A-Za-z0-9]*)[^>/]*>/g) ?? [];
    const allTagNames = [...new Set(allTagMatches.map(t => t.replace(/<([A-Za-z][A-Za-z0-9]*).*/, '$1')))];

    // Prefer leaf tags with values; fall back to all tags, limit to 15
    const leafTags = [...tagValueMap.keys()];
    const tagNames = leafTags.length > 0
      ? leafTags.slice(0, 15)
      : allTagNames.slice(0, 15);

    const columns: ParsedColumn[] = tagNames.map(name => {
      const sampleValues = tagValueMap.get(name) ?? [];
      const { type, format } = inferType(sampleValues);
      // A tag is non-nullable if it appears at least as often as the entry count
      const tagCount = (content.match(new RegExp(`<${name}[^>]*>`, 'g')) ?? []).length;
      const nullable = tagCount < rowCount;
      return { name, inferredType: type, detectedFormat: format, nullable, sampleValues };
    });

    return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
  }

  // ── CSV / TSV / pipe-delimited parser ─────────────────────────────────────
  function detectDelimiter(firstLine: string): string {
    const candidates = ['|', ';', '\t', ','];
    let best = ','; let bestCount = 0;
    for (const d of candidates) {
      const count = firstLine.split(d).length - 1;
      if (count > bestCount) { bestCount = count; best = d; }
    }
    return best;
  }

  try {
    const firstLine = content.split('\n')[0] ?? '';
    const delimiter = detectedFormat === 'TSV' ? '\t' : detectDelimiter(firstLine);
    const records = parse(content, { delimiter, skip_empty_lines: true, trim: true, relax_column_count: true }) as string[][];

    if (records.length < 2) {
      return { rowCount: records.length, columns: [], detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, []) };
    }

    const headers = records[0];
    const dataRows = records.slice(1);
    const rowCount = dataRows.length;
    const columns: ParsedColumn[] = headers.map((name, colIdx) => {
      const colValues = dataRows.slice(0, 20).map(row => row[colIdx] ?? '').filter(Boolean);
      const { type, format } = inferType(colValues);
      const nullable = dataRows.some(row => !row[colIdx] || row[colIdx].trim() === '');
      return { name: name.trim(), inferredType: type, detectedFormat: format, nullable, sampleValues: [...new Set(colValues.slice(0, 5))] };
    });
    return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
  } catch {
    return { rowCount: 0, columns: [], detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, []) };
  }
}

/** Extract sample values for a given MT940 field tag */
function extractMT940Field(content: string, tag: string): string[] {
  const re = new RegExp(`${tag.replace(':', '\\:')}([^\r\n:]+)`, 'g');
  const matches: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null && matches.length < 3) {
    matches.push(m[1].trim());
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Configuration templates — selected based on asset class classification
// ---------------------------------------------------------------------------
const TEMPLATES = {
  CASH_RECON_DEFAULT_V2: {
    identifier: 'CASH_RECON_DEFAULT_V2',
    version: '2.1.0',
    assetClass: 'CASH',
    description: 'Default Air Cash reconciliation configuration',
    appliedDefaults: {
      toleranceAmount: 0.01,
      currency: 'GBP',
      matchingStrategy: 'EXACT_PLUS_TOLERANCE',
      balanceProcessingEnabled: true,
      debitCreditOrientation: 'STANDARD',
      swiftReferenceMatching: true,
      balanceGapProcessing: true,
      sequenceValidation: true,
    },
    enabledRules: [
      { ruleId: 'RULE_001', ruleName: 'Balance Check',              policyReference: 'POL-CASH-001', description: 'Verifies opening balance + transactions = closing balance. Catches missing or duplicate entries.' },
      { ruleId: 'RULE_002', ruleName: 'Duplicate Detection',        policyReference: 'POL-CASH-002', description: 'Flags transactions with identical reference, amount, and date appearing more than once.' },
      { ruleId: 'RULE_003', ruleName: 'Amount Tolerance',           policyReference: 'POL-CASH-003', description: 'Allows small differences (configurable) between matched amounts to handle rounding.' },
      { ruleId: 'RULE_005', ruleName: 'Value Date Matching',        policyReference: 'POL-CASH-005', description: 'Matches transactions by value date (not entry date) — critical for nostro reconciliation.' },
      { ruleId: 'RULE_006', ruleName: 'Currency Normalisation',     policyReference: 'POL-CASH-006', description: 'Converts all amounts to a base currency using ISO 4217 codes before matching.' },
    ],
    disabledRules: [
      { ruleId: 'RULE_004', ruleName: 'FX Rate Check',              policyReference: 'POL-CASH-004', description: 'Validates FX conversion rates against a reference source. Enable for multi-currency feeds.', reason: 'Single currency feed — enable for multi-currency' },
    ],
  },
  NON_CASH_GENERIC_V1: {
    identifier: 'NON_CASH_GENERIC_V1',
    version: '1.0.0',
    assetClass: 'NON_CASH',
    description: 'Generic non-cash reconciliation configuration — no balance processing',
    appliedDefaults: {
      toleranceAmount: 0.00,
      currency: 'USD',
      matchingStrategy: 'EXACT_MATCH',
      balanceProcessingEnabled: false,
      debitCreditOrientation: 'INFERRED',
      swiftReferenceMatching: false,
      balanceGapProcessing: false,
      sequenceValidation: false,
    },
    enabledRules: [
      { ruleId: 'RULE_101', ruleName: 'Duplicate Detection',       policyReference: 'POL-GEN-001', description: 'Flags records with identical key fields appearing more than once.' },
      { ruleId: 'RULE_102', ruleName: 'Reference Matching',        policyReference: 'POL-GEN-002', description: 'Matches records by reference field across both sides of the reconciliation.' },
      { ruleId: 'RULE_103', ruleName: 'Amount Exact Match',        policyReference: 'POL-GEN-003', description: 'Requires exact amount match with zero tolerance (configurable).' },
    ],
    disabledRules: [
      { ruleId: 'RULE_104', ruleName: 'Balance Check',             policyReference: 'POL-GEN-004', description: 'Running balance validation — not applicable for non-cash data without balance fields.', reason: 'Not applicable for non-cash data' },
      { ruleId: 'RULE_105', ruleName: 'Value Date Matching',       policyReference: 'POL-GEN-005', description: 'Settlement date matching — enable if settlement dates are present in the data.', reason: 'Enable if settlement dates are present' },
      { ruleId: 'RULE_106', ruleName: 'Currency Normalisation',    policyReference: 'POL-GEN-006', description: 'ISO 4217 currency normalisation — enable for multi-currency non-cash files.', reason: 'Enable for multi-currency non-cash files' },
    ],
  },
} as const;

type TemplateKey = keyof typeof TEMPLATES;

function selectTemplate(p: PipelineRecord): typeof TEMPLATES[TemplateKey] {
  const classification = p.parsedLedger?.classification ?? 'UNKNOWN';
  return classification === 'NON_CASH'
    ? TEMPLATES.NON_CASH_GENERIC_V1
    : TEMPLATES.CASH_RECON_DEFAULT_V2;
}
interface MicroStep { id: string; label: string; status: 'pending' | 'running' | 'done'; model?: string; }
interface StepDetail { stepNumber: number; stepName: string; microSteps: MicroStep[]; infoCard: Record<string, unknown>; }
interface AuditEntry { auditId: string; ingestionId: string; entryType: string; stepNumber: number; timestamp: string; outcome: string; details?: unknown; }
interface PipelineRecord {
  ingestionId: string;
  ledgerFile: { fileName: string; fileSize: number };
  bankFile?: { fileName: string; fileSize: number };
  parsedLedger?: ParsedFile;
  parsedBank?: ParsedFile;
  currentState: string;
  currentStep: number;
  createdAt: string; updatedAt: string; version: number;
  gateStatus: Record<string, unknown>;
  stepOutputs: Record<string, unknown>;
  stepDetails: Record<string, StepDetail>;
  auditLog: AuditEntry[];
  hitlPayload?: unknown;
  hitlTriggered: Record<number, boolean>;
}

const pipelines = new Map<string, PipelineRecord>();
function now() { return new Date().toISOString(); }
function addAudit(p: PipelineRecord, entryType: string, stepNumber: number, outcome: string, details?: unknown) {
  p.auditLog.push({ auditId: uuidv4(), ingestionId: p.ingestionId, entryType, stepNumber, timestamp: now(), outcome, details });
}

// ---------------------------------------------------------------------------
// Micro-step definitions per step
// ---------------------------------------------------------------------------
const MICRO_STEPS: Record<number, Array<{ id: string; label: string; model?: string }>> = {
  1: [
    { id: '1.1', label: 'Receive file event' },
    { id: '1.2', label: 'Validate file integrity' },
    { id: '1.3', label: 'Compute SHA-256 checksum' },
    { id: '1.4', label: 'Deduplicate against index' },
    { id: '1.5', label: 'Assign Ingestion ID' },
    { id: '1.6', label: 'Extract metadata' },
    { id: '1.7', label: 'Write audit log entry' },
    { id: '1.8', label: 'Emit IngestionRegistered event' },
  ],
  2: [
    { id: '2.1', label: 'Classify candidate formats', model: 'Claude Haiku' },
    { id: '2.2', label: 'Detect file encoding' },
    { id: '2.3', label: 'Identify structural pattern' },
    { id: '2.4', label: 'Score candidates' },
    { id: '2.4a', label: 'Refine confidence (Sonnet)', model: 'Claude Sonnet' },
    { id: '2.5', label: 'Select highest-scoring format' },
  ],
  3: [
    { id: '3.1', label: 'Extract column definitions' },
    { id: '3.2', label: 'Sample representative rows' },
    { id: '3.3', label: 'Infer column types', model: 'Claude Haiku' },
    { id: '3.4', label: 'Detect date/currency/numeric formats' },
    { id: '3.5', label: 'Evaluate completeness', model: 'Claude Sonnet' },
  ],
  4: [
    { id: '4.1', label: 'Detect candidate account keys', model: 'Claude Haiku' },
    { id: '4.2', label: 'Score cardinality', model: 'Claude Sonnet' },
    { id: '4.3', label: 'Designate primary key' },
    { id: '4.4', label: 'Identify merge candidates' },
  ],
  5: [
    { id: '5.1', label: 'Count feeds', model: 'Claude Haiku' },
    { id: '5.2', label: 'Detect balance indicators', model: 'Claude Haiku' },
    { id: '5.3', label: 'Infer feed roles', model: 'Claude Sonnet' },
    { id: '5.4', label: 'Score selectiveness confidence', model: 'Claude Sonnet' },
  ],
  6: [
    { id: '6.1', label: 'Load configuration template' },
    { id: '6.2', label: 'Apply default values' },
    { id: '6.3', label: 'Create DRAFT configuration record' },
  ],
  7: [
    { id: '7.1', label: 'Detect balance rows', model: 'Claude Haiku' },
    { id: '7.2', label: 'Assess rule applicability', model: 'Claude Sonnet' },
    { id: '7.2a', label: 'Enable applicable rules' },
    { id: '7.3', label: 'Execute validation pass' },
    { id: '7.4', label: 'Assemble PreMatchConfigDraft' },
  ],
  8: [
    { id: '8.1', label: 'Present candidate fields from schema' },
    { id: '8.2', label: 'Infer field-to-schema mappings', model: 'Claude Haiku' },
    { id: '8.3', label: 'Score mapping confidence', model: 'Claude Sonnet' },
    { id: '8.4', label: 'Resolve amount sign conventions' },
    { id: '8.5', label: 'Persist confirmed field mapping' },
  ],
  9: [
    { id: '9.1', label: 'Propose amount tolerance from schema' },
    { id: '9.2', label: 'Propose date tolerance' },
    { id: '9.3', label: 'Set write-off side selection' },
    { id: '9.4', label: 'Configure write-off reversibility' },
    { id: '9.5', label: 'Persist tolerance policy' },
  ],
  10: [
    { id: '10.1', label: 'Load confirmed field mapping' },
    { id: '10.2', label: 'Define duplicate detection rules' },
    { id: '10.3', label: 'Set sequence & grouping parameters' },
    { id: '10.4', label: 'Run pre-validation checks' },
    { id: '10.5', label: 'Detect validation conflicts' },
    { id: '10.6', label: 'Persist validation configuration' },
  ],
  11: [
    { id: '11.1', label: 'Load sample data from file' },
    { id: '11.2', label: 'Run dry-run against configuration' },
    { id: '11.3', label: 'Check account coverage' },
    { id: '11.4', label: 'Check mapping completeness' },
    { id: '11.5', label: 'Evaluate acceptance criteria' },
    { id: '11.6', label: 'Generate readiness report' },
    { id: '11.7', label: 'Activate configuration' },
  ],
};

// ---------------------------------------------------------------------------
// Info card payloads per step (shown on RHS)
// ---------------------------------------------------------------------------
function buildInfoCard(step: number, fileName: string, p?: PipelineRecord): Record<string, unknown> {
  switch (step) {
    case 1: return {
      title: 'File Ingestion',
      mode: 'AUTO — Deterministic (no LLM)',
      fields: [
        { label: 'File', value: fileName },
        { label: 'Checksum', value: 'SHA-256: abc123…def456' },
        { label: 'Status', value: 'REGISTERED' },
        { label: 'Gate A', value: 'PASS — file is non-empty and unique' },
      ],
    };
    case 2: return {
      title: 'Format Detection',
      mode: 'AUTO — Claude Haiku + conditional Sonnet',
      fields: [
        { label: 'Detected Format', value: 'CSV' },
        { label: 'Encoding', value: 'UTF-8' },
        { label: 'Confidence', value: '97%' },
        { label: 'Candidates', value: 'CSV (0.97), TSV (0.03)' },
        { label: 'Gate B', value: 'PASS — confidence ≥ threshold' },
      ],
    };
    case 3: return {
      title: 'Schema Profiling',
      mode: 'AUTO — Claude Haiku + Sonnet',
      fields: [
        { label: 'Columns Detected', value: '5' },
        { label: 'Row Count', value: '1,842' },
        { label: 'Completeness Score', value: '94%' },
        { label: 'Key Types', value: 'STRING, DATE, DECIMAL' },
        { label: 'Gate B', value: 'PASS — completeness ≥ threshold' },
      ],
    };
    case 4: {
      // Use real step output if available, otherwise derive from parsed columns
      const s4out = p?.stepOutputs?.['step4'] as any;
      const s4payload = s4out?.payload;
      const primaryKey = s4payload?.selectedAccountKey ?? (() => {
        const cols = p?.parsedLedger?.columns ?? [];
        const best = cols.map(c => ({ ...inferFieldMapping(c.name), column: c.name }))
          .filter(c => c.field === 'accountId' || c.field === 'reference')
          .sort((a, b) => b.confidence - a.confidence)[0];
        return best?.column ?? (cols[0]?.name ?? 'AccountId');
      })();
      const cardScore = s4payload?.cardinalityScore ?? 0.99;
      const mergeCount = s4payload?.mergeResolution?.mergeCount ?? 0;
      return {
        title: 'Account Discovery',
        mode: 'HITL-T — Review required',
        fields: [
          { label: 'Primary Key', value: primaryKey },
          { label: 'Cardinality Score', value: `${Math.round(cardScore * 100)}%` },
          { label: 'Merge Candidates', value: mergeCount > 0 ? `${mergeCount} accounts flagged` : 'None detected' },
          { label: 'Gate B', value: '⚠️ TRIGGERED — human must confirm key selection' },
        ],
      };
    }
    case 5: return {
      title: 'Selectiveness Assignment',
      mode: 'HITL-T — Low confidence triage',
      fields: [
        { label: 'Feed Count', value: '2 (Ledger + Bank)' },
        { label: 'Balance Indicators', value: 'Balance (CLOSING_BALANCE)' },
        { label: 'Ledger Role', value: 'INTERNAL_LEDGER (96%)' },
        { label: 'Bank Role', value: 'BANK_STATEMENT (98%)' },
        { label: 'Confidence', value: '62% — below threshold' },
        { label: 'Gate B', value: '⚠️ TRIGGERED — human triage required' },
      ],
    };
    case 6: {
      const tmpl = selectTemplate(p);
      return {
        title: 'Apply Defaults',
        mode: 'AUTO — Deterministic (no LLM)',
        fields: [
          { label: 'Template', value: `${tmpl.identifier} v${tmpl.version}` },
          { label: 'Asset Class', value: tmpl.assetClass },
          { label: 'Tolerance', value: `${tmpl.appliedDefaults.toleranceAmount}` },
          { label: 'Currency', value: tmpl.appliedDefaults.currency },
          { label: 'Strategy', value: tmpl.appliedDefaults.matchingStrategy },
          { label: 'Balance Processing', value: tmpl.appliedDefaults.balanceProcessingEnabled ? 'Enabled' : 'Disabled' },
          { label: 'Status', value: 'DRAFT' },
        ],
      };
    }
    case 7: return {
      title: 'Validation Setup',
      mode: 'AUTO — Claude Haiku + Sonnet',
      fields: [
        { label: 'Balance Rows', value: '42 detected' },
        { label: 'Rules Enabled', value: 'Balance Check, Duplicate Detection, Amount Tolerance' },
        { label: 'Rules Disabled', value: 'FX Rate Check (single currency)' },
        { label: 'Validation Pass', value: 'PASS' },
        { label: 'Gate A', value: 'PASS — at least one rule active' },
        { label: 'Gate B', value: 'PASS — no ambiguous rules' },
      ],
    };
    case 8: return {
      title: 'Field Mapping',
      mode: 'AUTO or HITL-T — Claude Haiku + Sonnet',
      fields: [
        { label: 'Columns Mapped', value: 'Mapping in progress…' },
        { label: 'Gate B', value: 'Triggered if any field confidence < threshold' },
      ],
    };
    case 9: return {
      title: 'Tolerances & Write-offs',
      mode: 'HITL-T — Business Analyst approval',
      fields: [
        { label: 'Amount Tolerance', value: p ? `${selectTemplate(p).appliedDefaults.toleranceAmount}` : '0.01' },
        { label: 'Date Tolerance', value: '1 day' },
        { label: 'Write-off Side', value: 'Both' },
        { label: 'Gate B', value: 'Requires Business Analyst confirmation' },
      ],
    };
    case 10: return {
      title: 'Apply Validations',
      mode: 'HITL-T — Validator review',
      fields: [
        { label: 'Duplicate Detection', value: 'Enabled' },
        { label: 'Sequence Validation', value: 'Enabled' },
        { label: 'Conflict Check', value: 'Running…' },
        { label: 'Gate B', value: 'Cannot disable all validations' },
      ],
    };
    case 11: return {
      title: 'Test & Activate',
      mode: 'HITL-T — Confirm Done',
      fields: [
        { label: 'Dry Run', value: 'Running against sample data…' },
        { label: 'Account Coverage', value: 'Checking…' },
        { label: 'Acceptance Criteria', value: 'Evaluating…' },
        { label: 'Gate B', value: 'Requires final confirmation before activation' },
      ],
    };
    default: return {};
  }
}

// ---------------------------------------------------------------------------
// State machine with HITL gates
// ---------------------------------------------------------------------------
// Steps that trigger Gate B (HITL-T) — step 5 triggers at low confidence
const GATE_B_STEPS = new Set([5]);
// Steps that trigger Gate A (HITL-R) — step 4 triggers for merge approval
const TERMINAL_STATES_SET = new Set(['CONFIGURATION_ACTIVATED', 'PIPELINE_REJECTED']);

// ---------------------------------------------------------------------------
// Common Cash schema target fields for field mapping (Step 8)
// ---------------------------------------------------------------------------
const COMMON_CASH_SCHEMA_FIELDS = [
  { field: 'amount',        label: 'Amount',           required: true,  description: 'Transaction amount (signed)' },
  { field: 'valueDate',     label: 'Value Date',       required: true,  description: 'Date the transaction takes effect' },
  { field: 'entryDate',     label: 'Entry Date',       required: false, description: 'Date the transaction was posted' },
  { field: 'reference',     label: 'Reference',        required: true,  description: 'Transaction reference / ID' },
  { field: 'accountId',     label: 'Account ID',       required: true,  description: 'Account identifier (IBAN, account number)' },
  { field: 'balance',       label: 'Balance',          required: false, description: 'Running or closing balance' },
  { field: 'description',   label: 'Description',      required: false, description: 'Narrative / transaction description' },
  { field: 'currency',      label: 'Currency',         required: false, description: 'ISO 4217 currency code' },
  { field: 'debitCredit',   label: 'Debit/Credit',     required: false, description: 'D/C indicator or sign convention' },
  { field: 'counterparty',  label: 'Counterparty',     required: false, description: 'Counterparty name or BIC' },
  { field: 'unmapped',      label: '— Unmapped —',     required: false, description: 'Do not map this column' },
];

/** Infer the best Common Cash field for a given column name */
function inferFieldMapping(colName: string): { field: string; confidence: number } {
  const n = colName.toLowerCase().replace(/[_\s\-]/g, '');
  const rules: Array<{ pattern: RegExp; field: string; confidence: number }> = [
    { pattern: /^(amount|amt|value|debitamount|creditamount|txamt)$/, field: 'amount', confidence: 0.95 },
    { pattern: /^(valuedate|valdt|valdate|settlementdate|settledate)$/, field: 'valueDate', confidence: 0.95 },
    { pattern: /^(entrydate|bookdate|postdate|processingdate)$/, field: 'entryDate', confidence: 0.90 },
    { pattern: /^(reference|ref|txref|transactionref|txid|transactionid|bankref|custref)$/, field: 'reference', confidence: 0.92 },
    { pattern: /^(accountid|accountno|accountnumber|iban|account|acctid|acctno)$/, field: 'accountId', confidence: 0.95 },
    { pattern: /^(balance|bal|closingbalance|runningbalance|openingbalance)$/, field: 'balance', confidence: 0.90 },
    { pattern: /^(description|desc|narrative|details|memo|particulars)$/, field: 'description', confidence: 0.88 },
    { pattern: /^(currency|ccy|currencycode|iso)$/, field: 'currency', confidence: 0.92 },
    { pattern: /^(debitcredit|dc|drcr|sign|indicator)$/, field: 'debitCredit', confidence: 0.85 },
    { pattern: /^(counterparty|beneficiary|originator|party|bic|swift)$/, field: 'counterparty', confidence: 0.82 },
  ];
  for (const r of rules) {
    if (r.pattern.test(n)) return { field: r.field, confidence: r.confidence };
  }
  // Partial match
  if (n.includes('amount') || n.includes('amt')) return { field: 'amount', confidence: 0.70 };
  if (n.includes('date')) return { field: 'valueDate', confidence: 0.65 };
  if (n.includes('ref') || n.includes('id')) return { field: 'reference', confidence: 0.60 };
  if (n.includes('bal')) return { field: 'balance', confidence: 0.65 };
  if (n.includes('desc') || n.includes('narr')) return { field: 'description', confidence: 0.65 };
  return { field: 'unmapped', confidence: 0.40 };
}

const FULL_SEQUENCE = [
  'SESSION_INIT',           // Step 0a
  'FILE_RECEIVED',
  'STEP1_EXECUTING', 'STEP1_COMPLETED',
  'STEP2_EXECUTING', 'STEP2_COMPLETED',
  'STEP3_EXECUTING', 'STEP3_COMPLETED',
  'STEP4_EXECUTING', 'STEP4_GATE_B_HITLT',
  'STEP4_COMPLETED',
  'STEP5_EXECUTING', 'STEP5_GATE_B_HITLT',
  'STEP5_COMPLETED',
  'STEP6_EXECUTING', 'STEP6_COMPLETED',
  'STEP7_EXECUTING', 'STEP7_GATE_B_HITLT',
  'STEP7_COMPLETED',
  'STEP8_EXECUTING', 'STEP8_GATE_B_HITLT',  // Field Mapping
  'STEP8_COMPLETED',
  'STEP9_EXECUTING', 'STEP9_GATE_B_HITLT',  // Tolerances & Write-offs
  'STEP9_COMPLETED',
  'STEP10_EXECUTING', 'STEP10_GATE_B_HITLT', // Apply Validations
  'STEP10_COMPLETED',
  'STEP11_EXECUTING', 'STEP11_GATE_B_HITLT', // Test & Activate
  'STEP11_COMPLETED',
  'CONFIGURATION_ACTIVATED',
];

function buildStepDetail(p: PipelineRecord, step: number, microStepsDone: number): StepDetail {
  const defs = MICRO_STEPS[step] ?? [];
  return {
    stepNumber: step,
    stepName: ['', 'File Ingestion', 'Format Detection', 'Schema Profiling', 'Account Discovery',
      'Selectiveness Assignment', 'Apply Defaults', 'Validation Setup',
      'Field Mapping', 'Tolerances & Write-offs', 'Apply Validations', 'Test & Activate'][step] ?? `Step ${step}`,
    microSteps: defs.map((ms, i) => ({
      id: ms.id, label: ms.label, model: ms.model,
      status: i < microStepsDone ? 'done' : i === microStepsDone ? 'running' : 'pending',
    })),
    infoCard: buildInfoCard(step, p.ledgerFile.fileName, p),
  };
}

// ---------------------------------------------------------------------------
// Build HITL-T payload from agent's completed step output
// ---------------------------------------------------------------------------
function buildHITLTPayload(step: number, output: any, p?: PipelineRecord) {
  switch (step) {
    case 4: {
      // Derive best key from real columns if output is missing
      const bestKey = output?.selectedAccountKey ?? (() => {
        const cols = p?.parsedLedger?.columns ?? [];
        const scored = cols.map(c => ({ ...inferFieldMapping(c.name), column: c.name }))
          .sort((a, b) => b.confidence - a.confidence);
        return scored[0]?.column ?? cols[0]?.name ?? '(unknown)';
      })();
      const cardScore = output?.cardinalityScore ?? 0.80;
      const candidateKeys = output?.candidateKeys ?? (p?.parsedLedger?.columns ?? []).slice(0, 5).map(c => ({
        column: c.name,
        cardinalityScore: inferFieldMapping(c.name).confidence,
      }));
      return {
        gateType: 'GATE_B', stepNumber: step,
        title: 'Account Discovery — Review Agent Output',
        recommendation: {
          summary: `The agent identified "${bestKey}" as the primary account key with ${Math.round(cardScore * 100)}% cardinality confidence. ${output?.mergeResolution?.mergesIdentified ? `${output.mergeResolution.mergeCount} potential account merges were detected.` : 'No merge candidates found.'} Please confirm or adjust.`,
          suggestedAction: 'APPROVE',
          suggestedValue: {
            primaryKey: bestKey,
            cardinalityScore: cardScore,
            mergeApproved: output?.mergeResolution?.mergesIdentified ?? false,
          },
        },
        confidenceScore: cardScore,
        evidence: [
          { type: 'PRIMARY_KEY', description: `Selected key: ${bestKey}`, data: candidateKeys },
          { type: 'CARDINALITY', description: `Cardinality score: ${Math.round(cardScore * 100)}%`, data: {} },
          ...(output?.mergeResolution?.mergesIdentified ? [{
            type: 'MERGE_CANDIDATES',
            description: `${output.mergeResolution.mergeCount} accounts flagged for potential merge`,
            data: output.mergeResolution,
          }] : []),
        ],
        availableActions: ['APPROVE', 'EDIT', 'REJECT'],
        createdAt: now(),
      };
    }

    case 5: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Selectiveness Assignment — Review Agent Output',
      recommendation: {
        summary: `The agent assigned feed roles with ${Math.round((output?.confidenceScore ?? 0.97) * 100)}% confidence. Ledger → INTERNAL_LEDGER, Bank → BANK_STATEMENT. ${output?.balanceIndicators?.length ? `Balance indicator detected on column "${output.balanceIndicators[0]?.column}".` : ''} Please confirm or adjust.`,
        suggestedAction: 'APPROVE',
        suggestedValue: {
          inferredRoles: output?.inferredRoles ?? [],
          balanceIndicators: output?.balanceIndicators ?? [],
          feedCounts: output?.feedCounts ?? {},
        },
      },
      confidenceScore: output?.confidenceScore ?? 0.97,
      evidence: [
        { type: 'FEED_ROLES', description: `${Object.keys(output?.feedCounts ?? {}).length} feeds detected`, data: output?.inferredRoles ?? [] },
        { type: 'BALANCE_INDICATORS', description: `${output?.balanceIndicators?.length ?? 0} balance indicator(s) found`, data: output?.balanceIndicators ?? [] },
        { type: 'CONFIDENCE', description: `Overall selectiveness confidence: ${Math.round((output?.confidenceScore ?? 0.97) * 100)}%`, data: {} },
      ],
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };

    case 7: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Validation Setup — Review Agent Output',
      recommendation: {
        summary: `The agent enabled ${output?.enabledRules?.length ?? 3} validation rules and disabled ${output?.disabledRules?.length ?? 1}. Validation pass result: ${output?.validationPassResult ?? 'PASS'}. Please confirm the rule configuration before producing the final draft.`,
        suggestedAction: 'APPROVE',
        suggestedValue: {
          enabledRules: output?.enabledRules ?? [],
          disabledRules: output?.disabledRules ?? [],
          validationPassResult: output?.validationPassResult ?? 'PASS',
        },
      },
      confidenceScore: output?.validationPassResult === 'PASS' ? 0.95 : 0.60,
      evidence: [
        { type: 'ENABLED_RULES', description: `${output?.enabledRules?.length ?? 3} rules enabled`, data: output?.enabledRules ?? [] },
        { type: 'DISABLED_RULES', description: `${output?.disabledRules?.length ?? 1} rules disabled`, data: output?.disabledRules ?? [] },
        { type: 'VALIDATION_PASS', description: `Validation pass: ${output?.validationPassResult ?? 'PASS'}`, data: {} },
      ],
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };

    case 8: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Field Mapping — Review & Confirm',
      recommendation: {
        summary: `The agent mapped ${output?.mappings?.length ?? 0} columns to the Common Cash schema with ${Math.round((output?.mappingConfidence ?? 0) * 100)}% average confidence. ${output?.unmappedRequiredFields?.length ? `${output.unmappedRequiredFields.length} required field(s) could not be mapped automatically.` : 'All required fields mapped.'} Please review and confirm.`,
        suggestedAction: 'APPROVE',
        suggestedValue: {
          mappings: output?.mappings ?? [],
          ledgerMappings: output?.ledgerMappings ?? [],
          bankMappings: output?.bankMappings ?? [],
        },
      },
      confidenceScore: output?.mappingConfidence ?? 0.75,
      evidence: (output?.mappings ?? []).map((m: any) => ({
        type: 'FIELD_MAPPING',
        description: `${m.sourceColumn} → ${m.targetField} (${Math.round(m.confidence * 100)}% confidence)`,
        data: m,
      })),
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };

    case 9: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Tolerances & Write-offs — Business Analyst Approval',
      recommendation: {
        summary: `Amount tolerance: ${output?.amountTolerance?.value ?? 0.01} ${output?.amountTolerance?.currency ?? 'GBP'}. Date tolerance: ${output?.dateTolerance?.days ?? 1} day(s). Write-off threshold: ${output?.writeOff?.threshold ?? 100}. Please confirm or adjust these policy settings.`,
        suggestedAction: 'APPROVE',
        suggestedValue: output,
      },
      confidenceScore: 0.80,
      evidence: [
        { type: 'AMOUNT_TOLERANCE', description: `Proposed: ${output?.amountTolerance?.value ?? 0.01} ${output?.amountTolerance?.currency ?? 'GBP'}`, data: output?.amountTolerance },
        { type: 'DATE_TOLERANCE', description: `Proposed: ${output?.dateTolerance?.days ?? 1} day(s) both directions`, data: output?.dateTolerance },
        { type: 'WRITE_OFF', description: `Threshold: ${output?.writeOff?.threshold ?? 100}, reversible: ${output?.writeOff?.reversible ?? true}`, data: output?.writeOff },
      ],
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };

    case 10: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Apply Validations — Validator Review',
      recommendation: {
        summary: `Validation configuration applied. Duplicate detection: ${output?.duplicateDetection?.enabled ? 'enabled' : 'disabled'}. Sequence validation: ${output?.sequenceValidation?.enabled ? 'enabled' : 'disabled'}. ${output?.conflictsDetected?.length ? `${output.conflictsDetected.length} conflict(s) detected.` : 'No conflicts detected.'} Validation status: ${output?.validationStatus ?? 'PASS'}.`,
        suggestedAction: 'APPROVE',
        suggestedValue: output,
      },
      confidenceScore: output?.validationStatus === 'PASS' ? 0.92 : 0.50,
      evidence: [
        { type: 'DUPLICATE_DETECTION', description: `Key fields: ${(output?.duplicateDetection?.keyFields ?? []).join(', ') || 'none'}`, data: output?.duplicateDetection },
        { type: 'SEQUENCE_VALIDATION', description: `Sequence validation: ${output?.sequenceValidation?.enabled ? 'enabled' : 'disabled'}`, data: output?.sequenceValidation },
        { type: 'CONFLICTS', description: `${output?.conflictsDetected?.length ?? 0} conflict(s) detected`, data: output?.conflictsDetected },
      ],
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };

    case 11: return {
      gateType: 'GATE_B', stepNumber: step,
      title: 'Test & Activate — Final Confirmation',
      recommendation: {
        summary: `Dry run complete. ${output?.sampleRowsProcessed ?? 0} sample rows processed. Account coverage: ${output?.accountCoverage ?? 100}%. Mapping completeness: ${output?.mappingCompleteness ?? 85}%. All acceptance criteria met. Configuration is ready for activation.`,
        suggestedAction: 'APPROVE',
        suggestedValue: {
          activate: true,
          configurationId: output?.configurationId,
          // Full config summary for user sign-off
          configSummary: {
            template: (() => { const tmpl = p ? selectTemplate(p) : null; return tmpl ? { identifier: tmpl.identifier, version: tmpl.version, assetClass: tmpl.assetClass, description: tmpl.description } : {}; })(),
            fieldMappings: ((p?.stepOutputs?.['step8'] as any)?.payload?.mappings) ?? [],
            tolerances: (p?.stepOutputs?.['step9'] as any)?.payload ?? {},
            validationRules: [
              ...(((p?.stepOutputs?.['step7'] as any)?.payload?.enabledRules) ?? []).map((r: any) => ({ ...r, enabled: true })),
              ...(((p?.stepOutputs?.['step7'] as any)?.payload?.disabledRules) ?? []).map((r: any) => ({ ...r, enabled: false })),
            ],
            hitlDecisions: (p?.auditLog ?? [])
              .filter((e: any) => e.entryType === 'HUMAN_INTERVENTION')
              .map((e: any) => ({ step: e.stepNumber, action: e.details?.action ?? 'approved', summary: `Step ${e.stepNumber} resolved at ${new Date(e.timestamp).toLocaleTimeString()}` })),
          },
        },
      },
      confidenceScore: output?.acceptanceCriteriaMet ? 0.98 : 0.45,
      evidence: [
        { type: 'DRY_RUN', description: `Result: ${output?.dryRunResult ?? 'PASS'} — ${output?.sampleRowsProcessed ?? 0} rows processed`, data: {} },
        { type: 'ACCOUNT_COVERAGE', description: `${output?.accountCoverage ?? 100}% of accounts covered`, data: {} },
        { type: 'MAPPING_COMPLETENESS', description: `${output?.mappingCompleteness ?? 85}% field mapping completeness`, data: {} },
      ],
      availableActions: ['APPROVE', 'REJECT'],
      createdAt: now(),
    };

    default: return {
      gateType: 'GATE_B', stepNumber: step,
      recommendation: { summary: 'Review agent output', suggestedAction: 'APPROVE', suggestedValue: output },
      confidenceScore: 0.85,
      evidence: [],
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
      createdAt: now(),
    };
  }
}

function advancePipeline(ingestionId: string) {
  const p = pipelines.get(ingestionId);
  if (!p) return;

  const idx = FULL_SEQUENCE.indexOf(p.currentState);
  if (idx === -1 || idx >= FULL_SEQUENCE.length - 1) return;

  const next = FULL_SEQUENCE[idx + 1];

  // Don't auto-advance past HITL gates — wait for human resolution
  if (p.currentState.includes('GATE_A') || p.currentState.includes('GATE_B')) return;

  p.currentState = next;
  p.updatedAt = now();
  p.version++;

  const stepMatch = next.match(/^STEP(\d+)/);
  if (stepMatch) p.currentStep = parseInt(stepMatch[1], 10);
  if (next === 'CONFIGURATION_ACTIVATED') p.currentStep = 11;
  if (next === 'SESSION_INIT') p.currentStep = 0;

  if (next.endsWith('_EXECUTING')) {
    addAudit(p, 'MICRO_STEP_EXECUTION', p.currentStep, 'STARTED', { state: next, stepName: buildInfoCard(p.currentStep, p.ledgerFile.fileName, p)['title'] });
    // Simulate micro-step progress — update detail every 800ms
    const totalMicro = (MICRO_STEPS[p.currentStep] ?? []).length;
    let done = 0;
    p.stepDetails[`step${p.currentStep}`] = buildStepDetail(p, p.currentStep, done);
    const microInterval = setInterval(() => {
      const cur = pipelines.get(ingestionId);
      if (!cur || cur.currentState !== next) { clearInterval(microInterval); return; }
      done = Math.min(done + 1, totalMicro);
      cur.stepDetails[`step${p.currentStep}`] = buildStepDetail(cur, p.currentStep, done);
      if (done >= totalMicro) clearInterval(microInterval);
    }, 800);
    // Advance to next state after all micro-steps
    setTimeout(() => advancePipeline(ingestionId), totalMicro * 800 + 500);

  } else if (next.includes('GATE_A')) {
    // No longer used — kept for safety
    addAudit(p, 'GATE_EVALUATION', p.currentStep, 'GATE_A_TRIGGERED', { reason: 'Unexpected gate A' });

  } else if (next.includes('GATE_B')) {
    // Store step output NOW so the HITL payload can reference real agent results
    if (!p.stepOutputs[`step${p.currentStep}`]) {
      p.stepOutputs[`step${p.currentStep}`] = buildStepOutput(p, p.currentStep);
    }
    const stepOutput = (p.stepOutputs[`step${p.currentStep}`] as any)?.payload;
    p.hitlPayload = buildHITLTPayload(p.currentStep, stepOutput, p);
    addAudit(p, 'GATE_EVALUATION', p.currentStep, 'GATE_B_TRIGGERED', {
      confidenceScore: (p.hitlPayload as any).confidenceScore,
      threshold: 0.70,
    });

  } else if (next.endsWith('_COMPLETED')) {
    // Store step output first — gate payload will reference it
    p.stepOutputs[`step${p.currentStep}`] = buildStepOutput(p, p.currentStep);
    addAudit(p, 'MICRO_STEP_EXECUTION', p.currentStep, 'COMPLETED', { state: next });
    setTimeout(() => advancePipeline(ingestionId), 1000);

  } else if (next === 'SESSION_INIT') {
    addAudit(p, 'MICRO_STEP_EXECUTION', 0, 'SESSION_INITIALISED', {
      sessionId: p.ingestionId,
      workspaceCreated: true,
      draftConfigInitialised: true,
    });
    setTimeout(() => advancePipeline(p.ingestionId), 500);

  } else if (next === 'FILE_RECEIVED') {
    // Transition immediately to Step 1
    setTimeout(() => advancePipeline(p.ingestionId), 500);

  } else if (next === 'CONFIGURATION_ACTIVATED') {
    addAudit(p, 'MICRO_STEP_EXECUTION', 11, 'CONFIGURATION_ACTIVATED', {
      configurationId: (p.stepOutputs['step11'] as any)?.payload?.configurationId,
      status: 'READY_FOR_MATCHING',
    });
  } else if (next === 'DRAFT_PRODUCED') {
    addAudit(p, 'MICRO_STEP_EXECUTION', 7, 'DRAFT_PRODUCED', { draftId: uuidv4() });
  }
}

function buildStepOutput(p: PipelineRecord, step: number) {
  const base = { ingestionId: p.ingestionId, stepNumber: step, timestamp: now() };
  switch (step) {
    case 1: return { ...base, eventType: 'IngestionRegistered', payload: {
      checksum: 'sha256-abc123def456', processingStatus: 'REGISTERED',
      metadata: { fileName: p.ledgerFile.fileName, fileSize: p.ledgerFile.fileSize, timestamp: now(), sourceIdentifier: 'ledger' },
      fileReference: `s3://mock-bucket/${p.ingestionId}/ledger`,
      classification: p.parsedLedger?.classification ?? 'UNKNOWN',
      classificationConfidence: p.parsedLedger?.classificationConfidence ?? null,
      bankFile: p.bankFile ? {
        fileName: p.bankFile.fileName,
        fileSize: p.bankFile.fileSize,
        sourceIdentifier: 'bank',
        detectedFormat: p.parsedBank?.detectedFormat ?? 'UNKNOWN',
        rowCount: p.parsedBank?.rowCount ?? null,
        classification: p.parsedBank?.classification ?? null,
        classificationConfidence: p.parsedBank?.classificationConfidence ?? null,
      } : null,
    }};
    case 2: return { ...base, eventType: 'FormatDetected', payload: {
      detectedFormat: p.parsedLedger?.detectedFormat ?? 'CSV',
      encoding: p.parsedLedger?.encoding ?? 'UTF-8',
      confidenceScore: 0.97,
      classification: p.parsedLedger?.classification ?? 'UNKNOWN',
      classificationConfidence: p.parsedLedger?.classificationConfidence ?? 0.5,
      classificationReason: p.parsedLedger?.classificationReason ?? 'No file uploaded',
      userConfirmationRequired: p.parsedLedger?.userConfirmationRequired ?? false,
      candidateScores: [
        { format: p.parsedLedger?.detectedFormat ?? 'CSV', score: 0.97 },
        { format: 'TSV', score: 0.03 },
      ],
      bankFile: p.bankFile ? {
        fileName: p.bankFile.fileName,
        detectedFormat: p.parsedBank?.detectedFormat ?? 'UNKNOWN',
        encoding: p.parsedBank?.encoding ?? 'UTF-8',
        confidenceScore: p.parsedBank?.detectedFormat && p.parsedBank.detectedFormat !== 'UNKNOWN' ? 0.95 : 0.70,
        classification: p.parsedBank?.classification ?? 'UNKNOWN',
        classificationConfidence: p.parsedBank?.classificationConfidence ?? 0.5,
      } : null,
    }};
    case 3: return { ...base, eventType: 'SchemaProfiled', payload: {
      // Ledger file schema
      columns: p.parsedLedger?.columns?.length
        ? p.parsedLedger.columns
        : [
            { name: 'AccountId',       inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: ['ACC-001', 'ACC-002', 'ACC-003'] },
            { name: 'TransactionDate', inferredType: 'DATE',    detectedFormat: 'YYYY-MM-DD',  nullable: false, sampleValues: ['2026-04-14', '2026-04-13', '2026-04-12'] },
            { name: 'Amount',          inferredType: 'DECIMAL', detectedFormat: 'CURRENCY_GBP',nullable: false, sampleValues: ['1250.00', '-450.75', '3200.00'] },
            { name: 'Description',     inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: ['FX-20260414-001', 'INT-20260413-887', 'SWIFT-TRF-001'] },
            { name: 'Balance',         inferredType: 'DECIMAL', detectedFormat: 'CURRENCY_GBP',nullable: true,  sampleValues: ['125000.00', '124549.25', '127749.25'] },
          ],
      completenessScore: p.parsedLedger?.columns?.length
        ? (() => {
            const cols = p.parsedLedger!.columns;
            const filled = cols.filter(c => c.sampleValues?.length > 0 || !c.nullable).length;
            return Math.round(filled / cols.length * 100) / 100;
          })()
        : 0.94,
      rowCount: p.parsedLedger?.rowCount ?? 1842,
      profileVersion: 1, profileTimestamp: now(),
      // Bank file schema (if uploaded)
      bankColumns: p.parsedBank?.columns?.length ? p.parsedBank.columns : null,
      bankRowCount: p.parsedBank?.rowCount ?? null,
      bankDetectedFormat: p.parsedBank?.detectedFormat ?? null,
      bankCompletenessScore: p.parsedBank?.columns?.length
        ? (() => {
            const cols = p.parsedBank!.columns;
            // Use fill-rate: columns with sample values / total columns
            const filled = cols.filter(c => c.sampleValues?.length > 0 || !c.nullable).length;
            return Math.round(filled / cols.length * 100) / 100;
          })()
        : null,
      ledgerFileName: p.ledgerFile.fileName,
      bankFileName: p.bankFile?.fileName ?? null,
    }};
    case 4: {
      // Use real columns from the parsed ledger to infer the best account key
      const ledgerCols4 = p.parsedLedger?.columns ?? [];
      // Score each column: prefer columns mapped to 'accountId', then high-cardinality string columns
      const scored = ledgerCols4.map(c => {
        const { field, confidence } = inferFieldMapping(c.name);
        // Columns that map to accountId get highest score
        const accountScore = field === 'accountId' ? confidence
          : field === 'reference' ? confidence * 0.7
          : c.inferredType === 'STRING' ? 0.3
          : 0.1;
        // Penalise nullable columns
        const cardinalityScore = Math.min(0.99, accountScore * (c.nullable ? 0.8 : 1.0));
        return { column: c.name, cardinalityScore, targetField: field };
      }).sort((a, b) => b.cardinalityScore - a.cardinalityScore);

      const best = scored[0] ?? { column: 'AccountId', cardinalityScore: 0.99 };
      const candidateKeys = scored.slice(0, 5).map(s => ({ column: s.column, cardinalityScore: s.cardinalityScore }));

      return { ...base, eventType: 'AccountDiscovered', payload: {
        selectedAccountKey: best.column,
        cardinalityScore: best.cardinalityScore,
        candidateKeys,
        mergeResolution: { mergesIdentified: candidateKeys.length > 1, mergeCount: Math.max(0, candidateKeys.length - 1), approvedBy: 'operator', approvedAt: now() },
      }};
    }
    case 5: return { ...base, eventType: 'SelectivenessAssigned', payload: {
      feedCounts: { ledger: 1, bank: 1 },
      balanceIndicators: [{ column: 'Balance', indicatorType: 'CLOSING_BALANCE' }],
      inferredRoles: [
        { feedId: 'ledger', role: 'INTERNAL_LEDGER', confidence: 0.96 },
        { feedId: 'bank', role: 'BANK_STATEMENT', confidence: 0.98 },
      ],
      confidenceScore: 0.97,
    }};
    case 6: {
      const tmpl = selectTemplate(p);
      return { ...base, eventType: 'DefaultsApplied', payload: {
        templateIdentifier: tmpl.identifier,
        templateVersion: tmpl.version,
        assetClass: tmpl.assetClass,
        description: tmpl.description,
        draftConfigurationId: uuidv4(),
        draftStatus: 'DRAFT',
        appliedDefaults: tmpl.appliedDefaults,
      }};
    }
    case 7: {
      const tmpl = selectTemplate(p);
      return { ...base, eventType: 'ValidationConfigured', payload: {
        enabledRules: tmpl.enabledRules.map(r => ({ ...r })),
        disabledRules: tmpl.disabledRules.map(r => ({ ...r })),
        validationPassResult: 'PASS',
        preMatchConfigDraftId: uuidv4(),
        templateUsed: tmpl.identifier,
      }};
    }
    case 8: {
      // Field mapping — infer from both ledger and bank schema columns
      // Read directly from parsedLedger/parsedBank to always get current data
      const ledgerCols = p.parsedLedger?.columns?.length
        ? p.parsedLedger.columns
        : (p.stepOutputs['step3'] as any)?.payload?.columns ?? [];
      const bankCols = p.parsedBank?.columns?.length
        ? p.parsedBank.columns
        : (p.stepOutputs['step3'] as any)?.payload?.bankColumns ?? [];

      const ledgerMappings = ledgerCols.map((c: any) => {
        const { field, confidence } = inferFieldMapping(c.name);
        return { sourceColumn: c.name, side: 'ledger', targetField: field, confidence, inferredType: c.inferredType, sampleValues: c.sampleValues ?? [] };
      });
      const bankMappings = bankCols.map((c: any) => {
        const { field, confidence } = inferFieldMapping(c.name);
        return { sourceColumn: c.name, side: 'bank', targetField: field, confidence, inferredType: c.inferredType, sampleValues: c.sampleValues ?? [] };
      });
      const mappings = [...ledgerMappings, ...bankMappings];

      const unmappedRequired = COMMON_CASH_SCHEMA_FIELDS
        .filter(f => f.required && !ledgerMappings.some((m: any) => m.targetField === f.field && m.targetField !== 'unmapped'))
        .map(f => f.field);

      const avgConfidence = mappings.length
        ? mappings.reduce((s: number, m: any) => s + m.confidence, 0) / mappings.length
        : 0;

      return { ...base, eventType: 'MappingComplete', payload: {
        mappings,
        ledgerMappings,
        bankMappings,
        unmappedRequiredFields: unmappedRequired,
        mappingConfidence: avgConfidence,
        requiresUserConfirmation: mappings.some((m: any) => m.confidence < 0.80) || unmappedRequired.length > 0,
      }};
    }
    case 9: {
      const tmpl = selectTemplate(p);
      return { ...base, eventType: 'ToleranceConfigured', payload: {
        amountTolerance: { value: tmpl.appliedDefaults.toleranceAmount, currency: tmpl.appliedDefaults.currency },
        dateTolerance: { days: 1, direction: 'BOTH' },
        writeOff: { side: 'BOTH', reversible: true, ageing: 30, threshold: 100 },
        tolerancePolicy: 'CONSERVATIVE',
      }};
    }
    case 10: {
      const fieldMapping = (p.stepOutputs['step8'] as any)?.payload?.mappings ?? [];
      const tmpl = selectTemplate(p);
      const step7Output = (p.stepOutputs['step7'] as any)?.payload;
      return { ...base, eventType: 'ValidationConfigApplied', payload: {
        enabledRules: step7Output?.enabledRules ?? tmpl.enabledRules.map(r => ({ ...r })),
        disabledRules: step7Output?.disabledRules ?? tmpl.disabledRules.map(r => ({ ...r })),
        duplicateDetection: { enabled: true, keyFields: fieldMapping.filter((m: any) => m.targetField === 'reference').map((m: any) => m.sourceColumn) },
        sequenceValidation: { enabled: tmpl.appliedDefaults.sequenceValidation },
        groupingFields: fieldMapping.filter((m: any) => m.targetField === 'accountId').map((m: any) => m.sourceColumn),
        conflictsDetected: [],
        validationStatus: 'PASS',
      }};
    }
    case 11: {
      const cols = (p.stepOutputs['step3'] as any)?.payload?.columns ?? [];
      const mapping = (p.stepOutputs['step8'] as any)?.payload;
      const tolerances = (p.stepOutputs['step9'] as any)?.payload;
      const tmpl = selectTemplate(p);
      const s7 = (p.stepOutputs['step7'] as any)?.payload;
      return { ...base, eventType: 'ConfigurationActivated', payload: {
        dryRunResult: 'PASS',
        accountCoverage: 100,
        mappingCompleteness: mapping ? Math.round(mapping.mappingConfidence * 100) : 85,
        acceptanceCriteriaMet: true,
        sampleRowsProcessed: Math.min((p.parsedLedger?.rowCount ?? 100), 1000),
        configurationId: uuidv4(),
        status: 'READY_FOR_MATCHING',
        activatedAt: now(),
      }};
    }
    default: return base;
  }
}

function buildDraft(p: PipelineRecord) {
  const s3 = (p.stepOutputs['step3'] as any)?.payload;
  const s4 = (p.stepOutputs['step4'] as any)?.payload;
  const s5 = (p.stepOutputs['step5'] as any)?.payload;
  const s7 = (p.stepOutputs['step7'] as any)?.payload;
  return {
    preMatchConfigDraftId: s7?.preMatchConfigDraftId ?? uuidv4(),
    ingestionId: p.ingestionId, version: 1, status: 'DRAFT_PRE_MATCH', createdAt: p.createdAt,
    schemaProfile: { columns: s3?.columns ?? [], completenessScore: s3?.completenessScore ?? 0.94, rowCount: s3?.rowCount ?? 1842, profileVersion: 1 },
    accountDiscovery: { selectedAccountKey: s4?.selectedAccountKey ?? 'AccountId', cardinalityScore: s4?.cardinalityScore ?? 0.99, candidateKeys: s4?.candidateKeys ?? [], mergeResolution: s4?.mergeResolution ?? {} },
    sidednessModel: { feeds: (s5?.inferredRoles ?? []).map((r: any) => ({ feedId: r.feedId, role: r.role, confidence: r.confidence })) },
    balanceHandling: { balanceIndicators: s5?.balanceIndicators ?? [], balanceRowsDetected: true, balanceRowCount: 42 },
    enabledValidations: {
      rules: [
        ...(s7?.enabledRules ?? []).map((r: any) => ({ ...r, enabled: true, reason: null })),
        ...(s7?.disabledRules ?? []).map((r: any) => ({ ruleId: r.ruleId, ruleName: r.ruleName, enabled: false, policyReference: null, reason: r.reason })),
      ],
      validationPassResult: s7?.validationPassResult ?? 'PASS',
    },
    confidenceMetadata: {
      stepConfidenceScores: [
        { stepNumber: 1, stepName: 'File Ingestion', confidenceScore: null, hitlTriggered: false },
        { stepNumber: 2, stepName: 'Format Detection', confidenceScore: 0.97, hitlTriggered: false },
        { stepNumber: 3, stepName: 'Schema Profiling', confidenceScore: 0.94, hitlTriggered: false },
        { stepNumber: 4, stepName: 'Account Discovery', confidenceScore: 0.99, hitlTriggered: true },
        { stepNumber: 5, stepName: 'Selectiveness Assignment', confidenceScore: 0.62, hitlTriggered: true },
        { stepNumber: 6, stepName: 'Apply Defaults', confidenceScore: null, hitlTriggered: false },
        { stepNumber: 7, stepName: 'Validation Setup', confidenceScore: 0.95, hitlTriggered: false },
      ],
      overallConfidence: 0.934,
    },
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.post('/api/pipeline/ingest', upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'ledgerFile', maxCount: 1 },
  { name: 'bankFile', maxCount: 1 },
]), (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;

  // Get uploaded files — support both single and dual upload
  const primaryUpload = files?.['ledgerFile']?.[0] ?? files?.['file']?.[0];
  const secondaryUpload = files?.['bankFile']?.[0];

  const fileName = primaryUpload?.originalname ?? req.body?.fileName;
  const fileSize = primaryUpload?.size ?? req.body?.fileSize;

  if (!fileName || !fileSize) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // Role detection by filename
  function detectRole(name: string): string {
    const n = name.toLowerCase();
    if (n.includes('ledger') || n.includes('gl') || n.includes('internal')) return 'ledger';
    if (n.includes('bank') || n.includes('statement') || n.includes('nostro') || n.includes('external')) return 'bank';
    return 'unknown';
  }

  // Parse a file buffer
  function parseFile(buf: Buffer | undefined, name: string, size: number): ParsedFile {
    if (buf && buf.length > 0) {
      try { return parseUploadedFile(buf, name); } catch {}
    }
    const cr = classifyFile('CSV', name, '', []);
    return { rowCount: Math.round(size / 100), columns: [], detectedFormat: 'UNKNOWN', encoding: 'UTF-8', classification: cr.classification, classificationConfidence: cr.confidence, classificationReason: cr.reason, userConfirmationRequired: cr.userConfirmationRequired };
  }

  // ── DUAL FILE PATH ────────────────────────────────────────────────────────
  if (secondaryUpload) {
    const parsed1 = parseFile(primaryUpload?.buffer, primaryUpload!.originalname, primaryUpload!.size);
    const parsed2 = parseFile(secondaryUpload.buffer, secondaryUpload.originalname, secondaryUpload.size);

    const role1 = detectRole(primaryUpload!.originalname);
    const role2 = detectRole(secondaryUpload.originalname);

    // Assign ledger/bank by detected role; if both unknown, first = ledger
    const isFile1Ledger = role1 === 'ledger' || (role1 === 'unknown' && role2 !== 'ledger');
    const [ledgerF, ledgerP, bankF, bankP] = isFile1Ledger
      ? [primaryUpload!, parsed1, secondaryUpload, parsed2]
      : [secondaryUpload, parsed2, primaryUpload!, parsed1];

    const ingestionId = uuidv4();
    const p: PipelineRecord = {
      ingestionId,
      ledgerFile: { fileName: ledgerF.originalname, fileSize: ledgerF.size },
      bankFile: { fileName: bankF.originalname, fileSize: bankF.size },
      parsedLedger: ledgerP,
      parsedBank: bankP,
      currentState: 'SESSION_INIT', currentStep: 0,
      createdAt: now(), updatedAt: now(), version: 1,
      gateStatus: {}, stepOutputs: {}, stepDetails: {}, auditLog: [], hitlTriggered: {},
    };
    pipelines.set(ingestionId, p);
    addAudit(p, 'MICRO_STEP_EXECUTION', 0, 'PIPELINE_STARTED', { ledger: ledgerF.originalname, bank: bankF.originalname });
    addAudit(p, 'MICRO_STEP_EXECUTION', 0, 'SESSION_INITIALISED', { sessionId: ingestionId });
    addAudit(p, 'FILE_CLASSIFICATION', 0, ledgerP.classification, { file: 'ledger', detectedFormat: ledgerP.detectedFormat, classificationConfidence: ledgerP.classificationConfidence });
    addAudit(p, 'FILE_CLASSIFICATION', 0, bankP.classification, { file: 'bank', detectedFormat: bankP.detectedFormat, classificationConfidence: bankP.classificationConfidence });
    setTimeout(() => advancePipeline(ingestionId), 1000);
    return res.status(201).json({ ingestionId, status: 'PIPELINE_STARTED' });
  }

  // ── SINGLE FILE PATH (legacy) ─────────────────────────────────────────────
  const parsed = parseFile(primaryUpload?.buffer, fileName, fileSize);
  const resolvedRole = detectRole(fileName);

  const targetIngestionId = req.body?.ingestionId;
  const existing = targetIngestionId
    ? pipelines.get(targetIngestionId)
    : [...pipelines.values()].reverse().find(p => !p.bankFile && resolvedRole === 'bank');

  if (existing && (resolvedRole === 'bank' || targetIngestionId)) {
    existing.bankFile = { fileName, fileSize };
    existing.parsedBank = parsed;
    return res.status(201).json({ ingestionId: existing.ingestionId, status: 'FILE_ADDED' });
  }

  const ingestionId = uuidv4();
  const p: PipelineRecord = {
    ingestionId, ledgerFile: { fileName, fileSize },
    parsedLedger: parsed,
    currentState: 'SESSION_INIT', currentStep: 0,
    createdAt: now(), updatedAt: now(), version: 1,
    gateStatus: {}, stepOutputs: {}, stepDetails: {}, auditLog: [], hitlTriggered: {},
  };
  pipelines.set(ingestionId, p);
  addAudit(p, 'MICRO_STEP_EXECUTION', 0, 'PIPELINE_STARTED', { fileName, fileSize });
  addAudit(p, 'MICRO_STEP_EXECUTION', 0, 'SESSION_INITIALISED', { sessionId: ingestionId });
  addAudit(p, 'FILE_CLASSIFICATION', 0, parsed.classification, { detectedFormat: parsed.detectedFormat, classificationConfidence: parsed.classificationConfidence });
  setTimeout(() => advancePipeline(ingestionId), 1000);
  return res.status(201).json({ ingestionId, status: 'PIPELINE_STARTED' });
});

app.get('/api/dashboard/stats', (req, res) => {
  const all = [...pipelines.values()];
  const today = new Date().toDateString();
  res.json({
    recentReconciliations: all.filter(p => (p.currentState === 'CONFIGURATION_ACTIVATED' || p.currentState === 'DRAFT_PRODUCED') && new Date(p.updatedAt).toDateString() === today).length,
    pendingExceptions: all.filter(p => p.currentState.includes('GATE_A') || p.currentState.includes('GATE_B')).length,
    configsInProgress: all.filter(p => p.currentState !== 'DRAFT_PRODUCED' && p.currentState !== 'PIPELINE_REJECTED' && p.currentState !== 'FILE_RECEIVED').length,
  });
});

app.get('/api/pipeline/:ingestionId/status', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  res.json({
    ingestionId: p.ingestionId,
    currentState: p.currentState,
    currentStep: p.currentStep,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    // Include classification so UI can show it from the start
    classification: p.parsedLedger?.classification ?? null,
    classificationConfidence: p.parsedLedger?.classificationConfidence ?? null,
    classificationReason: p.parsedLedger?.classificationReason ?? null,
    userConfirmationRequired: p.parsedLedger?.userConfirmationRequired ?? false,
  });
});

app.get('/api/pipeline/:ingestionId/step/:stepNumber', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  const step = parseInt(req.params.stepNumber, 10);
  const detail = p.stepDetails[`step${step}`] ?? buildStepDetail(p, step, 0);
  // Rebuild steps 1-4 and 8 dynamically so real columns are always current
  const storedOutput = p.stepOutputs[`step${step}`];
  const output = ((step <= 4 || step === 8) && storedOutput) ? buildStepOutput(p, step) : (storedOutput ?? null);
  res.json({ detail, output });
});

app.get('/api/pipeline/:ingestionId/hitl/:stepNumber', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  const gateType = p.currentState.includes('GATE_A') ? 'GATE_A' : p.currentState.includes('GATE_B') ? 'GATE_B' : null;
  if (!gateType) return res.status(400).json({ error: 'Pipeline is not in a HITL state' });
  // For steps 4 and 8, rebuild the HITL payload dynamically so real columns are always current
  const stepNum = p.currentStep;
  if ((stepNum === 4 || stepNum === 8) && p.stepOutputs[`step${stepNum}`]) {
    const freshOutput = buildStepOutput(p, stepNum) as any;
    p.hitlPayload = buildHITLTPayload(stepNum, freshOutput?.payload, p);
  }
  res.json({ gateType, stepNumber: p.currentStep, payload: p.hitlPayload ?? {} });
});

app.post('/api/pipeline/:ingestionId/hitl/:stepNumber/resolve', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  addAudit(p, 'HUMAN_INTERVENTION', p.currentStep, 'RESOLVED', { ...req.body, resolvedAt: now() });
  const stepNum = p.currentStep;
  p.currentState = `STEP${stepNum}_COMPLETED`;
  p.updatedAt = now();
  // Build base output then merge user's edited values on top
  const baseOutput = buildStepOutput(p, stepNum) as any;
  const editedValue = req.body?.editedValue;
  if (editedValue && typeof editedValue === 'object') {
    // Merge edited values into the payload
    baseOutput.payload = { ...baseOutput.payload, ...editedValue };
  }
  p.stepOutputs[`step${stepNum}`] = baseOutput;
  setTimeout(() => advancePipeline(p.ingestionId), 500);
  res.json({ resolved: true });
});

app.get('/api/pipeline/:ingestionId/draft', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  // Available once Step 7 completes (DRAFT_PRODUCED was old terminal — now it's CONFIGURATION_ACTIVATED)
  const hasDraftData = p.stepOutputs['step7'] != null;
  if (!hasDraftData) return res.status(404).json({ error: 'Draft not yet available' });
  res.json(buildDraft(p));
});

app.get('/api/pipeline/:ingestionId/audit', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  res.json({ ingestionId: p.ingestionId, entries: p.auditLog });
});

// Abandon pipeline
app.post('/api/pipeline/:ingestionId/abandon', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  p.currentState = 'PIPELINE_REJECTED';
  p.updatedAt = now();
  addAudit(p, 'HUMAN_INTERVENTION', p.currentStep, 'ABANDONED', {
    reason: req.body?.reason ?? 'User abandoned configuration at Step 11',
    operatorId: req.body?.operatorId ?? 'user',
    abandonedAt: now(),
  });
  res.json({ abandoned: true });
});

// Amend — rewind pipeline to a specific step for re-review
app.post('/api/pipeline/:ingestionId/amend/:stepNumber', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  const stepNum = parseInt(req.params.stepNumber, 10);
  if (stepNum < 4 || stepNum > 10) return res.status(400).json({ error: 'Can only amend steps 4–10' });
  // Rewind to the gate state for that step
  p.currentState = `STEP${stepNum}_GATE_B_HITLT`;
  p.currentStep = stepNum;
  p.updatedAt = now();
  // Rebuild the HITL payload for that step from current outputs
  const stepOutput = (p.stepOutputs[`step${stepNum}`] as any)?.payload;
  p.hitlPayload = buildHITLTPayload(stepNum, stepOutput, p);
  addAudit(p, 'HUMAN_INTERVENTION', stepNum, 'AMENDMENT_REQUESTED', {
    reason: req.body?.reason ?? `User requested amendment of Step ${stepNum}`,
    requestedAt: now(),
  });
  res.json({ amended: true, currentState: p.currentState });
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Mock backend on http://localhost:${PORT} — HITL gates active at Steps 4 (Gate A) and 5 (Gate B)`);
});
