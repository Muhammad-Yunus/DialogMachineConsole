import { useState, useEffect, useRef } from 'react';
import {
  X,
  Plus,
  Send,
  Mic,
  Square,
  Volume2,
  Loader2,
  Cpu,
} from 'lucide-react';
import type { Agent, Conversation } from '../types.ts';
import { apiRequest, formatRelativeTime, playWavBase64 } from '../lib/api.ts';

interface ChatHistoryModalProps {
  agent: Agent;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}

export function ChatHistoryModal({ agent, onClose, onUpdated }: ChatHistoryModalProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ conversations: Conversation[] }>(
        `/api/agents/${agent.id}/conversations`
      );
      setConversations(res.conversations);
      if (res.conversations.length > 0 && !selectedConvId) {
        setSelectedConvId(res.conversations[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chat history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, [agent.id]);

  const selectedConv = conversations.find((c) => c.id === selectedConvId) || null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedConv?.messages.length]);

  const handleNewSession = async (): Promise<string | null> => {
    try {
      const res = await apiRequest<{ conversation: Conversation }>(
        `/api/agents/${agent.id}/conversations`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      setConversations((prev) => [res.conversation, ...prev]);
      setSelectedConvId(res.conversation.id);
      return res.conversation.id;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create session.');
      return null;
    }
  };

  const sendTurn = async (payload: {
    text?: string;
    audioBase64?: string;
    mimeType?: string;
  }) => {
    setError(null);
    setSending(true);
    try {
      let convId = selectedConvId;
      if (!convId) {
        convId = await handleNewSession();
      }
      if (!convId) return;

      const res = await apiRequest<{
        transcript: string;
        userMessage: Conversation['messages'][number];
        assistantMessage: Conversation['messages'][number];
        ttsAudio: { wavBase64: string; mimeType: string } | null;
      }>(`/api/agents/${agent.id}/conversations/${convId}/turn`, {
        method: 'POST',
        body: JSON.stringify({ ...payload, wantTts: true }),
      });

      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                title:
                  c.messages.length === 0 ? res.transcript.slice(0, 40) : c.title,
                messages: [...c.messages, res.userMessage, res.assistantMessage],
              }
            : c
        )
      );
      await onUpdated();

      if (res.ttsAudio?.wavBase64) {
        void playWavBase64(res.ttsAudio.wavBase64, res.ttsAudio.mimeType);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent turn failed.');
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async () => {
    const txt = inputText.trim();
    if (!txt || sending) return;
    setInputText('');
    await sendTurn({ text: txt });
  };

  const handleToggleRecording = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.split(',')[1] || '';
          if (base64) {
            void sendTurn({ audioBase64: base64, mimeType: blob.type || 'audio/webm' });
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone permission denied.');
    }
  };

  const handlePlayMessageTts = async (text: string) => {
    try {
      const res = await apiRequest<{ wavBase64: string; mimeType: string }>('/api/voices/preview', {
        method: 'POST',
        body: JSON.stringify({
          voiceId: agent.voiceId,
          text,
          replySpeed: agent.replySpeed,
          replyPitch: agent.replyPitch,
        }),
      });
      await playWavBase64(res.wavBase64, res.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'TTS playback failed.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[920px] h-[85vh] max-h-[680px] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#1F2937] shrink-0">
          <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
            {agent.name} · Chat History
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

        {/* Two-Pane Body matching Screenshot 10 */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0">
          {/* Left Session List */}
          <div className="w-full md:w-[270px] border-b md:border-b-0 md:border-r border-[#E5E7EB] dark:border-[#1F2937] flex flex-col max-h-44 md:max-h-none shrink-0">
            <div className="p-3 border-b border-[#F1F5F9] dark:border-[#1F2937]">
              <button
                type="button"
                onClick={handleNewSession}
                className="w-full h-8 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF] text-[12.5px] font-medium flex items-center justify-center gap-1.5 hover:bg-[#DBEAFE] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Voice / Chat Session</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loading ? (
                <p className="text-center py-6 text-[12.5px] text-[#6B7280]">Loading...</p>
              ) : conversations.length === 0 ? (
                <p className="text-center py-6 text-[12.5px] text-[#6B7280]">
                  No conversations yet
                </p>
              ) : (
                conversations.map((conv) => {
                  const active = conv.id === selectedConvId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setSelectedConvId(conv.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors ${
                        active
                          ? 'bg-[#F3F4F6] dark:bg-[#1F2937]'
                          : 'hover:bg-[#F9FAFB] dark:hover:bg-[#1F2937]/50'
                      }`}
                    >
                      <p className="text-[13px] font-medium text-[#111827] dark:text-white truncate">
                        {conv.title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-[#6B7280] tabular-nums">
                        {formatRelativeTime(conv.updatedAt)} · {conv.messages.length} messages
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Conversation Transcript + Live Simulator */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {selectedConv ? (
              <>
                <div className="px-5 py-3 border-b border-[#F1F5F9] dark:border-[#1F2937] shrink-0">
                  <p className="text-[13.5px] font-semibold text-[#111827] dark:text-white truncate">
                    {selectedConv.title}
                  </p>
                  <p className="text-[11.5px] text-[#6B7280] tabular-nums">
                    {new Date(selectedConv.createdAt).toLocaleString()} · {selectedConv.modelUsed}
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  {selectedConv.messages.length === 0 && (
                    <div className="text-center py-10 text-[13px] text-[#6B7280]">
                      Speak into your microphone or type below to test STT, LLM, Knowledge Base, IoT GPIO skills, and TTS playback.
                    </div>
                  )}

                  {selectedConv.messages.map((m) => {
                    const isUser = m.role === 'user';
                    return (
                      <div
                        key={m.id}
                        className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[82%] rounded-xl px-4 py-2.5 text-[13px] ${
                            isUser
                              ? 'bg-[#DBEAFE] dark:bg-[#1E3A8A]/60 text-[#111827] dark:text-white'
                              : 'bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] text-[#111827] dark:text-[#F1F5F9]'
                          }`}
                        >
                          <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                          {m.toolCalls && m.toolCalls.length > 0 && (
                            <div className="mt-2 pt-2 border-t border-[#E5E7EB]/70 dark:border-[#334155] flex flex-wrap gap-1.5">
                              {m.toolCalls.map((tc, i) => (
                                <span
                                  key={i}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F3F4F6] dark:bg-[#0F172A] text-[11px] font-mono text-[#374151] dark:text-[#93C5FD]"
                                >
                                  <Cpu className="w-3 h-3" />
                                  {tc.name}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                            <span>
                              {new Date(m.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                              {!isUser && ' · The above content was generated by AI'}
                            </span>
                            {!isUser && (
                              <button
                                type="button"
                                onClick={() => handlePlayMessageTts(m.content)}
                                title="Play TTS Voice"
                                className="text-[#1677FF] hover:underline inline-flex items-center gap-1"
                              >
                                <Volume2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-6 text-center text-[13px] text-[#6B7280]">
                Start a new session or send a message below to talk with {agent.name}.
              </div>
            )}

            {error && (
              <div className="mx-5 mb-2 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3 py-1.5 text-[12px] text-[#DC2626]">
                {error}
              </div>
            )}

            {/* Live STT/LLM/TTS Input Bar */}
            <div className="px-4 py-3 border-t border-[#E5E7EB] dark:border-[#1F2937] bg-[#F9FAFB] dark:bg-[#0F172A] flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={sending}
                onClick={handleToggleRecording}
                title={recording ? 'Stop recording & transcribe' : 'Speak (STT -> LLM -> TTS)'}
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  recording
                    ? 'bg-[#DC2626] text-white'
                    : 'border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#374151] dark:text-[#E2E8F0] hover:bg-[#F3F4F6]'
                }`}
              >
                {recording ? <Square className="w-4 h-4 fill-white" /> : <Mic className="w-4 h-4" />}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendText();
                  }
                }}
                placeholder={
                  recording
                    ? 'Recording audio... click Stop to transcribe'
                    : `Message ${agent.name} (supports IoT GPIO, Weather, Knowledge Base, MCP)...`
                }
                disabled={sending || recording}
                className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px] focus:outline-none focus:border-[#1677FF]"
              />

              <button
                type="button"
                disabled={sending || !inputText.trim()}
                onClick={handleSendText}
                className="h-9 px-3.5 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-50 text-white text-[13px] font-medium flex items-center gap-1.5 shrink-0"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="py-1.5 text-center text-[11px] text-[#6B7280] border-t border-[#F1F5F9] dark:border-[#1F2937] shrink-0">
              Audio data is retained for 30 days only
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
