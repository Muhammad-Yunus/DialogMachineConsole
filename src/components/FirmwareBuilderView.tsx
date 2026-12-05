import { useState, useEffect, useRef } from 'react';
import {
  Plus,
  History,
  Box,
  Download,
  ChevronDown,
  MoreHorizontal,
  X,
  Code2,
  Cpu,
  Terminal,
  Trash2,
  Copy,
  Check,
  Loader2,
  Palette,
} from 'lucide-react';
import type {
  CompiledDisplayAsset,
  Device,
  DisplayLayout,
  DisplayModelTarget,
  FirmwareBuild,
  HardwareConfig,
} from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { UI_STRINGS } from '../lib/i18n.ts';
import { apiRequest, downloadProtectedFile } from '../lib/api.ts';
import {
  DEFAULT_RUNTIME_VARS,
  loadAssetImagesForSpec,
  renderDisplaySpecToCanvas,
} from '../lib/displayRenderer.ts';

interface FirmwareBuilderViewProps {
  builds: FirmwareBuild[];
  devices: Device[];
  displayLayouts: DisplayLayout[];
  preselectedLayoutRequest?: {
    model: DisplayModelTarget;
    layoutId: string;
    nonce: number;
  } | null;
  language: UiLanguage;
  onChanged: () => Promise<void>;
  onOpenDisplayDesigner?: () => void;
}

type ModalTab = 'basics' | 'display' | 'audio';

const BOARD_PRESETS = [
  {
    id: 'bread-compact-wifi',
    name: 'Bread Compact Wi-Fi (ESP32-S3 + INMP441 + PCM5102A)',
  },
  {
    id: 'esp32-s3-devkitc-1',
    name: 'ESP32-S3-DevKitC-1 N16R8',
  },
  {
    id: 'm5stack-cardputer-v11',
    name: 'M5Stack Cardputer v1.1',
  },
];

export function FirmwareBuilderView({
  builds,
  devices,
  displayLayouts,
  preselectedLayoutRequest,
  language,
  onChanged,
  onOpenDisplayDesigner,
}: FirmwareBuilderViewProps) {
  const t = UI_STRINGS[language];

  // Build Firmware Modal state
  const [buildModalOpen, setBuildModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<ModalTab>('basics');
  const [boardType, setBoardType] = useState(BOARD_PRESETS[0].name);
  const [boardId, setBoardId] = useState(BOARD_PRESETS[0].id);
  const [displayModel, setDisplayModel] = useState<HardwareConfig['display']['model']>('ST7735_128x128');
  const [selectedDisplayLayoutId, setSelectedDisplayLayoutId] = useState<string>('');
  const [firmwareLanguage, setFirmwareLanguage] = useState('Indonesian');
  const [wakeWord, setWakeWord] = useState('No wake word');
  const [targetDeviceId, setTargetDeviceId] = useState('');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');

  // Hardware GPIO config (INMP441, PCM5102A, ST7735 1.44" 128x128 / OLED 128x64)
  const [micBclk, setMicBclk] = useState(4);
  const [micWs, setMicWs] = useState(5);
  const [micSd, setMicSd] = useState(6);
  const [dacBclk, setDacBclk] = useState(15);
  const [dacLrck, setDacLrck] = useState(16);
  const [dacDout, setDacDout] = useState(17);

  // ST7735 SPI pins
  const [tftMosi, setTftMosi] = useState(11);
  const [tftSclk, setTftSclk] = useState(12);
  const [tftCs, setTftCs] = useState(10);
  const [tftDc, setTftDc] = useState(9);
  const [tftRst, setTftRst] = useState(13);
  const [tftBl, setTftBl] = useState(21);

  // OLED I2C pins
  const [oledSda, setOledSda] = useState(8);
  const [oledScl, setOledScl] = useState(9);
  const [oledAddr, setOledAddr] = useState('0x3C');

  const [pttPin, setPttPin] = useState(0);
  const [ledPin, setLedPin] = useState(48);
  const [relayPin, setRelayPin] = useState(14);

  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Build detail / Download menu / Flash guide modal
  const [downloadMenuBuildId, setDownloadMenuBuildId] = useState<string | null>(null);
  const [moreMenuBuildId, setMoreMenuBuildId] = useState<string | null>(null);
  const [inspectBuild, setInspectBuild] = useState<FirmwareBuild | null>(null);
  const [inspectTab, setInspectTab] = useState<'log' | 'ino' | 'config' | 'ui'>('log');
  const [loadingArtifacts, setLoadingArtifacts] = useState(false);
  const [flashBuild, setFlashBuild] = useState<FirmwareBuild | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const assetImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const actionsAreaRef = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    if (!downloadMenuBuildId && !moreMenuBuildId) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (actionsAreaRef.current && !actionsAreaRef.current.contains(e.target as Node)) {
        setDownloadMenuBuildId(null);
        setMoreMenuBuildId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDownloadMenuBuildId(null);
        setMoreMenuBuildId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [downloadMenuBuildId, moreMenuBuildId]);

  useEffect(() => {
    if (preselectedLayoutRequest) {
      setDisplayModel(preselectedLayoutRequest.model);
      setSelectedDisplayLayoutId(preselectedLayoutRequest.layoutId);
      setModalTab('display');
      setBuildModalOpen(true);
    }
  }, [preselectedLayoutRequest?.nonce]);

  const activeSelectedLayout =
    displayLayouts.find((l) => l.id === selectedDisplayLayoutId) || null;

  useEffect(() => {
    if (!buildModalOpen || !activeSelectedLayout || !previewCanvasRef.current) return;
    let cancelled = false;
    const draw = () => {
      if (cancelled || !previewCanvasRef.current) return;
      renderDisplaySpecToCanvas(
        previewCanvasRef.current,
        activeSelectedLayout.displayModel,
        activeSelectedLayout.spec,
        DEFAULT_RUNTIME_VARS,
        assetImagesRef.current
      );
    };
    draw();
    void loadAssetImagesForSpec(activeSelectedLayout.spec, assetImagesRef.current, async (key) => {
      const res = await apiRequest<{ asset: CompiledDisplayAsset }>(
        `/api/display-assets/load?key=${encodeURIComponent(key)}`
      );
      return res.asset;
    }).then((changed) => {
      if (changed) draw();
    });
    return () => {
      cancelled = true;
    };
  }, [buildModalOpen, modalTab, activeSelectedLayout]);

  const openInspectBuild = async (build: FirmwareBuild) => {
    setInspectTab('log');
    setInspectBuild(build);
    if (build.sourceCode && build.configHeader && build.uiHeader && build.buildLog) {
      return;
    }
    setLoadingArtifacts(true);
    try {
      const artifacts = await apiRequest<{
        sourceCode: string;
        configHeader: string;
        uiHeader?: string;
        buildLog: string;
      }>(`/api/firmware/builds/${build.id}/artifacts`);
      setInspectBuild((prev) => (prev && prev.id === build.id ? { ...prev, ...artifacts } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load build artifacts from RustFS.');
    } finally {
      setLoadingArtifacts(false);
    }
  };

  const handleBuildFirmware = async () => {
    setBuilding(true);
    setError(null);
    try {
      const hardwareConfig: HardwareConfig = {
        mic: {
          model: 'INMP441',
          bclkPin: micBclk,
          wsPin: micWs,
          sdPin: micSd,
          sampleRate: 16000,
        },
        dac: {
          model: 'PCM5102A',
          bclkPin: dacBclk,
          lrckPin: dacLrck,
          doutPin: dacDout,
          sampleRate: 24000,
        },
        display: {
          model: displayModel,
          mosiPin: tftMosi,
          sclkPin: tftSclk,
          csPin: tftCs,
          dcPin: tftDc,
          rstPin: tftRst,
          blPin: tftBl,
          sdaPin: oledSda,
          sclPin: oledScl,
          i2cAddress: oledAddr,
        },
        pttPin,
        ledPin,
        iotPins: [
          { name: 'relay_1', gpio: relayPin, type: 'digital_out' },
        ],
      };

      const res = await apiRequest<{ build: FirmwareBuild }>('/api/firmware/builds', {
        method: 'POST',
        body: JSON.stringify({
          boardType: boardType.split(' (')[0],
          boardId,
          displayModel,
          displayLayoutId: selectedDisplayLayoutId || null,
          firmwareLanguage,
          wakeWord,
          deviceId: targetDeviceId || null,
          wifiSsid,
          wifiPassword,
          hardwareConfig,
        }),
      });
      await onChanged();
      setBuildModalOpen(false);
      setInspectBuild(res.build);
      setInspectTab('log');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Firmware build failed.');
    } finally {
      setBuilding(false);
    }
  };

  const handleDeleteBuild = async (id: string) => {
    try {
      await apiRequest(`/api/firmware/builds/${id}`, { method: 'DELETE' });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete build.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header matching Screenshots 15 & 16 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold text-[#111827] dark:text-white">
            {t.firmwareBuilder}
          </h1>
          <p className="text-[13px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
            Choose a board, language, and wake word to build ESP32-S3 Arduino firmware with ESP32-HTTP-Client JWT auth.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setModalTab('basics');
            setBuildModalOpen(true);
          }}
          className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{t.buildFirmware}</span>
        </button>
      </div>

      {/* Build history Card (Screenshots 15 & 16) */}
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] dark:border-[#1F2937] flex items-center gap-2">
          <History className="w-4 h-4 text-[#374151] dark:text-[#CBD5E1]" />
          <h2 className="text-[14px] font-semibold text-[#111827] dark:text-white">
            {t.buildHistory}
          </h2>
        </div>

        {builds.length === 0 ? (
          <div className="py-16 px-6 flex flex-col items-center justify-center text-center">
            <Box className="w-8 h-8 text-[#6B7280] dark:text-[#94A3B8] stroke-[1.5]" />
            <p className="mt-2.5 text-[13.5px] text-[#6B7280] dark:text-[#94A3B8]">
              {t.noBuildsYet}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto lg:overflow-visible">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] dark:border-[#1F2937] text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                  <th className="py-3 px-5">Board type</th>
                  <th className="py-3 px-4">Firmware version</th>
                  <th className="py-3 px-4">Parameters</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Created at</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody ref={actionsAreaRef}>
                {builds.map((b) => (
                  <tr
                    key={b.id}
                    className="border-t border-[#F1F5F9] dark:border-[#1F2937] text-[13px]"
                  >
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-[#111827] dark:text-white">
                        {b.boardType}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280] font-mono">{b.boardId}</p>
                    </td>
                    <td className="py-3.5 px-4 tabular-nums">
                      <p className="font-medium text-[#111827] dark:text-white">
                        {b.firmwareVersion}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280] font-mono">
                        commit {b.commitHash}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="text-[#111827] dark:text-white">
                        {b.firmwareLanguage} · {b.wakeWord}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280]">
                        {b.displayModel} · INMP441 + PCM5102A
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2.5 py-0.5 rounded text-[11.5px] font-medium ${
                          b.status === 'Completed'
                            ? 'bg-[#DCFCE7] dark:bg-[#064E3B]/50 text-[#15803D] dark:text-[#6EE7B7]'
                            : 'bg-[#FEE2E2] text-[#DC2626]'
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 tabular-nums">
                      <p className="text-[#111827] dark:text-white">
                        {new Date(b.createdAt).toLocaleString()}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280]">
                        Build time {b.buildDurationMs}ms
                      </p>
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2 relative">
                        <button
                          type="button"
                          onClick={() => setFlashBuild(b)}
                          className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] inline-flex items-center gap-1.5"
                        >
                          <Cpu className="w-3.5 h-3.5" />
                          <span>Flash</span>
                        </button>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuBuildId(null);
                              setDownloadMenuBuildId((cur) => (cur === b.id ? null : b.id));
                            }}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12px] font-medium hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                          {downloadMenuBuildId === b.id && (
                            <>
                              <div
                                className="lg:hidden fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px]"
                                onClick={() => setDownloadMenuBuildId(null)}
                              />
                              <div className="fixed inset-x-4 bottom-4 z-50 rounded-2xl p-1.5 lg:p-1 lg:inset-auto lg:absolute lg:right-0 lg:top-full lg:mt-1.5 lg:w-56 lg:rounded-xl lg:z-40 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] shadow-xl">
                                <div className="lg:hidden px-3 py-2 text-[11.5px] font-semibold text-[#6B7280] border-b border-[#F1F5F9] dark:border-[#334155] mb-1">
                                  Download Firmware Artifacts
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDownloadMenuBuildId(null);
                                    void downloadProtectedFile(
                                      `/api/firmware/builds/${b.id}/download?format=zip`,
                                      `dialogmachine-${b.boardId}-v${b.firmwareVersion}.zip`
                                    );
                                  }}
                                  className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                                >
                                  Full Arduino Project (.zip)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDownloadMenuBuildId(null);
                                    void downloadProtectedFile(
                                      `/api/firmware/builds/${b.id}/download?format=ino`,
                                      `DialogMachine_${b.boardId}.ino`
                                    );
                                  }}
                                  className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                                >
                                  Arduino Sketch (.ino)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDownloadMenuBuildId(null);
                                    void downloadProtectedFile(
                                      `/api/firmware/builds/${b.id}/download?format=config`,
                                      'config.h'
                                    );
                                  }}
                                  className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                                >
                                  Header &amp; JWT (config.h)
                                </button>
                                {b.uiHeaderStorageKey && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDownloadMenuBuildId(null);
                                      void downloadProtectedFile(
                                        `/api/firmware/builds/${b.id}/download?format=ui`,
                                        'ui_layout.h'
                                      );
                                    }}
                                    className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                                  >
                                    Display UI (ui_layout.h)
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setDownloadMenuBuildId(null);
                              setMoreMenuBuildId((cur) => (cur === b.id ? null : b.id));
                            }}
                            className="w-8 h-8 rounded-lg border border-[#1677FF] text-[#1677FF] flex items-center justify-center hover:bg-[#EFF6FF]"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                          {moreMenuBuildId === b.id && (
                            <>
                              <div
                                className="lg:hidden fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px]"
                                onClick={() => setMoreMenuBuildId(null)}
                              />
                              <div className="fixed inset-x-4 bottom-4 z-50 rounded-2xl p-1.5 lg:p-1 lg:inset-auto lg:absolute lg:right-0 lg:top-full lg:mt-1.5 lg:w-48 lg:rounded-xl lg:z-40 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] shadow-xl">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMoreMenuBuildId(null);
                                    void openInspectBuild(b);
                                  }}
                                  className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg flex items-center gap-2 hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                                >
                                  <Terminal className="w-3.5 h-3.5" />
                                  <span>Logs &amp; Source</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMoreMenuBuildId(null);
                                    void handleDeleteBuild(b.id);
                                  }}
                                  className="w-full px-3 py-2 text-left text-[12.5px] rounded-lg text-[#DC2626] flex items-center gap-2 hover:bg-[#FEF2F2]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete Build</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Build Firmware Modal (Screenshot 17) */}
      {buildModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[680px] max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 flex items-start justify-between">
              <div>
                <h2 className="font-display text-[17px] font-semibold text-[#111827] dark:text-white">
                  Build Firmware
                </h2>
                <p className="text-[12.5px] text-[#6B7280] mt-1">
                  Arduino Framework · ESP32-S3 · ESP32-HTTP-Client with Device JWT Auth.
                  <br />
                  Firmware version : <span className="tabular-nums font-medium">2.6.0</span>{' '}
                  Hardware stack :{' '}
                  <span className="text-[#1677FF] font-mono">INMP441 + PCM5102A</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBuildModalOpen(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pb-5 overflow-y-auto flex-1 space-y-4">
              {/* 3 Tabs matching Screenshot 17 */}
              <div className="grid grid-cols-3 bg-[#F3F4F6] dark:bg-[#1F2937] p-1 rounded-lg">
                {(
                  [
                    { id: 'basics', label: 'Basics' },
                    { id: 'display', label: 'Display & GPIO' },
                    { id: 'audio', label: 'Audio & setup' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setModalTab(tab.id)}
                    className={`py-1.5 rounded-md text-[13px] transition-colors ${
                      modalTab === tab.id
                        ? 'bg-white dark:bg-[#111827] text-[#111827] dark:text-white font-medium shadow-xs'
                        : 'text-[#6B7280] dark:text-[#94A3B8]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {error && (
                <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-3.5 py-2 text-[12.5px] text-[#DC2626]">
                  {error}
                </div>
              )}

              {modalTab === 'basics' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Chip model
                    </label>
                    <select
                      value="ESP32-S3"
                      disabled
                      className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[13px]"
                    >
                      <option value="ESP32-S3">ESP32-S3 (Arduino Target)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Board type
                    </label>
                    <select
                      value={boardId}
                      onChange={(e) => {
                        const preset = BOARD_PRESETS.find((p) => p.id === e.target.value);
                        setBoardId(e.target.value);
                        if (preset) setBoardType(preset.name);
                      }}
                      className="w-full h-10 px-3 rounded-lg border border-[#1677FF] bg-white dark:bg-[#0F172A] text-[13px] focus:outline-none"
                    >
                      {BOARD_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-[#6B7280]">
                      Generates Arduino sketch with ESP32-HTTP-Client &amp; JWT bearer auth.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Board ID
                    </label>
                    <input
                      type="text"
                      value={boardId}
                      onChange={(e) => setBoardId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Display model
                    </label>
                    <select
                      value={displayModel}
                      onChange={(e) =>
                        setDisplayModel(e.target.value as HardwareConfig['display']['model'])
                      }
                      className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                    >
                      <option value="ST7735_128x128">ST7735 1.44&quot; LCD 128x128 (SPI)</option>
                      <option value="SSD1306_128x64">SSD1306 OLED 128x64 (I2C)</option>
                      <option value="SH1106_128x64">SH1106 OLED 128x64 (I2C)</option>
                      <option value="SSD1306_128x32">SSD1306 OLED 128x32 (I2C)</option>
                      <option value="NONE">No Display (Headless)</option>
                    </select>
                    <p className="mt-1 text-[11px] text-[#6B7280]">
                      Select the driver that matches your wired display.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Firmware language
                    </label>
                    <select
                      value={firmwareLanguage}
                      onChange={(e) => setFirmwareLanguage(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                    >
                      <option value="Indonesian">Indonesian</option>
                      <option value="English">English</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-semibold text-[#111827] dark:text-white mb-1.5">
                      Wake word
                    </label>
                    <select
                      value={wakeWord}
                      onChange={(e) => setWakeWord(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                    >
                      <option value="No wake word">No wake word (Push-to-Talk)</option>
                      <option value="Hi DialogMachine">Hi DialogMachine</option>
                      <option value="Halo Asisten">Halo Asisten</option>
                    </select>
                  </div>
                </div>
              )}

              {modalTab === 'display' && (
                <div className="space-y-4">
                  {/* Custom Display UI Layout Binding */}
                  {displayModel !== 'NONE' && (
                    <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 bg-[#F8FAFC] dark:bg-[#0F172A] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[13px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
                            <Palette className="w-4 h-4 text-[#1677FF]" />
                            <span>Compiled Display UI Layout (ui_layout.h)</span>
                          </p>
                          <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                            Embeds your visual layout, variable bindings &amp; PROGMEM bitmaps directly into ESP32-S3 firmware.
                          </p>
                        </div>
                        {onOpenDisplayDesigner && (
                          <button
                            type="button"
                            onClick={() => {
                              setBuildModalOpen(false);
                              onOpenDisplayDesigner();
                            }}
                            className="text-[12px] font-medium text-[#1677FF] hover:underline whitespace-nowrap shrink-0"
                          >
                            Open Designer
                          </button>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                        <select
                          value={selectedDisplayLayoutId}
                          onChange={(e) => setSelectedDisplayLayoutId(e.target.value)}
                          className="flex-1 w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                        >
                          <option value="">Built-in Default DialogMachine UI</option>
                          {displayLayouts.map((lay) => (
                            <option key={lay.id} value={lay.id}>
                              {lay.name} ({lay.displayModel})
                            </option>
                          ))}
                        </select>

                        {activeSelectedLayout && (
                          <canvas
                            ref={previewCanvasRef}
                            width={128}
                            height={activeSelectedLayout.displayModel === 'SSD1306_128x32' ? 32 : activeSelectedLayout.displayModel === 'ST7735_128x128' ? 128 : 64}
                            className={`rounded border border-[#334155] bg-black [image-rendering:pixelated] shrink-0 ${
                              activeSelectedLayout.displayModel === 'ST7735_128x128'
                                ? 'w-16 h-16'
                                : activeSelectedLayout.displayModel === 'SSD1306_128x32'
                                  ? 'w-24 h-6'
                                  : 'w-24 h-12'
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {displayModel === 'ST7735_128x128' ? (
                    <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 space-y-3">
                      <p className="text-[13px] font-semibold text-[#111827] dark:text-white">
                        ST7735 1.44&quot; 128x128 SPI Pinout (ESP32-S3)
                      </p>
                      <div className="grid grid-cols-3 gap-3">
                        {[
                          { label: 'MOSI (SDA)', val: tftMosi, set: setTftMosi },
                          { label: 'SCLK (SCL)', val: tftSclk, set: setTftSclk },
                          { label: 'CS', val: tftCs, set: setTftCs },
                          { label: 'DC (A0)', val: tftDc, set: setTftDc },
                          { label: 'RST', val: tftRst, set: setTftRst },
                          { label: 'BL (Backlight)', val: tftBl, set: setTftBl },
                        ].map((p) => (
                          <div key={p.label}>
                            <label className="block text-[11.5px] text-[#6B7280] mb-1">
                              {p.label}
                            </label>
                            <input
                              type="number"
                              value={p.val}
                              onChange={(e) => p.set(Number(e.target.value))}
                              className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : displayModel !== 'NONE' ? (
                    <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 space-y-3">
                      <p className="text-[13px] font-semibold text-[#111827] dark:text-white">
                        OLED {displayModel} I2C Pinout (ESP32-S3)
                      </p>
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11.5px] text-[#6B7280] mb-1">I2C SDA</label>
                          <input
                            type="number"
                            value={oledSda}
                            onChange={(e) => setOledSda(Number(e.target.value))}
                            className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#6B7280] mb-1">I2C SCL</label>
                          <input
                            type="number"
                            value={oledScl}
                            onChange={(e) => setOledScl(Number(e.target.value))}
                            className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#6B7280] mb-1">I2C Addr</label>
                          <input
                            type="text"
                            value={oledAddr}
                            onChange={(e) => setOledAddr(e.target.value)}
                            className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11.5px] text-[#6B7280] mb-1">
                        PTT Button GPIO
                      </label>
                      <input
                        type="number"
                        value={pttPin}
                        onChange={(e) => setPttPin(Number(e.target.value))}
                        className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] text-[#6B7280] mb-1">
                        Status LED GPIO
                      </label>
                      <input
                        type="number"
                        value={ledPin}
                        onChange={(e) => setLedPin(Number(e.target.value))}
                        className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] text-[#6B7280] mb-1">
                        IoT Relay_1 GPIO
                      </label>
                      <input
                        type="number"
                        value={relayPin}
                        onChange={(e) => setRelayPin(Number(e.target.value))}
                        className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              {modalTab === 'audio' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-3.5 space-y-2.5">
                      <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white">
                        INMP441 I2S Mic (I2S_NUM_0)
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">BCLK</label>
                          <input
                            type="number"
                            value={micBclk}
                            onChange={(e) => setMicBclk(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">WS</label>
                          <input
                            type="number"
                            value={micWs}
                            onChange={(e) => setMicWs(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">SD</label>
                          <input
                            type="number"
                            value={micSd}
                            onChange={(e) => setMicSd(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-3.5 space-y-2.5">
                      <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white">
                        PCM5102A I2S DAC (I2S_NUM_1)
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">BCK</label>
                          <input
                            type="number"
                            value={dacBclk}
                            onChange={(e) => setDacBclk(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">LCK</label>
                          <input
                            type="number"
                            value={dacLrck}
                            onChange={(e) => setDacLrck(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#6B7280] mb-1">DIN</label>
                          <input
                            type="number"
                            value={dacDout}
                            onChange={(e) => setDacDout(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px] font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                        WiFi SSID (saved into config.h)
                      </label>
                      <input
                        type="text"
                        value={wifiSsid}
                        onChange={(e) => setWifiSsid(e.target.value)}
                        placeholder="YOUR_WIFI_SSID"
                        className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                        WiFi Password
                      </label>
                      <input
                        type="password"
                        value={wifiPassword}
                        onChange={(e) => setWifiPassword(e.target.value)}
                        placeholder="YOUR_WIFI_PASSWORD"
                        className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                        Bind Device JWT Identity
                      </label>
                      <select
                        value={targetDeviceId}
                        onChange={(e) => setTargetDeviceId(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px]"
                      >
                        <option value="">Auto-provision new ESP32-S3 device &amp; JWT</option>
                        {devices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.macAddress})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-between">
              <span className="text-[12px] text-[#6B7280]">
                Target: ESP32-S3 · Arduino HTTPClient
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBuildModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={building}
                  onClick={handleBuildFirmware}
                  className="h-9 px-4 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-60 text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  {building ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Code2 className="w-4 h-4" />
                  )}
                  <span>{building ? 'Building...' : 'Build Firmware'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Build Logs & Generated C++ Source Modal */}
      {inspectBuild && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[820px] max-h-[85vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-between">
              <h3 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white">
                {inspectBuild.boardType} · v{inspectBuild.firmwareVersion} ({inspectBuild.commitHash})
              </h3>
              <button
                type="button"
                onClick={() => setInspectBuild(null)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-3 flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937]">
              <div className="flex gap-4 text-[13px] overflow-x-auto">
                {(
                  [
                    { id: 'log', label: 'Build Log' },
                    { id: 'ino', label: 'DialogMachine_ESP32S3.ino' },
                    { id: 'config', label: 'config.h (JWT & Pins)' },
                    { id: 'ui', label: 'ui_layout.h (Display UI)' },
                  ] as const
                ).map((tItem) => (
                  <button
                    key={tItem.id}
                    type="button"
                    onClick={() => setInspectTab(tItem.id)}
                    className={`pb-2.5 border-b-2 font-medium whitespace-nowrap ${
                      inspectTab === tItem.id
                        ? 'border-[#1677FF] text-[#1677FF]'
                        : 'border-transparent text-[#6B7280]'
                    }`}
                  >
                    {tItem.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={loadingArtifacts}
                onClick={() => {
                  const content =
                    (inspectTab === 'log'
                      ? inspectBuild.buildLog
                      : inspectTab === 'ino'
                        ? inspectBuild.sourceCode
                        : inspectTab === 'ui'
                          ? inspectBuild.uiHeader
                          : inspectBuild.configHeader) || '';
                  navigator.clipboard.writeText(content);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1500);
                }}
                className="mb-2 text-[12px] text-[#1677FF] disabled:opacity-50 flex items-center gap-1"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {loadingArtifacts ? (
                <div className="py-12 flex items-center justify-center gap-2 text-[13px] text-[#6B7280]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1677FF]" />
                  <span>Loading build artifacts from RustFS...</span>
                </div>
              ) : (
                <pre className="rounded-xl bg-[#0F172A] text-[#E2E8F0] p-4 text-[12px] font-mono overflow-x-auto leading-relaxed">
                  {(inspectTab === 'log'
                    ? inspectBuild.buildLog
                    : inspectTab === 'ino'
                      ? inspectBuild.sourceCode
                      : inspectTab === 'ui'
                        ? inspectBuild.uiHeader
                        : inspectBuild.configHeader) || '// No content available.'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Flash Modal */}
      {flashBuild && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[540px] shadow-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
                Flash ESP32-S3 ({flashBuild.boardId})
              </h3>
              <button type="button" onClick={() => setFlashBuild(null)} className="text-[#6B7280]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] text-[#4B5563] dark:text-[#CBD5E1] leading-relaxed">
              Download the complete Arduino / PlatformIO firmware bundle containing{' '}
              <code className="font-mono">DialogMachine_ESP32S3_{flashBuild.boardId}.ino</code>,{' '}
              <code className="font-mono">config.h</code> (with your provisioned Device JWT), and{' '}
              <code className="font-mono">platformio.ini</code>.
            </p>
            <pre className="rounded-xl bg-[#0F172A] text-[#E2E8F0] p-3.5 text-[12px] font-mono overflow-x-auto">
{`# Compile & flash via PlatformIO CLI:
unzip dialogmachine-${flashBuild.boardId}-v${flashBuild.firmwareVersion}.zip
cd DialogMachine_ESP32S3_${flashBuild.boardId}
pio run --target upload`}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFlashBuild(null)}
                className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[13px]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() =>
                  void downloadProtectedFile(
                    `/api/firmware/builds/${flashBuild.id}/download?format=zip`,
                    `dialogmachine-${flashBuild.boardId}-v${flashBuild.firmwareVersion}.zip`
                  )
                }
                className="h-9 px-4 rounded-lg bg-[#1677FF] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Download Project .ZIP</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
