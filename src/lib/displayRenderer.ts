import type {
  CompiledDisplayAsset,
  DisplayElement,
  DisplayLayoutSpec,
  DisplayModelTarget,
} from '../types.ts';

export interface DisplayModelMeta {
  id: DisplayModelTarget;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  isColor: boolean;
  driver: string;
}

export const DISPLAY_MODELS: Record<DisplayModelTarget, DisplayModelMeta> = {
  ST7735_128x128: {
    id: 'ST7735_128x128',
    label: 'ST7735 1.44" TFT 128x128 (RGB565 SPI)',
    shortLabel: 'ST7735 128x128',
    width: 128,
    height: 128,
    isColor: true,
    driver: 'Adafruit_ST7735',
  },
  SSD1306_128x64: {
    id: 'SSD1306_128x64',
    label: 'SSD1306 OLED 128x64 (Mono I2C)',
    shortLabel: 'SSD1306 128x64',
    width: 128,
    height: 64,
    isColor: false,
    driver: 'Adafruit_SSD1306',
  },
  SH1106_128x64: {
    id: 'SH1106_128x64',
    label: 'SH1106 OLED 1.3" 128x64 (Mono I2C)',
    shortLabel: 'SH1106 128x64',
    width: 128,
    height: 64,
    isColor: false,
    driver: 'Adafruit_SH1106G',
  },
  SSD1306_128x32: {
    id: 'SSD1306_128x32',
    label: 'SSD1306 OLED 0.91" 128x32 (Mono I2C)',
    shortLabel: 'SSD1306 128x32',
    width: 128,
    height: 32,
    isColor: false,
    driver: 'Adafruit_SSD1306',
  },
};

export interface DisplayRuntimeVars {
  status: string;
  agentName: string;
  deviceName: string;
  responseText: string;
  userTranscript: string;
  wifiRssi: string;
  iotRelay1: string;
  uptimeStr: string;
  audioLevel: number;
}

export const DEFAULT_RUNTIME_VARS: DisplayRuntimeVars = {
  status: 'READY',
  agentName: 'DialogMachine',
  deviceName: 'esp32-s3-node',
  responseText: 'Halo! Relay GPIO 14 siap dikontrol dan asisten AI aktif.',
  userTranscript: 'Nyalakan relay ruang kerja',
  wifiRssi: '-54dBm',
  iotRelay1: 'ON',
  uptimeStr: '04:12',
  audioLevel: 58,
};

export const DISPLAY_VARIABLES: Array<{ token: string; label: string; sample: string }> = [
  { token: '{{response_text}}', label: 'AI Response Text', sample: 'AI response...' },
  { token: '{{user_transcript}}', label: 'User Transcript (STT)', sample: 'User speech...' },
  { token: '{{status}}', label: 'Device Status', sample: 'LISTENING / READY' },
  { token: '{{agent_name}}', label: 'Agent Name', sample: 'Smart Agent' },
  { token: '{{device_name}}', label: 'Device Name', sample: 'esp32-s3-node' },
  { token: '{{wifi_rssi}}', label: 'Wi-Fi RSSI', sample: '-54dBm' },
  { token: '{{iot_relay_1}}', label: 'Relay 1 State', sample: 'ON / OFF' },
  { token: '{{time_uptime}}', label: 'Uptime MM:SS', sample: '04:12' },
];

export function resolveDisplayVariables(template: string, vars: DisplayRuntimeVars): string {
  return (template || '')
    .replaceAll('{{status}}', vars.status || 'READY')
    .replaceAll('{{agent_name}}', vars.agentName || 'DialogMachine')
    .replaceAll('{{device_name}}', vars.deviceName || 'esp32-s3-node')
    .replaceAll('{{response_text}}', vars.responseText || '')
    .replaceAll('{{user_transcript}}', vars.userTranscript || '')
    .replaceAll('{{wifi_rssi}}', vars.wifiRssi || '--')
    .replaceAll('{{iot_relay_1}}', vars.iotRelay1 || 'OFF')
    .replaceAll('{{time_uptime}}', vars.uptimeStr || '00:00');
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#000000').replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  if (clean.length >= 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) || 0,
      g: parseInt(clean.slice(2, 4), 16) || 0,
      b: parseInt(clean.slice(4, 6), 16) || 0,
    };
  }
  return { r: 0, g: 0, b: 0 };
}

function snapDisplayColor(hex: string, isColor: boolean): string {
  const { r, g, b } = hexToRgb(hex);
  if (!isColor) {
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    return luma >= 96 ? '#FFFFFF' : '#000000';
  }
  const r5 = (r >> 3) << 3;
  const g6 = (g >> 2) << 2;
  const b5 = (b >> 3) << 3;
  return `rgb(${r5}, ${g6}, ${b5})`;
}

export function createCompiledAssetPayloadFromCanvas(
  srcCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  isColor: boolean,
  dither = true
): Omit<CompiledDisplayAsset, 'assetKey'> {
  const w = Math.max(1, Math.min(128, Math.round(targetW)));
  const h = Math.max(1, Math.min(128, Math.round(targetH)));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const wCtx = work.getContext('2d');
  if (!wCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  // Cover-crop scale from source canvas onto target bitmap dimensions
  wCtx.fillStyle = '#000000';
  wCtx.fillRect(0, 0, w, h);
  const srcRatio = srcCanvas.width / Math.max(1, srcCanvas.height);
  const dstRatio = w / Math.max(1, h);
  let drawW = w;
  let drawH = h;
  let offsetX = 0;
  let offsetY = 0;
  if (srcRatio > dstRatio) {
    drawW = h * srcRatio;
    offsetX = (w - drawW) / 2;
  } else {
    drawH = w / srcRatio;
    offsetY = (h - drawH) / 2;
  }
  wCtx.drawImage(srcCanvas, offsetX, offsetY, drawW, drawH);

  const imgData = wCtx.getImageData(0, 0, w, h);
  const px = imgData.data;

  if (isColor) {
    const rgb565Words: number[] = [];
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3] / 255;
      const r = Math.round(px[i] * a);
      const g = Math.round(px[i + 1] * a);
      const b = Math.round(px[i + 2] * a);
      const word = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
      rgb565Words.push(word);

      // Snap RGBA back to true RGB565 display fidelity
      px[i] = ((word >> 11) & 0x1f) * 8;
      px[i + 1] = ((word >> 5) & 0x3f) * 4;
      px[i + 2] = (word & 0x1f) * 8;
      px[i + 3] = 255;
    }
    wCtx.putImageData(imgData, 0, 0);
    const dataUrl = work.toDataURL('image/png');
    return {
      width: w,
      height: h,
      isColor: true,
      previewPngBase64: dataUrl.split(',')[1] || '',
      rgb565Words,
    };
  }

  // Monochrome 1-bit packing (MSB first per row matching Adafruit_GFX drawBitmap)
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = px[idx + 3] / 255;
      luma[y * w + x] = (0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2]) * a;
    }
  }

  if (dither) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const oldVal = luma[i];
        const newVal = oldVal >= 128 ? 255 : 0;
        const err = oldVal - newVal;
        luma[i] = newVal;
        if (x + 1 < w) luma[i + 1] += (err * 7) / 16;
        if (y + 1 < h) {
          if (x - 1 >= 0) luma[i + w - 1] += (err * 3) / 16;
          luma[i + w] += (err * 5) / 16;
          if (x + 1 < w) luma[i + w + 1] += (err * 1) / 16;
        }
      }
    }
  }

  const rowBytes = Math.ceil(w / 8);
  const monoBytes: number[] = new Array(rowBytes * h).fill(0);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const isLit = luma[y * w + x] >= 128;
      if (isLit) {
        const byteIndex = y * rowBytes + Math.floor(x / 8);
        monoBytes[byteIndex] |= 0x80 >> (x % 8);
      }
      const pIdx = (y * w + x) * 4;
      const v = isLit ? 255 : 0;
      px[pIdx] = v;
      px[pIdx + 1] = v;
      px[pIdx + 2] = v;
      px[pIdx + 3] = 255;
    }
  }

  wCtx.putImageData(imgData, 0, 0);
  const dataUrl = work.toDataURL('image/png');
  return {
    width: w,
    height: h,
    isColor: false,
    previewPngBase64: dataUrl.split(',')[1] || '',
    monoBytes,
  };
}

export async function quantizeImageFile(
  file: File,
  targetW: number,
  targetH: number,
  isColor: boolean,
  dither = true
): Promise<Omit<CompiledDisplayAsset, 'assetKey'>> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
    el.src = dataUrl;
  });

  const c = document.createElement('canvas');
  c.width = img.naturalWidth || targetW;
  c.height = img.naturalHeight || targetH;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0);

  return createCompiledAssetPayloadFromCanvas(c, targetW, targetH, isColor, dither);
}

export interface BuiltinIconPreset {
  id: string;
  label: string;
  draw: (ctx: CanvasRenderingContext2D, size: number, isColor: boolean) => void;
}

export const BUILT_IN_ICON_PRESETS: BuiltinIconPreset[] = [
  {
    id: 'robot',
    label: 'Bot Face',
    draw: (ctx, s, isColor) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = isColor ? '#38BDF8' : '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(4, 7, s - 8, s - 10, 4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s / 2, 2);
      ctx.lineTo(s / 2, 7);
      ctx.stroke();
      ctx.fillStyle = isColor ? '#38BDF8' : '#FFFFFF';
      ctx.fillRect(s * 0.3, s * 0.44, 3, 3);
      ctx.fillRect(s * 0.7 - 3, s * 0.44, 3, 3);
      ctx.fillRect(s * 0.34, s * 0.67, s * 0.32, 2);
    },
  },
  {
    id: 'spark',
    label: 'AI Spark',
    draw: (ctx, s, isColor) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = isColor ? '#60A5FA' : '#FFFFFF';
      const c = s / 2;
      const r = s * 0.4;
      ctx.beginPath();
      ctx.moveTo(c, c - r);
      ctx.quadraticCurveTo(c, c, c + r, c);
      ctx.quadraticCurveTo(c, c, c, c + r);
      ctx.quadraticCurveTo(c, c, c - r, c);
      ctx.quadraticCurveTo(c, c, c, c - r);
      ctx.fill();
    },
  },
  {
    id: 'mic',
    label: 'Voice Mic',
    draw: (ctx, s, isColor) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = isColor ? '#34D399' : '#FFFFFF';
      ctx.fillStyle = isColor ? '#34D399' : '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(s * 0.36, s * 0.14, s * 0.28, s * 0.46, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s / 2, s * 0.5, s * 0.28, 0, Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s / 2, s * 0.78);
      ctx.lineTo(s / 2, s * 0.9);
      ctx.stroke();
    },
  },
  {
    id: 'wifi',
    label: 'Wi-Fi',
    draw: (ctx, s, isColor) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = isColor ? '#38BDF8' : '#FFFFFF';
      ctx.lineWidth = 2;
      [0.42, 0.27, 0.14].forEach((rad) => {
        ctx.beginPath();
        ctx.arc(s / 2, s * 0.76, s * rad, Math.PI * 1.2, Math.PI * 1.8);
        ctx.stroke();
      });
      ctx.fillStyle = isColor ? '#38BDF8' : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(s / 2, s * 0.78, 2.2, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'bolt',
    label: 'IoT Relay',
    draw: (ctx, s, isColor) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = isColor ? '#FBBF24' : '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(s * 0.56, s * 0.12);
      ctx.lineTo(s * 0.26, s * 0.54);
      ctx.lineTo(s * 0.48, s * 0.54);
      ctx.lineTo(s * 0.4, s * 0.88);
      ctx.lineTo(s * 0.74, s * 0.44);
      ctx.lineTo(s * 0.52, s * 0.44);
      ctx.closePath();
      ctx.fill();
    },
  },
];

export function compileBuiltinIconAsset(
  preset: BuiltinIconPreset,
  size: number,
  isColor: boolean
): Omit<CompiledDisplayAsset, 'assetKey'> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  preset.draw(ctx, size, isColor);
  return createCompiledAssetPayloadFromCanvas(canvas, size, size, isColor, false);
}

function wrapTextToLines(
  rawText: string,
  boxW: number,
  boxH: number,
  fontSize: number,
  wrap: boolean,
  maxLines: number
): string[] {
  const charW = 6 * fontSize;
  const lineH = 8 * fontSize + 2;
  const maxCols = Math.max(1, Math.floor(boxW / charW));
  const allowedLines = Math.max(1, Math.min(maxLines, Math.max(1, Math.floor(boxH / lineH))));
  const clean = (rawText || '').replace(/\r/g, '');

  if (!wrap) {
    return [clean.slice(0, maxCols)];
  }

  const lines: string[] = [];
  const paragraphs = clean.split('\n');
  for (const para of paragraphs) {
    if (lines.length >= allowedLines) break;
    let remaining = para;
    if (!remaining) {
      lines.push('');
      continue;
    }
    while (remaining.length > 0 && lines.length < allowedLines) {
      if (remaining.length <= maxCols) {
        lines.push(remaining);
        remaining = '';
      } else {
        let splitAt = maxCols;
        for (let k = maxCols; k > 0; k--) {
          if (remaining[k] === ' ') {
            splitAt = k;
            break;
          }
        }
        lines.push(remaining.slice(0, splitAt).trim());
        remaining = remaining.slice(splitAt).trim();
      }
    }
  }
  return lines;
}

export function renderDisplaySpecToCanvas(
  canvas: HTMLCanvasElement,
  model: DisplayModelTarget,
  spec: DisplayLayoutSpec,
  vars: DisplayRuntimeVars,
  assetImages: Map<string, HTMLImageElement>,
  options?: { selectedId?: string | null; showGrid?: boolean; animTick?: number }
) {
  const meta = DISPLAY_MODELS[model] || DISPLAY_MODELS.ST7735_128x128;
  if (canvas.width !== meta.width) canvas.width = meta.width;
  if (canvas.height !== meta.height) canvas.height = meta.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;

  const isColor = meta.isColor;
  const bg = spec.background;

  // 1. Background
  const bgImg = bg.mode === 'image' && bg.assetKey ? assetImages.get(bg.assetKey) : undefined;
  if (bgImg) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, meta.width, meta.height);
    ctx.drawImage(bgImg, 0, 0, meta.width, meta.height);
  } else if (isColor && bg.mode === 'gradient') {
    const c1 = hexToRgb(bg.color || '#0B1220');
    const c2 = hexToRgb(bg.gradientEndColor || '#1E3A8A');
    for (let row = 0; row < meta.height; row++) {
      const t = meta.height <= 1 ? 0 : row / (meta.height - 1);
      const r = Math.round(c1.r + (c2.r - c1.r) * t);
      const g = Math.round(c1.g + (c2.g - c1.g) * t);
      const b = Math.round(c1.b + (c2.b - c1.b) * t);
      ctx.fillStyle = snapDisplayColor(
        `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`,
        true
      );
      ctx.fillRect(0, row, meta.width, 1);
    }
  } else {
    ctx.fillStyle = snapDisplayColor(bg.color || '#000000', isColor);
    ctx.fillRect(0, 0, meta.width, meta.height);
  }

  // 2. Elements
  const tick = options?.animTick ?? 0;
  for (const el of spec.elements) {
    if (!el.visible) continue;
    const x = Math.round(el.x);
    const y = Math.round(el.y);
    const w = Math.max(1, Math.round(el.w));
    const h = Math.max(1, Math.round(el.h));
    const fg = snapDisplayColor(el.color || '#FFFFFF', isColor);
    const fill = snapDisplayColor(el.fillColor || el.color || '#1E293B', isColor);

    switch (el.type) {
      case 'rect': {
        if (el.useFill !== false) {
          ctx.fillStyle = fill;
          ctx.fillRect(x, y, w, h);
        }
        if (el.useStroke) {
          ctx.strokeStyle = fg;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        }
        break;
      }
      case 'roundRect': {
        const rad = Math.max(1, Math.round(el.radius ?? 4));
        if (el.useFill !== false) {
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.roundRect(x, y, w, h, rad);
          ctx.fill();
        }
        if (el.useStroke) {
          ctx.strokeStyle = fg;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1), rad);
          ctx.stroke();
        }
        break;
      }
      case 'circle': {
        const r = Math.max(1, Math.floor(Math.min(w, h) / 2));
        const cx = x + Math.floor(w / 2);
        const cy = y + Math.floor(h / 2);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        if (el.useFill !== false) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (el.useStroke) {
          ctx.strokeStyle = fg;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        break;
      }
      case 'line': {
        ctx.strokeStyle = fg;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, y + 0.5);
        ctx.lineTo(Math.round(el.x + el.w) + 0.5, Math.round(el.y + el.h) + 0.5);
        ctx.stroke();
        break;
      }
      case 'image': {
        const img = el.assetKey ? assetImages.get(el.assetKey) : undefined;
        if (img) {
          ctx.drawImage(img, x, y, img.naturalWidth || w, img.naturalHeight || h);
        } else {
          ctx.strokeStyle = fg;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + w, y + h);
          ctx.moveTo(x + w, y);
          ctx.lineTo(x, y + h);
          ctx.stroke();
        }
        break;
      }
      case 'waveform': {
        const bars = Math.max(4, Math.min(16, Math.floor(w / 5)));
        const barW = Math.max(2, Math.floor((w - (bars - 1) * 2) / bars));
        const stepX = Math.max(3, Math.floor(w / bars));
        ctx.fillStyle = fg;
        for (let b = 0; b < bars; b++) {
          const waveOffset =
            (Math.sin(tick * 0.25 + b * 0.9) + 1) * (vars.audioLevel > 20 ? 28 : 4);
          const lvl = Math.max(12, Math.min(100, vars.audioLevel + waveOffset));
          const bh = Math.max(2, Math.floor((h * lvl) / 100));
          ctx.fillRect(x + b * stepX, y + (h - bh), barW, bh);
        }
        break;
      }
      case 'progress': {
        const bgBar = snapDisplayColor(el.fillColor || '#1E293B', isColor);
        let pct = Math.min(100, Math.max(0, Math.round(el.progressValue ?? 75)));
        if ((el.binding || '').includes('iot_relay_1')) {
          pct = vars.iotRelay1 === 'ON' ? 100 : 10;
        } else if ((el.binding || '').includes('wifi_rssi')) {
          const dbm = parseInt(vars.wifiRssi, 10);
          pct = Number.isFinite(dbm) ? Math.min(100, Math.max(10, (dbm + 95) * 1.6)) : 70;
        }
        ctx.fillStyle = bgBar;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 2);
        ctx.fill();
        const fillW = Math.max(2, Math.floor(((w - 2) * pct) / 100));
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 1, fillW, Math.max(2, h - 2), 2);
        ctx.fill();
        break;
      }
      case 'text': {
        const fontSize = el.fontSize === 3 ? 3 : el.fontSize === 2 ? 2 : 1;
        const resolved = resolveDisplayVariables(el.text || el.binding || '{{response_text}}', vars);
        const lines = wrapTextToLines(
          resolved,
          w,
          h,
          fontSize,
          el.wrap !== false,
          el.maxLines ?? 6
        );
        const charW = 6 * fontSize;
        const lineH = 8 * fontSize + 2;

        ctx.fillStyle = fg;
        ctx.font = `bold ${7 * fontSize}px monospace`;
        ctx.textBaseline = 'top';

        lines.forEach((line, idx) => {
          const curY = y + idx * lineH;
          const textW = line.length * charW;
          let curX = x;
          if (el.align === 'center') curX = x + Math.max(0, Math.floor((w - textW) / 2));
          else if (el.align === 'right') curX = x + Math.max(0, w - textW);
          ctx.fillText(line, curX, curY);
        });
        break;
      }
    }
  }

  // 3. Optional 8px Design Grid
  if (options?.showGrid) {
    ctx.strokeStyle = isColor ? 'rgba(148, 163, 184, 0.22)' : 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    for (let gx = 8; gx < meta.width; gx += 8) {
      ctx.beginPath();
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, meta.height);
      ctx.stroke();
    }
    for (let gy = 8; gy < meta.height; gy += 8) {
      ctx.beginPath();
      ctx.moveTo(0, gy + 0.5);
      ctx.lineTo(meta.width, gy + 0.5);
      ctx.stroke();
    }
  }

  // 4. Optional Editor Selection Box
  if (options?.selectedId) {
    const sel = spec.elements.find((e) => e.id === options.selectedId);
    if (sel) {
      const sx = Math.round(sel.x);
      const sy = Math.round(sel.y);
      const sw = Math.max(4, Math.round(sel.w));
      const sh = Math.max(4, Math.round(sel.h));
      ctx.save();
      ctx.strokeStyle = '#38BDF8';
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
      ctx.setLineDash([]);
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(sx + sw - 4, sy + sh - 4, 4, 4);
      ctx.restore();
    }
  }
}

export interface StarterTemplate {
  id: string;
  name: string;
  model: DisplayModelTarget;
  description: string;
  spec: DisplayLayoutSpec;
}

export const STARTER_DISPLAY_TEMPLATES: StarterTemplate[] = [
  {
    id: 'st7735-cyber-hud',
    name: 'Cyber Assistant HUD',
    model: 'ST7735_128x128',
    description: 'Deep gradient, cyan status card, audio spectrum & AI response card.',
    spec: {
      background: {
        mode: 'gradient',
        color: '#071326',
        gradientEndColor: '#0F172A',
      },
      elements: [
        {
          id: 'hdr-card',
          name: 'Header Bar',
          type: 'roundRect',
          visible: true,
          x: 4,
          y: 4,
          w: 120,
          h: 22,
          color: '#1D4ED8',
          fillColor: '#0F294A',
          useFill: true,
          useStroke: true,
          radius: 4,
        },
        {
          id: 'agent-title',
          name: 'Agent Name',
          type: 'text',
          visible: true,
          x: 9,
          y: 11,
          w: 68,
          h: 10,
          color: '#E0F2FE',
          text: '{{agent_name}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'status-badge',
          name: 'Status Text',
          type: 'text',
          visible: true,
          x: 78,
          y: 11,
          w: 42,
          h: 10,
          color: '#38BDF8',
          text: '{{status}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'resp-card',
          name: 'Response Card',
          type: 'roundRect',
          visible: true,
          x: 4,
          y: 30,
          w: 120,
          h: 64,
          color: '#1E293B',
          fillColor: '#0B1528',
          useFill: true,
          useStroke: true,
          radius: 5,
        },
        {
          id: 'resp-text',
          name: 'AI Response',
          type: 'text',
          visible: true,
          x: 8,
          y: 35,
          w: 112,
          h: 54,
          color: '#F8FAFC',
          text: '{{response_text}}',
          fontSize: 1,
          align: 'left',
          wrap: true,
          maxLines: 5,
        },
        {
          id: 'wave-live',
          name: 'Audio Spectrum',
          type: 'waveform',
          visible: true,
          x: 6,
          y: 98,
          w: 66,
          h: 14,
          color: '#38BDF8',
        },
        {
          id: 'relay-txt',
          name: 'IoT Relay Badge',
          type: 'text',
          visible: true,
          x: 76,
          y: 101,
          w: 46,
          h: 10,
          color: '#34D399',
          text: 'IO:{{iot_relay_1}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'footer-line',
          name: 'Divider',
          type: 'line',
          visible: true,
          x: 4,
          y: 115,
          w: 120,
          h: 0,
          color: '#1E3A8A',
        },
        {
          id: 'wifi-txt',
          name: 'Wi-Fi RSSI',
          type: 'text',
          visible: true,
          x: 6,
          y: 118,
          w: 62,
          h: 9,
          color: '#94A3B8',
          text: '{{wifi_rssi}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'uptime-txt',
          name: 'Uptime',
          type: 'text',
          visible: true,
          x: 74,
          y: 118,
          w: 48,
          h: 9,
          color: '#94A3B8',
          text: '{{time_uptime}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
      ],
    },
  },
  {
    id: 'st7735-minimal-light',
    name: 'Crisp Studio Card',
    model: 'ST7735_128x128',
    description: 'Clean light daylight theme with cobalt banner and progress bar.',
    spec: {
      background: { mode: 'solid', color: '#F1F5F9' },
      elements: [
        {
          id: 'top-banner',
          name: 'Cobalt Header',
          type: 'rect',
          visible: true,
          x: 0,
          y: 0,
          w: 128,
          h: 24,
          color: '#1677FF',
          fillColor: '#1677FF',
          useFill: true,
        },
        {
          id: 'brand-title',
          name: 'Agent Title',
          type: 'text',
          visible: true,
          x: 6,
          y: 8,
          w: 76,
          h: 10,
          color: '#FFFFFF',
          text: '{{agent_name}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'status-val',
          name: 'Status',
          type: 'text',
          visible: true,
          x: 84,
          y: 8,
          w: 38,
          h: 10,
          color: '#DBEAFE',
          text: '{{status}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'card-bg',
          name: 'Message Card',
          type: 'roundRect',
          visible: true,
          x: 6,
          y: 30,
          w: 116,
          h: 66,
          color: '#CBD5E1',
          fillColor: '#FFFFFF',
          useFill: true,
          useStroke: true,
          radius: 6,
        },
        {
          id: 'msg-body',
          name: 'AI Response',
          type: 'text',
          visible: true,
          x: 11,
          y: 36,
          w: 106,
          h: 56,
          color: '#0F172A',
          text: '{{response_text}}',
          fontSize: 1,
          align: 'left',
          wrap: true,
          maxLines: 5,
        },
        {
          id: 'sig-bar',
          name: 'Wi-Fi Bar',
          type: 'progress',
          visible: true,
          x: 6,
          y: 104,
          w: 116,
          h: 7,
          color: '#1677FF',
          fillColor: '#CBD5E1',
          binding: '{{wifi_rssi}}',
          progressValue: 80,
        },
        {
          id: 'dev-footer',
          name: 'Device & Relay',
          type: 'text',
          visible: true,
          x: 6,
          y: 116,
          w: 116,
          h: 9,
          color: '#475569',
          text: '{{device_name}} | {{iot_relay_1}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
      ],
    },
  },
  {
    id: 'oled-128x64-split',
    name: 'OLED Split Dashboard',
    model: 'SSD1306_128x64',
    description: 'High-contrast 1-bit layout with status header, AI reply & mini waveform.',
    spec: {
      background: { mode: 'solid', color: '#000000' },
      elements: [
        {
          id: 'oled-hdr-bg',
          name: 'Header Accent',
          type: 'rect',
          visible: true,
          x: 0,
          y: 0,
          w: 128,
          h: 12,
          color: '#FFFFFF',
          fillColor: '#FFFFFF',
          useFill: true,
        },
        {
          id: 'oled-agent',
          name: 'Agent Name',
          type: 'text',
          visible: true,
          x: 3,
          y: 2,
          w: 72,
          h: 9,
          color: '#000000',
          text: '{{agent_name}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'oled-status',
          name: 'Status',
          type: 'text',
          visible: true,
          x: 78,
          y: 2,
          w: 47,
          h: 9,
          color: '#000000',
          text: '{{status}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'oled-reply',
          name: 'Response Text',
          type: 'text',
          visible: true,
          x: 2,
          y: 15,
          w: 124,
          h: 34,
          color: '#FFFFFF',
          text: '{{response_text}}',
          fontSize: 1,
          align: 'left',
          wrap: true,
          maxLines: 3,
        },
        {
          id: 'oled-div',
          name: 'Footer Line',
          type: 'line',
          visible: true,
          x: 0,
          y: 51,
          w: 128,
          h: 0,
          color: '#FFFFFF',
        },
        {
          id: 'oled-wave',
          name: 'Audio Bars',
          type: 'waveform',
          visible: true,
          x: 2,
          y: 53,
          w: 52,
          h: 10,
          color: '#FFFFFF',
        },
        {
          id: 'oled-io',
          name: 'Telemetry',
          type: 'text',
          visible: true,
          x: 60,
          y: 54,
          w: 66,
          h: 9,
          color: '#FFFFFF',
          text: 'IO:{{iot_relay_1}} {{wifi_rssi}}',
          fontSize: 1,
          align: 'right',
          wrap: false,
          maxLines: 1,
        },
      ],
    },
  },
  {
    id: 'oled-128x32-compact',
    name: 'OLED 128x32 Banner',
    model: 'SSD1306_128x32',
    description: 'Compact 32px ticker for status, response & equalizer.',
    spec: {
      background: { mode: 'solid', color: '#000000' },
      elements: [
        {
          id: 'c32-status',
          name: 'Status',
          type: 'text',
          visible: true,
          x: 1,
          y: 1,
          w: 76,
          h: 9,
          color: '#FFFFFF',
          text: '{{agent_name}}:{{status}}',
          fontSize: 1,
          align: 'left',
          wrap: false,
          maxLines: 1,
        },
        {
          id: 'c32-wave',
          name: 'Wave',
          type: 'waveform',
          visible: true,
          x: 84,
          y: 1,
          w: 42,
          h: 9,
          color: '#FFFFFF',
        },
        {
          id: 'c32-line',
          name: 'Divider',
          type: 'line',
          visible: true,
          x: 0,
          y: 11,
          w: 128,
          h: 0,
          color: '#FFFFFF',
        },
        {
          id: 'c32-reply',
          name: 'Response',
          type: 'text',
          visible: true,
          x: 1,
          y: 13,
          w: 126,
          h: 19,
          color: '#FFFFFF',
          text: '{{response_text}}',
          fontSize: 1,
          align: 'left',
          wrap: true,
          maxLines: 2,
        },
      ],
    },
  },
];

export function cloneTemplateSpec(model: DisplayModelTarget): DisplayLayoutSpec {
  const match =
    STARTER_DISPLAY_TEMPLATES.find((t) => t.model === model) ||
    STARTER_DISPLAY_TEMPLATES.find((t) =>
      model === 'SH1106_128x64' ? t.model === 'SSD1306_128x64' : false
    ) ||
    STARTER_DISPLAY_TEMPLATES[0];
  return JSON.parse(JSON.stringify(match.spec)) as DisplayLayoutSpec;
}

export async function loadAssetImagesForSpec(
  spec: DisplayLayoutSpec,
  existingMap: Map<string, HTMLImageElement>,
  fetcher: (key: string) => Promise<CompiledDisplayAsset>
): Promise<boolean> {
  const keys = new Set<string>();
  if (spec.background?.mode === 'image' && spec.background.assetKey) {
    keys.add(spec.background.assetKey);
  }
  for (const el of spec.elements || []) {
    if (el.type === 'image' && el.assetKey) {
      keys.add(el.assetKey);
    }
  }

  let updated = false;
  await Promise.all(
    Array.from(keys).map(async (key) => {
      if (existingMap.has(key)) return;
      try {
        const asset = await fetcher(key);
        if (!asset?.previewPngBase64) return;
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode asset PNG'));
          el.src = `data:image/png;base64,${asset.previewPngBase64}`;
        });
        existingMap.set(key, img);
        updated = true;
      } catch {
        // Ignore unavailable asset
      }
    })
  );
  return updated;
}
