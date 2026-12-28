import '@fontsource-variable/heebo';
import '@fontsource/source-code-pro/500.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isNative } from './platform';
import { createMemoryStore } from './store/memoryStore';
import { createTauriStore } from './store/tauriStore';
import './styles/app.css';

async function start() {
  const store = isNative ? await createTauriStore() : createMemoryStore();
  createRoot(document.getElementById('root')!).render(<App store={store} initial={await store.load()} />);
}

start().catch((error) => {
  document.getElementById('root')!.textContent = `לא ניתן לפתוח את הפתקים / Could not open your notes: ${error}`;
});
