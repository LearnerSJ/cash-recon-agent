



/**
 * Mock backend — simulates the full 7-step onboarding pipeline with HITL gates.
 */
import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { v4 as uuidv4 } from 'uuid';
import * as XLSX from 'xlsx';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';

const app = express();
app.use(express.json());

// Bedrock client for LLM-powered instruction interpretation
// Uses SSO profile if available, falls back to env credentials
import { fromSSO } from '@aws-sdk/credential-provider-sso';

const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? 'eu-west-1',
  credentials: fromSSO({ profile: 'smartstream' }),
});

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

  // ── XLSX parser — binary format, parse before any text conversion ────────
  if (ext === 'xlsx' || ext === 'xls') {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    // Pick the sheet with the most rows (workbooks often have metadata sheets first)
    let bestName = wb.SheetNames[0];
    let bestCount = -1;
    for (const n of wb.SheetNames) {
      const count = (XLSX.utils.sheet_to_json(wb.Sheets[n]!, { defval: '' }) as unknown[]).length;
      if (count > bestCount) { bestCount = count; bestName = n; }
    }
    const sheet = wb.Sheets[bestName];
    if (!sheet) return { rowCount: 0, columns: [], detectedFormat: 'XLSX', encoding: 'BINARY', ...classifyFileToFields('XLSX', filename, '', []) };
    const json = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false }) as Record<string, string>[];
    const headers = json.length ? Object.keys(json[0]) : [];
    const rowCount = json.length;
    const columns: ParsedColumn[] = headers.map(name => {
      const colValues = json.slice(0, 20).map(row => String(row[name] ?? '')).filter(Boolean);
      const { type, format } = inferType(colValues);
      const nullable = json.some(row => !row[name] || String(row[name]).trim() === '');
      return { name: name.trim(), inferredType: type, detectedFormat: format, nullable, sampleValues: [...new Set(colValues.slice(0, 5))] };
    });
    return { rowCount, columns, detectedFormat: 'XLSX', encoding: 'BINARY', ...classifyFileToFields('XLSX', filename, '', columns) };
  }

  const content = buffer.toString('utf-8');

  // ── Format detection ──────────────────────────────────────────────────────
  let detectedFormat = 'CSV';
  if (ext === 'json' || ext === 'jsonl') detectedFormat = ext === 'jsonl' ? 'JSONL' : 'JSON';
  else if (ext === 'xml' || ext === 'camt053' || ext === 'camt') detectedFormat = 'XML';
  else if (ext === 'mt940' || ext === 'sta' || content.startsWith(':20:') || content.includes('\n:20:')) detectedFormat = 'MT940';
  else if (ext === 'bai2' || content.startsWith('01,')) detectedFormat = 'BAI2';
  else if (ext === 'tsv') detectedFormat = 'TSV';
  else if (ext === 'txt') detectedFormat = 'FIXED_WIDTH';
  else if (content.split('\n')[0]?.split('\t').length > 2) detectedFormat = 'TSV';
  // Content-based XML detection for any extension
  if (detectedFormat === 'CSV' && (content.trimStart().startsWith('<?xml') || content.trimStart().startsWith('<Document'))) detectedFormat = 'XML';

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

  // ── CAMT.053 parser ─────────────────────────────────────────────────────
  if (detectedFormat === 'XML') {
    const isCamt = content.includes('urn:iso:std:iso:20022') || content.includes('camt.053');
    if (isCamt) {
      detectedFormat = 'CAMT053';

      // Use split instead of regex to avoid catastrophic backtracking on large files
      const ntryParts = content.split('<Ntry>');
      const rowCount = ntryParts.length > 1 ? ntryParts.length - 1 : 1;

      // Extract header from content before first <Ntry>
      const header = ntryParts[0] ?? '';

      const hdrMsgId    = header.match(/<MsgId>([^<]+)<\/MsgId>/)?.[1]?.trim() ?? '';
      const hdrCreDtTm  = header.match(/<CreDtTm>([^<]+)<\/CreDtTm>/)?.[1]?.trim() ?? '';
      const hdrAddtlInf = header.match(/<AddtlInf>([^<]+)<\/AddtlInf>/)?.[1]?.trim() ?? '';
      const hdrId       = header.match(/<Stmt>[^]*?<Id>([^<]+)<\/Id>/)?.[1]?.trim()
                       ?? header.match(/<Id>([^<]+)<\/Id>/)?.[1]?.trim() ?? '';
      const hdrSeqNb    = header.match(/<ElctrncSeqNb>([^<]+)<\/ElctrncSeqNb>/)?.[1]?.trim() ?? '';
      const hdrFrDtTm   = header.match(/<FrDtTm>([^<]+)<\/FrDtTm>/)?.[1]?.trim() ?? '';
      const hdrToDtTm   = header.match(/<ToDtTm>([^<]+)<\/ToDtTm>/)?.[1]?.trim() ?? '';
      const hdrIBAN     = header.match(/<IBAN>([^<]+)<\/IBAN>/)?.[1]?.trim() ?? '';
      const hdrCcy      = header.match(/<Ccy>([^<]+)<\/Ccy>/)?.[1]?.trim() ?? '';
      const hdrNm       = header.match(/<Nm>([^<]+)<\/Nm>/)?.[1]?.trim() ?? '';

      // Extract balances using split
      let hdrOpBal = '';
      let hdrClBal = '';
      const balParts = header.split('<Bal>');
      for (let bi = 1; bi < balParts.length; bi++) {
        const balEnd = balParts[bi].indexOf('</Bal>');
        const balBlock = balEnd >= 0 ? balParts[bi].slice(0, balEnd) : balParts[bi];
        const balAmt = balBlock.match(/<Amt[^>]*>([^<]+)<\/Amt>/)?.[1]?.trim() ?? '';
        if (balBlock.includes('OPBD')) hdrOpBal = balAmt;
        if (balBlock.includes('CLBD')) hdrClBal = balAmt;
      }

      const columns: ParsedColumn[] = [
        { name: 'MsgId',          inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [hdrMsgId].filter(Boolean) },
        { name: 'CreDtTm',        inferredType: 'DATETIME', detectedFormat: 'ISO-8601',   nullable: false, sampleValues: [hdrCreDtTm].filter(Boolean) },
        { name: 'AddtlInf',       inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: [hdrAddtlInf].filter(Boolean) },
        { name: 'Id',             inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [hdrId].filter(Boolean) },
        { name: 'ElctrncSeqNb',   inferredType: 'INTEGER', detectedFormat: null,          nullable: false, sampleValues: [hdrSeqNb].filter(Boolean) },
        { name: 'FrDtTm',         inferredType: 'DATETIME', detectedFormat: 'ISO-8601',   nullable: false, sampleValues: [hdrFrDtTm].filter(Boolean) },
        { name: 'ToDtTm',         inferredType: 'DATETIME', detectedFormat: 'ISO-8601',   nullable: false, sampleValues: [hdrToDtTm].filter(Boolean) },
        { name: 'IBAN',           inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [hdrIBAN].filter(Boolean) },
        { name: 'AccountCcy',     inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [hdrCcy].filter(Boolean) },
        { name: 'AccountNm',      inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: [hdrNm].filter(Boolean) },
        { name: 'OpeningBalance',  inferredType: 'DECIMAL', detectedFormat: 'CURRENCY',   nullable: false, sampleValues: [hdrOpBal].filter(Boolean) },
        { name: 'ClosingBalance',  inferredType: 'DECIMAL', detectedFormat: 'CURRENCY',   nullable: false, sampleValues: [hdrClBal].filter(Boolean) },
        { name: 'Amount',         inferredType: 'DECIMAL', detectedFormat: 'CURRENCY',    nullable: false, sampleValues: [] },
        { name: 'Currency',       inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [] },
        { name: 'CdtDbtInd',     inferredType: 'STRING',  detectedFormat: null,          nullable: false, sampleValues: [] },
        { name: 'BookingDate',    inferredType: 'DATE',    detectedFormat: 'YYYY-MM-DD',  nullable: false, sampleValues: [] },
        { name: 'ValueDate',     inferredType: 'DATE',    detectedFormat: 'YYYY-MM-DD',  nullable: false, sampleValues: [] },
        { name: 'InstrId',       inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: [] },
        { name: 'EndToEndId',    inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: [] },
        { name: 'Description',   inferredType: 'STRING',  detectedFormat: null,          nullable: true,  sampleValues: [] },
      ];

      // Fill entry-level sample values from first few entries
      for (let ei = 1; ei <= Math.min(5, ntryParts.length - 1); ei++) {
        const endIdx = ntryParts[ei].indexOf('</Ntry>');
        const entry = endIdx >= 0 ? ntryParts[ei].slice(0, endIdx) : ntryParts[ei];
        const amt = entry.match(/<Amt[^>]*>([^<]+)<\/Amt>/)?.[1]?.trim();
        const ccy = entry.match(/<Amt\s+Ccy="([^"]+)"/)?.[1]?.trim();
        const cdi = entry.match(/<CdtDbtInd>([^<]+)<\/CdtDbtInd>/)?.[1]?.trim();
        const bd  = entry.match(/<BookgDt>[^<]*<Dt>([^<]+)<\/Dt>/)?.[1]?.trim();
        const vd  = entry.match(/<ValDt>[^<]*<Dt>([^<]+)<\/Dt>/)?.[1]?.trim();
        const iid = entry.match(/<InstrId>([^<]+)<\/InstrId>/)?.[1]?.trim();
        const e2e = entry.match(/<EndToEndId>([^<]+)<\/EndToEndId>/)?.[1]?.trim();
        const desc = entry.match(/<Ustrd>([^<]+)<\/Ustrd>/)?.[1]?.trim();
        if (amt)  columns[12].sampleValues.push(amt);
        if (ccy)  columns[13].sampleValues.push(ccy);
        if (cdi)  columns[14].sampleValues.push(cdi);
        if (bd)   columns[15].sampleValues.push(bd);
        if (vd)   columns[16].sampleValues.push(vd);
        if (iid)  columns[17].sampleValues.push(iid);
        if (e2e)  columns[18].sampleValues.push(e2e);
        if (desc) columns[19].sampleValues.push(desc);
      }

      return { rowCount, columns, detectedFormat, encoding: 'UTF-8', ...classifyFileToFields(detectedFormat, filename, content, columns) };
    }
  }

  // ── Generic XML parser ────────────────────────────────────────────────────
  if (detectedFormat === 'XML') {

    // Count entries (rows)
    const rowCount = (content.match(/<Ntry>/g) ?? content.match(/<TxDtls>/g) ?? content.match(/<transaction>/gi) ?? []).length || 1;

    // Extract leaf tag names, values, and occurrence counts from the XML
    // Match <TagName>value</TagName> patterns (leaf nodes only)
    const leafRe = /<([A-Za-z][A-Za-z0-9]*)(?:\s[^>]*)?>([^<]{1,80})<\/\1>/g;
    const tagValueMap = new Map<string, string[]>();
    const tagFreqMap = new Map<string, number>();
    let lm: RegExpExecArray | null;
    while ((lm = leafRe.exec(content)) !== null) {
      const tag = lm[1];
      const val = lm[2].trim();
      if (!val) continue;
      tagFreqMap.set(tag, (tagFreqMap.get(tag) ?? 0) + 1);
      if (!tagValueMap.has(tag)) tagValueMap.set(tag, []);
      const arr = tagValueMap.get(tag)!;
      if (arr.length < 5) arr.push(val);
    }

    // Also collect all tag names (including container tags) for completeness
    const allTagMatches = content.match(/<([A-Za-z][A-Za-z0-9]*)[^>/]*>/g) ?? [];
    const allTagNames = [...new Set(allTagMatches.map(t => t.replace(/<([A-Za-z][A-Za-z0-9]*).*/, '$1')))];

    // Prefer tags that appear once per entry (transaction-level) over header-only tags.
    // Sort leaf tags by frequency (desc) so entry-level fields like Amt/CdtDbtInd come first.
    const leafTags = [...tagValueMap.keys()].sort((a, b) => (tagFreqMap.get(b) ?? 0) - (tagFreqMap.get(a) ?? 0));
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
  // Raw rows stored for Data tab preview (up to 1000 rows each)
  ledgerRows?: Record<string, string>[];
  bankRows?: Record<string, string>[];
  // Confirmed transformation rules from step 3b
  transformationRules?: TransformRule[];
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

interface TransformRule {
  ruleId: string;
  ruleType: 'FILTER' | 'ENRICHMENT' | 'TRANSLATION' | 'NORMALISATION' | 'CALCULATION' | 'DEDUPLICATION';
  ruleName: string;
  description: string;
  operation: {
    type: string;
    column?: string;
    value?: string;
    operator?: string;
    targetColumn?: string;
    expression?: string;
    format?: string;
  };
  enabled: boolean;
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
    { id: '3a.1', label: 'Extract column definitions' },
    { id: '3a.2', label: 'Sample representative rows' },
    { id: '3a.3', label: 'Infer column types', model: 'Claude Haiku' },
    { id: '3a.4', label: 'Detect date/currency/numeric formats' },
    { id: '3a.5', label: 'Evaluate completeness', model: 'Claude Sonnet' },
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

const MICRO_STEPS_3B = [
  { id: '3b.1', label: 'Detect filterable columns', model: 'Claude Haiku' },
  { id: '3b.2', label: 'Propose row filter rules', model: 'Claude Haiku' },
  { id: '3b.3', label: 'Detect enrichment opportunities', model: 'Claude Sonnet' },
  { id: '3b.4', label: 'Propose sign/DC translations' },
  { id: '3b.5', label: 'Propose date normalisation rules' },
  { id: '3b.6', label: 'Propose amount calculations', model: 'Claude Sonnet' },
  { id: '3b.7', label: 'Assess deduplication strategy' },
  { id: '3b.8', label: 'Assemble transformation ruleset' },
];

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
      title: 'Step 3a · Schema Profiling',
      mode: 'AUTO — Claude Haiku + Sonnet',
      fields: [
        { label: 'Columns Detected', value: '5' },
        { label: 'Row Count', value: '1,842' },
        { label: 'Completeness Score', value: '94%' },
        { label: 'Key Types', value: 'STRING, DATE, DECIMAL' },
        { label: 'Gate B', value: 'PASS — completeness ≥ threshold' },
      ],
    };
    case 33: return {  // internal key for 3b info card
      title: 'Step 3b · Data Transformation Rules',
      mode: 'HITL-T — Claude Haiku + Sonnet',
      fields: [
        { label: 'Filters Proposed', value: 'Checking…' },
        { label: 'Enrichments', value: 'Checking…' },
        { label: 'Translations', value: 'Checking…' },
        { label: 'Gate B', value: '⚠️ TRIGGERED — human must confirm transformation rules' },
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

// ---------------------------------------------------------------------------
// LLM-powered transformation instruction interpreter
// Uses Claude Haiku via Bedrock to parse natural language into TransformRule.
// Falls back to regex parsing if Bedrock is unavailable.
// ---------------------------------------------------------------------------
async function interpretInstructionLLM(instruction: string, columns: string[], parsedColumns?: ParsedColumn[]): Promise<{ rule: TransformRule | null; message: string }> {
  // Build column schema with types and sample values for the LLM
  const colSchema = (parsedColumns ?? []).map(c => ({
    name: c.name,
    type: c.inferredType,
    samples: c.sampleValues.slice(0, 3),
  }));
  const colSchemaStr = colSchema.length > 0
    ? colSchema.map(c => `- ${c.name} (${c.type})${c.samples.length ? ': e.g. ' + c.samples.join(', ') : ''}`).join('\n')
    : columns.map(c => `- ${c}`).join('\n');

  const systemPrompt = `You are a data transformation assistant that converts natural language instructions into structured JSON rules.

CRITICAL RULES:
1. Column names MUST be copied exactly as-is from the available columns list. Never rename, translate, or paraphrase column names.
2. Filter values MUST use the actual data values as shown in the sample values. For example if CdtDbtInd samples show "DBIT" and "CRDT", use those exact values.
3. Values MUST match the column's data type: use numbers (no quotes) for DECIMAL/INTEGER columns, use strings (quoted) for STRING/DATE columns.
4. Respond with ONLY a raw JSON object. No markdown fences, no explanation, no text before or after the JSON.

Available columns with types and sample values:
${colSchemaStr}

Supported rule types:
- FILTER_EQ: {"type":"FILTER_EQ","column":"<col>","value":"<val>"}
- FILTER_NEQ: {"type":"FILTER_NEQ","column":"<col>","value":"<val>"}
- FILTER_GT: {"type":"FILTER_GT","column":"<col>","value":"<val>"}
- FILTER_LT: {"type":"FILTER_LT","column":"<col>","value":"<val>"}
- FILTER_GTE: {"type":"FILTER_GTE","column":"<col>","value":"<val>"}
- FILTER_LTE: {"type":"FILTER_LTE","column":"<col>","value":"<val>"}
- FILTER_AND: {"type":"FILTER_AND","conditions":[{"column":"<col>","op":"eq|neq|gt|lt|gte|lte","value":"<val>"},...]}
- FILTER_OR: {"type":"FILTER_OR","conditions":[{"column":"<col>","op":"eq|neq|gt|lt|gte|lte","value":"<val>"},...]}
- FILTER_BALANCE_ROWS: {"type":"FILTER_BALANCE_ROWS","column":"<col>"}
- SIGN_FROM_DC: {"type":"SIGN_FROM_DC","column":"<amountCol>","value":"<dcCol>"}
- DERIVE_COLUMN: {"type":"DERIVE_COLUMN","targetColumn":"<name>","expression":"<expr>"}
- NORMALISE_DATE: {"type":"NORMALISE_DATE","format":"YYYY-MM-DD"}
- UPPERCASE: {"type":"UPPERCASE","column":"<col>"}
- LOWERCASE: {"type":"LOWERCASE","column":"<col>"}
- TRIM: {"type":"TRIM","column":"<col>"}
- DEDUP: {"type":"DEDUP","column":"<col>"}
- RUNNING_BALANCE: {"type":"RUNNING_BALANCE"}

Response format:
{"ruleType":"<type>","ruleName":"<short name>","description":"<human description>","operation":{...}}

If you cannot interpret, respond:
{"ruleType":null,"message":"<helpful suggestion>"}`;

  const userMessage = instruction;

  try {
    const body = JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: 300,
      temperature: 0,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const MODEL_IDS = (process.env.BEDROCK_MODEL_ID ?? '').split(',').filter(Boolean);
    if (MODEL_IDS.length === 0) {
      MODEL_IDS.push(
        'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
        'eu.anthropic.claude-sonnet-4-5-20250929-v1:0',
        'eu.anthropic.claude-3-7-sonnet-20250219-v1:0',
      );
    }

    let lastErr: Error | null = null;
    for (const modelId of MODEL_IDS) {
      try {
        const command = new InvokeModelCommand({
          modelId,
          contentType: 'application/json',
          accept: 'application/json',
          body,
        });

        const response = await bedrockClient.send(command);
        const responseBody = JSON.parse(new TextDecoder().decode(response.body));
        const rawText = responseBody.content?.[0]?.text?.trim() ?? '';
        // Strip markdown code fences if present
        const text = rawText.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();

        const parsed = JSON.parse(text);

        if (!parsed.ruleType || parsed.ruleType === null) {
          return { rule: null, message: parsed.message ?? 'I couldn\'t interpret that. Try describing what you want to do with the data.' };
        }

        const rule: TransformRule = {
          ruleId: `${parsed.ruleType}-${Date.now()}`,
          ruleType: parsed.ruleType,
          ruleName: parsed.ruleName ?? `${parsed.ruleType} rule`,
          description: parsed.description ?? '',
          operation: parsed.operation,
          enabled: true,
        };

        return { rule, message: `Applied: ${parsed.description ?? parsed.ruleName}` };
      } catch (e) {
        lastErr = e as Error;
        const msg = lastErr.message ?? '';
        // Only retry on model-not-found or legacy errors; stop on auth/other errors
        if (!msg.includes('Legacy') && !msg.includes('model identifier is invalid')) break;
      }
    }
    console.log('[LLM] Bedrock call failed, falling back to regex parser:', lastErr?.message);
    return interpretInstructionRegex(instruction, columns);
  } catch (outerErr) {
    console.log('[LLM] Unexpected error, falling back to regex parser:', (outerErr as Error).message);
    return interpretInstructionRegex(instruction, columns);
  }
}

// Regex-based fallback parser
function interpretInstructionRegex(instruction: string, columns: string[]): { rule: TransformRule | null; message: string } {
  const text = instruction.toLowerCase().trim();
  const original = instruction.trim();
  const colMatch = (hint: string) => columns.find(c => c.toLowerCase().includes(hint.toLowerCase())) ?? hint;

  // Natural language: "show me only debit/credit transactions", "only debits", "keep credits"
  const debitCreditRe = /(?:show|only|keep|filter|just)\s+(?:me\s+)?(?:only\s+)?(?:the\s+)?(debit|credit|dbit|crdt)\s*(?:transactions?|rows?|entries?)?/i;
  const dcMatch = text.match(debitCreditRe);
  if (dcMatch) {
    const dcCol = colMatch('CdtDbt') || colMatch('debit') || colMatch('DC');
    const val = dcMatch[1].toUpperCase().startsWith('D') ? 'DBIT' : 'CRDT';
    return {
      rule: {
        ruleId: `FILTER-${Date.now()}`, ruleType: 'FILTER',
        ruleName: `Filter: ${dcCol} = ${val}`,
        description: `Keep only ${val === 'DBIT' ? 'debit' : 'credit'} transactions.`,
        operation: { type: 'FILTER_EQ', column: dcCol, value: val },
        enabled: true,
      },
      message: `Added filter: keep only ${val === 'DBIT' ? 'debit' : 'credit'} transactions (${dcCol} = ${val}).`,
    };
  }

  // Natural language: "remove/exclude/delete rows where X = Y" or "only keep X = Y"
  // FILTER: "filter where X = Y", "exclude rows where X = Y", "remove rows where X is Y"
  const filterRe = /(?:filter|exclude|remove|keep|show|only)\s+(?:me\s+)?(?:rows?\s+)?(?:where|when|if|with|that\s+have)?\s*(\w+)\s*(?:=|is|equals?|==)\s*['""\u201c\u201d]?([^'""\u201c\u201d\s]+)['""\u201c\u201d]?/i;
  const filterMatch = original.match(filterRe);
  if (filterMatch) {
    const col = colMatch(filterMatch[1]);
    const val = filterMatch[2]; // preserve original case
    return {
      rule: {
        ruleId: `FILTER-${Date.now()}`, ruleType: 'FILTER',
        ruleName: `Filter: ${col} = ${val}`,
        description: `Keep only rows where ${col} equals "${val}" (case-insensitive).`,
        operation: { type: 'FILTER_EQ', column: col, value: val },
        enabled: true,
      },
      message: `Added filter: keep rows where ${col} = "${val}".`,
    };
  }

  // FILTER with comparison operators: >, <, >=, <=, !=
  const compareRe = /(?:filter|exclude|remove|keep|show|only)\s+(?:me\s+)?(?:rows?\s+)?(?:where|when|if|with|that\s+have)?\s*(\w+)\s*(>=|<=|!=|>|<)\s*['""\u201c\u201d]?([^'""\u201c\u201d\s]+)['""\u201c\u201d]?/i;
  const compareMatch = original.match(compareRe);
  if (compareMatch) {
    const col = colMatch(compareMatch[1]);
    const op = compareMatch[2];
    const val = compareMatch[3];
    const opNames: Record<string, string> = { '>': 'GT', '<': 'LT', '>=': 'GTE', '<=': 'LTE', '!=': 'NEQ' };
    const opLabels: Record<string, string> = { '>': 'greater than', '<': 'less than', '>=': 'at least', '<=': 'at most', '!=': 'not equal to' };
    const opType = `FILTER_${opNames[op] ?? 'GT'}`;
    return {
      rule: {
        ruleId: `FILTER-${Date.now()}`, ruleType: 'FILTER',
        ruleName: `Filter: ${col} ${op} ${val}`,
        description: `Keep only rows where ${col} is ${opLabels[op] ?? op} ${val}.`,
        operation: { type: opType, column: col, value: val },
        enabled: true,
      },
      message: `Added filter: keep rows where ${col} ${op} ${val}.`,
    };
  }

  // FILTER exclude: "exclude balance rows", "remove header rows"
  if (/exclude\s+balance\s+rows?|remove\s+balance\s+rows?/i.test(text)) {
    const balCol = colMatch('balance');
    return {
      rule: {
        ruleId: `FILTER-${Date.now()}`, ruleType: 'FILTER',
        ruleName: 'Exclude balance rows',
        description: 'Remove opening/closing balance rows before matching.',
        operation: { type: 'FILTER_BALANCE_ROWS', column: balCol },
        enabled: true,
      },
      message: 'Added filter: balance rows will be excluded.',
    };
  }

  // ENRICHMENT: "create column X = Y", "add column X as Y", "derive X from Y"
  const enrichRe = /(?:create|add|derive|calculate)\s+(?:column\s+)?(\w+)\s*(?:=|as|from)\s+(.+)/i;
  const enrichMatch = original.match(enrichRe);
  if (enrichMatch) {
    const targetCol = enrichMatch[1];
    const expr = enrichMatch[2].trim();
    return {
      rule: {
        ruleId: `ENRICH-${Date.now()}`, ruleType: 'ENRICHMENT',
        ruleName: `Derive ${targetCol}`,
        description: `Create new column "${targetCol}" = ${expr}.`,
        operation: { type: 'DERIVE_COLUMN', targetColumn: targetCol, expression: expr },
        enabled: true,
      },
      message: `Added enrichment: new column "${targetCol}" = ${expr}.`,
    };
  }

  // TRANSLATION: "sign amount from DC", "multiply X by -1 where Y is Z"
  if (/sign\s+amount|multiply.*by\s+-?1|apply\s+dc\s+sign|negate/i.test(text)) {
    const amtCol = colMatch('amount');
    const dcCol = colMatch('debit');
    return {
      rule: {
        ruleId: `TRANS-${Date.now()}`, ruleType: 'TRANSLATION',
        ruleName: 'Sign amount from DC indicator',
        description: `Multiply ${amtCol} by -1 where ${dcCol} = DBIT to produce signed net amount.`,
        operation: { type: 'SIGN_FROM_DC', column: amtCol, value: dcCol },
        enabled: true,
      },
      message: `Added translation: ${amtCol} will be signed using ${dcCol}.`,
    };
  }

  // NORMALISATION: "normalise dates", "standardise date format", "uppercase X"
  if (/normalise\s+dates?|standardise\s+dates?|normalize\s+dates?|date.*iso|iso.*date/i.test(text)) {
    const dateCols = columns.filter(c => /date|dt/i.test(c));
    return {
      rule: {
        ruleId: `NORM-${Date.now()}`, ruleType: 'NORMALISATION',
        ruleName: 'Normalise dates to ISO 8601',
        description: `Standardise ${dateCols.join(', ') || 'date columns'} to YYYY-MM-DD format.`,
        operation: { type: 'NORMALISE_DATE', format: 'YYYY-MM-DD' },
        enabled: true,
      },
      message: 'Added normalisation: dates will be standardised to YYYY-MM-DD.',
    };
  }

  const uppercaseRe = /uppercase\s+(\w+)|convert\s+(\w+)\s+to\s+uppercase/i;
  const uppercaseMatch = text.match(uppercaseRe);
  if (uppercaseMatch) {
    const col = colMatch(uppercaseMatch[1] ?? uppercaseMatch[2]);
    return {
      rule: {
        ruleId: `NORM-${Date.now()}`, ruleType: 'NORMALISATION',
        ruleName: `Uppercase ${col}`,
        description: `Convert all values in ${col} to uppercase.`,
        operation: { type: 'UPPERCASE', column: col },
        enabled: true,
      },
      message: `Added normalisation: ${col} will be uppercased.`,
    };
  }

  // DEDUPLICATION: "remove duplicates", "deduplicate by X"
  if (/remove\s+duplicates?|deduplicate|dedup/i.test(text)) {
    const dedupRe = /(?:by|on|using)\s+(\w+)/i;
    const dedupMatch = text.match(dedupRe);
    const col = dedupMatch ? colMatch(dedupMatch[1]) : (colMatch('ref') ?? columns[0]);
    return {
      rule: {
        ruleId: `DEDUP-${Date.now()}`, ruleType: 'DEDUPLICATION',
        ruleName: `Deduplicate by ${col}`,
        description: `Flag and remove duplicate rows based on ${col}.`,
        operation: { type: 'DEDUP', column: col },
        enabled: true,
      },
      message: `Added deduplication: duplicates detected by ${col} will be removed.`,
    };
  }

  // CALCULATION: "calculate running balance", "sum X"
  if (/running\s+balance|cumulative\s+balance/i.test(text)) {
    return {
      rule: {
        ruleId: `CALC-${Date.now()}`, ruleType: 'CALCULATION',
        ruleName: 'Running balance validation',
        description: 'Verify OpeningBalance + sum(NetAmount) = ClosingBalance.',
        operation: { type: 'RUNNING_BALANCE' },
        enabled: true,
      },
      message: 'Added calculation: running balance will be validated.',
    };
  }

  return {
    rule: null,
    message: `I couldn't interpret that instruction. Try something like:\n• "filter rows where DebitCredit = DBIT"\n• "create NetAmount = Amount × DC sign"\n• "normalise dates to ISO 8601"\n• "remove duplicates by TxnRef"`,
  };
}

// ---------------------------------------------------------------------------
// Evaluate a single condition for compound filters
function evalCondition(row: Record<string, string>, cond: { column: string; op: string; value: string | number }): boolean {
  const cellVal = row[cond.column] ?? '';
  const cmpVal = String(cond.value ?? '');
  switch (cond.op) {
    case 'eq': return cellVal.trim().toLowerCase() === cmpVal.toLowerCase();
    case 'neq': return cellVal.trim().toLowerCase() !== cmpVal.toLowerCase();
    case 'gt': return parseFloat(cellVal) > parseFloat(cmpVal);
    case 'lt': return parseFloat(cellVal) < parseFloat(cmpVal);
    case 'gte': return parseFloat(cellVal) >= parseFloat(cmpVal);
    case 'lte': return parseFloat(cellVal) <= parseFloat(cmpVal);
    default: return cellVal.trim().toLowerCase() === cmpVal.toLowerCase();
  }
}

// ---------------------------------------------------------------------------
// Apply transformation rules to rows (for transformed data preview)
// ---------------------------------------------------------------------------
function applyRules(rows: Record<string, string>[], rules: TransformRule[]): Record<string, string>[] {
  let result = [...rows];
  for (const rule of rules.filter(r => r.enabled)) {
    const op = rule.operation;
    switch (op.type) {
      case 'FILTER_EQ':
        // Case-insensitive comparison so "dbit" matches "DBIT"
        result = result.filter(r =>
          r[op.column!]?.trim().toLowerCase() === (op.value ?? '').toLowerCase()
        );
        break;
      case 'FILTER_NEQ':
        result = result.filter(r =>
          r[op.column!]?.trim().toLowerCase() !== (op.value ?? '').toLowerCase()
        );
        break;
      case 'FILTER_GT':
        result = result.filter(r => parseFloat(r[op.column!] ?? '0') > parseFloat(String(op.value ?? '0')));
        break;
      case 'FILTER_LT':
        result = result.filter(r => parseFloat(r[op.column!] ?? '0') < parseFloat(String(op.value ?? '0')));
        break;
      case 'FILTER_GTE':
        result = result.filter(r => parseFloat(r[op.column!] ?? '0') >= parseFloat(String(op.value ?? '0')));
        break;
      case 'FILTER_LTE':
        result = result.filter(r => parseFloat(r[op.column!] ?? '0') <= parseFloat(String(op.value ?? '0')));
        break;
      case 'FILTER_AND': {
        const conditions = (op as any).conditions ?? [];
        result = result.filter(r => conditions.every((c: any) => evalCondition(r, c)));
        break;
      }
      case 'FILTER_OR': {
        const conditions = (op as any).conditions ?? [];
        result = result.filter(r => conditions.some((c: any) => evalCondition(r, c)));
        break;
      }
      case 'FILTER_BALANCE_ROWS':
        result = result.filter(r => {
          const desc = Object.values(r).join(' ').toLowerCase();
          return !/(opening|closing|forward|brought)\s+balance/i.test(desc);
        });
        break;
      case 'SIGN_FROM_DC': {
        const amtCol = op.column!;
        const dcCol = op.value!;
        result = result.map(r => ({
          ...r,
          [amtCol]: r[dcCol]?.trim().toUpperCase() === 'DBIT'
            ? String(-Math.abs(parseFloat(r[amtCol]) || 0))
            : String(Math.abs(parseFloat(r[amtCol]) || 0)),
        }));
        break;
      }
      case 'DERIVE_COLUMN': {
        // Evaluate simple expressions: "colA * colB", "colA + colB", "colA / colB", or literal
        const expr = op.expression ?? '';
        const mulMatch = expr.match(/^(\w+)\s*[×*]\s*(\w+)$/i);
        const addMatch = expr.match(/^(\w+)\s*\+\s*(\w+)$/i);
        const subMatch = expr.match(/^(\w+)\s*-\s*(\w+)$/i);
        const divMatch = expr.match(/^(\w+)\s*\/\s*(\w+)$/i);
        const colRef = expr.match(/^(\w+)$/);
        result = result.map(r => {
          let val: string;
          if (mulMatch) {
            const a = parseFloat(r[mulMatch[1]] ?? '0') || 0;
            const b = parseFloat(r[mulMatch[2]] ?? '0') || 0;
            val = String(a * b);
          } else if (addMatch) {
            const a = parseFloat(r[addMatch[1]] ?? '0') || 0;
            const b = parseFloat(r[addMatch[2]] ?? '0') || 0;
            val = String(a + b);
          } else if (subMatch) {
            const a = parseFloat(r[subMatch[1]] ?? '0') || 0;
            const b = parseFloat(r[subMatch[2]] ?? '0') || 0;
            val = String(a - b);
          } else if (divMatch) {
            const a = parseFloat(r[divMatch[1]] ?? '0') || 0;
            const b = parseFloat(r[divMatch[2]] ?? '0') || 1;
            val = String(b !== 0 ? a / b : 0);
          } else if (colRef && r[colRef[1]] !== undefined) {
            val = r[colRef[1]];
          } else {
            val = expr; // literal fallback
          }
          return { ...r, [op.targetColumn!]: val };
        });
        break;
      }
      case 'NORMALISE_DATE':
        result = result.map(r => {
          const updated = { ...r };
          for (const [k, v] of Object.entries(r)) {
            if (/date|dt/i.test(k) && v) {
              const d = new Date(v);
              if (!isNaN(d.getTime())) updated[k] = d.toISOString().slice(0, 10);
            }
          }
          return updated;
        });
        break;
      case 'UPPERCASE':
        result = result.map(r => ({ ...r, [op.column!]: (r[op.column!] ?? '').toUpperCase() }));
        break;
      case 'LOWERCASE':
        result = result.map(r => ({ ...r, [op.column!]: (r[op.column!] ?? '').toLowerCase() }));
        break;
      case 'TRIM':
        result = result.map(r => ({ ...r, [op.column!]: (r[op.column!] ?? '').trim() }));
        break;
      case 'DEDUP': {
        const seen = new Set<string>();
        result = result.filter(r => {
          const key = r[op.column!] ?? '';
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        break;
      }
      case 'RUNNING_BALANCE':
        // Validate running balance — flag rows where cumulative sum diverges
        // For preview: just pass through (validation happens at matching time)
        break;
    }
  }
  return result;
}

const FULL_SEQUENCE = [
  'SESSION_INIT',           // Step 0a
  'FILE_RECEIVED',
  'STEP1_EXECUTING', 'STEP1_COMPLETED',
  'STEP2_EXECUTING', 'STEP2_COMPLETED',
  'STEP3_EXECUTING', 'STEP3_COMPLETED',
  'STEP3B_EXECUTING', 'STEP3B_GATE_B_HITLT', // Data Transformation Rules
  'STEP3B_COMPLETED',
  'STEP4_EXECUTING', 'STEP4_GATE_B_HITLT',
  'STEP4_COMPLETED',
  'STEP5_EXECUTING', 'STEP5_GATE_B_HITLT',
  'STEP5_COMPLETED',
  'STEP6_EXECUTING', 'STEP6_COMPLETED',
  'STEP7_EXECUTING', 'STEP7_GATE_B_HITLT',
  'STEP7_COMPLETED',
  'STEP8_EXECUTING', 'STEP8_GATE_B_HITLT',
  'STEP8_COMPLETED',
  'STEP9_EXECUTING', 'STEP9_GATE_B_HITLT',
  'STEP9_COMPLETED',
  'STEP10_EXECUTING', 'STEP10_GATE_B_HITLT',
  'STEP10_COMPLETED',
  'STEP11_EXECUTING', 'STEP11_GATE_B_HITLT',
  'STEP11_COMPLETED',
  'CONFIGURATION_ACTIVATED',
];

function buildStepDetail(p: PipelineRecord, step: number, microStepsDone: number): StepDetail {
  const is3b = step === 33;
  const defs = is3b ? MICRO_STEPS_3B : (MICRO_STEPS[step] ?? []);
  const stepNames: Record<number, string> = {
    1: 'File Ingestion', 2: 'Format Detection', 3: 'Schema Profiling',
    33: 'Data Transformation Rules',
    4: 'Account Discovery', 5: 'Selectiveness Assignment', 6: 'Apply Defaults',
    7: 'Validation Setup', 8: 'Field Mapping', 9: 'Tolerances & Write-offs',
    10: 'Apply Validations', 11: 'Test & Activate',
  };
  return {
    stepNumber: step,
    stepName: stepNames[step] ?? `Step ${step}`,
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

    case 33: return {
      gateType: 'GATE_B', stepNumber: 33,
      title: 'Data Transformation Rules — Review & Confirm',
      recommendation: {
        summary: `The agent proposed ${output?.rules?.length ?? 0} transformation rules (${output?.enabledCount ?? 0} enabled) covering: ${(output?.ruleTypes ?? []).join(', ')}. Review and adjust before continuing.`,
        suggestedAction: 'APPROVE',
        suggestedValue: { rules: output?.rules ?? [] },
      },
      confidenceScore: 0.88,
      evidence: (output?.rules ?? []).map((r: any) => ({
        type: r.ruleType,
        description: `${r.ruleName} — ${r.description}`,
        data: r,
      })),
      availableActions: ['APPROVE', 'EDIT', 'REJECT'],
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
  // Special case: STEP3B uses internal key 33
  if (next.startsWith('STEP3B')) p.currentStep = 33;
  if (next === 'CONFIGURATION_ACTIVATED') p.currentStep = 11;
  if (next === 'SESSION_INIT') p.currentStep = 0;

  if (next.endsWith('_EXECUTING')) {
    addAudit(p, 'MICRO_STEP_EXECUTION', p.currentStep, 'STARTED', { state: next, stepName: buildInfoCard(p.currentStep, p.ledgerFile.fileName, p)['title'] });
    // Simulate micro-step progress — update detail every 800ms
    const is3b = p.currentStep === 33;
    const totalMicro = is3b ? MICRO_STEPS_3B.length : (MICRO_STEPS[p.currentStep] ?? []).length;
    let done = 0;
    p.stepDetails[`step${p.currentStep}`] = buildStepDetail(p, p.currentStep, done);
    const microInterval = setInterval(() => {
      const cur = pipelines.get(ingestionId);
      if (!cur || cur.currentState !== next) { clearInterval(microInterval); return; }
      done = Math.min(done + 1, totalMicro);
      cur.stepDetails[`step${p.currentStep}`] = buildStepDetail(cur, p.currentStep, done);
      if (done >= totalMicro) clearInterval(microInterval);
    }, 800);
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
    case 33: {
      // Step 3b — Data Transformation Rules
      // Derive proposed rules from the parsed schema columns
      const cols3b = p.parsedLedger?.columns ?? [];
      const rules: any[] = [];

      // Filter rules — propose excluding header/footer rows if balance columns detected
      const hasBalance = cols3b.some(c => inferFieldMapping(c.name).field === 'balance');
      if (hasBalance) {
        rules.push({ ruleId: 'FILTER_001', ruleType: 'FILTER', ruleName: 'Exclude balance rows', description: 'Remove opening/closing balance rows from transaction set before matching.', enabled: true, isCustom: false, confidence: 0.90 });
      }
      const dcCol = cols3b.find(c => inferFieldMapping(c.name).field === 'debitCredit');
      if (dcCol) {
        rules.push({ ruleId: 'FILTER_002', ruleType: 'FILTER', ruleName: `Filter by ${dcCol.name}`, description: `Optionally restrict matching to CRDT-only or DBIT-only rows. Default: include all.`, enabled: false, isCustom: false, confidence: 0.75 });
      }

      // Translation rules — DC indicator to signed amount
      if (dcCol) {
        const amtCol = cols3b.find(c => inferFieldMapping(c.name).field === 'amount');
        rules.push({ ruleId: 'TRANS_001', ruleType: 'TRANSLATION', ruleName: 'Sign amount from DC indicator', description: `Multiply ${amtCol?.name ?? 'Amount'} by -1 where ${dcCol.name} = 'DBIT'. Produces a signed net amount.`, enabled: true, isCustom: false, confidence: 0.92 });
      }

      // Normalisation rules — date format
      const dateCols = cols3b.filter(c => c.inferredType === 'DATE');
      if (dateCols.length > 0) {
        rules.push({ ruleId: 'NORM_001', ruleType: 'NORMALISATION', ruleName: 'Normalise dates to ISO 8601', description: `Standardise all date columns (${dateCols.map(c => c.name).join(', ')}) to YYYY-MM-DD before matching.`, enabled: true, isCustom: false, confidence: 0.95 });
      }

      // Normalisation — currency
      const ccyCol = cols3b.find(c => inferFieldMapping(c.name).field === 'currency');
      if (ccyCol) {
        rules.push({ ruleId: 'NORM_002', ruleType: 'NORMALISATION', ruleName: 'Normalise currency codes', description: `Uppercase and trim ${ccyCol.name} to ISO 4217 standard (e.g. "gbp" → "GBP").`, enabled: true, isCustom: false, confidence: 0.88 });
      }

      // Enrichment — derive net amount
      const amtCol2 = cols3b.find(c => inferFieldMapping(c.name).field === 'amount');
      if (amtCol2 && dcCol) {
        rules.push({ ruleId: 'ENRICH_001', ruleType: 'ENRICHMENT', ruleName: 'Derive NetAmount', description: `Create derived column NetAmount = ${amtCol2.name} × (CRDT: +1, DBIT: -1). Used as the primary matching amount.`, enabled: true, isCustom: false, confidence: 0.90 });
      }

      // Calculation — running balance check
      if (hasBalance) {
        rules.push({ ruleId: 'CALC_001', ruleType: 'CALCULATION', ruleName: 'Running balance validation', description: 'Verify OpeningBalance + sum(NetAmount) = ClosingBalance. Flags sequence gaps.', enabled: true, isCustom: false, confidence: 0.85 });
      }

      // Deduplication
      const refCol = cols3b.find(c => inferFieldMapping(c.name).field === 'reference');
      if (refCol) {
        rules.push({ ruleId: 'DEDUP_001', ruleType: 'DEDUPLICATION', ruleName: 'Deduplicate by reference + amount', description: `Flag rows where ${refCol.name} + Amount appear more than once within the same ValueDate.`, enabled: true, isCustom: false, confidence: 0.88 });
      }

      const enabledCount = rules.filter(r => r.enabled).length;
      return { ...base, eventType: 'TransformationRulesDerived', payload: {
        rules,
        enabledCount,
        ruleTypes: [...new Set(rules.map(r => r.ruleType))],
        requiresUserConfirmation: true,
      }};
    }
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

  // Extract up to 1000 rows as key-value objects for the Data tab
  function extractRows(buf: Buffer | undefined, name: string, parsed: ParsedFile): Record<string, string>[] {
    if (!buf || buf.length === 0 || !parsed.columns.length) return [];

    const ext = name.split('.').pop()?.toLowerCase() ?? '';

    // XLSX — binary, handle before string conversion
    if (parsed.detectedFormat === 'XLSX' || ext === 'xlsx' || ext === 'xls') {
      try {
        const wb = XLSX.read(buf, { type: 'buffer' });
        let bestName = wb.SheetNames[0];
        let bestCount = -1;
        for (const n of wb.SheetNames) {
          const count = (XLSX.utils.sheet_to_json(wb.Sheets[n]!, { defval: '' }) as unknown[]).length;
          if (count > bestCount) { bestCount = count; bestName = n; }
        }
        const sheet = wb.Sheets[bestName];
        if (!sheet) return [];
        return (XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false }) as Record<string, string>[])
          .slice(0, 1000)
          .map(row => {
            const out: Record<string, string> = {};
            Object.keys(row).forEach(k => { out[k.trim()] = String(row[k] ?? ''); });
            return out;
          });
      } catch { return []; }
    }

    try {
      const content = buf.toString('utf-8');
      const cols = parsed.columns;
      // Re-detect format from filename + content (parsedFile.detectedFormat may be null)
      let fmt = parsed.detectedFormat ?? 'CSV';
      if (!fmt || fmt === 'UNKNOWN') {
        if (ext === 'jsonl') fmt = 'JSONL';
        else if (ext === 'xml' || ext === 'camt053' || ext === 'camt') fmt = 'CAMT053';
        else if (ext === 'mt940' || ext === 'sta') fmt = 'MT940';
        else if (ext === 'bai2') fmt = 'BAI2';
        else if (ext === 'txt') fmt = 'FIXED_WIDTH';
        else if (ext === 'tsv') fmt = 'TSV';
        else fmt = 'CSV';
      }

      if (fmt === 'FIXED_WIDTH') {
        // Use column names from parsed schema — positions derived from sample values
        const lines = content.split('\n').filter(l => l.trim()).slice(0, 1000);
        // Rebuild boundaries from the parser logic (simplified: use known positions if available)
        // Fall back to splitting by consistent whitespace
        return lines.map(line => {
          const row: Record<string, string> = {};
          cols.forEach(c => {
            // Find the value by searching for it in the line based on sample values
            row[c.name] = '—';
          });
          // Use the fixed positions we know work for this format
          const POSITIONS = [
            { start: 0, end: 23 }, { start: 23, end: 33 }, { start: 33, end: 43 },
            { start: 43, end: 47 }, { start: 47, end: 50 }, { start: 50, end: 65 },
            { start: 65, end: 80 }, { start: 80, end: 92 }, { start: 92, end: 107 },
            { start: 107, end: 146 },
          ];
          cols.forEach((c, i) => {
            const pos = POSITIONS[i];
            if (pos) row[c.name] = line.slice(pos.start, pos.end).trim();
          });
          return row;
        });
      }

      if (fmt === 'CSV' || fmt === 'TSV') {
        const firstLine = content.split('\n')[0] ?? '';
        // Auto-detect delimiter: pipe > semicolon > tab > comma
        let delimiter = ',';
        if (fmt === 'TSV') delimiter = '\t';
        else {
          const candidates: [string, number][] = [['|', 0], [';', 0], ['\t', 0], [',', 0]];
          for (const c of candidates) c[1] = firstLine.split(c[0]).length - 1;
          delimiter = candidates.sort((a, b) => b[1] - a[1])[0][0];
        }
        const records = parse(content, { delimiter, skip_empty_lines: true, trim: true, relax_column_count: true }) as string[][];
        if (records.length < 2) return [];
        const headers = records[0];
        return records.slice(1, 1001).map(row => {
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => { obj[h.trim()] = row[i] ?? ''; });
          return obj;
        });
      }

      if (fmt === 'JSONL') {
        return content.split('\n').filter(l => l.trim()).slice(0, 1000).map(l => {
          try { return JSON.parse(l) as Record<string, string>; } catch { return {}; }
        });
      }

      if (fmt === 'MT940') {
        const accountId = content.match(/:25:\s*([^\r\n]+)/)?.[1]?.trim() ?? '';
        const stmtNum   = content.match(/:28C:\s*([^\r\n]+)/)?.[1]?.trim() ?? '';
        const openBal   = content.match(/:60F:\s*([^\r\n]+)/)?.[1]?.trim() ?? '';
        const closeBal  = content.match(/:62F:\s*([^\r\n]+)/)?.[1]?.trim() ?? '';
        const txnRef    = content.match(/:20:\s*([^\r\n]+)/)?.[1]?.trim() ?? '';
        const txBlocks  = content.match(/:61:[\s\S]*?(?=:61:|:62[FM]:|$)/g) ?? [];
        if (!txBlocks.length) return [];
        return txBlocks.slice(0, 1000).map(block => {
          const row: Record<string, string> = {};
          cols.forEach(c => { row[c.name] = ''; });
          row['TransactionRef']  = txnRef;
          row['AccountId']       = accountId;
          row['StatementNumber'] = stmtNum;
          row['OpeningBalance']  = openBal;
          row['ClosingBalance']  = closeBal;
          const line61 = block.match(/:61:([^\r\n]+)/)?.[1] ?? '';
          const m = line61.match(/^(\d{6})(?:\d{4})?([CD]R?)([A-Z])?([\d,]+)/);
          if (m) {
            row['ValueDate']       = m[1] ?? '';
            row['TransactionCode'] = m[2] ?? '';
            row['Amount']          = (m[4] ?? '').replace(',', '.');
          }
          row['Description'] = block.match(/:86:([^\r\n]+)/)?.[1]?.trim() ?? '';
          return row;
        });
      }

      if (fmt === 'BAI2') {
        const txLines = content.split('\n').filter(l => /^16,/.test(l.trim()));
        if (!txLines.length) return [];
        return txLines.slice(0, 1000).map(line => {
          const parts = line.trim().replace(/\/$/, '').split(',');
          const row: Record<string, string> = {};
          cols.forEach(c => { row[c.name] = ''; });
          row['RecordCode']  = parts[0] ?? '';
          row['TypeCode']    = parts[1] ?? '';
          row['Amount']      = parts[2] ?? '';
          row['FundsType']   = parts[3] ?? '';
          row['BankRef']     = parts[4] ?? '';
          row['CustomerRef'] = parts[5] ?? '';
          row['Description'] = parts.slice(6).join(',');
          return row;
        });
      }

      if (fmt === 'CAMT053' || fmt === 'XML') {
        // Extract header-level values using the content before first <Ntry>
        const ntryParts = content.split('<Ntry>');
        const header = ntryParts[0] ?? '';
        const hdrMsgId    = header.match(/<MsgId>([^<]+)<\/MsgId>/)?.[1]?.trim() ?? '';
        const hdrCreDtTm  = header.match(/<CreDtTm>([^<]+)<\/CreDtTm>/)?.[1]?.trim() ?? '';
        const hdrAddtlInf = header.match(/<AddtlInf>([^<]+)<\/AddtlInf>/)?.[1]?.trim() ?? '';
        const hdrId       = header.match(/<Id>([^<]+)<\/Id>/)?.[1]?.trim() ?? '';
        const hdrSeqNb    = header.match(/<ElctrncSeqNb>([^<]+)<\/ElctrncSeqNb>/)?.[1]?.trim() ?? '';
        const hdrFrDtTm   = header.match(/<FrDtTm>([^<]+)<\/FrDtTm>/)?.[1]?.trim() ?? '';
        const hdrToDtTm   = header.match(/<ToDtTm>([^<]+)<\/ToDtTm>/)?.[1]?.trim() ?? '';
        const hdrIBAN     = header.match(/<IBAN>([^<]+)<\/IBAN>/)?.[1]?.trim() ?? '';
        const hdrCcy      = header.match(/<Ccy>([^<]+)<\/Ccy>/)?.[1]?.trim() ?? '';
        const hdrNm       = header.match(/<Nm>([^<]+)<\/Nm>/)?.[1]?.trim() ?? '';
        let hdrOpBal = '';
        let hdrClBal = '';
        const balParts = header.split('<Bal>');
        for (let bi = 1; bi < balParts.length; bi++) {
          const balEnd = balParts[bi].indexOf('</Bal>');
          const balBlock = balEnd >= 0 ? balParts[bi].slice(0, balEnd) : balParts[bi];
          const balAmt = balBlock.match(/<Amt[^>]*>([^<]+)<\/Amt>/)?.[1]?.trim() ?? '';
          if (balBlock.includes('OPBD')) hdrOpBal = balAmt;
          if (balBlock.includes('CLBD')) hdrClBal = balAmt;
        }

        if (ntryParts.length < 2) return [];
        const rows: Record<string, string>[] = [];
        for (let i = 1; i < ntryParts.length && rows.length < 1000; i++) {
          const endIdx = ntryParts[i].indexOf('</Ntry>');
          const entry = endIdx >= 0 ? ntryParts[i].slice(0, endIdx) : ntryParts[i];
          const row: Record<string, string> = {};
          cols.forEach(c => { row[c.name] = ''; });
          row['MsgId']          = hdrMsgId;
          row['CreDtTm']        = hdrCreDtTm;
          row['AddtlInf']       = hdrAddtlInf;
          row['Id']             = hdrId;
          row['ElctrncSeqNb']   = hdrSeqNb;
          row['FrDtTm']         = hdrFrDtTm;
          row['ToDtTm']         = hdrToDtTm;
          row['IBAN']           = hdrIBAN;
          row['AccountCcy']     = hdrCcy;
          row['AccountNm']      = hdrNm;
          row['OpeningBalance']  = hdrOpBal;
          row['ClosingBalance']  = hdrClBal;
          row['Amount']      = entry.match(/<Amt[^>]*>([^<]+)<\/Amt>/)?.[1]?.trim() ?? '';
          row['Currency']    = entry.match(/<Amt\s+Ccy="([^"]+)"/)?.[1]?.trim() ?? '';
          row['CdtDbtInd']  = entry.match(/<CdtDbtInd>([^<]+)<\/CdtDbtInd>/)?.[1]?.trim() ?? '';
          row['BookingDate'] = entry.match(/<BookgDt>[^<]*<Dt>([^<]+)<\/Dt>/)?.[1]?.trim() ?? '';
          row['ValueDate']  = entry.match(/<ValDt>[^<]*<Dt>([^<]+)<\/Dt>/)?.[1]?.trim() ?? '';
          row['InstrId']    = entry.match(/<InstrId>([^<]+)<\/InstrId>/)?.[1]?.trim() ?? '';
          row['EndToEndId'] = entry.match(/<EndToEndId>([^<]+)<\/EndToEndId>/)?.[1]?.trim() ?? '';
          row['Description'] = entry.match(/<Ustrd>([^<]+)<\/Ustrd>/)?.[1]?.trim() ?? '';
          rows.push(row);
        }
        return rows;
      }

      return [];
    } catch { return []; }
  }

  // ── DUAL FILE PATH ────────────────────────────────────────────────────────
  if (secondaryUpload) {
    const parsed1 = parseFile(primaryUpload?.buffer, primaryUpload!.originalname, primaryUpload!.size);
    const parsed2 = parseFile(secondaryUpload.buffer, secondaryUpload.originalname, secondaryUpload.size);

    const role1 = detectRole(primaryUpload!.originalname);
    const role2 = detectRole(secondaryUpload.originalname);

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
      ledgerRows: extractRows(ledgerF.buffer, ledgerF.originalname, ledgerP),
      bankRows: extractRows(bankF.buffer, bankF.originalname, bankP),
      transformationRules: [],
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
  // Rebuild steps 1-4, 3b (33), and 8 dynamically so real columns are always current
  const storedOutput = p.stepOutputs[`step${step}`];
  const output = ((step <= 4 || step === 8 || step === 33) && storedOutput) ? buildStepOutput(p, step) : (storedOutput ?? null);
  res.json({ detail, output });
});

app.get('/api/pipeline/:ingestionId/hitl/:stepNumber', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });
  const gateType = p.currentState.includes('GATE_A') ? 'GATE_A' : p.currentState.includes('GATE_B') ? 'GATE_B' : null;
  if (!gateType) return res.status(400).json({ error: 'Pipeline is not in a HITL state' });
  // For steps 4, 8, and 3b rebuild the HITL payload dynamically so real columns are always current
  const stepNum = p.currentStep;
  if ((stepNum === 4 || stepNum === 8 || stepNum === 33) && p.stepOutputs[`step${stepNum}`]) {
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
  // Step 3b uses STEP3B_COMPLETED, not STEP33_COMPLETED
  p.currentState = stepNum === 33 ? 'STEP3B_COMPLETED' : `STEP${stepNum}_COMPLETED`;
  p.updatedAt = now();
  // For step 3b, persist confirmed transformation rules
  if (stepNum === 33 && req.body?.editedValue?.rules) {
    p.transformationRules = req.body.editedValue.rules;
  }
  const baseOutput = buildStepOutput(p, stepNum) as any;
  const editedValue = req.body?.editedValue;
  if (editedValue && typeof editedValue === 'object') {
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

// GET /api/pipeline/:id/data?side=ledger|bank&view=raw|transformed&page=0
app.get('/api/pipeline/:ingestionId/data', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });

  const side = (req.query.side as string) ?? 'ledger';
  const view = (req.query.view as string) ?? 'raw';
  const page = parseInt((req.query.page as string) ?? '0', 10);
  const pageSize = 100;

  const rawRows = side === 'bank' ? (p.bankRows ?? []) : (p.ledgerRows ?? []);
  const baseColumns = side === 'bank'
    ? (p.parsedBank?.columns?.map(c => c.name) ?? [])
    : (p.parsedLedger?.columns?.map(c => c.name) ?? []);

  const applicableRules = (p.transformationRules ?? []).filter(
    (r: any) => !r.target || r.target === 'both' || r.target === side
  );
  const rows = view === 'transformed' && applicableRules.length
    ? applyRules(rawRows, applicableRules)
    : rawRows;

  // For transformed view, derive columns from actual row keys so derived columns appear
  const columns = view === 'transformed' && rows.length > 0
    ? (() => {
        const seen = new Set<string>(baseColumns);
        const extra: string[] = [];
        for (const row of rows.slice(0, 10)) {
          for (const k of Object.keys(row)) {
            if (!seen.has(k)) { seen.add(k); extra.push(k); }
          }
        }
        return [...baseColumns, ...extra];
      })()
    : baseColumns;

  const total = rows.length;
  const paged = rows.slice(page * pageSize, (page + 1) * pageSize);

  res.json({
    side, view, columns, total, page, pageSize,
    rows: paged,
    transformationRules: p.transformationRules ?? [],
  });
});

// POST /api/pipeline/:id/transform/interpret
app.post('/api/pipeline/:ingestionId/transform/interpret', async (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });

  const { instruction } = req.body;
  if (!instruction?.trim()) return res.status(400).json({ error: 'instruction required' });

  const columns = p.parsedLedger?.columns?.map(c => c.name) ?? [];
  const parsedColumns = p.parsedLedger?.columns ?? [];
  const result = await interpretInstructionLLM(instruction, columns, parsedColumns);
  res.json(result);
});

// POST /api/pipeline/:id/transform/confirm
app.post('/api/pipeline/:ingestionId/transform/confirm', (req, res) => {
  const p = pipelines.get(req.params.ingestionId);
  if (!p) return res.status(404).json({ error: 'Pipeline not found' });

  const { rules } = req.body;
  p.transformationRules = rules ?? [];
  p.updatedAt = now();
  addAudit(p, 'HUMAN_INTERVENTION', 33, 'TRANSFORMATION_RULES_CONFIRMED', {
    ruleCount: p.transformationRules.length,
    rules: p.transformationRules.map((r: TransformRule) => r.ruleName),
  });
  res.json({ confirmed: true, ruleCount: p.transformationRules.length });
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Mock backend on http://localhost:${PORT} — HITL gates active at Steps 4 (Gate A) and 5 (Gate B)`);
});
