import { useSignal } from '@preact/signals';
import {
  ArrowUpRight, Circle, Copy, Crop, Droplets, FlipHorizontal2, FlipVertical2, Grid3x3, ImagePlus, LayoutGrid, Maximize, Minus,
  MousePointer2, Pause, Pen, Pentagon, Play, Plus, RotateCcw, RotateCw, Scaling, Send, Square, Type, type LucideIcon,
} from 'lucide-preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import { screen } from '../app-state';
import { getAsset } from '../engine/assets';
import { NEUTRAL } from '../engine/color';
import { t } from '../lib/i18n';
import { IMAGE_ACCEPT, chooseSaveTarget, isPgmName, isPicture, pickFiles } from '../lib/files';
import type { Box } from '../lib/geometry';
import { GIF_TYPE, frameIndexAt } from '../lib/gif';
import { PGM_TYPE } from '../lib/pgm';
import { clamp, formatBytes, formatTime, isTyping, stripExt } from '../lib/util';
import { Button, Check, ColorField, Modal, NumberField, Section, Select, Slider, explain, notify } from '../ui/kit';
import { AdjustPanel, TextPanel, sampleOfAsset } from '../ui/panels';
import { TopBar, saveProjectFile } from '../ui/TopBar';
import { addToVideo } from '../video/bridge';
import { animation, exportAnimation, showAt } from './animation';
import { LayersPanel } from './LayersPanel';
import { StitchDialog } from './StitchDialog';
import { applyCrop, cropFrame, croppingLayer, finishLayerCrop, setCrop, startCrop, startLayerCrop } from './crop';
import { Stage, finishPolygon, removeCorner } from './Stage';
import { BLEND_MODES, type Blend, type Layer } from './model';
import { duplicateLayer, flipAll, hasInside, patchLayer, removeLayer, resizeCanvas, resizeDoc, rotateDoc90, shownLayers, storedBox, toggleFlip, withTextStyle } from './ops';
import { type StillType, type Tool, addPictures, clock, edit, editingText, exportPhoto, fitRequest, history, look, patchSelected, playing, polygon, selected, selectedId, title, tool } from './store';
import { cropState, view } from './view';

const TOOLS: { id: Tool; icon: LucideIcon; zh: string; en: string; key: string; gap?: boolean }[] = [
  { id: 'select', icon: MousePointer2, zh: '選取', en: 'Select', key: 'V' },
  { id: 'crop', icon: Crop, zh: '裁切', en: 'Crop', key: 'C' },
  { id: 'text', icon: Type, zh: '文字', en: 'Text', key: 'T', gap: true },
  { id: 'arrow', icon: ArrowUpRight, zh: '箭頭', en: 'Arrow', key: 'A' },
  { id: 'line', icon: Minus, zh: '線條', en: 'Line', key: 'L' },
  { id: 'rect', icon: Square, zh: '矩形', en: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: Circle, zh: '橢圓', en: 'Ellipse', key: 'O' },
  { id: 'polygon', icon: Pentagon, zh: '多邊形', en: 'Polygon', key: 'G' },
  { id: 'pen', icon: Pen, zh: '畫筆', en: 'Pen', key: 'P' },
  { id: 'mosaic', icon: Grid3x3, zh: '馬賽克', en: 'Mosaic', key: 'M', gap: true },
  { id: 'blur', icon: Droplets, zh: '模糊', en: 'Blur', key: 'B' },
];

export async function choosePictures(asNew = false) {
  const files = await pickFiles(IMAGE_ACCEPT);
  if (!files.length) return false;
  const errors = await addPictures(files.map((f) => ({ blob: f, name: f.name })), asNew);
  if (errors.length) notify(explain(errors[0]), 'error');
  return errors.length < files.length;
}

const pick = (id: Tool) => {
  if (id === 'polygon' && polygon.peek()) return;
  finishPolygon();
  finishLayerCrop();
  if (id === 'crop') startCrop();
  else tool.value = id;
};

export function PhotoEditor() {
  const dialog = useSignal<'export' | 'resize' | 'stitch' | null>(null);
  const doc = history.value;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); void saveProjectFile('photo'); return; }
      if (mod && k === 'e') { e.preventDefault(); if (history.peek()) dialog.value = 'export'; return; }
      if (isTyping(e)) return;
      if (polygon.peek()) {
        if (e.key === 'Enter') { e.preventDefault(); return finishPolygon(); }
        if (e.key === 'Escape') { polygon.value = null; return; }
        if (e.key === 'Backspace' || e.key === 'Delete' || (mod && k === 'z' && !e.shiftKey)) { e.preventDefault(); return removeCorner(); }
      }
      const id = selectedId.peek();
      if (mod) {
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) history.redo(); else history.undo(); }
        else if (k === 'y') { e.preventDefault(); history.redo(); }
        else if (k === 'd' && id) { e.preventDefault(); duplicate(id); }
        else if (k === '0') { e.preventDefault(); fitRequest.value++; }
        return;
      }
      // Not also a press of whichever button was clicked last.
      if (e.key === 'Enter' && tool.peek() === 'crop') { e.preventDefault(); return applyCrop(); }
      if (croppingLayer()) {
        // Back to the picture as it was. Keys that move or delete layers wait until the crop is done.
        if (e.key === 'Escape') { tool.value = 'select'; return; }
        if (/^(Delete|Backspace|Arrow.*)$/.test(e.key)) return;
      }
      if (e.key === 'Escape') { tool.value = 'select'; selectedId.value = null; return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && id) { e.preventDefault(); edit((d) => removeLayer(d, id)); return; }
      const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
      const l = selected.peek();
      if (arrow && l && l.type !== 'flip' && !l.locked && !(e.target as HTMLElement).closest?.('input')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const d = history.peek()!;
        const at = shownLayers(d).find((x) => x.id === l.id)!;
        patchSelected(storedBox(d, l.id, { ...at, cx: at.cx + arrow[0] * step, cy: at.cy + arrow[1] * step }), 'nudge');
        return;
      }
      const hit = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (hit && history.peek() && !e.altKey) pick(hit.id);
    };
    const paste = async (e: ClipboardEvent) => {
      if (isTyping(e)) return;
      const files = [...(e.clipboardData?.files ?? [])].filter(isPicture);
      if (!files.length) return;
      e.preventDefault();
      const errors = await addPictures(files.map((f) => ({ blob: f, name: t('貼上的圖片', 'Pasted picture') })));
      if (errors.length) notify(explain(errors[0]), 'error');
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', paste);
    };
  }, []);

  return (
    <div class="editor photo">
      <TopBar kind="photo" title={title} history={history} hasContent={!!doc} onExport={() => (dialog.value = 'export')}>
        <Button icon={ImagePlus} variant="ghost" onClick={() => void choosePictures()} testId="add-image">{t('加入圖片', 'Add picture')}</Button>
        <Button icon={LayoutGrid} variant="ghost" onClick={() => (dialog.value = 'stitch')} testId="open-stitch">{t('拼接', 'Stitch')}</Button>
      </TopBar>
      <nav class="rail" aria-label={t('工具', 'Tools')}>
        {TOOLS.map((x) => (
          <button type="button" key={x.id} class={`${tool.value === x.id ? 'on' : ''} ${x.gap ? 'gap' : ''}`} disabled={!doc} aria-pressed={tool.value === x.id}
            title={`${t(x.zh, x.en)} (${x.key})`} onClick={() => pick(x.id)} data-testid={`tool-${x.id}`}>
            <x.icon size={19} strokeWidth={1.7} /><span>{t(x.zh, x.en)}</span>
          </button>
        ))}
      </nav>
      <main class="workspace">
        {doc ? <Stage /> : <EmptyPhoto onStitch={() => (dialog.value = 'stitch')} />}
        {doc && <div class="stagebars">{animation.value && <PlayBar />}<ZoomBar /></div>}
      </main>
      <aside class="side">
        {doc && (
          <>
            <div class="props">{tool.value === 'crop' ? <CropPanel /> : tool.value !== 'select' && tool.value !== 'text' ? <ToolPanel /> : selected.value ? <LayerProps layer={selected.value} /> : <PicturePanel onResize={() => (dialog.value = 'resize')} />}</div>
            <LayersPanel onDuplicate={duplicate} />
          </>
        )}
      </aside>
      {dialog.value === 'export' && doc && <ExportDialog onClose={() => (dialog.value = null)} />}
      {dialog.value === 'resize' && doc && <ResizeDialog onClose={() => (dialog.value = null)} />}
      {dialog.value === 'stitch' && <StitchDialog onClose={() => (dialog.value = null)} />}
    </div>
  );
}

function duplicate(id: string) {
  const d = history.peek();
  if (!d) return;
  const r = duplicateLayer(d, id);
  history.commit(r.doc);
  selectedId.value = r.id;
}

function EmptyPhoto({ onStitch }: { onStitch: () => void }) {
  return (
    <div class="empty">
      <button type="button" class="dropzone" onClick={() => void choosePictures()} data-testid="empty-open">
        <ImagePlus size={34} strokeWidth={1.4} />
        <strong>{t('開啟圖片', 'Open a picture')}</strong>
        <span>{t('也可以拖放到這裡，或直接貼上', 'or drop it here, or paste')}</span>
      </button>
      <Button icon={LayoutGrid} variant="ghost" onClick={onStitch}>{t('拼接多張圖片', 'Stitch several pictures')}</Button>
    </div>
  );
}

/** Plays animated pictures. Edits always apply to every frame, whichever one is showing. */
function PlayBar() {
  const { ids, starts, duration } = animation.value!;
  const key = ids.join();
  // A picture just added, or brought back by undo, joins at the current moment.
  useLayoutEffect(() => showAt(clock.peek() % duration), [key]);
  useEffect(() => {
    if (!playing.value) return;
    let last = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      // After a pause in drawing, such as a hidden window, go on from the same frame.
      showAt((clock.peek() + clamp(now - last, 0, 250) / 1000) % duration);
      last = now;
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [playing.value, key]);
  const at = frameIndexAt({ starts }, clock.value);
  const label = playing.value ? t('暫停', 'Pause') : t('播放', 'Play');
  return (
    <div class="zoombar playbar" data-testid="playbar">
      <Button small icon={playing.value ? Pause : Play} variant="ghost" title={label} onClick={() => (playing.value = !playing.peek())} testId="gif-play" />
      <input type="range" min={0} max={starts.length - 1} step={1} value={at} aria-label={t('影格', 'Frame')} data-testid="gif-frame"
        onInput={(e) => { playing.value = false; showAt(starts[Number((e.target as HTMLInputElement).value)]); }} />
      <span title={formatTime(duration)} data-testid="gif-count">{at + 1} / {starts.length}</span>
    </div>
  );
}

function ZoomBar() {
  const step = (k: number) => {
    const el = document.querySelector('.stage')!.getBoundingClientRect();
    const v = view.peek();
    const zoom = clamp(v.zoom * k, 0.01, 32);
    const r = zoom / v.zoom;
    view.value = { zoom, x: el.width / 2 - (el.width / 2 - v.x) * r, y: el.height / 2 - (el.height / 2 - v.y) * r, fitted: false };
  };
  return (
    <div class="zoombar">
      <Button small icon={Minus} variant="ghost" title={t('縮小', 'Zoom out')} onClick={() => step(1 / 1.25)} />
      <button type="button" class="zoom-value" title={t('實際大小', 'Actual size')} onClick={() => step(1 / view.peek().zoom)}>{Math.round(view.value.zoom * 100)}%</button>
      <Button small icon={Plus} variant="ghost" title={t('放大', 'Zoom in')} onClick={() => step(1.25)} />
      <Button small icon={Maximize} variant="ghost" title={t('符合視窗 (Ctrl+0)', 'Fit (Ctrl+0)')} onClick={() => fitRequest.value++} />
    </div>
  );
}

/* ---- side panels ---- */

function PicturePanel({ onResize }: { onResize: () => void }) {
  const d = history.value!;
  // With nothing selected, colour edits go to the lowest picture: for most people that is "the photo".
  const main = d.layers.find((l) => l.type === 'image');
  return (
    <>
      <Section title={t('畫面', 'Picture')}>
        <div class="row even">
          <Button icon={RotateCcw} title={t('向左轉 90°', 'Rotate left')} onClick={() => edit((x) => rotateDoc90(x, -1))} testId="rotate-left" />
          <Button icon={RotateCw} title={t('向右轉 90°', 'Rotate right')} onClick={() => edit((x) => rotateDoc90(x, 1))} testId="rotate-right" />
          <Button icon={FlipVertical2} title={t('水平翻轉', 'Flip horizontally')} onClick={() => edit((x) => flipAll(x, 'x'))} testId="flip-x" />
          <Button icon={FlipHorizontal2} title={t('垂直翻轉', 'Flip vertically')} onClick={() => edit((x) => flipAll(x, 'y'))} testId="flip-y" />
        </div>
        <Button icon={Scaling} onClick={onResize} testId="open-resize">{d.width} × {d.height}</Button>
        <ColorField label={t('底色', 'Backdrop')} value={d.background} nullable fallback="#ffffff" onChange={(background) => edit((x) => ({ ...x, background }), 'bg')} />
      </Section>
      {main?.type === 'image' && (
        <AdjustPanel value={main.adjust} sample={sampleOfAsset(main.assetId)} onChange={(adjust, key) => edit((x) => patchLayer(x, main.id, { adjust }), key)} />
      )}
    </>
  );
}

function CropPanel() {
  const c = cropState.value;
  const f = cropFrame(history.value!);
  if (!c || !f) return null;
  const ratios: { label: string; v: number | null }[] = [
    { label: t('自由', 'Free'), v: null }, { label: t('原始', 'Original'), v: f.w / f.h }, { label: '1:1', v: 1 }, { label: '4:3', v: 4 / 3 }, { label: '3:4', v: 3 / 4 },
    { label: '3:2', v: 3 / 2 }, { label: '2:3', v: 2 / 3 }, { label: '16:9', v: 16 / 9 }, { label: '9:16', v: 9 / 16 }, { label: '4:5', v: 4 / 5 },
  ];
  return (
    <Section title={c.layer ? t('裁切這張圖片', 'Crop this picture') : t('裁切', 'Crop')}>
      <div class="chips">
        {ratios.map((r) => <button type="button" key={r.label} class={c.aspect === r.v ? 'on' : ''} onClick={() => setCrop({ aspect: r.v })}>{r.label}</button>)}
      </div>
      {!c.layer && <Slider label={t('拉直', 'Straighten')} value={c.angle} min={-45} max={45} step={0.5} unit="°" onInput={(angle) => setCrop({ angle })} testId="straighten" />}
      <p class="hint">{t('靠近邊線時會自動貼齊，按住 Alt 可暫時關閉。', 'Edges snap to lines nearby. Hold Alt to turn that off.')}</p>
      <div class="row even">
        <Button onClick={() => (tool.value = 'select')}>{t('取消', 'Cancel')}</Button>
        <Button variant="primary" onClick={applyCrop} testId="apply-crop">{t('套用', 'Apply')}</Button>
      </div>
    </Section>
  );
}

function ToolPanel() {
  const id = tool.value;
  const lk = look.value;
  const d = history.value!;
  const side = Math.min(d.width, d.height);
  const info = TOOLS.find((x) => x.id === id)!;
  const set = (p: Partial<typeof lk>) => (look.value = { ...look.peek(), ...p });
  const effect = id === 'mosaic' || id === 'blur';
  return (
    <Section title={t(info.zh, info.en)}>
      <p class="hint">{effect ? t('在要遮住的地方拖曳。', 'Drag over what you want to hide.') : id === 'polygon'
        ? t('逐一點選各個角，點回第一個角或按 Enter 完成。按住 Shift 可鎖定水平、垂直或 45° 斜線。按 Backspace 移除上一個角，按 Esc 取消。', 'Click to set each corner. Click the first one again or press Enter to finish. Hold Shift for horizontal, vertical or 45° edges. Backspace removes the last corner, Esc cancels.')
        : t('在畫面上拖曳來繪製。', 'Drag on the picture to draw.')}</p>
      {effect ? (
        <>
          <Slider label={t('強度', 'Strength')} value={lk.strength} min={2} max={Math.max(40, Math.round(side / 8))} reset={Math.round(side / 45)} onInput={(strength) => set({ strength })} />
          <Check label={t('橢圓範圍', 'Oval area')} value={lk.ellipse} onChange={(ellipse) => set({ ellipse })} />
        </>
      ) : (
        <>
          <ColorField label={hasInside(id) ? t('框線', 'Outline') : t('顏色', 'Colour')} nullable={hasInside(id)} value={lk.stroke} onChange={(stroke) => set({ stroke })} />
          {hasInside(id) && <ColorField label={t('填滿', 'Fill')} nullable fallback="#ef4444" value={lk.fill} onChange={(fill) => set({ fill })} />}
          <Slider label={t('粗細', 'Width')} value={lk.width} min={1} max={Math.max(40, Math.round(side / 15))} reset={Math.round(side / 120)} onInput={(width) => set({ width })} />
        </>
      )}
    </Section>
  );
}

const BLEND_LABEL: Record<Blend, [string, string]> = {
  'source-over': ['正常', 'Normal'], multiply: ['色彩增值', 'Multiply'], screen: ['濾色', 'Screen'], overlay: ['覆蓋', 'Overlay'],
  darken: ['變暗', 'Darken'], lighten: ['變亮', 'Lighten'], 'soft-light': ['柔光', 'Soft light'], color: ['顏色', 'Colour'], luminosity: ['明度', 'Luminosity'],
};

function LayerProps({ layer: l }: { layer: Layer }) {
  const d = history.value!;
  const side = Math.min(d.width, d.height);
  const strokeMax = Math.max(40, Math.round(side / 15));
  const shown = shownLayers(d).find((x) => x.id === l.id);
  if (l.type === 'flip' || !shown) {
    const toggle = (axis: 'x' | 'y') => edit((x) => ({ ...x, layers: x.layers.map((q) => (q.id === l.id && q.type === 'flip' ? toggleFlip(q, axis) : q)) }));
    return (
      <Section title={l.name}>
        <Check label={t('水平翻轉', 'Flip horizontally')} value={l.flipX} onChange={() => toggle('x')} />
        <Check label={t('垂直翻轉', 'Flip vertically')} value={l.flipY} onChange={() => toggle('y')} />
        <p class="hint">{t('只翻轉排在它下方的圖層。在圖層清單裡上下移動它，就能決定要翻轉哪些東西。', 'Only the layers beneath it are flipped. Move it up or down the layer list to choose which.')}</p>
      </Section>
    );
  }
  const place = (b: Partial<Box>, key?: string) => patchSelected(storedBox(d, l.id, { ...shown, ...b }), key);
  return (
    <>
      {l.type === 'text' && (
        <TextPanel style={l.style} maxSize={Math.max(100, Math.round(side / 2))} autoFocus={editingText.value === l.id} onFocused={() => (editingText.value = null)}
          onChange={(p, key) => edit((x) => ({ ...x, layers: x.layers.map((q) => (q.id === l.id && q.type === 'text' ? withTextStyle({ ...q, name: p.text?.split('\n')[0] || q.name }, p) : q)) }), key && `${key}-${l.id}`)} />
      )}
      {l.type === 'shape' && (
        <Section title={l.name}>
          {l.shape === 'polygon' && <p class="hint">{t('拖曳實心圓點可移動各個角，按住 Shift 可鎖定水平、垂直或 45° 斜線。', 'Drag the filled dots to move single corners. Hold Shift for horizontal, vertical or 45° edges.')}</p>}
          <ColorField label={hasInside(l.shape) ? t('框線', 'Outline') : t('顏色', 'Colour')} nullable={hasInside(l.shape)} value={l.stroke}
            onChange={(stroke) => { patchSelected({ stroke }, 'stroke'); look.value = { ...look.peek(), stroke }; }} />
          {hasInside(l.shape) && <ColorField label={t('填滿', 'Fill')} nullable fallback={l.stroke ?? '#ef4444'} value={l.fill} onChange={(fill) => { patchSelected({ fill }, 'fill'); look.value = { ...look.peek(), fill }; }} />}
          <Slider label={t('粗細', 'Width')} value={l.strokeWidth} min={1} max={strokeMax} reset={Math.round(side / 120)}
            onInput={(strokeWidth) => { patchSelected({ strokeWidth, ...(l.shape === 'line' || l.shape === 'arrow' ? { h: strokeWidth } : {}) }, 'width'); look.value = { ...look.peek(), width: strokeWidth }; }} />
          {l.shape === 'rect' && <Slider label={t('圓角', 'Corner radius')} value={l.radius} min={0} max={Math.round(Math.min(l.w, l.h) / 2)} onInput={(radius) => patchSelected({ radius }, 'radius')} />}
        </Section>
      )}
      {l.type === 'effect' && (
        <Section title={l.name}>
          <Slider label={t('強度', 'Strength')} value={l.strength} min={2} max={Math.max(40, Math.round(side / 8))} reset={Math.round(side / 45)} onInput={(strength) => { patchSelected({ strength }, 'strength'); look.value = { ...look.peek(), strength }; }} />
          <Check label={t('橢圓範圍', 'Oval area')} value={l.ellipse} onChange={(ellipse) => patchSelected({ ellipse })} />
        </Section>
      )}
      <Section title={t('圖層', 'Layer')}>
        {l.type !== 'effect' && (
          <>
            <Slider label={t('不透明度', 'Opacity')} value={l.opacity * 100} min={0} max={100} reset={100} unit="%" onInput={(v) => patchSelected({ opacity: v / 100 }, 'opacity')} testId="layer-opacity" />
            <Select label={t('混合模式', 'Blend mode')} value={l.blend} options={BLEND_MODES.map((b) => ({ value: b, label: t(...BLEND_LABEL[b]) }))} onChange={(blend) => patchSelected({ blend })} />
          </>
        )}
        {l.type === 'image' && <Slider label={t('圓角', 'Corner radius')} value={l.radius} min={0} max={Math.round(Math.min(l.w, l.h) / 2)} onInput={(radius) => patchSelected({ radius }, 'radius')} />}
        <Slider label={t('旋轉', 'Rotation')} value={shown.rot} min={-180} max={180} step={0.5} unit="°" onInput={(rot) => place({ rot }, 'rot')} />
        {l.type === 'image' && <Button icon={Crop} disabled={l.locked || !l.visible} title={t('也可以在圖片上按兩下', 'Or double-click the picture')} onClick={() => startLayerCrop(l.id)} testId="crop-layer">{t('裁切這張圖片', 'Crop this picture')}</Button>}
        <div class="row even">
          <Button icon={FlipVertical2} title={t('水平翻轉圖層', 'Flip layer horizontally')} onClick={() => patchSelected({ flipX: !l.flipX })} />
          <Button icon={FlipHorizontal2} title={t('垂直翻轉圖層', 'Flip layer vertically')} onClick={() => patchSelected({ flipY: !l.flipY })} />
          <Button icon={Copy} title={t('複製圖層 (Ctrl+D)', 'Duplicate layer (Ctrl+D)')} onClick={() => duplicate(l.id)} />
          <Button icon={Maximize} title={t('填滿畫面', 'Fill the canvas')} disabled={l.type !== 'image'} onClick={() => {
            const k = Math.max(d.width / l.w, d.height / l.h);
            place({ w: l.w * k, h: l.h * k, cx: d.width / 2, cy: d.height / 2, rot: 0 });
          }} />
        </div>
      </Section>
      {l.type === 'image' && <AdjustPanel value={l.adjust ?? NEUTRAL} sample={sampleOfAsset(l.assetId)} onChange={(adjust, key) => patchSelected({ adjust }, key)} />}
    </>
  );
}

/* ---- dialogs ---- */

function ResizeDialog({ onClose }: { onClose: () => void }) {
  const d = history.value!;
  const w = useSignal(d.width);
  const h = useSignal(d.height);
  const lock = useSignal(true);
  const mode = useSignal<'image' | 'canvas'>('image');
  const ratio = d.width / d.height;
  const apply = () => {
    edit((x) => (mode.peek() === 'image' ? resizeDoc : resizeCanvas)(x, w.peek(), h.peek()));
    fitRequest.value++;
    onClose();
  };
  return (
    <Modal title={t('調整大小', 'Resize')} onClose={onClose} footer={<><Button onClick={onClose}>{t('取消', 'Cancel')}</Button><Button variant="primary" onClick={apply} testId="apply-resize">{t('套用', 'Apply')}</Button></>}>
      <Select label={t('方式', 'Method')} value={mode.value} onChange={(v) => (mode.value = v)} options={[
        { value: 'image', label: t('縮放整張圖片', 'Scale the picture') }, { value: 'canvas', label: t('只改變畫布範圍', 'Change the canvas only') },
      ]} />
      <NumberField label={t('寬度', 'Width')} value={w.value} testId="resize-w" onChange={(v) => { w.value = v; if (lock.peek()) h.value = clamp(Math.round(v / ratio), 1, 16384); }} />
      <NumberField label={t('高度', 'Height')} value={h.value} testId="resize-h" onChange={(v) => { h.value = v; if (lock.peek()) w.value = clamp(Math.round(v * ratio), 1, 16384); }} />
      <Check label={t('鎖定長寬比', 'Keep proportions')} value={lock.value} onChange={(v) => (lock.value = v)} />
    </Modal>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const d = history.value!;
  // A picture that came as PGM or GIF goes back to it unless told otherwise.
  const main = d.layers.find((l) => l.type === 'image');
  const name = main?.type === 'image' ? getAsset(main.assetId)?.name ?? '' : '';
  const moving = !!animation.value;
  const type = useSignal<StillType | typeof GIF_TYPE>(isPgmName(name) ? PGM_TYPE : moving || /\.gif$/i.test(name) ? GIF_TYPE : 'image/jpeg');
  const progress = useSignal(0);
  const quality = useSignal(92);
  const scale = useSignal(100);
  const working = useSignal(false);
  const limit = Math.min(100, Math.floor((16384 / Math.max(d.width, d.height)) * 100));
  const max = Math.max(100, Math.min(400, limit));
  const run = async (job: () => Promise<string | null>) => {
    working.value = true;
    try {
      const msg = await job();
      if (msg) {
        notify(msg);
        onClose();
      }
    } catch (e) {
      notify(t('匯出失敗：', 'Export failed: ') + explain(e), 'error');
    } finally {
      progress.value = 0;
      working.value = false;
    }
  };
  const make = (as = type.peek()) =>
    (as === GIF_TYPE ? exportAnimation(d, scale.peek() / 100, (r) => (progress.value = r)) : exportPhoto(as, quality.peek() / 100, scale.peek() / 100));
  const save = () => run(async () => {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', [PGM_TYPE]: 'pgm', [GIF_TYPE]: 'gif' }[type.peek()];
    const target = await chooseSaveTarget(title.peek() || 'pixlet', ext, type.peek());
    if (!target) return null;
    const blob = await make();
    await target.write(blob);
    return t(`已匯出 ${target.name}（${formatBytes(blob.size)}）`, `Exported ${target.name} (${formatBytes(blob.size)})`);
  });
  const copy = () => run(async () => {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': make('image/png') })]);
    return t('已複製到剪貼簿', 'Copied to the clipboard');
  });
  const toVideo = () => run(async () => {
    await addToVideo(await make(moving ? GIF_TYPE : 'image/png'), `${stripExt(title.peek() || 'pixlet')}.${moving ? 'gif' : 'png'}`);
    screen.value = 'video';
    return t('已加入影片素材', 'Added to the video media');
  });
  return (
    <Modal title={t('匯出圖片', 'Export picture')} onClose={onClose} footer={
      <>
        <Button icon={Send} variant="ghost" onClick={toVideo} disabled={working.value}>{t('用於影片', 'Use in video')}</Button>
        <Button icon={Copy} variant="ghost" onClick={copy} disabled={working.value}>{t('複製', 'Copy')}</Button>
        <Button variant="primary" onClick={save} disabled={working.value} testId="do-export">{working.value ? `${t('處理中…', 'Working…')}${progress.value ? ` ${Math.round(progress.value * 100)}%` : ''}` : t('儲存', 'Save')}</Button>
      </>
    }>
      <Select label={t('格式', 'Format')} value={type.value} onChange={(v) => (type.value = v)} testId="export-format" options={[
        { value: 'image/jpeg', label: t('JPG（適合照片）', 'JPG (photos)') }, { value: 'image/png', label: t('PNG（無損、可透明）', 'PNG (lossless, transparency)') }, { value: 'image/webp', label: t('WebP（檔案較小）', 'WebP (smaller files)') },
        { value: GIF_TYPE, label: moving ? t('GIF 動圖（保留所有影格）', 'Animated GIF (every frame)') : t('GIF（最多 256 色）', 'GIF (up to 256 colours)') },
        { value: PGM_TYPE, label: t('PGM（無損灰階、地圖）', 'PGM (lossless greyscale, maps)') },
      ]} />
      {(type.value === 'image/jpeg' || type.value === 'image/webp') && <Slider label={t('品質', 'Quality')} value={quality.value} min={10} max={100} reset={92} onInput={(v) => (quality.value = v)} />}
      <Slider label={t('尺寸', 'Size')} value={scale.value} min={5} max={max} reset={100} unit="%" onInput={(v) => (scale.value = v)} />
      <p class="hint">{Math.round((d.width * scale.value) / 100)} × {Math.round((d.height * scale.value) / 100)} {t('像素', 'pixels')}</p>
      {moving && type.value !== GIF_TYPE && <p class="hint">{t('這個格式只會存下目前顯示的這一格。', 'This format saves only the frame on screen.')}</p>}
    </Modal>
  );
}
