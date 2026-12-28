import { signal } from '@preact/signals';
import { RefreshCw, RotateCw, Settings } from 'lucide-preact';
import { saveDrafts } from '../lib/autosave';
import { t } from '../lib/i18n';
import { autoUpdate, betaUpdates, canUpdate, checkForUpdate, installUpdate, isBeta, setAutoUpdate, setBetaUpdates, updateState } from '../lib/update';
import { Button, Check, Modal, isBusy, notify } from './kit';

const open = signal(false);
const named = (version: string) => (isBeta(version) ? `${version} Beta` : version);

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

/** The one control for a new version: its download, then the restart. Hidden while there is nothing new. */
export function UpdatePill() {
  const s = updateState.value;
  if (s.status === 'downloading') return (
    <span class="update-pill" data-testid="update-progress" title={t(`正在背景下載 Pixlet ${named(s.version)}，你可以繼續使用。`, `Pixlet ${named(s.version)} is being downloaded in the background. You can keep working.`)}>
      <i style={{ width: `${s.ratio * 100}%` }} /><span>{t(`正在下載 v${named(s.version)} · ${Math.round(s.ratio * 100)}%`, `Downloading v${named(s.version)} · ${Math.round(s.ratio * 100)}%`)}</span>
    </span>
  );
  if (s.status === 'installing') return <span class="update-pill"><span>{t('正在安裝更新…', 'Installing update…')}</span></span>;
  if (s.status === 'ready') return (
    <button type="button" class="update-pill ready" data-testid="restart-update" title={t(`Pixlet ${named(s.version)} 已準備好。你的作品會先存好，安裝後自動重新開啟。`, `Pixlet ${named(s.version)} is ready. Your work is kept, and Pixlet reopens after installing.`)} onClick={() => void restart()}>
      <RotateCw size={14} /><span>{t(`重新啟動以更新至 v${named(s.version)}`, `Restart to update to v${named(s.version)}`)}</span>
    </button>
  );
  if (s.status === 'failed' && s.version) return (
    <button type="button" class="update-pill failed" data-testid="retry-update" title={s.error} onClick={() => void checkForUpdate()}>
      <RefreshCw size={14} /><span>{t(`更新至 v${named(s.version)} 失敗，請再試一次`, `Update to v${named(s.version)} failed. Try again`)}</span>
    </button>
  );
  return null;
}

function statusText(): string {
  const s = updateState.value;
  switch (s.status) {
    case 'checking': return t('正在檢查…', 'Checking…');
    case 'latest': return t('已經是最新版本', 'You have the latest version');
    case 'downloading': return t(`正在下載 ${named(s.version)}… ${Math.round(s.ratio * 100)}%`, `Downloading ${named(s.version)}… ${Math.round(s.ratio * 100)}%`);
    case 'ready': return t(`${named(s.version)} 已下載完成`, `${named(s.version)} is ready`);
    case 'installing': return t('正在安裝更新…', 'Installing update…');
    case 'pip': return t(`有新版本 ${named(s.version)}`, `${named(s.version)} is available`);
    case 'failed': return t('無法檢查更新', 'Could not check for updates');
    default: return t('檢查更新', 'Check for updates');
  }
}

/** Only the desktop program has settings so far, all about updates. */
export function SettingsButton() {
  if (!canUpdate) return null;
  return (
    <>
      <Button icon={Settings} variant="ghost" onClick={() => (open.value = true)} testId="open-settings">{t('設定', 'Settings')}</Button>
      {open.value && <SettingsDialog />}
    </>
  );
}

/** The status in the home screen's footer; opens the settings. */
export function UpdateLink() {
  if (!canUpdate) return null;
  return (
    <>
      <button type="button" class="link" data-testid="update-status" onClick={() => { open.value = true; if (updateState.peek().status !== 'latest') void checkForUpdate(); }}>{statusText()}</button>
      {' · '}
    </>
  );
}

function SettingsDialog() {
  const s = updateState.value;
  const working = s.status === 'checking' || s.status === 'downloading' || s.status === 'installing';
  return (
    <Modal title={t('設定', 'Settings')} onClose={() => (open.value = false)} footer={
      s.status === 'ready' ? <UpdatePill /> : <Button disabled={working} onClick={() => void checkForUpdate()} testId="check-update">{t('立即檢查', 'Check now')}</Button>
    }>
      <h3>{t('更新', 'Updates')}</h3>
      <p>{statusText()}</p>
      {s.status === 'downloading' && <div class="update-bar"><i style={{ width: `${s.ratio * 100}%` }} /></div>}
      {s.status === 'pip' && <p class="hint">{t('這份 Pixlet 是用 pip 安裝的，請執行：', 'This copy was installed with pip. To update it, run:')} <code>pip install -U {isBeta(s.version) && '--pre '}pixlet</code></p>}
      {s.status === 'failed' && <p class="hint">{s.error}</p>}
      <Check label={t('自動檢查並下載更新', 'Check for and download updates automatically')} value={autoUpdate.value} onChange={setAutoUpdate} />
      <Check label={t('接收 Beta 更新', 'Beta Updates')} value={betaUpdates.value} onChange={setBetaUpdates} />
      <p class="hint">{t('搶先使用新功能，但可能較不穩定。關閉時只會更新到正式版。', 'Get new features early, though they may be less stable. When off, only stable versions are offered.')}</p>
    </Modal>
  );
}
