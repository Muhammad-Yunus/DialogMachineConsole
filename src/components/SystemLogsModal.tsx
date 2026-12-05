import { useState, useEffect } from 'react';
import { X, RefreshCw, Terminal } from 'lucide-react';
import type { SystemLog } from '../types.ts';
import { apiRequest, getAuthToken } from '../lib/api.ts';

interface SystemLogsModalProps {
  onClose: () => void;
}

export function SystemLogsModal({ onClose }: SystemLogsModalProps) {
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const loadLogs = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ logs: SystemLog[] }>('/api/logs?limit=150');
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs();
    const token = getAuthToken();
    if (!token) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/logs?token=${encodeURIComponent(token)}`);
    ws.onmessage = (evt) => {
      try {
        const entry = JSON.parse(evt.data) as SystemLog;
        setLogs((prev) => [entry, ...prev.slice(0, 199)]);
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, []);

  const filtered = logs.filter(
    (l) => categoryFilter === 'ALL' || l.category === categoryFilter
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[900px] h-[80vh] flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-[#E5E7EB] dark:border-[#1F2937] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#1677FF]" />
            <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
              System &amp; Device Monitoring Logs
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
            >
              <option value="ALL">All Categories</option>
              <option value="AUTH">AUTH</option>
              <option value="DEVICE_JWT">DEVICE_JWT</option>
              <option value="STT">STT</option>
              <option value="LLM">LLM</option>
              <option value="TTS">TTS</option>
              <option value="IOT">IOT</option>
              <option value="KB">KB</option>
              <option value="MCP">MCP</option>
              <option value="FIRMWARE">FIRMWARE</option>
            </select>
            <button
              type="button"
              onClick={loadLogs}
              className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 font-mono text-[12px] bg-[#0F172A] text-[#E2E8F0] space-y-1.5">
          {filtered.length === 0 ? (
            <p className="text-center py-12 text-[#94A3B8]">No monitoring logs recorded yet.</p>
          ) : (
            filtered.map((log) => (
              <div
                key={log.id}
                className="flex items-start gap-3 py-1 border-b border-[#1E293B]"
              >
                <span className="text-[#64748B] shrink-0 tabular-nums">
                  {new Date(log.createdAt).toLocaleTimeString()}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10.5px] shrink-0 ${
                    log.level === 'ERROR'
                      ? 'bg-[#7F1D1D] text-[#FCA5A5]'
                      : log.level === 'WARN'
                        ? 'bg-[#78350F] text-[#FCD34D]'
                        : 'bg-[#1E3A8A] text-[#93C5FD]'
                  }`}
                >
                  {log.category}
                </span>
                <span className="text-[#F1F5F9] break-all">{log.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
