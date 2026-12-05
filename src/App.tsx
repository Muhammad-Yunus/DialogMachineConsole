import { useState, useEffect, useCallback } from 'react';
import type {
  ActiveTab,
  Agent,
  ClonedVoice,
  CustomLlmProvider,
  Device,
  DisplayLayout,
  DisplayModelTarget,
  FirmwareBuild,
  KnowledgeBase,
  User,
  VoiceOption,
} from './types.ts';
import type { UiLanguage } from './lib/i18n.ts';
import { UI_STRINGS } from './lib/i18n.ts';
import { apiRequest, setAuthToken } from './lib/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AgentsView } from './components/AgentsView.tsx';
import { PlaygroundView } from './components/PlaygroundView.tsx';
import { DisplayDesignerView } from './components/DisplayDesignerView.tsx';
import { ConfigureAgentModal } from './components/ConfigureAgentModal.tsx';
import { DevicesModal } from './components/DevicesModal.tsx';
import { ChatHistoryModal } from './components/ChatHistoryModal.tsx';
import { VoiceCloneView } from './components/VoiceCloneView.tsx';
import { KnowledgeBaseView } from './components/KnowledgeBaseView.tsx';
import { FirmwareBuilderView } from './components/FirmwareBuilderView.tsx';
import { SystemLogsModal } from './components/SystemLogsModal.tsx';

export default function App() {
  const [healthChecked, setHealthChecked] = useState(false);
  const [dbConfigured, setDbConfigured] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [hasUsers, setHasUsers] = useState(true);

  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('agents');
  const [language, setLanguage] = useState<UiLanguage>('en');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  // Workspace Data
  const [agents, setAgents] = useState<Agent[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [builtinVoices, setBuiltinVoices] = useState<VoiceOption[]>([]);
  const [clonedVoices, setClonedVoices] = useState<ClonedVoice[]>([]);
  const [customLlmProviders, setCustomLlmProviders] = useState<CustomLlmProvider[]>([]);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [firmwareBuilds, setFirmwareBuilds] = useState<FirmwareBuild[]>([]);
  const [displayLayouts, setDisplayLayouts] = useState<DisplayLayout[]>([]);
  const [buildPresetReq, setBuildPresetReq] = useState<{
    model: DisplayModelTarget;
    layoutId: string;
    nonce: number;
  } | null>(null);

  // Active Modals
  const [configuringAgentId, setConfiguringAgentId] = useState<string | null>(null);
  const [devicesModalAgentId, setDevicesModalAgentId] = useState<string | null | 'ADD_NEW'>(null);
  const [historyAgentId, setHistoryAgentId] = useState<string | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentLang, setNewAgentLang] = useState('Indonesian');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        setDbConfigured(Boolean(data.dbConfigured));
        setDbError(data.dbError || null);
        setStorageConfigured(Boolean(data.storageConfigured));
        setHasUsers(Boolean(data.hasUsers));
      })
      .catch(() => {
        setDbConfigured(false);
        setStorageConfigured(false);
      })
      .finally(() => setHealthChecked(true));
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    if (!user) return;
    const [agRes, devRes, vRes, llmRes, kbRes, fwRes, dispRes] = await Promise.all([
      apiRequest<{ agents: Agent[] }>('/api/agents'),
      apiRequest<{ devices: Device[] }>('/api/devices'),
      apiRequest<{ builtin: VoiceOption[]; cloned: ClonedVoice[] }>('/api/voices'),
      apiRequest<{ providers: CustomLlmProvider[] }>('/api/llm-providers'),
      apiRequest<{ knowledgeBases: KnowledgeBase[] }>('/api/kb'),
      apiRequest<{ builds: FirmwareBuild[] }>('/api/firmware/builds'),
      apiRequest<{ layouts: DisplayLayout[] }>('/api/display-layouts'),
    ]);
    setAgents(agRes.agents);
    setDevices(devRes.devices);
    setBuiltinVoices(vRes.builtin);
    setClonedVoices(vRes.cloned);
    setCustomLlmProviders(llmRes.providers);
    setKnowledgeBases(kbRes.knowledgeBases);
    setFirmwareBuilds(fwRes.builds);
    setDisplayLayouts(dispRes.layouts);
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadWorkspaceData();
    }
  }, [user, loadWorkspaceData]);

  const handleAuthenticated = (authedUser: User, token: string) => {
    setAuthToken(token);
    setUser(authedUser);
    if (authedUser.language === 'id' || authedUser.language === 'en') {
      setLanguage(authedUser.language);
    } else {
      setLanguage('en');
    }
    if (authedUser.theme === 'dark' || authedUser.theme === 'light') {
      setTheme(authedUser.theme);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setAgents([]);
    setDevices([]);
    setClonedVoices([]);
    setCustomLlmProviders([]);
    setKnowledgeBases([]);
    setFirmwareBuilds([]);
    setDisplayLayouts([]);
  };

  const handleChangeLanguage = async (lang: UiLanguage) => {
    setLanguage(lang);
    if (user) {
      await apiRequest('/api/auth/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ language: lang }),
      }).catch(() => {});
    }
  };

  const handleToggleTheme = async () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (user) {
      await apiRequest('/api/auth/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      }).catch(() => {});
    }
  };

  const handleCreateAgentSubmit = async () => {
    if (!newAgentName.trim()) return;
    await apiRequest('/api/agents', {
      method: 'POST',
      body: JSON.stringify({ name: newAgentName.trim(), language: newAgentLang }),
    });
    setNewAgentName('');
    setCreateAgentOpen(false);
    await loadWorkspaceData();
  };

  const handleDeleteAgent = async (agentId: string) => {
    await apiRequest(`/api/agents/${agentId}`, { method: 'DELETE' });
    await loadWorkspaceData();
  };

  if (!healthChecked) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B0F17] flex items-center justify-center text-[13px] text-[#6B7280]">
        Loading DialogMachine Console...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        dbConfigured={dbConfigured}
        dbError={dbError}
        storageConfigured={storageConfigured}
        hasUsers={hasUsers}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const t = UI_STRINGS[language];
  const configuringAgent = agents.find((a) => a.id === configuringAgentId) || null;
  const historyAgent = agents.find((a) => a.id === historyAgentId) || null;
  const devicesModalAgent =
    devicesModalAgentId && devicesModalAgentId !== 'ADD_NEW'
      ? agents.find((a) => a.id === devicesModalAgentId) || null
      : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] dark:bg-[#0B0F17] text-[#111827] dark:text-[#F1F5F9]">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        language={language}
        onChangeLanguage={handleChangeLanguage}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        user={user}
        onOpenLogs={() => setLogsOpen(true)}
        onLogout={handleLogout}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'agents' && (
          <AgentsView
            agents={agents}
            customLlmProviders={customLlmProviders}
            language={language}
            onConfigure={(a) => setConfiguringAgentId(a.id)}
            onHistory={(a) => setHistoryAgentId(a.id)}
            onDevices={(a) => setDevicesModalAgentId(a.id)}
            onCreateAgent={() => setCreateAgentOpen(true)}
            onOpenAddDevice={() => setDevicesModalAgentId('ADD_NEW')}
            onDeleteAgent={handleDeleteAgent}
          />
        )}

        {activeTab === 'playground' && (
          <PlaygroundView
            agents={agents}
            devices={devices}
            customLlmProviders={customLlmProviders}
            knowledgeBases={knowledgeBases}
            displayLayouts={displayLayouts}
            onConfigureAgent={(a) => setConfiguringAgentId(a.id)}
            onWorkspaceRefresh={loadWorkspaceData}
          />
        )}

        {activeTab === 'display-designer' && (
          <DisplayDesignerView
            layouts={displayLayouts}
            devices={devices}
            language={language}
            onChanged={loadWorkspaceData}
            onBuildWithLayout={(model, layoutId) => {
              setBuildPresetReq({ model, layoutId, nonce: Date.now() });
              setActiveTab('firmware-builder');
            }}
          />
        )}

        {activeTab === 'voice-clone' && (
          <VoiceCloneView
            clonedVoices={clonedVoices}
            language={language}
            onChanged={loadWorkspaceData}
          />
        )}

        {activeTab === 'knowledge-base' && (
          <KnowledgeBaseView
            knowledgeBases={knowledgeBases}
            language={language}
            onChanged={loadWorkspaceData}
          />
        )}

        {activeTab === 'firmware-builder' && (
          <FirmwareBuilderView
            builds={firmwareBuilds}
            devices={devices}
            displayLayouts={displayLayouts}
            preselectedLayoutRequest={buildPresetReq}
            language={language}
            onChanged={loadWorkspaceData}
            onOpenDisplayDesigner={() => setActiveTab('display-designer')}
          />
        )}
      </main>

      {/* Footer matching reference screenshots */}
      <footer className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#6B7280] dark:text-[#64748B]">
        <p className="text-center sm:text-left">{t.footerLeft}</p>
        <div className="flex items-center gap-4 text-center sm:text-right">
          <span>{t.footerRight}</span>
          <button
            type="button"
            onClick={() => setLogsOpen(true)}
            className="text-[#4B5563] dark:text-[#94A3B8] hover:text-[#1677FF] whitespace-nowrap"
          >
            {t.systemLogs}
          </button>
        </div>
      </footer>

      {/* Modals */}
      {configuringAgent && (
        <ConfigureAgentModal
          agent={configuringAgent}
          builtinVoices={builtinVoices}
          clonedVoices={clonedVoices}
          customLlmProviders={customLlmProviders}
          knowledgeBases={knowledgeBases}
          onClose={() => setConfiguringAgentId(null)}
          onSaved={loadWorkspaceData}
          onLlmProvidersChanged={loadWorkspaceData}
          onOpenVoiceClone={() => setActiveTab('voice-clone')}
        />
      )}

      {devicesModalAgentId && (
        <DevicesModal
          agent={devicesModalAgent}
          allAgents={agents}
          devices={devices}
          displayLayouts={displayLayouts}
          initialShowAddForm={devicesModalAgentId === 'ADD_NEW'}
          onClose={() => setDevicesModalAgentId(null)}
          onChanged={loadWorkspaceData}
        />
      )}

      {historyAgent && (
        <ChatHistoryModal
          agent={historyAgent}
          onClose={() => setHistoryAgentId(null)}
          onUpdated={loadWorkspaceData}
        />
      )}

      {logsOpen && <SystemLogsModal onClose={() => setLogsOpen(false)} />}

      {createAgentOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[440px] shadow-xl p-6 space-y-4">
            <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
              Create New AI Agent
            </h2>
            <div>
              <label className="block text-[12.5px] font-medium mb-1">Agent Name</label>
              <input
                type="text"
                value={newAgentName}
                onChange={(e) => setNewAgentName(e.target.value)}
                placeholder="e.g. Lab Workshop Assistant"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12.5px] font-medium mb-1">Primary Language</label>
              <select
                value={newAgentLang}
                onChange={(e) => setNewAgentLang(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
              >
                <option value="Indonesian">Indonesian</option>
                <option value="English">English</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateAgentOpen(false)}
                className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateAgentSubmit}
                className="h-9 px-4 rounded-lg bg-[#1677FF] text-white text-[13px] font-medium"
              >
                Create Agent
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
