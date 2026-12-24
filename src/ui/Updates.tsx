import { signal } from '@preact/signals';
import { RefreshCw } from 'lucide-preact';
import { saveDrafts } from '../lib/autosave';
import { t } from '../lib/i18n';
import { autoUpdate, canUpdate, checkForUpdate, installUpdate, setAutoUpdate, updateState } from '../lib/update';
import { Button, Check, Modal, isBusy, notify } from './kit';

const open = signal(false);

async function restart() {
  if (isBusy()) return;
  // Open work comes back from the drafts after the restart, so it has to be there first.
  if (!(await saveDrafts())) return notify(t('草稿無法保存，請先儲存專案檔再更新。', 'Drafts could not be saved. Save your project to a file before updating.'), 'error');
  try {
    await installUpdate();
  } catch (e) {
    notify(t('更新失敗：', 'Could not update: ') + String(e), 'error');
  }
}

/** Shows up once a new version is downloaded and waiting. */
export function RestartButton() {
  const s = updateState.value;
  if (s.status !== 'ready') return null;
  return <Button icon={RefreshCw} variant="primary" title={t(`Pixlet ${s.version} 已下載完成`, `Pixlet ${s.version} is downloaded`)} onClick={() => void restart()} testId="restart-update">{t('重新啟動以更新', 'Restart to update')}</Button>;
}

function statusText(): string {
  const s = updateState.value;
  switch (s.status) {
    case 'checking': return t('正在檢查…', 'Checking…');
    case 'latest': return t('已經是最新版本', 'You have the latest version');
    case 'downloading': return t(`正在下載 ${s.version}… ${Math.round(s.ratio * 100)}%`, `Downloading ${s.version}… ${Math.round(s.ratio * 100)}%`);
    case 'ready': return t(`${s.version} 已下載完成`, `${s.version} is ready`);
    case 'pip': return t(`有新版本 ${s.version}`, `${s.version} is available`);
    case 'failed': return t('無法檢查更新', 'Could not check for updates');
    default: return t('檢查更新', 'Check for updates');
  }
}

/** The status in the home screen's footer; opens the details. */
export function UpdateLink() {
  if (!canUpdate) return null;
  return (
    <>
      <button type="button" class="link" data-testid="update-status" onClick={() => { open.value = true; if (updateState.peek().status !== 'latest') void checkForUpdate(); }}>{statusText()}</button>
      {' · '}
      {open.value && <UpdateDialog />}
    </>
  );
}

function UpdateDialog() {
  const s = updateState.value;
  const working = s.status === 'checking' || s.status === 'downloading';
  return (
    <Modal title={t('更新', 'Updates')} onClose={() => (open.value = false)} footer={
      s.status === 'ready' ? <RestartButton /> : <Button disabled={working} onClick={() => void checkForUpdate()} testId="check-update">{t('立即檢查', 'Check now')}</Button>
    }>
      <p>{statusText()}</p>
      {s.status === 'downloading' && <div class="update-bar"><i style={{ width: `${s.ratio * 100}%` }} /></div>}
      {s.status === 'pip' && <p class="hint">{t('這份 Pixlet 是用 pip 安裝的，請執行：', 'This copy was installed with pip. To update it, run:')} <code>pip install -U pixlet</code></p>}
      {s.status === 'failed' && <p class="hint">{s.error}</p>}
      <Check label={t('自動檢查並下載更新', 'Check for and download updates automatically')} value={autoUpdate.value} onChange={setAutoUpdate} />
    </Modal>
  );
}
