import { useSignal } from '@preact/signals';
import { ChevronDown, ChevronUp, Copy, Droplets, Eye, EyeOff, FlipHorizontal2, FlipVertical2, Grid3x3, Layers2, Lock, LockOpen, Shapes, Trash2, Type } from 'lucide-preact';
import { assetViews } from '../engine/assets';
import { t } from '../lib/i18n';
import { Button, explain, notify } from '../ui/kit';
import { finishLayerCrop } from './crop';
import type { Layer } from './model';
import { moveLayer, patchLayer, removeLayer } from './ops';
import { edit, history, isMoving, mergeDown, selectedId, tool } from './store';

function Thumb({ l }: { l: Layer }) {
  if (l.type === 'image') return <img src={assetViews.value[l.assetId]?.thumb} alt="" draggable={false} />;
  if (l.type === 'flip') return l.flipY && !l.flipX ? <FlipHorizontal2 size={16} strokeWidth={1.7} /> : <FlipVertical2 size={16} strokeWidth={1.7} />;
  const Icon = l.type === 'text' ? Type : l.type === 'shape' ? Shapes : l.effect === 'blur' ? Droplets : Grid3x3;
  return <Icon size={16} strokeWidth={1.7} />;
}

export function LayersPanel({ onDuplicate }: { onDuplicate: (id: string) => void }) {
  const d = history.value!;
  const renaming = useSignal<string | null>(null);
  const dragging = useSignal<string | null>(null);
  const over = useSignal<string | null>(null);
  const sel = selectedId.value;
  const index = d.layers.findIndex((l) => l.id === sel);
  const flip = d.layers[index]?.type === 'flip';
  const moving = !flip && (isMoving(d.layers[index]) || isMoving(d.layers[index - 1]));
  const drop = (target: string) => {
    const id = dragging.peek();
    dragging.value = over.value = null;
    if (id && id !== target) edit((x) => moveLayer(x, id, x.layers.findIndex((l) => l.id === target)));
  };
  return (
    <div class="layers" data-testid="layers">
      <header>
        <h3>{t('圖層', 'Layers')}</h3>
        <div class="row tight">
          <Button small variant="ghost" icon={ChevronUp} title={t('上移', 'Move up')} disabled={index < 0 || index === d.layers.length - 1} onClick={() => edit((x) => moveLayer(x, sel!, index + 1))} testId="layer-up" />
          <Button small variant="ghost" icon={ChevronDown} title={t('下移', 'Move down')} disabled={index < 1} onClick={() => edit((x) => moveLayer(x, sel!, index - 1))} testId="layer-down" />
          <Button small variant="ghost" icon={Copy} title={t('複製', 'Duplicate')} disabled={index < 0} onClick={() => onDuplicate(sel!)} testId="layer-duplicate" />
          <Button small variant="ghost" icon={Layers2} title={flip ? t('套用到下方圖層', 'Apply to the layers beneath') : moving ? t('動圖不能合併，匯出時會自動套用到每一格', 'Animated pictures cannot be merged. Export applies every layer to all frames.') : t('向下合併', 'Merge down')} disabled={index < 1 || moving || (!flip && d.layers[index - 1].type === 'flip')} onClick={() => mergeDown(sel!).catch((e) => notify(explain(e), 'error'))} testId="layer-merge" />
          <Button small variant="ghost" icon={Trash2} title={t('刪除', 'Delete')} disabled={index < 0} onClick={() => edit((x) => removeLayer(x, sel!))} testId="layer-delete" />
        </div>
      </header>
      <ul>
        {[...d.layers].reverse().map((l) => (
          <li key={l.id} class={`${l.id === sel ? 'on' : ''} ${l.visible ? '' : 'off'} ${over.value === l.id ? 'over' : ''}`} data-testid="layer-row"
            draggable={renaming.value !== l.id}
            onDragStart={(e) => { dragging.value = l.id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', l.id); }}
            onDragOver={(e) => { if (dragging.peek()) { e.preventDefault(); over.value = l.id; } }}
            onDragEnd={() => (dragging.value = over.value = null)}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); drop(l.id); }}
            onClick={() => { finishLayerCrop(); selectedId.value = l.id; tool.value = 'select'; }} onDblClick={() => (renaming.value = l.id)}>
            <span class="thumb"><Thumb l={l} /></span>
            {renaming.value === l.id ? (
              <input autoFocus value={l.name} aria-label={t('圖層名稱', 'Layer name')}
                onBlur={(e) => { const name = (e.target as HTMLInputElement).value.trim(); renaming.value = null; if (name && name !== l.name) edit((x) => patchLayer(x, l.id, { name })); }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) (e.target as HTMLInputElement).blur(); }} />
            ) : <span class="name">{l.name}</span>}
            <Button small variant="ghost" icon={l.locked ? Lock : LockOpen} title={l.locked ? t('解除鎖定', 'Unlock') : t('鎖定', 'Lock')} onClick={(e) => { e.stopPropagation(); edit((x) => patchLayer(x, l.id, { locked: !l.locked })); }} />
            <Button small variant="ghost" icon={l.visible ? Eye : EyeOff} title={l.visible ? t('隱藏', 'Hide') : t('顯示', 'Show')} onClick={(e) => { e.stopPropagation(); edit((x) => patchLayer(x, l.id, { visible: !l.visible })); }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
