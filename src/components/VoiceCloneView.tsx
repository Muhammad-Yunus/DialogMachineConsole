import { useState, useEffect, useRef } from 'react';
import {
  Plus,
  FileAudio,
  Play,
  Square,
  Trash2,
  Mic,
  Upload,
  X,
  Loader2,
  Check,
  Volume2,
} from 'lucide-react';
import type { ClonedVoice } from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { UI_STRINGS } from '../lib/i18n.ts';
import { apiRequest, playWavBase64, stopPlayingAudio } from '../lib/api.ts';
import { uploadVoiceSamplePresigned } from '../lib/presignedUpload.ts';

interface VoiceCloneViewProps {
  clonedVoices: ClonedVoice[];
  language: UiLanguage;
  onChanged: () => Promise<void>;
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

const RECOMMENDED_SAMPLE_SECONDS = 15;

export function VoiceCloneView({
  clonedVoices,
  language,
  onChanged,
}: VoiceCloneViewProps) {
  const t = UI_STRINGS[language];
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [voiceLang, setVoiceLang] = useState('Indonesian');
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');
  const [baseVoice, setBaseVoice] = useState('Charon');
  const [stylePrompt, setStylePrompt] = useState('');
  const [sampleBase64, setSampleBase64] = useState<string | null>(null);
  const [sampleMime, setSampleMime] = useState<string | null>(null);
  const [sampleFilename, setSampleFilename] = useState<string | null>(null);
  const [sampleDurationSec, setSampleDurationSec] = useState<number | null>(null);
  const [playingSample, setPlayingSample] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [spectrumBars, setSpectrumBars] = useState<number[]>(() => Array(24).fill(0.14));
  const [saving, setSaving] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const discardRecordingRef = useRef(false);
  const recordedSecondsRef = useRef(0);
  const sampleAudioElRef = useRef<HTMLAudioElement | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const formatElapsed = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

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
    setSpectrumBars(Array(24).fill(0.14));
  };

  const stopLocalSamplePlayback = () => {
    if (sampleAudioElRef.current) {
      sampleAudioElRef.current.pause();
      sampleAudioElRef.current = null;
    }
    setPlayingSample(false);
  };

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      stopLocalSamplePlayback();
      stopPlayingAudio();
    };
  }, []);

  const handleFileUpload = (file: File) => {
    stopLocalSamplePlayback();
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      const cleanMime = (file.type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      setSampleBase64(base64);
      setSampleMime(cleanMime);
      setSampleFilename(file.name);
      setSampleDurationSec(null);
    };
    reader.readAsDataURL(file);
  };

  const handleStopAndSaveSample = () => {
    if (recording && recorderRef.current) {
      discardRecordingRef.current = false;
      recorderRef.current.stop();
      setRecording(false);
    }
  };

  const handleCancelRecording = () => {
    if (recording && recorderRef.current) {
      discardRecordingRef.current = true;
      recorderRef.current.stop();
      setRecording(false);
    } else {
      cleanupRecordingResources();
      setRecording(false);
    }
  };

  const handleToggleRecord = async () => {
    if (recording) {
      handleStopAndSaveSample();
      return;
    }
    stopLocalSamplePlayback();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      discardRecordingRef.current = false;

      // Setup live Web Audio frequency spectrum analyzer
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioContextRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const barCount = 24;
      let lastUpdate = 0;

      const tickSpectrum = (now: number) => {
        if (!audioContextRef.current) return;
        if (now - lastUpdate >= 55) {
          lastUpdate = now;
          analyser.getByteFrequencyData(dataArray);
          const nextBars: number[] = [];
          for (let i = 0; i < barCount; i++) {
            const binIdx = Math.min(
              dataArray.length - 1,
              Math.floor((i * dataArray.length) / barCount)
            );
            const raw = dataArray[binIdx] / 255;
            nextBars.push(Math.max(0.14, Math.min(1, raw * 1.35 + (raw > 0.05 ? 0.08 : 0))));
          }
          setSpectrumBars(nextBars);
        }
        analyserRafRef.current = requestAnimationFrame(tickSpectrum);
      };
      analyserRafRef.current = requestAnimationFrame(tickSpectrum);

      const startedAt = Date.now();
      recordedSecondsRef.current = 0;
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        recordedSecondsRef.current = secs;
        setRecordingSeconds(secs);
      }, 250);

      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const shouldDiscard = discardRecordingRef.current;
        const capturedSec = recordedSecondsRef.current;
        const cleanMime = (rec.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: cleanMime });
        cleanupRecordingResources();
        if (shouldDiscard || blob.size === 0) {
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          setSampleBase64(dataUrl.split(',')[1] || '');
          setSampleMime(cleanMime);
          setSampleFilename(`mic-voice-sample-${formatElapsed(capturedSec)}.webm`);
          setSampleDurationSec(capturedSec);
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch (err) {
      cleanupRecordingResources();
      setError(err instanceof Error ? err.message : 'Microphone access denied.');
    }
  };

  const handlePlayCapturedSample = () => {
    if (!sampleBase64 || !sampleMime) return;
    if (playingSample) {
      stopLocalSamplePlayback();
      return;
    }
    const audio = new Audio(`data:${sampleMime};base64,${sampleBase64}`);
    sampleAudioElRef.current = audio;
    setPlayingSample(true);
    audio.onended = () => {
      sampleAudioElRef.current = null;
      setPlayingSample(false);
    };
    audio.onerror = () => {
      sampleAudioElRef.current = null;
      setPlayingSample(false);
    };
    void audio.play().catch(() => {
      setPlayingSample(false);
    });
  };

  const handleCloseModal = () => {
    if (recording) {
      handleCancelRecording();
    }
    stopLocalSamplePlayback();
    setModalOpen(false);
  };

  const handleCreate = async () => {
    if (recording) {
      setError('Finish or cancel recording before saving.');
      return;
    }
    if (!name.trim()) {
      setError('Voice name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let voiceId: string | undefined;
      let sampleStorageKey: string | undefined;
      if (sampleBase64 && sampleMime) {
        const uploaded = await uploadVoiceSamplePresigned({
          base64Data: sampleBase64,
          mimeType: sampleMime,
        });
        voiceId = uploaded.voiceId;
        sampleStorageKey = uploaded.storageKey;
      }

      await apiRequest('/api/voices/clone', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          language: voiceLang,
          gender,
          baseVoice,
          stylePrompt: stylePrompt.trim(),
          voiceId,
          sampleStorageKey,
          sampleMimeType: sampleMime,
        }),
      });
      await onChanged();
      stopLocalSamplePlayback();
      setModalOpen(false);
      setName('');
      setStylePrompt('');
      setSampleBase64(null);
      setSampleMime(null);
      setSampleFilename(null);
      setSampleDurationSec(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create voice clone.');
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async (voice: ClonedVoice) => {
    if (playingId === voice.id) {
      stopPlayingAudio();
      setPlayingId(null);
      return;
    }
    setPlayingId(voice.id);
    try {
      const text =
        voice.language === 'Indonesian'
          ? `Halo, ini adalah pratinjau suara kloning ${voice.name} di DialogMachine.`
          : `Hello, this is a voice synthesis preview for ${voice.name} on DialogMachine.`;
      const res = await apiRequest<{ wavBase64: string; mimeType: string }>('/api/voices/preview', {
        method: 'POST',
        body: JSON.stringify({ voiceId: voice.id, text }),
      });
      await playWavBase64(res.wavBase64, res.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview playback failed.');
    } finally {
      setPlayingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/voices/${id}`, { method: 'DELETE' });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete voice.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header matching Screenshot 9 */}
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-display text-[22px] font-semibold text-[#111827] dark:text-white">
          {t.voiceClone}
        </h1>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t.addVoice}</span>
        </button>
      </div>

      {/* Empty State or Populated Voice Cards (Screenshot 9) */}
      {clonedVoices.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl py-16 px-6 flex flex-col items-center justify-center text-center shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <FileAudio className="w-9 h-9 text-[#6B7280] dark:text-[#94A3B8] stroke-[1.5]" />
          <p className="mt-3 text-[13.5px] text-[#6B7280] dark:text-[#94A3B8]">
            {t.noClonedVoices}
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-4 h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium"
          >
            {t.addYourVoice}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {clonedVoices.map((v) => (
            <div
              key={v.id}
              className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white">
                      {v.name}
                    </h3>
                    <p className="text-[12px] text-[#6B7280] mt-0.5">
                      {v.language} · {v.gender} · Base: {v.baseVoice}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(v.id)}
                    className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                    title="Delete voice"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <p className="mt-3 text-[12.5px] text-[#4B5563] dark:text-[#CBD5E1] line-clamp-3">
                  {v.stylePrompt}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handlePreview(v)}
                className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[13px] font-medium text-[#111827] dark:text-white flex items-center justify-center gap-2"
              >
                {playingId === v.id ? (
                  <>
                    <Square className="w-3.5 h-3.5 text-[#1677FF] fill-[#1677FF]" />
                    <span>Stop Preview</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Preview Cloned Voice</span>
                  </>
                )}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Add Voice Cloning Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[540px] shadow-xl">
            <div className="px-6 py-4 flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937]">
              <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
                Clone / Design Voice Persona
              </h2>
              <button
                type="button"
                onClick={handleCloseModal}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {error && (
                <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3 py-2 text-[12.5px] text-[#DC2626]">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                  Voice Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Pak Budi Hardware Lab"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Language
                  </label>
                  <select
                    value={voiceLang}
                    onChange={(e) => setVoiceLang(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                  >
                    <option value="Indonesian">Indonesian</option>
                    <option value="English">English</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Gender
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => {
                      const g = e.target.value as 'Male' | 'Female';
                      setGender(g);
                      setBaseVoice(g === 'Female' ? 'Kore' : 'Charon');
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Base Timbre
                  </label>
                  <select
                    value={baseVoice}
                    onChange={(e) => setBaseVoice(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                  >
                    <option value="Charon">Charon</option>
                    <option value="Fenrir">Fenrir</option>
                    <option value="Puck">Puck</option>
                    <option value="Kore">Kore</option>
                    <option value="Zephyr">Zephyr</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1.5">
                  Reference Audio Sample (Analyzed via Gemini Audio + Voice Design TTS)
                </label>

                {recording ? (
                  <div className="rounded-xl border border-[#FCA5A5] dark:border-[#7F1D1D] bg-[#FEF2F2]/60 dark:bg-[#7F1D1D]/15 p-3 space-y-2.5">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleCancelRecording}
                        title="Discard voice sample recording"
                        className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FCA5A5] flex items-center gap-1.5 text-[12px] font-medium shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Cancel</span>
                      </button>

                      <div className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#0F172A] border border-[#FCA5A5] dark:border-[#7F1D1D] flex items-center gap-3 overflow-hidden">
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-pulse" />
                          <span className="text-[12.5px] font-mono font-semibold text-[#DC2626] dark:text-[#FCA5A5] tabular-nums">
                            {formatElapsed(recordingSeconds)}
                          </span>
                          <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                            / {formatElapsed(RECOMMENDED_SAMPLE_SECONDS)}
                          </span>
                        </div>

                        {/* WhatsApp-style Live Audio Spectrum */}
                        <div
                          className="flex-1 h-6 flex items-center justify-between gap-[2px] sm:gap-[3px]"
                          aria-label="Live microphone voice sample waveform"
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
                        onClick={handleStopAndSaveSample}
                        className="h-9 px-3.5 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[12.5px] font-medium flex items-center gap-1.5 shrink-0 transition-colors"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Use Sample</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#6B7280] dark:text-[#94A3B8] px-0.5">
                      <span>Speak naturally into your microphone...</span>
                      <span className="font-mono tabular-nums">
                        {recordingSeconds < RECOMMENDED_SAMPLE_SECONDS
                          ? `Target ETA: ${formatElapsed(RECOMMENDED_SAMPLE_SECONDS - recordingSeconds)} left`
                          : 'Optimal sample duration reached'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleToggleRecord}
                      className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[12.5px] font-medium flex items-center gap-1.5"
                    >
                      <Mic className="w-3.5 h-3.5 text-[#1677FF]" />
                      <span>Record Sample</span>
                    </button>

                    <label className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Audio</span>
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileUpload(f);
                        }}
                      />
                    </label>
                  </div>
                )}

                {sampleFilename && !recording && (
                  <div className="mt-2 rounded-lg border border-[#BBF7D0] dark:border-[#064E3B] bg-[#F0FDF4] dark:bg-[#064E3B]/20 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[#15803D] dark:text-[#6EE7B7] truncate">
                        {sampleFilename}
                        {sampleDurationSec !== null ? ` (${formatElapsed(sampleDurationSec)})` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handlePlayCapturedSample}
                        className="h-7 px-2.5 rounded border border-[#86EFAC] dark:border-[#047857] bg-white dark:bg-[#0F172A] text-[11.5px] font-medium text-[#15803D] dark:text-[#6EE7B7] inline-flex items-center gap-1"
                      >
                        {playingSample ? (
                          <>
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Listen</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          stopLocalSamplePlayback();
                          setSampleBase64(null);
                          setSampleMime(null);
                          setSampleFilename(null);
                          setSampleDurationSec(null);
                        }}
                        title="Remove captured sample"
                        className="p-1 text-[#6B7280] hover:text-[#DC2626]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                  Voice Style Notes (Optional)
                </label>
                <textarea
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  rows={3}
                  placeholder="Warm Indonesian mentor tone, clear articulation, steady cadence..."
                  className="w-full p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                />
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-[#F1F5F9] dark:border-[#1F2937] flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCloseModal}
                className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || recording}
                onClick={handleCreate}
                className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-60 text-white text-[13px] font-medium flex items-center gap-1.5"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{saving ? 'Cloning...' : 'Save Voice'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
