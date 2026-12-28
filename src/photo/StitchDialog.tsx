import { useSignal } from '@preact/signals';
import { ArrowLeft, ArrowRight, ImagePlus, X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { type Asset, assetViews, importImage } from '../engine/assets';
import { IMAGE_ACCEPT, pickFiles } from '../lib/files';
import { t } from '../lib/i18n';
import { Button, ColorField, Modal, Segmented, Select, Slider, explain, notify } from '../ui/kit';
import { renderPhoto } from './render';
import { type StitchOptions, stitchDoc } from './stitch';
import { openDoc } from './store';

export function StitchDialog({ onClose }: { onClose: () => void }) {
  const pics = useSignal<Asset[]>([]);
  const o = useSignal<StitchOptions>({ layout: 'grid', columns: 2, cellAspect: 1, size: 1200, gap: 16, margin: 16, radius: 0, background: '#ffffff' });
  const preview = useRef<HTMLCanvasElement>(null);
  const set = (p: Partial<StitchOptions>) => (o.value = { ...o.peek(), ...p });
  const doc = pics.value.length ? stitchDoc(pics.value, o.value) : null;

  useEffect(() => {
    if (!doc || !preview.current) return;
    const id = requestAnimationFrame(() => renderPhoto(preview.current!, doc, Math.min(1, 900 / Math.max(doc.width, doc.height))));
    return () => cancelAnimationFrame(id);
  }, [pics.value, o.value]);

  const add = async () => {
    for (const f of await pickFiles(IMAGE_ACCEPT)) {
      try {
        const a = await importImage(f, f.name);
        pics.value = [...pics.peek(), a];
      } catch (e) {
        notify(`${f.name}: ${explain(e)}`, 'error');
      }
    }
  };
  const move = (i: number, by: number) => {
    const next = [...pics.peek()];
    next.splice(i + by, 0, ...next.splice(i, 1));
    pics.value = next;
  };
  const create = () => {
    openDoc(doc!, t('拼接圖片', 'Stitched picture'));
    onClose();
  };
  const { layout } = o.value;
  return (
    <Modal wide title={t('拼接圖片', 'Stitch pictures')} onClose={onClose} footer={
      <>
        {doc && <span class="hint">{doc.width} × {doc.height}</span>}
        <Button onClick={onClose}>{t('取消', 'Cancel')}</Button>
        <Button variant="primary" disabled={pics.value.length < 2} onClick={create} testId="create-stitch">{t('建立', 'Create')}</Button>
      </>
    }>
      <div class="stitch">
        <div class="stitch-main">
          <div class="stitch-preview">{doc ? <canvas ref={preview} /> : <p class="hint">{t('加入至少兩張圖片開始拼接。', 'Add at least two pictures to start.')}</p>}</div>
          <div class="stitch-list">
            {pics.value.map((p, i) => (
              <figure key={p.id}>
                <img src={assetViews.value[p.id]?.thumb} alt={p.name} />
                <figcaption>
                  <Button small variant="ghost" icon={ArrowLeft} title={t('往前移', 'Move earlier')} disabled={!i} onClick={() => move(i, -1)} />
                  <Button small variant="ghost" icon={X} title={t('移除', 'Remove')} onClick={() => (pics.value = pics.peek().filter((x) => x !== p))} />
                  <Button small variant="ghost" icon={ArrowRight} title={t('往後移', 'Move later')} disabled={i === pics.value.length - 1} onClick={() => move(i, 1)} />
                </figcaption>
              </figure>
            ))}
            <button type="button" class="add-tile" onClick={add} data-testid="stitch-add"><ImagePlus size={20} strokeWidth={1.6} /><span>{t('加入圖片', 'Add pictures')}</span></button>
          </div>
        </div>
        <div class="stitch-options">
          <Segmented label={t('排列', 'Layout')} value={layout} onChange={(v) => set({ layout: v })} options={[
            { value: 'grid', label: t('網格', 'Grid') }, { value: 'vertical', label: t('直向', 'Vertical') }, { value: 'horizontal', label: t('橫向', 'Horizontal') },
          ]} />
          {layout === 'grid' && (
            <>
              <Slider label={t('欄數', 'Columns')} value={o.value.columns} min={1} max={6} reset={2} onInput={(columns) => set({ columns })} />
              <Select label={t('格子比例', 'Cell shape')} value={o.value.cellAspect} onChange={(cellAspect) => set({ cellAspect })} options={[
                { value: 1, label: '1:1' }, { value: 4 / 3, label: '4:3' }, { value: 3 / 4, label: '3:4' }, { value: 16 / 9, label: '16:9' }, { value: 9 / 16, label: '9:16' },
              ]} />
            </>
          )}
          <Slider label={layout === 'horizontal' ? t('高度', 'Height') : layout === 'vertical' ? t('寬度', 'Width') : t('格子寬度', 'Cell width')} value={o.value.size} min={200} max={4000} step={10} reset={1200} onInput={(size) => set({ size })} />
          <Slider label={t('間距', 'Gap')} value={o.value.gap} min={0} max={200} reset={16} onInput={(gap) => set({ gap })} />
          <Slider label={t('外框', 'Margin')} value={o.value.margin} min={0} max={200} reset={16} onInput={(margin) => set({ margin })} />
          <Slider label={t('圓角', 'Corner radius')} value={o.value.radius} min={0} max={200} onInput={(radius) => set({ radius })} />
          <ColorField label={t('底色', 'Backdrop')} value={o.value.background} onChange={(c) => set({ background: c! })} />
        </div>
      </div>
    </Modal>
  );
}
