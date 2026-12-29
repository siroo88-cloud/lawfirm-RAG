export type LanguageMode = 'en' | 'hi' | 'hinglish';

export type DocType =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'web_snapshot'
  | 'media_transcript'
  | 'spreadsheet'
  | 'note';

export type EvidenceKind =
  | 'obligation'
  | 'finding'
  | 'allegation'
  | 'exception'
  | 'proviso'
  | 'proposal'
  | 'optional_service'
  | 'target'
  | 'fact';

export type ResearchMode =
  | 'chat'
  | 'agreement_review'
  | 'legal_risks'
  | 'student_explainer'
  | 'timeline'
  | 'opposing_arguments'
  | 'template';

export type DocumentStatus =
  | 'queued'
  | 'processing'
  | 'ocr_review'
  | 'ready'
  | 'failed'
  | 'deleted';

export interface BBox {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  width: number; // 0..1 normalized
  height: number; // 0..1 normalized
}

export interface ReviewFlag {
  kind: 'uncertain_amount' | 'uncertain_name' | 'missing_price' | 'unsigned_block' | 'ocr_noise' | 'contrary_evidence';
  message: string;
  pageNumber?: number;
  snippet?: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'lawyer' | 'student' | 'researcher' | 'admin';
  preferredLanguage: LanguageMode;
  selectedModel: string;
  useLocalSearchOnly: boolean;
  isDemo?: boolean;
  createdAt: string;
}

export interface CaseRecord {
  id: string;
  ownerId: string;
  memberIds: string[];
  title: string;
  matterNumber: string;
  jurisdiction: string;
  courtOrForum: string;
  description: string;
  status: 'active' | 'archived';
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersion {
  versionNumber: number;
  storagePath: string;
  sha256Hash: string;
  changeNote: string;
  approved: boolean;
  pageCount: number;
  createdBy: string;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  caseId: string;
  uploadedBy: string;
  title: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  docType: DocType;
  collectionName: string;
  tags: string[];
  jurisdiction: string;
  documentDate: string | null;
  sourceUrl: string | null;
  storagePath: string;
  activeVersion: number;
  versions: DocumentVersion[];
  status: DocumentStatus;
  errorMessage: string | null;
  reviewFlags: ReviewFlag[];
  selectedByDefault: boolean;
  isDuplicateOf: string | null;
  pageCount: number;
  ocrPagesCount: number;
  chunkCount: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  versionNumber: number;
  caseId: string;
  chunkIndex: number;
  pageNumber: number;
  sectionLabel: string;
  clauseRef: string;
  evidenceKind: EvidenceKind;
  rawText: string;
  cleanText: string;
  startOffset: number;
  endOffset: number;
  timestampStartSec: number | null;
  timestampEndSec: number | null;
  bbox: BBox | null;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  reviewFlags: ReviewFlag[];
  embedding: number[] | null;
}

export interface IngestJob {
  id: string;
  caseId: string;
  documentId: string;
  versionNumber: number;
  status: 'queued' | 'running' | 'retrying' | 'completed' | 'failed' | 'cancelled';
  totalBatches: number;
  completedBatches: number;
  progressPct: number;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  updatedAt: string;
}

export interface VerifiedCitation {
  id: string;
  label: string; // e.g. "[1]"
  chunkId: string;
  documentId: string;
  documentTitle: string;
  docType: DocType;
  versionNumber: number;
  pageNumber: number;
  sectionLabel: string;
  clauseRef: string;
  evidenceKind: EvidenceKind;
  exactQuote: string;
  startOffset: number;
  endOffset: number;
  bbox: BBox | null;
  timestampStartSec: number | null;
  timestampEndSec: number | null;
  sourceUrl: string | null;
  ocrUsed: boolean;
  precisionNote: string;
  verified: boolean;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  caseId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  language: LanguageMode;
  modelUsed: string | null;
  generationMode: 'gemini' | 'local_search' | 'system';
  citations: VerifiedCitation[];
  gaps: string[];
  contraryPoints: string[];
  suggestedQuestions: string[];
  omittedClaimsCount: number;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  selectedDocumentIds: string[];
  researchMode: ResearchMode;
  createdAt: string;
  updatedAt: string;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  userId: string;
  messageId: string | null;
  title: string;
  content: string;
  citations: VerifiedCitation[];
  tags: string[];
  createdAt: string;
}

export interface WebSnapshot {
  id: string;
  contentHash: string;
  excerpt: string;
  fullText: string;
  diffSummary: string;
  approved: boolean;
  fetchedAt: string;
}

export interface WebSource {
  id: string;
  caseId: string;
  createdBy: string;
  url: string;
  sourceKind: 'page' | 'sitemap';
  title: string;
  refreshSchedule: 'manual' | 'daily' | 'weekly' | 'monthly';
  approved: boolean;
  lastFetchedAt: string | null;
  lastHash: string | null;
  lastDiffSummary: string | null;
  linkedDocumentId: string | null;
  status: 'pending' | 'active' | 'blocked' | 'error';
  errorMessage: string | null;
  snapshots: WebSnapshot[];
  createdAt: string;
}

export interface ResearchTemplate {
  id: string;
  userId: string;
  caseId: string | null;
  title: string;
  category: string;
  promptBody: string;
  createdAt: string;
}

export interface ModelOption {
  id: string;
  label: string;
  description: string;
  tier: 'standard' | 'paid' | 'lite';
}

export interface SystemCapabilities {
  backendMode: 'local_sandbox' | 'supabase_ready';
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  defaultModel: string;
  availableModels: ModelOption[];
}
