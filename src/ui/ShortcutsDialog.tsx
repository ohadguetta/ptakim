import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT, type Key } from '../i18n';
import { failedShortcuts } from '../platform';
import { Dialog } from './Dialog';

const GROUPS: [Key, [Key, string][]][] = [
  ['keysAnywhere', [['openApp', '⌃⌥P'], ['newNote', '⌃⌥N'], ['search', '⌃⌥K']]],
  ['keysApp', [['newNote', '⌘N'], ['newFolder', '⇧⌘N'], ['search', '⌘K'], ['addFavorite', '⌘D'], ['viewMarkdown', '⇧⌘M'], ['closeWindow', '⌘W'], ['shortcuts', '⌘/']]],
  ['keysText', [['bold', '⌘B'], ['italic', '⌘I'], ['underline', '⌘U'], ['h1', '⌥⌘1'], ['h2', '⌥⌘2'], ['h3', '⌥⌘3'], ['orderedList', '⇧⌘7'], ['bulletList', '⇧⌘8'], ['taskList', '⇧⌘9'],
    ['alignRight', '⇧⌘R'], ['alignCenter', '⇧⌘E'], ['alignLeft', '⇧⌘L']]],
];

export function ShortcutsDialog({ close }: { close: () => void }) {
  const { t } = useT();
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => { void failedShortcuts().then(setFailed, console.error); }, []);
  return (
    <Dialog label={t('shortcuts')} className="settings shortcuts" close={close}>
      <header><h2>{t('shortcuts')}</h2><button className="icon" aria-label={t('close')} onClick={close}><X /></button></header>
      {GROUPS.map(([title, keys]) => (
        <section key={title}><h3>{t(title)}</h3>
          <dl>{keys.map(([name, combo]) => <div key={name}><dt>{t(name)}</dt><dd>{title === 'keysAnywhere' && failed.includes(name) ? <span>{t('shortcutTaken')}</span> : <kbd dir="ltr">{combo}</kbd>}</dd></div>)}</dl>
        </section>
      ))}
    </Dialog>
  );
}
