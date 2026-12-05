import crypto from 'node:crypto';
import type { DisplayElement, DisplayLayoutSpec, HardwareConfig } from '../db/schema.ts';

export interface CompiledAssetForFirmware {
  assetKey: string;
  width: number;
  height: number;
  rgb565Words?: number[];
  monoBytes?: number[];
}

export interface FirmwareBuildInput {
  boardType: string;
  boardId: string;
  displayModel: 'ST7735_128x128' | 'SSD1306_128x64' | 'SSD1306_128x32' | 'SH1106_128x64' | 'NONE';
  firmwareLanguage: string;
  wakeWord: string;
  wifiSsid?: string;
  wifiPassword?: string;
  backendBaseUrl: string;
  deviceJwt: string;
  deviceName: string;
  macAddress: string;
  hardwareConfig: HardwareConfig;
  displayLayout?: {
    id: string;
    name: string;
    spec: DisplayLayoutSpec;
    assets: Record<string, CompiledAssetForFirmware>;
  } | null;
}

export interface GeneratedFirmwareBundle {
  firmwareVersion: string;
  commitHash: string;
  sourceCode: string;
  configHeader: string;
  uiHeader: string;
  platformioIni: string;
  readmeMd: string;
  buildLog: string;
  warnings: string[];
  pinValidationPassed: boolean;
}

// ESP32-S3 strapping / USB / Flash reserved GPIO validation
const RESERVED_STRAPPING_PINS = new Set([0, 3, 45, 46]);
const PSRAM_FLASH_PINS = new Set([26, 27, 28, 29, 30, 31, 32]);

export function validateHardwarePinout(cfg: HardwareConfig): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const usedPins = new Map<number, string>();

  const registerPin = (pin: number | undefined, label: string) => {
    if (pin === undefined || pin < 0) return;
    if (pin > 48) {
      errors.push(`GPIO ${pin} (${label}) is out of ESP32-S3 range (0-48).`);
      return;
    }
    if (PSRAM_FLASH_PINS.has(pin)) {
      errors.push(`GPIO ${pin} (${label}) is reserved for internal SPI Flash/PSRAM on ESP32-S3.`);
    }
    if (RESERVED_STRAPPING_PINS.has(pin) && label !== 'PTT_BUTTON') {
      warnings.push(`GPIO ${pin} (${label}) is an ESP32-S3 strapping pin; ensure safe boot state.`);
    }
    if (usedPins.has(pin)) {
      errors.push(`GPIO ${pin} conflict between ${usedPins.get(pin)} and ${label}.`);
    } else {
      usedPins.set(pin, label);
    }
  };

  registerPin(cfg.mic.bclkPin, 'INMP441_BCLK');
  registerPin(cfg.mic.wsPin, 'INMP441_WS');
  registerPin(cfg.mic.sdPin, 'INMP441_SD');

  registerPin(cfg.dac.bclkPin, 'PCM5102A_BCLK');
  registerPin(cfg.dac.lrckPin, 'PCM5102A_LRCK');
  registerPin(cfg.dac.doutPin, 'PCM5102A_DOUT');

  if (cfg.display.model === 'ST7735_128x128') {
    registerPin(cfg.display.mosiPin, 'ST7735_MOSI');
    registerPin(cfg.display.sclkPin, 'ST7735_SCLK');
    registerPin(cfg.display.csPin, 'ST7735_CS');
    registerPin(cfg.display.dcPin, 'ST7735_DC');
    registerPin(cfg.display.rstPin, 'ST7735_RST');
    registerPin(cfg.display.blPin, 'ST7735_BL');
  } else if (cfg.display.model !== 'NONE') {
    registerPin(cfg.display.sdaPin, 'OLED_I2C_SDA');
    registerPin(cfg.display.sclPin, 'OLED_I2C_SCL');
  }

  registerPin(cfg.pttPin, 'PTT_BUTTON');
  if (cfg.audioTestPin !== undefined && cfg.audioTestPin !== cfg.pttPin) {
    registerPin(cfg.audioTestPin, 'AUDIO_TEST_BUTTON');
  }
  if (cfg.ledPin !== cfg.pttPin) {
    registerPin(cfg.ledPin, 'STATUS_LED');
  }
  for (const p of cfg.iotPins || []) {
    registerPin(p.gpio, `IOT_${p.name.toUpperCase()}`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

function escapeCString(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#000000').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 0;
    const g = parseInt(clean[1] + clean[1], 16) || 0;
    const b = parseInt(clean[2] + clean[2], 16) || 0;
    return { r, g, b };
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return { r, g, b };
  }
  return { r: 0, g: 0, b: 0 };
}

function hexToRgb565Literal(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const val = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
  return `0x${val.toString(16).toUpperCase().padStart(4, '0')}`;
}

function hexToOledColorMacro(hex: string, displayModel: FirmwareBuildInput['displayModel']): string {
  const { r, g, b } = hexToRgb(hex);
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const isSh1106 = displayModel === 'SH1106_128x64';
  if (luma >= 96) {
    return isSh1106 ? 'SH110X_WHITE' : 'SSD1306_WHITE';
  }
  return isSh1106 ? 'SH110X_BLACK' : 'SSD1306_BLACK';
}

function formatHexArrayLines(values: number[], perLine: number, padDigits: number): string {
  const lines: string[] = [];
  for (let i = 0; i < values.length; i += perLine) {
    const slice = values
      .slice(i, i + perLine)
      .map((n) => `0x${(n >>> 0).toString(16).toUpperCase().padStart(padDigits, '0')}`);
    lines.push(`  ${slice.join(', ')}`);
  }
  return lines.join(',\n');
}

function buildCustomUiHeader(input: FirmwareBuildInput): string {
  const isSt7735 = input.displayModel === 'ST7735_128x128';
  const isOled =
    input.displayModel === 'SSD1306_128x64' ||
    input.displayModel === 'SSD1306_128x32' ||
    input.displayModel === 'SH1106_128x64';
  const screenW = 128;
  const screenH =
    input.displayModel === 'ST7735_128x128'
      ? 128
      : input.displayModel === 'SSD1306_128x32'
        ? 32
        : 64;

  const layout = input.displayLayout;

  // Common runtime state + variable resolver
  const headerTop = `#pragma once
#include <Arduino.h>

struct DisplayRuntimeState {
  String status;
  String agentName;
  String deviceName;
  String responseText;
  String userTranscript;
  String wifiRssi;
  String iotRelay1;
  String uptimeStr;
  int audioLevel;
};

inline String dmResolveDisplayVars(String tpl, const DisplayRuntimeState& st) {
  tpl.replace("{{status}}", st.status);
  tpl.replace("{{agent_name}}", st.agentName);
  tpl.replace("{{device_name}}", st.deviceName);
  tpl.replace("{{response_text}}", st.responseText);
  tpl.replace("{{user_transcript}}", st.userTranscript);
  tpl.replace("{{wifi_rssi}}", st.wifiRssi);
  tpl.replace("{{iot_relay_1}}", st.iotRelay1);
  tpl.replace("{{time_uptime}}", st.uptimeStr);
  return tpl;
}

inline String dmNormalizeDisplayStatus(const String& status) {
  if (status == "LISTENING" || status == "TEST REC") return "LISTENING";
  if (status == "THINKING") return "THINKING";
  if (status == "SPEAKING") return "SPEAKING";
  if (status == "WIFI") return "WIFI";
  if (status == "ERROR" || status.indexOf("ERR") >= 0) return "ERROR";
  return "READY";
}

inline uint16_t dmLerpRgb565(uint16_t c1, uint16_t c2, int step, int totalSteps) {
  if (totalSteps <= 1) return c1;
  uint8_t r1 = (c1 >> 11) & 0x1F, g1 = (c1 >> 5) & 0x3F, b1 = c1 & 0x1F;
  uint8_t r2 = (c2 >> 11) & 0x1F, g2 = (c2 >> 5) & 0x3F, b2 = c2 & 0x1F;
  uint8_t r = r1 + ((int)(r2 - r1) * step) / (totalSteps - 1);
  uint8_t g = g1 + ((int)(g2 - g1) * step) / (totalSteps - 1);
  uint8_t b = b1 + ((int)(b2 - b1) * step) / (totalSteps - 1);
  return ((uint16_t)r << 11) | ((uint16_t)g << 5) | (uint16_t)b;
}

template <typename GFX>
void dmDrawBoundedText(
  GFX& gfx,
  const String& rawText,
  int16_t boxX,
  int16_t boxY,
  int16_t boxW,
  int16_t boxH,
  uint8_t textSize,
  uint16_t color,
  uint8_t align,
  bool wrap,
  uint8_t maxLines
) {
  gfx.setTextSize(textSize);
  gfx.setTextColor(color);
  gfx.setTextWrap(false);

  const int16_t charW = 6 * textSize;
  const int16_t lineH = 8 * textSize + 2;
  const int16_t maxCols = max((int16_t)1, (int16_t)(boxW / charW));
  const int16_t allowedLines = max((int16_t)1, min((int16_t)maxLines, (int16_t)max((int16_t)1, (int16_t)(boxH / lineH))));

  String lines[16];
  int lineCount = 0;

  String clean = rawText;
  clean.replace("\\r", "");
  int pos = 0;
  int len = clean.length();

  if (!wrap) {
    lines[0] = clean.substring(0, min(len, (int)maxCols));
    lineCount = 1;
  } else {
    while (pos < len && lineCount < allowedLines && lineCount < 16) {
      int nlIdx = clean.indexOf('\\n', pos);
      int segmentEnd = (nlIdx >= 0) ? nlIdx : len;
      String segment = clean.substring(pos, segmentEnd);
      while (segment.length() > 0 && lineCount < allowedLines && lineCount < 16) {
        if ((int)segment.length() <= maxCols) {
          lines[lineCount++] = segment;
          segment = "";
        } else {
          int splitAt = maxCols;
          for (int k = maxCols; k > 0; k--) {
            if (segment[k] == ' ') {
              splitAt = k;
              break;
            }
          }
          String part = segment.substring(0, splitAt);
          part.trim();
          lines[lineCount++] = part;
          segment = segment.substring(splitAt);
          segment.trim();
        }
      }
      pos = (nlIdx >= 0) ? (nlIdx + 1) : len;
    }
  }

  for (int i = 0; i < lineCount; i++) {
    int16_t curY = boxY + i * lineH;
    int16_t textPixelW = lines[i].length() * charW;
    int16_t curX = boxX;
    if (align == 1) {
      curX = boxX + max((int16_t)0, (int16_t)((boxW - textPixelW) / 2));
    } else if (align == 2) {
      curX = boxX + max((int16_t)0, (int16_t)(boxW - textPixelW));
    }
    gfx.setCursor(curX, curY);
    gfx.print(lines[i]);
  }
}
`;

  if (!layout || (!isSt7735 && !isOled)) {
    return `${headerTop}
// Default Built-in DialogMachine UI Layout
#define DM_HAS_CUSTOM_UI 0

template <typename GFX>
void dmRenderDisplayUI(GFX& gfx, const DisplayRuntimeState& st) {
${
  isSt7735
    ? `  gfx.fillScreen(0x0000);
  gfx.fillRect(0, 0, 128, 22, 0x03DF);
  dmDrawBoundedText(gfx, st.agentName.length() ? st.agentName : "DialogMachine", 4, 7, 120, 12, 1, 0xFFFF, 0, false, 1);
  dmDrawBoundedText(gfx, st.status, 4, 28, 120, 12, 1, 0x07FF, 0, false, 1);
  dmDrawBoundedText(gfx, st.responseText, 4, 44, 120, 78, 1, 0xFFFF, 0, true, 7);`
    : isOled
      ? `  gfx.clearDisplay();
  uint16_t fg = ${input.displayModel === 'SH1106_128x64' ? 'SH110X_WHITE' : 'SSD1306_WHITE'};
  dmDrawBoundedText(gfx, st.status, 0, 0, 128, 10, 1, fg, 0, false, 1);
  gfx.drawLine(0, 10, 128, 10, fg);
  dmDrawBoundedText(gfx, st.responseText, 0, 14, 128, ${screenH - 14}, 1, fg, 0, true, ${screenH === 32 ? 2 : 5});
  gfx.display();`
      : '  (void)gfx; (void)st;'
}
}
`;
  }

  // Build PROGMEM bitmap declarations for all referenced assets
  const assetVarMap = new Map<string, { varName: string; width: number; height: number }>();
  const assetDeclarations: string[] = [];
  let assetCounter = 0;

  const registerAsset = (assetKey?: string | null) => {
    if (!assetKey || assetVarMap.has(assetKey)) return;
    const asset = layout.assets[assetKey];
    if (!asset) return;
    const varName = `dm_bmp_${assetCounter++}`;
    assetVarMap.set(assetKey, { varName, width: asset.width, height: asset.height });

    if (isSt7735 && Array.isArray(asset.rgb565Words) && asset.rgb565Words.length > 0) {
      assetDeclarations.push(
        `// RGB565 Bitmap (${asset.width}x${asset.height}) for ${escapeCString(assetKey)}\n` +
          `const uint16_t ${varName}[] PROGMEM = {\n${formatHexArrayLines(asset.rgb565Words, 12, 4)}\n};`
      );
    } else if (Array.isArray(asset.monoBytes) && asset.monoBytes.length > 0) {
      assetDeclarations.push(
        `// 1-bit Monochrome Bitmap (${asset.width}x${asset.height}) for ${escapeCString(assetKey)}\n` +
          `const uint8_t ${varName}[] PROGMEM = {\n${formatHexArrayLines(asset.monoBytes, 16, 2)}\n};`
      );
    }
  };

  if (layout.spec.background.mode === 'image') {
    registerAsset(layout.spec.background.assetKey);
  }
  for (const el of layout.spec.elements) {
    if (el.visible && el.type === 'image') {
      registerAsset(el.assetKey);
    }
  }

  const resolveColor = (hex: string) =>
    isSt7735 ? hexToRgb565Literal(hex) : hexToOledColorMacro(hex, input.displayModel);

  const bgStatements: string[] = [];
  const bg = layout.spec.background;
  if (isSt7735) {
    const bgAsset = bg.mode === 'image' && bg.assetKey ? assetVarMap.get(bg.assetKey) : undefined;
    if (bgAsset) {
      bgStatements.push(`  gfx.drawRGBBitmap(0, 0, ${bgAsset.varName}, ${bgAsset.width}, ${bgAsset.height});`);
    } else if (bg.mode === 'gradient') {
      const c1 = hexToRgb565Literal(bg.color || '#0B1220');
      const c2 = hexToRgb565Literal(bg.gradientEndColor || '#1E3A8A');
      bgStatements.push(
        `  for (int row = 0; row < ${screenH}; row++) {\n    gfx.drawFastHLine(0, row, ${screenW}, dmLerpRgb565(${c1}, ${c2}, row, ${screenH}));\n  }`
      );
    } else {
      bgStatements.push(`  gfx.fillScreen(${hexToRgb565Literal(bg.color || '#000000')});`);
    }
  } else {
    bgStatements.push(`  gfx.clearDisplay();`);
    const bgAsset = bg.mode === 'image' && bg.assetKey ? assetVarMap.get(bg.assetKey) : undefined;
    if (bgAsset) {
      const fgMacro = input.displayModel === 'SH1106_128x64' ? 'SH110X_WHITE' : 'SSD1306_WHITE';
      bgStatements.push(`  gfx.drawBitmap(0, 0, ${bgAsset.varName}, ${bgAsset.width}, ${bgAsset.height}, ${fgMacro});`);
    } else if (hexToOledColorMacro(bg.color || '#000000', input.displayModel).endsWith('WHITE')) {
      bgStatements.push(`  gfx.fillScreen(${hexToOledColorMacro('#FFFFFF', input.displayModel)});`);
    }
  }

  const drawElementCpp = (el: DisplayElement): string => {
    if (!el.visible) return '';
    const x = Math.round(el.x);
    const y = Math.round(el.y);
    const w = Math.max(1, Math.round(el.w));
    const h = Math.max(1, Math.round(el.h));
    const fg = resolveColor(el.color || '#FFFFFF');
    const fill = resolveColor(el.fillColor || el.color || '#1E293B');

    switch (el.type) {
      case 'rect': {
        const lines: string[] = [];
        if (el.useFill !== false) lines.push(`  gfx.fillRect(${x}, ${y}, ${w}, ${h}, ${fill});`);
        if (el.useStroke) lines.push(`  gfx.drawRect(${x}, ${y}, ${w}, ${h}, ${fg});`);
        return lines.join('\n');
      }
      case 'roundRect': {
        const rad = Math.max(1, Math.round(el.radius ?? 4));
        const lines: string[] = [];
        if (el.useFill !== false) lines.push(`  gfx.fillRoundRect(${x}, ${y}, ${w}, ${h}, ${rad}, ${fill});`);
        if (el.useStroke) lines.push(`  gfx.drawRoundRect(${x}, ${y}, ${w}, ${h}, ${rad}, ${fg});`);
        return lines.join('\n');
      }
      case 'circle': {
        const r = Math.max(1, Math.floor(Math.min(w, h) / 2));
        const cx = x + Math.floor(w / 2);
        const cy = y + Math.floor(h / 2);
        const lines: string[] = [];
        if (el.useFill !== false) lines.push(`  gfx.fillCircle(${cx}, ${cy}, ${r}, ${fill});`);
        if (el.useStroke) lines.push(`  gfx.drawCircle(${cx}, ${cy}, ${r}, ${fg});`);
        return lines.join('\n');
      }
      case 'line': {
        return `  gfx.drawLine(${x}, ${y}, ${Math.round(el.x + el.w)}, ${Math.round(el.y + el.h)}, ${fg});`;
      }
      case 'image': {
        const meta = el.assetKey ? assetVarMap.get(el.assetKey) : undefined;
        if (!meta) return `  gfx.drawRect(${x}, ${y}, ${w}, ${h}, ${fg});`;
        if (isSt7735) {
          return `  gfx.drawRGBBitmap(${x}, ${y}, ${meta.varName}, ${meta.width}, ${meta.height});`;
        }
        return `  gfx.drawBitmap(${x}, ${y}, ${meta.varName}, ${meta.width}, ${meta.height}, ${fg});`;
      }
      case 'waveform': {
        const bars = Math.max(4, Math.min(16, Math.floor(w / 5)));
        const barW = Math.max(2, Math.floor((w - (bars - 1) * 2) / bars));
        return `  {
    const int bars = ${bars};
    const int barW = ${barW};
    const int stepX = ${Math.max(3, Math.floor(w / bars))};
    for (int b = 0; b < bars; b++) {
      int level = max(12, min(100, st.audioLevel + (int)((sin((millis() / 110.0) + b * 0.9) + 1.0) * (st.audioLevel > 20 ? 28 : 4))));
      int bh = max(2, (${h} * level) / 100);
      gfx.fillRect(${x} + b * stepX, ${y} + (${h} - bh), barW, bh, ${fg});
    }
  }`;
      }
      case 'progress': {
        const bgBar = resolveColor(el.fillColor || '#1E293B');
        const staticPct = Math.min(100, Math.max(0, Math.round(el.progressValue ?? 75)));
        const bindingExpr = (el.binding || '').includes('iot_relay_1')
          ? '(st.iotRelay1 == "ON" ? 100 : 10)'
          : (el.binding || '').includes('wifi_rssi')
            ? 'constrain(map(WiFi.RSSI(), -95, -40, 10, 100), 10, 100)'
            : `${staticPct}`;
        return `  {
    int pct = ${bindingExpr};
    gfx.fillRoundRect(${x}, ${y}, ${w}, ${h}, 2, ${bgBar});
    int fillW = max(2, ((${w} - 2) * pct) / 100);
    gfx.fillRoundRect(${x} + 1, ${y} + 1, fillW, ${Math.max(2, h - 2)}, 2, ${fg});
  }`;
      }
      case 'text': {
        const rawTpl = el.text || el.binding || '{{response_text}}';
        const alignCode = el.align === 'center' ? 1 : el.align === 'right' ? 2 : 0;
        const size = el.fontSize === 3 ? 3 : el.fontSize === 2 ? 2 : 1;
        const wrapFlag = el.wrap !== false ? 'true' : 'false';
        const maxLines = Math.max(1, Math.min(16, Math.round(el.maxLines ?? 6)));
        return `  dmDrawBoundedText(gfx, dmResolveDisplayVars("${escapeCString(rawTpl)}", st), ${x}, ${y}, ${w}, ${h}, ${size}, ${fg}, ${alignCode}, ${wrapFlag}, ${maxLines});`;
      }
      default:
        return '';
    }
  };

  const elemCode = layout.spec.elements.map(drawElementCpp).filter(Boolean).join('\n');

  return `${headerTop}
// Custom Display UI Layout: ${escapeCString(layout.name)} (${input.displayModel})
#define DM_HAS_CUSTOM_UI 1
#define DM_UI_LAYOUT_NAME "${escapeCString(layout.name)}"

${assetDeclarations.join('\n\n')}

template <typename GFX>
void dmRenderDisplayUI(GFX& gfx, const DisplayRuntimeState& st) {
${bgStatements.join('\n')}
${elemCode}
${isOled ? '  gfx.display();' : ''}
}
`;
}

export function generateEsp32S3ArduinoFirmware(
  input: FirmwareBuildInput
): GeneratedFirmwareBundle {
  const firmwareVersion = '2.6.0';
  const commitHash = crypto.createHash('sha1').update(`${Date.now()}-${input.boardId}`).digest('hex').slice(0, 10);
  const validation = validateHardwarePinout(input.hardwareConfig);

  const cfg = input.hardwareConfig;
  const isSt7735 = input.displayModel === 'ST7735_128x128';
  const isOled =
    input.displayModel === 'SSD1306_128x64' ||
    input.displayModel === 'SSD1306_128x32' ||
    input.displayModel === 'SH1106_128x64';
  const oledHeight = input.displayModel === 'SSD1306_128x32' ? 32 : 64;

  const uiHeader = buildCustomUiHeader(input);

  const configHeader = `#pragma once
// ============================================================================
// DialogMachine ESP32-S3 Firmware Configuration
// Board: ${escapeCString(input.boardType)} (${escapeCString(input.boardId)})
// Device: ${escapeCString(input.deviceName)} | MAC: ${escapeCString(input.macAddress)}
// Firmware: v${firmwareVersion} (commit ${commitHash})
// Display UI Layout: ${escapeCString(input.displayLayout?.name || 'Built-in Default')}
// ============================================================================

#define DM_FIRMWARE_VERSION "${firmwareVersion}"
#define DM_CHIP_MODEL "ESP32-S3"
#define DM_BOARD_ID "${escapeCString(input.boardId)}"
#define DM_DEVICE_NAME "${escapeCString(input.deviceName)}"
#define DM_LANGUAGE "${escapeCString(input.firmwareLanguage)}"
#define DM_WAKE_WORD "${escapeCString(input.wakeWord)}"

// WiFi Credentials (update before flashing or use Serial provisioning)
#define WIFI_SSID "${escapeCString(input.wifiSsid || 'YOUR_WIFI_SSID')}"
#define WIFI_PASSWORD "${escapeCString(input.wifiPassword || 'YOUR_WIFI_PASSWORD')}"

// DialogMachine Backend & Device JWT Auth (ESP32-HTTP-Client Bearer Token)
#define DM_BACKEND_URL "${escapeCString(input.backendBaseUrl)}"
#define DM_DEVICE_JWT "${escapeCString(input.deviceJwt)}"

// INMP441 I2S MEMS Microphone Pins (I2S_NUM_0)
#define I2S_MIC_BCLK ${cfg.mic.bclkPin}
#define I2S_MIC_WS   ${cfg.mic.wsPin}
#define I2S_MIC_SD   ${cfg.mic.sdPin}
#define I2S_MIC_SAMPLE_RATE ${cfg.mic.sampleRate || 16000}

// PCM5102A I2S Stereo DAC Pins (I2S_NUM_1)
#define I2S_DAC_BCLK ${cfg.dac.bclkPin}
#define I2S_DAC_LRCK ${cfg.dac.lrckPin}
#define I2S_DAC_DOUT ${cfg.dac.doutPin}
#define I2S_DAC_SAMPLE_RATE ${cfg.dac.sampleRate || 24000}

// Display Selection
#define DM_DISPLAY_MODEL_${input.displayModel} 1
${
  isSt7735
    ? `#define TFT_MOSI ${cfg.display.mosiPin ?? 11}
#define TFT_SCLK ${cfg.display.sclkPin ?? 12}
#define TFT_CS   ${cfg.display.csPin ?? 10}
#define TFT_DC   ${cfg.display.dcPin ?? 9}
#define TFT_RST  ${cfg.display.rstPin ?? 13}
#define TFT_BL   ${cfg.display.blPin ?? 21}`
    : isOled
      ? `#define OLED_SDA ${cfg.display.sdaPin ?? 8}
#define OLED_SCL ${cfg.display.sclPin ?? 9}
#define OLED_ADDR ${cfg.display.i2cAddress || '0x3C'}
#define OLED_WIDTH 128
#define OLED_HEIGHT ${oledHeight}`
      : '// Headless mode: no display driver enabled'
}

// Controls & IoT GPIO Actuators
#define DM_PTT_BUTTON_PIN ${cfg.pttPin}
#define DM_AUDIO_TEST_BUTTON_PIN ${cfg.audioTestPin ?? 2}
#define DM_AUDIO_TEST_SINE_TONE ${cfg.audioTestSineTone ?? 0}
#define DM_STATUS_LED_PIN ${cfg.ledPin}
${(cfg.iotPins || [])
  .map((p) => `#define IOT_PIN_${p.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_')} ${p.gpio}`)
  .join('\n')}
`;

  const displayIncludes = isSt7735
    ? `#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
#include "ui_layout.h"
SPIClass tftSPI(HSPI);
Adafruit_ST7735 tft(&tftSPI, TFT_CS, TFT_DC, TFT_RST);`
    : isOled
      ? `#include <Wire.h>
#include <Adafruit_GFX.h>
${input.displayModel === 'SH1106_128x64' ? '#include <Adafruit_SH110X.h>\n#include "ui_layout.h"\nAdafruit_SH1106G display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);' : '#include <Adafruit_SSD1306.h>\n#include "ui_layout.h"\nAdafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);'}`
      : `#include "ui_layout.h"`;

  const displayHelper = isSt7735
    ? `void initDisplay() {
  pinMode(TFT_BL, OUTPUT);
  digitalWrite(TFT_BL, HIGH);
  tftSPI.begin(TFT_SCLK, -1, TFT_MOSI, TFT_CS);
  tft.initR(INITR_144GREENTAB); // 1.44" ST7735 128x128
  tft.setRotation(0);
  tft.fillScreen(ST77XX_BLACK);
  tft.setTextWrap(false);
}

void refreshCustomDisplay() {
  dmUiState.wifiRssi = (WiFi.status() == WL_CONNECTED) ? (String(WiFi.RSSI()) + "dBm") : "--";
  unsigned long sec = millis() / 1000;
  char upBuf[12];
  snprintf(upBuf, sizeof(upBuf), "%02lu:%02lu", sec / 60, sec % 60);
  dmUiState.uptimeStr = String(upBuf);
  dmRenderDisplayUI(tft, dmUiState);
}

void showDisplayStatus(const String& statusLabel, const String& bodyText) {
  dmUiState.status = statusLabel;
  dmUiState.responseText = bodyText;
  refreshCustomDisplay();
}`
    : isOled
      ? `void initDisplay() {
  Wire.begin(OLED_SDA, OLED_SCL);
  ${
    input.displayModel === 'SH1106_128x64'
      ? 'display.begin(OLED_ADDR, true);'
      : 'display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR);'
  }
  display.clearDisplay();
  display.display();
}

void refreshCustomDisplay() {
  dmUiState.wifiRssi = (WiFi.status() == WL_CONNECTED) ? (String(WiFi.RSSI()) + "dBm") : "--";
  unsigned long sec = millis() / 1000;
  char upBuf[12];
  snprintf(upBuf, sizeof(upBuf), "%02lu:%02lu", sec / 60, sec % 60);
  dmUiState.uptimeStr = String(upBuf);
  dmRenderDisplayUI(display, dmUiState);
}

void showDisplayStatus(const String& statusLabel, const String& bodyText) {
  dmUiState.status = statusLabel;
  dmUiState.responseText = bodyText;
  refreshCustomDisplay();
}`
      : `void initDisplay() {}
void refreshCustomDisplay() {}
void showDisplayStatus(const String& statusLabel, const String& bodyText) {
  dmUiState.status = statusLabel;
  dmUiState.responseText = bodyText;
  Serial.println("[" + statusLabel + "] " + bodyText);
}`;

  const sourceCode = `/*
 * DialogMachine ESP32-S3 Voice AI & IoT Edge Firmware (Arduino Framework)
 * Uses ESP32-HTTP-Client (HTTPClient + WiFiClientSecure) with Bearer JWT Auth
 * Hardware: INMP441 I2S Mic + PCM5102A I2S DAC + ${input.displayModel}
 * Custom Display UI: ${escapeCString(input.displayLayout?.name || 'Built-in Default')}
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <driver/i2s.h>
#include <mbedtls/base64.h>
#include "config.h"

DisplayRuntimeState dmUiState = {
  "BOOT",
  "DialogMachine",
  DM_DEVICE_NAME,
  "Ready. Hold PTT to talk.",
  "",
  "--",
  "OFF",
  "00:00",
  10
};

${displayIncludes}

static const i2s_port_t I2S_MIC_PORT = I2S_NUM_0;
static const i2s_port_t I2S_DAC_PORT = I2S_NUM_1;
static unsigned long lastHeartbeatMs = 0;

${displayHelper}

void initI2SMic() {
  // INMP441 outputs 24-bit left-justified audio inside 32-bit I2S frames.
  i2s_config_t mic_cfg = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX),
    .sample_rate = I2S_MIC_SAMPLE_RATE,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT,
    .channel_format = I2S_CHANNEL_FMT_ONLY_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 8,
    .dma_buf_len = 256,
    .use_apll = false,
    .tx_desc_auto_clear = false,
    .fixed_mclk = 0
  };
  i2s_pin_config_t mic_pins = {
    .bck_io_num = I2S_MIC_BCLK,
    .ws_io_num = I2S_MIC_WS,
    .data_out_num = I2S_PIN_NO_CHANGE,
    .data_in_num = I2S_MIC_SD
  };
  i2s_driver_install(I2S_MIC_PORT, &mic_cfg, 0, NULL);
  i2s_set_pin(I2S_MIC_PORT, &mic_pins);
  i2s_zero_dma_buffer(I2S_MIC_PORT);
}

void initI2SDac() {
  i2s_config_t dac_cfg = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX),
    .sample_rate = I2S_DAC_SAMPLE_RATE,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 8,
    .dma_buf_len = 512,
    .use_apll = false,
    .tx_desc_auto_clear = true,
    .fixed_mclk = 0
  };
  i2s_pin_config_t dac_pins = {
    .bck_io_num = I2S_DAC_BCLK,
    .ws_io_num = I2S_DAC_LRCK,
    .data_out_num = I2S_DAC_DOUT,
    .data_in_num = I2S_PIN_NO_CHANGE
  };
  i2s_driver_install(I2S_DAC_PORT, &dac_cfg, 0, NULL);
  i2s_set_pin(I2S_DAC_PORT, &dac_pins);
  i2s_zero_dma_buffer(I2S_DAC_PORT);
}

void playWavToPcm5102a(const uint8_t* wavBytes, size_t wavLen) {
  if (wavLen < 44 || memcmp(wavBytes, "RIFF", 4) != 0) return;

  uint16_t numChannels = 1;
  uint32_t sampleRate = I2S_DAC_SAMPLE_RATE;
  size_t pos = 12;
  const uint8_t* pcmStart = NULL;
  size_t pcmBytes = 0;

  while (pos + 8 <= wavLen) {
    uint32_t chunkSize = (uint32_t)wavBytes[pos + 4] |
                         ((uint32_t)wavBytes[pos + 5] << 8) |
                         ((uint32_t)wavBytes[pos + 6] << 16) |
                         ((uint32_t)wavBytes[pos + 7] << 24);
    if (memcmp(wavBytes + pos, "fmt ", 4) == 0 && pos + 24 <= wavLen) {
      numChannels = (uint16_t)wavBytes[pos + 10] | ((uint16_t)wavBytes[pos + 11] << 8);
      sampleRate = (uint32_t)wavBytes[pos + 12] |
                   ((uint32_t)wavBytes[pos + 13] << 8) |
                   ((uint32_t)wavBytes[pos + 14] << 16) |
                   ((uint32_t)wavBytes[pos + 15] << 24);
    } else if (memcmp(wavBytes + pos, "data", 4) == 0) {
      pcmStart = wavBytes + pos + 8;
      pcmBytes = min((size_t)chunkSize, wavLen - (pos + 8));
      break;
    }
    pos += 8 + chunkSize + (chunkSize & 1);
  }

  if (!pcmStart || pcmBytes < 2) return;
  i2s_set_sample_rates(I2S_DAC_PORT, sampleRate);

  const int16_t* samples = (const int16_t*)pcmStart;
  size_t totalSamples = pcmBytes / sizeof(int16_t);
  int16_t stereoChunk[256];
  size_t frameIdx = 0;
  size_t bytesWritten = 0;

  dmUiState.status = "SPEAKING";
  dmUiState.audioLevel = 72;
  refreshCustomDisplay();

  size_t step = (numChannels == 2) ? 2 : 1;
  for (size_t i = 0; i + (step - 1) < totalSamples; i += step) {
    stereoChunk[frameIdx++] = samples[i];
    stereoChunk[frameIdx++] = (numChannels == 2) ? samples[i + 1] : samples[i];
    if (frameIdx >= 256) {
      i2s_write(I2S_DAC_PORT, stereoChunk, frameIdx * sizeof(int16_t), &bytesWritten, portMAX_DELAY);
      frameIdx = 0;
    }
  }
  if (frameIdx > 0) {
    i2s_write(I2S_DAC_PORT, stereoChunk, frameIdx * sizeof(int16_t), &bytesWritten, portMAX_DELAY);
  }
  i2s_zero_dma_buffer(I2S_DAC_PORT);
  dmUiState.status = "READY";
  dmUiState.audioLevel = 10;
  refreshCustomDisplay();
}

void buildWavHeader(uint8_t* hdr, uint32_t dataSize, uint32_t sampleRate) {
  uint32_t fileSize = dataSize + 36;
  uint32_t byteRate = sampleRate * 2;
  memcpy(hdr, "RIFF", 4);
  memcpy(hdr + 4, &fileSize, 4);
  memcpy(hdr + 8, "WAVEfmt ", 4);
  uint32_t subchunk1 = 16; uint16_t audioFmt = 1; uint16_t channels = 1;
  uint16_t blockAlign = 2; uint16_t bits = 16;
  memcpy(hdr + 12, &subchunk1, 4);
  memcpy(hdr + 16, &audioFmt, 2);
  memcpy(hdr + 18, &channels, 2);
  memcpy(hdr + 20, &sampleRate, 4);
  memcpy(hdr + 24, &byteRate, 4);
  memcpy(hdr + 28, &blockAlign, 2);
  memcpy(hdr + 30, &bits, 2);
  memcpy(hdr + 32, "data", 4);
  memcpy(hdr + 36, &dataSize, 4);
}

bool sendAuthorizedHttp(const String& method, const String& path, const String& jsonBody, String& responseOut) {
  String url = String(DM_BACKEND_URL) + path;
  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;

  bool begun = false;
  if (url.startsWith("https://")) {
    tlsClient.setInsecure();
    begun = http.begin(tlsClient, url);
  } else {
    begun = http.begin(plainClient, url);
  }
  if (!begun) return false;

  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", String("Bearer ") + DM_DEVICE_JWT);
  http.setTimeout(30000);

  int statusCode = (method == "GET") ? http.GET() : http.POST(jsonBody);
  if (statusCode > 0) {
    responseOut = http.getString();
  }
  http.end();
  return statusCode >= 200 && statusCode < 300;
}

void applyIotCommands(JsonArray commands) {
  for (JsonObject cmd : commands) {
    String pinName = cmd["name"] | "";
    int gpio = cmd["gpio"] | -1;
    int val = cmd["value"] | 0;
    if (gpio >= 0 && gpio <= 48) {
      pinMode(gpio, OUTPUT);
      digitalWrite(gpio, val > 0 ? HIGH : LOW);
      if (pinName == "relay_1" || gpio == 14) {
        dmUiState.iotRelay1 = (val > 0) ? "ON" : "OFF";
      }
      Serial.printf("[IoT] GPIO %d -> %d\\n", gpio, val);
    }
  }
}

void applyIotStateObject(JsonObject stateObj) {
  for (JsonPair kv : stateObj) {
    JsonObject entry = kv.value().as<JsonObject>();
    int gpio = entry["gpio"] | -1;
    int val = entry["value"] | 0;
    if (gpio >= 0 && gpio <= 48) {
      pinMode(gpio, OUTPUT);
      digitalWrite(gpio, val > 0 ? HIGH : LOW);
      if (String(kv.key().c_str()) == "relay_1" || gpio == 14) {
        dmUiState.iotRelay1 = (val > 0) ? "ON" : "OFF";
      }
    }
  }
}

void fetchRemoteDeviceConfig() {
  String resp;
  if (sendAuthorizedHttp("GET", "/api/device/config", "", resp)) {
    JsonDocument doc;
    if (deserializeJson(doc, resp) == DeserializationError::Ok) {
      String agentName = doc["agent"]["name"] | "Unbound";
      dmUiState.agentName = agentName;
      Serial.println("[Config] Synced agent: " + agentName);
      showDisplayStatus("READY", "Linked: " + agentName);
    }
  }
}

void sendHeartbeat() {
  JsonDocument doc;
  doc["firmwareVersion"] = DM_FIRMWARE_VERSION;
  doc["rssi"] = WiFi.RSSI();
  doc["freeHeap"] = ESP.getFreeHeap();
  doc["psramFree"] = ESP.getFreePsram();
  String payload, resp;
  serializeJson(doc, payload);
  if (sendAuthorizedHttp("POST", "/api/device/heartbeat", payload, resp)) {
    JsonDocument rdoc;
    if (deserializeJson(rdoc, resp) == DeserializationError::Ok && rdoc["iotState"].is<JsonObject>()) {
      applyIotStateObject(rdoc["iotState"].as<JsonObject>());
    }
    Serial.println("[Heartbeat] OK");
  }
}

void handleVoiceTurnResponse(const String& respJson) {
  JsonDocument respDoc;
  if (deserializeJson(respDoc, respJson) != DeserializationError::Ok) {
    showDisplayStatus("ERROR", "Invalid JSON");
    return;
  }

  String transcript = respDoc["transcript"] | "";
  if (transcript.length() > 0) {
    dmUiState.userTranscript = transcript;
  }

  String replyText = respDoc["replyText"] | "";
  Serial.println("[Agent] " + replyText);

  if (respDoc["iotCommands"].is<JsonArray>()) {
    applyIotCommands(respDoc["iotCommands"].as<JsonArray>());
  }

  dmUiState.status = "READY";
  dmUiState.responseText = replyText;
  refreshCustomDisplay();

  const char* wavB64 = respDoc["wavBase64"];
  if (wavB64 && strlen(wavB64) > 0) {
    size_t wavStrLen = strlen(wavB64);
    size_t decodedMax = (wavStrLen * 3) / 4 + 8;
    uint8_t* decodedWav = (uint8_t*)ps_malloc(decodedMax);
    if (!decodedWav) decodedWav = (uint8_t*)malloc(decodedMax);
    if (decodedWav) {
      size_t outLen = 0;
      if (mbedtls_base64_decode(decodedWav, decodedMax, &outLen, (const unsigned char*)wavB64, wavStrLen) == 0) {
        playWavToPcm5102a(decodedWav, outLen);
      }
      free(decodedWav);
    }
  }
}

void sendTextTurn(const String& text) {
  dmUiState.userTranscript = text;
  showDisplayStatus("THINKING", text);
  JsonDocument reqDoc;
  reqDoc["text"] = text;
  String reqJson, respJson;
  serializeJson(reqDoc, reqJson);
  if (!sendAuthorizedHttp("POST", "/api/device/voice-turn", reqJson, respJson)) {
    showDisplayStatus("NET ERR", "Backend unreachable");
    return;
  }
  handleVoiceTurnResponse(respJson);
}

void recordAndSendVoiceTurn() {
  dmUiState.audioLevel = 45;
  showDisplayStatus("LISTENING", "Speak into INMP441...");
  digitalWrite(DM_STATUS_LED_PIN, HIGH);

  const uint32_t maxSamples = I2S_MIC_SAMPLE_RATE * 4;
  size_t pcm16Bytes = maxSamples * sizeof(int16_t);
  uint8_t* wavBuf = (uint8_t*)ps_malloc(44 + pcm16Bytes);
  if (!wavBuf) wavBuf = (uint8_t*)malloc(44 + pcm16Bytes);
  if (!wavBuf) {
    digitalWrite(DM_STATUS_LED_PIN, LOW);
    showDisplayStatus("MEM ERR", "Enable OPI PSRAM");
    return;
  }

  int32_t raw32[256];
  int16_t* pcmOut = (int16_t*)(wavBuf + 44);
  size_t sampleIndex = 0;
  unsigned long lastUiMeterMs = 0;

  while (digitalRead(DM_PTT_BUTTON_PIN) == LOW && sampleIndex < maxSamples) {
    size_t bytesRead = 0;
    size_t maxToRead = min((size_t)256, maxSamples - sampleIndex) * sizeof(int32_t);
    i2s_read(I2S_MIC_PORT, raw32, maxToRead, &bytesRead, 100 / portTICK_PERIOD_MS);
    size_t frames = bytesRead / sizeof(int32_t);
    long peak = 0;
    for (size_t i = 0; i < frames && sampleIndex < maxSamples; i++) {
      int32_t scaled = raw32[i] >> 14;
      if (scaled > 32767) scaled = 32767;
      if (scaled < -32768) scaled = -32768;
      pcmOut[sampleIndex++] = (int16_t)scaled;
      long av = abs(scaled);
      if (av > peak) peak = av;
    }
    if (millis() - lastUiMeterMs > 180) {
      lastUiMeterMs = millis();
      dmUiState.audioLevel = constrain((int)(peak / 180), 15, 100);
      refreshCustomDisplay();
    }
  }
  digitalWrite(DM_STATUS_LED_PIN, LOW);
  dmUiState.audioLevel = 15;

  size_t recorded = sampleIndex * sizeof(int16_t);
  if (recorded < 4800) {
    free(wavBuf);
    showDisplayStatus("READY", "Hold PTT to talk");
    return;
  }

  buildWavHeader(wavBuf, recorded, I2S_MIC_SAMPLE_RATE);
  size_t totalWav = 44 + recorded;
  size_t b64Max = ((totalWav + 2) / 3) * 4 + 8;
  char* b64Out = (char*)ps_malloc(b64Max);
  if (!b64Out) b64Out = (char*)malloc(b64Max);
  if (!b64Out) {
    free(wavBuf);
    showDisplayStatus("MEM ERR", "Base64 alloc failed");
    return;
  }
  size_t b64Len = 0;
  mbedtls_base64_encode((unsigned char*)b64Out, b64Max, &b64Len, wavBuf, totalWav);
  b64Out[b64Len] = '\\0';
  free(wavBuf);

  showDisplayStatus("THINKING", "AI STT -> LLM -> TTS");

  JsonDocument reqDoc;
  reqDoc["audioBase64"] = b64Out;
  reqDoc["mimeType"] = "audio/wav";
  String reqJson, respJson;
  serializeJson(reqDoc, reqJson);
  free(b64Out);

  if (!sendAuthorizedHttp("POST", "/api/device/voice-turn", reqJson, respJson)) {
    showDisplayStatus("NET ERR", "Backend unreachable");
    return;
  }
  handleVoiceTurnResponse(respJson);
}

void setup() {
  Serial.begin(115200);
  pinMode(DM_PTT_BUTTON_PIN, INPUT_PULLUP);
  pinMode(DM_STATUS_LED_PIN, OUTPUT);

  ${(cfg.iotPins || []).map((p) => `pinMode(${p.gpio}, ${p.type === 'digital_in' ? 'INPUT' : 'OUTPUT'});`).join('\n  ')}

  initDisplay();
  showDisplayStatus("WIFI", WIFI_SSID);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(400);
    Serial.print(".");
  }
  Serial.println("\\n[WiFi] IP: " + WiFi.localIP().toString());
  Serial.printf("[PSRAM] Free: %u bytes\\n", ESP.getFreePsram());

  initI2SMic();
  initI2SDac();
  fetchRemoteDeviceConfig();
  sendHeartbeat();
  showDisplayStatus("READY", "Hold PTT or Serial");
}

void loop() {
  if (digitalRead(DM_PTT_BUTTON_PIN) == LOW) {
    recordAndSendVoiceTurn();
  }
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\\n');
    cmd.trim();
    if (cmd.startsWith("talk ")) {
      sendTextTurn(cmd.substring(5));
    } else if (cmd == "ping") {
      sendHeartbeat();
    }
  }
  if (millis() - lastHeartbeatMs > 30000) {
    lastHeartbeatMs = millis();
    sendHeartbeat();
    refreshCustomDisplay();
  }
  delay(20);
}
`;

  const displayLibDep = isSt7735
    ? 'adafruit/Adafruit ST7735 and ST7735 Library@^1.10.4\n  adafruit/Adafruit GFX Library@^1.11.11'
    : input.displayModel === 'SH1106_128x64'
      ? 'adafruit/Adafruit SH110X@^2.1.11\n  adafruit/Adafruit GFX Library@^1.11.11'
      : isOled
        ? 'adafruit/Adafruit SSD1306@^2.5.13\n  adafruit/Adafruit GFX Library@^1.11.11'
        : '';

  const platformioIni = `[env:esp32-s3-devkitc-1]
platform = espressif32@6.9.0
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200
board_build.arduino.memory_type = qio_opi
build_flags =
  -DBOARD_HAS_PSRAM
  -DARDUINO_USB_CDC_ON_BOOT=1
lib_deps =
  bblanchon/ArduinoJson@^7.2.1
  ${displayLibDep}
`;

  const readmeMd = `# DialogMachine ESP32-S3 Firmware (${input.boardType})

## Hardware Pinout
- **Chip**: ESP32-S3 (Arduino Framework)
- **I2S Microphone (INMP441)**: BCLK=${cfg.mic.bclkPin}, WS=${cfg.mic.wsPin}, SD=${cfg.mic.sdPin}
- **I2S DAC (PCM5102A)**: BCLK=${cfg.dac.bclkPin}, LRCK=${cfg.dac.lrckPin}, DOUT=${cfg.dac.doutPin}
- **Display (${input.displayModel})**: ${
    isSt7735
      ? `SPI MOSI=${cfg.display.mosiPin}, SCLK=${cfg.display.sclkPin}, CS=${cfg.display.csPin}, DC=${cfg.display.dcPin}, RST=${cfg.display.rstPin}, BL=${cfg.display.blPin}`
      : isOled
        ? `I2C SDA=${cfg.display.sdaPin}, SCL=${cfg.display.sclPin}, ADDR=${cfg.display.i2cAddress}`
        : 'Headless'
  }
- **Custom Display UI Layout**: ${input.displayLayout?.name || 'Built-in Default'}
- **Push-to-Talk Button**: GPIO ${cfg.pttPin} (active LOW)
- **Status LED**: GPIO ${cfg.ledPin}

## Flash Instructions
1. Open \`DialogMachine_ESP32S3.ino\` (alongside \`config.h\` and \`ui_layout.h\`) in Arduino IDE 2.x (select **ESP32S3 Dev Module**, PSRAM: **OPI PSRAM**) or build with PlatformIO (\`pio run -t upload\`).
2. Update \`WIFI_SSID\` and \`WIFI_PASSWORD\` in \`config.h\`.
3. The embedded \`DM_DEVICE_JWT\` authenticates all \`ESP32-HTTP-Client\` requests to \`${input.backendBaseUrl}\`.
`;

  const now = new Date().toISOString();
  const buildLog = [
    `[${now}] DialogMachine ESP32-S3 Firmware Builder v${firmwareVersion}`,
    `[TARGET] Chip: ESP32-S3 | Framework: Arduino | Board: ${input.boardType} (${input.boardId})`,
    `[AUTH] Provisioned dedicated Device JWT (aud=dialogmachine-esp32) for MAC ${input.macAddress}`,
    `[HW-MIC] INMP441 I2S_NUM_0 -> BCLK=GPIO${cfg.mic.bclkPin}, WS=GPIO${cfg.mic.wsPin}, SD=GPIO${cfg.mic.sdPin} @ ${cfg.mic.sampleRate}Hz`,
    `[HW-DAC] PCM5102A I2S_NUM_1 -> BCLK=GPIO${cfg.dac.bclkPin}, LRCK=GPIO${cfg.dac.lrckPin}, DOUT=GPIO${cfg.dac.doutPin} @ ${cfg.dac.sampleRate}Hz`,
    `[HW-DISP] ${input.displayModel} | UI Layout: ${input.displayLayout?.name || 'Built-in Default'}`,
    ...validation.warnings.map((w) => `[WARN] ${w}`),
    ...validation.errors.map((e) => `[ERROR] ${e}`),
    validation.valid
      ? `[PASS] GPIO pinout conflict & strapping check passed (0 errors)`
      : `[FAIL] GPIO validation failed with ${validation.errors.length} error(s)`,
    `[GEN] Generated DialogMachine_ESP32S3.ino (${Buffer.byteLength(sourceCode)} bytes)`,
    `[GEN] Generated config.h (${Buffer.byteLength(configHeader)} bytes)`,
    `[GEN] Generated ui_layout.h (${Buffer.byteLength(uiHeader)} bytes)`,
    `[GEN] Generated platformio.ini (${Buffer.byteLength(platformioIni)} bytes)`,
    `[DONE] Firmware project bundle ready (commit ${commitHash})`,
  ].join('\n');

  return {
    firmwareVersion,
    commitHash,
    sourceCode,
    configHeader,
    uiHeader,
    platformioIni,
    readmeMd,
    buildLog,
    warnings: validation.warnings,
    pinValidationPassed: validation.valid,
  };
}
