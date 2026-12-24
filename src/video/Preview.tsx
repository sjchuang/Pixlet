import { useSignal } from '@preact/signals';
import { Camera, ImageDown, Maximize, Pause, Play, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { getAsset } from '../engine/assets';
import { backendEpoch } from '../engine/gpu';
import { type Box, hitBox } from '../lib/geometry';
import { t } from '../lib/i18n';
import { formatTime, px } from '../lib/util';
import { Gizmo } from '../ui/Gizmo';
import { Button } from '../ui/kit';
import { snapshot, visibleClips } from './actions';
import { clipTextLayout, pictureSize } from './compositor';
import { TEXT_UNIT, type VisualClip, isPicture } from './model';
import { patchClip } from './ops';
import { player, playing, time } from './player';
import { duration, edit, editText, history, selectedId } from './store';

export const FRAME = 1 / 30;
let gesture = 0;

/** A clip's box in project pixels. */
function boxOf(c: VisualClip, W: number, H: number): Box {
  const at = { cx: W / 2 + c.x * W, cy: H / 2 + c.y * H, rot: c.rotation };
  if (isPicture(c)) {
    const a = getAsset(c.assetId);
    return { ...at, ...pictureSize(c, a?.width || W, a?.height || H, W, H) };
  }
  const k = (Math.min(W, H) / TEXT_UNIT) * c.scale;
  const l = clipTextLayout(c, W, H);
  return { ...at, w: l.w * k, h: l.h * k };
}

export function Preview() {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useSignal({ w: 0, h: 0 });
  const p = history.value!;

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => (size.value = { w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(host.current!);
    player.attach(canvas.current);
    return () => {
      ro.disconnect();
      player.pause();
      player.attach(null);
    };
  }, []);
  const epoch = backendEpoch.value;
  useEffect(() => {
    if (!playing.peek()) player.refresh();
  }, [epoch]);

  const zoom = Math.max(0.01, Math.min((size.value.w - 32) / p.width, (size.value.h - 24) / p.height));
  const w = p.width * zoom;
  const h = p.height * zoom;
  const shown = playing.value ? [] : visibleClips();
  const sel = shown.find((c) => c.id === selectedId.value);
  const box = sel && boxOf(sel, p.width, p.height);

  const pick = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (playing.peek()) return player.pause();
    const r = canvas.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / zoom;
    const y = (e.clientY - r.top) / zoom;
    selectedId.value = [...shown].reverse().find((c) => hitBox(boxOf(c, p.width, p.height), x, y))?.id ?? null;
  };
  const change = (b: Box) => {
    if (!sel || !box) return;
    edit((q) => patchClip(q, sel.id, { x: b.cx / p.width - 0.5, y: b.cy / p.height - 0.5, rotation: b.rot, scale: Math.max(0.02, (sel.scale * b.w) / box.w) }), `!preview-${gesture}`);
  };

  return (
    <div class="preview">
      <div class="preview-stage" ref={host} onPointerDown={pick}>
        <div class="preview-frame" style={px({ width: w, height: h })}>
          <canvas ref={canvas} data-testid="video-canvas" />
          {sel && box && (
            <Gizmo box={box} zoom={zoom} frame={{ w: p.width, h: p.height }} keepAspect edges={false} onChange={change} onEnd={() => gesture++}
              onDoubleClick={() => sel.type === 'text' && editText(sel.id)} />
          )}
        </div>
      </div>
      <Transport />
    </div>
  );
}

function Transport() {
  const p = history.value!;
  return (
    <div class="transport">
      <div class="row tight">
        <span class="clock" data-testid="clock"><b>{formatTime(time.value)}</b> / {formatTime(duration.value)}</span>
        <Button small variant="ghost" title={t('設定影片尺寸', 'Set the video size')} onClick={() => (selectedId.value = null)} testId="frame-size">{`${p.width} × ${p.height}`}</Button>
      </div>
      <div class="row tight">
        <Button icon={SkipBack} variant="ghost" title={t('回到開頭 (Home)', 'To start (Home)')} onClick={() => player.seek(0)} />
        <Button icon={StepBack} variant="ghost" title={t('上一格 (←)', 'Previous frame (←)')} onClick={() => player.seek(time.peek() - FRAME)} />
        <button type="button" class="play" onClick={() => player.toggle()} disabled={!duration.value} data-testid="play"
          aria-label={playing.value ? t('暫停', 'Pause') : t('播放', 'Play')} title={t('播放／暫停 (空白鍵)', 'Play / pause (Space)')}>
          {playing.value ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <Button icon={StepForward} variant="ghost" title={t('下一格 (→)', 'Next frame (→)')} onClick={() => player.seek(time.peek() + FRAME)} />
        <Button icon={SkipForward} variant="ghost" title={t('跳到結尾 (End)', 'To end (End)')} onClick={() => player.seek(duration.peek())} />
      </div>
      <div class="row tight end">
        <Button icon={Camera} variant="ghost" title={t('截圖並存到「下載」資料夾', 'Save a screenshot to Downloads')} disabled={!duration.value} onClick={() => void snapshot('file')} testId="screenshot"><span class="wide-only">{t('截圖', 'Screenshot')}</span></Button>
        <Button icon={ImageDown} variant="ghost" title={t('在照片編輯器開啟這一格', 'Open this frame in the photo editor')} disabled={!duration.value} onClick={() => void snapshot('photo')} testId="frame-to-photo" />
        <Button icon={Maximize} variant="ghost" title={t('全螢幕預覽', 'Full-screen preview')} onClick={() => void document.querySelector('.preview')?.requestFullscreen()} />
      </div>
    </div>
  );
}
