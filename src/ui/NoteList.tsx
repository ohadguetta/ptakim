import { FileText, Folder as FolderIcon, RotateCcw, Trash2 } from 'lucide-react';
import { useT } from '../i18n';
import type { Library } from '../store/NoteStore';
import type { ListView } from './Sidebar';

interface Props {
  lib: Library;
  view: ListView;
  pathOf: (folderId: string | null) => string;
  open: (id: string) => void;
  restore: (id: string) => void;
  unlock: () => void;
  purge: (id: string | null, name: string) => void;
}

export function NoteList({ lib, view, pathOf, open, restore, unlock, purge }: Props) {
  const { t, lang } = useT();
  const date = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' });
  if (view.list === 'trash') {
    const items = [
      ...lib.folders.filter((f) => f.trashRoot === f.id).map((f) => ({ id: f.id, name: f.name, at: f.deletedAt!, folder: true })),
      ...lib.notes.filter((n) => n.trashRoot === n.id).map((n) => ({ id: n.id, name: n.title || t('untitled'), at: n.deletedAt!, folder: false })),
    ].sort((a, b) => b.at - a.at);
    return (
      <div className="column">
        <div className="list-title"><h1>{t('trash')}</h1>{items.length + lib.lockedInTrash > 0 && <button className="secondary danger" onClick={() => purge(null, '')}>{t('emptyTrash')}</button>}</div>
        {!items.length && !lib.lockedInTrash && <p className="empty">{t('trashEmpty')}</p>}
        {lib.lockedInTrash > 0 && <div className="banner"><span>{t('lockedInTrash', { n: lib.lockedInTrash })}</span><button className="secondary" onClick={unlock}>{t('unlock')}</button></div>}
        <ul className="note-list">{items.map((i) => (
          <li key={i.id}>
            {i.folder ? <span className="list-main"><FolderIcon /><span className="name" dir="auto">{i.name}</span></span>
              : <button className="list-main" onClick={() => open(i.id)}><FileText /><span className="name" dir="auto">{i.name}</span></button>}
            <time>{date.format(i.at)}</time>
            <button className="icon" aria-label={t('restore')} title={t('restore')} onClick={() => restore(i.id)}><RotateCcw /></button>
            <button className="icon" aria-label={t('deleteForever')} title={t('deleteForever')} onClick={() => purge(i.id, i.name)}><Trash2 /></button>
          </li>
        ))}</ul>
      </div>
    );
  }
  const notes = lib.notes.filter((n) => !n.deletedAt && (view.list === 'all' || n.tags.includes(view.tag))).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="column">
      <div className="list-title"><h1 dir="auto">{view.list === 'all' ? t('allNotes') : `#${view.tag}`}</h1></div>
      {!notes.length && <p className="empty">{t('noNotes')}</p>}
      <ul className="note-list">{notes.map((n) => (
        <li key={n.id}>
          <button className="list-main" onClick={() => open(n.id)}><FileText /><span className="name" dir="auto">{n.title || t('untitled')}</span><span className="path">{pathOf(n.folderId)}</span></button>
          <time>{date.format(n.updatedAt)}</time>
        </li>
      ))}</ul>
    </div>
  );
}
