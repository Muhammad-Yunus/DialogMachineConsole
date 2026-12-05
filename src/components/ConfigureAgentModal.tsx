import { useState, useRef, useEffect } from 'react';
import {
  X,
  ChevronDown,
  ChevronUp,
  Search,
  Play,
  Square,
  Check,
  Trash2,
  Plus,
  Eye,
  EyeOff,
  Copy,
  RefreshCw,
  ExternalLink,
  HelpCircle,
  Languages,
  Loader2,
  ShieldCheck,
  Wrench,
  AudioLines,
} from 'lucide-react';
import type {
  Agent,
  ClonedVoice,
  CustomLlmProvider,
  KnowledgeBase,
  McpServerConfigClient,
  OfficialServicesConfig,
  VoiceOption,
} from '../types.ts';
import { apiRequest, playWavBase64, stopPlayingAudio } from '../lib/api.ts';

interface ConfigureAgentModalProps {
  agent: Agent;
  builtinVoices: VoiceOption[];
  clonedVoices: ClonedVoice[];
  customLlmProviders: CustomLlmProvider[];
  knowledgeBases: KnowledgeBase[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLlmProvidersChanged: () => Promise<void>;
  onOpenVoiceClone: () => void;
}

type ConfigTab = 'role' | 'model' | 'speakers' | 'extensions';

const LANGUAGE_OPTIONS = ['Indonesian', 'English'] as const;

const BUILTIN_LLM_OPTIONS = [
  {
    id: 'gemini-4-hydrogen',
    label: 'DialogMachine Lite (Gemini 4 Hydrogen — Fast)',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (Ultra Low Latency)',
  },
];

function normalizeLanguage(lang: string): 'Indonesian' | 'English' {
  if (lang === 'English' || lang.toLowerCase().includes('english')) return 'English';
  return 'Indonesian';
}

function normalizeVoiceId(id: string): string {
  switch (id) {
    case 'Charon':
      return 'id-male';
    case 'Kore':
      return 'id-female';
    case 'Fenrir':
    case 'Puck':
      return 'en-male';
    case 'Zephyr':
      return 'en-female';
    default:
      return id;
  }
}

export function ConfigureAgentModal({
  agent,
  builtinVoices,
  clonedVoices,
  customLlmProviders,
  knowledgeBases,
  onClose,
  onSaved,
  onLlmProvidersChanged,
  onOpenVoiceClone,
}: ConfigureAgentModalProps) {
  const [activeTab, setActiveTab] = useState<ConfigTab>('role');

  // Role tab state
  const initialLang = normalizeLanguage(agent.language);
  const [language, setLanguage] = useState<'Indonesian' | 'English'>(initialLang);
  const [voiceId, setVoiceId] = useState(normalizeVoiceId(agent.voiceId));
  const [voiceName, setVoiceName] = useState(agent.voiceName);
  const [roleIntro, setRoleIntro] = useState(agent.roleIntro);
  const [customizeRole, setCustomizeRole] = useState(agent.customizeRole);
  const [recognitionSpeed, setRecognitionSpeed] = useState(agent.recognitionSpeed);
  const [replySpeed, setReplySpeed] = useState(agent.replySpeed);
  const [replyPitch, setReplyPitch] = useState(agent.replyPitch);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(true);

  // Voice dropdown state
  const [voiceDropdownOpen, setVoiceDropdownOpen] = useState(false);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const voiceDropRef = useRef<HTMLDivElement>(null);

  // Model & memory tab state
  const [llmModel, setLlmModel] = useState(agent.llmModel);
  const [llmDropdownOpen, setLlmDropdownOpen] = useState(false);
  const llmDropRef = useRef<HTMLDivElement>(null);

  // Add custom 3rd-party OpenAI-compatible LLM form state
  const [addLlmOpen, setAddLlmOpen] = useState(false);
  const [newLlmName, setNewLlmName] = useState('');
  const [newLlmBaseUrl, setNewLlmBaseUrl] = useState('https://api.openai.com/v1');
  const [newLlmModelId, setNewLlmModelId] = useState('');
  const [newLlmApiKey, setNewLlmApiKey] = useState('');
  const [showNewLlmKey, setShowNewLlmKey] = useState(false);
  const [newLlmExtraHeaders, setNewLlmExtraHeaders] = useState('');
  const [newLlmTemp, setNewLlmTemp] = useState(0.7);
  const [testingNewLlm, setTestingNewLlm] = useState(false);
  const [savingNewLlm, setSavingNewLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<string | null>(null);

  const [minorMode, setMinorMode] = useState(agent.minorMode);
  const [memoryEnabled, setMemoryEnabled] = useState(agent.memoryEnabled);
  const [memoriesOpen, setMemoriesOpen] = useState(true);
  const [memories, setMemories] = useState(agent.memories);
  const [newMemoryKey, setNewMemoryKey] = useState('');
  const [newMemoryContent, setNewMemoryContent] = useState('');
  const [addingMemory, setAddingMemory] = useState(false);

  // Speaker recognition tab state (linked to clonedVoices)
  const [speakers, setSpeakers] = useState(agent.speakers);
  const [addSpeakerOpen, setAddSpeakerOpen] = useState(false);
  const [selectedClonedVoiceId, setSelectedClonedVoiceId] = useState(clonedVoices[0]?.id || '');
  const [speakerDesc, setSpeakerDesc] = useState('');

  // Extensions & MCP tab state
  const [officialServices, setOfficialServices] = useState<OfficialServicesConfig>(
    agent.officialServices || {
      weather: true,
      music: true,
      knowledgeBase: true,
      webSearch: false,
      iotControl: true,
    }
  );
  const [knowledgeBaseId, setKnowledgeBaseId] = useState<string>(agent.knowledgeBaseId || '');
  const [mcpOpen, setMcpOpen] = useState(true);
  const [mcpToken, setMcpToken] = useState(agent.mcpToken);
  const [mcpStatus, setMcpStatus] = useState(agent.mcpStatus || 'Not Connected');
  const [mcpExternalUrl, setMcpExternalUrl] = useState(agent.mcpExternalUrl || '');
  const [mcpTransport, setMcpTransport] = useState<McpServerConfigClient['transport']>(
    agent.mcpConfig?.transport || 'streamable-http'
  );
  const [mcpAuthType, setMcpAuthType] = useState<McpServerConfigClient['authType']>(
    agent.mcpConfig?.authType || 'none'
  );
  const [mcpApiKeyHeader, setMcpApiKeyHeader] = useState(
    agent.mcpConfig?.apiKeyHeader || 'X-API-Key'
  );
  const [mcpUsername, setMcpUsername] = useState(agent.mcpConfig?.username || '');
  const [mcpAuthSecret, setMcpAuthSecret] = useState('');
  const [mcpHasSavedSecret, setMcpHasSavedSecret] = useState(
    Boolean(agent.mcpConfig?.hasAuthSecret)
  );
  const [mcpSavedSecretHint, setMcpSavedSecretHint] = useState<string | null>(
    agent.mcpConfig?.authSecretHint || null
  );
  const [showMcpAuthSecret, setShowMcpAuthSecret] = useState(false);
  const [mcpCustomHeadersText, setMcpCustomHeadersText] = useState(
    agent.mcpConfig?.customHeaders && Object.keys(agent.mcpConfig.customHeaders).length > 0
      ? JSON.stringify(agent.mcpConfig.customHeaders)
      : ''
  );
  const [mcpTimeoutMs, setMcpTimeoutMs] = useState(agent.mcpConfig?.timeoutMs || 8000);
  const [discoveredMcpTools, setDiscoveredMcpTools] = useState<
    Array<{ name: string; description?: string }>
  >([]);

  const [showMcpToken, setShowMcpToken] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [copiedMcpJson, setCopiedMcpJson] = useState(false);
  const [testingMcp, setTestingMcp] = useState(false);
  const [showMcpDocs, setShowMcpDocs] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (voiceDropRef.current && !voiceDropRef.current.contains(e.target as Node)) {
        setVoiceDropdownOpen(false);
      }
      if (llmDropRef.current && !llmDropRef.current.contains(e.target as Node)) {
        setLlmDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      stopPlayingAudio();
    };
  }, []);

  // Build strict language-filtered voices (Indonesian ONLY shows Indonesian Male/Female + Indonesian clones; English ONLY shows English Male/Female + English clones)
  const voicesForLanguage = [
    ...builtinVoices
      .filter((v) => v.language === language)
      .map((v) => ({ id: v.id, label: v.label, isCloned: false })),
    ...clonedVoices
      .filter((c) => normalizeLanguage(c.language) === language)
      .map((c) => ({
        id: c.id,
        label: `Cloned · ${c.name} (${c.gender})`,
        isCloned: true,
      })),
  ];

  const filteredVoices = voicesForLanguage.filter((v) =>
    v.label.toLowerCase().includes(voiceSearch.trim().toLowerCase())
  );

  const handleLanguageChange = (nextLang: 'Indonesian' | 'English') => {
    setLanguage(nextLang);
    const nextBuiltin = builtinVoices.filter((v) => v.language === nextLang);
    const nextCloned = clonedVoices.filter((c) => normalizeLanguage(c.language) === nextLang);
    const nextPool = [
      ...nextBuiltin.map((v) => ({ id: v.id, label: v.label })),
      ...nextCloned.map((c) => ({ id: c.id, label: `Cloned · ${c.name} (${c.gender})` })),
    ];
    const stillValid = nextPool.find((v) => v.id === voiceId);
    if (!stillValid && nextPool.length > 0) {
      setVoiceId(nextPool[0].id);
      setVoiceName(nextPool[0].label);
    }
  };

  const approxTokens = Math.ceil(roleIntro.length / 3.8);

  const handlePreviewVoice = async (targetVoiceId: string) => {
    if (previewingVoiceId === targetVoiceId) {
      stopPlayingAudio();
      setPreviewingVoiceId(null);
      return;
    }
    setPreviewingVoiceId(targetVoiceId);
    setError(null);
    try {
      const sampleText =
        language === 'Indonesian'
          ? 'Halo, saya DialogMachine. Siap membantu perangkat embedded dan kontrol IoT Anda.'
          : 'Hello, I am DialogMachine, your embedded edge AI voice assistant.';

      const res = await apiRequest<{ wavBase64: string; mimeType: string }>('/api/voices/preview', {
        method: 'POST',
        body: JSON.stringify({
          voiceId: targetVoiceId,
          text: sampleText,
          replySpeed,
          replyPitch,
        }),
      });
      await playWavBase64(res.wavBase64, res.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice preview failed.');
    } finally {
      setPreviewingVoiceId(null);
    }
  };

  const handleTestNewLlm = async () => {
    setError(null);
    setLlmTestResult(null);
    setTestingNewLlm(true);
    try {
      const res = await apiRequest<{ ok: boolean; latencyMs: number; replyPreview: string }>(
        '/api/llm-providers/test',
        {
          method: 'POST',
          body: JSON.stringify({
            baseUrl: newLlmBaseUrl.trim(),
            modelId: newLlmModelId.trim(),
            apiKey: newLlmApiKey.trim(),
            extraHeadersJson: newLlmExtraHeaders.trim() || undefined,
          }),
        }
      );
      setLlmTestResult(`Connected (${res.latencyMs}ms): "${res.replyPreview}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingNewLlm(false);
    }
  };

  const handleSaveNewLlm = async () => {
    setError(null);
    setSavingNewLlm(true);
    try {
      const res = await apiRequest<{ provider: CustomLlmProvider }>('/api/llm-providers', {
        method: 'POST',
        body: JSON.stringify({
          name: newLlmName.trim(),
          baseUrl: newLlmBaseUrl.trim(),
          modelId: newLlmModelId.trim(),
          apiKey: newLlmApiKey.trim(),
          extraHeadersJson: newLlmExtraHeaders.trim() || undefined,
          temperature: Math.round(newLlmTemp * 100),
        }),
      });
      await onLlmProvidersChanged();
      setLlmModel(`custom:${res.provider.id}`);
      setAddLlmOpen(false);
      setNewLlmName('');
      setNewLlmModelId('');
      setNewLlmApiKey('');
      setNewLlmExtraHeaders('');
      setLlmTestResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save custom language model.');
    } finally {
      setSavingNewLlm(false);
    }
  };

  const handleDeleteCustomLlm = async (providerId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/llm-providers/${providerId}`, { method: 'DELETE' });
      if (llmModel === `custom:${providerId}`) {
        setLlmModel('gemini-4-hydrogen');
      }
      await onLlmProvidersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove language model.');
    }
  };

  const handleAddMemory = async () => {
    if (!newMemoryContent.trim()) return;
    try {
      const res = await apiRequest<{ memory: Agent['memories'][number] }>(
        `/api/agents/${agent.id}/memories`,
        {
          method: 'POST',
          body: JSON.stringify({
            memoryKey: newMemoryKey.trim() || 'context_note',
            content: newMemoryContent.trim(),
          }),
        }
      );
      setMemories((prev) => [res.memory, ...prev]);
      setNewMemoryKey('');
      setNewMemoryContent('');
      setAddingMemory(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add memory.');
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    try {
      await apiRequest(`/api/agents/${agent.id}/memories/${memoryId}`, {
        method: 'DELETE',
      });
      setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  };

  const handleAddSpeaker = async () => {
    if (!selectedClonedVoiceId) {
      setError('Select a cloned voice profile from Voice Clone first.');
      return;
    }
    setError(null);
    try {
      const selectedVoice = clonedVoices.find((v) => v.id === selectedClonedVoiceId);
      const res = await apiRequest<{ speaker: Agent['speakers'][number] }>(
        `/api/agents/${agent.id}/speakers`,
        {
          method: 'POST',
          body: JSON.stringify({
            clonedVoiceId: selectedClonedVoiceId,
            name: selectedVoice?.name,
            description: speakerDesc.trim(),
          }),
        }
      );
      setSpeakers((prev) => [res.speaker, ...prev]);
      setSpeakerDesc('');
      setAddSpeakerOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add speaker.');
    }
  };

  const handleDeleteSpeaker = async (speakerId: string) => {
    try {
      await apiRequest(`/api/agents/${agent.id}/speakers/${speakerId}`, {
        method: 'DELETE',
      });
      setSpeakers((prev) => prev.filter((s) => s.id !== speakerId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove speaker.');
    }
  };

  const mcpEndpointFull = `${window.location.origin}/api/mcp?token=${mcpToken}`;
  const mcpEndpointMasked = `${window.location.origin}/api/mcp?token=${'*'.repeat(12)}`;
  const mcpServersJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        dialogmachine: {
          url: `${window.location.origin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${mcpToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const parseMcpHeadersInput = (): Record<string, string> => {
    if (!mcpCustomHeadersText.trim()) return {};
    const parsed = JSON.parse(mcpCustomHeadersText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('MCP custom headers must be a valid JSON object.');
    }
    return parsed as Record<string, string>;
  };

  const handleTestMcp = async () => {
    setTestingMcp(true);
    setError(null);
    try {
      const customHeaders = parseMcpHeadersInput();
      const res = await apiRequest<{
        status: string;
        tools?: Array<{ name: string; description?: string }>;
      }>(`/api/agents/${agent.id}/mcp/test`, {
        method: 'POST',
        body: JSON.stringify({
          mcpExternalUrl: mcpExternalUrl.trim(),
          mcpConfig: {
            transport: mcpTransport,
            authType: mcpAuthType,
            apiKeyHeader: mcpApiKeyHeader.trim() || 'X-API-Key',
            username: mcpUsername.trim(),
            ...(mcpAuthSecret.trim() ? { authSecret: mcpAuthSecret.trim() } : {}),
            customHeaders,
            timeoutMs: mcpTimeoutMs,
          },
        }),
      });
      setMcpStatus(res.status);
      setDiscoveredMcpTools(res.tools || []);
    } catch (err) {
      setMcpStatus('Not Connected');
      setDiscoveredMcpTools([]);
      setError(err instanceof Error ? err.message : 'MCP endpoint check failed.');
    } finally {
      setTestingMcp(false);
    }
  };

  const handleRegenerateMcp = async () => {
    try {
      const res = await apiRequest<{ mcpToken: string }>(`/api/agents/${agent.id}/mcp/regenerate`, {
        method: 'POST',
      });
      setMcpToken(res.mcpToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate token.');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const customHeaders = parseMcpHeadersInput();
      await apiRequest(`/api/agents/${agent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          language,
          voiceId,
          voiceName,
          roleIntro,
          customizeRole,
          recognitionSpeed,
          replySpeed,
          replyPitch,
          llmModel,
          minorMode,
          memoryEnabled,
          officialServices,
          knowledgeBaseId: knowledgeBaseId || null,
          mcpExternalUrl: mcpExternalUrl.trim() || null,
          mcpConfig: {
            transport: mcpTransport,
            authType: mcpAuthType,
            apiKeyHeader: mcpApiKeyHeader.trim() || 'X-API-Key',
            username: mcpUsername.trim(),
            ...(mcpAuthSecret.trim() ? { authSecret: mcpAuthSecret.trim() } : {}),
            clearAuthSecret: mcpAuthType === 'none',
            customHeaders,
            timeoutMs: mcpTimeoutMs,
          },
        }),
      });
      if (mcpAuthSecret.trim()) {
        setMcpHasSavedSecret(true);
        setMcpSavedSecretHint('••••' + mcpAuthSecret.trim().slice(-4));
        setMcpAuthSecret('');
      } else if (mcpAuthType === 'none') {
        setMcpHasSavedSecret(false);
        setMcpSavedSecretHint(null);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const resolveCurrentLlmLabel = () => {
    if (llmModel.startsWith('custom:')) {
      const id = llmModel.slice(7);
      const match = customLlmProviders.find((p) => p.id === id);
      if (match) return `${match.name} (${match.modelId})`;
    }
    return BUILTIN_LLM_OPTIONS.find((m) => m.id === llmModel)?.label || llmModel;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[760px] max-h-[90vh] flex flex-col shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937]">
          <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
            {agent.name} · Configure
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="px-6 py-4 overflow-y-auto flex-1 space-y-4">
          {/* Segmented Tabs matching Screenshot 2 */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F3F4F6] dark:bg-[#1F2937]">
            {(
              [
                { id: 'role', label: 'Role' },
                { id: 'model', label: 'Model & memory' },
                { id: 'speakers', label: 'Speaker Recognition' },
                { id: 'extensions', label: 'Extensions' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-[13px] whitespace-nowrap transition-colors ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-[#111827] text-[#111827] dark:text-white font-medium shadow-xs'
                    : 'text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#7F1D1D]/20 px-3.5 py-2 text-[12.5px] text-[#DC2626] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {/* TAB 1: ROLE (Indonesian & English only, language-filtered voices) */}
          {activeTab === 'role' && (
            <div className="space-y-3.5">
              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 space-y-4">
                <p className="text-[13.5px] font-semibold text-[#111827] dark:text-white">
                  Voice Role
                </p>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  {/* Language Select (Strictly Indonesian & English) */}
                  <div className="relative sm:w-44">
                    <Languages className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={language}
                      onChange={(e) =>
                        handleLanguageChange(e.target.value as 'Indonesian' | 'English')
                      }
                      className="w-full h-10 pl-9 pr-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white appearance-none focus:outline-none focus:border-[#1677FF]"
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-[#6B7280] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  {/* Custom Searchable Voice Select filtered strictly by selected language */}
                  <div className="relative flex-1" ref={voiceDropRef}>
                    <button
                      type="button"
                      onClick={() => setVoiceDropdownOpen((v) => !v)}
                      className={`w-full h-10 px-3.5 rounded-lg border text-left text-[13px] flex items-center justify-between transition-colors ${
                        voiceDropdownOpen
                          ? 'border-[#1677FF] ring-2 ring-[#1677FF]/15'
                          : 'border-[#E5E7EB] dark:border-[#334155]'
                      } bg-white dark:bg-[#0F172A] text-[#111827] dark:text-white`}
                    >
                      <span className="truncate">{voiceName}</span>
                      <ChevronDown className="w-4 h-4 text-[#6B7280] shrink-0" />
                    </button>

                    {voiceDropdownOpen && (
                      <div className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg z-40 overflow-hidden">
                        <div className="p-2 border-b border-[#F1F5F9] dark:border-[#334155] relative">
                          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-4.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={voiceSearch}
                            onChange={(e) => setVoiceSearch(e.target.value)}
                            placeholder={`Search ${language} voices`}
                            className="w-full h-8 pl-7 pr-2.5 text-[12.5px] bg-transparent text-[#111827] dark:text-white focus:outline-none"
                          />
                        </div>
                        <div className="max-h-56 overflow-y-auto py-1">
                          {filteredVoices.length === 0 ? (
                            <p className="px-3 py-3 text-[12.5px] text-[#6B7280] text-center">
                              No matching {language} voices
                            </p>
                          ) : (
                            filteredVoices.map((v) => {
                              const selected = v.id === voiceId;
                              const isPlaying = previewingVoiceId === v.id;
                              return (
                                <div
                                  key={v.id}
                                  className={`px-3 py-2 flex items-center justify-between gap-2 text-[13px] cursor-pointer ${
                                    selected
                                      ? 'bg-[#F3F4F6] dark:bg-[#334155]/60 font-medium'
                                      : 'hover:bg-[#F9FAFB] dark:hover:bg-[#334155]/30'
                                  }`}
                                  onClick={() => {
                                    setVoiceId(v.id);
                                    setVoiceName(v.label);
                                    setVoiceDropdownOpen(false);
                                  }}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="w-4 flex items-center justify-center shrink-0">
                                      {selected && (
                                        <Check className="w-3.5 h-3.5 text-[#111827] dark:text-white" />
                                      )}
                                    </span>
                                    <span className="truncate text-[#111827] dark:text-white">
                                      {v.label}
                                    </span>
                                  </div>

                                  <button
                                    type="button"
                                    title="Preview voice"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handlePreviewVoice(v.id);
                                    }}
                                    className="w-7 h-7 rounded-md flex items-center justify-center text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#E5E7EB] dark:hover:bg-[#475569]"
                                  >
                                    {isPlaying ? (
                                      <Square className="w-3.5 h-3.5 text-[#1677FF] fill-[#1677FF]" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Role Introduction */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[13px] font-medium text-[#111827] dark:text-white">
                      Role Introduction
                    </span>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <span className="text-[12.5px] text-[#6B7280] dark:text-[#94A3B8]">
                        Customize
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={customizeRole}
                        onClick={() => setCustomizeRole((v) => !v)}
                        className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${
                          customizeRole ? 'bg-[#1677FF]' : 'bg-[#D1D5DB] dark:bg-[#334155]'
                        }`}
                      >
                        <span
                          className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                            customizeRole ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </label>
                  </div>

                  <textarea
                    value={roleIntro}
                    disabled={!customizeRole}
                    onChange={(e) => setRoleIntro(e.target.value)}
                    rows={6}
                    placeholder="Describe your embedded agent persona, instructions, and domain focus..."
                    className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] disabled:bg-[#F9FAFB] dark:disabled:bg-[#0F172A]/50 p-3 text-[13px] leading-relaxed text-[#111827] dark:text-[#F1F5F9] focus:outline-none focus:border-[#1677FF]"
                  />
                  <div className="mt-1 text-right text-[11.5px] text-[#6B7280] tabular-nums">
                    {approxTokens} / 2000 tokens
                  </div>
                </div>
              </div>

              {/* Voice settings collapsible card (Screenshot 2) */}
              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4">
                <button
                  type="button"
                  onClick={() => setVoiceSettingsOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[13.5px] font-semibold text-[#111827] dark:text-white"
                >
                  <span>Voice settings</span>
                  {voiceSettingsOpen ? (
                    <ChevronUp className="w-4 h-4 text-[#6B7280]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#6B7280]" />
                  )}
                </button>

                {voiceSettingsOpen && (
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-6">
                    {[
                      {
                        label: 'Recognition speed',
                        val: recognitionSpeed,
                        setVal: setRecognitionSpeed,
                        left: 'Slow',
                        mid: 'Standard',
                        right: 'Fast',
                      },
                      {
                        label: 'Reply speed',
                        val: replySpeed,
                        setVal: setReplySpeed,
                        left: 'Slow',
                        mid: 'Standard',
                        right: 'Fast',
                      },
                      {
                        label: 'Reply pitch',
                        val: replyPitch,
                        setVal: setReplyPitch,
                        left: 'Low',
                        mid: 'Standard',
                        right: 'High',
                      },
                    ].map((slider) => (
                      <div key={slider.label}>
                        <p className="text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-2.5">
                          {slider.label}
                        </p>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={slider.val}
                          onChange={(e) => slider.setVal(Number(e.target.value))}
                          style={{
                            background: `linear-gradient(to right, #1677FF ${slider.val}%, #E5E7EB ${slider.val}%)`,
                          }}
                          className="dm-slider w-full"
                        />
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#6B7280]">
                          <span>{slider.left}</span>
                          <span>{slider.mid}</span>
                          <span>{slider.right}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: MODEL & MEMORY (Built-in + Add New OpenAI-Compatible 3rd-party LLM) */}
          {activeTab === 'model' && (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-[13px] font-semibold text-[#111827] dark:text-white">
                    Language Model
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAddLlmOpen((v) => !v);
                      setLlmDropdownOpen(false);
                      setLlmTestResult(null);
                    }}
                    className="text-[12px] font-medium text-[#1677FF] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add New Language Model</span>
                  </button>
                </div>

                <div className="relative" ref={llmDropRef}>
                  <button
                    type="button"
                    onClick={() => setLlmDropdownOpen((v) => !v)}
                    className="w-full h-10 px-3.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-left text-[13px] text-[#111827] dark:text-white flex items-center justify-between"
                  >
                    <span className="truncate">{resolveCurrentLlmLabel()}</span>
                    <ChevronDown className="w-4 h-4 text-[#6B7280] shrink-0" />
                  </button>

                  {llmDropdownOpen && (
                    <div className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg py-1 z-40 max-h-72 overflow-y-auto">
                      {BUILTIN_LLM_OPTIONS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setLlmModel(m.id);
                            setLlmDropdownOpen(false);
                          }}
                          className={`w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 ${
                            llmModel === m.id
                              ? 'bg-[#F3F4F6] dark:bg-[#334155]/60 font-medium text-[#111827] dark:text-white'
                              : 'text-[#374151] dark:text-[#E2E8F0] hover:bg-[#F9FAFB] dark:hover:bg-[#334155]/30'
                          }`}
                        >
                          <span className="w-4 shrink-0">
                            {llmModel === m.id && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span>{m.label}</span>
                        </button>
                      ))}

                      {customLlmProviders.length > 0 && (
                        <>
                          <div className="my-1 border-t border-[#E5E7EB] dark:border-[#334155]" />
                          <p className="px-3.5 py-1 text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                            Custom OpenAI-Compatible Models
                          </p>
                          {customLlmProviders.map((cp) => {
                            const refId = `custom:${cp.id}`;
                            const selected = llmModel === refId;
                            return (
                              <div
                                key={cp.id}
                                className={`px-3.5 py-2 flex items-center justify-between gap-2 text-[13px] cursor-pointer ${
                                  selected
                                    ? 'bg-[#F3F4F6] dark:bg-[#334155]/60 font-medium text-[#111827] dark:text-white'
                                    : 'text-[#374151] dark:text-[#E2E8F0] hover:bg-[#F9FAFB] dark:hover:bg-[#334155]/30'
                                }`}
                                onClick={() => {
                                  setLlmModel(refId);
                                  setLlmDropdownOpen(false);
                                }}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="w-4 shrink-0">
                                    {selected && <Check className="w-3.5 h-3.5" />}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="truncate">
                                      {cp.name}{' '}
                                      <span className="text-[11.5px] font-mono text-[#6B7280]">
                                        ({cp.modelId})
                                      </span>
                                    </p>
                                    <p className="text-[11px] text-[#6B7280] truncate">
                                      {cp.baseUrl}{' '}
                                      {cp.apiKeyHint ? `· Key ${cp.apiKeyHint}` : ''}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  title="Delete custom model"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteCustomLlm(cp.id);
                                  }}
                                  className="p-1 rounded text-[#6B7280] hover:text-[#DC2626] shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </>
                      )}

                      <div className="mt-1 pt-1 border-t border-[#E5E7EB] dark:border-[#334155]">
                        <button
                          type="button"
                          onClick={() => {
                            setLlmDropdownOpen(false);
                            setAddLlmOpen(true);
                            setLlmTestResult(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-[13px] font-medium text-[#1677FF] hover:bg-[#EFF6FF] dark:hover:bg-[#1E3A8A]/20 flex items-center gap-2"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Add New Language Model (OpenAI-Compatible)</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Add New Language Model Form */}
                {addLlmOpen && (
                  <div className="mt-3 border border-[#93C5FD] dark:border-[#1D4ED8] rounded-xl p-4 bg-[#F8FBFF] dark:bg-[#0F172A] space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-[13px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-[#1677FF]" />
                          Add Custom OpenAI-Compatible Language Model
                        </p>
                        <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                          Credentials are AES-256-GCM encrypted in PostgreSQL and never exposed to the client.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAddLlmOpen(false)}
                        className="text-[#6B7280] hover:text-[#111827]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          Display Name
                        </label>
                        <input
                          type="text"
                          value={newLlmName}
                          onChange={(e) => setNewLlmName(e.target.value)}
                          placeholder="e.g. OpenRouter DeepSeek V3"
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          Model ID
                        </label>
                        <input
                          type="text"
                          value={newLlmModelId}
                          onChange={(e) => setNewLlmModelId(e.target.value)}
                          placeholder="e.g. gpt-4o-mini or deepseek-chat"
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px] font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          HTTPS Base URL (OpenAI-Compatible `/v1`)
                        </label>
                        <input
                          type="url"
                          value={newLlmBaseUrl}
                          onChange={(e) => setNewLlmBaseUrl(e.target.value)}
                          placeholder="https://api.openai.com/v1"
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          API Key (Encrypted at Rest)
                        </label>
                        <div className="relative">
                          <input
                            type={showNewLlmKey ? 'text' : 'password'}
                            value={newLlmApiKey}
                            onChange={(e) => setNewLlmApiKey(e.target.value)}
                            placeholder="sk-..."
                            className="w-full h-9 pl-3 pr-9 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px] font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewLlmKey((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
                          >
                            {showNewLlmKey ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          Temperature ({newLlmTemp.toFixed(1)})
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="2"
                          value={newLlmTemp}
                          onChange={(e) => setNewLlmTemp(Number(e.target.value))}
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px] tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                          Optional Extra Headers (JSON object)
                        </label>
                        <input
                          type="text"
                          value={newLlmExtraHeaders}
                          onChange={(e) => setNewLlmExtraHeaders(e.target.value)}
                          placeholder='{"HTTP-Referer":"https://dialogmachine.app"}'
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12px] font-mono"
                        />
                      </div>
                    </div>

                    {llmTestResult && (
                      <div className="rounded-lg bg-[#DCFCE7] dark:bg-[#064E3B]/40 px-3 py-2 text-[12px] text-[#15803D] dark:text-[#6EE7B7]">
                        {llmTestResult}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={testingNewLlm}
                        onClick={handleTestNewLlm}
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px] font-medium flex items-center gap-1.5"
                      >
                        {testingNewLlm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Test Connection</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingNewLlm}
                        onClick={handleSaveNewLlm}
                        className="h-8 px-3.5 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium flex items-center gap-1.5"
                      >
                        {savingNewLlm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Save &amp; Select</span>
                      </button>
                    </div>
                  </div>
                )}

                <p className="mt-1.5 text-[11.5px] text-[#6B7280]">
                  STT Pipeline: <span className="font-mono">gemini-3.5-transcribe</span> · TTS Pipeline:{' '}
                  <span className="font-mono">gemini-3.8-flash-lite-tts</span>
                </p>
              </div>

              {/* Minor mode toggle row */}
              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#111827] dark:text-white">
                  Minor mode
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={minorMode}
                  onClick={() => setMinorMode((v) => !v)}
                  className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${
                    minorMode ? 'bg-[#1677FF]' : 'bg-[#E5E7EB] dark:bg-[#334155]'
                  }`}
                >
                  <span
                    className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                      minorMode ? 'translate-x-4.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Memory toggle row */}
              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#111827] dark:text-white">
                  Memory
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={memoryEnabled}
                  onClick={() => setMemoryEnabled((v) => !v)}
                  className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${
                    memoryEnabled ? 'bg-[#1677FF]' : 'bg-[#E5E7EB] dark:bg-[#334155]'
                  }`}
                >
                  <span
                    className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                      memoryEnabled ? 'translate-x-4.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Memory entries */}
              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setMemoriesOpen((v) => !v)}
                    className="flex items-center gap-2 text-[13px] font-semibold text-[#111827] dark:text-white"
                  >
                    <span>Memory entries</span>
                  </button>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setMemoriesOpen(true);
                        setAddingMemory((v) => !v);
                      }}
                      className="text-[12px] text-[#1677FF] hover:underline font-medium"
                    >
                      + Add entry
                    </button>
                    <button
                      type="button"
                      onClick={() => setMemoriesOpen((v) => !v)}
                      className="text-[12.5px] text-[#6B7280] flex items-center gap-1 tabular-nums"
                    >
                      <span>{memories.length} entries</span>
                      {memoriesOpen ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {addingMemory && (
                  <div className="mt-3 p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#334155] space-y-2">
                    <input
                      type="text"
                      value={newMemoryKey}
                      onChange={(e) => setNewMemoryKey(e.target.value)}
                      placeholder="Memory key (e.g. hardware_setup)"
                      className="w-full h-8 px-2.5 rounded-md border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px]"
                    />
                    <textarea
                      value={newMemoryContent}
                      onChange={(e) => setNewMemoryContent(e.target.value)}
                      rows={2}
                      placeholder="Context memory content..."
                      className="w-full p-2.5 rounded-md border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12.5px]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddingMemory(false)}
                        className="px-2.5 py-1 text-[12px] rounded-md border border-[#E5E7EB] dark:border-[#334155]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddMemory}
                        className="px-2.5 py-1 text-[12px] rounded-md bg-[#1677FF] text-white"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}

                {memoriesOpen && (
                  <div className="mt-3 space-y-2">
                    <p className="text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1]">
                      Context memory
                    </p>
                    {memories.length === 0 ? (
                      <p className="text-[12.5px] text-[#6B7280] py-2">
                        No context memories recorded yet.
                      </p>
                    ) : (
                      memories.map((mem) => (
                        <div
                          key={mem.id}
                          className="rounded-lg bg-[#F3F4F6] dark:bg-[#1F2937] px-3.5 py-2.5 text-[12.5px] text-[#1F2937] dark:text-[#E2E8F0] flex items-start justify-between gap-3"
                        >
                          <p className="leading-relaxed">
                            <span className="font-mono font-medium">{mem.memoryKey}:</span>{' '}
                            {mem.content}
                          </p>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(mem.id)}
                            aria-label="Delete memory"
                            className="text-[#6B7280] hover:text-[#DC2626] shrink-0 mt-0.5"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: SPEAKER RECOGNITION (Linked directly to Voice Clone profiles) */}
          {activeTab === 'speakers' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12.5px] text-[#6B7280] dark:text-[#94A3B8]">
                  Link voice/speaker profiles enrolled in Voice Clone so the agent recognizes authorized speakers.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedClonedVoiceId && clonedVoices.length > 0) {
                      setSelectedClonedVoiceId(clonedVoices[0].id);
                    }
                    setAddSpeakerOpen((v) => !v);
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Speaker</span>
                </button>
              </div>

              {addSpeakerOpen && (
                <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 bg-[#F8FAFC] dark:bg-[#0F172A] space-y-3">
                  {clonedVoices.length === 0 ? (
                    <div className="text-center py-3 space-y-2.5">
                      <AudioLines className="w-7 h-7 text-[#6B7280] mx-auto" />
                      <p className="text-[13px] font-medium text-[#111827] dark:text-white">
                        No cloned speaker profiles available yet
                      </p>
                      <p className="text-[12px] text-[#6B7280]">
                        Create a speaker voice profile in Voice Clone first, then link it here with a description.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenVoiceClone();
                        }}
                        className="h-8 px-3.5 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium"
                      >
                        Go to Voice Clone
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                            Select Cloned Speaker (from Voice Clone)
                          </label>
                          <select
                            value={selectedClonedVoiceId}
                            onChange={(e) => setSelectedClonedVoiceId(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                          >
                            {clonedVoices.map((cv) => (
                              <option key={cv.id} value={cv.id}>
                                {cv.name} ({cv.language} · {cv.gender})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                            Description / Role
                          </label>
                          <input
                            type="text"
                            value={speakerDesc}
                            onChange={(e) => setSpeakerDesc(e.target.value)}
                            placeholder="e.g. Lab Lead — Full IoT GPIO control access"
                            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddSpeakerOpen(false)}
                          className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12.5px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSpeaker}
                          className="h-8 px-3 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium"
                        >
                          Link Speaker
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F9FAFB] dark:bg-[#0F172A] border-b border-[#E5E7EB] dark:border-[#1F2937] text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                      <th className="py-2.5 px-4">Speaker (Voice Clone)</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {speakers.length === 0 ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="py-8 text-center text-[13px] text-[#6B7280] dark:text-[#94A3B8]"
                        >
                          No recognized speakers linked yet
                        </td>
                      </tr>
                    ) : (
                      speakers.map((spk) => (
                        <tr
                          key={spk.id}
                          className="border-t border-[#F1F5F9] dark:border-[#1F2937] text-[13px]"
                        >
                          <td className="py-2.5 px-4 font-medium text-[#111827] dark:text-white">
                            <span>{spk.clonedVoiceName || spk.name}</span>
                            {spk.clonedVoiceLanguage && (
                              <span className="ml-2 px-2 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 text-[#1677FF] dark:text-[#93C5FD] text-[11px] font-normal">
                                {spk.clonedVoiceLanguage}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-[#6B7280] dark:text-[#94A3B8]">
                            {spk.description || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteSpeaker(spk.id)}
                              className="text-[#DC2626] hover:underline text-[12px]"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: EXTENSIONS (Official Services + Knowledge Base + Comprehensive MCP Setup) */}
          {activeTab === 'extensions' && (
            <div className="space-y-4">
              <div>
                <p className="text-[13px] font-semibold text-[#111827] dark:text-white mb-2.5">
                  Official Services
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(
                    [
                      { key: 'weather', label: 'Weather', sub: null },
                      { key: 'music', label: 'Music', sub: null },
                      { key: 'knowledgeBase', label: 'knowledge base', sub: null },
                      {
                        key: 'webSearch',
                        label: 'Web Search',
                        sub: 'Google Search grounding',
                      },
                      {
                        key: 'iotControl',
                        label: 'IoT Device Control (GPIO)',
                        sub: 'Control embedded device relays & actuators',
                      },
                    ] as const
                  ).map((svc) => {
                    const checked = Boolean(officialServices[svc.key]);
                    return (
                      <button
                        key={svc.key}
                        type="button"
                        onClick={() =>
                          setOfficialServices((prev) => ({
                            ...prev,
                            [svc.key]: !prev[svc.key],
                          }))
                        }
                        className={`px-4 py-3 rounded-xl border text-left flex items-center justify-between transition-colors ${
                          checked
                            ? 'border-[#93C5FD] dark:border-[#1D4ED8] bg-[#F8FBFF] dark:bg-[#1E3A8A]/20'
                            : 'border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A]'
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#111827] dark:text-white">
                            <span>{svc.label}</span>
                            {svc.key === 'webSearch' && (
                              <HelpCircle className="w-3.5 h-3.5 text-[#F59E0B]" />
                            )}
                          </div>
                          {svc.sub && (
                            <p className="text-[11.5px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                              {svc.sub}
                            </p>
                          )}
                        </div>
                        <span
                          className={`w-4.5 h-4.5 rounded flex items-center justify-center border ${
                            checked
                              ? 'bg-[#1677FF] border-[#1677FF] text-white'
                              : 'border-[#D1D5DB] dark:border-[#475569] bg-white dark:bg-transparent'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Knowledge Base selector */}
              <div>
                <label className="block text-[13px] font-semibold text-[#111827] dark:text-white mb-2">
                  Knowledge Base
                </label>
                <div className="relative">
                  <select
                    value={knowledgeBaseId}
                    onChange={(e) => setKnowledgeBaseId(e.target.value)}
                    className="w-full h-10 px-3.5 pr-9 rounded-lg border border-[#1677FF] bg-white dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white appearance-none focus:outline-none"
                  >
                    <option value="">No knowledge base</option>
                    {knowledgeBases.map((kb) => (
                      <option key={kb.id} value={kb.id}>
                        {kb.name} ({kb.documentCount} docs)
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#6B7280] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              {/* Custom Services -> Full MCP Endpoint & Auth Setup */}
              <div>
                <p className="text-[13px] font-semibold text-[#111827] dark:text-white mb-2">
                  Custom Services (MCP Setup)
                </p>
                <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setMcpOpen((v) => !v)}
                    className="w-full px-4 py-3 bg-white dark:bg-[#111827] flex items-center justify-between text-[13px] font-semibold text-[#111827] dark:text-white border-b border-[#F1F5F9] dark:border-[#1F2937]"
                  >
                    <span>MCP Endpoint &amp; Authentication</span>
                    {mcpOpen ? (
                      <ChevronUp className="w-4 h-4 text-[#6B7280]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#6B7280]" />
                    )}
                  </button>

                  {mcpOpen && (
                    <div className="p-4 space-y-4 bg-white dark:bg-[#111827]">
                      {/* Status Header */}
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[#111827] dark:text-white">
                          Endpoint Status
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[12.5px] flex items-center gap-1.5 ${
                              mcpStatus === 'Connected'
                                ? 'text-[#16A34A]'
                                : 'text-[#6B7280]'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                mcpStatus === 'Connected' ? 'bg-[#16A34A]' : 'bg-[#9CA3AF]'
                              }`}
                            />
                            {mcpStatus}
                          </span>
                          <button
                            type="button"
                            onClick={handleTestMcp}
                            disabled={testingMcp}
                            title="Test & Discover MCP Tools"
                            className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937] text-[12px] font-medium text-[#111827] dark:text-white flex items-center gap-1.5"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${testingMcp ? 'animate-spin' : ''}`}
                            />
                            <span>Test &amp; Discover Tools</span>
                          </button>
                        </div>
                      </div>

                      {/* Inbound MCP Endpoint */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <p className="text-[11.5px] text-[#6B7280]">
                            Inbound Endpoint URL (DialogMachine JSON-RPC 2.0 MCP Server)
                          </p>
                          <button
                            type="button"
                            onClick={handleRegenerateMcp}
                            className="text-[11.5px] text-[#1677FF] hover:underline"
                          >
                            Regenerate Token
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F3F4F6] dark:bg-[#0F172A] px-3 py-2">
                          <code className="font-mono text-[12px] text-[#111827] dark:text-[#E2E8F0] truncate">
                            {showMcpToken ? mcpEndpointFull : mcpEndpointMasked}
                          </code>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setShowMcpToken((v) => !v)}
                              title="Toggle token visibility"
                              className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                            >
                              {showMcpToken ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(mcpEndpointFull);
                                setCopiedMcp(true);
                                setTimeout(() => setCopiedMcp(false), 1500);
                              }}
                              title="Copy MCP URL"
                              className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                            >
                              {copiedMcp ? (
                                <Check className="w-4 h-4 text-[#16A34A]" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Outbound External MCP Server Configuration */}
                      <div className="border-t border-[#F1F5F9] dark:border-[#1F2937] pt-3 space-y-3">
                        <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white">
                          External MCP Server Connection
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="sm:col-span-2">
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              External HTTPS MCP Server URL
                            </label>
                            <input
                              type="url"
                              value={mcpExternalUrl}
                              onChange={(e) => setMcpExternalUrl(e.target.value)}
                              placeholder="https://mcp.example.com/mcp"
                              className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              Transport
                            </label>
                            <select
                              value={mcpTransport}
                              onChange={(e) =>
                                setMcpTransport(
                                  e.target.value as McpServerConfigClient['transport']
                                )
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                            >
                              <option value="streamable-http">Streamable HTTP</option>
                              <option value="sse">SSE / EventStream</option>
                              <option value="json-rpc">JSON-RPC 2.0</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              Authentication Type
                            </label>
                            <select
                              value={mcpAuthType}
                              onChange={(e) =>
                                setMcpAuthType(
                                  e.target.value as McpServerConfigClient['authType']
                                )
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                            >
                              <option value="none">No Auth</option>
                              <option value="bearer">Bearer Token</option>
                              <option value="api-key">API Key Header</option>
                              <option value="basic">Basic Auth</option>
                            </select>
                          </div>

                          {mcpAuthType === 'api-key' && (
                            <div>
                              <label className="block text-[11.5px] text-[#6B7280] mb-1">
                                API Key Header Name
                              </label>
                              <input
                                type="text"
                                value={mcpApiKeyHeader}
                                onChange={(e) => setMcpApiKeyHeader(e.target.value)}
                                placeholder="X-API-Key"
                                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                              />
                            </div>
                          )}

                          {mcpAuthType === 'basic' && (
                            <div>
                              <label className="block text-[11.5px] text-[#6B7280] mb-1">
                                Basic Auth Username
                              </label>
                              <input
                                type="text"
                                value={mcpUsername}
                                onChange={(e) => setMcpUsername(e.target.value)}
                                placeholder="mcp-client"
                                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                              />
                            </div>
                          )}

                          {mcpAuthType !== 'none' && (
                            <div
                              className={
                                mcpAuthType === 'bearer' ? 'sm:col-span-2' : ''
                              }
                            >
                              <label className="block text-[11.5px] text-[#6B7280] mb-1">
                                {mcpAuthType === 'bearer'
                                  ? 'Bearer Token'
                                  : mcpAuthType === 'api-key'
                                    ? 'API Key Secret'
                                    : 'Basic Auth Password'}
                              </label>
                              <div className="relative">
                                <input
                                  type={showMcpAuthSecret ? 'text' : 'password'}
                                  value={mcpAuthSecret}
                                  onChange={(e) => setMcpAuthSecret(e.target.value)}
                                  placeholder={
                                    mcpHasSavedSecret
                                      ? `Saved (${mcpSavedSecretHint}) — enter to update`
                                      : 'Enter secret (encrypted in DB)'
                                  }
                                  className="w-full h-9 pl-3 pr-9 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowMcpAuthSecret((v) => !v)}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
                                >
                                  {showMcpAuthSecret ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="sm:col-span-2">
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              Custom HTTP Headers (JSON)
                            </label>
                            <input
                              type="text"
                              value={mcpCustomHeadersText}
                              onChange={(e) => setMcpCustomHeadersText(e.target.value)}
                              placeholder='{"X-Tenant":"iot-lab"}'
                              className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              Timeout (ms)
                            </label>
                            <input
                              type="number"
                              min={2000}
                              max={20000}
                              step={500}
                              value={mcpTimeoutMs}
                              onChange={(e) => setMcpTimeoutMs(Number(e.target.value))}
                              className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] tabular-nums"
                            />
                          </div>
                        </div>
                      </div>

                      {discoveredMcpTools.length > 0 && (
                        <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#334155] p-3 space-y-1.5">
                          <p className="text-[11.5px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
                            <Wrench className="w-3.5 h-3.5 text-[#1677FF]" />
                            Discovered MCP Tools ({discoveredMcpTools.length})
                          </p>
                          <div className="space-y-1 max-h-32 overflow-y-auto">
                            {discoveredMcpTools.map((tool, i) => (
                              <div key={i} className="text-[11.5px]">
                                <code className="font-mono font-medium text-[#1677FF]">
                                  {tool.name}
                                </code>
                                {tool.description && (
                                  <span className="text-[#6B7280] ml-2">{tool.description}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => setShowMcpDocs((v) => !v)}
                          className="text-[12px] text-[#4B5563] dark:text-[#94A3B8] hover:text-[#1677FF] inline-flex items-center gap-1"
                        >
                          <span>View mcpServers JSON Config</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {showMcpDocs && (
                        <div className="rounded-lg bg-[#0F172A] text-[#E2E8F0] p-3 text-[11.5px] font-mono overflow-x-auto space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[#93C5FD]">Standard mcpServers Config</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(mcpServersJsonSnippet);
                                setCopiedMcpJson(true);
                                setTimeout(() => setCopiedMcpJson(false), 1500);
                              }}
                              className="text-[#93C5FD] hover:underline flex items-center gap-1"
                            >
                              {copiedMcpJson ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedMcpJson ? 'Copied' : 'Copy JSON'}</span>
                            </button>
                          </div>
                          <pre>{mcpServersJsonSnippet}</pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 border-t border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[13px] font-medium text-[#374151] dark:text-[#E2E8F0] hover:bg-[#F9FAFB]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-60 text-white text-[13px] font-medium"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
