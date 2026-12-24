import { render } from 'preact';
import { initGpu } from './engine/gpu';
import { applyLang } from './lib/i18n';
import { startUpdates } from './lib/update';
import './styles.css';
import { App, startAutosave } from './ui/App';

applyLang();
render(<App />, document.getElementById('app')!);
startAutosave();
startUpdates();
// `?gpu=webgl` or `?gpu=cpu` forces a fallback, for troubleshooting.
void initGpu(new URLSearchParams(location.search).get('gpu'));
