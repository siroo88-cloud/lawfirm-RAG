import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  CaseRecord,
  ChatMessage,
  LanguageMode,
  ModelOption,
  ResearchTemplate,
  SavedAnswer,
  SystemCapabilities,
  UserProfile,
  WebSource,
} from '../types';
import { apiDownloadBlob, apiFetch } from '../api';

/* ---------------- Cases View ---------------- */
export function CasesView({
  cases,
  activeCaseId,
  onSelectCase,
  onRefresh,
}: {
  cases: Array<CaseRecord & { documentCount?: number; readyCount?: number }>;
  activeCaseId: string | null;
  onSelectCase: (caseId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [matterNumber, setMatterNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India — New Delhi');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ case: CaseRecord }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title, matterNumber, jurisdiction, description }),
      });
      setTitle('');
      setMatterNumber('');
      setDescription('');
      await onRefresh();
      onSelectCase(res.case.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create case.');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/cases/${id}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete case.');
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#16241C]">Cases & Matters</h2>
        <p className="mt-1 text-sm text-[#4A5A50]">
          Every matter is isolated. Documents, search results, chats, and exports never cross between cases or users.
        </p>
      </div>

      <form onSubmit={handleCreate} className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-3">
        <h3 className="text-sm font-semibold text-[#16241C]">Create a new case</h3>
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            required
            placeholder="Matter / Case title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="sm:col-span-2 px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
          <input
            placeholder="Matter no. (optional)"
            value={matterNumber}
            onChange={(e) => setMatterNumber(e.target.value)}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <input
            placeholder="Jurisdiction"
            value={jurisdiction}
            onChange={(e) => setJurisdiction(e.target.value)}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
          <input
            placeholder="Short summary (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
        </div>
        {error && <p className="text-xs text-[#A61C1C]">{error}</p>}
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-lg cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {creating ? 'Creating...' : 'Create Case'}
        </button>
      </form>

      <div className="divide-y divide-[#DFE5E0] bg-white border border-[#DFE5E0] rounded-xl overflow-hidden">
        {cases.map((c) => (
          <div
            key={c.id}
            className={`p-4 flex flex-wrap items-center justify-between gap-3 ${
              c.id === activeCaseId ? 'bg-[#F2F6F3]' : 'hover:bg-[#FBFBF9]'
            }`}
          >
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onSelectCase(c.id)}
                className="text-left text-sm font-semibold text-[#16241C] hover:text-[#1B4332] cursor-pointer"
              >
                {c.title}
              </button>
              <div className="mt-0.5 text-xs text-[#708076] flex flex-wrap items-center gap-x-2">
                {c.matterNumber && <span className="font-mono">{c.matterNumber}</span>}
                {c.matterNumber && <span aria-hidden="true">·</span>}
                <span>{c.jurisdiction}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{c.readyCount ?? 0} ready doc(s)</span>
                {c.isSample && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#7F631E]">Fictional sample</span>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectCase(c.id)}
                className="px-3 py-1.5 text-xs font-medium text-[#1B4332] bg-white border border-[#CFD8D1] rounded-md hover:bg-[#EAF1EC] cursor-pointer"
              >
                {c.id === activeCaseId ? 'Active' : 'Open'}
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(c.id)}
                title="Delete case and all files"
                className="p-1.5 rounded text-[#4A5A50] hover:bg-[#FDF2F2] hover:text-[#A61C1C] cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Saved Answers View ---------------- */
export function SavedAnswersView({
  caseTitle,
  caseId,
  items,
  onRefresh,
}: {
  caseTitle: string;
  caseId: string;
  items: SavedAnswer[];
  onRefresh: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);

  const handleExport = async (item: SavedAnswer, format: 'pdf' | 'docx') => {
    setError(null);
    try {
      await apiDownloadBlob(
        '/api/export/report',
        { caseId, format, title: item.title, content: item.content, citations: item.citations },
        `${item.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.${format}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/saved-answers/${id}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#16241C]">Saved Answers</h2>
        <p className="mt-1 text-sm text-[#4A5A50]">
          Bookmarked findings for {caseTitle}, ready to export as PDF or DOCX with verified citations.
        </p>
      </div>
      {error && <p className="text-xs text-[#A61C1C]">{error}</p>}
      {items.length === 0 ? (
        <div className="p-8 text-center bg-white border border-[#DFE5E0] rounded-xl text-sm text-[#708076]">
          No saved answers yet. Click Save on any chat response to bookmark it here.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <div key={item.id} className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#16241C]">{item.title}</h3>
                  <p className="text-xs text-[#708076] font-mono tabular-nums mt-0.5">
                    {new Date(item.createdAt).toLocaleDateString('en-IN')} · {item.citations.length} verified ref(s)
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExport(item, 'pdf')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#CFD8D1] rounded-md hover:bg-[#F2F6F3] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(item, 'docx')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#CFD8D1] rounded-md hover:bg-[#F2F6F3] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> DOCX
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    className="p-1.5 text-[#4A5A50] hover:text-[#A61C1C] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#24342B] whitespace-pre-wrap">
                {item.content}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- Website Sources View ---------------- */
export function WebSourcesView({
  caseId,
  sources,
  onRefresh,
}: {
  caseId: string;
  sources: WebSource[];
  onRefresh: () => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const [sourceKind, setSourceKind] = useState<'page' | 'sitemap'>('page');
  const [schedule, setSchedule] = useState<'manual' | 'daily' | 'weekly' | 'monthly'>('manual');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleImport = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiFetch(`/api/cases/${caseId}/web-sources`, {
        method: 'POST',
        body: JSON.stringify({ url, sourceKind, refreshSchedule: schedule }),
      });
      setUrl('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    await apiFetch(`/api/web-sources/${id}/approve`, { method: 'POST' });
    await onRefresh();
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/web-sources/${id}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#16241C]">Website Sources</h2>
        <p className="mt-1 text-sm text-[#4A5A50]">
          Import authorised public legal pages or sitemaps. Private network addresses and redirects are blocked automatically. Approve each snapshot before indexing into chat.
        </p>
      </div>

      <form onSubmit={handleImport} className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-3">
        <div className="flex flex-wrap gap-3">
          <input
            type="url"
            required
            placeholder="https://example.org/public-statute"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 min-w-[220px] px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
          <select
            value={sourceKind}
            onChange={(e) => setSourceKind(e.target.value as 'page' | 'sitemap')}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg bg-white outline-none"
          >
            <option value="page">Public Page</option>
            <option value="sitemap">Sitemap XML</option>
          </select>
          <select
            value={schedule}
            onChange={(e) => setSchedule(e.target.value as 'manual' | 'daily' | 'weekly' | 'monthly')}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg bg-white outline-none"
          >
            <option value="manual">Manual refresh</option>
            <option value="daily">Daily schedule</option>
            <option value="weekly">Weekly schedule</option>
            <option value="monthly">Monthly schedule</option>
          </select>
        </div>
        {error && <p className="text-xs text-[#A61C1C]">{error}</p>}
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-lg cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" />
          {loading ? 'Fetching safely...' : 'Capture Snapshot'}
        </button>
      </form>

      <div className="space-y-3">
        {sources.length === 0 ? (
          <div className="p-8 text-center bg-white border border-[#DFE5E0] rounded-xl text-sm text-[#708076]">
            No authorised website snapshots yet.
          </div>
        ) : (
          sources.map((src) => (
            <div key={src.id} className="p-4 bg-white border border-[#DFE5E0] rounded-xl space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#16241C]">{src.title}</span>
                    {src.approved ? (
                      <span className="text-xs text-[#1B5E3A] inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                      </span>
                    ) : (
                      <span className="text-xs text-[#7F631E]">Awaiting approval</span>
                    )}
                  </div>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-[#4A5A50] hover:underline inline-flex items-center gap-1 mt-0.5 break-all"
                  >
                    {src.url} <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                  <p className="text-[11px] text-[#708076] mt-0.5">
                    {src.sourceKind} · Refresh: {src.refreshSchedule} · {src.lastDiffSummary}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!src.approved && (
                    <button
                      type="button"
                      onClick={() => void handleApprove(src.id)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-md cursor-pointer"
                    >
                      Approve & Index
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(src.id)}
                    className="p-1.5 text-[#4A5A50] hover:text-[#A61C1C] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {src.snapshots[src.snapshots.length - 1] && (
                <p className="text-xs text-[#3C4D43] bg-[#FBFBF9] border border-[#E5EBE7] rounded p-2.5 leading-relaxed">
                  {src.snapshots[src.snapshots.length - 1].excerpt}…
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ---------------- Reports & Templates View ---------------- */
export function ReportsView({
  caseId,
  caseTitle,
  messages,
  templates,
  onUseTemplate,
  onRefreshTemplates,
}: {
  caseId: string;
  caseTitle: string;
  messages: ChatMessage[];
  templates: ResearchTemplate[];
  onUseTemplate: (promptBody: string) => void;
  onRefreshTemplates: () => Promise<void>;
}) {
  const [tplTitle, setTplTitle] = useState('');
  const [tplCategory, setTplCategory] = useState('Custom');
  const [tplBody, setTplBody] = useState('');
  const [error, setError] = useState<string | null>(null);

  const assistantMessages = messages.filter((m) => m.role === 'assistant');

  const exportThread = async (format: 'pdf' | 'docx') => {
    setError(null);
    if (assistantMessages.length === 0) {
      setError('Run at least one research query in this chat before exporting a report.');
      return;
    }
    const combinedContent = assistantMessages.map((m, i) => `Finding ${i + 1}\n\n${m.content}`).join('\n\n---\n\n');
    const allCitations = assistantMessages.flatMap((m) => m.citations);
    const allGaps = assistantMessages.flatMap((m) => m.gaps);
    try {
      await apiDownloadBlob(
        '/api/export/report',
        { caseId, format, title: `${caseTitle} — Research Brief`, content: combinedContent, citations: allCitations, gaps: allGaps },
        `caseleaf_report.${format}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleAddTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (!tplTitle.trim() || !tplBody.trim()) return;
    await apiFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ title: tplTitle, category: tplCategory, promptBody: tplBody }),
    });
    setTplTitle('');
    setTplBody('');
    await onRefreshTemplates();
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#16241C]">Reports & Templates</h2>
        <p className="mt-1 text-sm text-[#4A5A50]">
          Export verified briefs as PDF or DOCX with supporting quotes, or run reusable legal research templates.
        </p>
      </div>

      <div className="p-5 bg-white border border-[#DFE5E0] rounded-xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-[#16241C]">Export active research thread</h3>
          <p className="text-xs text-[#708076] mt-0.5 font-mono tabular-nums">
            {assistantMessages.length} assistant finding(s) in current thread
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void exportThread('pdf')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export PDF
          </button>
          <button
            type="button"
            onClick={() => void exportThread('docx')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#1B4332] bg-white border border-[#1B4332]/30 hover:bg-[#F2F6F3] rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export DOCX
          </button>
        </div>
      </div>
      {error && <p className="text-xs text-[#A61C1C]">{error}</p>}

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-[#16241C]">Research templates</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          {templates.map((t) => (
            <div key={t.id} className="p-4 bg-white border border-[#DFE5E0] rounded-xl flex flex-col justify-between gap-3">
              <div>
                <p className="text-[11px] text-[#7F631E]">{t.category}</p>
                <h4 className="text-sm font-semibold text-[#16241C] mt-0.5">{t.title}</h4>
                <p className="text-xs text-[#4A5A50] mt-1 leading-relaxed">{t.promptBody}</p>
              </div>
              <button
                type="button"
                onClick={() => onUseTemplate(t.promptBody)}
                className="self-start px-3 py-1.5 text-xs font-medium text-[#1B4332] bg-[#F2F6F3] hover:bg-[#E5EEE8] rounded-md cursor-pointer"
              >
                Use in Chat
              </button>
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleAddTemplate} className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-3">
        <h3 className="text-sm font-semibold text-[#16241C]">Create custom template</h3>
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            required
            placeholder="Template name"
            value={tplTitle}
            onChange={(e) => setTplTitle(e.target.value)}
            className="sm:col-span-2 px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
          <input
            placeholder="Category"
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value)}
            className="px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
          />
        </div>
        <textarea
          required
          rows={3}
          placeholder="Instructions for reviewing selected sources..."
          value={tplBody}
          onChange={(e) => setTplBody(e.target.value)}
          className="w-full p-3 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
        />
        <button
          type="submit"
          className="px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-lg cursor-pointer"
        >
          Save Template
        </button>
      </form>
    </div>
  );
}

/* ---------------- Settings View (No API Key Inputs!) ---------------- */
export function SettingsView({
  user,
  capabilities,
  onUserUpdated,
}: {
  user: UserProfile;
  capabilities: SystemCapabilities;
  onUserUpdated: (user: UserProfile) => void;
}) {
  const [models, setModels] = useState<ModelOption[]>(capabilities.availableModels);
  const [selectedModel, setSelectedModel] = useState(user.selectedModel);
  const [language, setLanguage] = useState<LanguageMode>(user.preferredLanguage);
  const [useLocalOnly, setUseLocalOnly] = useState(user.useLocalSearchOnly);
  const [fullName, setFullName] = useState(user.fullName);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleDiscover = async () => {
    setDiscovering(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ models: ModelOption[]; error?: string }>('/api/gemini/models');
      setModels(res.models);
      if (res.error) setTestResult({ ok: false, message: res.error });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Discovery failed.' });
    } finally {
      setDiscovering(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/gemini/test', {
        method: 'POST',
        body: JSON.stringify({ model: selectedModel }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          preferredLanguage: language,
          selectedModel,
          useLocalSearchOnly: useLocalOnly,
        }),
      });
      onUserUpdated(res.user);
      setNotice('Preferences saved.');
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#16241C]">Settings</h2>
        <p className="mt-1 text-sm text-[#4A5A50]">
          Choose your Gemini model, response language, and search mode. Server credentials are managed outside this interface.
        </p>
      </div>

      {/* Model selection & connection testing */}
      <div className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#16241C]">AI Model Connection</h3>
            <p className="text-xs text-[#708076] mt-0.5">
              {capabilities.geminiConfigured
                ? 'Server Gemini connection is configured.'
                : 'Gemini is currently unavailable on the server. Local passage search remains active.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={discovering}
              onClick={() => void handleDiscover()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#CFD8D1] rounded-md hover:bg-[#F2F6F3] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {discovering ? 'Checking...' : 'Discover Models'}
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-md cursor-pointer"
            >
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {models.map((m) => (
            <label
              key={m.id}
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer ${
                selectedModel === m.id
                  ? 'border-[#1B4332] bg-[#F2F6F3]'
                  : 'border-[#DFE5E0] hover:bg-[#FBFBF9]'
              }`}
            >
              <input
                type="radio"
                name="model"
                value={m.id}
                checked={selectedModel === m.id}
                onChange={() => setSelectedModel(m.id)}
                className="accent-[#1B4332] mt-0.5"
              />
              <div>
                <p className="text-sm font-medium text-[#16241C]">
                  {m.label} <span className="font-mono text-xs text-[#708076]">· {m.id}</span>
                </p>
                <p className="text-xs text-[#4A5A50] mt-0.5">{m.description}</p>
              </div>
            </label>
          ))}
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
              testResult.ok
                ? 'bg-[#EAF1EC] border-[#C5D8CB] text-[#1B5E3A]'
                : 'bg-[#FDF2F2] border-[#F2C6C6] text-[#A61C1C]'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}
      </div>

      {/* Preferences */}
      <div className="p-5 bg-white border border-[#DFE5E0] rounded-xl space-y-4">
        <h3 className="text-sm font-semibold text-[#16241C]">Workspace Preferences</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#16241C] mb-1">Display Name</label>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg outline-none focus:border-[#1B4332]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#16241C] mb-1">Default Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguageMode)}
              className="w-full px-3 py-2 text-sm border border-[#CFD8D1] rounded-lg bg-white outline-none focus:border-[#1B4332]"
            >
              <option value="en">English</option>
              <option value="hi">Hindi (हिन्दी)</option>
              <option value="hinglish">Hinglish</option>
            </select>
          </div>
        </div>

        <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
          <input
            type="checkbox"
            checked={useLocalOnly}
            onChange={(e) => setUseLocalOnly(e.target.checked)}
            className="accent-[#1B4332] mt-0.5"
          />
          <div>
            <p className="text-sm font-medium text-[#16241C]">Use local passage search instead of Gemini</p>
            <p className="text-xs text-[#708076]">
              Returns exact keyword excerpts directly from your indexed case files without calling Gemini.
            </p>
          </div>
        </label>

        <div className="pt-2 flex items-center gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1B4332] hover:bg-[#143326] rounded-lg cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
          {notice && <span className="text-xs text-[#1B5E3A]">{notice}</span>}
        </div>
      </div>

      {/* Environment overview (no secrets!) */}
      <div className="p-5 bg-[#FBFBF9] border border-[#DFE5E0] rounded-xl text-xs text-[#4A5A50] space-y-1.5">
        <p className="font-semibold text-[#16241C]">Deployment Mode</p>
        <p>
          Backend: {capabilities.supabaseConfigured ? 'Supabase configured' : 'Local preview sandbox (see SETUP.sql and BEGINNER.md for Vercel + Supabase)'}.
        </p>
        <p>
          To configure credentials in production, use the platform Secrets panel or Vercel Environment Variables — never paste keys into chat.
        </p>
      </div>
    </div>
  );
}
