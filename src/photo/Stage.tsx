import { signal, untracked, useComputed, useSignal, useSignalEffect } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { backendEpoch } from '../engine/gpu';
import { type Handle, NO_GUIDES, type Rect, boundsOf, hitBox, localLines, resizeRect, rotatePoint, snapEdge, snapRect, snapRectMove } from '../lib/geometry';
import { t } from '../lib/i18n';
import { clamp, dragGesture, isTyping, px } from '../lib/util';
import { Gizmo, GuideLines, SNAP_REACH, resizeCursor } from '../ui/Gizmo';
import { frameTick } from './animation';
import { cropByDoubleClick, cropFrame, cropPreview, croppingLayer, finishLayerCrop, startLayerCrop } from './crop';
import type { Layer, ShapeLayer } from './model';
import { addLayer, effectLayer, isLine, lineBox, moveCorner, pointsLayer, polygonCorners, scaleLayer, shapeLayer, shownLayers, snapLines, storedBox, textLayer } from './ops';
import { renderPhoto } from './render';
import { edit, editingText, fitRequest, history, look, polygon, selected, selectedId, tool } from './store';
import { cropState, view } from './view';

const MARGIN = 48;

export function Stage() {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const doc = history.value;
  const size = useSignal({ w: 0, h: 0 });
  /** What is being drawn right now, in document coordinates. */
  const draft = useSignal<Layer | null>(null);
  const panning = useSignal(false);

  const shown = useComputed(() => {
    const d = history.value;
    if (!d) return null;
    const base = tool.value === 'crop' ? cropPreview(d) : d;
    return draft.value ? addLayer(base, draft.value) : base;
  });

  const fit = () => {
    const d = history.peek();
    const { w, h } = size.peek();
    if (!d || !w || !h) return;
    // A picture being cropped can reach past the canvas, and all its handles must be in reach.
    const frame = tool.peek() === 'crop' ? untracked(() => cropFrame(d)) : null;
    const b = frame && boundsOf(frame);
    const x0 = Math.min(0, b?.x ?? 0);
    const y0 = Math.min(0, b?.y ?? 0);
    const aw = Math.max(d.width, b ? b.x + b.w : 0) - x0;
    const ah = Math.max(d.height, b ? b.y + b.h : 0) - y0;
    const zoom = clamp(Math.min((w - MARGIN * 2) / aw, (h - MARGIN * 2) / ah, 1), 0.01, 32);
    view.value = { zoom, x: (w - aw * zoom) / 2 - x0 * zoom, y: (h - ah * zoom) / 2 - y0 * zoom, fitted: true };
  };

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      size.value = { w: e.contentRect.width, h: e.contentRect.height };
    });
    ro.observe(host.current!);
    return () => ro.disconnect();
  }, []);

  useSignalEffect(() => {
    void fitRequest.value;
    void size.value;
    fit();
  });
  const cropping = croppingLayer();
  // Cropping or rotating changes the document's size; refit unless the user has zoomed.
  useEffect(() => {
    if (view.peek().fitted) fit();
  }, [doc?.width, doc?.height, cropping]);
  // Undo and the layer list stay in reach while a picture is cropped, so it can change or go away.
  useEffect(() => {
    if (!cropping) return;
    if (doc && cropFrame(doc)) startLayerCrop(cropping);
    else tool.value = 'select';
  }, [doc]);
  useSignalEffect(() => {
    const id = croppingLayer();
    if (id && selectedId.value !== id) finishLayerCrop();
  });

  useSignalEffect(() => {
    const d = shown.value;
    const { zoom } = view.value;
    void backendEpoch.value;
    void frameTick.value;
    if (!d) return;
    const id = requestAnimationFrame(() => {
      if (!canvas.current) return;
      const scale = Math.min(1, zoom * devicePixelRatio);
      renderPhoto(canvas.current, d, scale);
    });
    return () => cancelAnimationFrame(id);
  });

  const zoomAt = (factor: number, mx: number, my: number) => {
    const v = view.peek();
    const zoom = clamp(v.zoom * factor, 0.01, 32);
    const k = zoom / v.zoom;
    view.value = { zoom, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k, fitted: false };
  };
  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || !e.shiftKey) zoomAt(Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022), e.clientX - r.left, e.clientY - r.top);
      else view.value = { ...view.peek(), x: view.peek().x - (e.deltaX || e.deltaY), fitted: false };
    };
    el.addEventListener('wheel', wheel, { passive: false });
    const space = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e)) return;
      e.preventDefault();
      panning.value = e.type === 'keydown';
    };
    window.addEventListener('keydown', space);
    window.addEventListener('keyup', space);
    return () => {
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', space);
      window.removeEventListener('keyup', space);
    };
  }, []);

  if (!doc) return <div class="stage" ref={host} />;
  const { zoom, x, y } = view.value;
  const active = tool.value;
  // Placed as it appears, which differs from what is stored when a flip lies above it.
  const sel = shownLayers(doc).find((l) => l.id === selected.value?.id);

  const toDoc = (e: MouseEvent): [number, number] => {
    const r = host.current!.getBoundingClientRect();
    const v = view.peek();
    return [(e.clientX - r.left - v.x) / v.zoom, (e.clientY - r.top - v.y) / v.zoom];
  };

  const down = (e: PointerEvent) => {
    if (e.button === 1 || panning.peek()) {
      const v = view.peek();
      dragGesture(e, (dx, dy) => (view.value = { ...v, x: v.x + dx, y: v.y + dy, fitted: false }));
      return;
    }
    if (e.button !== 0) return;
    const [dx, dy] = toDoc(e);
    if (active === 'crop') {
      const frame = cropFrame(doc);
      if (frame && !hitBox(frame, dx, dy)) finishLayerCrop();
      return;
    }
    if (active === 'select') return selectAt(e, dx, dy);
    if (active === 'text') {
      const l = textLayer(doc, t('輸入文字', 'Your text'), { x: dx, y: dy });
      edit((d) => addLayer(d, l));
      selectedId.value = l.id;
      editingText.value = l.id;
      tool.value = 'select';
      return;
    }
    if (active === 'polygon') return cornerAt(e, [dx, dy]);
    drawAt(e, dx, dy);
  };

  const doubleClick = (e: MouseEvent) => {
    // The first click has selected the picture by now.
    if (active !== 'select' || sel?.type !== 'image' || sel.locked || !sel.visible || panning.peek()) return;
    if (hitBox(sel, ...toDoc(e))) cropByDoubleClick(sel);
  };

  const selectAt = (e: PointerEvent, x0: number, y0: number) => {
    const pad = 6 / zoom;
    const hit = shownLayers(doc).reverse().find((l) => l.visible && !l.locked && hitBox(isLine(l) ? { ...l, h: Math.max(l.h, pad * 2) } : l, x0, y0, l.type === 'shape' ? pad : 0));
    selectedId.value = hit?.id ?? null;
    if (!hit) return;
    // Dragging a layer that was not selected yet selects and moves it in one go.
    const key = `!move-${Date.now()}`;
    dragGesture(e, (dx, dy) => edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === hit.id ? { ...l, ...storedBox(d, l.id, { ...hit, cx: hit.cx + dx / zoom, cy: hit.cy + dy / zoom }) } : l)) }), key));
  };

  /** Corners are set where the button is released, so each can be adjusted while it is held. Dragging from the first one draws the first edge. */
  const cornerAt = (e: PointerEvent, at: [number, number]) => {
    const starting = !polygon.peek();
    if (starting) {
      selectedId.value = null;
      polygon.value = { corners: [at], clicked: at };
    }
    pointer.value = { at, shift: e.shiftKey };
    dragGesture(e, () => {}, (_moved, ev) => {
      const p = polygon.peek();
      if (!p || ev.type === 'pointercancel') return;
      const to = toDoc(ev);
      const near = (q: [number, number] | null, reach: number) => !!q && Math.hypot(to[0] - q[0], to[1] - q[1]) * view.peek().zoom <= reach;
      if (starting && near(at, CLOSE_REACH)) return;
      // Clicking the first corner, or the same spot twice, closes the shape.
      if ((p.corners.length > 2 && near(p.corners[0], CLOSE_REACH)) || near(p.clicked, 4)) return finishPolygon();
      polygon.value = { corners: [...p.corners, nextCorner(p.corners, to, ev.shiftKey, view.peek().zoom).point], clicked: to };
    });
  };

  const drawAt = (e: PointerEvent, x0: number, y0: number) => {
    const lk = look.peek();
    const points: [number, number][] = [[x0, y0]];
    selectedId.value = null;
    const names: Record<string, string> = {
      rect: t('矩形', 'Rectangle'), ellipse: t('橢圓', 'Ellipse'), line: t('線條', 'Line'), arrow: t('箭頭', 'Arrow'),
      pen: t('畫筆', 'Pen'), mosaic: t('馬賽克', 'Mosaic'), blur: t('模糊', 'Blur'),
    };
    const build = (ev: PointerEvent): Layer => {
      let [x1, y1] = toDoc(ev);
      const name = names[active];
      if (active === 'pen') {
        points.push([x1, y1]);
        return pointsLayer('pen', name, points, { stroke: lk.stroke ?? '#ef4444', strokeWidth: lk.width, fill: null });
      }
      if (active === 'line' || active === 'arrow') {
        if (ev.shiftKey) {
          const a = (Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 12)) * Math.PI) / 12;
          const len = Math.hypot(x1 - x0, y1 - y0);
          [x1, y1] = [x0 + Math.cos(a) * len, y0 + Math.sin(a) * len];
        }
        return { ...shapeLayer(active, name, { x: 0, y: 0, w: 1, h: 1 }, { stroke: lk.stroke ?? '#ef4444', strokeWidth: lk.width, fill: null }), ...lineBox(x0, y0, x1, y1, lk.width) };
      }
      let w = Math.abs(x1 - x0);
      let h = Math.abs(y1 - y0);
      if (ev.shiftKey) w = h = Math.max(w, h);
      const r: Rect = { x: x1 < x0 ? x0 - w : x0, y: y1 < y0 ? y0 - h : y0, w: Math.max(1, w), h: Math.max(1, h) };
      if (active === 'mosaic' || active === 'blur') return effectLayer(active, name, r, lk.ellipse, lk.strength);
      const stroke = lk.stroke ?? (lk.fill ? null : '#ef4444');
      return shapeLayer(active as 'rect' | 'ellipse', name, r, { stroke, strokeWidth: lk.width, fill: lk.fill });
    };
    dragGesture(e, (_x, _y, ev) => (draft.value = build(ev)), () => {
      const l = draft.peek();
      draft.value = null;
      if (!l) return;
      edit((d) => addLayer(d, l));
      // The pen and the redaction tools are usually used several times in a row.
      if (active !== 'pen') selectedId.value = l.id;
      if (!['pen', 'mosaic', 'blur'].includes(active)) tool.value = 'select';
    });
  };

  const change = (next: { cx: number; cy: number; w: number; h: number; rot: number }, kind: 'move' | 'resize' | 'rotate') => {
    if (!sel) return;
    let l: Layer = { ...sel, ...next };
    if (sel.type === 'text' && kind === 'resize') {
      const k = next.w / sel.w;
      const s = scaleLayer({ ...sel, cx: 0, cy: 0 }, k);
      l = { ...s, cx: next.cx, cy: next.cy, rot: next.rot };
    } else if (isLine(sel)) l = { ...sel, cx: next.cx, cy: next.cy, w: next.w, rot: next.rot };
    edit((d) => ({ ...d, layers: d.layers.map((q) => (q.id === sel.id ? { ...l, ...storedBox(d, l.id, l), flipX: q.flipX, flipY: q.flipY } : q)) }), gestureKey());
  };

  return (
    <div class={`stage tool-${active} ${panning.value ? 'panning' : ''}`} ref={host} onPointerDown={down} onDblClick={doubleClick}
      onPointerMove={(e) => active === 'polygon' && (pointer.value = { at: toDoc(e), shift: e.shiftKey })} data-testid="stage">
      <div class="paper" style={{ transform: `translate(${x}px, ${y}px)`, ...px({ width: doc.width * zoom, height: doc.height * zoom }) }}>
        <canvas ref={canvas} data-testid="photo-canvas" class={zoom >= 3 ? 'pixelated' : ''} />
        {active === 'select' && sel && !sel.locked && sel.visible && !panning.value && (
          <Gizmo box={sel} zoom={zoom} frame={{ w: doc.width, h: doc.height }} line={isLine(sel)} pad={sel.type === 'shape' && sel.shape === 'polygon' ? 14 : 0}
            keepAspect={sel.type === 'image' || sel.type === 'text'} edges={sel.type !== 'text' && sel.type !== 'image'}
            snapTo={() => snapLines(history.peek()!, sel.id)} onChange={change} onEnd={endGesture} onDoubleClick={() => sel.type === 'text' && (editingText.value = sel.id)} />
        )}
        {active === 'select' && sel?.type === 'shape' && sel.shape === 'polygon' && !sel.locked && sel.visible && !panning.value && <PolygonCorners layer={sel} zoom={zoom} />}
        {active === 'polygon' && <PolygonOverlay zoom={zoom} />}
        {active === 'crop' && <CropOverlay zoom={zoom} />}
      </div>
    </div>
  );
}

let gesture = 0;
const gestureKey = () => `!gizmo-${gesture}`;
const endGesture = () => void gesture++;

/* ---- polygon ---- */

/** How near the first corner a click closes the shape, in screen pixels. */
const CLOSE_REACH = 9;
const pointer = signal<{ at: [number, number]; shift: boolean } | null>(null);

function nextCorner(corners: [number, number][], to: [number, number], shift: boolean, zoom: number): { point: [number, number]; aligned: boolean } {
  if (!shift) return { point: to, aligned: false };
  return snapEdge(corners[corners.length - 1], to, corners.length > 1 ? corners[0] : null, 8 / zoom);
}

/** Turns the corners set so far into a layer. Fewer than three make no shape, so drawing just goes on. */
export function finishPolygon() {
  const p = polygon.peek();
  if (!p || p.corners.length < 3) return;
  const { stroke, fill, width } = look.peek();
  const l = pointsLayer('polygon', t('多邊形', 'Polygon'), p.corners, { stroke: stroke ?? (fill ? null : '#ef4444'), strokeWidth: width, fill });
  polygon.value = null;
  edit((d) => addLayer(d, l));
  selectedId.value = l.id;
  tool.value = 'select';
}
export function removeCorner() {
  const p = polygon.peek();
  if (p) polygon.value = p.corners.length > 1 ? { corners: p.corners.slice(0, -1), clicked: null } : null;
}

/** The shape so far with the edge under the pointer. The dashed edge is the one that would close it. */
function PolygonOverlay({ zoom }: { zoom: number }) {
  useEffect(() => {
    // Snapping shows as soon as Shift goes down, without waiting for the pointer to move.
    const shift = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && pointer.peek()) pointer.value = { ...pointer.peek()!, shift: e.type === 'keydown' };
    };
    window.addEventListener('keydown', shift);
    window.addEventListener('keyup', shift);
    return () => {
      window.removeEventListener('keydown', shift);
      window.removeEventListener('keyup', shift);
      // Any other way out of the tool drops the unfinished shape.
      if (tool.peek() !== 'polygon') polygon.value = null;
    };
  }, []);
  const p = polygon.value;
  if (!p) return null;
  const { corners } = p;
  const [first] = corners;
  const to = pointer.value;
  const closing = !!to && corners.length > 2 && Math.hypot(to.at[0] - first[0], to.at[1] - first[1]) * zoom <= CLOSE_REACH;
  const next = to && !closing ? nextCorner(corners, to.at, to.shift, zoom) : null;
  const path = next ? [...corners, next.point] : closing ? [...corners, first] : corners;
  const end = path[path.length - 1];
  const points = path.map(([x, y]) => `${x * zoom},${y * zoom}`).join(' ');
  const { stroke, fill, width } = look.value;
  return (
    <svg class="gizmo polygon" aria-hidden="true" data-testid="polygon-draft">
      {fill && <polygon points={points} fill={fill} />}
      {(stroke || !fill) && <polyline points={points} fill="none" stroke={stroke ?? '#ef4444'} stroke-width={width * zoom} stroke-linecap="round" stroke-linejoin="round" />}
      <polyline class="edge" points={points} />
      {path.length > 2 && !closing && <line class={next?.aligned ? 'guide' : 'edge closing'} x1={end[0] * zoom} y1={end[1] * zoom} x2={first[0] * zoom} y2={first[1] * zoom} />}
      {corners.map(([x, y], i) => <circle key={i} class={`handle ${i === 0 && closing ? 'closing' : ''}`} cx={x * zoom} cy={y * zoom} r={i === 0 && closing ? 7 : 4} />)}
    </svg>
  );
}

/** A handle on every corner of a finished polygon, given as it appears in the picture. */
function PolygonCorners({ layer, zoom }: { layer: ShapeLayer; zoom: number }) {
  const corners = polygonCorners(layer);
  const start = (i: number) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const n = corners.length;
    const sides = [corners[(i + n - 1) % n], corners[(i + 1) % n]];
    dragGesture(e, (dx, dy, ev) => {
      let to: [number, number] = [corners[i][0] + dx / zoom, corners[i][1] + dy / zoom];
      if (ev.shiftKey) {
        // Either edge can be the straight one: take whichever needs the smaller correction. Near enough, both are.
        const away = (p: [number, number]) => Math.hypot(p[0] - to[0], p[1] - to[1]);
        const [a, b] = [snapEdge(sides[0], to, sides[1], 8 / zoom), snapEdge(sides[1], to, sides[0], 8 / zoom)];
        to = (a.aligned === b.aligned ? away(a.point) <= away(b.point) : a.aligned) ? a.point : b.point;
      }
      const { points, ...moved } = moveCorner(layer, i, to);
      edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? { ...l, points, ...storedBox(d, l.id, moved) } : l)) }), gestureKey());
    }, endGesture);
  };
  return (
    <svg class="gizmo" aria-hidden="true">
      {corners.map(([x, y], i) => <circle key={i} class="handle corner" cx={x * zoom} cy={y * zoom} r={5} onPointerDown={start(i)} data-testid="polygon-corner" />)}
    </svg>
  );
}

/* ---- crop ---- */

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function CropOverlay({ zoom }: { zoom: number }) {
  const [guides, setGuides] = useState(NO_GUIDES);
  const d = history.value!;
  const c = cropState.value;
  const frame = cropFrame(d);
  if (!c || !frame) return null;
  const start = (h: Handle | null) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const r = c.rect;
    const lines = localLines(snapLines(cropPreview(d), c.layer ?? undefined), frame);
    // A picture's own edges hold too, whichever way it is turned.
    lines.x.push({ at: 0 }, { at: frame.w });
    lines.y.push({ at: 0 }, { at: frame.h });
    dragGesture(e, (sx, sy, ev) => {
      const [dx, dy] = rotatePoint(sx / zoom, sy / zoom, -frame.rot);
      const min = Math.min(8, frame.w, frame.h);
      const rect = h ? resizeRect(r, h, dx, dy, frame, c.aspect, min)
        : { ...r, x: clamp(r.x + dx, 0, frame.w - r.w), y: clamp(r.y + dy, 0, frame.h - r.h) };
      const s = ev.altKey ? { rect, guides: NO_GUIDES }
        : h ? snapRect(rect, h, lines, SNAP_REACH / zoom, { aspect: !!c.aspect, bounds: frame, min })
          : snapRectMove(rect, lines, SNAP_REACH / zoom, frame);
      cropState.value = { ...cropState.peek()!, rect: s.rect };
      setGuides(s.guides);
    }, () => setGuides(NO_GUIDES));
  };
  const s = px({ left: c.rect.x * zoom, top: c.rect.y * zoom, width: c.rect.w * zoom, height: c.rect.h * zoom });
  return (
    <>
      <div class={`crop-frame ${c.layer ? 'one' : ''}`} style={{ ...px({ left: (frame.cx - frame.w / 2) * zoom, top: (frame.cy - frame.h / 2) * zoom, width: frame.w * zoom, height: frame.h * zoom }), transform: `rotate(${frame.rot}deg)` }}>
        <div class="crop-shade"><div style={s} /></div>
        <div class="crop" style={s} onPointerDown={start(null)} data-testid="crop-box">
          <i class="v a" /><i class="v b" /><i class="h a" /><i class="h b" />
          {HANDLES.map((h) => <b key={h} class={h} style={{ cursor: resizeCursor(h, frame.rot) }} onPointerDown={start(h)} data-handle={h} />)}
          <span class="crop-size">{Math.round(c.rect.w)} × {Math.round(c.rect.h)}</span>
        </div>
      </div>
      <svg class="gizmo" aria-hidden="true"><GuideLines guides={guides} zoom={zoom} frame={{ w: d.width, h: d.height }} /></svg>
    </>
  );
}
