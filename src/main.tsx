import { render } from 'preact';
import { initGpu } from './engine/gpu';
import { lang, setLang } from './lib/i18n';
import './styles.css';
import { App, startAutosave } from './ui/App';

setLang(lang.peek());
render(<App />, document.getElementById('app')!);
startAutosave();
// `?gpu=webgl` or `?gpu=cpu` forces a fallback, for troubleshooting.
void initGpu(new URLSearchParams(location.search).get('gpu'));
