import { ChevronLeft, ChevronRight, Ellipsis, FilePen, Files, FileText, Folder as FolderIcon, FolderOpen, LockKeyhole, LockKeyholeOpen, Plus, Search, Settings, Star, Trash2 } from 'lucide-react';
import { useState, type DragEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import type { Folder, Library, NoteMeta } from '../store/NoteStore';
import { Fold } from './Fold';
import { isTouch } from './phone';
import { below, type MenuState } from './Menu';

export type ListView = { list: 'all' } | { list: 'trash' } | { list: 'tag'; tag: string };
export type Dragged = { kind: 'note' | 'folder'; id: string };

interface Props {
  lib: Library;
  openId: string | null;
  list: ListView | null;
  expanded: Set<string>;
  toggle: (id: string) => void;
  /** Opens the secure folders, then shows this one. */
  unlock: (folderId: string) => void;
  lock: () => void;
  openNote: (id: string) => void;
  openList: (v: ListView) => void;
  newNote: (folderId: string | null) => void;
  newFolder: (parentId: string | null) => void;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  rename: (id: string, name: string) => void;
  move: (item: Dragged, folderId: string | null) => void;
  noteMenu: (n: NoteMeta, at: { x: number; y: number }) => void;
  folderMenu: (f: Folder, at: { x: number; y: number }) => void;
  setMenu: (m: MenuState | null) => void;
  search: () => void;
  settings: () => void;
}

export function Sidebar(p: Props) {
  const { t, lang } = useT();
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const folders = p.lib.folders.filter((f) => !f.deletedAt);
  const notes = p.lib.notes.filter((n) => !n.deletedAt);
  const collator = new Intl.Collator(lang, { numeric: true });
  const byName = [...folders].sort((a, b) => collator.compare(a.name, b.name));
  const tags = [...new Set(notes.flatMap((n) => n.tags))].sort(collator.compare);
  const favorites = notes.filter((n) => n.favorite);
  const Closed = lang === 'he' ? ChevronLeft : ChevronRight;

  const contains = (outer: string, id: string | null): boolean => {
    for (let f = folders.find((x) => x.id === id); f; f = folders.find((x) => x.id === f!.parentId)) if (f.id === outer) return true;
    return false;
  };
  const drag = (item: Dragged) => ({
    draggable: !isTouch,
    onDragStart: (e: DragEvent) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); setDragged(item); },
    onDragEnd: () => { setDragged(null); setOver(null); },
  });
  const drop = (target: string | null) => {
    const allowed = dragged && !(dragged.kind === 'folder' && contains(dragged.id, target));
    const key = target ?? 'root';
    return {
      'data-over': over === key || undefined,
      onDragOver: (e: DragEvent) => { if (!allowed) return; e.preventDefault(); e.stopPropagation(); setOver(key); },
      onDragLeave: () => setOver((o) => (o === key ? null : o)),
      onDrop: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); if (allowed) p.move(dragged, target); setDragged(null); setOver(null); },
    };
  };

  const noteRow = (n: NoteMeta, depth: number, icon: ReactNode) => (
    <li key={n.id}>
      <div className="row" data-active={p.openId === n.id || undefined} style={{ '--depth': depth } as React.CSSProperties}
        {...drag({ kind: 'note', id: n.id })} onContextMenu={(e) => { e.preventDefault(); p.noteMenu(n, { x: e.clientX, y: e.clientY }); }}>
        <button className="row-main" aria-current={p.openId === n.id ? 'page' : undefined} onClick={() => p.openNote(n.id)}>
          {icon}<span className="name" dir="auto">{n.title || t('untitled')}</span>
        </button>
        <button className="row-action" aria-label={t('more')} onClick={(e) => p.noteMenu(n, below(e.currentTarget))}><Ellipsis /></button>
      </div>
    </li>
  );

  const tree = (parent: string | null, depth: number): ReactNode => (
    <>
      {byName.filter((f) => f.parentId === parent).map((f) => {
        const locked = f.secure && p.lib.vault === 'locked';
        const open = p.expanded.has(f.id) && !locked;
        const empty = !folders.some((x) => x.parentId === f.id) && !notes.some((n) => n.folderId === f.id);
        return (
          <li key={f.id}>
            <div className="row" style={{ '--depth': depth } as React.CSSProperties} {...drag({ kind: 'folder', id: f.id })} {...drop(f.id)}
              onContextMenu={(e) => { e.preventDefault(); p.folderMenu(f, { x: e.clientX, y: e.clientY }); }}>
              {p.renaming === f.id ? (
                <div className="row-main"><FolderIcon /><RenameInput name={f.name} done={(name) => { p.setRenaming(null); if (name && name !== f.name) p.rename(f.id, name); }} /></div>
              ) : (
                <button className="row-main" aria-expanded={open} title={locked ? t('lockedFolder') : undefined} onClick={() => (locked ? p.unlock(f.id) : p.toggle(f.id))}>
                  <Closed className="chevron" data-open={open || undefined} />
                  {locked ? <LockKeyhole aria-label={t('lockedFolder')} /> : f.secure ? <LockKeyholeOpen aria-label={t('secureFolder')} /> : open ? <FolderOpen /> : <FolderIcon />}
                  <span className="name" dir="auto">{f.name}</span>
                </button>
              )}
              {f.secure && !locked && <button className="row-action" aria-label={t('lockNow')} title={t('lockNow')} onClick={p.lock}><LockKeyhole /></button>}
              <button className="row-action" aria-label={t('newNote')} title={t('newNote')} onClick={() => p.newNote(f.id)}><Plus /></button>
              <button className="row-action" aria-label={t('more')} onClick={(e) => p.folderMenu(f, below(e.currentTarget))}><Ellipsis /></button>
            </div>
            {!locked && <Fold open={open}>{empty ? <li className="hint" style={{ '--depth': depth + 1 } as React.CSSProperties}>{t('folderEmpty')}</li> : tree(f.id, depth + 1)}</Fold>}
          </li>
        );
      })}
      {notes.filter((n) => n.folderId === parent).map((n) => noteRow(n, depth, <><span className="chevron" /><FileText /></>))}
    </>
  );

  const listIs = (kind: string, tag?: string) => (p.list?.list === kind && (p.list.list !== 'tag' || p.list.tag === tag)) || undefined;

  return (
    <aside className="sidebar">
      <div className="sidebar-head" data-tauri-drag-region><FilePen /><span>{t('appName')}</span></div>
      <div className="sidebar-actions">
        <button className="search-field" onClick={p.search}><Search /><span>{t('search')}</span><kbd dir="ltr">⌘K</kbd></button>
        <button className="primary" onClick={() => p.newNote(null)}><Plus />{t('newNote')}</button>
      </div>
      <nav aria-label={t('folders')}>
        <button className="row-main plain" data-active={listIs('all')} onClick={() => p.openList({ list: 'all' })}><Files /><span className="name">{t('allNotes')}</span></button>
        {favorites.length > 0 && <section><h2>{t('favorites')}</h2><ul>{favorites.map((n) => noteRow(n, 0, <Star className="filled" />))}</ul></section>}
        <section {...drop(null)} className="tree">
          <h2>{t('folders')}<button className="row-action" aria-label={t('newFolder')} title={t('newFolder')} onClick={() => p.newFolder(null)}><Plus /></button></h2>
          <ul>{tree(null, 0)}</ul>
        </section>
        {tags.length > 0 && (
          <section><h2>{t('tags')}</h2>
            <div className="chips">{tags.map((tag) => <button key={tag} className="chip" data-active={listIs('tag', tag)} onClick={() => p.openList({ list: 'tag', tag })}><bdi>#{tag}</bdi></button>)}</div>
          </section>
        )}
      </nav>
      <div className="sidebar-foot">
        <button className="row-main plain" data-active={listIs('trash')} onClick={() => p.openList({ list: 'trash' })}><Trash2 /><span className="name">{t('trash')}</span></button>
        <button className="row-main plain" onClick={p.settings}><Settings /><span className="name">{t('settings')}</span></button>
      </div>
    </aside>
  );
}

function RenameInput({ name, done }: { name: string; done: (name: string | null) => void }) {
  const { t } = useT();
  return (
    <input className="rename" dir="auto" aria-label={t('rename')} defaultValue={name} autoFocus onFocus={(e) => e.target.select()}
      onBlur={(e) => done(e.target.value.trim())}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { e.currentTarget.value = name; e.currentTarget.blur(); }
      }} />
  );
}
