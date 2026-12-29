import { useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  FileUp,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DocumentRecord, IngestJob } from '../types';
import { apiFetch } from '../api';

interface Props {
  caseId: string;
  documents: DocumentRecord[];
  jobs: IngestJob[];
  selectedDocIds: string[];
  onToggleSelected: (docId: string) => void;
  onPreviewDocument: (docId: string) => void;
  onRefresh: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function KnowledgeBaseView({
  caseId,
  documents,
  jobs,
  selectedDocIds,
  onToggleSelected,
  onPreviewDocument,
  onRefresh,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [collectionFilter, setCollectionFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteCollection, setPasteCollection] = useState('Notes');
  const [pasteTags, setPasteTags] = useState('');

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadError(null);
    setUploadNotice(null);
    try {
      const warnings: string[] = [];
      for (const file of Array.from(fileList)) {
        const form = new FormData();
        form.append('file', file);
        form.append('collectionName', 'Uploaded Records');
        const res = await apiFetch<{ duplicateWarning?: string | null }>(
          `/api/cases/${caseId}/documents/upload`,
          { method: 'POST', body: form }
        );
        if (res.duplicateWarning) warnings.push(res.duplicateWarning);
      }
      setUploadNotice(
        warnings.length > 0
          ? `Uploaded. Note: ${warnings.join(' ')}`
          : `${fileList.length} file(s) queued for extraction and indexing.`
      );
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleFiles(e.dataTransfer.files);
  };

  const handlePasteSubmit = async () => {
    if (!pasteText.trim()) return;
    setUploading(true);
    setUploadError(null);
    try {
      await apiFetch(`/api/cases/${caseId}/documents/paste`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle.trim() || 'Pasted Legal Note',
          text: pasteText.trim(),
          collectionName: pasteCollection.trim() || 'Notes',
          tags: pasteTags,
        }),
      });
      setShowPasteModal(false);
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setUploadNotice('Pasted text queued for indexing.');
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not save pasted note.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleReprocess = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/api/documents/${doc.id}/reprocess`, { method: 'POST' });
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Reprocess failed.');
    }
  };

  const collections = ['All', ...Array.from(new Set(documents.map((d) => d.collectionName)))];
  const filtered = documents.filter((d) => {
    if (collectionFilter !== 'All' && d.collectionName !== collectionFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const jobByDoc = new Map<string, IngestJob>();
  for (const j of jobs) {
    const existing = jobByDoc.get(j.documentId);
    if (!existing || j.updatedAt > existing.updatedAt) {
      jobByDoc.set(j.documentId, j);
    }
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#16241C]">Knowledge Base</h2>
          <p className="mt-1 text-sm text-[#4A5A50]">
            Upload agreements, scanned PDFs, DOCX, spreadsheets, images, transcripts, or pasted text. Files are marked Ready only after indexing finishes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowPasteModal(true)}
          className="px-4 py-2 text-xs font-medium text-[#1B4332] bg-white border border-[#1B4332]/30 hover:bg-[#F2F6F3] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          Paste Text Note
        </button>
      </div>

      {/* Drag and drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`p-7 border border-dashed rounded-xl text-center transition-colors ${
          dragging
            ? 'border-[#1B4332] bg-[#EAF1EC]'
            : 'border-[#BCC8BF] bg-white hover:border-[#1B4332]/60'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.json,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.mp4,.webm"
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <FileUp className="w-6 h-6 text-[#1B4332] mx-auto mb-2" />
        <p className="text-sm font-medium text-[#16241C]">
          Drop legal files here, or{' '}
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="text-[#1B4332] underline underline-offset-2 hover:text-[#143326] cursor-pointer"
          >
            browse from computer
          </button>
        </p>
        <p className="mt-1 text-xs text-[#708076]">
          PDF · Scanned PDF · DOCX · TXT · Markdown · CSV / XLSX · Images · Audio / Video (up to 25 MB each)
        </p>
      </div>

      {uploadError && (
        <div className="p-3 text-xs text-[#A61C1C] bg-[#FDF2F2] border border-[#F2C6C6] rounded-lg">
          {uploadError}
        </div>
      )}
      {uploadNotice && (
        <div className="p-3 text-xs text-[#1B4332] bg-[#EAF1EC] border border-[#C5D8CB] rounded-lg">
          {uploadNotice}
        </div>
      )}

      {/* Search & collection filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#F2F6F3] rounded-lg border border-[#DFE5E0] overflow-x-auto">
          {collections.map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => setCollectionFilter(col)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                collectionFilter === col
                  ? 'bg-white text-[#16241C] shadow-xs'
                  : 'text-[#4A5A50] hover:text-[#16241C]'
              }`}
            >
              {col}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search title, filename, or tag..."
          className="px-3 py-1.5 text-xs bg-white border border-[#CFD8D1] rounded-lg w-60 focus:border-[#1B4332] outline-none"
        />
      </div>

      {/* Document table */}
      <div className="bg-white border border-[#DFE5E0] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#F2F6F3] border-b border-[#DFE5E0] text-xs text-[#4A5A50]">
              <tr>
                <th className="px-4 py-2.5 font-medium w-10">Use</th>
                <th className="px-4 py-2.5 font-medium">Document</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Pages</th>
                <th className="px-4 py-2.5 font-medium text-right">Size</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFE5E0] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#708076]">
                    No documents match your filter. Upload or paste a document above.
                  </td>
                </tr>
              ) : (
                filtered.map((doc) => {
                  const job = jobByDoc.get(doc.id);
                  const isReady = doc.status === 'ready';
                  const checked = selectedDocIds.includes(doc.id);
                  return (
                    <tr key={doc.id} className="hover:bg-[#FBFBF9]">
                      <td className="px-4 py-3 align-top">
                        <input
                          type="checkbox"
                          disabled={!isReady}
                          checked={checked}
                          onChange={() => onToggleSelected(doc.id)}
                          aria-label={`Select ${doc.title} for chat`}
                          className="accent-[#1B4332] mt-0.5 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-start gap-2">
                          <FileText className="w-4 h-4 text-[#4A5A50] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onPreviewDocument(doc.id)}
                              className="text-left font-medium text-[#16241C] hover:text-[#1B4332] hover:underline cursor-pointer"
                            >
                              {doc.title}
                            </button>
                            <div className="mt-0.5 text-[11px] text-[#708076] flex flex-wrap items-center gap-x-2">
                              <span>{doc.docType.replace('_', ' ')}</span>
                              <span aria-hidden="true">·</span>
                              <span>{doc.collectionName}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">v{doc.activeVersion}</span>
                              {doc.tags.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{doc.tags.join(', ')}</span>
                                </>
                              )}
                            </div>
                            {doc.isDuplicateOf && (
                              <p className="mt-1 text-[11px] text-[#7A4F01]">
                                Duplicate content detected in this case.
                              </p>
                            )}
                            {doc.reviewFlags.length > 0 && (
                              <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#7A4F01]">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {doc.reviewFlags.length} review flag(s)
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {doc.status === 'ready' && (
                          <span className="inline-flex items-center gap-1 text-[#1B5E3A] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Ready
                          </span>
                        )}
                        {(doc.status === 'queued' || doc.status === 'processing') && (
                          <div className="space-y-1">
                            <span className="text-[#7F631E] font-medium">
                              {doc.status === 'queued' ? 'Queued' : `Indexing ${job?.progressPct ?? 25}%`}
                            </span>
                            <div className="w-24 h-1.5 bg-[#EFECE1] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#9A7B2C] transition-all"
                                style={{ width: `${job?.progressPct ?? 25}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {doc.status === 'failed' && (
                          <span
                            title={doc.errorMessage || 'Processing failed'}
                            className="inline-flex items-center gap-1 text-[#A61C1C] font-medium"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Failed
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#4A5A50]">
                        {doc.pageCount || '—'}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#4A5A50] whitespace-nowrap">
                        {formatBytes(doc.byteSize)}
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onPreviewDocument(doc.id)}
                            title="Open in Source Viewer"
                            className="p-1.5 rounded text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReprocess(doc)}
                            title="Reprocess and re-index"
                            className="p-1.5 rounded text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C] cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(doc)}
                            title="Delete immediately and purge derived chunks"
                            className="p-1.5 rounded text-[#4A5A50] hover:bg-[#FDF2F2] hover:text-[#A61C1C] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paste text modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DFE5E0] rounded-xl w-full max-w-lg p-6 space-y-4">
            <h3 className="font-display text-lg font-semibold text-[#16241C]">
              Add Pasted Legal Text
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Document title"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
              />
              <input
                type="text"
                placeholder="Collection (e.g. Clauses)"
                value={pasteCollection}
                onChange={(e) => setPasteCollection(e.target.value)}
                className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
              />
            </div>
            <input
              type="text"
              placeholder="Tags (comma separated)"
              value={pasteTags}
              onChange={(e) => setPasteTags(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
            />
            <textarea
              rows={8}
              placeholder="Paste agreement clause, judgment extract, or hearing note..."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              className="w-full p-3 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="px-4 py-2 text-xs text-[#4A5A50] hover:bg-[#F2F6F3] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploading || !pasteText.trim()}
                onClick={() => void handlePasteSubmit()}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {uploading ? 'Saving...' : 'Save & Index'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
