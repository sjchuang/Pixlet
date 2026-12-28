import { type Box, type Guides, type Handle, NO_GUIDES, type SnapLines, resizeBox, rotatePoint, snapMove, snapResize } from '../lib/geometry';
import { dragGesture } from '../lib/util';
import { useState } from 'preact/hooks';

const CORNERS: Handle[] = ['nw', 'ne', 'se', 'sw'];
const EDGES: Handle[] = ['n', 'e', 's', 'w'];
const unit = (h: Handle): [number, number] => [h.includes('e') ? 1 : h.includes('w') ? -1 : 0, h.includes('s') ? 1 : h.includes('n') ? -1 : 0];
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
export function resizeCursor(h: Handle, rot: number) {
  const [ux, uy] = unit(h);
  const deg = (Math.atan2(uy, ux) * 180) / Math.PI + rot;
  return CURSORS[((Math.round(deg / 45) % 4) + 4) % 4];
}

/** How near a line something snaps to it, in screen pixels. */
export const SNAP_REACH = 6;

/** The lines something is currently snapped to, across the whole canvas. */
export function GuideLines({ guides, zoom, frame }: { guides: Guides; zoom: number; frame: { w: number; h: number } }) {
  return (
    <>
      {guides.x !== null && <line class="guide" x1={guides.x * zoom} x2={guides.x * zoom} y1={0} y2={frame.h * zoom} />}
      {guides.y !== null && <line class="guide" y1={guides.y * zoom} y2={guides.y * zoom} x1={0} x2={frame.w * zoom} />}
    </>
  );
}

/** Move, resize and rotate handles for one item, drawn over a canvas shown at `zoom` screen pixels per unit. */
export function Gizmo({ box, zoom, frame, keepAspect, edges = true, rotate = true, line = false, pad = 0, snapTo, onChange, onEnd, onDoubleClick }: {
  box: Box; zoom: number; frame: { w: number; h: number };
  /** Corners keep proportions by default; Shift inverts it. */
  keepAspect: boolean; edges?: boolean; rotate?: boolean;
  /** Shows two end handles instead of a frame. */
  line?: boolean;
  /** Screen pixels between the item and the frame around it. */
  pad?: number;
  /** Lines the edges snap to while resizing. Alt turns it off. */
  snapTo?: () => SnapLines;
  onChange: (b: Box, kind: 'move' | 'resize' | 'rotate') => void; onEnd?: () => void; onDoubleClick?: () => void;
}) {
  const [guides, setGuides] = useState(NO_GUIDES);
  const end = () => {
    setGuides(NO_GUIDES);
    onEnd?.();
  };
  const at = (ux: number, uy: number, extra = 0): [number, number] => {
    const [x, y] = rotatePoint(ux * ((box.w * zoom) / 2 + pad), uy * ((box.h * zoom) / 2 + pad) + extra, box.rot);
    return [box.cx * zoom + x, box.cy * zoom + y];
  };
  const startMove = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const start = box;
    dragGesture(e, (dx, dy, ev) => {
      let next = { ...start, cx: start.cx + dx / zoom, cy: start.cy + dy / zoom };
      if (ev.shiftKey) next = Math.abs(dx) > Math.abs(dy) ? { ...next, cy: start.cy } : { ...next, cx: start.cx };
      if (!ev.altKey) {
        const s = snapMove(next, frame, SNAP_REACH / zoom);
        next = { ...next, cx: next.cx + s.dx, cy: next.cy + s.dy };
        setGuides({ x: s.guideX, y: s.guideY });
      }
      onChange(next, 'move');
    }, end);
  };
  const startResize = (h: Handle) => (e: PointerEvent) => {
    e.stopPropagation();
    const start = box;
    const lines = snapTo?.();
    dragGesture(e, (dx, dy, ev) => {
      const keep = keepAspect !== ev.shiftKey;
      const next = resizeBox(start, h, dx / zoom, dy / zoom, keep, 4 / zoom);
      const s = lines && !ev.altKey ? snapResize(start, next, h, lines, SNAP_REACH / zoom, keep && h.length === 2, 4 / zoom) : { box: next, guides: NO_GUIDES };
      setGuides(s.guides);
      onChange(s.box, 'resize');
    }, end);
  };
  const startRotate = (e: PointerEvent) => {
    e.stopPropagation();
    const host = (e.currentTarget as Element).closest('svg')!.getBoundingClientRect();
    const ox = host.left + box.cx * zoom;
    const oy = host.top + box.cy * zoom;
    const angle = (x: number, y: number) => (Math.atan2(y - oy, x - ox) * 180) / Math.PI;
    const from = angle(e.clientX, e.clientY);
    const start = box;
    dragGesture(e, (_x, _y, ev) => {
      let rot = start.rot + angle(ev.clientX, ev.clientY) - from;
      const step = ev.shiftKey ? 15 : 90;
      const near = Math.round(rot / step) * step;
      if (ev.shiftKey || Math.abs(rot - near) < 3) rot = near;
      onChange({ ...start, rot: ((rot + 540) % 360) - 180 }, 'rotate');
    }, end);
  };
  const startEnd = (side: 1 | -1) => (e: PointerEvent) => {
    e.stopPropagation();
    const [hx, hy] = rotatePoint(box.w / 2, 0, box.rot);
    const fixed = [box.cx - hx * side, box.cy - hy * side];
    const moving = [box.cx + hx * side, box.cy + hy * side];
    dragGesture(e, (dx, dy, ev) => {
      const x = moving[0] + dx / zoom;
      const y = moving[1] + dy / zoom;
      let rot = (Math.atan2((y - fixed[1]) * side, (x - fixed[0]) * side) * 180) / Math.PI;
      if (ev.shiftKey) rot = Math.round(rot / 15) * 15;
      const w = Math.max(1, Math.hypot(x - fixed[0], y - fixed[1]));
      const [ox, oy] = rotatePoint(w / 2, 0, rot);
      onChange({ ...box, cx: fixed[0] + ox * side, cy: fixed[1] + oy * side, w, rot }, 'resize');
    }, end);
  };
  // A box that fills the view would push the rotate handle out of sight, so it moves inside.
  const outside = at(0, -1, -24);
  const hidden = outside[1] < -8 || outside[0] < -8 || outside[0] > frame.w * zoom + 8 || outside[1] > frame.h * zoom + 8;
  const [rx, ry] = hidden ? at(0, -1, 28) : outside;
  const [tx, ty] = at(0, -1);
  const dot = (h: Handle) => {
    const [x, y] = at(...unit(h));
    return <circle key={h} class="handle" cx={x} cy={y} r={5} style={{ cursor: resizeCursor(h, box.rot) }} onPointerDown={startResize(h)} data-handle={h} />;
  };
  return (
    <svg class="gizmo" aria-hidden="true">
      <GuideLines guides={guides} zoom={zoom} frame={frame} />
      <g transform={`rotate(${box.rot} ${box.cx * zoom} ${box.cy * zoom})`}>
        <rect class={line ? 'body line' : 'body'} x={(box.cx - box.w / 2) * zoom - pad} y={box.cy * zoom - Math.max(line ? 8 : 4, (box.h * zoom) / 2 + pad)}
          width={box.w * zoom + pad * 2} height={Math.max(line ? 16 : 8, box.h * zoom + pad * 2)} onPointerDown={startMove} onDblClick={onDoubleClick} data-handle="move" />
      </g>
      {line ? (
        [-1, 1].map((side) => {
          const [x, y] = at(side, 0);
          return <circle key={side} class="handle" cx={x} cy={y} r={6} onPointerDown={startEnd(side as 1 | -1)} data-handle={side < 0 ? 'start' : 'end'} />;
        })
      ) : (
        <>
          {rotate && <><line class="stem" x1={tx} y1={ty} x2={rx} y2={ry} /><circle class="handle rotate" cx={rx} cy={ry} r={5.5} onPointerDown={startRotate} data-handle="rotate" /></>}
          {edges && box.w * zoom > 40 && box.h * zoom > 40 && EDGES.map(dot)}
          {CORNERS.map(dot)}
        </>
      )}
    </svg>
  );
}
