import type { Signal } from '@preact/signals';
import { Download, House, Redo2, Save, Undo2 } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { screen } from '../app-state';
import { chooseSaveTarget } from '../lib/files';
import type { History } from '../lib/history';
import { t } from '../lib/i18n';
import { type ProjectKind, packProject } from '../lib/project-file';
import * as photo from '../photo/store';
import * as video from '../video/store';
import { RestartButton } from './Updates';
import { Button, explain, notify } from './kit';

export async function saveProjectFile(kind: ProjectKind) {
  const p = (kind === 'photo' ? photo : video).toProject();
  if (!p) return;
  const target = await chooseSaveTarget(p.name || 'pixlet', 'pixlet', 'application/x-pixlet');
  if (!target) return;
  try {
    await target.write(packProject(p));
    notify(t(`已儲存專案 ${target.name}`, `Saved project ${target.name}`));
  } catch (e) {
    notify(t('儲存失敗：', 'Could not save: ') + explain(e), 'error');
  }
}

export function TopBar<T>({ kind, title, history, hasContent, onExport, children }: {
  kind: ProjectKind; title: Signal<string>; history: History<T>; hasContent: boolean; onExport: () => void; children?: ComponentChildren;
}) {
  return (
    <header class="topbar">
      <div class="row tight">
        <Button icon={House} variant="ghost" title={t('首頁', 'Home')} onClick={() => (screen.value = 'home')} testId="go-home" />
        <Button icon={Undo2} variant="ghost" title={t('復原 (Ctrl+Z)', 'Undo (Ctrl+Z)')} disabled={!history.canUndo.value} onClick={() => history.undo()} testId="undo" />
        <Button icon={Redo2} variant="ghost" title={t('重做 (Ctrl+Y)', 'Redo (Ctrl+Y)')} disabled={!history.canRedo.value} onClick={() => history.redo()} testId="redo" />
        {children}
      </div>
      {hasContent && <input class="doc-title" aria-label={t('專案名稱', 'Project name')} value={title.value} onChange={(e) => (title.value = (e.target as HTMLInputElement).value)} />}
      <div class="row tight end">
        <RestartButton />
        <Button icon={Save} variant="ghost" title={t('儲存專案檔 (Ctrl+S)', 'Save project file (Ctrl+S)')} disabled={!hasContent} onClick={() => void saveProjectFile(kind)} testId="save-project">{t('儲存專案', 'Save project')}</Button>
        <Button icon={Download} variant="primary" disabled={!hasContent} title={t('匯出 (Ctrl+E)', 'Export (Ctrl+E)')} onClick={onExport} testId="open-export">{t('匯出', 'Export')}</Button>
      </div>
    </header>
  );
}
