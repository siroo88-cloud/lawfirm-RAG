import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Edit2,
  FileStack,
  FileText,
  FolderKanban,
  Globe,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Send,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CaseRecord,
  ChatMessage,
  ChatThread,
  DocumentRecord,
  IngestJob,
  LanguageMode,
  ResearchMode,
  ResearchTemplate,
  SavedAnswer,
  SystemCapabilities,
  UserProfile,
  VerifiedCitation,
  WebSource,
} from './types';
import { apiFetch, setAuthToken } from './api';
import { AuthScreen } from './components/AuthScreen';
import { MarkdownBody } from './components/MarkdownBody';
import { SourceViewer } from './components/SourceViewer';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import {
  CasesView,
  ReportsView,
  SavedAnswersView,
  SettingsView,
  WebSourcesView,
} from './components/SecondaryViews';

type ActiveSection =
  | 'chat'
  | 'knowledge'
  | 'cases'
  | 'saved'
  | 'web'
  | 'reports'
  | 'settings';

const RESEARCH_MODES: Array<{ id: ResearchMode; label: string }> = [
  { id: 'chat', label: 'Research Q&A' },
  { id: 'agreement_review', label: 'Agreement Review' },
  { id: 'legal_risks', label: 'Legal Risks' },
  { id: 'student_explainer', label: 'Student Explainer' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'opposing_arguments', label: 'Opposing View' },
];

export default function App() {
  const [capabilities, setCapabilities] = useState<SystemCapabilities>({
    backendMode: 'local_sandbox',
    supabaseConfigured: false,
    geminiConfigured: false,
    defaultModel: 'gemini-helium',
    availableModels: [],
  });
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);

  const [cases, setCases] = useState<Array<CaseRecord & { documentCount?: number; readyCount?: number }>>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [webSources, setWebSources] = useState<WebSource[]>([]);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);

  const [historySearch, setHistorySearch] = useState('');
  const [composerText, setComposerText] = useState('');
  const [language, setLanguage] = useState<LanguageMode>('en');
  const [researchMode, setResearchMode] = useState<ResearchMode>('chat');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [showLocalOffer, setShowLocalOffer] = useState(false);

  const [viewerDocId, setViewerDocId] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<VerifiedCitation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    apiFetch<SystemCapabilities>('/api/capabilities')
      .then((cap) => setCapabilities(cap))
      .catch(() => {});
  }, []);

  const loadCases = useCallback(async (preferredCaseId?: string) => {
    const res = await apiFetch<{ cases: Array<CaseRecord & { documentCount?: number; readyCount?: number }> }>('/api/cases');
    setCases(res.cases);
    if (preferredCaseId && res.cases.some((c) => c.id === preferredCaseId)) {
      setActiveCaseId(preferredCaseId);
    } else if (res.cases.length > 0 && (!activeCaseId || !res.cases.some((c) => c.id === activeCaseId))) {
      setActiveCaseId(res.cases[0].id);
    } else if (res.cases.length === 0) {
      setActiveCaseId(null);
    }
  }, [activeCaseId]);

  const loadCaseData = useCallback(async (caseId: string, q?: string) => {
    const [docsRes, chatsRes, savedRes, webRes, tplRes] = await Promise.all([
      apiFetch<{ documents: DocumentRecord[]; jobs: IngestJob[] }>(`/api/cases/${caseId}/documents`),
      apiFetch<{ chats: ChatThread[] }>(`/api/cases/${caseId}/chats${q ? `?q=${encodeURIComponent(q)}` : ''}`),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/cases/${caseId}/saved-answers`),
      apiFetch<{ webSources: WebSource[] }>(`/api/cases/${caseId}/web-sources`),
      apiFetch<{ templates: ResearchTemplate[] }>('/api/templates'),
    ]);
    setDocuments(docsRes.documents);
    setJobs(docsRes.jobs);
    setChats(chatsRes.chats);
    setSavedAnswers(savedRes.savedAnswers);
    setWebSources(webRes.webSources);
    setTemplates(tplRes.templates);

    const readyIds = docsRes.documents.filter((d) => d.status === 'ready').map((d) => d.id);
    if (chatsRes.chats.length > 0) {
      const targetChat =
        chatsRes.chats.find((c) => c.id === activeChatId) || chatsRes.chats[0];
      setActiveChatId(targetChat.id);
      setSelectedDocIds(
        targetChat.selectedDocumentIds.length > 0
          ? targetChat.selectedDocumentIds.filter((id) => readyIds.includes(id))
          : readyIds
      );
      setResearchMode(targetChat.researchMode || 'chat');
    } else {
      setActiveChatId(null);
      setMessages([]);
      setSelectedDocIds(readyIds);
    }
  }, [activeChatId]);

  const loadMessages = useCallback(async (chatId: string) => {
    const res = await apiFetch<{
      chat: ChatThread;
      messages: ChatMessage[];
      suggestedQuestions: string[];
    }>(`/api/chats/${chatId}/messages`);
    setMessages(res.messages);
    setSuggestedQuestions(res.suggestedQuestions);
    setResearchMode(res.chat.researchMode || 'chat');
  }, []);

  useEffect(() => {
    if (user && activeCaseId) {
      void loadCaseData(activeCaseId, historySearch);
    }
  }, [user, activeCaseId]);

  useEffect(() => {
    if (user && activeChatId) {
      void loadMessages(activeChatId);
    }
  }, [user, activeChatId]);

  // Poll active background ingestion jobs until finished
  useEffect(() => {
    if (!user || !activeCaseId) return;
    const hasPending = documents.some((d) => d.status === 'queued' || d.status === 'processing');
    if (!hasPending) return;
    const timer = setInterval(() => {
      void apiFetch<{ documents: DocumentRecord[]; jobs: IngestJob[] }>(
        `/api/cases/${activeCaseId}/documents`
      ).then((res) => {
        setDocuments(res.documents);
        setJobs(res.jobs);
      });
    }, 1800);
    return () => clearInterval(timer);
  }, [user, activeCaseId, documents]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const handleAuthenticated = async (authUser: UserProfile, defaultCaseId?: string) => {
    setUser(authUser);
    setLanguage(authUser.preferredLanguage);
    await loadCases(defaultCaseId);
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear locally regardless
    }
    setAuthToken(null);
    setUser(null);
    setCases([]);
    setActiveCaseId(null);
    setActiveChatId(null);
    setMessages([]);
    setViewerOpen(false);
    setViewerDocId(null);
  };

  const handleNewChat = async () => {
    if (!activeCaseId) return;
    const readyIds = documents.filter((d) => d.status === 'ready').map((d) => d.id);
    const res = await apiFetch<{ chat: ChatThread }>(`/api/cases/${activeCaseId}/chats`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'New Research',
        selectedDocumentIds: readyIds,
        researchMode,
      }),
    });
    setChats((prev) => [res.chat, ...prev]);
    setActiveChatId(res.chat.id);
    setMessages([]);
    setSelectedDocIds(readyIds);
    setActiveSection('chat');
  };

  const handleToggleSelectedDoc = (docId: string) => {
    setSelectedDocIds((prev) => {
      const next = prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId];
      if (activeChatId) {
        void apiFetch(`/api/chats/${activeChatId}`, {
          method: 'PATCH',
          body: JSON.stringify({ selectedDocumentIds: next }),
        });
      }
      return next;
    });
  };

  const handleSendMessage = async (overrideText?: string, forceLocalSearch = false) => {
    const content = (overrideText ?? composerText).trim();
    if (!content || !activeCaseId || sending) return;
    setChatError(null);
    setShowLocalOffer(false);
    setSending(true);

    let targetChatId = activeChatId;
    try {
      if (!targetChatId) {
        const created = await apiFetch<{ chat: ChatThread }>(`/api/cases/${activeCaseId}/chats`, {
          method: 'POST',
          body: JSON.stringify({
            title: content.slice(0, 56),
            selectedDocumentIds: selectedDocIds,
            researchMode,
          }),
        });
        targetChatId = created.chat.id;
        setActiveChatId(targetChatId);
        setChats((prev) => [created.chat, ...prev]);
      }

      if (!overrideText) setComposerText('');
      const res = await apiFetch<{
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
      }>(`/api/chats/${targetChatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content,
          language,
          researchMode,
          selectedDocumentIds: selectedDocIds,
          forceLocalSearch,
        }),
      });
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      if (res.assistantMessage.suggestedQuestions.length > 0) {
        setSuggestedQuestions(res.assistantMessage.suggestedQuestions);
      }
      // Refresh thread title in sidebar
      void apiFetch<{ chats: ChatThread[] }>(`/api/cases/${activeCaseId}/chats`).then((c) =>
        setChats(c.chats)
      );
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Request failed.');
      setShowLocalOffer(true);
    } finally {
      setSending(false);
    }
  };

  const handleOpenCitation = (cit: VerifiedCitation) => {
    setActiveCitation(cit);
    setViewerDocId(cit.documentId);
    setViewerOpen(true);
  };

  const handlePreviewDocument = (docId: string) => {
    setActiveCitation(null);
    setViewerDocId(docId);
    setViewerOpen(true);
  };

  const handleCopy = async (msg: ChatMessage) => {
    await navigator.clipboard.writeText(msg.content);
    setCopiedId(msg.id);
    showToast('Answer copied');
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSaveAnswer = async (msg: ChatMessage) => {
    if (!activeCaseId) return;
    await apiFetch(`/api/cases/${activeCaseId}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        messageId: msg.id,
        title: msg.content.slice(0, 64).replace(/\n/g, ' '),
        content: msg.content,
        citations: msg.citations,
      }),
    });
    const refreshed = await apiFetch<{ savedAnswers: SavedAnswer[] }>(
      `/api/cases/${activeCaseId}/saved-answers`
    );
    setSavedAnswers(refreshed.savedAnswers);
    showToast('Saved to bookmarks');
  };

  const handleDeleteMessage = async (id: string) => {
    await apiFetch(`/api/messages/${id}`, { method: 'DELETE' });
    setMessages((prev) => prev.filter((m) => m.id !== id));
  };

  const handleSaveEditMessage = async (id: string) => {
    if (!editingMsgDraft.trim()) return;
    await apiFetch(`/api/messages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: editingMsgDraft.trim() }),
    });
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, content: editingMsgDraft.trim() } : m))
    );
    setEditingMsgId(null);
  };

  const handleDeleteChat = async (chatId: string) => {
    await apiFetch(`/api/chats/${chatId}`, { method: 'DELETE' });
    const next = chats.filter((c) => c.id !== chatId);
    setChats(next);
    if (activeChatId === chatId) {
      setActiveChatId(next[0]?.id ?? null);
      if (!next[0]) setMessages([]);
    }
  };

  const handleHistorySearch = (val: string) => {
    setHistorySearch(val);
    if (activeCaseId) {
      void apiFetch<{ chats: ChatThread[] }>(
        `/api/cases/${activeCaseId}/chats${val ? `?q=${encodeURIComponent(val)}` : ''}`
      ).then((r) => setChats(r.chats));
    }
  };

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u, defCase) => void handleAuthenticated(u, defCase)}
        supabaseConfigured={capabilities.supabaseConfigured}
        geminiConfigured={capabilities.geminiConfigured}
      />
    );
  }

  const activeCase = cases.find((c) => c.id === activeCaseId) ?? null;
  const readyDocs = documents.filter((d) => d.status === 'ready');

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#FBFBF9] text-[#16241C]">
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-black/30 z-30 lg:hidden"
        />
      )}

      {/* Collapsible Forest Green Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[264px] shrink-0 bg-[#143326] text-[#EAF1EC] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Brand */}
        <div className="px-4 py-4 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="w-4 h-4 text-[#DEC98C] shrink-0" />
            <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap truncate">
              Caseleaf AI
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse sidebar"
            className="p-1.5 rounded text-[#C7D8CD] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Case Switcher */}
        <div className="px-3 pt-3 pb-2">
          <label htmlFor="case-select" className="block text-[11px] text-[#AFC4B6] mb-1 px-1">
            Active Case
          </label>
          <select
            id="case-select"
            value={activeCaseId || ''}
            onChange={(e) => {
              setActiveCaseId(e.target.value);
              setActiveChatId(null);
            }}
            className="w-full px-2.5 py-2 text-xs bg-[#0E241B] text-white border border-white/15 rounded-lg outline-none focus:border-[#DEC98C]"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void handleNewChat()}
            className="mt-2.5 w-full py-2 px-3 bg-[#DEC98C] hover:bg-[#E8D7A4] text-[#0E241B] text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Research
          </button>
        </div>

        {/* Primary Workspace Navigation */}
        <nav className="px-2 py-2 space-y-0.5 text-[13px] border-b border-white/10">
          {(
            [
              { id: 'chat', label: 'Research Chat', icon: MessageSquare },
              { id: 'knowledge', label: `Knowledge Base (${documents.length})`, icon: FileStack },
              { id: 'cases', label: 'Cases', icon: FolderKanban },
              { id: 'saved', label: `Saved Answers (${savedAnswers.length})`, icon: Bookmark },
              { id: 'web', label: 'Website Sources', icon: Globe },
              { id: 'reports', label: 'Reports & Templates', icon: FileText },
              { id: 'settings', label: 'Settings', icon: Settings },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveSection(id);
                if (window.innerWidth < 1024) setSidebarOpen(false);
              }}
              className={`w-full px-2.5 py-2 rounded-md flex items-center gap-2.5 text-left transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === id
                  ? 'bg-white/14 text-white font-medium'
                  : 'text-[#C7D8CD] hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0 text-[#DEC98C]" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </nav>

        {/* Searchable History */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#9CB3A4] absolute left-2.5 top-2" />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => handleHistorySearch(e.target.value)}
              placeholder="Search history..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0E241B] text-white placeholder-[#8EA697] border border-white/10 rounded-md outline-none focus:border-[#DEC98C]"
            />
          </div>
          <div className="space-y-0.5">
            {chats.map((ch) => (
              <div
                key={ch.id}
                className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-md text-xs ${
                  activeChatId === ch.id && activeSection === 'chat'
                    ? 'bg-white/12 text-white'
                    : 'text-[#C7D8CD] hover:bg-white/8'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveChatId(ch.id);
                    setActiveSection('chat');
                  }}
                  className="truncate text-left flex-1 cursor-pointer"
                >
                  {ch.title}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteChat(ch.id)}
                  aria-label="Delete chat"
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#AFC4B6] hover:text-white cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Account footer */}
        <div className="px-3 py-3 border-t border-white/10 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white truncate">{user.fullName}</p>
            <p className="text-[11px] text-[#AFC4B6] truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            title="Sign out"
            className="p-1.5 rounded text-[#C7D8CD] hover:bg-white/10 hover:text-white shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top bar — clean single-row breadcrumb contract */}
        <header className="h-14 px-4 lg:px-6 bg-white border-b border-[#DFE5E0] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
                className="p-1.5 rounded-md text-[#4A5A50] hover:bg-[#F2F6F3] hover:text-[#16241C] cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0 flex items-center gap-2 text-sm">
              <span className="font-medium text-[#16241C] truncate max-w-[260px] sm:max-w-md">
                {activeCase ? activeCase.title : 'Caseleaf AI'}
              </span>
              <span aria-hidden="true" className="text-[#BCC8BF] hidden sm:inline">/</span>
              <span className="text-[#4A5A50] hidden sm:inline whitespace-nowrap">
                {activeSection === 'chat' && 'Research Chat'}
                {activeSection === 'knowledge' && 'Knowledge Base'}
                {activeSection === 'cases' && 'Cases'}
                {activeSection === 'saved' && 'Saved Answers'}
                {activeSection === 'web' && 'Website Sources'}
                {activeSection === 'reports' && 'Reports & Templates'}
                {activeSection === 'settings' && 'Settings'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-[#708076] font-mono tabular-nums whitespace-nowrap">
              {selectedDocIds.length}/{readyDocs.length} sources selected
            </span>
            <button
              type="button"
              onClick={() => setViewerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1B4332] bg-[#F2F6F3] hover:bg-[#E5EEE8] border border-[#D4DFD7] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PanelRightOpen className="w-3.5 h-3.5" />
              {viewerOpen ? 'Hide Source' : 'Source Viewer'}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {activeSection === 'chat' && (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Selected sources & mode bar */}
                <div className="px-4 lg:px-6 py-2.5 bg-white border-b border-[#DFE5E0] flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1 p-0.5 bg-[#F2F6F3] rounded-md border border-[#DFE5E0] overflow-x-auto max-w-full">
                    {RESEARCH_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setResearchMode(m.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 cursor-pointer ${
                          researchMode === m.id
                            ? 'bg-white text-[#16241C] shadow-xs'
                            : 'text-[#4A5A50] hover:text-[#16241C]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#4A5A50]">
                    <span className="whitespace-nowrap">
                      {capabilities.geminiConfigured && !user.useLocalSearchOnly
                        ? `Model: ${user.selectedModel}`
                        : 'Local Passage Search'}
                    </span>
                  </div>
                </div>

                {/* Chat messages */}
                <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-6">
                  <div className="max-w-3xl mx-auto space-y-6">
                    {messages.length === 0 && (
                      <div className="py-6 space-y-6">
                        <div className="space-y-2">
                          <h1 className="font-display text-3xl font-semibold text-[#16241C] tracking-tight text-balance">
                            Ask a question across your selected case records.
                          </h1>
                          <p className="text-sm text-[#4A5A50] max-w-[62ch] leading-relaxed">
                            Answers distinguish obligations, provisos, allegations, proposals, and missing terms — and verify every quote against its original page before display.
                          </p>
                        </div>

                        {!capabilities.geminiConfigured && (
                          <div className="p-3.5 rounded-lg bg-[#FFF9ED] border border-[#EBD6A7] text-xs text-[#7A4F01] flex items-start gap-2.5">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>
                              Gemini AI is not yet configured on this server. You can still test uploads, citations, and exact keyword passages using local search right now.
                            </span>
                          </div>
                        )}

                        <div className="grid sm:grid-cols-2 gap-3">
                          {suggestedQuestions.map((q, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => void handleSendMessage(q)}
                              className="p-3.5 text-left bg-white border border-[#DFE5E0] hover:border-[#1B4332] rounded-xl text-[13px] leading-snug text-[#1D2D24] transition-colors cursor-pointer"
                            >
                              {q}
                            </button>
                          ))}
                        </div>

                        {readyDocs.length > 0 && (
                          <div className="pt-2 border-t border-[#DFE5E0]">
                            <p className="text-xs font-medium text-[#4A5A50] mb-2">
                              Sources included in this query ({selectedDocIds.length})
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {readyDocs.map((d) => {
                                const active = selectedDocIds.includes(d.id);
                                return (
                                  <button
                                    key={d.id}
                                    type="button"
                                    onClick={() => handleToggleSelectedDoc(d.id)}
                                    className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap max-w-[260px] truncate cursor-pointer ${
                                      active
                                        ? 'bg-[#EAF1EC] border-[#1B4332]/40 text-[#1B4332]'
                                        : 'bg-white border-[#DFE5E0] text-[#708076]'
                                    }`}
                                  >
                                    {active ? '✓ ' : ''}
                                    {d.title}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={msg.role === 'user' ? 'flex justify-end' : 'space-y-3'}
                      >
                        {msg.role === 'user' ? (
                          <div className="max-w-[82%] bg-[#1B4332] text-white px-4 py-3 rounded-2xl rounded-br-sm text-[14px] leading-relaxed">
                            {editingMsgId === msg.id ? (
                              <div className="space-y-2">
                                <textarea
                                  value={editingMsgDraft}
                                  onChange={(e) => setEditingMsgDraft(e.target.value)}
                                  rows={3}
                                  className="w-full p-2 text-xs text-[#16241C] bg-white rounded"
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMsgId(null)}
                                    className="text-xs text-white/80 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEditMessage(msg.id)}
                                    className="text-xs font-semibold text-[#DEC98C] cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <p className="whitespace-pre-wrap">{msg.content}</p>
                                <div className="mt-1.5 flex items-center justify-end gap-2 text-white/70">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsgId(msg.id);
                                      setEditingMsgDraft(msg.content);
                                    }}
                                    title="Edit"
                                    className="hover:text-white cursor-pointer"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSendMessage(msg.content)}
                                    title="Retry"
                                    className="hover:text-white cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteMessage(msg.id)}
                                    title="Delete"
                                    className="hover:text-white cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        ) : (
                          <article className="bg-white border border-[#DFE5E0] rounded-xl p-5 space-y-4">
                            <div className="flex items-center justify-between gap-2 text-xs text-[#708076] border-b border-[#EDF1EE] pb-2.5">
                              <span className="inline-flex items-center gap-1.5 font-medium text-[#16241C]">
                                <BookOpen className="w-3.5 h-3.5 text-[#1B4332]" />
                                Caseleaf AI
                                <span className="font-normal text-[#708076]">
                                  · {msg.generationMode === 'local_search' ? 'Local Passage Search' : msg.modelUsed || 'Gemini'}
                                </span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(msg)}
                                  title="Copy answer"
                                  className="p-1 rounded hover:bg-[#F2F6F3] text-[#4A5A50] cursor-pointer"
                                >
                                  {copiedId === msg.id ? (
                                    <Check className="w-3.5 h-3.5 text-[#1B5E3A]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveAnswer(msg)}
                                  title="Save answer"
                                  className="p-1 rounded hover:bg-[#F2F6F3] text-[#4A5A50] cursor-pointer"
                                >
                                  <Bookmark className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMessage(msg.id)}
                                  title="Delete message"
                                  className="p-1 rounded hover:bg-[#FDF2F2] text-[#4A5A50] hover:text-[#A61C1C] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <MarkdownBody
                              content={msg.content}
                              citations={msg.citations}
                              onOpenCitation={handleOpenCitation}
                            />

                            {/* Clickable verified citations list */}
                            {msg.citations.length > 0 && (
                              <div className="pt-3 border-t border-[#EDF1EE] space-y-2">
                                <p className="text-[11px] font-medium text-[#4A5A50]">
                                  Verified Sources ({msg.citations.length})
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {msg.citations.map((cit) => (
                                    <button
                                      key={cit.id}
                                      type="button"
                                      onClick={() => handleOpenCitation(cit)}
                                      className="px-2.5 py-1.5 text-left text-xs bg-[#FBFBF9] hover:bg-[#F8F3E4] border border-[#DFE5E0] hover:border-[#DEC98C] rounded-md transition-colors cursor-pointer"
                                    >
                                      <span className="font-mono font-semibold text-[#7F631E]">
                                        {cit.label}
                                      </span>{' '}
                                      <span className="text-[#16241C]">{cit.documentTitle}</span>{' '}
                                      <span className="font-mono text-[11px] text-[#708076] tabular-nums">
                                        · p.{cit.pageNumber}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Contrary evidence */}
                            {msg.contraryPoints.length > 0 && (
                              <div className="p-3 rounded-lg bg-[#FFF9ED] border border-[#EBD6A7] space-y-1">
                                <p className="text-xs font-semibold text-[#7A4F01]">
                                  Contrary Evidence & Discrepancies
                                </p>
                                <ul className="list-disc pl-4 text-xs text-[#6B4603] space-y-0.5">
                                  {msg.contraryPoints.map((pt, idx) => (
                                    <li key={idx}>{pt}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {/* Gaps / uncertainties */}
                            {msg.gaps.length > 0 && (
                              <div className="p-3 rounded-lg bg-[#F2F6F3] border border-[#D4DFD7] space-y-1">
                                <p className="text-xs font-semibold text-[#1B4332]">
                                  Gaps & Uncertainties
                                </p>
                                <ul className="list-disc pl-4 text-xs text-[#3D5245] space-y-0.5">
                                  {msg.gaps.map((g, idx) => (
                                    <li key={idx}>{g}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </article>
                        )}
                      </div>
                    ))}

                    {sending && (
                      <div className="p-4 bg-white border border-[#DFE5E0] rounded-xl text-xs text-[#4A5A50]">
                        Searching selected sources and verifying citations...
                      </div>
                    )}

                    {chatError && (
                      <div className="p-3.5 bg-[#FDF2F2] border border-[#F2C6C6] rounded-xl text-xs text-[#A61C1C] flex flex-wrap items-center justify-between gap-3">
                        <span>{chatError}</span>
                        {showLocalOffer && (
                          <button
                            type="button"
                            onClick={() => void handleSendMessage(composerText || messages[messages.length - 1]?.content, true)}
                            className="px-3 py-1.5 bg-white text-[#1B4332] border border-[#1B4332]/30 rounded-md font-medium cursor-pointer whitespace-nowrap"
                          >
                            Use Local Search Instead
                          </button>
                        )}
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>
                </div>

                {/* Bottom Composer */}
                <div className="px-4 lg:px-8 py-3 bg-white border-t border-[#DFE5E0] shrink-0">
                  <div className="max-w-3xl mx-auto">
                    <div className="flex flex-col gap-2 p-2.5 bg-[#FBFBF9] border border-[#CFD8D1] focus-within:border-[#1B4332] rounded-xl">
                      <textarea
                        rows={2}
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSendMessage();
                          }
                        }}
                        placeholder="Ask about clauses, contradictions, dates, or Indian statutory provisions..."
                        className="w-full px-2 py-1 text-sm bg-transparent outline-none resize-none text-[#16241C] placeholder-[#708076]"
                      />
                      <div className="flex items-center justify-between gap-2 px-1">
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="Response language"
                            value={language}
                            onChange={(e) => setLanguage(e.target.value as LanguageMode)}
                            className="px-2 py-1 text-xs bg-white border border-[#DFE5E0] rounded-md text-[#16241C] outline-none"
                          >
                            <option value="en">English</option>
                            <option value="hi">Hindi</option>
                            <option value="hinglish">Hinglish</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setActiveSection('knowledge')}
                            className="text-xs text-[#4A5A50] hover:text-[#1B4332] underline-offset-2 hover:underline whitespace-nowrap cursor-pointer"
                          >
                            {selectedDocIds.length} source(s)
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={sending || !composerText.trim()}
                          onClick={() => void handleSendMessage()}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#1B4332] hover:bg-[#143326] disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Ask
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSection === 'knowledge' && activeCaseId && (
              <div className="flex-1 overflow-y-auto">
                <KnowledgeBaseView
                  caseId={activeCaseId}
                  documents={documents}
                  jobs={jobs}
                  selectedDocIds={selectedDocIds}
                  onToggleSelected={handleToggleSelectedDoc}
                  onPreviewDocument={handlePreviewDocument}
                  onRefresh={() => loadCaseData(activeCaseId)}
                />
              </div>
            )}

            {activeSection === 'cases' && (
              <div className="flex-1 overflow-y-auto">
                <CasesView
                  cases={cases}
                  activeCaseId={activeCaseId}
                  onSelectCase={(id) => {
                    setActiveCaseId(id);
                    setActiveSection('chat');
                  }}
                  onRefresh={() => loadCases()}
                />
              </div>
            )}

            {activeSection === 'saved' && activeCaseId && (
              <div className="flex-1 overflow-y-auto">
                <SavedAnswersView
                  caseId={activeCaseId}
                  caseTitle={activeCase?.title || 'Case'}
                  items={savedAnswers}
                  onRefresh={() => loadCaseData(activeCaseId)}
                />
              </div>
            )}

            {activeSection === 'web' && activeCaseId && (
              <div className="flex-1 overflow-y-auto">
                <WebSourcesView
                  caseId={activeCaseId}
                  sources={webSources}
                  onRefresh={() => loadCaseData(activeCaseId)}
                />
              </div>
            )}

            {activeSection === 'reports' && activeCaseId && (
              <div className="flex-1 overflow-y-auto">
                <ReportsView
                  caseId={activeCaseId}
                  caseTitle={activeCase?.title || 'Case'}
                  messages={messages}
                  templates={templates}
                  onUseTemplate={(body) => {
                    setComposerText(body);
                    setResearchMode('template');
                    setActiveSection('chat');
                  }}
                  onRefreshTemplates={() => loadCaseData(activeCaseId)}
                />
              </div>
            )}

            {activeSection === 'settings' && (
              <div className="flex-1 overflow-y-auto">
                <SettingsView
                  user={user}
                  capabilities={capabilities}
                  onUserUpdated={(updated) => {
                    setUser(updated);
                    setLanguage(updated.preferredLanguage);
                  }}
                />
              </div>
            )}
          </main>

          {/* Right-hand Source Viewer */}
          {viewerOpen && (
            <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] xl:static xl:w-[400px] shrink-0 shadow-xl xl:shadow-none">
              <SourceViewer
                documentId={viewerDocId}
                activeCitation={activeCitation}
                onClose={() => setViewerOpen(false)}
                onDocumentUpdated={() => {
                  if (activeCaseId) void loadCaseData(activeCaseId);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Quiet feedback toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-3.5 py-2 bg-[#143326] text-white text-xs rounded-lg shadow-md flex items-center gap-2">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
