import { useState, useRef, useEffect } from 'react';
import {
  Bot,
  Search,
  Plus,
  ChevronDown,
  MoreHorizontal,
  SlidersHorizontal,
  History,
  Smartphone,
  User as UserIcon,
  Cpu,
  Clock,
  Trash2,
  MessageSquare,
} from 'lucide-react';
import type { Agent, CustomLlmProvider } from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { UI_STRINGS } from '../lib/i18n.ts';
import { formatRelativeTime } from '../lib/api.ts';

interface AgentsViewProps {
  agents: Agent[];
  customLlmProviders: CustomLlmProvider[];
  language: UiLanguage;
  onConfigure: (agent: Agent) => void;
  onHistory: (agent: Agent) => void;
  onDevices: (agent: Agent) => void;
  onCreateAgent: () => void;
  onOpenAddDevice: () => void;
  onDeleteAgent: (agentId: string) => void;
}

const AVATAR_PALETTES: Record<string, string> = {
  amber: 'bg-[#FDF2EA] text-[#9A5B25] dark:bg-[#78350F]/40 dark:text-[#FCD34D]',
  rose: 'bg-[#FDECEF] text-[#9D2B48] dark:bg-[#881337]/40 dark:text-[#FDA4AF]',
  blue: 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A8A]/40 dark:text-[#93C5FD]',
  emerald: 'bg-[#ECFDF5] text-[#047857] dark:bg-[#064E3B]/40 dark:text-[#6EE7B7]',
  indigo: 'bg-[#EEF2FF] text-[#4338CA] dark:bg-[#312E81]/40 dark:text-[#A5B4FC]',
};

function getDisplayModelName(llmModel: string, customProviders: CustomLlmProvider[]): string {
  if (llmModel.startsWith('custom:')) {
    const id = llmModel.slice(7);
    const match = customProviders.find((p) => p.id === id);
    return match ? match.name : 'Custom LLM';
  }
  switch (llmModel) {
    case 'gemini-4-hydrogen':
      return 'DialogMachine Lite';
    case 'gemini-3.1-flash-lite':
      return 'Gemini 3.1 Lite';
    default:
      return llmModel;
  }
}

export function AgentsView({
  agents,
  customLlmProviders,
  language,
  onConfigure,
  onHistory,
  onDevices,
  onCreateAgent,
  onOpenAddDevice,
  onDeleteAgent,
}: AgentsViewProps) {
  const t = UI_STRINGS[language];
  const [search, setSearch] = useState('');
  const [splitMenuOpen, setSplitMenuOpen] = useState(false);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);
  const splitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (splitRef.current && !splitRef.current.contains(e.target as Node)) {
        setSplitMenuOpen(false);
      }
      setOpenCardMenuId(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = agents.filter((a) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const matchesName = a.name.toLowerCase().includes(q);
    const matchesRole = a.language.toLowerCase().includes(q) || a.roleIntro.toLowerCase().includes(q);
    const matchesDevice = a.devices.some(
      (d) => d.name.toLowerCase().includes(q) || d.macAddress.toLowerCase().includes(q)
    );
    return matchesName || matchesRole || matchesDevice;
  });

  return (
    <div className="space-y-5">
      {/* Top Toolbar Card matching Screenshot 1 */}
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl px-4 sm:px-5 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF] flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white leading-tight">
              {t.agents}
            </h1>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
              {agents.length} {agents.length === 1 ? 'agent' : 'agents'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full sm:w-64 lg:w-72 h-9 pl-9 pr-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1677FF]"
            />
          </div>

          {/* Split CTA button (+ Add Device | v) */}
          <div className="relative flex items-center shrink-0" ref={splitRef}>
            <button
              type="button"
              onClick={onOpenAddDevice}
              className="h-9 px-3.5 rounded-l-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t.addDevice}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSplitMenuOpen((v) => !v);
              }}
              aria-label="More creation options"
              className="h-9 px-2 rounded-r-lg bg-[#1677FF] hover:bg-[#1668E3] border-l border-white/25 text-white flex items-center justify-center transition-colors"
            >
              <ChevronDown className="w-4 h-4" />
            </button>

            {splitMenuOpen && (
              <div className="absolute right-0 top-10 w-44 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg py-1 z-40">
                <button
                  type="button"
                  onClick={() => {
                    setSplitMenuOpen(false);
                    onOpenAddDevice();
                  }}
                  className="w-full px-3.5 py-2 text-left text-[13px] text-[#111827] dark:text-[#F1F5F9] hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60 flex items-center gap-2"
                >
                  <Smartphone className="w-4 h-4 text-[#6B7280]" />
                  <span>{t.addDevice}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSplitMenuOpen(false);
                    onCreateAgent();
                  }}
                  className="w-full px-3.5 py-2 text-left text-[13px] text-[#111827] dark:text-[#F1F5F9] hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60 flex items-center gap-2"
                >
                  <Bot className="w-4 h-4 text-[#6B7280]" />
                  <span>{t.createAgent}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Agents Cards Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-12 text-center">
          <Bot className="w-8 h-8 text-[#9CA3AF] mx-auto mb-3" />
          <p className="text-[14px] font-medium text-[#111827] dark:text-white">
            {search ? 'No matching agents or devices' : 'No AI agents configured yet'}
          </p>
          <p className="text-[12.5px] text-[#6B7280] dark:text-[#94A3B8] mt-1 mb-4">
            Create an embedded voice agent to manage roles, LLM models, Knowledge Base, and devices.
          </p>
          <button
            type="button"
            onClick={onCreateAgent}
            className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{t.createAgent}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((agent) => {
            const avatarStyle = AVATAR_PALETTES[agent.avatarColor] || AVATAR_PALETTES.blue;
            const initial = agent.name.trim().charAt(0).toUpperCase() || 'A';
            const isUnlinked = agent.deviceCount === 0;

            return (
              <div
                key={agent.id}
                className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-[#D1D5DB] dark:hover:border-[#334155] transition-colors flex flex-col justify-between"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl font-display text-[16px] font-semibold flex items-center justify-center shrink-0 ${avatarStyle}`}
                      >
                        {initial}
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white truncate">
                          {agent.name}
                        </h2>
                        {isUnlinked && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] dark:bg-[#78350F]/40 text-[#B45309] dark:text-[#FCD34D] text-[11px] font-medium whitespace-nowrap shrink-0">
                            {t.unlinked}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenCardMenuId((cur) => (cur === agent.id ? null : agent.id))
                        }
                        aria-label="Agent options"
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937]"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>

                      {openCardMenuId === agent.id && (
                        <div className="absolute right-0 mt-1 w-44 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg py-1 z-30">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenCardMenuId(null);
                              onHistory(agent);
                            }}
                            className="w-full px-3 py-1.5 text-left text-[12.5px] text-[#111827] dark:text-[#F1F5F9] hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60 flex items-center gap-2"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-[#1677FF]" />
                            <span>Test Voice / Chat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenCardMenuId(null);
                              onDeleteAgent(agent.id);
                            }}
                            className="w-full px-3 py-1.5 text-left text-[12.5px] text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#7F1D1D]/20 flex items-center gap-2"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Agent</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Inner Stats Box (Role | Model | Last conv...) */}
                  <div className="mt-4 rounded-lg border border-[#F1F5F9] dark:border-[#1F2937] bg-[#F8FAFC] dark:bg-[#0F172A]/60 px-3 py-2.5 grid grid-cols-3 gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                        <UserIcon className="w-3 h-3 shrink-0" />
                        <span className="truncate">{t.role}</span>
                      </div>
                      <p className="mt-0.5 text-[12.5px] font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                        {agent.language}
                      </p>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                        <Cpu className="w-3 h-3 shrink-0" />
                        <span className="truncate">{t.model}</span>
                      </div>
                      <p className="mt-0.5 text-[12.5px] font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                        {getDisplayModelName(agent.llmModel, customLlmProviders)}
                      </p>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="truncate">{t.lastConv}</span>
                      </div>
                      <p className="mt-0.5 text-[12.5px] font-semibold text-[#111827] dark:text-[#F1F5F9] truncate tabular-nums">
                        {formatRelativeTime(agent.lastConversationAt)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Action Buttons Row */}
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => onConfigure(agent)}
                    className="h-8 px-2 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B]/60 hover:bg-[#F9FAFB] dark:hover:bg-[#334155] text-[12.5px] font-medium text-[#374151] dark:text-[#E2E8F0] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.configure}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onHistory(agent)}
                    className="h-8 px-2 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B]/60 hover:bg-[#F9FAFB] dark:hover:bg-[#334155] text-[12.5px] font-medium text-[#374151] dark:text-[#E2E8F0] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <History className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.history}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDevices(agent)}
                    className="h-8 px-2 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B]/60 hover:bg-[#F9FAFB] dark:hover:bg-[#334155] text-[12.5px] font-medium text-[#374151] dark:text-[#E2E8F0] flex items-center justify-center gap-1.5 whitespace-nowrap tabular-nums transition-colors"
                  >
                    <Smartphone className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t.devices} ({agent.deviceCount})
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
