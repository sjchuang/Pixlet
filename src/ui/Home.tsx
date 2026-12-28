import { useSignal } from '@preact/signals';
import { Film, FolderOpen, Image, Languages, X } from 'lucide-preact';
import { useEffect } from 'preact/hooks';
import { version } from '../../package.json';
import { screen } from '../app-state';
import { backendName } from '../engine/gpu';
import { type Draft, deleteDraft, listDrafts, loadDraft } from '../lib/autosave';
import { pickFiles } from '../lib/files';
import { lang, setLang, t } from '../lib/i18n';
import { type ProjectKind, unpackProject } from '../lib/project-file';
import { isBeta } from '../lib/update';
import * as photo from '../photo/store';
import * as video from '../video/store';
import { SettingsButton, UpdateLink, UpdatePill } from './Updates';
import { Button, Modal, explain, notify } from './kit';

export async function openProjectFile(file: Blob) {
  try {
    const p = await unpackProject(file);
    await (p.kind === 'photo' ? photo : video).loadProject(p);
    screen.value = p.kind;
  } catch (e) {
    notify(explain(e), 'error');
  }
}

export function Home() {
  const notices = useSignal<string | null>(null);
  const showNotices = async () => {
    notices.value = await (await fetch('./THIRD_PARTY_NOTICES.txt')).text();
  };
  const drafts = useSignal<Draft[]>([]);
  useEffect(() => {
    // Leaving an editor saves it first; give that write a moment to land.
    const load = () => listDrafts().then((d) => (drafts.value = d)).catch(() => {});
    void load();
    const id = setTimeout(load, 400);
    return () => clearTimeout(id);
  }, []);
  const open = async (d: Draft) => {
    const store = d.kind === 'photo' ? photo : video;
    try {
      // A project still in memory keeps its undo history.
      if (store.draftId.current !== d.id || !store.history.peek()) {
        const p = await loadDraft(d.id);
        if (!p) return;
        await store.loadProject(p, d.id);
      }
      screen.value = d.kind;
    } catch (e) {
      notify(explain(e), 'error');
    }
  };
  const fresh = (kind: ProjectKind) => {
    (kind === 'photo' ? photo : video).startNew();
    screen.value = kind;
  };
  const forget = async (d: Draft) => {
    const store = d.kind === 'photo' ? photo : video;
    if (store.draftId.current === d.id) store.startNew();
    await deleteDraft(d.id).catch(() => {});
    drafts.value = drafts.peek().filter((x) => x !== d);
  };
  const date = new Intl.DateTimeFormat(lang.value === 'zh' ? 'zh-TW' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const chooseProject = async () => {
    const [f] = await pickFiles('.pixlet', false);
    if (f) await openProjectFile(f);
  };
  return (
    <div class="home">
      <header>
        <div class="brand"><img src="./icon.svg" alt="" width={34} height={34} /><h1>Pixlet</h1></div>
        <div class="row"><UpdatePill /><Button icon={Languages} variant="ghost" onClick={() => setLang(lang.peek() === 'zh' ? 'en' : 'zh')} testId="toggle-lang">{lang.value === 'zh' ? 'English' : '中文'}</Button><SettingsButton /></div>
      </header>
      <main>
        <h2>{t('今天想做什麼？', 'What are you making today?')}</h2>
        <div class="starts">
          <button type="button" class="start photo" onClick={() => fresh('photo')} data-testid="start-photo">
            <Image size={30} strokeWidth={1.5} />
            <strong>{t('編輯照片', 'Edit photos')}</strong>
            <span>{t('裁切、調色、標註、馬賽克、拼接與圖層', 'Crop, colour, annotate, redact, stitch and layer')}</span>
          </button>
          <button type="button" class="start video" onClick={() => fresh('video')} data-testid="start-video">
            <Film size={30} strokeWidth={1.5} />
            <strong>{t('剪輯影片', 'Edit videos')}</strong>
            <span>{t('多軌剪輯、變速、字幕、轉場、音訊與調色', 'Multitrack editing, speed, subtitles, transitions, sound and colour')}</span>
          </button>
        </div>
        <div class="recent">
          <button type="button" onClick={() => void chooseProject()} data-testid="open-project">
            <FolderOpen size={17} strokeWidth={1.7} />
            <span><strong>{t('開啟專案檔', 'Open a project file')}</strong><small>.pixlet</small></span>
          </button>
        </div>
        {drafts.value.length > 0 && <h3>{t('最近的草稿', 'Recent drafts')}</h3>}
        <div class="recent">
          {drafts.value.map((d) => (
            <div class="draft" key={d.id}>
              <button type="button" onClick={() => void open(d)} data-testid={`resume-${d.kind}`}>
                {d.kind === 'photo' ? <Image size={17} strokeWidth={1.7} /> : <Film size={17} strokeWidth={1.7} />}
                <span><strong>{d.name || t('未命名', 'Untitled')}</strong><small>{date.format(d.savedAt)}</small></span>
              </button>
              <Button small variant="ghost" icon={X} title={t('從清單移除這份草稿', 'Remove this draft')} onClick={() => void forget(d)} />
            </div>
          ))}
        </div>
      </main>
      <footer><span>Pixlet {version}{isBeta(version) && ' Beta'} · <UpdateLink />{t('開源軟體，檔案都在你的電腦上處理', 'Open source. Your files never leave your computer.')} · {backendName.value} · <button type="button" class="link" onClick={() => void showNotices()}>{t('授權聲明', 'Licences')}</button></span></footer>
      {notices.value !== null && <Modal wide title={t('授權聲明', 'Licences')} onClose={() => (notices.value = null)}><pre class="notices-text">{notices.value}</pre></Modal>}
    </div>
  );
}
