import { useState, useEffect, useRef } from 'react';
import {
  FlaskConical,
  Mic,
  Send,
  Volume2,
  VolumeX,
  RotateCcw,
  SlidersHorizontal,
  Cpu,
  Loader2,
  CheckCircle2,
  Monitor,
  Power,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  Agent,
  AgentTurnTrace,
  CompiledDisplayAsset,
  Conversation,
  CustomLlmProvider,
  Device,
  DisplayLayout,
  KnowledgeBase,
} from '../types.ts';
import { apiRequest, playWavBase64, stopPlayingAudio } from '../lib/api.ts';
import {
  loadAssetImagesForSpec,
  renderDisplaySpecToCanvas,
} from '../lib/displayRenderer.ts';

interface PlaygroundViewProps {
  agents: Agent[];
  devices: Device[];
  customLlmProviders: CustomLlmProvider[];
  knowledgeBases: KnowledgeBase[];
  displayLayouts: DisplayLayout[];
  onConfigureAgent: (agent: Agent) => void;
  onWorkspaceRefresh: () => Promise<void>;
}

interface TurnMetrics {
  sttMs: number;
  ttsMs: number;
  trace: AgentTurnTrace;
}

const SPECTRUM_HEIGHT_CLASSES = [
  'h-1',
  'h-1.5',
  'h-2',
  'h-2.5',
  'h-3',
  'h-3.5',
  'h-4',
  'h-5',
  'h-6',
];

export function PlaygroundView({
  agents,
  devices,
  customLlmProviders,
  knowledgeBases,
  displayLayouts,
  onConfigureAgent,
  onWorkspaceRefresh,
}: PlaygroundViewProps) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(agents[0]?.id || '');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [selectedDisplayLayoutId, setSelectedDisplayLayoutId] = useState<string>('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Conversation['messages']>([]);
  const [inputText, setInputText] = useState('');
  const [autoPlayTts, setAutoPlayTts] = useState(true);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [spectrumBars, setSpectrumBars] = useState<number[]>(() => Array(28).fill(0.14));
  const [sending, setSending] = useState(false);
  const [processingKind, setProcessingKind] = useState<'text' | 'audio'>('text');
  const [processingElapsedSec, setProcessingElapsedSec] = useState(0);
  const [hwStatus, setHwStatus] = useState<'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING'>('IDLE');
  const [lastMetrics, setLastMetrics] = useState<TurnMetrics | null>(null);
  const [virtualIotState, setVirtualIotState] = useState<
    Record<string, { gpio: number; action: string; value: number }>
  >({
    relay_1: { gpio: 14, action: 'off', value: 0 },
    fan_pwm: { gpio: 18, action: 'off', value: 0 },
  });
  const [error, setError] = useState<string | null>(null);
  const [assetRenderNonce, setAssetRenderNonce] = useState(0);
  const [displayAnimTick, setDisplayAnimTick] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const discardRecordingRef = useRef(false);
  const chunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const hwCanvasRef = useRef<HTMLCanvasElement>(null);
  const hwAssetImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0] || null;
  const boundDevices = selectedAgent
    ? devices.filter((d) => d.agentId === selectedAgent.id)
    : devices;
  const selectedDevice = devices.find((d) => d.id === selectedDeviceId) || null;
  const activeDisplayLayout =
    displayLayouts.find((l) => l.id === selectedDisplayLayoutId) || null;

  useEffect(() => {
    if (!selectedAgentId && agents.length > 0) {
      setSelectedAgentId(agents[0].id);
    }
  }, [agents, selectedAgentId]);

  useEffect(() => {
    // Reset test session when switching agents
    setConversationId(null);
    setMessages([]);
    setLastMetrics(null);
    setError(null);
    if (selectedAgent) {
      const firstBound = devices.find((d) => d.agentId === selectedAgent.id);
      setSelectedDeviceId(firstBound ? firstBound.id : '');
    }
  }, [selectedAgent?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    if (!sending) {
      setProcessingElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setProcessingElapsedSec((Date.now() - startedAt) / 1000);
    }, 200);
    return () => window.clearInterval(timer);
  }, [sending]);

  const cleanupRecordingResources = () => {
    if (analyserRafRef.current !== null) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    setRecordingSeconds(0);
    setSpectrumBars(Array(28).fill(0.14));
  };

  useEffect(() => {
    if (selectedDevice?.displayLayoutId) {
      setSelectedDisplayLayoutId(selectedDevice.displayLayoutId);
    } else if (!selectedDisplayLayoutId && displayLayouts.length > 0) {
      setSelectedDisplayLayoutId(displayLayouts[0].id);
    }
  }, [selectedDevice?.id, selectedDevice?.displayLayoutId, displayLayouts.length]);

  useEffect(() => {
    if (!activeDisplayLayout) return;
    let cancelled = false;
    void loadAssetImagesForSpec(
      activeDisplayLayout.spec,
      hwAssetImagesRef.current,
      async (key) => {
        const res = await apiRequest<{ asset: CompiledDisplayAsset }>(
          `/api/display-assets/load?key=${encodeURIComponent(key)}`
        );
        return res.asset;
      }
    ).then((changed) => {
      if (!cancelled && changed) {
        setAssetRenderNonce((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeDisplayLayout?.id]);

  useEffect(() => {
    if (hwStatus !== 'LISTENING' && hwStatus !== 'SPEAKING') return;
    const timer = window.setInterval(() => setDisplayAnimTick((t) => t + 1), 100);
    return () => window.clearInterval(timer);
  }, [hwStatus]);

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      stopPlayingAudio();
    };
  }, []);

  const resolveModelDisplay = (llmModel: string) => {
    if (llmModel.startsWith('custom:')) {
      const found = customLlmProviders.find((p) => p.id === llmModel.slice(7));
      return found ? `${found.name} (${found.modelId})` : 'Custom LLM';
    }
    if (llmModel === 'gemini-4-hydrogen') return 'DialogMachine Lite';
    if (llmModel === 'gemini-3.1-flash-lite') return 'Gemini 3.1 Flash Lite';
    return llmModel;
  };

  const ensureSession = async (agentId: string): Promise<string> => {
    if (conversationId) return conversationId;
    const res = await apiRequest<{ conversation: Conversation }>(
      `/api/agents/${agentId}/conversations`,
      {
        method: 'POST',
        body: JSON.stringify({ title: `Playground · ${new Date().toLocaleTimeString()}` }),
      }
    );
    setConversationId(res.conversation.id);
    return res.conversation.id;
  };

  const handleResetSession = () => {
    stopPlayingAudio();
    setConversationId(null);
    setMessages([]);
    setLastMetrics(null);
    setHwStatus('IDLE');
    setError(null);
  };

  const runTurn = async (payload: {
    text?: string;
    audioBase64?: string;
    mimeType?: string;
  }) => {
    if (!selectedAgent) return;
    setError(null);
    setProcessingKind(payload.audioBase64 ? 'audio' : 'text');
    setProcessingElapsedSec(0);
    setSending(true);
    setHwStatus('THINKING');
    try {
      const convId = await ensureSession(selectedAgent.id);
      const res = await apiRequest<{
        transcript: string;
        userMessage: Conversation['messages'][number];
        assistantMessage: Conversation['messages'][number];
        iotCommands: Array<{ gpio: number; name: string; action: string; value: number }>;
        ttsAudio: { wavBase64: string; mimeType: string } | null;
        sttMs?: number;
        ttsMs?: number;
        trace?: AgentTurnTrace;
      }>(`/api/agents/${selectedAgent.id}/conversations/${convId}/turn`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          wantTts: autoPlayTts,
          deviceId: selectedDeviceId || null,
        }),
      });

      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);

      if (res.iotCommands && res.iotCommands.length > 0) {
        setVirtualIotState((prev) => {
          const updated = { ...prev };
          for (const cmd of res.iotCommands) {
            updated[cmd.name] = { gpio: cmd.gpio, action: cmd.action, value: cmd.value };
          }
          return updated;
        });
      }

      if (res.trace) {
        setLastMetrics({
          sttMs: res.sttMs || 0,
          ttsMs: res.ttsMs || 0,
          trace: res.trace,
        });
      }

      await onWorkspaceRefresh();

      if (res.ttsAudio?.wavBase64 && autoPlayTts) {
        setHwStatus('SPEAKING');
        await playWavBase64(res.ttsAudio.wavBase64, res.ttsAudio.mimeType);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Playground test failed.');
    } finally {
      setSending(false);
      setHwStatus('IDLE');
    }
  };

  const handleSendText = async () => {
    const txt = inputText.trim();
    if (!txt || sending) return;
    setInputText('');
    await runTurn({ text: txt });
  };

  const formatElapsed = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

  const handleStopAndSendRecording = () => {
    if (recording && mediaRecorderRef.current) {
      discardRecordingRef.current = false;
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const handleCancelRecording = () => {
    if (recording && mediaRecorderRef.current) {
      discardRecordingRef.current = true;
      mediaRecorderRef.current.stop();
      setRecording(false);
      setHwStatus('IDLE');
    } else {
      cleanupRecordingResources();
      setRecording(false);
      setHwStatus('IDLE');
    }
  };

  const handleToggleRecording = async () => {
    if (recording) {
      handleStopAndSendRecording();
      return;
    }

    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      discardRecordingRef.current = false;

      // Setup real-time Web Audio spectrum analyser
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioContextRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const barCount = 28;
      let lastUpdate = 0;

      const tickSpectrum = (now: number) => {
        if (!audioContextRef.current) return;
        if (now - lastUpdate >= 55) {
          lastUpdate = now;
          analyser.getByteFrequencyData(dataArray);
          const nextBars: number[] = [];
          for (let i = 0; i < barCount; i++) {
            const binIdx = Math.min(dataArray.length - 1, Math.floor((i * dataArray.length) / barCount));
            const raw = dataArray[binIdx] / 255;
            // Subtle symmetric shaping so center frequencies pop cleanly like WA voice waveforms
            const shaped = Math.max(0.14, Math.min(1, raw * 1.35 + (raw > 0.05 ? 0.08 : 0)));
            nextBars.push(shaped);
          }
          setSpectrumBars(nextBars);
        }
        analyserRafRef.current = requestAnimationFrame(tickSpectrum);
      };
      analyserRafRef.current = requestAnimationFrame(tickSpectrum);

      const startTime = Date.now();
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - startTime) / 1000));
      }, 250);

      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const shouldDiscard = discardRecordingRef.current;
        const cleanMime = (recorder.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: cleanMime });
        cleanupRecordingResources();
        if (shouldDiscard || blob.size === 0) {
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.split(',')[1] || '';
          if (base64) {
            void runTurn({ audioBase64: base64, mimeType: cleanMime });
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setHwStatus('LISTENING');
    } catch (err) {
      cleanupRecordingResources();
      setError(err instanceof Error ? err.message : 'Microphone access denied.');
    }
  };

  const handleReplayTts = async (text: string) => {
    if (!selectedAgent) return;
    setHwStatus('SPEAKING');
    try {
      const res = await apiRequest<{ wavBase64: string; mimeType: string }>('/api/voices/preview', {
        method: 'POST',
        body: JSON.stringify({
          voiceId: selectedAgent.voiceId,
          text,
          replySpeed: selectedAgent.replySpeed,
          replyPitch: selectedAgent.replyPitch,
        }),
      });
      await playWavBase64(res.wavBase64, res.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'TTS playback failed.');
    } finally {
      setHwStatus('IDLE');
    }
  };

  const handleManualGpioToggle = async (pinName: string, gpio: number, currentVal: number) => {
    const nextVal = currentVal > 0 ? 0 : 1;
    if (selectedDevice) {
      await apiRequest(`/api/devices/${selectedDevice.id}/iot`, {
        method: 'POST',
        body: JSON.stringify({ pinName, gpio, value: nextVal }),
      });
      await onWorkspaceRefresh();
    } else {
      setVirtualIotState((prev) => ({
        ...prev,
        [pinName]: { gpio, action: nextVal > 0 ? 'on' : 'off', value: nextVal },
      }));
    }
  };

  if (!selectedAgent) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-12 text-center">
        <FlaskConical className="w-8 h-8 text-[#9CA3AF] mx-auto mb-3" />
        <p className="text-[14px] font-medium text-[#111827] dark:text-white">
          No AI Agents Available to Test
        </p>
        <p className="text-[12.5px] text-[#6B7280] mt-1">
          Create an AI Agent first in the Agents tab before launching the pre-flash Playground.
        </p>
      </div>
    );
  }

  const boundKb = knowledgeBases.find((kb) => kb.id === selectedAgent.knowledgeBaseId);
  const displayType =
    activeDisplayLayout?.displayModel ||
    selectedDevice?.hardwareConfig?.display?.model ||
    'ST7735_128x128';
  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
  const activeIotPins = selectedDevice?.hardwareConfig?.iotPins || [
    { name: 'relay_1', gpio: 14, type: 'digital_out' as const },
    { name: 'fan_pwm', gpio: 18, type: 'pwm' as const },
  ];

  const relay1Val =
    selectedDevice?.iotState?.relay_1?.value ?? virtualIotState.relay_1?.value ?? 0;
  const peakMicLevel = recording
    ? Math.round(Math.max(...spectrumBars) * 100)
    : hwStatus === 'SPEAKING'
      ? 72
      : 12;

  useEffect(() => {
    if (!activeDisplayLayout || !hwCanvasRef.current) return;
    renderDisplaySpecToCanvas(
      hwCanvasRef.current,
      activeDisplayLayout.displayModel,
      activeDisplayLayout.spec,
      {
        status: hwStatus,
        agentName: selectedAgent.name,
        deviceName: selectedDevice?.name || 'virtual-node',
        responseText:
          lastAssistantMsg?.content ||
          (hwStatus === 'THINKING'
            ? 'AI processing STT -> LLM -> TTS...'
            : 'Ready. Hold Speak or send a prompt.'),
        userTranscript: lastUserMsg?.content || '',
        wifiRssi: '-52dBm',
        iotRelay1: relay1Val > 0 ? 'ON' : 'OFF',
        uptimeStr: '01:24',
        audioLevel: peakMicLevel,
      },
      hwAssetImagesRef.current,
      { animTick: displayAnimTick }
    );
  }, [
    activeDisplayLayout,
    hwStatus,
    selectedAgent.name,
    selectedDevice?.name,
    lastAssistantMsg?.content,
    lastUserMsg?.content,
    relay1Val,
    peakMicLevel,
    displayAnimTick,
    assetRenderNonce,
  ]);

  const quickPrompts =
    selectedAgent.language === 'Indonesian'
      ? [
          'Nyalakan relay_1 GPIO 14 sekarang',
          'Bagaimana cuaca Jakarta hari ini?',
          'Jelaskan profil perangkat dan knowledge base saya',
        ]
      : [
          'Turn on relay_1 GPIO 14 now',
          'Check current weather in London',
          'Summarize my configured knowledge base',
        ];

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF] flex items-center justify-center shrink-0">
            <FlaskConical className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white leading-tight">
              Pre-Flash Agent Playground
            </h1>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              Test the complete STT, Memory, Knowledge Base, LLM, MCP, IoT GPIO &amp; TTS flow before flashing hardware.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedAgent.id}
            onChange={(e) => setSelectedAgentId(e.target.value)}
            aria-label="Select Agent"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[13px] font-medium"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                Agent: {a.name} ({a.language})
              </option>
            ))}
          </select>

          <select
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            aria-label="Target Hardware Node"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[13px]"
          >
            <option value="">Virtual Embedded Node (ST7735 128x128)</option>
            {(boundDevices.length > 0 ? boundDevices : devices).map((d) => (
              <option key={d.id} value={d.id}>
                Device: {d.name} ({d.hardwareConfig.display.model})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setAutoPlayTts((v) => !v)}
            className={`h-9 px-3 rounded-lg border text-[12.5px] font-medium flex items-center gap-1.5 ${
              autoPlayTts
                ? 'border-[#93C5FD] bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF]'
                : 'border-[#E5E7EB] dark:border-[#334155] text-[#6B7280]'
            }`}
          >
            {autoPlayTts ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>Auto TTS</span>
          </button>

          <button
            type="button"
            onClick={() => onConfigureAgent(selectedAgent)}
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[12.5px] font-medium flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Configure</span>
          </button>

          <button
            type="button"
            onClick={handleResetSession}
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[12.5px] font-medium flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New Test</span>
          </button>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Interactive Voice & Chat Console */}
        <div className="lg:col-span-8 bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl flex flex-col h-[620px] shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
          {/* Active Capabilities Header */}
          <div className="px-5 py-3 border-b border-[#E5E7EB] dark:border-[#1F2937] bg-[#F8FAFC] dark:bg-[#0F172A] flex flex-wrap items-center gap-2 text-[11.5px]">
            <span className="px-2.5 py-0.5 rounded bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] font-medium">
              Model: {resolveModelDisplay(selectedAgent.llmModel)}
            </span>
            <span className="px-2.5 py-0.5 rounded bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155]">
              Voice: {selectedAgent.voiceName}
            </span>
            <span className="px-2.5 py-0.5 rounded bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155]">
              KB: {boundKb ? boundKb.name : 'None'}
            </span>
            <span className="px-2.5 py-0.5 rounded bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155]">
              Speakers: {selectedAgent.speakers.length}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded border ${
                selectedAgent.mcpExternalUrl
                  ? 'border-[#86EFAC] bg-[#DCFCE7] dark:bg-[#064E3B]/40 text-[#15803D] dark:text-[#6EE7B7]'
                  : 'bg-white dark:bg-[#1E293B] border-[#E5E7EB] dark:border-[#334155]'
              }`}
            >
              MCP: {selectedAgent.mcpExternalUrl ? selectedAgent.mcpStatus : 'Built-in'}
            </span>
          </div>

          {/* Conversation Stream */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-3">
                <Sparkles className="w-8 h-8 text-[#1677FF]" />
                <p className="text-[14px] font-semibold text-[#111827] dark:text-white">
                  Ready to Test {selectedAgent.name}
                </p>
                <p className="text-[12.5px] text-[#6B7280] dark:text-[#94A3B8]">
                  Hold or click the microphone to speak, send a text prompt, or try a quick test scenario below.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => void runTurn({ text: prompt })}
                      className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:border-[#1677FF] text-[12px] text-[#374151] dark:text-[#E2E8F0] transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => {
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
                          {m.latencyMs ? ` · ${m.latencyMs}ms` : ''}
                        </span>
                        {!isUser && (
                          <button
                            type="button"
                            onClick={() => void handleReplayTts(m.content)}
                            title="Play TTS audio"
                            className="text-[#1677FF] hover:underline inline-flex items-center gap-1"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Speak</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {sending && (
              <div className="flex justify-start">
                <div className="max-w-[82%] rounded-xl px-4 py-3 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex items-center gap-1 py-0.5" aria-hidden="true">
                      <span className="w-2 h-2 rounded-full bg-[#1677FF] animate-bounce [animation-duration:900ms]" />
                      <span className="w-2 h-2 rounded-full bg-[#1677FF] animate-bounce [animation-duration:900ms] [animation-delay:160ms]" />
                      <span className="w-2 h-2 rounded-full bg-[#1677FF] animate-bounce [animation-duration:900ms] [animation-delay:320ms]" />
                    </div>
                    <span className="text-[12.5px] font-medium text-[#111827] dark:text-[#F1F5F9]">
                      {processingKind === 'audio'
                        ? processingElapsedSec < 3
                          ? `${selectedAgent.name} is listening & transcribing...`
                          : processingElapsedSec < 7.5
                            ? `${selectedAgent.name} is thinking...`
                            : autoPlayTts
                              ? `${selectedAgent.name} is synthesizing voice reply...`
                              : `${selectedAgent.name} is finalizing reply...`
                        : processingElapsedSec < 2.2
                          ? `${selectedAgent.name} is thinking...`
                          : processingElapsedSec < 5.5
                            ? `${selectedAgent.name} is reasoning & checking tools...`
                            : autoPlayTts
                              ? `${selectedAgent.name} is synthesizing voice reply...`
                              : `${selectedAgent.name} is writing response...`}
                    </span>
                    <span className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                      {processingElapsedSec.toFixed(1)}s
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[#6B7280] dark:text-[#94A3B8]">
                    {processingKind === 'audio'
                      ? processingElapsedSec < 3
                        ? 'Converting recorded audio via STT -> preparing agent context'
                        : 'Checking Memory, Knowledge Base, MCP & GPIO actuators'
                      : 'Analyzing context memory, knowledge base & available device skills'}
                  </p>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {error && (
            <div className="mx-5 mb-2 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3 py-1.5 text-[12px] text-[#DC2626]">
              {error}
            </div>
          )}

          {/* Input Bar (switches to WhatsApp-style live Voice Note Spectrum when recording) */}
          <div className="px-4 py-3 border-t border-[#E5E7EB] dark:border-[#1F2937] bg-[#F9FAFB] dark:bg-[#0F172A] flex items-center gap-2">
            {recording ? (
              <div className="flex-1 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCancelRecording}
                  title="Discard voice recording"
                  className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FCA5A5] flex items-center gap-1.5 text-[12px] font-medium shrink-0 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cancel</span>
                </button>

                <div className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#111827] border border-[#FCA5A5] dark:border-[#7F1D1D] flex items-center gap-3 overflow-hidden">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-pulse" />
                    <span className="text-[12.5px] font-mono font-semibold text-[#DC2626] dark:text-[#FCA5A5] tabular-nums min-w-[38px]">
                      {formatElapsed(recordingSeconds)}
                    </span>
                  </div>

                  {/* Live Microphone Audio Spectrum */}
                  <div
                    className="flex-1 h-6 flex items-center justify-between gap-[2px] sm:gap-[3px]"
                    aria-label="Live microphone audio spectrum"
                  >
                    {spectrumBars.map((level, idx) => {
                      const heightClass =
                        SPECTRUM_HEIGHT_CLASSES[
                          Math.min(
                            SPECTRUM_HEIGHT_CLASSES.length - 1,
                            Math.max(0, Math.floor(level * SPECTRUM_HEIGHT_CLASSES.length))
                          )
                        ];
                      return (
                        <span
                          key={idx}
                          className={`flex-1 max-w-[4px] rounded-full bg-[#1677FF] dark:bg-[#38BDF8] transition-all duration-75 ease-out ${heightClass}`}
                        />
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleStopAndSendRecording}
                  title="Stop & send voice note"
                  className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Voice</span>
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={sending}
                  onClick={handleToggleRecording}
                  title="Record Microphone (STT -> LLM -> TTS)"
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#374151] dark:text-[#E2E8F0] hover:bg-[#F3F4F6] disabled:opacity-50 flex items-center gap-1.5 text-[12.5px] font-medium shrink-0 transition-colors"
                >
                  <Mic className="w-4 h-4" />
                  <span className="hidden sm:inline">Speak</span>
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
                  placeholder={`Send test command to ${selectedAgent.name}...`}
                  disabled={sending}
                  className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px] focus:outline-none focus:border-[#1677FF]"
                />

                <button
                  type="button"
                  disabled={sending || !inputText.trim()}
                  onClick={handleSendText}
                  className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-50 text-white text-[13px] font-medium flex items-center gap-1.5 shrink-0"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>Run</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right Column: Simulated Hardware Screen + Execution Trace + Live IoT State */}
        <div className="lg:col-span-4 space-y-4">
          {/* Simulated Embedded Display */}
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-[#1677FF]" />
                <span>Embedded Display Preview</span>
              </span>
              <span className="text-[11px] font-mono text-[#6B7280]">{displayType}</span>
            </div>

            {displayLayouts.length > 0 && (
              <select
                value={selectedDisplayLayoutId}
                onChange={(e) => setSelectedDisplayLayoutId(e.target.value)}
                aria-label="Preview Display Layout"
                className="w-full h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[12px]"
              >
                <option value="">Built-in Default Screen Layout</option>
                {displayLayouts.map((l) => (
                  <option key={l.id} value={l.id}>
                    UI: {l.name} ({l.displayModel})
                  </option>
                ))}
              </select>
            )}

            {activeDisplayLayout ? (
              <div className="rounded-xl border-4 border-[#1E293B] bg-[#020617] p-3 flex flex-col items-center justify-center">
                <canvas
                  ref={hwCanvasRef}
                  width={128}
                  height={
                    activeDisplayLayout.displayModel === 'ST7735_128x128'
                      ? 128
                      : activeDisplayLayout.displayModel === 'SSD1306_128x32'
                        ? 32
                        : 64
                  }
                  className={`[image-rendering:pixelated] bg-black ${
                    activeDisplayLayout.displayModel === 'ST7735_128x128'
                      ? 'w-[224px] aspect-square'
                      : activeDisplayLayout.displayModel === 'SSD1306_128x32'
                        ? 'w-full max-w-[256px] aspect-[4/1]'
                        : 'w-full max-w-[256px] aspect-[2/1]'
                  }`}
                />
              </div>
            ) : (
              <div
                className={`rounded-lg border-4 border-[#1E293B] bg-[#020617] p-3 font-mono ${
                  displayType.includes('ST7735') ? 'aspect-square max-h-[220px] mx-auto' : 'min-h-[126px]'
                } flex flex-col justify-between text-[#E2E8F0]`}
              >
                <div>
                  <div className="flex items-center justify-between border-b border-[#1E293B] pb-1.5 mb-2">
                    <span
                      className={`text-[11px] font-bold ${
                        displayType.includes('ST7735') ? 'text-[#38BDF8]' : 'text-white'
                      }`}
                    >
                      DialogMachine
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        hwStatus === 'IDLE'
                          ? 'bg-[#0F172A] text-[#94A3B8]'
                          : hwStatus === 'LISTENING'
                            ? 'bg-[#7F1D1D] text-[#FCA5A5]'
                            : hwStatus === 'THINKING'
                              ? 'bg-[#78350F] text-[#FDE68A]'
                              : 'bg-[#064E3B] text-[#6EE7B7]'
                      }`}
                    >
                      {hwStatus}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-[#CBD5E1] line-clamp-5">
                    {lastAssistantMsg?.content ||
                      lastUserMsg?.content ||
                      'Ready. Press PTT button or send command from Playground.'}
                  </p>
                </div>
                <div className="text-[10px] text-[#64748B] flex items-center justify-between border-t border-[#1E293B] pt-1">
                  <span>WiFi: OK</span>
                  <span>JWT: READY</span>
                </div>
              </div>
            )}
          </div>

          {/* Pipeline Trace */}
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-2.5">
            <p className="text-[13px] font-semibold text-[#111827] dark:text-white">
              Agent Pipeline Trace
            </p>
            {lastMetrics ? (
              <div className="space-y-2 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#6B7280] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                    STT Input
                  </span>
                  <span className="font-mono tabular-nums">
                    {lastMetrics.sttMs > 0 ? `${lastMetrics.sttMs}ms (Audio)` : 'Text (0ms)'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6B7280] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                    Context &amp; RAG
                  </span>
                  <span className="font-mono tabular-nums">
                    Mem:{lastMetrics.trace.memoryCount} · KB:{lastMetrics.trace.kbHitsCount} · Spk:
                    {lastMetrics.trace.speakerCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6B7280] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                    LLM &amp; MCP
                  </span>
                  <span className="font-mono tabular-nums">
                    {lastMetrics.trace.llmMs}ms {lastMetrics.trace.mcpUsed ? '(MCP)' : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6B7280] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                    TTS Synthesis
                  </span>
                  <span className="font-mono tabular-nums">
                    {lastMetrics.ttsMs > 0 ? `${lastMetrics.ttsMs}ms` : autoPlayTts ? 'Ready' : 'Off'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[12px] text-[#6B7280]">
                Run a turn to inspect live STT, RAG, LLM, MCP, and TTS timings.
              </p>
            )}
          </div>

          {/* IoT GPIO Actuators State */}
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-[#111827] dark:text-white">
                IoT GPIO Pins
              </p>
              <span className="text-[11px] text-[#6B7280]">
                {selectedDevice ? selectedDevice.name : 'Virtual Pin Map'}
              </span>
            </div>
            <div className="space-y-2">
              {activeIotPins.map((pin) => {
                const devState = selectedDevice?.iotState?.[pin.name];
                const virtState = virtualIotState[pin.name];
                const currentVal = devState?.value ?? virtState?.value ?? 0;
                const isOn = currentVal > 0;
                return (
                  <div
                    key={pin.name}
                    className="flex items-center justify-between rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] px-3 py-2"
                  >
                    <div>
                      <p className="text-[12.5px] font-mono font-medium text-[#111827] dark:text-white">
                        {pin.name} (GPIO {pin.gpio})
                      </p>
                      <p className="text-[11px] text-[#6B7280]">
                        {isOn ? 'HIGH (ON)' : 'LOW (OFF)'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleManualGpioToggle(pin.name, pin.gpio, currentVal)}
                      className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1 ${
                        isOn
                          ? 'bg-[#16A34A] text-white'
                          : 'bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] text-[#374151] dark:text-[#E2E8F0]'
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      <span>{isOn ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
