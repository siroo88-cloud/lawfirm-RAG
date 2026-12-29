import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import * as cheerio from 'cheerio';
import { createServer as createViteServer } from 'vite';
import type {
  CaseRecord,
  ChatMessage,
  ChatThread,
  DocumentChunk,
  DocumentRecord,
  LanguageMode,
  ResearchMode,
  SavedAnswer,
  SystemCapabilities,
  WebSource,
} from './src/types.ts';
import {
  ALLOWED_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  hashPassword,
  normalizeForQuoteCheck,
  sanitizeFileName,
  sha256Text,
  validatePublicUrlForFetch,
  verifyPassword,
} from './server/security.ts';
import {
  createDemoUserWithRandomPassword,
  createSession,
  deletePrivateFile,
  deleteSession,
  getUserBySessionToken,
  loadDb,
  readPrivateFile,
  saveDb,
  seedSampleCaseForUser,
  signDownloadToken,
  toPublicUser,
  userCanAccessCase,
  verifyDownloadToken,
  writePrivateFile,
  type StoredUser,
} from './server/store.ts';
import {
  DEFAULT_MODEL,
  STANDARD_MODELS,
  cosineSimilarity,
  defaultSuggestions,
  discoverAvailableModels,
  formatGeminiError,
  generateAndVerifyAnswer,
  generateEmbedding,
  isGeminiConfigured,
  testGeminiConnection,
} from './server/gemini.ts';
import { enqueueIngestJob } from './server/ingest.ts';
import { exportResearchDocx, exportResearchPdf } from './server/exports.ts';

interface AuthRequest extends Request {
  user?: StoredUser;
  sessionToken?: string;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

// Security headers for preview iframe compatibility
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = extractBearer(req);
  const user = getUserBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to access this workspace.' });
    return;
  }
  req.user = user;
  req.sessionToken = token || undefined;
  next();
}

function buildCapabilities(): SystemCapabilities {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
  return {
    backendMode: supabaseConfigured ? 'supabase_ready' : 'local_sandbox',
    supabaseConfigured,
    geminiConfigured: isGeminiConfigured(),
    defaultModel: DEFAULT_MODEL,
    availableModels: STANDARD_MODELS,
  };
}

// ---------------------------------------------------------------------------
// Public / Health & Capabilities
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'caseleaf-ai' });
});

app.get('/api/capabilities', (_req, res) => {
  res.json(buildCapabilities());
});

// ---------------------------------------------------------------------------
// Auth Routes (Email Register, Confirm, Sign In, Password Reset, Demo)
// ---------------------------------------------------------------------------
app.post('/api/auth/register', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const fullName = String(req.body?.fullName || '').trim() || email.split('@')[0];
  const role = req.body?.role === 'student' || req.body?.role === 'researcher' ? req.body.role : 'lawyer';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const db = loadDb();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
    return;
  }

  const confirmToken = crypto.randomBytes(18).toString('base64url');
  const now = new Date().toISOString();
  const newUser: StoredUser = {
    id: crypto.randomUUID(),
    email,
    fullName: fullName.slice(0, 80),
    role,
    preferredLanguage: 'en',
    selectedModel: DEFAULT_MODEL,
    useLocalSearchOnly: false,
    passwordHash: hashPassword(password),
    emailConfirmed: true, // Local preview allows immediate login; confirmation token still issued for verification flow
    confirmToken,
    createdAt: now,
  };
  db.users.push(newUser);
  saveDb();

  // Seed fictional Indian legal sample case so new users can explore immediately
  const sampleCase = seedSampleCaseForUser(newUser.id);
  const session = createSession(newUser.id);

  res.status(201).json({
    token: session.token,
    user: toPublicUser(newUser),
    defaultCaseId: sampleCase.id,
    emailConfirmationNote:
      'Account created. In production with Supabase Auth, a confirmation link is emailed using your configured Site URL.',
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const session = createSession(user.id);
  res.json({
    token: session.token,
    user: toPublicUser(user),
  });
});

app.post('/api/auth/demo', (_req, res) => {
  const demoUser = createDemoUserWithRandomPassword();
  const session = createSession(demoUser.id);
  res.json({
    token: session.token,
    user: toPublicUser(demoUser),
  });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
  if (user) {
    user.resetToken = crypto.randomBytes(18).toString('base64url');
    user.resetExpiresAt = Date.now() + 30 * 60 * 1000;
    saveDb();
  }
  // Never reveal whether an email exists
  res.json({
    message:
      'If an account matches that email, a password reset link is prepared. In production, Supabase Auth sends the email using your configured Site URL.',
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthRequest, res) => {
  if (req.sessionToken) deleteSession(req.sessionToken);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({
    user: toPublicUser(req.user!),
    capabilities: buildCapabilities(),
  });
});

app.patch('/api/settings', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (typeof req.body?.fullName === 'string' && req.body.fullName.trim()) {
    user.fullName = req.body.fullName.trim().slice(0, 80);
  }
  if (['en', 'hi', 'hinglish'].includes(req.body?.preferredLanguage)) {
    user.preferredLanguage = req.body.preferredLanguage as LanguageMode;
  }
  if (typeof req.body?.selectedModel === 'string' && req.body.selectedModel.trim()) {
    user.selectedModel = req.body.selectedModel.trim().slice(0, 64);
  }
  if (typeof req.body?.useLocalSearchOnly === 'boolean') {
    user.useLocalSearchOnly = req.body.useLocalSearchOnly;
  }
  saveDb();
  res.json({ user: toPublicUser(user) });
});

app.get('/api/gemini/models', requireAuth, async (_req, res) => {
  const result = await discoverAvailableModels();
  res.json(result);
});

app.post('/api/gemini/test', requireAuth, async (req: AuthRequest, res) => {
  const model = typeof req.body?.model === 'string' ? req.body.model : req.user!.selectedModel;
  const result = await testGeminiConnection(model);
  res.json(result);
});

// ---------------------------------------------------------------------------
// Cases (Matters) — strict membership isolation
// ---------------------------------------------------------------------------
app.get('/api/cases', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const userCases = db.cases
    .filter((c) => c.ownerId === req.user!.id || c.memberIds.includes(req.user!.id))
    .map((c) => ({
      ...c,
      documentCount: db.documents.filter((d) => d.caseId === c.id && d.status !== 'deleted').length,
      readyCount: db.documents.filter((d) => d.caseId === c.id && d.status === 'ready').length,
    }));
  res.json({ cases: userCases });
});

app.post('/api/cases', requireAuth, (req: AuthRequest, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title) {
    res.status(400).json({ error: 'Case title is required.' });
    return;
  }
  const now = new Date().toISOString();
  const newCase: CaseRecord = {
    id: crypto.randomUUID(),
    ownerId: req.user!.id,
    memberIds: [req.user!.id],
    title: title.slice(0, 120),
    matterNumber: String(req.body?.matterNumber || '').trim().slice(0, 40),
    jurisdiction: String(req.body?.jurisdiction || 'India').trim().slice(0, 80),
    courtOrForum: String(req.body?.courtOrForum || '').trim().slice(0, 120),
    description: String(req.body?.description || '').trim().slice(0, 500),
    status: 'active',
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };
  const db = loadDb();
  db.cases.push(newCase);
  const welcomeChat: ChatThread = {
    id: crypto.randomUUID(),
    caseId: newCase.id,
    userId: req.user!.id,
    title: 'New Research',
    selectedDocumentIds: [],
    researchMode: 'chat',
    createdAt: now,
    updatedAt: now,
  };
  db.chats.push(welcomeChat);
  saveDb();
  res.status(201).json({ case: newCase, chat: welcomeChat });
});

app.delete('/api/cases/:caseId', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  const db = loadDb();
  const target = db.cases.find((c) => c.id === caseId);
  if (!target || target.ownerId !== req.user!.id) {
    res.status(404).json({ error: 'Case not found or access denied.' });
    return;
  }
  const caseDocs = db.documents.filter((d) => d.caseId === caseId);
  for (const d of caseDocs) {
    for (const v of d.versions) deletePrivateFile(v.storagePath);
  }
  db.cases = db.cases.filter((c) => c.id !== caseId);
  db.documents = db.documents.filter((d) => d.caseId !== caseId);
  db.chunks = db.chunks.filter((c) => c.caseId !== caseId);
  db.jobs = db.jobs.filter((j) => j.caseId !== caseId);
  db.chats = db.chats.filter((ch) => ch.caseId !== caseId);
  db.messages = db.messages.filter((m) => m.caseId !== caseId);
  db.savedAnswers = db.savedAnswers.filter((s) => s.caseId !== caseId);
  db.webSources = db.webSources.filter((w) => w.caseId !== caseId);
  saveDb();
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Documents & Knowledge Base
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/documents', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied to this case.' });
    return;
  }
  const db = loadDb();
  const docs = db.documents
    .filter((d) => d.caseId === caseId && d.status !== 'deleted')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const jobs = db.jobs.filter((j) => j.caseId === caseId);
  res.json({ documents: docs, jobs });
});

app.post('/api/cases/:caseId/documents/upload', requireAuth, upload.single('file'), (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied to this case.' });
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a file to upload.' });
    return;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({
      error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, DOCX, TXT, MD, CSV, XLSX, JSON, PNG, JPG, WEBP, MP3, WAV, MP4.`,
    });
  return;
  }

  const db = loadDb();
  const safeName = sanitizeFileName(file.originalname);
  const hash = sha256Text(file.buffer);
  const existingDup = db.documents.find(
    (d) => d.caseId === caseId && d.status !== 'deleted' && d.sha256Hash === hash
  );

  const docId = crypto.randomUUID();
  const storagePath = writePrivateFile(caseId, `${docId}-v1-${safeName}`, file.buffer);
  const now = new Date().toISOString();
  const title = String(req.body?.title || file.originalname.replace(/\.[^.]+$/, '')).trim().slice(0, 140);
  const collectionName = String(req.body?.collectionName || 'General').trim().slice(0, 50) || 'General';
  const tagsRaw = String(req.body?.tags || '');
  const tags = tagsRaw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 10);

  const doc: DocumentRecord = {
    id: docId,
    caseId,
    uploadedBy: req.user!.id,
    title: title || safeName,
    fileName: safeName,
    mimeType: file.mimetype || 'application/octet-stream',
    byteSize: file.size,
    sha256Hash: hash,
    docType: 'case_record',
    collectionName,
    tags,
    jurisdiction: String(req.body?.jurisdiction || 'India').trim().slice(0, 80),
    documentDate: req.body?.documentDate ? String(req.body.documentDate).slice(0, 10) : null,
    sourceUrl: null,
    storagePath,
    activeVersion: 1,
    versions: [
      {
        versionNumber: 1,
        storagePath,
        sha256Hash: hash,
        changeNote: 'Initial upload',
        approved: true,
        pageCount: 1,
        createdBy: req.user!.id,
        createdAt: now,
      },
    ],
    status: 'queued',
    errorMessage: null,
    reviewFlags: [],
    selectedByDefault: true,
    isDuplicateOf: existingDup ? existingDup.id : null,
    pageCount: 0,
    ocrPagesCount: 0,
    chunkCount: 0,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  db.documents.push(doc);
  saveDb();

  const job = enqueueIngestJob(doc.id);
  res.status(201).json({
    document: doc,
    job,
    duplicateWarning: existingDup ? `Duplicate content matches "${existingDup.title}".` : null,
  });
});

app.post('/api/cases/:caseId/documents/paste', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied to this case.' });
    return;
  }
  const text = String(req.body?.text || '').trim();
  const title = String(req.body?.title || 'Pasted Legal Note').trim().slice(0, 140);
  if (!text) {
    res.status(400).json({ error: 'Please paste text content before saving.' });
    return;
  }
  const buf = Buffer.from(text, 'utf-8');
  if (buf.byteLength > MAX_UPLOAD_BYTES) {
    res.status(400).json({ error: 'Pasted text exceeds the 25 MB limit.' });
    return;
  }

  const db = loadDb();
  const hash = sha256Text(buf);
  const docId = crypto.randomUUID();
  const safeName = `${sanitizeFileName(title)}.txt`;
  const storagePath = writePrivateFile(caseId, `${docId}-v1-${safeName}`, buf);
  const now = new Date().toISOString();

  const doc: DocumentRecord = {
    id: docId,
    caseId,
    uploadedBy: req.user!.id,
    title,
    fileName: safeName,
    mimeType: 'text/plain',
    byteSize: buf.byteLength,
    sha256Hash: hash,
    docType: 'note',
    collectionName: String(req.body?.collectionName || 'Pasted Notes').trim().slice(0, 50),
    tags: String(req.body?.tags || '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10),
    jurisdiction: String(req.body?.jurisdiction || 'India').trim().slice(0, 80),
    documentDate: req.body?.documentDate ? String(req.body.documentDate).slice(0, 10) : null,
    sourceUrl: null,
    storagePath,
    activeVersion: 1,
    versions: [
      {
        versionNumber: 1,
        storagePath,
        sha256Hash: hash,
        changeNote: 'Pasted text note',
        approved: true,
        pageCount: 1,
        createdBy: req.user!.id,
        createdAt: now,
      },
    ],
    status: 'queued',
    errorMessage: null,
    reviewFlags: [],
    selectedByDefault: true,
    isDuplicateOf: null,
    pageCount: 0,
    ocrPagesCount: 0,
    chunkCount: 0,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  db.documents.push(doc);
  saveDb();
  const job = enqueueIngestJob(doc.id);
  res.status(201).json({ document: doc, job });
});

app.get('/api/documents/:docId/chunks', requireAuth, (req: AuthRequest, res) => {
  const docId = String(req.params.docId);
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === docId && d.status !== 'deleted');
  if (!doc || !userCanAccessCase(req.user!.id, doc.caseId)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }
  const chunks = db.chunks
    .filter((c) => c.documentId === doc.id && c.versionNumber === doc.activeVersion)
    .sort((a, b) => a.chunkIndex - b.chunkIndex);
  const { token, expiresAt } = signDownloadToken(doc.caseId, doc.id, doc.activeVersion, req.user!.id);
  res.json({
    document: doc,
    chunks,
    downloadUrl: `/api/files/signed/${token}`,
    downloadExpiresAt: expiresAt,
  });
});

app.patch('/api/documents/:docId', requireAuth, (req: AuthRequest, res) => {
  const docId = String(req.params.docId);
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === docId && d.status !== 'deleted');
  if (!doc || !userCanAccessCase(req.user!.id, doc.caseId)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    doc.title = req.body.title.trim().slice(0, 140);
  }
  if (typeof req.body?.collectionName === 'string') {
    doc.collectionName = req.body.collectionName.trim().slice(0, 50) || 'General';
  }
  if (Array.isArray(req.body?.tags)) {
    doc.tags = req.body.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 10);
  }
  if (typeof req.body?.jurisdiction === 'string') {
    doc.jurisdiction = req.body.jurisdiction.trim().slice(0, 80);
  }
  if (typeof req.body?.documentDate === 'string' || req.body?.documentDate === null) {
    doc.documentDate = req.body.documentDate ? String(req.body.documentDate).slice(0, 10) : null;
  }
  doc.updatedAt = new Date().toISOString();
  saveDb();
  res.json({ document: doc });
});

app.post('/api/documents/:docId/correct', requireAuth, (req: AuthRequest, res) => {
  const docId = String(req.params.docId);
  const correctedText = String(req.body?.correctedText || '').trim();
  const changeNote = String(req.body?.changeNote || 'Manual OCR/text correction').trim().slice(0, 140);
  if (!correctedText) {
    res.status(400).json({ error: 'Corrected text cannot be empty.' });
    return;
  }
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === docId && d.status !== 'deleted');
  if (!doc || !userCanAccessCase(req.user!.id, doc.caseId)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }

  const newVersion = doc.activeVersion + 1;
  const buf = Buffer.from(correctedText, 'utf-8');
  const safeName = `${sanitizeFileName(doc.title)}-v${newVersion}.txt`;
  const storagePath = writePrivateFile(doc.caseId, `${doc.id}-v${newVersion}-${safeName}`, buf);
  const now = new Date().toISOString();
  doc.versions.push({
    versionNumber: newVersion,
    storagePath,
    sha256Hash: sha256Text(buf),
    changeNote,
    approved: true,
    pageCount: 1,
    createdBy: req.user!.id,
    createdAt: now,
  });
  doc.activeVersion = newVersion;
  doc.storagePath = storagePath;
  doc.mimeType = 'text/plain';
  doc.fileName = safeName;
  doc.updatedAt = now;
  saveDb();

  const job = enqueueIngestJob(doc.id);
  res.json({ document: doc, job });
});

app.post('/api/documents/:docId/reprocess', requireAuth, (req: AuthRequest, res) => {
  const docId = String(req.params.docId);
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === docId && d.status !== 'deleted');
  if (!doc || !userCanAccessCase(req.user!.id, doc.caseId)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }
  const job = enqueueIngestJob(doc.id);
  res.json({ job });
});

app.delete('/api/documents/:docId', requireAuth, (req: AuthRequest, res) => {
  const docId = String(req.params.docId);
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === docId);
  if (!doc || !userCanAccessCase(req.user!.id, doc.caseId)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }
  // Disable immediately and purge all derived data & private files
  doc.status = 'deleted';
  doc.deletedAt = new Date().toISOString();
  for (const v of doc.versions) {
    deletePrivateFile(v.storagePath);
  }
  db.chunks = db.chunks.filter((c) => c.documentId !== doc.id);
  db.jobs = db.jobs.filter((j) => j.documentId !== doc.id);
  for (const ch of db.chats) {
    if (ch.caseId === doc.caseId) {
      ch.selectedDocumentIds = ch.selectedDocumentIds.filter((id) => id !== doc.id);
    }
  }
  saveDb();
  res.json({ ok: true, purged: true });
});

// Expiring signed private download route
app.get('/api/files/signed/:token', (req, res) => {
  const verified = verifyDownloadToken(String(req.params.token));
  if (!verified) {
    res.status(403).json({ error: 'Download link expired or invalid.' });
    return;
  }
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === verified.documentId && d.status !== 'deleted');
  if (!doc || !userCanAccessCase(verified.userId, doc.caseId)) {
    res.status(404).json({ error: 'File unavailable or access denied.' });
    return;
  }
  const version = doc.versions.find((v) => v.versionNumber === verified.versionNumber);
  const data = readPrivateFile(version?.storagePath || doc.storagePath);
  if (!data) {
    res.status(404).json({ error: 'Stored file not found.' });
    return;
  }
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${sanitizeFileName(doc.fileName)}"`);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.send(data);
});

// ---------------------------------------------------------------------------
// Chats, Hybrid Retrieval, Verified Citations & Saved Answers
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/chats', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied to this case.' });
    return;
  }
  const db = loadDb();
  const search = String(req.query.q || '').trim().toLowerCase();
  let chats = db.chats
    .filter((ch) => ch.caseId === caseId && ch.userId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (search) {
    chats = chats.filter((ch) => {
      if (ch.title.toLowerCase().includes(search)) return true;
      return db.messages.some(
        (m) => m.chatId === ch.id && m.content.toLowerCase().includes(search)
      );
    });
  }
  res.json({ chats });
});

app.post('/api/cases/:caseId/chats', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied to this case.' });
    return;
  }
  const db = loadDb();
  const now = new Date().toISOString();
  const readyDocIds = db.documents
    .filter((d) => d.caseId === caseId && d.status === 'ready')
    .map((d) => d.id);
  const chat: ChatThread = {
    id: crypto.randomUUID(),
    caseId,
    userId: req.user!.id,
    title: String(req.body?.title || 'New Research').trim().slice(0, 100),
    selectedDocumentIds: Array.isArray(req.body?.selectedDocumentIds)
      ? req.body.selectedDocumentIds.filter((id: string) => readyDocIds.includes(id))
      : readyDocIds,
    researchMode: (req.body?.researchMode as ResearchMode) || 'chat',
    createdAt: now,
    updatedAt: now,
  };
  db.chats.push(chat);
  saveDb();
  res.status(201).json({ chat });
});

app.get('/api/chats/:chatId/messages', requireAuth, (req: AuthRequest, res) => {
  const chatId = String(req.params.chatId);
  const db = loadDb();
  const chat = db.chats.find((c) => c.id === chatId && c.userId === req.user!.id);
  if (!chat || !userCanAccessCase(req.user!.id, chat.caseId)) {
    res.status(404).json({ error: 'Chat not found or access denied.' });
    return;
  }
  const docs = db.documents.filter((d) => d.caseId === chat.caseId && d.status === 'ready');
  const docsMap = new Map<string, DocumentRecord>(docs.map((d) => [d.id, d]));
  const messages = db.messages
    .filter((m) => m.chatId === chat.id && m.userId === req.user!.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  res.json({
    chat,
    messages,
    suggestedQuestions: defaultSuggestions(docsMap),
  });
});

app.patch('/api/chats/:chatId', requireAuth, (req: AuthRequest, res) => {
  const chatId = String(req.params.chatId);
  const db = loadDb();
  const chat = db.chats.find((c) => c.id === chatId && c.userId === req.user!.id);
  if (!chat || !userCanAccessCase(req.user!.id, chat.caseId)) {
    res.status(404).json({ error: 'Chat not found or access denied.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    chat.title = req.body.title.trim().slice(0, 100);
  }
  if (Array.isArray(req.body?.selectedDocumentIds)) {
    const validIds = new Set(
      db.documents.filter((d) => d.caseId === chat.caseId && d.status === 'ready').map((d) => d.id)
    );
    chat.selectedDocumentIds = req.body.selectedDocumentIds.filter((id: string) => validIds.has(id));
  }
  if (typeof req.body?.researchMode === 'string') {
    chat.researchMode = req.body.researchMode as ResearchMode;
  }
  chat.updatedAt = new Date().toISOString();
  saveDb();
  res.json({ chat });
});

app.delete('/api/chats/:chatId', requireAuth, (req: AuthRequest, res) => {
  const chatId = String(req.params.chatId);
  const db = loadDb();
  const chat = db.chats.find((c) => c.id === chatId && c.userId === req.user!.id);
  if (!chat || !userCanAccessCase(req.user!.id, chat.caseId)) {
    res.status(404).json({ error: 'Chat not found or access denied.' });
    return;
  }
  db.chats = db.chats.filter((c) => c.id !== chatId);
  db.messages = db.messages.filter((m) => m.chatId !== chatId);
  saveDb();
  res.json({ ok: true });
});

async function retrieveRelevantChunks(params: {
  caseId: string;
  query: string;
  selectedDocIds: string[];
  jurisdictionFilter?: string;
  dateFrom?: string;
  dateTo?: string;
  maxChunks?: number;
}): Promise<{ chunks: DocumentChunk[]; docsMap: Map<string, DocumentRecord>; zeroKeywordFallback: boolean }> {
  const db = loadDb();
  const readyDocs = db.documents.filter(
    (d) =>
      d.caseId === params.caseId &&
      d.status === 'ready' &&
      (params.selectedDocIds.length === 0 || params.selectedDocIds.includes(d.id)) &&
      (!params.jurisdictionFilter ||
        d.jurisdiction.toLowerCase().includes(params.jurisdictionFilter.toLowerCase())) &&
      (!params.dateFrom || !d.documentDate || d.documentDate >= params.dateFrom) &&
      (!params.dateTo || !d.documentDate || d.documentDate <= params.dateTo)
  );
  const docsMap = new Map(readyDocs.map((d) => [d.id, d]));

  const eligible = db.chunks.filter((c) => {
    const doc = docsMap.get(c.documentId);
    return doc && doc.activeVersion === c.versionNumber;
  });

  if (eligible.length === 0) {
    return { chunks: [], docsMap, zeroKeywordFallback: true };
  }

  const queryTerms = normalizeForQuoteCheck(params.query)
    .split(' ')
    .filter((w) => w.length > 2);

  let queryEmbedding: number[] | null = null;
  if (isGeminiConfigured() && eligible.some((c) => c.embedding)) {
    queryEmbedding = await generateEmbedding(params.query);
  }

  let totalKeywordHits = 0;
  const scored = eligible.map((chunk) => {
    const textNorm = normalizeForQuoteCheck(`${chunk.sectionLabel} ${chunk.cleanText}`);
    let kwHits = 0;
    for (const term of queryTerms) {
      if (textNorm.includes(term)) kwHits++;
    }
    totalKeywordHits += kwHits;
    const kwScore = queryTerms.length > 0 ? kwHits / queryTerms.length : 0;
    const semScore = queryEmbedding && chunk.embedding ? cosineSimilarity(queryEmbedding, chunk.embedding) : 0;
    // Slight boost for provisos, exceptions, contradictory flags so contrary evidence isn't missed
    const nuanceBoost =
      chunk.evidenceKind === 'proviso' ||
      chunk.evidenceKind === 'exception' ||
      chunk.evidenceKind === 'allegation' ||
      chunk.reviewFlags.length > 0
        ? 0.08
        : 0;
    return {
      chunk,
      score: semScore * 0.6 + kwScore * 0.32 + nuanceBoost,
      kwHits,
    };
  });

  // Sort by combined score; if zero keyword matches, NEVER block Gemini — return bounded ordered chunks across docs!
  const limit = Math.min(params.maxChunks ?? 14, eligible.length);
  const zeroKeywordFallback = totalKeywordHits === 0;

  if (zeroKeywordFallback) {
    // Round-robin across selected documents so broad summaries cover every source
    const byDoc = new Map<string, DocumentChunk[]>();
    for (const c of eligible) {
      const list = byDoc.get(c.documentId) ?? [];
      list.push(c);
      byDoc.set(c.documentId, list);
    }
    const picked: DocumentChunk[] = [];
    let round = 0;
    while (picked.length < limit) {
      let added = false;
      for (const list of byDoc.values()) {
        if (list[round]) {
          picked.push(list[round]);
          added = true;
          if (picked.length >= limit) break;
        }
      }
      if (!added) break;
      round++;
    }
    return { chunks: picked, docsMap, zeroKeywordFallback: true };
  }

  scored.sort((a, b) => b.score - a.score || a.chunk.pageNumber - b.chunk.pageNumber);
  return {
    chunks: scored.slice(0, limit).map((s) => s.chunk),
    docsMap,
    zeroKeywordFallback: false,
  };
}

app.post('/api/chats/:chatId/messages', requireAuth, async (req: AuthRequest, res) => {
  const chatId = String(req.params.chatId);
  const db = loadDb();
  const chat = db.chats.find((c) => c.id === chatId && c.userId === req.user!.id);
  if (!chat || !userCanAccessCase(req.user!.id, chat.caseId)) {
    res.status(404).json({ error: 'Chat not found or access denied.' });
    return;
  }

  const question = String(req.body?.content || '').trim();
  if (!question) {
    res.status(400).json({ error: 'Please enter a research question.' });
    return;
  }

  const language: LanguageMode = ['en', 'hi', 'hinglish'].includes(req.body?.language)
    ? req.body.language
    : req.user!.preferredLanguage;
  const researchMode: ResearchMode = req.body?.researchMode || chat.researchMode || 'chat';
  const useLocalOnly = Boolean(req.body?.forceLocalSearch || req.user!.useLocalSearchOnly);

  if (Array.isArray(req.body?.selectedDocumentIds)) {
    const validIds = new Set(
      db.documents.filter((d) => d.caseId === chat.caseId && d.status === 'ready').map((d) => d.id)
    );
    chat.selectedDocumentIds = req.body.selectedDocumentIds.filter((id: string) => validIds.has(id));
  }

  const now = new Date().toISOString();
  const userMsg: ChatMessage = {
    id: crypto.randomUUID(),
    chatId: chat.id,
    caseId: chat.caseId,
    userId: req.user!.id,
    role: 'user',
    content: question,
    language,
    modelUsed: null,
    generationMode: 'system',
    citations: [],
    gaps: [],
    contraryPoints: [],
    suggestedQuestions: [],
    omittedClaimsCount: 0,
    createdAt: now,
  };
  db.messages.push(userMsg);
  if (chat.title === 'New Research' || chat.title === 'Sample Arbitration Review') {
    chat.title = question.slice(0, 56);
  }
  chat.researchMode = researchMode;
  chat.updatedAt = now;
  saveDb();

  // Resolve follow-ups using recent user context for retrieval
  const priorMessages = db.messages
    .filter((m) => m.chatId === chat.id && m.id !== userMsg.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const retrievalQuery =
    question.split(/\s+/).length <= 7 && priorMessages.length > 0
      ? `${priorMessages[priorMessages.length - 2]?.content || ''} ${question}`.trim()
      : question;

  const { chunks, docsMap } = await retrieveRelevantChunks({
    caseId: chat.caseId,
    query: retrievalQuery,
    selectedDocIds: chat.selectedDocumentIds,
    jurisdictionFilter: typeof req.body?.jurisdiction === 'string' ? req.body.jurisdiction : undefined,
    dateFrom: typeof req.body?.dateFrom === 'string' ? req.body.dateFrom : undefined,
    dateTo: typeof req.body?.dateTo === 'string' ? req.body.dateTo : undefined,
  });

  // Explicit Local Search mode (separate from Gemini)
  if (useLocalOnly || !isGeminiConfigured()) {
    const queryWords = normalizeForQuoteCheck(question).split(' ').filter((w) => w.length > 2);
    const ranked = chunks
      .map((c) => {
        const hay = normalizeForQuoteCheck(c.cleanText);
        const hits = queryWords.filter((w) => hay.includes(w)).length;
        return { c, hits };
      })
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 6);

    const citations = ranked.map(({ c }, i) => {
      const doc = docsMap.get(c.documentId)!;
      const snippet = c.cleanText.slice(0, 220).trim();
      return {
        id: `local-${i + 1}`,
        label: `[${i + 1}]`,
        chunkId: c.id,
        documentId: doc.id,
        documentTitle: doc.title,
        docType: doc.docType,
        versionNumber: c.versionNumber,
        pageNumber: c.pageNumber,
        sectionLabel: c.sectionLabel,
        clauseRef: c.clauseRef,
        evidenceKind: c.evidenceKind,
        exactQuote: snippet,
        startOffset: c.startOffset,
        endOffset: c.endOffset,
        bbox: c.bbox,
        timestampStartSec: c.timestampStartSec,
        timestampEndSec: c.timestampEndSec,
        sourceUrl: doc.sourceUrl,
        ocrUsed: c.ocrUsed,
        precisionNote: c.bbox
          ? 'Scanned region coordinates available for highlight.'
          : 'Local keyword passage excerpt — verify in the source viewer.',
        verified: true,
      };
    });

    const reason = useLocalOnly
      ? 'Local search mode is enabled in your request/settings.'
      : 'Gemini API is not currently configured on the server (`GEMINI_API_KEY` missing).';

    const localBody =
      citations.length === 0
        ? 'No matching ready documents are selected in this case. Upload or select sources in the left panel.'
        : [
            `Showing **local passage matches** from your selected sources (${reason})`,
            ...citations.map(
              (cit) =>
                `- **${cit.label} ${cit.documentTitle} (p. ${cit.pageNumber}${cit.clauseRef ? `, ${cit.clauseRef}` : ''})** — "${cit.exactQuote}${cit.exactQuote.length >= 220 ? '…' : ''}"`
            ),
          ].join('\n');

    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      chatId: chat.id,
      caseId: chat.caseId,
      userId: req.user!.id,
      role: 'assistant',
      content: localBody,
      language,
      modelUsed: null,
      generationMode: 'local_search',
      citations,
      gaps: [
        isGeminiConfigured()
          ? 'Switch off Local Search mode to generate a synthesized Gemini answer.'
          : 'Connect GEMINI_API_KEY on the server to enable synthesized answers and scan OCR.',
      ],
      contraryPoints: [],
      suggestedQuestions: defaultSuggestions(docsMap),
      omittedClaimsCount: 0,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(assistantMsg);
    saveDb();
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg, modelUnavailable: !isGeminiConfigured() });
    return;
  }

  // Gemini generation + server-side citation verification
  try {
    const result = await generateAndVerifyAnswer({
      question,
      history: priorMessages.map((m) => ({ role: m.role, content: m.content })),
      chunks,
      documentsById: docsMap,
      language,
      researchMode,
      modelId: req.user!.selectedModel || DEFAULT_MODEL,
    });

    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      chatId: chat.id,
      caseId: chat.caseId,
      userId: req.user!.id,
      role: 'assistant',
      content: result.content,
      language,
      modelUsed: result.modelUsed,
      generationMode: 'gemini',
      citations: result.citations,
      gaps: result.gaps,
      contraryPoints: result.contraryPoints,
      suggestedQuestions: result.suggestedQuestions,
      omittedClaimsCount: result.omittedClaimsCount,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(assistantMsg);
    chat.updatedAt = assistantMsg.createdAt;
    saveDb();
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    res.status(502).json({
      error: formatGeminiError(err),
      userMessage: userMsg,
      localSearchAvailable: true,
    });
  }
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const messageId = String(req.params.messageId);
  const msg = db.messages.find((m) => m.id === messageId && m.userId === req.user!.id);
  if (!msg) {
    res.status(404).json({ error: 'Message not found or access denied.' });
    return;
  }
  db.messages = db.messages.filter((m) => m.id !== messageId);
  saveDb();
  res.json({ ok: true });
});

app.patch('/api/messages/:messageId', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const messageId = String(req.params.messageId);
  const msg = db.messages.find((m) => m.id === messageId && m.userId === req.user!.id);
  if (!msg) {
    res.status(404).json({ error: 'Message not found or access denied.' });
    return;
  }
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }
  msg.content = content;
  saveDb();
  res.json({ message: msg });
});

// ---------------------------------------------------------------------------
// Saved Answers
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const db = loadDb();
  const items = db.savedAnswers
    .filter((s) => s.caseId === caseId && s.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ savedAnswers: items });
});

app.post('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const title = String(req.body?.title || 'Saved Research Note').trim().slice(0, 120);
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Nothing to save.' });
    return;
  }
  const saved: SavedAnswer = {
    id: crypto.randomUUID(),
    caseId,
    userId: req.user!.id,
    messageId: req.body?.messageId || null,
    title,
    content,
    citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
    tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
    createdAt: new Date().toISOString(),
  };
  const db = loadDb();
  db.savedAnswers.push(saved);
  saveDb();
  res.status(201).json({ savedAnswer: saved });
});

app.delete('/api/saved-answers/:id', requireAuth, (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const db = loadDb();
  const target = db.savedAnswers.find((s) => s.id === id && s.userId === req.user!.id);
  if (!target) {
    res.status(404).json({ error: 'Saved answer not found.' });
    return;
  }
  db.savedAnswers = db.savedAnswers.filter((s) => s.id !== id);
  saveDb();
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Authorised Public Website & Sitemap Import (SSRF-Protected)
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/web-sources', requireAuth, (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const db = loadDb();
  const sources = db.webSources.filter((w) => w.caseId === caseId);
  res.json({ webSources: sources });
});

app.post('/api/cases/:caseId/web-sources', requireAuth, async (req: AuthRequest, res) => {
  const caseId = String(req.params.caseId);
  if (!userCanAccessCase(req.user!.id, caseId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const rawUrl = String(req.body?.url || '').trim();
  const sourceKind = req.body?.sourceKind === 'sitemap' ? 'sitemap' : 'page';
  const refreshSchedule = ['manual', 'daily', 'weekly', 'monthly'].includes(req.body?.refreshSchedule)
    ? req.body.refreshSchedule
    : 'manual';

  let parsedUrl: URL;
  try {
    parsedUrl = await validatePublicUrlForFetch(rawUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'URL blocked.' });
    return;
  }

  let fetchedText = '';
  let pageTitle = parsedUrl.hostname;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(parsedUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'CaseleafResearchBot/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.status >= 300 && resp.status < 400) {
      res.status(400).json({
        error: 'Redirects are disabled on import for safety. Please paste the final public URL directly.',
      });
      return;
    }
    if (!resp.ok) {
      res.status(400).json({ error: `Website returned HTTP ${resp.status}. Access may be restricted.` });
      return;
    }
    const rawHtml = (await resp.text()).slice(0, 500_000);
    const $ = cheerio.load(rawHtml);

    if (sourceKind === 'sitemap') {
      const locs: string[] = [];
      $('loc').each((_i, el) => {
        const val = $(el).text().trim();
        if (val && locs.length < 15) locs.push(val);
      });
      pageTitle = `Sitemap (${locs.length} URLs found)`;
      fetchedText = locs.length
        ? `Discovered public URLs from ${parsedUrl.toString()}:\n${locs.map((u, i) => `${i + 1}. ${u}`).join('\n')}`
        : 'No <loc> entries found in sitemap.';
    } else {
      $('script, style, nav, footer, noscript, iframe').remove();
      pageTitle = ($('title').first().text() || parsedUrl.hostname).trim().slice(0, 120);
      fetchedText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 45000);
    }
  } catch (err) {
    res.status(400).json({
      error: `Could not fetch public page: ${err instanceof Error ? err.message : 'Network error'}`,
    });
    return;
  }

  const hash = sha256Text(fetchedText);
  const now = new Date().toISOString();
  const db = loadDb();

  const source: WebSource = {
    id: crypto.randomUUID(),
    caseId,
    createdBy: req.user!.id,
    url: parsedUrl.toString(),
    sourceKind,
    title: pageTitle,
    refreshSchedule,
    approved: false,
    lastFetchedAt: now,
    lastHash: hash,
    lastDiffSummary: 'Initial snapshot captured — awaiting approval before indexing into chat.',
    linkedDocumentId: null,
    status: 'active',
    errorMessage: null,
    snapshots: [
      {
        id: crypto.randomUUID(),
        contentHash: hash,
        excerpt: fetchedText.slice(0, 420),
        fullText: fetchedText,
        diffSummary: 'Initial capture',
        approved: false,
        fetchedAt: now,
      },
    ],
    createdAt: now,
  };
  db.webSources.push(source);
  saveDb();
  res.status(201).json({ webSource: source });
});

app.post('/api/web-sources/:id/approve', requireAuth, (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const db = loadDb();
  const source = db.webSources.find((w) => w.id === id);
  if (!source || !userCanAccessCase(req.user!.id, source.caseId)) {
    res.status(404).json({ error: 'Web source not found or access denied.' });
    return;
  }
  const latest = source.snapshots[source.snapshots.length - 1];
  if (!latest) {
    res.status(400).json({ error: 'No snapshot available to approve.' });
    return;
  }
  source.approved = true;
  latest.approved = true;

  const buf = Buffer.from(latest.fullText, 'utf-8');
  const now = new Date().toISOString();
  if (!source.linkedDocumentId) {
    const docId = crypto.randomUUID();
    const safeName = `${sanitizeFileName(source.title)}.txt`;
    const storagePath = writePrivateFile(source.caseId, `${docId}-v1-${safeName}`, buf);
    const doc: DocumentRecord = {
      id: docId,
      caseId: source.caseId,
      uploadedBy: req.user!.id,
      title: source.title,
      fileName: safeName,
      mimeType: 'text/plain',
      byteSize: buf.byteLength,
      sha256Hash: latest.contentHash,
      docType: 'web_snapshot',
      collectionName: 'Website Sources',
      tags: ['Web Snapshot', 'Approved'],
      jurisdiction: 'India',
      documentDate: now.slice(0, 10),
      sourceUrl: source.url,
      storagePath,
      activeVersion: 1,
      versions: [
        {
          versionNumber: 1,
          storagePath,
          sha256Hash: latest.contentHash,
          changeNote: 'Approved web snapshot',
          approved: true,
          pageCount: 1,
          createdBy: req.user!.id,
          createdAt: now,
        },
      ],
      status: 'queued',
      errorMessage: null,
      reviewFlags: [],
      selectedByDefault: true,
      isDuplicateOf: null,
      pageCount: 1,
      ocrPagesCount: 0,
      chunkCount: 0,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    db.documents.push(doc);
    source.linkedDocumentId = doc.id;
    saveDb();
    enqueueIngestJob(doc.id);
  } else {
    saveDb();
  }
  res.json({ webSource: source });
});

app.delete('/api/web-sources/:id', requireAuth, (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const db = loadDb();
  const source = db.webSources.find((w) => w.id === id);
  if (!source || !userCanAccessCase(req.user!.id, source.caseId)) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  db.webSources = db.webSources.filter((w) => w.id !== id);
  saveDb();
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
app.get('/api/templates', requireAuth, (req: AuthRequest, res) => {
  const db = loadDb();
  const templates = db.templates.filter((t) => t.userId === req.user!.id);
  res.json({ templates });
});

app.post('/api/templates', requireAuth, (req: AuthRequest, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 100);
  const promptBody = String(req.body?.promptBody || '').trim();
  const category = String(req.body?.category || 'Custom').trim().slice(0, 40);
  if (!title || !promptBody) {
    res.status(400).json({ error: 'Title and instructions are required.' });
    return;
  }
  const db = loadDb();
  const tpl = {
    id: crypto.randomUUID(),
    userId: req.user!.id,
    caseId: null,
    title,
    category,
    promptBody,
    createdAt: new Date().toISOString(),
  };
  db.templates.push(tpl);
  saveDb();
  res.status(201).json({ template: tpl });
});

app.delete('/api/templates/:id', requireAuth, (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const db = loadDb();
  db.templates = db.templates.filter((t) => !(t.id === id && t.userId === req.user!.id));
  saveDb();
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// PDF & DOCX Report Exports (with verified citations)
// ---------------------------------------------------------------------------
app.post('/api/export/report', requireAuth, async (req: AuthRequest, res) => {
  const caseId = String(req.body?.caseId || '');
  const caseRec = userCanAccessCase(req.user!.id, caseId);
  if (!caseRec) {
    res.status(403).json({ error: 'Access denied to export this case.' });
    return;
  }
  const format = req.body?.format === 'docx' ? 'docx' : 'pdf';
  const title = String(req.body?.title || 'Caseleaf Research Report').trim().slice(0, 120);
  const content = String(req.body?.content || '').trim();
  const citations = Array.isArray(req.body?.citations) ? req.body.citations : [];
  const gaps = Array.isArray(req.body?.gaps) ? req.body.gaps : [];

  if (!content) {
    res.status(400).json({ error: 'No report content provided.' });
    return;
  }

  try {
    if (format === 'docx') {
      const buf = await exportResearchDocx({
        title,
        caseTitle: caseRec.title,
        content,
        citations,
        gaps,
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(title)}.docx"`);
      res.send(buf);
      return;
    }
    const pdfBuf = await exportResearchPdf({
      title,
      caseTitle: caseRec.title,
      content,
      citations,
      gaps,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(title)}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    res.status(500).json({ error: `Export failed: ${err instanceof Error ? err.message : 'Unknown error'}` });
  }
});

// ---------------------------------------------------------------------------
// Frontend Hosting (Vite dev middleware in dev, dist/ in production)
// ---------------------------------------------------------------------------
async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Caseleaf AI server running on http://localhost:${port}`);
  });
}

void startServer();
