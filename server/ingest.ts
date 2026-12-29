import crypto from 'crypto';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { PDFDocument } from 'pdf-lib';
import type {
  DocType,
  DocumentChunk,
  DocumentRecord,
  EvidenceKind,
  IngestJob,
  ReviewFlag,
} from '../src/types.ts';
import { loadDb, readPrivateFile, saveDb } from './store.ts';
import {
  generateEmbedding,
  isGeminiConfigured,
  ocrImageWithGemini,
  transcribeMediaWithGemini,
} from './gemini.ts';

const activeJobIds = new Set<string>();

export function classifyDocumentType(title: string, text: string, mimeType: string): DocType {
  const sample = `${title}\n${text.slice(0, 2500)}`.toLowerCase();
  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/')) return 'media_transcript';
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv'
  ) {
    return 'spreadsheet';
  }
  if (/\b(agreement|memorandum of understanding|mou|lease deed|master supply|indemnity|whereas|hereinafter)\b/.test(sample)) {
    return 'agreement';
  }
  if (/\b(act,\s*\d{4}|section \d+|enacted by parliament|gazette|ordinance|article \d+)\b/.test(sample)) {
    return 'legislation';
  }
  if (/\b(hon'ble|coram|supreme court of india|high court of|judgment|petitioner|respondent|held that)\b/.test(sample)) {
    return 'judgment';
  }
  if (/\[\d{1,2}:\d{2}\]/.test(sample) && /\b(transcript|call|hearing|meeting)\b/.test(sample)) {
    return 'media_transcript';
  }
  return 'case_record';
}

export function cleanNoisyText(raw: string): { cleanText: string; flags: ReviewFlag[] } {
  const flags: ReviewFlag[] = [];
  const lines = raw.split(/\r?\n/);

  // Detect repeated headers/watermarks occurring 3+ times
  const freq = new Map<string, number>();
  for (const line of lines) {
    const k = line.trim().toLowerCase();
    if (k.length > 3 && k.length < 90) {
      freq.set(k, (freq.get(k) ?? 0) + 1);
    }
  }

  let suppressedCount = 0;
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();

    const isWatermark =
      /^(confidential|draft copy|internal copy|do not distribute|scan copy|watermark|page \d+ of \d+)$/i.test(trimmed) ||
      (trimmed.includes('--- [SCAN NOISE]') && trimmed.length < 40);
    const isRepeatedHeader = (freq.get(lower) ?? 0) >= 3 && !/\b(not|no|unless|except|provided|section|clause|₹|rs\.?)\b/i.test(lower);
    const isBrokenFragment = /^[\W_]{3,}$/.test(trimmed);

    if (isWatermark || isRepeatedHeader || isBrokenFragment) {
      suppressedCount++;
      continue;
    }

    // Never strip exceptions, negations, dates, or amounts
    kept.push(trimmed.replace(/\s{2,}/g, ' '));
  }

  const cleanText = kept.join('\n').trim();

  if (suppressedCount > 0) {
    flags.push({
      kind: 'ocr_noise',
      message: `${suppressedCount} watermark/header/fragment line(s) suppressed in cleaned text while preserved in original.`,
    });
  }
  if (/\[to be finalised|\[tbd\]|\[blank\]|rs\.\s*_+|₹\s*_+/i.test(raw)) {
    flags.push({
      kind: 'missing_price',
      message: 'Document contains a blank or unfinalised pricing field. Do not guess this amount.',
      snippet: raw.match(/[^\n]{0,30}(\[to be finalised|\[tbd\]|\[blank\]|rs\.\s*_+|₹\s*_+)[^\n]{0,30}/i)?.[0],
    });
  }
  if (/signature missing|_____{4,}|unsigned|date:\s*_{3,}/i.test(raw)) {
    flags.push({
      kind: 'unsigned_block',
      message: 'Blank signature or execution line detected. Cannot confirm this document is signed.',
    });
  }
  if (/\[unclear\]|\[illegible\]|\[\d+\/\d+\]|approx\.?\s*rs/i.test(raw)) {
    flags.push({
      kind: 'uncertain_amount',
      message: 'Unclear or ambiguous figure/word detected. Review the original page before relying on it.',
    });
  }

  return { cleanText: cleanText || raw.trim(), flags };
}

function detectEvidenceKind(text: string): EvidenceKind {
  const t = text.toLowerCase();
  if (/\bprovided that|proviso\b/.test(t)) return 'proviso';
  if (/\bexcept|unless|notwithstanding|excluding\b/.test(t)) return 'exception';
  if (/\boptional|may be opted|if requested separately\b/.test(t)) return 'optional_service';
  if (/\btarget|goal|aim to|aspire\b/.test(t)) return 'target';
  if (/\bproposal|proposed|not yet accepted|subject to approval\b/.test(t)) return 'proposal';
  if (/\balleges|alleged|claims that|contends|denies\b/.test(t)) return 'allegation';
  if (/\bheld that|finding|observed|inspected|found that\b/.test(t)) return 'finding';
  if (/\bshall|must|agrees to|obligated|liable to\b/.test(t)) return 'obligation';
  return 'fact';
}

function chunkPages(
  pages: Array<{
    pageNumber: number;
    rawText: string;
    ocrUsed?: boolean;
    ocrConfidence?: number | null;
    timestampStartSec?: number | null;
    timestampEndSec?: number | null;
    bbox?: DocumentChunk['bbox'];
    extraFlags?: ReviewFlag[];
  }>,
  doc: DocumentRecord
): { chunks: DocumentChunk[]; docFlags: ReviewFlag[] } {
  const chunks: DocumentChunk[] = [];
  const docFlags: ReviewFlag[] = [];
  let offsetCursor = 0;

  for (const page of pages) {
    const { cleanText, flags } = cleanNoisyText(page.rawText);
    const mergedFlags = [...flags, ...(page.extraFlags ?? [])].map((f) => ({
      ...f,
      pageNumber: f.pageNumber ?? page.pageNumber,
    }));
    docFlags.push(...mergedFlags);

    // Clause-aware split keeping provisos/exceptions attached to preceding text
    const maxLen = 1100;
    const paragraphs = cleanText.split(/\n{2,}|(?=(?:Clause|Section|Article)\s+\d+)/i).map((p) => p.trim()).filter(Boolean);
    const buffers: string[] = [];
    let current = '';

    for (const para of paragraphs) {
      const isProviso = /^(provided that|exception:|note:|explanation:|proviso)/i.test(para);
      if (!current) {
        current = para;
      } else if (current.length + para.length + 2 <= maxLen || (isProviso && current.length < maxLen + 500)) {
        current += `\n\n${para}`;
      } else {
        buffers.push(current);
        current = para;
      }
    }
    if (current) buffers.push(current);

    if (buffers.length === 0 && cleanText.length > 0) {
      buffers.push(cleanText);
    }

    for (const buf of buffers) {
      const start = offsetCursor;
      const end = start + buf.length;
      offsetCursor = end + 2;
      const clauseMatch = buf.match(/\b((?:Clause|Section|Article)\s+\d+(?:\.\d+)*)\b/i);
      chunks.push({
        id: crypto.randomUUID(),
        documentId: doc.id,
        versionNumber: doc.activeVersion,
        caseId: doc.caseId,
        chunkIndex: chunks.length,
        pageNumber: page.pageNumber,
        sectionLabel: clauseMatch ? clauseMatch[1] : `Page ${page.pageNumber}`,
        clauseRef: clauseMatch ? clauseMatch[1] : `p.${page.pageNumber}`,
        evidenceKind: detectEvidenceKind(buf),
        rawText: page.rawText.slice(0, 3500),
        cleanText: buf,
        startOffset: start,
        endOffset: end,
        timestampStartSec: page.timestampStartSec ?? null,
        timestampEndSec: page.timestampEndSec ?? null,
        bbox: page.bbox ?? null,
        ocrUsed: Boolean(page.ocrUsed),
        ocrConfidence: page.ocrConfidence ?? null,
        reviewFlags: mergedFlags,
        embedding: null,
      });
    }
  }

  return { chunks, docFlags };
}

export async function extractPagesFromBuffer(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  selectedModel?: string
): Promise<
  Array<{
    pageNumber: number;
    rawText: string;
    ocrUsed?: boolean;
    ocrConfidence?: number | null;
    timestampStartSec?: number | null;
    timestampEndSec?: number | null;
    bbox?: DocumentChunk['bbox'];
    extraFlags?: ReviewFlag[];
  }>
> {
  const lowerName = fileName.toLowerCase();

  // Plain text / Markdown / JSON
  if (
    mimeType.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.json')
  ) {
    const content = buffer.toString('utf-8');
    const pageSplits = content.split(/\f|---+\s*page\s*\d+\s*---+/i).filter((s) => s.trim().length > 0);
    return (pageSplits.length ? pageSplits : [content]).map((rawText, idx) => ({
      pageNumber: idx + 1,
      rawText,
    }));
  }

  // DOCX
  if (
    lowerName.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const res = await mammoth.extractRawText({ buffer });
    const text = res.value || '';
    const pages = text.split(/\n{4,}/).filter((p) => p.trim().length > 0);
    return (pages.length ? pages : [text]).map((rawText, idx) => ({
      pageNumber: idx + 1,
      rawText,
    }));
  }

  // Spreadsheets (XLSX / XLS / CSV)
  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv') ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel')
  ) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    return workbook.SheetNames.map((sheetName, idx) => {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      return {
        pageNumber: idx + 1,
        rawText: `Sheet: ${sheetName}\n${csv}`,
      };
    });
  }

  // Images (OCR via Gemini vision when configured)
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName)) {
    if (isGeminiConfigured()) {
      const ocr = await ocrImageWithGemini(buffer.toString('base64'), mimeType || 'image/png', selectedModel);
      return [
        {
          pageNumber: 1,
          rawText: ocr.rawText || ocr.cleanText,
          ocrUsed: true,
          ocrConfidence: ocr.confidence,
          bbox: { x: 0.05, y: 0.08, width: 0.9, height: 0.8 },
          extraFlags: ocr.uncertainFlags,
        },
      ];
    }
    return [
      {
        pageNumber: 1,
        rawText: `[Scanned image uploaded: ${fileName}. Gemini API is not configured, so automatic OCR did not run. Connect Gemini in Settings and click Reprocess to extract text.]`,
        ocrUsed: true,
        ocrConfidence: 0,
        extraFlags: [
          {
            kind: 'ocr_noise',
            message: 'Scanned image awaiting OCR because Gemini API is unavailable.',
          },
        ],
      },
    ];
  }

  // Audio / Video transcription
  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/') || /\.(mp3|wav|m4a|mp4|webm)$/i.test(lowerName)) {
    if (isGeminiConfigured()) {
      const segments = await transcribeMediaWithGemini(buffer.toString('base64'), mimeType || 'audio/mpeg');
      return segments.map((seg, idx) => ({
        pageNumber: idx + 1,
        rawText: seg.text,
        timestampStartSec: seg.startSec,
        timestampEndSec: seg.endSec,
      }));
    }
    return [
      {
        pageNumber: 1,
        rawText: `[Media file uploaded: ${fileName}. Connect Gemini API to generate timestamped transcripts.]`,
        timestampStartSec: 0,
        timestampEndSec: 0,
        extraFlags: [
          {
            kind: 'ocr_noise',
            message: 'Audio/video transcription pending — Gemini API is not configured.',
          },
        ],
      },
    ];
  }

  // PDF — extract native text per page using pdfjs-dist legacy build, checking quality
  if (lowerName.endsWith('.pdf') || mimeType === 'application/pdf') {
    const pages: Array<{
      pageNumber: number;
      rawText: string;
      ocrUsed?: boolean;
      ocrConfidence?: number | null;
      extraFlags?: ReviewFlag[];
    }> = [];

    let pageCount = 1;
    try {
      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
      pageCount = Math.max(1, pdfDoc.getPageCount());
    } catch {
      pageCount = 1;
    }

    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
      });
      const pdf = await loadingTask.promise;
      pageCount = pdf.numPages;
      for (let p = 1; p <= Math.min(pdf.numPages, 60); p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const strings = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter(Boolean);
        const pageText = strings.join(' ').replace(/\s+/g, ' ').trim();
        const lowQuality = pageText.length < 25;
        pages.push({
          pageNumber: p,
          rawText: lowQuality
            ? `[Scanned or image-only PDF page ${p} — little native text detected. Reprocess with Gemini Vision OCR or review the PDF visually in the right-hand viewer.]`
            : pageText,
          ocrUsed: lowQuality,
          ocrConfidence: lowQuality ? 0.35 : 0.95,
          extraFlags: lowQuality
            ? [
                {
                  kind: 'ocr_noise',
                  message: `Page ${p} appears scanned or low-text. Visual verification recommended.`,
                  pageNumber: p,
                },
              ]
            : [],
        });
      }
    } catch {
      // Safe fallback if PDF text parser cannot read compressed stream
      for (let p = 1; p <= Math.min(pageCount, 10); p++) {
        pages.push({
          pageNumber: p,
          rawText: `[PDF page ${p} stored securely. Use the right-hand PDF viewer to inspect original formatting.]`,
          ocrUsed: true,
          ocrConfidence: 0.4,
          extraFlags: [
            {
              kind: 'ocr_noise',
              message: `Could not extract embedded text stream on page ${p}.`,
              pageNumber: p,
            },
          ],
        });
      }
    }

    return pages;
  }

  return [{ pageNumber: 1, rawText: buffer.toString('utf-8').slice(0, 100000) }];
}

export function enqueueIngestJob(documentId: string): IngestJob {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === documentId);
  if (!doc) throw new Error('Document not found');

  const now = new Date().toISOString();
  const job: IngestJob = {
    id: crypto.randomUUID(),
    caseId: doc.caseId,
    documentId: doc.id,
    versionNumber: doc.activeVersion,
    status: 'queued',
    totalBatches: 3,
    completedBatches: 0,
    progressPct: 5,
    attempts: 0,
    maxAttempts: 3,
    lastError: null,
    updatedAt: now,
  };
  db.jobs.push(job);
  doc.status = 'queued';
  doc.errorMessage = null;
  doc.updatedAt = now;
  saveDb();

  // Trigger bounded async runner
  setTimeout(() => {
    void processIngestJob(job.id);
  }, 50);

  return job;
}

export async function processIngestJob(jobId: string): Promise<void> {
  if (activeJobIds.has(jobId)) return;
  activeJobIds.add(jobId);

  try {
    const db = loadDb();
    const job = db.jobs.find((j) => j.id === jobId);
    if (!job) return;
    const doc = db.documents.find((d) => d.id === job.documentId);
    if (!doc || doc.status === 'deleted') {
      job.status = 'cancelled';
      job.updatedAt = new Date().toISOString();
      saveDb();
      return;
    }

    const owner = db.users.find((u) => u.id === doc.uploadedBy);
    job.status = 'running';
    job.attempts += 1;
    job.progressPct = 20;
    job.updatedAt = new Date().toISOString();
    doc.status = 'processing';
    saveDb();

    // Batch 1: Read from private storage & extract pages
    const fileBuf = readPrivateFile(doc.storagePath);
    if (!fileBuf) {
      throw new Error('Stored file could not be located in private storage.');
    }
    const pages = await extractPagesFromBuffer(fileBuf, doc.fileName, doc.mimeType, owner?.selectedModel);
    job.completedBatches = 1;
    job.progressPct = 55;
    job.updatedAt = new Date().toISOString();
    saveDb();

    // Check doc wasn't deleted while extracting
    const docCheck1 = db.documents.find((d) => d.id === doc.id);
    if (!docCheck1 || docCheck1.status === 'deleted') {
      job.status = 'cancelled';
      saveDb();
      return;
    }

    // Batch 2: Clean, classify, chunk
    const { chunks, docFlags } = chunkPages(pages, doc);
    const fullText = pages.map((p) => p.rawText).join('\n');
    doc.docType = doc.docType === 'web_snapshot' ? 'web_snapshot' : classifyDocumentType(doc.title, fullText, doc.mimeType);
    doc.pageCount = pages.length;
    doc.ocrPagesCount = pages.filter((p) => p.ocrUsed).length;
    doc.reviewFlags = docFlags.slice(0, 12);

    // Replace previous chunks for this version
    db.chunks = db.chunks.filter(
      (c) => !(c.documentId === doc.id && c.versionNumber === doc.activeVersion)
    );
    job.completedBatches = 2;
    job.progressPct = 78;
    job.updatedAt = new Date().toISOString();
    saveDb();

    // Batch 3: Compute embeddings in bounded batches (up to 16 chunks per document immediately)
    if (isGeminiConfigured()) {
      for (const chunk of chunks.slice(0, 16)) {
        const vec = await generateEmbedding(chunk.cleanText);
        if (vec) chunk.embedding = vec;
      }
    }

    // Final deletion check before marking Ready
    const docFinal = db.documents.find((d) => d.id === doc.id);
    if (!docFinal || docFinal.status === 'deleted') {
      job.status = 'cancelled';
      saveDb();
      return;
    }

    db.chunks.push(...chunks);
    doc.chunkCount = chunks.length;
    const versionEntry = doc.versions.find((v) => v.versionNumber === doc.activeVersion);
    if (versionEntry) versionEntry.pageCount = pages.length;

    // Ready ONLY after indexing succeeds
    doc.status = 'ready';
    doc.errorMessage = null;
    doc.updatedAt = new Date().toISOString();

    job.completedBatches = 3;
    job.progressPct = 100;
    job.status = 'completed';
    job.lastError = null;
    job.updatedAt = new Date().toISOString();
    saveDb();
  } catch (err) {
    const db = loadDb();
    const job = db.jobs.find((j) => j.id === jobId);
    const doc = job ? db.documents.find((d) => d.id === job.documentId) : undefined;
    const message = err instanceof Error ? err.message : 'Document processing failed';
    if (job) {
      job.lastError = message.slice(0, 260);
      job.updatedAt = new Date().toISOString();
      if (job.attempts < job.maxAttempts) {
        job.status = 'retrying';
        saveDb();
        setTimeout(() => {
          void processIngestJob(job.id);
        }, 1200 * job.attempts);
      } else {
        job.status = 'failed';
        if (doc && doc.status !== 'deleted') {
          doc.status = 'failed';
          doc.errorMessage = job.lastError;
          doc.updatedAt = new Date().toISOString();
        }
        saveDb();
      }
    }
  } finally {
    activeJobIds.delete(jobId);
  }
}
