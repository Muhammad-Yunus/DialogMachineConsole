import { useState, useRef, useEffect } from 'react';
import {
  Bot,
  FlaskConical,
  Palette,
  AudioLines,
  BookOpen,
  Cpu,
  Languages,
  Sun,
  Moon,
  User as UserIcon,
  LogOut,
  Terminal,
  Menu,
  X,
  Check,
} from 'lucide-react';
import type { ActiveTab, User } from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { UI_STRINGS } from '../lib/i18n.ts';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  language: UiLanguage;
  onChangeLanguage: (lang: UiLanguage) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  user: User;
  onOpenLogs: () => void;
  onLogout: () => void;
}

export function Navbar({
  activeTab,
  onSelectTab,
  language,
  onChangeLanguage,
  theme,
  onToggleTheme,
  user,
  onOpenLogs,
  onLogout,
}: NavbarProps) {
  const t = UI_STRINGS[language];
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (userRef.current && !userRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof Bot }> = [
    { id: 'agents', label: t.agents, icon: Bot },
    { id: 'playground', label: t.playground, icon: FlaskConical },
    { id: 'display-designer', label: t.displayDesigner, icon: Palette },
    { id: 'voice-clone', label: t.voiceClone, icon: AudioLines },
    { id: 'knowledge-base', label: t.knowledgeBase, icon: BookOpen },
    { id: 'firmware-builder', label: t.firmwareBuilder, icon: Cpu },
  ];

  return (
    <header className="sticky top-0 z-30 h-14 bg-white dark:bg-[#111827] border-b border-[#E5E7EB] dark:border-[#1F2937] px-4 sm:px-6 lg:px-8">
      <div className="max-w-[1440px] mx-auto h-full flex items-center justify-between gap-4">
        {/* Brand Zone */}
        <button
          type="button"
          onClick={() => onSelectTab('agents')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus:outline-none"
        >
          <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 flex items-center justify-center">
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5 text-[#1677FF]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="4" y="7" width="16" height="12" rx="4" />
              <path d="M12 3v4" />
              <circle cx="9.5" cy="13" r="1" fill="currentColor" />
              <circle cx="14.5" cy="13" r="1" fill="currentColor" />
              <path d="M2 12h2M20 12h2" />
            </svg>
          </span>
          <span className="font-display text-[15px] font-semibold tracking-tight text-[#111827] dark:text-[#F8FAFC]">
            {t.brand}
          </span>
        </button>

        {/* Center-Right Navigation + Utility Icons */}
        <div className="flex items-center gap-2 sm:gap-5">
          <nav className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[#F3F4F6] dark:bg-[#1F2937] text-[#111827] dark:text-white font-medium'
                      : 'text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white hover:bg-[#F9FAFB] dark:hover:bg-[#1F2937]/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Utility Icons */}
          <div className="flex items-center gap-1 sm:gap-1.5 pl-2 border-l border-[#E5E7EB]/70 dark:border-[#1F2937]">
            {/* Language switcher */}
            <div className="relative" ref={langRef}>
              <button
                type="button"
                onClick={() => setLangMenuOpen((v) => !v)}
                aria-label="Change Language"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937] transition-colors"
              >
                <Languages className="w-4 h-4" />
              </button>
              {langMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-40 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg py-1 z-50">
                  {(
                    [
                      { code: 'en', label: 'English' },
                      { code: 'id', label: 'Bahasa Indonesia' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => {
                        onChangeLanguage(opt.code);
                        setLangMenuOpen(false);
                      }}
                      className="w-full px-3 py-1.5 text-left text-[13px] flex items-center justify-between text-[#111827] dark:text-[#F1F5F9] hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                    >
                      <span>{opt.label}</span>
                      {language === opt.code && <Check className="w-3.5 h-3.5 text-[#1677FF]" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Theme toggle */}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle Theme"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937] transition-colors"
            >
              {theme === 'light' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* User Profile & System Logs */}
            <div className="relative" ref={userRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-label="User Menu"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937] transition-colors"
              >
                <UserIcon className="w-4 h-4" />
              </button>
              {userMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg py-1.5 z-50">
                  <div className="px-3.5 py-2 border-b border-[#E5E7EB] dark:border-[#334155]">
                    <p className="text-[13px] font-medium text-[#111827] dark:text-white truncate">
                      {user.name}
                    </p>
                    <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                      {user.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onOpenLogs();
                    }}
                    className="w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 text-[#111827] dark:text-[#F1F5F9] hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                  >
                    <Terminal className="w-4 h-4 text-[#6B7280]" />
                    <span>{t.systemLogs}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#7F1D1D]/20"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>

            {/* Mobile Drawer Trigger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle Menu"
              className="md:hidden w-8 h-8 rounded-lg flex items-center justify-center text-[#4B5563] dark:text-[#9CA3AF] hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937]"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden absolute left-0 right-0 top-14 bg-white dark:bg-[#111827] border-b border-[#E5E7EB] dark:border-[#1F2937] px-4 py-3 shadow-md space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] ${
                  isActive
                    ? 'bg-[#F3F4F6] dark:bg-[#1F2937] text-[#111827] dark:text-white font-medium'
                    : 'text-[#4B5563] dark:text-[#9CA3AF]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
