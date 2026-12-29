import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Save,
  X,
} from 'lucide-react';
import type { DocumentChunk, DocumentRecord, VerifiedCitation } from '../types';
import { apiFetch } from '../api';

interface Props {
  documentId: string | null;
  activeCitation: VerifiedCitation | null;
  onClose: () => void;
  onDocumentUpdated: () => void;
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function isSafeExternalUrl(url: string | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function SourceViewer({ documentId, activeCitation, onClose, onDocumentUpdated }: Props) {
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [chunks, setChunks] = useState<DocumentChunk[]>([]);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'clean' | 'raw' | 'pdf'>('clean');
  const [activePage, setActivePage] = useState<number>(1);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!documentId) {
      setDoc(null);
      setChunks([]);
      setDownloadUrl(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEditing(false);

    apiFetch<{
      document: DocumentRecord;
      chunks: DocumentChunk[];
      downloadUrl: string;
    }>(`/api/documents/${documentId}/chunks`)
      .then((res) => {
        if (cancelled) return;
        setDoc(res.document);
        setChunks(res.chunks);
        setDownloadUrl(res.downloadUrl);
        if (activeCitation && activeCitation.documentId === res.document.id) {
          setActivePage(activeCitation.pageNumber);
        } else {
          setActivePage(1);
        }
        setViewMode(res.document.mimeType === 'application/pdf' ? 'pdf' : 'clean');
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, activeCitation?.id]);

  // Real PDF.js canvas rendering when viewing an uploaded PDF
  useEffect(() => {
    if (viewMode !== 'pdf' || !doc || doc.mimeType !== 'application/pdf' || !downloadUrl) {
      return;
    }
    let cancelled = false;
    setPdfStatus('Rendering PDF page...');

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version}/pdf.worker.min.mjs`;
        const resp = await fetch(downloadUrl);
        if (!resp.ok) throw new Error('Expiring PDF preview link could not be loaded.');
        const buf = await resp.arrayBuffer();
        if (cancelled) return;
        const pdf = await pdfjs.getDocument({ data: buf }).promise;
        const targetPage = Math.max(1, Math.min(activePage, pdf.numPages));
        const page = await pdf.getPage(targetPage);
        const viewport = page.getViewport({ scale: 1.2 });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        if (!cancelled) setPdfStatus(null);
      } catch {
        if (!cancelled) {
          setPdfStatus('PDF visual preview unavailable offline — showing verified extracted text below.');
          setViewMode('clean');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [viewMode, doc, downloadUrl, activePage]);

  const highlightQuote = (text: string, quote: string | undefined): ReactNode => {
    if (!quote || quote.length < 8) return text;
    const probe = quote.slice(0, Math.min(quote.length, 64)).trim();
    const idx = text.toLowerCase().indexOf(probe.toLowerCase());
    if (idx === -1) return text;
    return (
      <>
        {text.slice(0, idx)}
        <mark className="bg-[#F8E9B8] text-[#16241C] px-1 py-0.5 rounded-xs border border-[#DEC98C]">
          {text.slice(idx, idx + Math.min(quote.length, text.length - idx))}
        </mark>
        {text.slice(idx + Math.min(quote.length, text.length - idx))}
      </>
    );
  };

  const handleSaveCorrection = async () => {
    if (!doc || !editDraft.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/documents/${doc.id}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          correctedText: editDraft,
          changeNote: 'Manual correction via Source Viewer',
        }),
      });
      setEditing(false);
      onDocumentUpdated();
      const refreshed = await apiFetch<{
        document: DocumentRecord;
        chunks: DocumentChunk[];
        downloadUrl: string;
      }>(`/api/documents/${doc.id}/chunks`);
      setDoc(refreshed.document);
      setChunks(refreshed.chunks);
      setDownloadUrl(refreshed.downloadUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save correction.');
    } finally {
      setSaving(false);
    }
  };

  const pageNumbers = Array.from(new Set(chunks.map((c) => c.pageNumber))).sort((a, b) => a - b);
  const visibleChunks = chunks.filter((c) => c.pageNumber === activePage);
  const isPdf = doc?.mimeType === 'application/pdf';

  return (
    <aside className="flex flex-col h-full bg-white border-l border-[#DFE5E0] w-full">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#DFE5E0] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <p className="text-[11px] font-mono text-[#708076] uppercase tracking-wide">
            Source Viewer
          </p>
          <h3 className="text-sm font-semibold text-[#16241C] truncate">
            {doc ? doc.title : 'Select a citation or source'}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="p-1.5 rounded-md text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C] shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {!documentId && (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <FileText className="w-8 h-8 text-[#9AA89F] mb-3" />
          <p className="text-sm font-medium text-[#16241C]">No source open</p>
          <p className="mt-1 text-xs text-[#708076] max-w-[240px]">
            Click any numbered citation like [1] in an answer or preview a record from your Knowledge Base.
          </p>
        </div>
      )}

      {loading && (
        <div className="p-6 space-y-3">
          <div className="h-4 w-3/4 bg-[#EEF2EF] rounded animate-pulse" />
          <div className="h-24 w-full bg-[#EEF2EF] rounded animate-pulse" />
          <div className="h-20 w-full bg-[#EEF2EF] rounded animate-pulse" />
        </div>
      )}

      {error && (
        <div className="m-4 p-3 text-xs text-[#A61C1C] bg-[#FDF2F2] border border-[#F2C6C6] rounded-lg">
          {error}
        </div>
      )}

      {doc && !loading && (
        <>
          {/* Metadata strip — zero-pill clean inline separators */}
          <div className="px-4 py-2.5 bg-[#FBFBF9] border-b border-[#DFE5E0] text-xs text-[#4A5A50] flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-[#16241C]">{doc.docType.replace('_', ' ')}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">v{doc.activeVersion}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{doc.pageCount || 1} page(s)</span>
            {doc.ocrPagesCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#7F631E]">Scan OCR</span>
              </>
            )}
          </div>

          {/* Active citation precision box */}
          {activeCitation && activeCitation.documentId === doc.id && (
            <div className="mx-4 mt-3 p-3 rounded-lg bg-[#F8F3E4] border border-[#DEC98C] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-[#7F631E]">
                  Citation {activeCitation.label} · p. {activeCitation.pageNumber}
                  {activeCitation.clauseRef ? ` · ${activeCitation.clauseRef}` : ''}
                </span>
                <span className="text-[11px] text-[#7F631E]">
                  {activeCitation.evidenceKind.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs italic text-[#16241C] leading-relaxed">
                “{activeCitation.exactQuote}”
              </p>
              <p className="text-[11px] text-[#5C4918]">
                {activeCitation.precisionNote}
              </p>
              {activeCitation.timestampStartSec !== null && (
                <p className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#1B4332]">
                  <Clock className="w-3 h-3" />
                  Timestamp: {formatSec(activeCitation.timestampStartSec)}
                  {activeCitation.timestampEndSec ? ` – ${formatSec(activeCitation.timestampEndSec)}` : ''}
                </p>
              )}
            </div>
          )}

          {/* Toolbar */}
          <div className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-[#DFE5E0] mt-2 shrink-0">
            <div className="flex items-center gap-1 p-0.5 bg-[#F2F6F3] rounded-md border border-[#DFE5E0]">
              {isPdf && (
                <button
                  type="button"
                  onClick={() => setViewMode('pdf')}
                  className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                    viewMode === 'pdf' ? 'bg-white text-[#16241C] shadow-xs' : 'text-[#4A5A50]'
                  }`}
                >
                  PDF
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode('clean')}
                className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                  viewMode === 'clean' ? 'bg-white text-[#16241C] shadow-xs' : 'text-[#4A5A50]'
                }`}
              >
                Cleaned
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                  viewMode === 'raw' ? 'bg-white text-[#16241C] shadow-xs' : 'text-[#4A5A50]'
                }`}
              >
                Original
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setEditDraft(chunks.map((c) => c.cleanText).join('\n\n'));
                  setEditing((v) => !v);
                }}
                title="Correct OCR or extracted text (saves a new version)"
                className="p-1.5 rounded text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C] cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Open expiring private download link (valid 5 min)"
                  className="p-1.5 rounded text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C]"
                >
                  <Download className="w-3.5 h-3.5" />
                </a>
              )}
              {isSafeExternalUrl(doc.sourceUrl) && (
                <a
                  href={doc.sourceUrl!}
                  target="_blank"
                  rel="noreferrer"
                  title="Open original public website URL"
                  className="p-1.5 rounded text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>

          {/* Page switcher */}
          {pageNumbers.length > 1 && (
            <div className="px-4 py-2 border-b border-[#DFE5E0] flex items-center gap-1.5 overflow-x-auto text-xs shrink-0">
              <span className="text-[#708076] shrink-0">Page:</span>
              {pageNumbers.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setActivePage(p)}
                  className={`px-2 py-0.5 font-mono tabular-nums rounded cursor-pointer whitespace-nowrap shrink-0 ${
                    p === activePage
                      ? 'bg-[#1B4332] text-white'
                      : 'text-[#4A5A50] hover:bg-[#F2F6F3]'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          {/* Review flags */}
          {doc.reviewFlags.length > 0 && (
            <div className="mx-4 mt-3 p-2.5 rounded-lg bg-[#FFF9ED] border border-[#EBD6A7] space-y-1">
              {doc.reviewFlags.slice(0, 3).map((flag, i) => (
                <div key={i} className="flex items-start gap-2 text-[11.5px] text-[#7A4F01]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{flag.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Body content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {editing ? (
              <div className="space-y-2.5">
                <p className="text-xs text-[#4A5A50]">
                  Editing creates version <span className="font-mono">v{doc.activeVersion + 1}</span> and re-indexes the document safely.
                </p>
                <textarea
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  rows={14}
                  className="w-full p-3 text-xs font-mono leading-relaxed border border-[#CFD8D1] rounded-lg focus:border-[#1B4332] outline-none"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 text-xs text-[#4A5A50] hover:bg-[#F2F6F3] rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveCorrection}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-md cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Save New Version'}
                  </button>
                </div>
              </div>
            ) : viewMode === 'pdf' && isPdf ? (
              <div className="relative border border-[#DFE5E0] rounded-lg overflow-hidden bg-[#F2F6F3]">
                {pdfStatus && (
                  <p className="p-3 text-xs text-[#4A5A50]">{pdfStatus}</p>
                )}
                <canvas ref={canvasRef} className="w-full h-auto block" />
                {activeCitation?.bbox && activeCitation.pageNumber === activePage && (
                  <div
                    aria-label="Highlighted scanned region"
                    style={{
                      position: 'absolute',
                      left: `${activeCitation.bbox.x * 100}%`,
                      top: `${activeCitation.bbox.y * 100}%`,
                      width: `${activeCitation.bbox.width * 100}%`,
                      height: `${activeCitation.bbox.height * 100}%`,
                    }}
                    className="border-2 border-[#9A7B2C] bg-[#F8E9B8]/35 pointer-events-none rounded-xs"
                  />
                )}
              </div>
            ) : (
              visibleChunks.map((chunk) => {
                const isTarget = activeCitation?.chunkId === chunk.id;
                const displayText = viewMode === 'raw' ? chunk.rawText : chunk.cleanText;
                return (
                  <div
                    key={chunk.id}
                    className={`p-3.5 rounded-lg border transition-colors ${
                      isTarget
                        ? 'bg-[#FFFDF6] border-[#DEC98C]'
                        : 'bg-white border-[#DFE5E0]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-[#708076]">
                      <span className="font-medium text-[#16241C] truncate">
                        {chunk.sectionLabel}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        p.{chunk.pageNumber} · {chunk.startOffset}–{chunk.endOffset}
                      </span>
                    </div>

                    {chunk.timestampStartSec !== null && (
                      <div className="mb-2 inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#1B4332]">
                        <Clock className="w-3 h-3" />
                        {formatSec(chunk.timestampStartSec)}
                        {chunk.timestampEndSec ? ` – ${formatSec(chunk.timestampEndSec)}` : ''}
                      </div>
                    )}

                    {/* Simulated scan region indicator when bbox is present */}
                    {chunk.bbox && (
                      <div className="mb-2 px-2 py-1 text-[11px] bg-[#F8F3E4] border border-[#DEC98C] rounded text-[#7F631E]">
                        Scanned region coordinates: x:{Math.round(chunk.bbox.x * 100)}% y:{Math.round(chunk.bbox.y * 100)}% · OCR confidence {chunk.ocrConfidence ? `${Math.round(chunk.ocrConfidence * 100)}%` : 'low'}
                      </div>
                    )}

                    <p className="text-[13px] leading-[1.65] text-[#1D2D24] whitespace-pre-wrap break-words">
                      {highlightQuote(displayText, isTarget ? activeCitation?.exactQuote : undefined)}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </aside>
  );
}
