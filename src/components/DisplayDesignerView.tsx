import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Palette,
  Plus,
  Save,
  Trash2,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  Copy,
  Image as ImageIcon,
  Type,
  Square,
  Circle,
  Minus,
  AudioLines,
  SlidersHorizontal,
  Grid3X3,
  Play,
  Pause,
  Upload,
  Sparkles,
  Cpu,
  Check,
  Loader2,
  LayoutTemplate,
} from 'lucide-react';
import type {
  CompiledDisplayAsset,
  Device,
  DisplayElement,
  DisplayElementType,
  DisplayLayout,
  DisplayLayoutSpec,
  DisplayModelTarget,
} from '../types.ts';
import type { UiLanguage } from '../lib/i18n.ts';
import { apiRequest } from '../lib/api.ts';
import {
  BUILT_IN_ICON_PRESETS,
  cloneTemplateSpec,
  compileBuiltinIconAsset,
  DEFAULT_RUNTIME_VARS,
  DISPLAY_MODELS,
  DISPLAY_VARIABLES,
  loadAssetImagesForSpec,
  quantizeImageFile,
  renderDisplaySpecToCanvas,
  STARTER_DISPLAY_TEMPLATES,
  type BuiltinIconPreset,
  type DisplayRuntimeVars,
} from '../lib/displayRenderer.ts';

interface DisplayDesignerViewProps {
  layouts: DisplayLayout[];
  devices: Device[];
  language: UiLanguage;
  onChanged: () => Promise<void>;
  onBuildWithLayout: (model: DisplayModelTarget, layoutId: string) => void;
}

export function DisplayDesignerView({
  layouts,
  devices,
  language,
  onChanged,
  onBuildWithLayout,
}: DisplayDesignerViewProps) {
  const [activeLayoutId, setActiveLayoutId] = useState<string | null>(layouts[0]?.id || null);
  const [name, setName] = useState<string>(layouts[0]?.name || 'Cyber Assistant HUD');
  const [displayModel, setDisplayModel] = useState<DisplayModelTarget>(
    layouts[0]?.displayModel || 'ST7735_128x128'
  );
  const [spec, setSpec] = useState<DisplayLayoutSpec>(
    layouts[0]?.spec
      ? JSON.parse(JSON.stringify(layouts[0].spec))
      : cloneTemplateSpec('ST7735_128x128')
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bindDeviceId, setBindDeviceId] = useState<string>('');
  const [showGrid, setShowGrid] = useState(true);
  const [animatePreview, setAnimatePreview] = useState(true);
  const [animTick, setAnimTick] = useState(0);
  const [simVars, setSimVars] = useState<DisplayRuntimeVars>(DEFAULT_RUNTIME_VARS);
  const [ditherUpload, setDitherUpload] = useState(true);
  const [templatesOpen, setTemplatesOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const elFileInputRef = useRef<HTMLInputElement>(null);
  const assetImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [assetRenderNonce, setAssetRenderNonce] = useState(0);

  const dragStateRef = useRef<{
    mode: 'move' | 'resize';
    elementId: string;
    startCanvasX: number;
    startCanvasY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const modelMeta = DISPLAY_MODELS[displayModel] || DISPLAY_MODELS.ST7735_128x128;
  const selectedElement = spec.elements.find((e) => e.id === selectedId) || null;

  // Load saved layout when selected
  const selectExistingLayout = useCallback(
    (layout: DisplayLayout) => {
      setActiveLayoutId(layout.id);
      setName(layout.name);
      setDisplayModel(layout.displayModel);
      setSpec(JSON.parse(JSON.stringify(layout.spec)) as DisplayLayoutSpec);
      setSelectedId(null);
      const boundDev = devices.find((d) => d.displayLayoutId === layout.id);
      setBindDeviceId(boundDev?.id || '');
      setError(null);
    },
    [devices]
  );

  // If layouts array populates asynchronously on first load, select first layout
  useEffect(() => {
    if (!activeLayoutId && layouts.length > 0) {
      selectExistingLayout(layouts[0]);
    }
  }, [layouts, activeLayoutId, selectExistingLayout]);

  // Load RustFS images referenced in spec
  useEffect(() => {
    let cancelled = false;
    void loadAssetImagesForSpec(spec, assetImagesRef.current, async (key) => {
      const res = await apiRequest<{ asset: CompiledDisplayAsset }>(
        `/api/display-assets/load?key=${encodeURIComponent(key)}`
      );
      return res.asset;
    }).then((changed) => {
      if (!cancelled && changed) {
        setAssetRenderNonce((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [spec]);

  // Animation ticker for live waveform preview
  useEffect(() => {
    if (!animatePreview) return;
    const timer = window.setInterval(() => {
      setAnimTick((t) => t + 1);
    }, 90);
    return () => window.clearInterval(timer);
  }, [animatePreview]);

  // Re-render HTML5 pixel canvas whenever layout, simulator vars, selection, or loaded assets change
  useEffect(() => {
    if (!canvasRef.current) return;
    renderDisplaySpecToCanvas(
      canvasRef.current,
      displayModel,
      spec,
      simVars,
      assetImagesRef.current,
      {
        selectedId,
        showGrid,
        animTick,
      }
    );
  }, [displayModel, spec, simVars, selectedId, showGrid, animTick, assetRenderNonce]);

  const handleNewLayout = () => {
    setActiveLayoutId(null);
    setName(`${modelMeta.shortLabel} Custom UI`);
    setSpec(cloneTemplateSpec(displayModel));
    setSelectedId(null);
    setError(null);
  };

  const handleChangeModel = (nextModel: DisplayModelTarget) => {
    setDisplayModel(nextModel);
    const nextMeta = DISPLAY_MODELS[nextModel];
    // Clamp existing elements or offer clean template if canvas height shrinks drastically
    setSpec((prev) => ({
      ...prev,
      elements: prev.elements.map((el) => ({
        ...el,
        x: Math.max(0, Math.min(nextMeta.width - 4, el.x)),
        y: Math.max(0, Math.min(nextMeta.height - 4, el.y)),
        w: Math.min(nextMeta.width, el.w),
        h: Math.min(nextMeta.height, el.h),
      })),
    }));
  };

  const uploadCompiledAssetToRustFs = async (
    compiled: Omit<CompiledDisplayAsset, 'assetKey'>
  ): Promise<CompiledDisplayAsset> => {
    const res = await apiRequest<{ asset: CompiledDisplayAsset }>('/api/display-assets', {
      method: 'POST',
      body: JSON.stringify(compiled),
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode preview PNG'));
      el.src = `data:image/png;base64,${res.asset.previewPngBase64}`;
    });
    assetImagesRef.current.set(res.asset.assetKey, img);
    setAssetRenderNonce((n) => n + 1);
    return res.asset;
  };

  const addElement = (type: DisplayElementType) => {
    const id = `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const isColor = modelMeta.isColor;
    const hCap = modelMeta.height;
    let newEl: DisplayElement;

    switch (type) {
      case 'text':
        newEl = {
          id,
          name: 'Bound Text',
          type: 'text',
          visible: true,
          x: 6,
          y: Math.min(hCap - 14, 24),
          w: 116,
          h: hCap <= 32 ? 18 : 34,
          color: isColor ? '#F8FAFC' : '#FFFFFF',
          text: '{{response_text}}',
          fontSize: 1,
          align: 'left',
          wrap: true,
          maxLines: hCap <= 32 ? 2 : 4,
        };
        break;
      case 'rect':
        newEl = {
          id,
          name: 'Rectangle',
          type: 'rect',
          visible: true,
          x: 8,
          y: 8,
          w: 48,
          h: Math.min(20, hCap - 8),
          color: isColor ? '#38BDF8' : '#FFFFFF',
          fillColor: isColor ? '#0F294A' : '#FFFFFF',
          useFill: true,
          useStroke: true,
        };
        break;
      case 'roundRect':
        newEl = {
          id,
          name: 'Rounded Card',
          type: 'roundRect',
          visible: true,
          x: 6,
          y: Math.min(hCap - 24, 26),
          w: 116,
          h: Math.min(40, hCap - 8),
          color: isColor ? '#38BDF8' : '#FFFFFF',
          fillColor: isColor ? '#0F172A' : '#000000',
          useFill: true,
          useStroke: true,
          radius: 4,
        };
        break;
      case 'circle':
        newEl = {
          id,
          name: 'Circle',
          type: 'circle',
          visible: true,
          x: 52,
          y: Math.max(2, Math.floor(hCap / 2) - 10),
          w: 20,
          h: 20,
          color: isColor ? '#38BDF8' : '#FFFFFF',
          fillColor: isColor ? '#1677FF' : '#FFFFFF',
          useFill: true,
          useStroke: false,
        };
        break;
      case 'line':
        newEl = {
          id,
          name: 'Divider Line',
          type: 'line',
          visible: true,
          x: 4,
          y: Math.floor(hCap / 2),
          w: 120,
          h: 0,
          color: isColor ? '#38BDF8' : '#FFFFFF',
        };
        break;
      case 'waveform':
        newEl = {
          id,
          name: 'Audio Spectrum',
          type: 'waveform',
          visible: true,
          x: 8,
          y: Math.max(2, hCap - 18),
          w: 64,
          h: 14,
          color: isColor ? '#38BDF8' : '#FFFFFF',
        };
        break;
      case 'progress':
        newEl = {
          id,
          name: 'Progress Bar',
          type: 'progress',
          visible: true,
          x: 8,
          y: Math.max(2, hCap - 12),
          w: 112,
          h: 7,
          color: isColor ? '#1677FF' : '#FFFFFF',
          fillColor: isColor ? '#1E293B' : '#000000',
          binding: '{{wifi_rssi}}',
          progressValue: 75,
        };
        break;
      case 'image':
        newEl = {
          id,
          name: 'Bitmap Image',
          type: 'image',
          visible: true,
          x: 8,
          y: Math.max(2, Math.floor(hCap / 2) - 12),
          w: 24,
          h: 24,
          color: '#FFFFFF',
          assetKey: null,
        };
        break;
    }

    setSpec((prev) => ({ ...prev, elements: [...prev.elements, newEl] }));
    setSelectedId(id);
  };

  const handleInsertBuiltinIcon = async (preset: BuiltinIconPreset) => {
    setUploadingAsset(true);
    setError(null);
    try {
      const size = modelMeta.height <= 32 ? 16 : 24;
      const compiled = compileBuiltinIconAsset(preset, size, modelMeta.isColor);
      const uploaded = await uploadCompiledAssetToRustFs(compiled);

      if (selectedElement?.type === 'image') {
        updateElement(selectedElement.id, {
          w: size,
          h: size,
          assetKey: uploaded.assetKey,
          name: preset.label,
        });
      } else {
        const id = `img_${Date.now().toString(36)}`;
        setSpec((prev) => ({
          ...prev,
          elements: [
            ...prev.elements,
            {
              id,
              name: preset.label,
              type: 'image',
              visible: true,
              x: Math.floor((modelMeta.width - size) / 2),
              y: Math.max(2, Math.floor((modelMeta.height - size) / 2)),
              w: size,
              h: size,
              color: '#FFFFFF',
              assetKey: uploaded.assetKey,
            },
          ],
        }));
        setSelectedId(id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload built-in icon.');
    } finally {
      setUploadingAsset(false);
    }
  };

  const handleUploadElementImage = async (file: File, targetEl: DisplayElement) => {
    setUploadingAsset(true);
    setError(null);
    try {
      const w = Math.max(8, Math.min(128, Math.round(targetEl.w)));
      const h = Math.max(8, Math.min(modelMeta.height, Math.round(targetEl.h)));
      const compiled = await quantizeImageFile(file, w, h, modelMeta.isColor, ditherUpload);
      const uploaded = await uploadCompiledAssetToRustFs(compiled);
      updateElement(targetEl.id, {
        w: uploaded.width,
        h: uploaded.height,
        assetKey: uploaded.assetKey,
        name: file.name.slice(0, 20),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process image.');
    } finally {
      setUploadingAsset(false);
    }
  };

  const handleUploadBackgroundImage = async (file: File) => {
    setUploadingAsset(true);
    setError(null);
    try {
      const compiled = await quantizeImageFile(
        file,
        modelMeta.width,
        modelMeta.height,
        modelMeta.isColor,
        ditherUpload
      );
      const uploaded = await uploadCompiledAssetToRustFs(compiled);
      setSpec((prev) => ({
        ...prev,
        background: {
          ...prev.background,
          mode: 'image',
          assetKey: uploaded.assetKey,
          dither: ditherUpload,
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload background image.');
    } finally {
      setUploadingAsset(false);
    }
  };

  const updateElement = (id: string, patch: Partial<DisplayElement>) => {
    setSpec((prev) => ({
      ...prev,
      elements: prev.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    }));
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    setSpec((prev) => {
      const idx = prev.elements.findIndex((e) => e.id === id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= prev.elements.length) return prev;
      const copy = [...prev.elements];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return { ...prev, elements: copy };
    });
  };

  const duplicateElement = (el: DisplayElement) => {
    const id = `el_${Date.now().toString(36)}`;
    const clone: DisplayElement = {
      ...el,
      id,
      name: `${el.name} Copy`,
      x: Math.min(modelMeta.width - 6, el.x + 4),
      y: Math.min(modelMeta.height - 6, el.y + 4),
    };
    setSpec((prev) => ({ ...prev, elements: [...prev.elements, clone] }));
    setSelectedId(id);
  };

  const deleteElement = (id: string) => {
    setSpec((prev) => ({
      ...prev,
      elements: prev.elements.filter((e) => e.id !== id),
    }));
    if (selectedId === id) setSelectedId(null);
  };

  // Interactive Canvas Drag / Resize
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * modelMeta.width;
    const y = ((e.clientY - rect.top) / rect.height) * modelMeta.height;
    return { x, y };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getCanvasCoords(e);

    // Check resize handle of currently selected element first
    if (selectedElement) {
      const rx = selectedElement.x + selectedElement.w;
      const ry = selectedElement.y + selectedElement.h;
      if (Math.abs(x - rx) <= 6 && Math.abs(y - ry) <= 6) {
        dragStateRef.current = {
          mode: 'resize',
          elementId: selectedElement.id,
          startCanvasX: x,
          startCanvasY: y,
          origX: selectedElement.x,
          origY: selectedElement.y,
          origW: selectedElement.w,
          origH: selectedElement.h,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Hit test topmost visible element
    for (let i = spec.elements.length - 1; i >= 0; i--) {
      const el = spec.elements[i];
      if (!el.visible) continue;
      const hitH = el.type === 'line' ? Math.max(6, Math.abs(el.h)) : Math.max(6, el.h);
      const hitY = el.type === 'line' ? el.y - 3 : el.y;
      if (x >= el.x && x <= el.x + Math.max(6, el.w) && y >= hitY && y <= hitY + hitH) {
        setSelectedId(el.id);
        dragStateRef.current = {
          mode: 'move',
          elementId: el.id,
          startCanvasX: x,
          startCanvasY: y,
          origX: el.x,
          origY: el.y,
          origW: el.w,
          origH: el.h,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    setSelectedId(null);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const { x, y } = getCanvasCoords(e);
    const dx = Math.round(x - drag.startCanvasX);
    const dy = Math.round(y - drag.startCanvasY);

    if (drag.mode === 'move') {
      updateElement(drag.elementId, {
        x: Math.max(-64, Math.min(modelMeta.width - 4, drag.origX + dx)),
        y: Math.max(-64, Math.min(modelMeta.height - 4, drag.origY + dy)),
      });
    } else {
      updateElement(drag.elementId, {
        w: Math.max(4, Math.min(modelMeta.width, drag.origW + dx)),
        h: Math.max(0, Math.min(modelMeta.height, drag.origH + dy)),
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current) {
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleSaveLayout = async (): Promise<string | null> => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      let savedId = activeLayoutId;
      if (activeLayoutId) {
        await apiRequest<{ layout: DisplayLayout }>(`/api/display-layouts/${activeLayoutId}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: name.trim() || 'Custom UI', displayModel, spec }),
        });
      } else {
        const res = await apiRequest<{ layout: DisplayLayout }>('/api/display-layouts', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim() || 'Custom UI', displayModel, spec }),
        });
        savedId = res.layout.id;
        setActiveLayoutId(res.layout.id);
      }

      if (bindDeviceId && savedId) {
        await apiRequest(`/api/devices/${bindDeviceId}`, {
          method: 'PATCH',
          body: JSON.stringify({ displayLayoutId: savedId }),
        });
      }

      await onChanged();
      setSavedNotice('Saved & synced');
      setTimeout(() => setSavedNotice(null), 2200);
      return savedId;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save display layout.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLayout = async () => {
    if (!activeLayoutId) return;
    setSaving(true);
    try {
      await apiRequest(`/api/display-layouts/${activeLayoutId}`, { method: 'DELETE' });
      setActiveLayoutId(null);
      await onChanged();
      handleNewLayout();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete display layout.');
    } finally {
      setSaving(false);
    }
  };

  const screenBoxClass =
    displayModel === 'ST7735_128x128'
      ? 'w-[340px] sm:w-[384px] aspect-square'
      : displayModel === 'SSD1306_128x32'
        ? 'w-[340px] sm:w-[448px] aspect-[4/1]'
        : 'w-[340px] sm:w-[448px] aspect-[2/1]';

  return (
    <div className="space-y-4">
      {/* Studio Toolbar */}
      <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl px-5 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF] flex items-center justify-center shrink-0">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-[15px] font-semibold text-[#111827] dark:text-white leading-tight">
              {language === 'id' ? 'Desain Layar LCD / OLED' : 'Embedded Display UI Designer'}
            </h1>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              {language === 'id'
                ? 'Rancang tampilan hardware & kompilasi bitmap PROGMEM ke firmware'
                : 'Visual screen studio compiling directly into ui_layout.h PROGMEM C++'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeLayoutId || '__new__'}
            onChange={(e) => {
              if (e.target.value === '__new__') {
                handleNewLayout();
              } else {
                const found = layouts.find((l) => l.id === e.target.value);
                if (found) selectExistingLayout(found);
              }
            }}
            aria-label="Saved Display Layouts"
            className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[12.5px] font-medium"
          >
            <option value="__new__">+ New Unsaved Layout</option>
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({DISPLAY_MODELS[l.displayModel]?.shortLabel || l.displayModel})
              </option>
            ))}
          </select>

          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Layout name"
            aria-label="Layout Name"
            className="h-9 w-40 sm:w-48 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
          />

          <select
            value={displayModel}
            onChange={(e) => handleChangeModel(e.target.value as DisplayModelTarget)}
            aria-label="Target LCD or OLED Model"
            className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[12.5px] font-mono"
          >
            {Object.values(DISPLAY_MODELS).map((m) => (
              <option key={m.id} value={m.id}>
                {m.shortLabel}
              </option>
            ))}
          </select>

          <div className="relative">
            <button
              type="button"
              onClick={() => setTemplatesOpen((v) => !v)}
              className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LayoutTemplate className="w-3.5 h-3.5 text-[#1677FF]" />
              <span>Templates</span>
            </button>
            {templatesOpen && (
              <div className="absolute right-0 mt-1.5 w-72 bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] rounded-xl shadow-lg p-1.5 z-40 space-y-1">
                {STARTER_DISPLAY_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setDisplayModel(tpl.model);
                      setName(tpl.name);
                      setSpec(JSON.parse(JSON.stringify(tpl.spec)) as DisplayLayoutSpec);
                      setSelectedId(null);
                      setTemplatesOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#334155]/60"
                  >
                    <p className="text-[12.5px] font-medium text-[#111827] dark:text-white flex items-center justify-between">
                      <span>{tpl.name}</span>
                      <span className="text-[10.5px] font-mono text-[#6B7280]">{tpl.model.split('_')[0]}</span>
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                      {tpl.description}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveLayout()}
            className="h-9 px-3.5 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-60 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : savedNotice ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{savedNotice || 'Save Layout'}</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              const id = await handleSaveLayout();
              if (id) onBuildWithLayout(displayModel, id);
            }}
            className="h-9 px-3 rounded-lg border border-[#1677FF] text-[#1677FF] hover:bg-[#EFF6FF] dark:hover:bg-[#1E3A8A]/20 text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Flash Build</span>
          </button>

          {activeLayoutId && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDeleteLayout()}
              title="Delete Layout"
              className="h-9 w-9 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[#DC2626] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] px-4 py-2 text-[12.5px] text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Main 3-Column Studio */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left Panel: Add Widgets, Built-in Icons & Layer Stack */}
        <div className="xl:col-span-3 space-y-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3">
            <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-[#1677FF]" />
              <span>Add Elements</span>
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { type: 'text', label: 'Variable Text', icon: Type },
                  { type: 'image', label: 'Image / Logo', icon: ImageIcon },
                  { type: 'roundRect', label: 'Round Card', icon: Square },
                  { type: 'rect', label: 'Rectangle', icon: Square },
                  { type: 'circle', label: 'Circle', icon: Circle },
                  { type: 'line', label: 'Divider Line', icon: Minus },
                  { type: 'waveform', label: 'Spectrum', icon: AudioLines },
                  { type: 'progress', label: 'Progress Bar', icon: SlidersHorizontal },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => addElement(item.type)}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] hover:border-[#1677FF] hover:bg-[#EFF6FF]/60 dark:hover:bg-[#1E293B] text-[11.5px] font-medium text-[#374151] dark:text-[#E2E8F0] flex items-center gap-1.5"
                  >
                    <Icon className="w-3.5 h-3.5 text-[#1677FF] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[#F1F5F9] dark:border-[#1F2937] space-y-1.5">
              <p className="text-[11.5px] font-medium text-[#6B7280] flex items-center justify-between">
                <span>Built-in Icons (RustFS PROGMEM)</span>
                {uploadingAsset && <Loader2 className="w-3 h-3 animate-spin text-[#1677FF]" />}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {BUILT_IN_ICON_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={uploadingAsset}
                    onClick={() => void handleInsertBuiltinIcon(preset)}
                    className="h-7 px-2 rounded-md border border-[#E5E7EB] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] hover:border-[#1677FF] text-[11px] font-medium text-[#374151] dark:text-[#CBD5E1]"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Layer Stack */}
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white">
                Layers ({spec.elements.length})
              </p>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                  selectedId === null
                    ? 'bg-[#EFF6FF] text-[#1677FF]'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Background
              </button>
            </div>

            <div className="space-y-1 max-h-[290px] overflow-y-auto pr-0.5">
              {[...spec.elements].reverse().map((el) => {
                const active = selectedId === el.id;
                return (
                  <div
                    key={el.id}
                    onClick={() => setSelectedId(el.id)}
                    className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] cursor-pointer ${
                      active
                        ? 'border-[#1677FF] bg-[#EFF6FF]/70 dark:bg-[#1E3A8A]/30'
                        : 'border-[#E5E7EB] dark:border-[#1F2937] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-[#111827] dark:text-white truncate">
                        {el.name}
                      </p>
                      <p className="text-[10.5px] font-mono text-[#6B7280] truncate">
                        {el.type} · ({el.x},{el.y}) {el.w}x{el.h}
                      </p>
                    </div>
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(ev) => ev.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => updateElement(el.id, { visible: !el.visible })}
                        title="Toggle visibility"
                        className="p-1 text-[#6B7280] hover:text-[#111827]"
                      >
                        {el.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => moveLayer(el.id, 1)}
                        title="Bring forward"
                        className="p-1 text-[#6B7280] hover:text-[#111827]"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveLayer(el.id, -1)}
                        title="Send backward"
                        className="p-1 text-[#6B7280] hover:text-[#111827]"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteElement(el.id)}
                        title="Delete layer"
                        className="p-1 text-[#DC2626]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Center Workspace: Hardware Screen Bezel + Live Simulator */}
        <div className="xl:col-span-5 space-y-4">
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col items-center space-y-4">
            <div className="w-full flex items-center justify-between">
              <div className="text-[12px] font-mono text-[#6B7280]">
                {modelMeta.width}x{modelMeta.height}px · {modelMeta.driver} (
                {modelMeta.isColor ? '16-bit RGB565' : '1-bit Mono'})
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowGrid((g) => !g)}
                  className={`h-7 px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 ${
                    showGrid
                      ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1677FF]'
                      : 'border-[#E5E7EB] dark:border-[#334155] text-[#6B7280]'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAnimatePreview((a) => !a)}
                  className={`h-7 px-2.5 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 ${
                    animatePreview
                      ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1677FF]'
                      : 'border-[#E5E7EB] dark:border-[#334155] text-[#6B7280]'
                  }`}
                >
                  {animatePreview ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>Live</span>
                </button>
              </div>
            </div>

            {/* Hardware Module PCB Bezel */}
            <div className="rounded-2xl bg-[#0F172A] border-2 border-[#334155] p-5 shadow-inner flex flex-col items-center gap-2.5">
              <div className="w-full flex items-center justify-between px-1 text-[10px] font-mono text-[#64748B]">
                <span>{modelMeta.isColor ? 'TFT-1.44 ST7735' : 'OLED I2C MODULE'}</span>
                <span>VCC GND SCL SDA</span>
              </div>
              <canvas
                ref={canvasRef}
                width={modelMeta.width}
                height={modelMeta.height}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                className={`${screenBoxClass} [image-rendering:pixelated] border border-[#1E293B] bg-black cursor-crosshair touch-none`}
              />
              <div className="w-full flex items-center justify-between px-1 text-[10.5px] text-[#94A3B8]">
                <span>Drag elements to move · Corner handle to resize</span>
                <span className="font-mono">{spec.elements.length} layers</span>
              </div>
            </div>

            {/* Target Device Binding */}
            <div className="w-full pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-[#F1F5F9] dark:border-[#1F2937]">
              <label className="text-[12px] font-medium text-[#374151] dark:text-[#CBD5E1]">
                Bind Layout to Device:
              </label>
              <select
                value={bindDeviceId}
                onChange={(e) => setBindDeviceId(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[12px] sm:w-60"
              >
                <option value="">None (Reusable Library Layout)</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.hardwareConfig.display.model})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Runtime Variable Simulator */}
          <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#1677FF]" />
                <span>Live Runtime Variable Test</span>
              </p>
              <span className="text-[11px] text-[#6B7280]">Preview data before flashing</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">{'{{status}}'}</label>
                <select
                  value={simVars.status}
                  onChange={(e) => setSimVars((v) => ({ ...v, status: e.target.value }))}
                  className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                >
                  <option value="READY">READY</option>
                  <option value="LISTENING">LISTENING</option>
                  <option value="THINKING">THINKING</option>
                  <option value="SPEAKING">SPEAKING</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">{'{{agent_name}}'}</label>
                <input
                  type="text"
                  value={simVars.agentName}
                  onChange={(e) => setSimVars((v) => ({ ...v, agentName: e.target.value }))}
                  className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">{'{{iot_relay_1}}'}</label>
                <select
                  value={simVars.iotRelay1}
                  onChange={(e) => setSimVars((v) => ({ ...v, iotRelay1: e.target.value }))}
                  className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                >
                  <option value="ON">ON</option>
                  <option value="OFF">OFF</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">
                  Audio ({simVars.audioLevel}%)
                </label>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={simVars.audioLevel}
                  onChange={(e) =>
                    setSimVars((v) => ({ ...v, audioLevel: Number(e.target.value) }))
                  }
                  className="w-full mt-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B7280] mb-1">
                {'{{response_text}}'} (Live AI Assistant Reply Simulation)
              </label>
              <input
                type="text"
                value={simVars.responseText}
                onChange={(e) => setSimVars((v) => ({ ...v, responseText: e.target.value }))}
                className="w-full h-8 px-2.5 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
              />
            </div>
          </div>
        </div>

        {/* Right Panel: Background or Selected Element Inspector */}
        <div className="xl:col-span-4 bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
          {!selectedElement ? (
            <>
              <div className="flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937] pb-2.5">
                <h2 className="text-[13.5px] font-semibold text-[#111827] dark:text-white">
                  Screen Background Settings
                </h2>
                <span className="text-[11px] font-mono text-[#6B7280]">
                  {modelMeta.width}x{modelMeta.height}
                </span>
              </div>

              <div>
                <label className="block text-[12px] font-medium mb-1.5">Background Mode</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'solid' as const, label: 'Solid Color' },
                      ...(modelMeta.isColor ? [{ id: 'gradient' as const, label: 'Gradient' }] : []),
                      { id: 'image' as const, label: 'Custom Image' },
                    ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setSpec((prev) => ({
                          ...prev,
                          background: { ...prev.background, mode: m.id },
                        }))
                      }
                      className={`h-8 rounded-lg border text-[12px] font-medium ${
                        spec.background.mode === m.id
                          ? 'border-[#1677FF] bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 text-[#1677FF]'
                          : 'border-[#E5E7EB] dark:border-[#334155]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {spec.background.mode !== 'image' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-[#6B7280] mb-1">
                      {spec.background.mode === 'gradient' ? 'Top Color' : 'Fill Color'}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={spec.background.color}
                        onChange={(e) =>
                          setSpec((prev) => ({
                            ...prev,
                            background: { ...prev.background, color: e.target.value },
                          }))
                        }
                        className="w-9 h-9 rounded border border-[#E5E7EB] cursor-pointer"
                      />
                      <input
                        type="text"
                        value={spec.background.color}
                        onChange={(e) =>
                          setSpec((prev) => ({
                            ...prev,
                            background: { ...prev.background, color: e.target.value },
                          }))
                        }
                        className="flex-1 h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                      />
                    </div>
                  </div>

                  {spec.background.mode === 'gradient' && modelMeta.isColor && (
                    <div>
                      <label className="block text-[12px] text-[#6B7280] mb-1">Bottom Color</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={spec.background.gradientEndColor || '#1E3A8A'}
                          onChange={(e) =>
                            setSpec((prev) => ({
                              ...prev,
                              background: { ...prev.background, gradientEndColor: e.target.value },
                            }))
                          }
                          className="w-9 h-9 rounded border border-[#E5E7EB] cursor-pointer"
                        />
                        <input
                          type="text"
                          value={spec.background.gradientEndColor || '#1E3A8A'}
                          onChange={(e) =>
                            setSpec((prev) => ({
                              ...prev,
                              background: { ...prev.background, gradientEndColor: e.target.value },
                            }))
                          }
                          className="flex-1 h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 border border-[#E5E7EB] dark:border-[#334155] rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-[#0F172A]">
                  <p className="text-[12px] text-[#4B5563] dark:text-[#CBD5E1]">
                    Upload any wallpaper/image. It is automatically quantized to{' '}
                    <span className="font-mono font-semibold">
                      {modelMeta.width}x{modelMeta.height}{' '}
                      {modelMeta.isColor ? 'RGB565' : '1-bit Bitmap'}
                    </span>{' '}
                    and stored in RustFS for PROGMEM firmware compilation.
                  </p>
                  {!modelMeta.isColor && (
                    <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ditherUpload}
                        onChange={(e) => setDitherUpload(e.target.checked)}
                      />
                      <span>Enable Floyd-Steinberg 1-bit Dithering</span>
                    </label>
                  )}
                  <input
                    ref={bgFileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadBackgroundImage(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingAsset}
                    onClick={() => bgFileInputRef.current?.click()}
                    className="w-full h-9 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium flex items-center justify-center gap-1.5"
                  >
                    {uploadingAsset ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    <span>Upload Background Image</span>
                  </button>
                  {spec.background.assetKey && (
                    <p className="text-[11px] font-mono text-[#16A34A] break-all">
                      RustFS Key: {spec.background.assetKey}
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-[#F1F5F9] dark:border-[#1F2937] pb-2.5">
                <h2 className="text-[13.5px] font-semibold text-[#111827] dark:text-white">
                  Inspector · {selectedElement.type}
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => duplicateElement(selectedElement)}
                    title="Duplicate"
                    className="p-1.5 rounded border border-[#E5E7EB] dark:border-[#334155] text-[#4B5563]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteElement(selectedElement.id)}
                    title="Delete"
                    className="p-1.5 rounded border border-[#FCA5A5] text-[#DC2626]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] text-[#6B7280] mb-1">Layer Name</label>
                <input
                  type="text"
                  value={selectedElement.name}
                  onChange={(e) => updateElement(selectedElement.id, { name: e.target.value })}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12.5px]"
                />
              </div>

              {/* Coordinates */}
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    { key: 'x', label: 'X' },
                    { key: 'y', label: 'Y' },
                    { key: 'w', label: 'W' },
                    { key: 'h', label: 'H' },
                  ] as const
                ).map((dim) => (
                  <div key={dim.key}>
                    <label className="block text-[11px] text-[#6B7280] mb-1">{dim.label}</label>
                    <input
                      type="number"
                      value={selectedElement[dim.key]}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { [dim.key]: Number(e.target.value) })
                      }
                      className="w-full h-8 px-2 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                    />
                  </div>
                ))}
              </div>

              {/* Colors & Fill/Stroke */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-[#6B7280] mb-1">
                    {selectedElement.type === 'text' ? 'Text Color' : 'Foreground / Border'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={selectedElement.color}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { color: e.target.value })
                      }
                      className="w-8 h-8 rounded border border-[#E5E7EB] cursor-pointer"
                    />
                    <input
                      type="text"
                      value={selectedElement.color}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { color: e.target.value })
                      }
                      className="flex-1 h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[11.5px] font-mono"
                    />
                  </div>
                </div>

                {(selectedElement.type === 'rect' ||
                  selectedElement.type === 'roundRect' ||
                  selectedElement.type === 'circle' ||
                  selectedElement.type === 'progress') && (
                  <div>
                    <label className="block text-[11.5px] text-[#6B7280] mb-1">
                      {selectedElement.type === 'progress' ? 'Track Color' : 'Fill Color'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={selectedElement.fillColor || '#1E293B'}
                        onChange={(e) =>
                          updateElement(selectedElement.id, { fillColor: e.target.value })
                        }
                        className="w-8 h-8 rounded border border-[#E5E7EB] cursor-pointer"
                      />
                      <input
                        type="text"
                        value={selectedElement.fillColor || '#1E293B'}
                        onChange={(e) =>
                          updateElement(selectedElement.id, { fillColor: e.target.value })
                        }
                        className="flex-1 h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[11.5px] font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {(selectedElement.type === 'rect' ||
                selectedElement.type === 'roundRect' ||
                selectedElement.type === 'circle') && (
                <div className="flex flex-wrap items-center gap-4 text-[12px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedElement.useFill !== false}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { useFill: e.target.checked })
                      }
                    />
                    <span>Fill Shape</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedElement.useStroke)}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { useStroke: e.target.checked })
                      }
                    />
                    <span>Border Stroke</span>
                  </label>
                  {selectedElement.type === 'roundRect' && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[#6B7280]">Radius:</span>
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={selectedElement.radius ?? 4}
                        onChange={(e) =>
                          updateElement(selectedElement.id, { radius: Number(e.target.value) })
                        }
                        className="w-14 h-7 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Text & Variable Bindings */}
              {selectedElement.type === 'text' && (
                <div className="space-y-3 border-t border-[#F1F5F9] dark:border-[#1F2937] pt-3">
                  <div>
                    <label className="block text-[11.5px] font-medium mb-1">
                      Text Template &amp; Variable Binding
                    </label>
                    <textarea
                      rows={3}
                      value={selectedElement.text || ''}
                      onChange={(e) => updateElement(selectedElement.id, { text: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                    />
                  </div>

                  <div>
                    <p className="text-[11px] font-medium text-[#6B7280] mb-1.5">
                      Bind Live Firmware Variable:
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {DISPLAY_VARIABLES.map((v) => (
                        <button
                          key={v.token}
                          type="button"
                          onClick={() =>
                            updateElement(selectedElement.id, {
                              text:
                                selectedElement.text && !selectedElement.text.includes(v.token)
                                  ? `${selectedElement.text} ${v.token}`.trim()
                                  : v.token,
                            })
                          }
                          title={v.label}
                          className="px-2 py-1 rounded border border-[#E5E7EB] dark:border-[#334155] hover:border-[#1677FF] text-[11px] font-mono text-[#1677FF]"
                        >
                          {v.token}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#6B7280] mb-1">Font Size</label>
                      <select
                        value={selectedElement.fontSize || 1}
                        onChange={(e) =>
                          updateElement(selectedElement.id, {
                            fontSize: Number(e.target.value) as 1 | 2 | 3,
                          })
                        }
                        className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
                      >
                        <option value={1}>1x (6x8px)</option>
                        <option value={2}>2x (12x16px)</option>
                        <option value={3}>3x (18x24px)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6B7280] mb-1">Align</label>
                      <select
                        value={selectedElement.align || 'left'}
                        onChange={(e) =>
                          updateElement(selectedElement.id, {
                            align: e.target.value as 'left' | 'center' | 'right',
                          })
                        }
                        className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6B7280] mb-1">Max Lines</label>
                      <input
                        type="number"
                        min={1}
                        max={16}
                        value={selectedElement.maxLines ?? 5}
                        onChange={(e) =>
                          updateElement(selectedElement.id, { maxLines: Number(e.target.value) })
                        }
                        className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px] font-mono"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedElement.wrap !== false}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { wrap: e.target.checked })
                      }
                    />
                    <span>Word-wrap text inside box bounds (matches Adafruit_GFX)</span>
                  </label>
                </div>
              )}

              {/* Image Uploader & Compiler */}
              {selectedElement.type === 'image' && (
                <div className="space-y-3 border-t border-[#F1F5F9] dark:border-[#1F2937] pt-3">
                  {!modelMeta.isColor && (
                    <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ditherUpload}
                        onChange={(e) => setDitherUpload(e.target.checked)}
                      />
                      <span>Floyd-Steinberg 1-bit Dither</span>
                    </label>
                  )}
                  <input
                    ref={elFileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadElementImage(f, selectedElement);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingAsset}
                    onClick={() => elFileInputRef.current?.click()}
                    className="w-full h-9 rounded-lg bg-[#1677FF] text-white text-[12.5px] font-medium flex items-center justify-center gap-1.5"
                  >
                    {uploadingAsset ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    <span>
                      Upload &amp; Compile Image ({selectedElement.w}x{selectedElement.h})
                    </span>
                  </button>
                  {selectedElement.assetKey && (
                    <p className="text-[11px] font-mono text-[#16A34A] break-all">
                      RustFS Bitmap: {selectedElement.assetKey}
                    </p>
                  )}
                </div>
              )}

              {/* Progress Binding */}
              {selectedElement.type === 'progress' && (
                <div className="space-y-2.5 border-t border-[#F1F5F9] dark:border-[#1F2937] pt-3">
                  <div>
                    <label className="block text-[11.5px] text-[#6B7280] mb-1">
                      Progress Variable Binding
                    </label>
                    <select
                      value={selectedElement.binding || ''}
                      onChange={(e) =>
                        updateElement(selectedElement.id, { binding: e.target.value })
                      }
                      className="w-full h-8 px-2 rounded border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[12px]"
                    >
                      <option value="">Static Value</option>
                      <option value="{{wifi_rssi}}">Wi-Fi RSSI Signal ({'{{wifi_rssi}}'})</option>
                      <option value="{{iot_relay_1}}">Relay 1 State ({'{{iot_relay_1}}'})</option>
                    </select>
                  </div>
                  {!selectedElement.binding && (
                    <div>
                      <label className="block text-[11px] text-[#6B7280] mb-1">
                        Fill Percentage ({selectedElement.progressValue ?? 75}%)
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={selectedElement.progressValue ?? 75}
                        onChange={(e) =>
                          updateElement(selectedElement.id, {
                            progressValue: Number(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
