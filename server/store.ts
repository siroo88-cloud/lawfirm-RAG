import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  UserProfile,
  CaseRecord,
  DocumentRecord,
  DocumentChunk,
  IngestJob,
  ChatThread,
  ChatMessage,
  SavedAnswer,
  WebSource,
  ResearchTemplate,
} from '../src/types.ts';
import { hashPassword, resolveConfinedPath, sha256Text } from './security.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORAGE_DIR = path.join(DATA_DIR, 'private-storage');
const DB_FILE = path.join(DATA_DIR, 'caseleaf-db.json');

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  process.env.SUPABASE_SECRET_KEY ||
  crypto.randomBytes(32).toString('hex');

export interface StoredUser extends UserProfile {
  passwordHash: string;
  emailConfirmed: boolean;
  confirmToken?: string;
  resetToken?: string;
  resetExpiresAt?: number;
}

export interface StoredSession {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface DatabaseState {
  users: StoredUser[];
  sessions: StoredSession[];
  cases: CaseRecord[];
  documents: DocumentRecord[];
  chunks: DocumentChunk[];
  jobs: IngestJob[];
  chats: ChatThread[];
  messages: ChatMessage[];
  savedAnswers: SavedAnswer[];
  webSources: WebSource[];
  templates: ResearchTemplate[];
}

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

function emptyState(): DatabaseState {
  return {
    users: [],
    sessions: [],
    cases: [],
    documents: [],
    chunks: [],
    jobs: [],
    chats: [],
    messages: [],
    savedAnswers: [],
    webSources: [],
    templates: [],
  };
}

let memoryState: DatabaseState | null = null;

export function loadDb(): DatabaseState {
  ensureDirs();
  if (memoryState) return memoryState;
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DatabaseState>;
      memoryState = {
        ...emptyState(),
        ...parsed,
      };
      return memoryState;
    } catch {
      memoryState = emptyState();
      return memoryState;
    }
  }
  memoryState = emptyState();
  saveDb();
  return memoryState;
}

export function saveDb(): void {
  ensureDirs();
  if (!memoryState) return;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(memoryState, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function toPublicUser(user: StoredUser): UserProfile {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    preferredLanguage: user.preferredLanguage,
    selectedModel: user.selectedModel,
    useLocalSearchOnly: user.useLocalSearchOnly,
    isDemo: user.isDemo,
    createdAt: user.createdAt,
  };
}

export function createSession(userId: string): StoredSession {
  const db = loadDb();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: StoredSession = {
    token,
    userId,
    createdAt: now,
    expiresAt: now + 7 * 24 * 60 * 60 * 1000, // 7 days
  };
  // Prune expired sessions opportunistically
  db.sessions = db.sessions.filter((s) => s.expiresAt > now);
  db.sessions.push(session);
  saveDb();
  return session;
}

export function getUserBySessionToken(token: string | undefined | null): StoredUser | null {
  if (!token) return null;
  const db = loadDb();
  const now = Date.now();
  const session = db.sessions.find((s) => s.token === token && s.expiresAt > now);
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) ?? null;
}

export function deleteSession(token: string): void {
  const db = loadDb();
  db.sessions = db.sessions.filter((s) => s.token !== token);
  saveDb();
}

export function signDownloadToken(caseId: string, documentId: string, versionNumber: number, userId: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes expiring link
  const payload = `${caseId}.${documentId}.${versionNumber}.${userId}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return {
    token: Buffer.from(`${payload}.${sig}`).toString('base64url'),
    expiresAt,
  };
}

export function verifyDownloadToken(token: string): { caseId: string; documentId: string; versionNumber: number; userId: string } | null {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf-8');
    const parts = decoded.split('.');
    if (parts.length !== 6) return null;
    const [caseId, documentId, versionStr, userId, expiresStr, sig] = parts;
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
    const payload = `${caseId}.${documentId}.${versionStr}.${userId}.${expiresStr}`;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    return {
      caseId,
      documentId,
      versionNumber: Number(versionStr),
      userId,
    };
  } catch {
    return null;
  }
}

export function writePrivateFile(caseId: string, fileName: string, content: Buffer): string {
  ensureDirs();
  const relPath = path.join(caseId, fileName);
  const absPath = resolveConfinedPath(STORAGE_DIR, [caseId, fileName]);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content);
  return relPath;
}

export function readPrivateFile(relPath: string): Buffer | null {
  try {
    const parts = relPath.split(/[\\/]/).filter(Boolean);
    const absPath = resolveConfinedPath(STORAGE_DIR, parts);
    if (!fs.existsSync(absPath)) return null;
    return fs.readFileSync(absPath);
  } catch {
    return null;
  }
}

export function deletePrivateFile(relPath: string): void {
  try {
    const parts = relPath.split(/[\\/]/).filter(Boolean);
    const absPath = resolveConfinedPath(STORAGE_DIR, parts);
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
  } catch {
    // ignore missing file during purge
  }
}

export function userCanAccessCase(userId: string, caseId: string): CaseRecord | null {
  const db = loadDb();
  const c = db.cases.find((item) => item.id === caseId);
  if (!c) return null;
  if (c.ownerId === userId || c.memberIds.includes(userId)) return c;
  return null;
}

export function createDemoUserWithRandomPassword(): StoredUser {
  const db = loadDb();
  const nowIso = new Date().toISOString();
  const demoId = crypto.randomUUID();
  const randomSecret = crypto.randomBytes(24).toString('hex');
  const demoUser: StoredUser = {
    id: demoId,
    email: `workspace-${demoId.slice(0, 6)}@demo.caseleaf.in`,
    fullName: 'Adv. Meera Deshmukh (Demo)',
    role: 'lawyer',
    preferredLanguage: 'en',
    selectedModel: 'gemini-helium',
    useLocalSearchOnly: false,
    isDemo: true,
    emailConfirmed: true,
    passwordHash: hashPassword(randomSecret),
    createdAt: nowIso,
  };
  db.users.push(demoUser);
  saveDb();
  seedSampleCaseForUser(demoUser.id);
  return demoUser;
}

/**
 * Seeds a realistic FICTIONAL Indian commercial arbitration sample case
 * containing contradictory evidence, noisy OCR scan flags, missing price schedule,
 * unsigned block, optional service clause, and media transcript timestamps.
 */
export function seedSampleCaseForUser(userId: string): CaseRecord {
  const db = loadDb();
  const now = new Date().toISOString();
  const caseId = crypto.randomUUID();

  const sampleCase: CaseRecord = {
    id: caseId,
    ownerId: userId,
    memberIds: [userId],
    title: 'Kaveri Solar v. Vindhya Grid (Sample)',
    matterNumber: 'ARB/ND/2024/019',
    jurisdiction: 'India — New Delhi',
    courtOrForum: 'Ad-hoc Arbitration (Seat: New Delhi)',
    description:
      'Fictional sample dispute involving delayed supply of 200 solar inverters, disputed unit pricing, monsoon storage damage, and an unsigned draft Master Supply Agreement.',
    status: 'active',
    isSample: true,
    createdAt: now,
    updatedAt: now,
  };
  db.cases.push(sampleCase);

  const docsSpec: Array<{
    title: string;
    fileName: string;
    docType: DocumentRecord['docType'];
    collectionName: string;
    tags: string[];
    documentDate: string;
    sourceUrl?: string;
    reviewFlags: DocumentRecord['reviewFlags'];
    ocrPagesCount: number;
    chunks: Array<{
      pageNumber: number;
      sectionLabel: string;
      clauseRef: string;
      evidenceKind: DocumentChunk['evidenceKind'];
      rawText: string;
      cleanText: string;
      ocrUsed?: boolean;
      ocrConfidence?: number | null;
      bbox?: DocumentChunk['bbox'];
      timestampStartSec?: number | null;
      timestampEndSec?: number | null;
      reviewFlags?: DocumentChunk['reviewFlags'];
    }>;
  }> = [
    {
      title: 'Master Supply Agreement (Draft Copy)',
      fileName: 'kaveri_vindhya_msa_2024.txt',
      docType: 'agreement',
      collectionName: 'Contracts',
      tags: ['MSA', 'Draft', 'Unsigned'],
      documentDate: '2024-05-02',
      ocrPagesCount: 0,
      reviewFlags: [
        {
          kind: 'missing_price',
          message: 'Annexure B pricing schedule is blank. Do not assume a unit price from this agreement.',
          pageNumber: 2,
          snippet: 'Unit price: [To be finalised in Annexure B]',
        },
        {
          kind: 'unsigned_block',
          message: 'Signature lines on page 4 are blank. Execution status cannot be confirmed from this file.',
          pageNumber: 4,
          snippet: 'For Vindhya Grid Components LLP: ___________________ (Signature missing)',
        },
      ],
      chunks: [
        {
          pageNumber: 1,
          sectionLabel: 'Clause 1 · Parties & Scope',
          clauseRef: 'Clause 1.1',
          evidenceKind: 'obligation',
          rawText:
            'DRAFT — FICTIONAL SAMPLE. Clause 1.1: Vindhya Grid Components LLP ("Supplier") agrees to manufacture and deliver grid-tied solar inverters to Kaveri Solar Infrastructure Pvt. Ltd. ("Buyer") at the Jaipur depot.',
          cleanText:
            'Clause 1.1: Vindhya Grid Components LLP ("Supplier") agrees to manufacture and deliver grid-tied solar inverters to Kaveri Solar Infrastructure Pvt. Ltd. ("Buyer") at the Jaipur depot.',
        },
        {
          pageNumber: 2,
          sectionLabel: 'Clause 4 · Payment & Pricing Schedule',
          clauseRef: 'Clause 4.2',
          evidenceKind: 'proviso',
          rawText:
            'Clause 4.2: Payment shall be released within 30 days of commissioning. Unit price: [To be finalised in Annexure B]. Provided that where any invoice is disputed in good faith in writing within 10 days of receipt, late-payment interest shall not accrue on the disputed portion until resolution.',
          cleanText:
            'Clause 4.2: Payment shall be released within 30 days of commissioning. Unit price: [To be finalised in Annexure B]. Provided that where any invoice is disputed in good faith in writing within 10 days of receipt, late-payment interest shall not accrue on the disputed portion until resolution.',
          reviewFlags: [
            {
              kind: 'missing_price',
              message: 'Unit price is left blank ("[To be finalised in Annexure B]").',
              pageNumber: 2,
            },
          ],
        },
        {
          pageNumber: 3,
          sectionLabel: 'Clause 9 · Liquidated Damages & Force Majeure',
          clauseRef: 'Clause 9.1',
          evidenceKind: 'exception',
          rawText:
            'Clause 9.1: Delay in delivery attracts liquidated damages at 0.5% per week of delay, capped at 5% of the value of the undelivered portion only. Exception: No liquidated damages shall apply to delays caused by Force Majeure events notified in writing within 7 days of occurrence.',
          cleanText:
            'Clause 9.1: Delay in delivery attracts liquidated damages at 0.5% per week of delay, capped at 5% of the value of the undelivered portion only. Exception: No liquidated damages shall apply to delays caused by Force Majeure events notified in writing within 7 days of occurrence.',
        },
        {
          pageNumber: 4,
          sectionLabel: 'Execution Block & Governing Law',
          clauseRef: 'Clause 14.3',
          evidenceKind: 'fact',
          rawText:
            'Clause 14.3: This Agreement is governed by the laws of India. Disputes shall be referred to a sole arbitrator seated in New Delhi. For Kaveri Solar: ___________________ For Vindhya Grid Components LLP: ___________________ (Signature missing; date blank)',
          cleanText:
            'Clause 14.3: This Agreement is governed by the laws of India. Disputes shall be referred to a sole arbitrator seated in New Delhi. Signature lines for both Kaveri Solar and Vindhya Grid Components LLP are blank with no execution date.',
          reviewFlags: [
            {
              kind: 'unsigned_block',
              message: 'Document appears unsigned — no signatures or execution date present.',
              pageNumber: 4,
            },
          ],
        },
      ],
    },
    {
      title: 'Purchase Order PO-2024-88 & Optional AMC',
      fileName: 'po_2024_88.txt',
      docType: 'case_record',
      collectionName: 'Commercial Records',
      tags: ['PO', 'Pricing', 'Contradiction'],
      documentDate: '2024-05-14',
      ocrPagesCount: 0,
      reviewFlags: [
        {
          kind: 'contrary_evidence',
          message: 'States ₹1,45,000 per inverter, contradicting Supplier email claim of ₹1,62,000.',
          pageNumber: 1,
        },
      ],
      chunks: [
        {
          pageNumber: 1,
          sectionLabel: 'Order Line Items',
          clauseRef: 'PO-2024-88 §1',
          evidenceKind: 'obligation',
          rawText:
            'Purchase Order No. PO-2024-88 dated 14 May 2024. Quantity: 200 units of 50kW solar inverters. Agreed unit rate listed by Buyer: ₹1,45,000 per unit (excluding GST). Delivery due date: 15 July 2024 at Jaipur site.',
          cleanText:
            'Purchase Order No. PO-2024-88 dated 14 May 2024. Quantity: 200 units of 50kW solar inverters. Unit rate listed by Buyer: ₹1,45,000 per unit (excluding GST). Delivery due date: 15 July 2024 at Jaipur site.',
        },
        {
          pageNumber: 1,
          sectionLabel: 'Optional Maintenance Service',
          clauseRef: 'PO-2024-88 §4',
          evidenceKind: 'optional_service',
          rawText:
            'Section 4 (Optional Service): Annual Maintenance Contract (AMC) after Year 1 is optional and may be opted separately at ₹8,500 per inverter per year if confirmed by separate purchase order. Target uptime goal is 98.5% (non-binding operational target).',
          cleanText:
            'Section 4 (Optional Service): Annual Maintenance Contract (AMC) after Year 1 is optional and may be opted separately at ₹8,500 per inverter per year by separate purchase order. Target uptime goal is 98.5% (non-binding operational target).',
        },
      ],
    },
    {
      title: 'Site Inspection Note (Scanned Copy)',
      fileName: 'jaipur_inspection_scan.txt',
      docType: 'case_record',
      collectionName: 'Site Evidence',
      tags: ['Scan', 'OCR', 'Contradiction', 'Damage'],
      documentDate: '2024-07-28',
      ocrPagesCount: 1,
      reviewFlags: [
        {
          kind: 'uncertain_amount',
          message: 'Handwritten repair estimate is blurred: OCR read ₹14,80,000 vs ₹14,08,000. Verify manually.',
          pageNumber: 1,
          snippet: 'est. repair cost ~ Rs. 14,[80/08],000',
        },
        {
          kind: 'ocr_noise',
          message: 'Watermark and repeated header noise suppressed from clean summary.',
          pageNumber: 1,
        },
      ],
      chunks: [
        {
          pageNumber: 1,
          sectionLabel: 'Scanned Inspection Report (Page 1)',
          clauseRef: 'Insp. Memo 28-Jul',
          evidenceKind: 'finding',
          rawText:
            'CONFIDENTIAL - COPY // JAIPUR DEPOT // JAIPUR DEPOT --- [SCAN NOISE] Date: 28 July 2024. 180 of 200 inverters arrived on 28 July 2024 (20 units pending). 18 units showed moisture ingress in packaging. Handwritten margin note: est. repair cost ~ Rs. 14,[80/08],000 [UNCLEAR]. Caveat: Site supervisor remarked that tarpaulin sheets were removed at Buyer depot during heavy rain on 27 July night; Supplier denies transit defect. [ILLEGIBLE STAMP] PAGE 1 OF 1',
          cleanText:
            'Date: 28 July 2024. 180 of 200 inverters arrived on 28 July 2024 (20 units pending). 18 units showed moisture ingress in packaging. Estimated repair cost is uncertain due to unclear handwriting (read as ₹14,80,000 or ₹14,08,000). Caveat: Site supervisor remarked that tarpaulin sheets were removed at Buyer depot during heavy rain on 27 July night; Supplier denies transit defect.',
          ocrUsed: true,
          ocrConfidence: 0.71,
          bbox: { x: 0.08, y: 0.24, width: 0.84, height: 0.34 },
          reviewFlags: [
            {
              kind: 'uncertain_amount',
              message: 'Amount is illegible between ₹14,80,000 and ₹14,08,000.',
              pageNumber: 1,
            },
          ],
        },
        {
          pageNumber: 2,
          sectionLabel: 'Supplier Email Reply (Attached)',
          clauseRef: 'Email 30-Jul-2024',
          evidenceKind: 'allegation',
          rawText:
            'Email from sales@vindhyagrid.example (30 July 2024): "We never confirmed ₹1,45,000/unit — our revised quotation dated 18 May 2024 cited ₹1,62,000/unit owing to semiconductor tariff changes. Also, our Force Majeure alert regarding highway flooding was dispatched on 10 July 2024."',
          cleanText:
            'Email from Vindhya Grid (30 July 2024): Disputes the ₹1,45,000 unit rate and alleges its revised quotation dated 18 May 2024 cited ₹1,62,000 per unit owing to semiconductor tariff changes. Also claims a Force Majeure alert for highway flooding was sent on 10 July 2024.',
          ocrUsed: false,
          ocrConfidence: 0.96,
        },
      ],
    },
    {
      title: 'Project Review Call Transcript (Audio)',
      fileName: 'review_call_transcript.txt',
      docType: 'media_transcript',
      collectionName: 'Recordings',
      tags: ['Transcript', 'Audio', 'Force Majeure'],
      documentDate: '2024-08-03',
      ocrPagesCount: 0,
      reviewFlags: [],
      chunks: [
        {
          pageNumber: 1,
          sectionLabel: 'Call Segment · Delivery Delay Allegation',
          clauseRef: '00:01:12 – 00:02:05',
          evidenceKind: 'allegation',
          rawText:
            '[00:01:12] Director Menon (Kaveri Solar): "Vindhya missed the 15 July delivery deadline by nearly two weeks on 180 units and 20 units are still missing. We reserve our right to claim liquidated damages under Clause 9."',
          cleanText:
            'Director Menon (Kaveri Solar) alleges Vindhya missed the 15 July delivery deadline by nearly two weeks on 180 units, with 20 units still missing, and reserves rights to liquidated damages under Clause 9.',
          timestampStartSec: 72,
          timestampEndSec: 125,
        },
        {
          pageNumber: 1,
          sectionLabel: 'Call Segment · Force Majeure & Price Proposal',
          clauseRef: '00:03:40 – 00:05:18',
          evidenceKind: 'proposal',
          rawText:
            '[00:03:40] Project Lead Rao (Vindhya Grid): "Highway flooding closed the NH-48 corridor. We emailed notice on 10 July — within 7 days. On pricing, we proposed ₹1,53,500 as a compromise proposal, not yet accepted by either board."',
          cleanText:
            'Project Lead Rao (Vindhya Grid) claims highway flooding closed NH-48 and a Force Majeure email was sent on 10 July (within 7 days). Mentions a compromise proposal of ₹1,53,500 per unit, explicitly not yet accepted by either board.',
          timestampStartSec: 220,
          timestampEndSec: 318,
        },
      ],
    },
    {
      title: 'Statutory Reference: Indian Contract Act & Arbitration Act',
      fileName: 'india_contract_arbitration_note.txt',
      docType: 'legislation',
      collectionName: 'Statutes & Law',
      tags: ['India', 'ICA 1872', 'Arbitration'],
      documentDate: '1872-09-01',
      ocrPagesCount: 0,
      reviewFlags: [],
      chunks: [
        {
          pageNumber: 1,
          sectionLabel: 'Indian Contract Act, 1872 — Section 55',
          clauseRef: 'Section 55',
          evidenceKind: 'fact',
          rawText:
            'Section 55 (Effect of failure to perform at fixed time): When a party promises to do a thing at or before a specified time and fails to do so, the contract becomes voidable at the option of the promisee only if the intention of the parties was that time should be of the essence of the contract.',
          cleanText:
            'Section 55 (Indian Contract Act, 1872): When time is of the essence and a party fails to perform by the fixed time, the contract (or unperformed part) becomes voidable at the promisee option. If time is not of the essence, the promisee may still claim compensation for actual loss caused by delay.',
        },
        {
          pageNumber: 1,
          sectionLabel: 'Indian Contract Act, 1872 — Section 74',
          clauseRef: 'Section 74',
          evidenceKind: 'fact',
          rawText:
            'Section 74 (Compensation for breach where penalty stipulated): Where a contract names a sum payable upon breach, the party complaining of breach is entitled to receive reasonable compensation not exceeding the amount so named, whether or not actual damage or loss is proved only within statutory judicial principles.',
          cleanText:
            'Section 74 (Indian Contract Act, 1872): A named liquidated damages clause sets a ceiling — the aggrieved party may recover reasonable compensation not exceeding the named sum (not an automatic penalty).',
        },
        {
          pageNumber: 2,
          sectionLabel: 'Arbitration & Conciliation Act, 1996 — Section 21',
          clauseRef: 'Section 21',
          evidenceKind: 'fact',
          rawText:
            'Section 21 (Commencement of arbitral proceedings): Unless otherwise agreed by the parties, arbitral proceedings in respect of a particular dispute commence on the date on which a request for that dispute to be referred to arbitration is received by the respondent.',
          cleanText:
            'Section 21 (Arbitration and Conciliation Act, 1996): Unless otherwise agreed, arbitral proceedings commence on the date the respondent receives a request to refer the dispute to arbitration.',
        },
      ],
    },
  ];

  for (const spec of docsSpec) {
    const docId = crypto.randomUUID();
    const combinedRaw = spec.chunks.map((c) => `--- Page ${c.pageNumber} (${c.sectionLabel}) ---\n${c.rawText}`).join('\n\n');
    const buf = Buffer.from(combinedRaw, 'utf-8');
    const storagePath = writePrivateFile(caseId, `${docId}-v1-${spec.fileName}`, buf);
    const maxPage = Math.max(...spec.chunks.map((c) => c.pageNumber));
    const doc: DocumentRecord = {
      id: docId,
      caseId,
      uploadedBy: userId,
      title: spec.title,
      fileName: spec.fileName,
      mimeType: 'text/plain',
      byteSize: buf.byteLength,
      sha256Hash: sha256Text(buf),
      docType: spec.docType,
      collectionName: spec.collectionName,
      tags: spec.tags,
      jurisdiction: 'India',
      documentDate: spec.documentDate,
      sourceUrl: spec.sourceUrl ?? null,
      storagePath,
      activeVersion: 1,
      versions: [
        {
          versionNumber: 1,
          storagePath,
          sha256Hash: sha256Text(buf),
          changeNote: 'Initial sample record',
          approved: true,
          pageCount: maxPage,
          createdBy: userId,
          createdAt: now,
        },
      ],
      status: 'ready',
      errorMessage: null,
      reviewFlags: spec.reviewFlags,
      selectedByDefault: true,
      isDuplicateOf: null,
      pageCount: maxPage,
      ocrPagesCount: spec.ocrPagesCount,
      chunkCount: spec.chunks.length,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    db.documents.push(doc);

    let offsetCursor = 0;
    spec.chunks.forEach((c, idx) => {
      const start = offsetCursor;
      const end = start + c.rawText.length;
      offsetCursor = end + 2;
      db.chunks.push({
        id: crypto.randomUUID(),
        documentId: docId,
        versionNumber: 1,
        caseId,
        chunkIndex: idx,
        pageNumber: c.pageNumber,
        sectionLabel: c.sectionLabel,
        clauseRef: c.clauseRef,
        evidenceKind: c.evidenceKind,
        rawText: c.rawText,
        cleanText: c.cleanText,
        startOffset: start,
        endOffset: end,
        timestampStartSec: c.timestampStartSec ?? null,
        timestampEndSec: c.timestampEndSec ?? null,
        bbox: c.bbox ?? null,
        ocrUsed: Boolean(c.ocrUsed),
        ocrConfidence: c.ocrConfidence ?? null,
        reviewFlags: c.reviewFlags ?? [],
        embedding: null,
      });
    });
  }

  // Starter research templates
  if (!db.templates.some((t) => t.userId === userId)) {
    const defaults: Array<{ title: string; category: string; promptBody: string }> = [
      {
        title: 'Agreement Risk & Missing Clause Check',
        category: 'Contract Review',
        promptBody:
          'Review the selected agreement. Separate binding obligations, provisos/exceptions, optional services, blank or missing prices, and signature status. Flag any uncertain terms.',
      },
      {
        title: 'Contradiction Matrix Across Evidence',
        category: 'Litigation Prep',
        promptBody:
          'Compare all selected documents and identify every contradiction involving dates, prices, quantities, defects, or notice delivery. Present a comparison table with exact citations.',
      },
      {
        title: 'Law Student Explainer (Simple Indian Law Context)',
        category: 'Study Notes',
        promptBody:
          'Explain the core legal issues in plain language suitable for a law student in India, clearly distinguishing statutory rules from allegations and disputed facts in the record.',
      },
    ];
    for (const d of defaults) {
      db.templates.push({
        id: crypto.randomUUID(),
        userId,
        caseId: null,
        title: d.title,
        category: d.category,
        promptBody: d.promptBody,
        createdAt: now,
      });
    }
  }

  // Create initial welcome chat thread
  const allDocIds = db.documents.filter((d) => d.caseId === caseId).map((d) => d.id);
  const welcomeChat: ChatThread = {
    id: crypto.randomUUID(),
    caseId,
    userId,
    title: 'Sample Arbitration Review',
    selectedDocumentIds: allDocIds,
    researchMode: 'chat',
    createdAt: now,
    updatedAt: now,
  };
  db.chats.push(welcomeChat);

  saveDb();
  return sampleCase;
}
