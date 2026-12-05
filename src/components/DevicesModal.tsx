import { useState } from 'react';
import {
  X,
  Plus,
  Palette,
  Unlink,
  KeyRound,
  Copy,
  Check,
  Power,
  Cpu,
} from 'lucide-react';
import type { Agent, Device, DisplayLayout } from '../types.ts';
import { apiRequest, formatRelativeTime, maskMacAddress } from '../lib/api.ts';

interface DevicesModalProps {
  agent: Agent | null;
  allAgents: Agent[];
  devices: Device[];
  displayLayouts?: DisplayLayout[];
  initialShowAddForm?: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function DevicesModal({
  agent,
  allAgents,
  devices,
  displayLayouts = [],
  initialShowAddForm = false,
  onClose,
  onChanged,
}: DevicesModalProps) {
  const [showAddForm, setShowAddForm] = useState(initialShowAddForm);
  const [name, setName] = useState('embedded-edge-node');
  const [boardType, setBoardType] = useState('Embedded Audio Node (INMP441 + PCM5102A)');
  const [macAddress, setMacAddress] = useState('');
  const [targetAgentId, setTargetAgentId] = useState(agent?.id || '');
  const [targetLayoutId, setTargetLayoutId] = useState('');
  const [displayModel, setDisplayModel] = useState<'ST7735_128x128' | 'SSD1306_128x64'>('ST7735_128x128');

  const [issuedJwt, setIssuedJwt] = useState<string | null>(null);
  const [copiedJwt, setCopiedJwt] = useState(false);
  const [iotInspectorDevice, setIotInspectorDevice] = useState<Device | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleDevices = agent
    ? devices.filter((d) => d.agentId === agent.id)
    : devices;

  const generateRandomMac = () => {
    const bytes = Array.from({ length: 6 }, (_, i) => {
      const b = Math.floor(Math.random() * 256);
      return (i === 0 ? (b | 0x02) & 0xfe : b).toString(16).padStart(2, '0');
    });
    setMacAddress(bytes.join(':'));
  };

  const handleLinkNewDevice = async () => {
    setError(null);
    setLoading(true);
    try {
      const hardwareConfig = {
        mic: { model: 'INMP441' as const, bclkPin: 4, wsPin: 5, sdPin: 6, sampleRate: 16000 },
        dac: { model: 'PCM5102A' as const, bclkPin: 15, lrckPin: 16, doutPin: 17, sampleRate: 24000 },
        display:
          displayModel === 'ST7735_128x128'
            ? {
                model: 'ST7735_128x128' as const,
                mosiPin: 11,
                sclkPin: 12,
                csPin: 10,
                dcPin: 9,
                rstPin: 13,
                blPin: 21,
              }
            : {
                model: 'SSD1306_128x64' as const,
                sdaPin: 8,
                sclPin: 9,
                i2cAddress: '0x3C',
              },
        pttPin: 0,
        ledPin: 48,
        iotPins: [
          { name: 'relay_1', gpio: 14, type: 'digital_out' as const },
          { name: 'fan_pwm', gpio: 18, type: 'pwm' as const },
        ],
      };

      const res = await apiRequest<{ device: Device; deviceJwt: string }>('/api/devices', {
        method: 'POST',
        body: JSON.stringify({
          name,
          boardType,
          macAddress,
          agentId: targetAgentId || null,
          displayLayoutId: targetLayoutId || null,
          hardwareConfig,
        }),
      });
      setIssuedJwt(res.deviceJwt);
      setShowAddForm(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register device.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleOta = async (dev: Device) => {
    try {
      await apiRequest(`/api/devices/${dev.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ otaEnabled: !dev.otaEnabled }),
      });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle OTA.');
    }
  };

  const handleUnlink = async (dev: Device) => {
    try {
      await apiRequest(`/api/devices/${dev.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ agentId: null }),
      });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlink device.');
    }
  };

  const handleRotateJwt = async (dev: Device) => {
    try {
      const res = await apiRequest<{ deviceJwt: string }>(`/api/devices/${dev.id}/rotate-jwt`, {
        method: 'POST',
      });
      setIssuedJwt(res.deviceJwt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate device JWT.');
    }
  };

  const handleToggleIotPin = async (dev: Device, pinName: string, gpio: number, currentVal: number) => {
    try {
      const res = await apiRequest<{ device: Device }>(`/api/devices/${dev.id}/iot`, {
        method: 'POST',
        body: JSON.stringify({ pinName, gpio, value: currentVal > 0 ? 0 : 1 }),
      });
      setIotInspectorDevice(res.device);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle IoT GPIO.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl w-full max-w-[820px] max-h-[90vh] flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937]">
          <h2 className="font-display text-[16px] font-semibold text-[#111827] dark:text-white">
            {agent ? `${agent.name} · Devices` : 'Register Embedded Device'}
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

        {/* Body */}
        <div className="px-6 py-4 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#7F1D1D]/20 px-3.5 py-2 text-[12.5px] text-[#DC2626] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {issuedJwt && (
            <div className="rounded-xl border border-[#93C5FD] bg-[#EFF6FF] dark:bg-[#1E3A8A]/20 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[#1E40AF] dark:text-[#93C5FD] flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4" />
                  Device JWT Issued (HTTP-Client Bearer Token)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(issuedJwt);
                    setCopiedJwt(true);
                    setTimeout(() => setCopiedJwt(false), 1800);
                  }}
                  className="text-[12px] font-medium text-[#1677FF] flex items-center gap-1"
                >
                  {copiedJwt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedJwt ? 'Copied' : 'Copy JWT'}
                </button>
              </div>
              <code className="block font-mono text-[11px] break-all bg-white dark:bg-[#0F172A] p-2.5 rounded-lg border border-[#DBEAFE] dark:border-[#334155] text-[#1E293B] dark:text-[#E2E8F0]">
                {issuedJwt}
              </code>
              <p className="text-[11.5px] text-[#475569] dark:text-[#94A3B8]">
                Store this token in <code className="font-mono">config.h</code> as{' '}
                <code className="font-mono">DM_DEVICE_JWT</code>. It is strictly scoped to hardware{' '}
                <code className="font-mono">/api/device/*</code> endpoints.
              </p>
            </div>
          )}

          {showAddForm && (
            <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 bg-[#F8FAFC] dark:bg-[#0F172A] space-y-3">
              <p className="text-[13.5px] font-semibold text-[#111827] dark:text-white">
                Link New Embedded Device
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Device Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    MAC Address
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={macAddress}
                      onChange={(e) => setMacAddress(e.target.value)}
                      placeholder="48:ca:43:11:5a:98"
                      className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px] font-mono"
                    />
                    <button
                      type="button"
                      onClick={generateRandomMac}
                      className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[12px]"
                    >
                      Gen
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Board / Audio Stack
                  </label>
                  <input
                    type="text"
                    value={boardType}
                    onChange={(e) => setBoardType(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Display Hardware
                  </label>
                  <select
                    value={displayModel}
                    onChange={(e) =>
                      setDisplayModel(e.target.value as 'ST7735_128x128' | 'SSD1306_128x64')
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                  >
                    <option value="ST7735_128x128">LCD ST7735 1.44&quot; 128x128 (SPI)</option>
                    <option value="SSD1306_128x64">OLED SSD1306 128x64 (I2C)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Bind to AI Agent
                  </label>
                  <select
                    value={targetAgentId}
                    onChange={(e) => setTargetAgentId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                  >
                    <option value="">Unlinked</option>
                    {allAgents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.language})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                    Display UI Layout
                  </label>
                  <select
                    value={targetLayoutId}
                    onChange={(e) => setTargetLayoutId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[13px]"
                  >
                    <option value="">Built-in Default Layout</option>
                    {displayLayouts.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.displayModel})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[12.5px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleLinkNewDevice}
                  className="h-8 px-3.5 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium"
                >
                  {loading ? 'Provisioning...' : 'Provision Device & JWT'}
                </button>
              </div>
            </div>
          )}

          {/* Devices Table matching Screenshot 6 */}
          <div className="border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] dark:border-[#1F2937] text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                  <th className="py-3 px-4">Devices</th>
                  <th className="py-3 px-4">MAC</th>
                  <th className="py-3 px-4">Firmware</th>
                  <th className="py-3 px-4">Access Agreement</th>
                  <th className="py-3 px-4">Last conversation</th>
                  <th className="py-3 px-4">OTA</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleDevices.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-8 text-center text-[13px] text-[#6B7280] dark:text-[#94A3B8]"
                    >
                      No embedded devices linked yet. Click &quot;+ Link new device&quot; to register hardware.
                    </td>
                  </tr>
                ) : (
                  visibleDevices.map((dev) => (
                    <tr
                      key={dev.id}
                      className="border-t border-[#F1F5F9] dark:border-[#1F2937] text-[13px]"
                    >
                      <td className="py-3 px-4 font-medium text-[#111827] dark:text-white">
                        {dev.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-[12.5px] text-[#6B7280] tabular-nums">
                        {maskMacAddress(dev.macAddress)}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-[#374151] dark:text-[#CBD5E1]">
                        {dev.firmwareVersion}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#F3F4F6] dark:bg-[#1F2937] text-[#4B5563] dark:text-[#CBD5E1] text-[11.5px] font-medium">
                          {dev.accessAgreement}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#6B7280] tabular-nums">
                        {formatRelativeTime(dev.lastConversationAt)}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={dev.otaEnabled}
                          onClick={() => handleToggleOta(dev)}
                          className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                            dev.otaEnabled ? 'bg-[#1677FF]' : 'bg-[#D1D5DB] dark:bg-[#334155]'
                          }`}
                        >
                          <span
                            className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                              dev.otaEnabled ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            title="Hardware & IoT GPIO Inspector"
                            onClick={() =>
                              setIotInspectorDevice((cur) => (cur?.id === dev.id ? null : dev))
                            }
                            className="p-1.5 rounded-lg text-[#4B5563] hover:bg-[#F3F4F6] dark:hover:bg-[#1F2937]"
                          >
                            <Palette className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title="Rotate Device JWT"
                            onClick={() => handleRotateJwt(dev)}
                            className="p-1.5 rounded-lg text-[#1677FF] hover:bg-[#EFF6FF] dark:hover:bg-[#1E3A8A]/30"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          {dev.agentId && (
                            <button
                              type="button"
                              title="Unlink from Agent"
                              onClick={() => handleUnlink(dev)}
                              className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#7F1D1D]/20"
                            >
                              <Unlink className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Hardware & IoT GPIO Live Panel */}
          {iotInspectorDevice && (
            <div className="border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-4 bg-[#F8FAFC] dark:bg-[#0F172A] space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#1677FF]" />
                  <span className="text-[13px] font-semibold text-[#111827] dark:text-white">
                    {iotInspectorDevice.name} · Hardware Pinout &amp; IoT Actuators
                  </span>
                </div>
                <span className="text-[11.5px] font-mono text-[#6B7280]">
                  INMP441 + PCM5102A + {iotInspectorDevice.hardwareConfig.display.model}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(iotInspectorDevice.hardwareConfig.iotPins || []).map((pin) => {
                  const state = iotInspectorDevice.iotState?.[pin.name];
                  const isOn = (state?.value ?? 0) > 0;
                  return (
                    <div
                      key={pin.name}
                      className="flex items-center justify-between rounded-lg bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#334155] px-3 py-2"
                    >
                      <div>
                        <p className="text-[12.5px] font-medium text-[#111827] dark:text-white font-mono">
                          {pin.name} (GPIO {pin.gpio})
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          State: {isOn ? 'HIGH (ON)' : 'LOW (OFF)'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleIotPin(
                            iotInspectorDevice,
                            pin.name,
                            pin.gpio,
                            state?.value ?? 0
                          )
                        }
                        className={`h-8 px-3 rounded-lg text-[12px] font-medium flex items-center gap-1.5 ${
                          isOn
                            ? 'bg-[#16A34A] text-white'
                            : 'bg-[#F3F4F6] dark:bg-[#1F2937] text-[#374151] dark:text-[#E2E8F0]'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{isOn ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer matching Screenshot 6 */}
        <div className="px-6 py-3.5 border-t border-[#F1F5F9] dark:border-[#1F2937] flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] hover:bg-[#F9FAFB] text-[13px] font-medium text-[#111827] dark:text-white inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Link new device</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] hover:bg-[#F9FAFB] text-[13px] font-medium text-[#374151] dark:text-[#E2E8F0]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
